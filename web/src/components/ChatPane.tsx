"use client";

import {
  isValidElement,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import coursesRaw from "@/data/courses.json";
import type { ByokSettings } from "./ByokModal";
import type { EditorSnapshot } from "./CompilerPane";
import type { CourseItem } from "./VideoPane";

interface Citation {
  video_id: string;
  video_title: string;
  chapter_title: string;
  start_sec: number;
  label: string;
}

interface ChatTiming {
  weaviateMs: number;
  llmMs: number;
  totalMs: number;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations?: Citation[];
  timing?: ChatTiming;
  isError?: boolean;
  isLimitError?: boolean;
}

interface ChatPaneProps {
  activeVideoId: string;
  editorContext: EditorSnapshot;
  byok: ByokSettings | null;
  onJumpTo: (videoId: string, startSec: number) => void;
  onLoadCode: (code: string) => void;
  onOpenByok: () => void;
  onQuotaRemainingChange: (remaining: number) => void;
  onQuotaExhausted: () => void;
}

const courses = coursesRaw as CourseItem[];

const STARTER_CHIPS = [
  "Dictionaries in both courses",
  "Explain for loops",
  "How does FastAPI work?",
] as const;

function getChannelShortName(videoId: string): string {
  const channel = courses.find((c) => c.id === videoId)?.channel ?? videoId;
  return channel.replace(/\.org$/i, "");
}

function formatMmSs(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function extractNodeText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractNodeText).join("");
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractNodeText(node.props.children);
  }
  return "";
}

