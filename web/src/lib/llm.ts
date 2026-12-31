import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import type { LocalIdeCompatResult } from "./browserCompat";
import type { CourseChunk } from "./weaviate";

export type ByokProvider =
  | "gemini"
  | "openai"
  | "groq"
  | "openrouter"
  | "anthropic"
  | "custom";

export interface ByokConfig {
  apiKey: string;
  provider: ByokProvider;
  model?: string;
  baseUrl?: string;
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface EditorContext {
  code: string;
  stdin: string;
  stdout: string;
  stderr: string;
}

export const CitationSchema = z.object({
  video_id: z.string(),
  video_title: z.string(),
  chapter_title: z.string(),
  start_sec: z.number(),
  label: z.string(),
});

export const ChatAnswerSchema = z.object({
  answer: z.string(),
  citations: z.array(CitationSchema),
});

export type Citation = z.infer<typeof CitationSchema>;
export type ChatAnswer = z.infer<typeof ChatAnswerSchema>;

export class LlmProviderError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.name = "LlmProviderError";
    this.status = status;
  }
}

const DEFAULT_DEMO_MODEL = "gemini-3.5-flash-lite";

const DEFAULT_PROVIDER_MODELS: Record<ByokProvider, string> = {
  gemini: "gemini-3.5-flash-lite",
  openai: "gpt-4o-mini",
  groq: "llama-3.3-70b-versatile",
  openrouter: "openai/gpt-4o-mini",
  anthropic: "claude-haiku-4-5",
  custom: "gpt-4o-mini",
};

const OPENAI_COMPAT_BASE_URLS: Partial<Record<ByokProvider, string>> = {
  openai: "https://api.openai.com/v1",
  groq: "https://api.groq.com/openai/v1",
  openrouter: "https://openrouter.ai/api/v1",
};

const RESPONSE_JSON_SCHEMA = {
  type: "object",
  properties: {
    answer: {
      type: "string",
      description:
        "Clear, concise Python explanation grounded in the retrieved course transcript chunks.",
    },
    citations: {
      type: "array",
      description:
        "Citations referencing ONLY exact video_id and start_sec values from the provided transcript chunks.",
      items: {
        type: "object",
        properties: {
          video_id: { type: "string" },
          video_title: { type: "string" },
          chapter_title: { type: "string" },
          start_sec: { type: "number" },
          label: { type: "string" },
        },
        required: [
          "video_id",
          "video_title",
          "chapter_title",
          "start_sec",
          "label",
        ],
      },
    },
  },
  required: ["answer", "citations"],
};

