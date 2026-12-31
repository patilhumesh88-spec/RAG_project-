import { NextResponse } from "next/server";
import { z } from "zod";
import { detectLocalIdeIssues } from "@/lib/browserCompat";
import {
  generateCourseAnswer,
  LlmProviderError,
  type ByokConfig,
  type ByokProvider,
} from "@/lib/llm";
import {
  consumeDemoQuota,
  extractClientIp,
  hashClientIp,
} from "@/lib/ratelimit";
import { searchCourseChunks } from "@/lib/weaviate";

const ChatRequestSchema = z.object({
  message: z.string().trim().min(1).max(4000),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(4000),
      })
    )
    .max(20)
    .optional(),
  videoScope: z.enum(["all", "rfscVS0vtbw", "6GuyMZ-cSzE"]).optional(),
  includeEditorContext: z.boolean().optional(),
  editorContext: z
    .object({
      code: z.string().max(20000),
      stdin: z.string().max(4000),
      stdout: z.string().max(8000),
      stderr: z.string().max(8000),
    })
    .optional(),
});

const ValidProviderSchema = z.enum([
  "gemini",
  "openai",
  "groq",
  "openrouter",
  "anthropic",
  "custom",
]);

const PYTHON_ERROR_RE = /\b([A-Z][A-Za-z0-9]*(?:Error|Exception|Warning))\b/g;

function extractPythonErrorTypes(stderr: string): string[] {
  const matches = stderr.match(PYTHON_ERROR_RE) ?? [];
  return Array.from(new Set(matches)).slice(0, 5);
}

function parseByokHeaders(headers: Headers): ByokConfig | undefined {
  const apiKey = headers.get("x-user-api-key")?.trim();
  if (!apiKey) return undefined;

  const rawProvider =
    headers.get("x-user-provider")?.trim().toLowerCase() ?? "gemini";
  const parsedProvider = ValidProviderSchema.safeParse(rawProvider);
  if (!parsedProvider.success) {
    throw new LlmProviderError(
      "Unsupported X-User-Provider header value.",
      400
    );
  }

  const model = headers.get("x-user-model")?.trim() || undefined;
  const baseUrl = headers.get("x-user-base-url")?.trim() || undefined;

  return {
    apiKey,
    provider: parsedProvider.data as ByokProvider,
    model,
    baseUrl,
  };
}

export async function POST(req: Request) {
  const totalStart = performance.now();
  try {
    const rawBody = await req.json().catch(() => null);
    const parsedBody = ChatRequestSchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return NextResponse.json(
        {
          error: "Invalid request body.",
          details: parsedBody.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
        { status: 400 }
      );
    }

    const byok = parseByokHeaders(req.headers);
    const isByok = Boolean(byok);
    const { message, history, videoScope, includeEditorContext, editorContext } =
      parsedBody.data;

    // Never embed raw editor code into Weaviate; only combine message + extracted stderr error types.
    const errorTypes =
      includeEditorContext && editorContext?.stderr
        ? extractPythonErrorTypes(editorContext.stderr)
        : [];
    const ragQuery =
      errorTypes.length > 0 ? `${message} ${errorTypes.join(" ")}` : message;

    const weaviateStart = performance.now();
    let weaviateMs = 0;
    const searchPromise = searchCourseChunks(
      ragQuery,
      videoScope ?? "all"
    ).finally(() => {
      weaviateMs = Math.round(performance.now() - weaviateStart);
    });

    let remaining: number | null = null;
    let chunks;

    if (!isByok) {
      const ip = extractClientIp(req.headers);
      const ipHash = hashClientIp(ip);
      const [quota, searchResults] = await Promise.all([
        consumeDemoQuota(ipHash),
        searchPromise,
      ]);
      if (!quota.allowed) {
        return NextResponse.json(
          {
            error: "DEMO_LIMIT_REACHED",
            remaining: 0,
            reason: quota.reason,
          },
          { status: 429 }
        );
      }
      remaining = quota.remaining;
      chunks = searchResults;
    } else {
      chunks = await searchPromise;
    }

    const localIdeIssues =
      includeEditorContext && editorContext
        ? detectLocalIdeIssues(editorContext.code, editorContext.stderr)
        : undefined;

    const llmStart = performance.now();
    const result = await generateCourseAnswer({
      message,
      chunks,
      history,
      videoScope: videoScope ?? "all",
      includeEditorContext,
      editorContext,
      localIdeIssues,
      byok,
    });
    const llmMs = Math.round(performance.now() - llmStart);
    const totalMs = Math.round(performance.now() - totalStart);

    return NextResponse.json({
      answer: result.answer,
      citations: result.citations,
      mode: isByok ? "byok" : "demo",
      remaining,
      timing: {
        weaviateMs,
        llmMs,
        totalMs,
      },
    });
  } catch (err) {
    if (err instanceof LlmProviderError) {
      return NextResponse.json(
        { error: err.message },
        { status: err.status }
      );
    }
    console.error("[/api/chat] Unexpected error:", err);
    return NextResponse.json(
      { error: "Failed to process chat request." },
      { status: 500 }
    );
  }
}