function CodeBlock({
  language,
  code,
  onLoadCode,
}: {
  language: string;
  code: string;
  onLoadCode: (snippet: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const handleCopy = () => {
    navigator.clipboard
      ?.writeText(code)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => {
        // Ignore clipboard errors in restricted contexts.
      });
  };

  const handleLoad = () => {
    onLoadCode(code);
    setLoaded(true);
    setTimeout(() => setLoaded(false), 1500);
  };

  return (
    <div className="my-2 overflow-hidden rounded-md border border-zinc-800 bg-zinc-950">
      <div className="flex items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-900 px-2.5 py-1 text-[10px]">
        <span className="font-mono font-medium uppercase tracking-wide text-zinc-400">
          {language || "code"}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleCopy}
            className="rounded border border-zinc-700 bg-zinc-800/80 px-1.5 py-0.5 font-medium text-zinc-300 transition-colors hover:bg-zinc-700 hover:text-white"
          >
            {copied ? "Copied" : "Copy"}
          </button>
          <button
            type="button"
            onClick={handleLoad}
            className="rounded border border-sky-500/40 bg-sky-500/10 px-1.5 py-0.5 font-medium text-sky-300 transition-colors hover:bg-sky-500/25 hover:text-sky-100"
          >
            {loaded ? "Loaded" : "Load in Editor"}
          </button>
        </div>
      </div>
      <pre className="overflow-x-auto p-2.5 font-mono text-[11px] leading-relaxed text-zinc-100">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function ChatPane({
  activeVideoId,
  editorContext,
  byok,
  onJumpTo,
  onLoadCode,
  onOpenByok,
  onQuotaRemainingChange,
  onQuotaExhausted,
}: ChatPaneProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [scope, setScope] = useState<"all" | "current">("all");
  const [includeEditorContext, setIncludeEditorContext] = useState(true);

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const msgCounterRef = useRef(0);

  const nextId = (prefix: "u" | "a" | "e") => {
    msgCounterRef.current += 1;
    return `${prefix}-${msgCounterRef.current}`;
  };

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  const markdownComponents = useMemo<Components>(
    () => ({
      pre: ({ children }) => {
        let language = "code";
        let rawCode = "";

        if (isValidElement<{ className?: string; children?: ReactNode }>(children)) {
          const className = children.props.className ?? "";
          const match = /language-([\w+-]+)/.exec(className);
          if (match) language = match[1];
          rawCode = extractNodeText(children.props.children).replace(/\n$/, "");
        } else {
          rawCode = extractNodeText(children).replace(/\n$/, "");
        }

        return (
          <CodeBlock
            language={language}
            code={rawCode}
            onLoadCode={onLoadCode}
          />
        );
      },
      code: ({ children }) => (
        <code className="rounded bg-zinc-800/90 px-1 py-0.5 font-mono text-[11px] text-sky-200">
          {children}
        </code>
      ),
      p: ({ children }) => <p className="leading-relaxed">{children}</p>,
      ul: ({ children }) => (
        <ul className="list-disc space-y-1 pl-4">{children}</ul>
      ),
      ol: ({ children }) => (
        <ol className="list-decimal space-y-1 pl-4">{children}</ol>
      ),
      li: ({ children }) => <li className="leading-relaxed">{children}</li>,
      h1: ({ children }) => (
        <h3 className="text-sm font-semibold text-zinc-100">{children}</h3>
      ),
      h2: ({ children }) => (
        <h3 className="text-xs font-semibold text-zinc-100">{children}</h3>
      ),
      h3: ({ children }) => (
        <h4 className="text-xs font-semibold text-zinc-200">{children}</h4>
      ),
      strong: ({ children }) => (
        <strong className="font-semibold text-zinc-100">{children}</strong>
      ),
      blockquote: ({ children }) => (
        <blockquote className="border-l-2 border-zinc-700 pl-3 text-zinc-300 italic">
          {children}
        </blockquote>
      ),
      a: ({ href, children }) => (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sky-400 underline hover:text-sky-300"
        >
          {children}
        </a>
      ),
      table: ({ children }) => (
        <div className="my-2 overflow-x-auto rounded border border-zinc-800">
          <table className="w-full border-collapse text-left text-[11px]">
            {children}
          </table>
        </div>
      ),
      th: ({ children }) => (
        <th className="border-b border-zinc-800 bg-zinc-900 px-2 py-1 font-semibold text-zinc-200">
          {children}
        </th>
      ),
      td: ({ children }) => (
        <td className="border-t border-zinc-800/70 px-2 py-1 text-zinc-300">
          {children}
        </td>
      ),
    }),
    [onLoadCode]
  );

  const sendMessage = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || sending) return;

    const userMsg: ChatMessage = {
      id: nextId("u"),
      role: "user",
      content: trimmed,
    };

    const history = messages
      .filter((m) => !m.isError)
      .slice(-4)
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setSending(true);

    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (byok?.apiKey) {
        headers["X-User-Api-Key"] = byok.apiKey;
        headers["X-User-Provider"] = byok.provider;
        if (byok.model) headers["X-User-Model"] = byok.model;
        if (byok.baseUrl) headers["X-User-Base-Url"] = byok.baseUrl;
      }

      const res = await fetch("/api/chat", {
        method: "POST",
        headers,
        body: JSON.stringify({
          message: trimmed,
          history,
          videoScope: scope === "all" ? "all" : activeVideoId,
          includeEditorContext,
          editorContext: includeEditorContext ? editorContext : undefined,
        }),
      });

      const data = await res.json().catch(() => ({}));

      if (res.status === 429 && data?.error === "DEMO_LIMIT_REACHED") {
        onQuotaExhausted();
        setMessages((prev) => [
          ...prev,
          {
            id: nextId("e"),
            role: "assistant",
            content:
              "Free demo chat limit reached. Click 'API Key' in the header to add your own key and keep chatting unlimited.",
            isError: true,
            isLimitError: true,
          },
        ]);
        return;
      }

      if (!res.ok) {
        setMessages((prev) => [
          ...prev,
          {
            id: nextId("e"),
            role: "assistant",
            content:
              typeof data?.error === "string"
                ? data.error
                : `Request failed (HTTP ${res.status}).`,
            isError: true,
          },
        ]);
        return;
      }

      if (typeof data.remaining === "number") {
        onQuotaRemainingChange(data.remaining);
      }

      setMessages((prev) => [
        ...prev,
        {
          id: nextId("a"),
          role: "assistant",
          content: String(data.answer ?? ""),
          citations: Array.isArray(data.citations) ? data.citations : [],
          timing:
            data.timing && typeof data.timing.totalMs === "number"
              ? data.timing
              : undefined,
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: nextId("e"),
          role: "assistant",
          content: "Network error while contacting /api/chat.",
          isError: true,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void sendMessage(input);
  };

  return (
    <section className="flex h-full min-h-[420px] flex-col overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/60 lg:min-h-0">
      {/* Compact control bar */}
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-zinc-800 bg-zinc-900 px-2.5 text-xs">
        <span className="shrink-0 font-semibold text-zinc-200">Tutor</span>

        <div className="inline-flex shrink-0 rounded border border-zinc-800 bg-zinc-950 p-0.5">
          <button
            type="button"
            onClick={() => setScope("all")}
            className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
              scope === "all"
                ? "bg-zinc-800 text-zinc-100"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Both
          </button>
          <button
            type="button"
            onClick={() => setScope("current")}
            className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
              scope === "current"
                ? "bg-zinc-800 text-zinc-100"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Current
          </button>
        </div>

        <label className="ml-auto flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-[11px] text-zinc-400 select-none">
          <input
            type="checkbox"
            checked={includeEditorContext}
            onChange={(e) => setIncludeEditorContext(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-zinc-700 bg-zinc-950 accent-sky-500"
          />
          <span>Editor context</span>
        </label>
      </div>

      {/* Scrollable message list */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {messages.length === 0 && (
          <div className="flex h-full flex-col justify-center gap-3 rounded-lg border border-dashed border-zinc-800 bg-zinc-950/40 p-4 text-xs text-zinc-400">
            <div>
              <p className="font-medium text-zinc-200">
                Ask anything about both Python courses
              </p>
              <p className="mt-1 text-[11px] text-zinc-500">
                Get grounded Markdown answers with clickable timestamps and
                one-click Load in Editor code blocks.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {STARTER_CHIPS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void sendMessage(prompt)}
                  disabled={sending}
                  className="rounded-full border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-[11px] font-medium text-zinc-200 transition-colors hover:border-sky-500/60 hover:bg-sky-500/10 hover:text-sky-200 disabled:opacity-50"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex flex-col ${
              msg.role === "user" ? "items-end" : "items-start"
            }`}
          >
            {msg.role === "assistant" && !msg.isError ? (
              <div className="w-full max-w-[96%] rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-zinc-200">
                <div className="space-y-2 text-xs leading-relaxed">
                  <Markdown
                    remarkPlugins={[remarkGfm]}
                    components={markdownComponents}
                  >
                    {msg.content}
                  </Markdown>
                </div>
              </div>
            ) : (
              <div
                className={`max-w-[92%] whitespace-pre-wrap rounded-lg px-3 py-2 text-xs leading-relaxed ${
                  msg.role === "user"
                    ? "bg-sky-600/90 text-white"
                    : "border border-rose-500/40 bg-rose-500/10 text-rose-200"
                }`}
              >
                {msg.content}
                {msg.isLimitError && (
                  <div className="mt-2">
                    <button
                      type="button"
                      onClick={onOpenByok}
                      className="rounded bg-zinc-100 px-2.5 py-1 text-[11px] font-medium text-zinc-950 hover:bg-white"
                    >
                      Open API Key Settings
                    </button>
                  </div>
                )}
              </div>
            )}

            {msg.citations && msg.citations.length > 0 && (() => {
              const fccCitations = msg.citations.filter(
                (cit) => cit.video_id === "rfscVS0vtbw"
              );
              const cbCitations = msg.citations.filter(
                (cit) => cit.video_id === "6GuyMZ-cSzE"
              );
              const hasBothCourses =
                fccCitations.length > 0 && cbCitations.length > 0;

              if (hasBothCourses) {
                const groups = [
                  {
                    id: "rfscVS0vtbw",
                    label: "freeCodeCamp",
                    items: fccCitations,
                  },
                  {
                    id: "6GuyMZ-cSzE",
                    label: "codebasics",
                    items: cbCitations,
                  },
                ];

                return (
                  <div className="mt-2 w-full max-w-[96%] rounded-lg border border-zinc-800 bg-zinc-950/70 p-2.5">
                    <p className="mb-2 text-[11px] font-medium text-zinc-400">
                      Available in both courses — choose where to watch:
                    </p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {groups.map((group) => (
                        <div
                          key={`${msg.id}-group-${group.id}`}
                          className="rounded-md border border-zinc-800/90 bg-zinc-900/60 p-2"
                        >
                          <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
                            {group.label}
                          </div>
                          <div className="flex flex-col gap-1">
                            {group.items.map((cit) => {
                              const sec = Math.max(0, Math.floor(cit.start_sec));
                              const ts = formatMmSs(sec);
                              const ytHref = `https://youtu.be/${cit.video_id}?t=${sec}`;
                              return (
                                <div
                                  key={`${msg.id}-${cit.video_id}-${cit.start_sec}`}
                                  className="flex items-center gap-1"
                                >
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onJumpTo(cit.video_id, cit.start_sec)
                                    }
                                    className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded border border-sky-500/35 bg-sky-500/10 px-2 py-1 text-left text-[11px] font-medium text-sky-300 transition-colors hover:bg-sky-500/25"
                                    title={cit.video_title}
                                  >
                                    <span className="truncate">
                                      {cit.chapter_title}
                                    </span>
                                    <span className="shrink-0 font-mono text-[10px] text-sky-200/90">
                                      {ts}
                                    </span>
                                  </button>
                                  <a
                                    href={ytHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="shrink-0 rounded border border-zinc-700 px-1.5 py-1 text-[10px] text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                                    title={`Open at ${ts} on YouTube`}
                                  >
                                    ↗
                                  </a>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              }

              return (
                <div className="mt-1.5 flex max-w-[96%] flex-wrap gap-1.5">
                  {msg.citations.map((cit) => {
                    const shortChannel = getChannelShortName(cit.video_id);
                    const sec = Math.max(0, Math.floor(cit.start_sec));
                    const ts = formatMmSs(sec);
                    const ytHref = `https://youtu.be/${cit.video_id}?t=${sec}`;
                    return (
                      <div
                        key={`${msg.id}-${cit.video_id}-${cit.start_sec}`}
                        className="inline-flex items-center gap-1"
                      >
                        <button
                          type="button"
                          onClick={() => onJumpTo(cit.video_id, cit.start_sec)}
                          className="rounded-full border border-sky-500/40 bg-sky-500/10 px-2.5 py-0.5 text-[11px] font-medium text-sky-300 transition-colors hover:bg-sky-500/25"
                          title={cit.video_title}
                        >
                          [{shortChannel} • {cit.chapter_title} @ {ts}]
                        </button>
                        <a
                          href={ytHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-full border border-zinc-700 px-1.5 py-0.5 text-[10px] text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                          title={`Open at ${ts} on YouTube`}
                        >
                          Open at {ts} ↗
                        </a>
                      </div>
                    );
                  })}
                </div>
              );
            })()}

            {msg.role === "assistant" && msg.timing && (
              <span
                className="mt-1 rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500"
                title={`Weaviate ${msg.timing.weaviateMs}ms • LLM ${msg.timing.llmMs}ms`}
              >
                {(msg.timing.totalMs / 1000).toFixed(1)}s
              </span>
            )}
          </div>
        ))}

        {sending && (
          <div className="flex items-start">
            <div className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-400">
              Searching courses &amp; thinking...
            </div>
          </div>
        )}
        <div ref={listEndRef} />
      </div>

      {/* Pinned bottom composer */}
      <form
        onSubmit={handleSubmit}
        className="flex shrink-0 items-center gap-2 border-t border-zinc-800 bg-zinc-900 p-2"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about Python or your editor code..."
          disabled={sending}
          className="flex-1 rounded-md border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-sky-500 disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          className="rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Send
        </button>
      </form>
    </section>
  );
}