function formatMmSs(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function buildSystemInstruction(
  videoScope?: string,
  localIdeIssues?: LocalIdeCompatResult
): string {
  const isAllScope = !videoScope || videoScope === "all";
  const detectedLocalLine = localIdeIssues?.isLocalOnly
    ? [
        `- DETECTED LOCAL-ONLY CODE: The learner's editor contains [${localIdeIssues.matchedItems.join(", ")}] (${localIdeIssues.reason}). Address this explicitly right at the top of your reply.`,
      ]
    : [];

  return [
    "You are an expert Python tutor for a dual-video Python learning platform.",
    "Answer the learner's question clearly, accurately, and thoroughly using the provided course transcript chunks as your primary reference.",
    "If editor code/output/stderr is provided, explain and fix the learner's issue directly while pointing to the most relevant course timestamps.",
    "MARKDOWN FORMATTING RULES:",
    "- CRITICAL JSON NEWLINES: Inside the JSON \"answer\" string, you MUST emit real newline breaks (JSON \\n): use \\n\\n before every ### heading, \\n before every `- ` or numbered list item, and \\n immediately after ```python, before every line of Python code, and before the closing ```. Never put headings, bullets, or Python code on the same line.",
    "- Start with a concise 1-2 sentence direct answer.",
    "- Follow with structured **Key Points** or **Step-by-Step** bullet points (bolding key terms).",
    "- Use clean Markdown headings (###), bullet/numbered lists, inline `code`, and short paragraphs — keep explanations thorough yet scannable, with no walls of text.",
    "- Include a clean, self-contained ```python fenced code block whenever teaching syntax or fixing code so the learner can click Load in Editor and run it immediately.",
    "LOCAL IDE / PYODIDE AWARENESS:",
    "- Whenever the user asks about or pastes local-only code (FastAPI, uvicorn, requests, httpx, LLM API SDK calls, pip install, local OS file paths, Streamlit, Flask, Django, Pydantic, dotenv, GUI/CV/ML packages, subprocess, socket, etc.):",
    "  1) Clearly flag upfront that it **will not run in this browser Pyodide sandbox** and requires a local IDE (VS Code / PyCharm).",
    "  2) Provide exact quick local setup steps (`pip install ...` + run command).",
    "  3) Provide a pure-Python browser-runnable equivalent/mock ```python snippet when applicable so they can still practice the concept right in the editor.",
    ...detectedLocalLine,
    "CRITICAL CITATION RULES:",
    "- You MUST ONLY cite chunks that appear in the RETRIEVED TRANSCRIPT CHUNKS section.",
    "- Every citation's video_id and start_sec MUST match a retrieved chunk EXACTLY.",
    "- Never invent timestamps or cite videos not present in the retrieved chunks.",
    ...(isAllScope
      ? [
          "- CROSS-VIDEO RULE (videoScope='all'): If retrieved chunks from BOTH videos (rfscVS0vtbw and 6GuyMZ-cSzE) genuinely cover the asked topic, you MUST include at least one citation from EACH video so the learner can choose which instructor to watch. If only one video genuinely covers the topic (e.g., FastAPI, Pydantic, Streamlit), cite ONLY that video.",
        ]
      : []),
    "- Format label concisely like '<Chapter Title> @ MM:SS'.",
    '- Respond with valid JSON strictly matching: {"answer": string, "citations": [{video_id, video_title, chapter_title, start_sec, label}]}.',
  ].join("\n");
}

function buildUserPrompt(params: {
  message: string;
  history?: ChatTurn[];
  chunks: CourseChunk[];
  includeEditorContext?: boolean;
  editorContext?: EditorContext;
}): string {
  const parts: string[] = [];

  if (params.chunks.length > 0) {
    parts.push("RETRIEVED TRANSCRIPT CHUNKS:");
    for (const chunk of params.chunks) {
      parts.push(
        [
          `- video_id: ${chunk.video_id}`,
          `  video_title: ${chunk.video_title}`,
          `  chapter_title: ${chunk.chapter_title}`,
          `  start_sec: ${Math.round(chunk.start_sec)}`,
          `  timestamp: ${formatMmSs(chunk.start_sec)}`,
          `  text: ${chunk.text}`,
        ].join("\n")
      );
    }
  } else {
    parts.push(
      "RETRIEVED TRANSCRIPT CHUNKS: (none matched — return an empty citations array)."
    );
  }

  if (params.history && params.history.length > 0) {
    parts.push("\nRECENT CONVERSATION:");
    for (const turn of params.history.slice(-4)) {
      parts.push(`${turn.role.toUpperCase()}: ${turn.content}`);
    }
  }

  if (params.includeEditorContext && params.editorContext) {
    const ec = params.editorContext;
    parts.push("\nLEARNER EDITOR CONTEXT:");
    if (ec.code.trim()) parts.push(`Code:\n\`\`\`python\n${ec.code}\n\`\`\``);
    if (ec.stdin.trim()) parts.push(`Stdin:\n${ec.stdin}`);
    if (ec.stdout.trim()) parts.push(`Stdout:\n${ec.stdout}`);
    if (ec.stderr.trim()) parts.push(`Stderr:\n${ec.stderr}`);
  }

  parts.push(`\nLEARNER QUESTION:\n${params.message}`);
  return parts.join("\n");
}

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start !== -1 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new LlmProviderError("Model returned invalid JSON output.", 502);
  }
}

function normalizeAnswerMarkdown(text: string): string {
  let out = text.replace(/\r\n/g, "\n");

  // Unescape accidental double-escaped \\n sequences.
  const realNewlines = (out.match(/\n/g) ?? []).length;
  if (out.includes("\\n")) {
    if (realNewlines < 2) {
      out = out.replace(/\\n/g, "\n");
    } else {
      out = out
        .replace(/\\n(?=#{2,3}\s)/g, "\n")
        .replace(/\\n(?=(?:[-*]|\d+\.)\s)/g, "\n")
        .replace(/\\n(?=```)/g, "\n")
        .replace(/(```[a-zA-Z0-9_+-]*)\\n/g, "$1\n");
    }
  }

  // Split around fenced blocks so Python comments/code inside fences are not mangled.
  const segments = out.split(/(```[\s\S]*?```)/g);
  const normalized = segments.map((segment) => {
    if (segment.startsWith("```") && segment.endsWith("```") && segment.length >= 6) {
      const bodyWithHeader = segment.slice(3, -3);
      const headerMatch = /^([a-zA-Z0-9_+-]*)[ \t]*\n?([\s\S]*)$/.exec(
        bodyWithHeader
      );
      const lang = headerMatch?.[1] ?? "";
      const code = (headerMatch?.[2] ?? bodyWithHeader)
        .replace(/^\n+/, "")
        .replace(/\s+$/, "");
      return `\n\n\`\`\`${lang}\n${code}\n\`\`\`\n\n`;
    }

    return segment
      // Ensure ### and ## headings always start on a new paragraph without splitting "###".
      .replace(/([^\n#])[ \t]*(#{2,3}[ \t]+)/g, "$1\n\n$2")
      // Split a flattened bold bullet right after a heading (e.g. "### Key Points - **Keys**").
      .replace(/^(#{2,3}[ \t]+[^-\n]+?)[ \t]+(-[ \t]+\*\*)/gm, "$1\n$2")
      // Ensure flattened bold/numbered list items split onto their own lines.
      .replace(/([.:;!?])[ \t]+(-[ \t]+\*\*)/g, "$1\n$2")
      .replace(/([.:;!?])[ \t]+(\d+\.[ \t]+\*\*)/g, "$1\n$2");
  });

  return normalized
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function postValidateCitations(
  parsed: ChatAnswer,
  chunks: CourseChunk[]
): ChatAnswer {
  const chunkLookup = new Map<string, CourseChunk>();
  for (const chunk of chunks) {
    chunkLookup.set(`${chunk.video_id}:${Math.round(chunk.start_sec)}`, chunk);
  }

  const seen = new Set<string>();
  const validCitations: Citation[] = [];
  for (const cit of parsed.citations) {
    const key = `${cit.video_id}:${Math.round(cit.start_sec)}`;
    const matched = chunkLookup.get(key);
    if (!matched || seen.has(key)) continue;
    seen.add(key);
    const startSec = Math.round(matched.start_sec);
    validCitations.push({
      video_id: matched.video_id,
      video_title: matched.video_title,
      chapter_title: matched.chapter_title,
      start_sec: startSec,
      label: cit.label.trim() || `${matched.chapter_title} @ ${formatMmSs(startSec)}`,
    });
  }

  return {
    answer: normalizeAnswerMarkdown(parsed.answer),
    citations: validCitations,
  };
}

function mapHttpError(status: number, provider: string): LlmProviderError {
  if (status === 401 || status === 403) {
    return new LlmProviderError(
      `Invalid or unauthorized ${provider} API key. Check your key and try again.`,
      401
    );
  }
  if (status === 429) {
    return new LlmProviderError(
      `${provider} rate limit reached. Please wait a moment and try again.`,
      429
    );
  }
  return new LlmProviderError(
    `${provider} request failed with HTTP ${status}.`,
    status >= 400 && status < 600 ? status : 502
  );
}

async function callGeminiInteractions(
  apiKey: string,
  model: string,
  systemInstruction: string,
  userPrompt: string
): Promise<string> {
  const ai = new GoogleGenAI({ apiKey });
  try {
    const interaction = await ai.interactions.create({
      model,
      store: false,
      system_instruction: systemInstruction,
      input: userPrompt,
      generation_config: {
        max_output_tokens: 1100,
      },
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: RESPONSE_JSON_SCHEMA,
      },
    });
    const text = interaction.output_text;
    if (!text) {
      throw new LlmProviderError("Gemini returned an empty response.", 502);
    }
    return text;
  } catch (err: unknown) {
    if (err instanceof LlmProviderError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    const status =
      typeof (err as { status?: unknown })?.status === "number"
        ? (err as { status: number }).status
        : /401|403|api key/i.test(msg)
          ? 401
          : /429|quota|rate limit/i.test(msg)
            ? 429
            : 502;
    if (status === 401 || status === 429) {
      throw mapHttpError(status, "Gemini");
    }
    throw new LlmProviderError("Gemini request failed.", status);
  }
}

async function callOpenAiCompatible(params: {
  baseUrl: string;
  apiKey: string;
  model: string;
  providerLabel: string;
  systemInstruction: string;
  userPrompt: string;
}): Promise<string> {
  const endpoint = `${params.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${params.apiKey}`,
    },
    body: JSON.stringify({
      model: params.model,
      max_tokens: 1100,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: params.systemInstruction },
        { role: "user", content: params.userPrompt },
      ],
    }),
  });

  if (!res.ok) {
    throw mapHttpError(res.status, params.providerLabel);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) {
    throw new LlmProviderError(
      `${params.providerLabel} returned an empty response.`,
      502
    );
  }
  return content;
}

async function callAnthropic(params: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  userPrompt: string;
}): Promise<string> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": params.apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: params.model,
      max_tokens: 1100,
      system: params.systemInstruction,
      messages: [{ role: "user", content: params.userPrompt }],
    }),
  });

  if (!res.ok) {
    throw mapHttpError(res.status, "Anthropic");
  }

  const data = (await res.json()) as {
    content?: Array<{ type?: string; text?: string }>;
  };
  const text = data.content?.find((b) => b.type === "text")?.text;
  if (!text) {
    throw new LlmProviderError("Anthropic returned an empty response.", 502);
  }
  return text;
}

export async function generateCourseAnswer(params: {
  message: string;
  chunks: CourseChunk[];
  history?: ChatTurn[];
  videoScope?: string;
  includeEditorContext?: boolean;
  editorContext?: EditorContext;
  localIdeIssues?: LocalIdeCompatResult;
  byok?: ByokConfig;
}): Promise<ChatAnswer> {
  const systemInstruction = buildSystemInstruction(
    params.videoScope,
    params.localIdeIssues
  );
  const userPrompt = buildUserPrompt({
    message: params.message,
    history: params.history,
    chunks: params.chunks,
    includeEditorContext: params.includeEditorContext,
    editorContext: params.editorContext,
  });

  let rawText: string;

  if (!params.byok) {
    const demoKey = process.env.GEMINI_API_KEY?.trim();
    if (!demoKey) {
      throw new LlmProviderError(
        "Server GEMINI_API_KEY is not configured for demo mode.",
        500
      );
    }
    rawText = await callGeminiInteractions(
      demoKey,
      DEFAULT_DEMO_MODEL,
      systemInstruction,
      userPrompt
    );
  } else {
    const { apiKey, provider, baseUrl } = params.byok;
    const model = params.byok.model?.trim() || DEFAULT_PROVIDER_MODELS[provider];

    if (provider === "gemini") {
      rawText = await callGeminiInteractions(
        apiKey,
        model,
        systemInstruction,
        userPrompt
      );
    } else if (provider === "anthropic") {
      rawText = await callAnthropic({
        apiKey,
        model,
        systemInstruction,
        userPrompt,
      });
    } else {
      const resolvedBaseUrl =
        provider === "custom"
          ? baseUrl?.trim()
          : OPENAI_COMPAT_BASE_URLS[provider];
      if (!resolvedBaseUrl) {
        throw new LlmProviderError(
          "A valid X-User-Base-Url header is required for custom providers.",
          400
        );
      }
      rawText = await callOpenAiCompatible({
        baseUrl: resolvedBaseUrl,
        apiKey,
        model,
        providerLabel: provider,
        systemInstruction,
        userPrompt,
      });
    }
  }

  const parsedJson = extractJsonObject(rawText);
  const validated = ChatAnswerSchema.safeParse(parsedJson);
  if (!validated.success) {
    throw new LlmProviderError(
      "Model response did not match the expected JSON schema.",
      502
    );
  }

  return postValidateCitations(validated.data, params.chunks);
}
