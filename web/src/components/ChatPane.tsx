"use client";

import {
  forwardRef,
  isValidElement,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  ArrowUp,
  BookOpen,
  Check,
  Code2,
  Copy,
  ExternalLink,
  GitCompareArrows,
  Repeat,
  Sparkles,
  Trash2,
  Zap,
} from "lucide-react";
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

export interface ChatPaneHandle {
  askWithEditorContext: (prompt: string) => void;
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

const STARTER_PROMPTS = [
  {
    title: "Dictionaries in both courses",
    description: "Compare how freeCodeCamp & codebasics teach dicts",
    icon: GitCompareArrows,
    accentClass: "text-fcc",
  },
  {
    title: "Explain for loops",
    description: "Walkthrough with runnable examples and timestamps",
    icon: Repeat,
    accentClass: "text-fg-secondary",
  },
  {
    title: "How does FastAPI work?",
    description: "Jump straight to the AI API section in codebasics",
    icon: Zap,
    accentClass: "text-cb",
  },
] as const;

function getChannelShortName(videoId: string): string {
  const channel = courses.find((c) => c.id === videoId)?.channel ?? videoId;
  return channel.replace(/\.org$/i, "");
}

function getInstructorAccent(videoId: string) {
  if (videoId === "rfscVS0vtbw") {
    return {
      dot: "bg-fcc",
      chip: "border-emerald-500/30 bg-emerald-500/8 text-emerald-700 hover:border-emerald-500/50 hover:bg-emerald-500/15 dark:text-emerald-300",
      time: "text-emerald-600/80 dark:text-emerald-200/80",
      label: "text-emerald-700 dark:text-emerald-400",
    };
  }
  return {
    dot: "bg-cb",
    chip: "border-sky-500/30 bg-sky-500/8 text-sky-700 hover:border-sky-500/50 hover:bg-sky-500/15 dark:text-sky-300",
    time: "text-sky-600/80 dark:text-sky-200/80",
    label: "text-sky-700 dark:text-sky-400",
  };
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
    <div className="my-2 overflow-hidden rounded-md border border-line bg-code-bg">
      <div className="flex items-center justify-between gap-2 border-b border-line bg-elevated/70 px-2.5 py-1 text-[10px]">
        <span className="font-mono font-medium uppercase tracking-wider text-fg-muted">
          {language || "code"}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded border border-line bg-surface px-1.5 py-0.5 font-medium text-fg-secondary transition-colors hover:text-fg"
          >
            {copied ? (
              <Check className="h-2.5 w-2.5 text-emerald-500" />
            ) : (
              <Copy className="h-2.5 w-2.5" />
            )}
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>
          <button
            type="button"
            onClick={handleLoad}
            className="inline-flex items-center gap-1 rounded border border-sky-500/35 bg-sky-500/10 px-1.5 py-0.5 font-medium text-sky-700 transition-colors hover:bg-sky-500/20 dark:text-sky-300"
          >
            {loaded ? (
              <Check className="h-2.5 w-2.5 text-emerald-500" />
            ) : (
              <Code2 className="h-2.5 w-2.5" />
            )}
            <span>{loaded ? "Loaded" : "Load in Editor"}</span>
          </button>
        </div>
      </div>
      <pre className="overflow-x-auto p-2.5 font-mono text-[11px] leading-relaxed text-fg">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export const ChatPane = forwardRef<ChatPaneHandle, ChatPaneProps>(
  function ChatPane(
    {
      activeVideoId,
      editorContext,
      byok,
      onJumpTo,
      onLoadCode,
      onOpenByok,
      onQuotaRemainingChange,
      onQuotaExhausted,
    },
    ref
  ) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [loadingStage, setLoadingStage] = useState<0 | 1>(0);
  const [scope, setScope] = useState<"all" | "current">("all");
  const [includeEditorContext, setIncludeEditorContext] = useState(true);

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const msgCounterRef = useRef(0);
  const latestEditorRef = useRef<EditorSnapshot>(editorContext);
  const sendMessageRef = useRef<
    (rawText: string, forceEditorContext?: boolean) => Promise<void>
  >(async () => {});

  useEffect(() => {
    latestEditorRef.current = editorContext;
  }, [editorContext]);

  useImperativeHandle(
    ref,
    () => ({
      askWithEditorContext: (prompt: string) => {
        setIncludeEditorContext(true);
        void sendMessageRef.current(prompt, true);
      },
    }),
    []
  );

  const nextId = (prefix: "u" | "a" | "e") => {
    msgCounterRef.current += 1;
    return `${prefix}-${msgCounterRef.current}`;
  };

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  useEffect(() => {
    if (!sending) return;
    const timer = setTimeout(() => {
      setLoadingStage(1);
    }, 900);
    return () => clearTimeout(timer);
  }, [sending]);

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
        <code className="rounded border border-line-subtle bg-code-inline px-1.5 py-0.5 font-mono text-[11px] text-fg">
          {children}
        </code>
      ),
      p: ({ children }) => (
        <p className="my-1.5 leading-[1.6] first:mt-0 last:mb-0">{children}</p>
      ),
      ul: ({ children }) => (
        <ul className="my-2 list-disc space-y-1.5 pl-5 text-fg-secondary marker:text-fg-muted">
          {children}
        </ul>
      ),
      ol: ({ children }) => (
        <ol className="my-2 list-decimal space-y-1.5 pl-5 text-fg-secondary marker:text-fg-muted">
          {children}
        </ol>
      ),
      li: ({ children }) => (
        <li className="pl-0.5 leading-[1.55] text-fg">{children}</li>
      ),
      h1: ({ children }) => (
        <h3 className="mt-3 mb-1.5 text-[13px] font-semibold tracking-tight text-fg first:mt-0">
          {children}
        </h3>
      ),
      h2: ({ children }) => (
        <h2 className="mt-3 mb-1.5 text-[13px] font-semibold tracking-tight text-fg first:mt-0">
          {children}
        </h2>
      ),
      h3: ({ children }) => (
        <h3 className="mt-2.5 mb-1 text-xs font-semibold tracking-tight text-fg first:mt-0">
          {children}
        </h3>
      ),
      strong: ({ children }) => (
        <strong className="font-semibold text-fg">{children}</strong>
      ),
      blockquote: ({ children }) => (
        <blockquote className="my-2 rounded-r border-l-2 border-cb/50 bg-elevated/40 py-1.5 pl-3 pr-2 text-fg-secondary italic">
          {children}
        </blockquote>
      ),
      hr: () => <hr className="my-3 border-line-subtle" />,
      a: ({ href, children }) => (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-cb underline decoration-cb/40 underline-offset-2 hover:decoration-cb"
        >
          {children}
        </a>
      ),
      table: ({ children }) => (
        <div className="my-2 overflow-x-auto rounded-md border border-line">
          <table className="w-full border-collapse text-left text-[11px]">
            {children}
          </table>
        </div>
      ),
      th: ({ children }) => (
        <th className="border-b border-line bg-elevated px-2.5 py-1.5 font-medium text-fg">
          {children}
        </th>
      ),
      td: ({ children }) => (
        <td className="border-t border-line-subtle px-2.5 py-1.5 text-fg-secondary">
          {children}
        </td>
      ),
    }),
    [onLoadCode]
  );

  const sendMessage = async (rawText: string, forceEditorContext = false) => {
    const trimmed = rawText.trim();
    if (!trimmed || sending) return;

    const shouldIncludeEditor = forceEditorContext || includeEditorContext;
    const activeEditor = latestEditorRef.current;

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
    setLoadingStage(0);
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
          includeEditorContext: shouldIncludeEditor,
          editorContext: shouldIncludeEditor ? activeEditor : undefined,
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

  useEffect(() => {
    sendMessageRef.current = sendMessage;
  });

  const handleClearChat = () => {
    if (sending || messages.length === 0) return;
    setMessages([]);
    setInput("");
    setLoadingStage(0);
  };

  const loadingText =
    loadingStage === 0
      ? scope === "all"
        ? "Searching both courses..."
        : "Searching current course..."
      : "Drafting grounded reply...";

  return (
    <section className="flex h-full min-h-[420px] flex-col overflow-hidden rounded-lg border border-line bg-surface lg:min-h-0">
      {/* Compact control bar */}
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line bg-elevated/70 px-2.5 text-xs">
        <span className="inline-flex shrink-0 items-center gap-1.5 font-semibold text-fg">
          <BookOpen className="h-3.5 w-3.5 text-fg-secondary" />
          <span>Tutor</span>
        </span>

        <div className="inline-flex shrink-0 rounded-md border border-line bg-app p-0.5">
          <button
            type="button"
            onClick={() => setScope("all")}
            className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
              scope === "all"
                ? "bg-surface text-fg shadow-xs ring-1 ring-line-subtle"
                : "text-fg-muted hover:text-fg"
            }`}
          >
            Both
          </button>
          <button
            type="button"
            onClick={() => setScope("current")}
            className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
              scope === "current"
                ? "bg-surface text-fg shadow-xs ring-1 ring-line-subtle"
                : "text-fg-muted hover:text-fg"
            }`}
          >
            Current
          </button>
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-2">
          <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-[11px] text-fg-secondary select-none">
            <input
              type="checkbox"
              checked={includeEditorContext}
              onChange={(e) => setIncludeEditorContext(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-line bg-app accent-sky-500"
            />
            <span>Editor context</span>
          </label>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleClearChat}
              disabled={sending}
              title="Clear chat history"
              aria-label="Clear chat history"
              className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-1.5 py-0.5 text-[11px] font-medium text-fg-muted transition-colors hover:bg-subtle hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Trash2 className="h-3 w-3" />
              <span className="hidden sm:inline">Clear</span>
            </button>
          )}
        </div>
      </div>

      {/* Scrollable message list */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {messages.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center gap-5 px-3 py-6 text-center">
            <div className="flex flex-col items-center gap-2">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-elevated text-fg-secondary">
                <Sparkles className="h-4 w-4" />
              </span>
              <h2 className="text-sm font-semibold tracking-tight text-fg">
                Course Tutor
              </h2>
              <p className="max-w-xs text-xs text-fg-muted">
                Grounded answers with exact timestamps across both Python courses.
              </p>
            </div>

            <div className="grid w-full max-w-sm grid-cols-1 gap-2 text-left">
              {STARTER_PROMPTS.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.title}
                    type="button"
                    onClick={() => void sendMessage(item.title)}
                    disabled={sending}
                    className="group flex items-start gap-3 rounded-lg border border-line bg-subtle p-3 transition-all duration-150 hover:-translate-y-0.5 hover:border-fg-muted/40 hover:bg-elevated/70 hover:shadow-sm disabled:opacity-50"
                  >
                    <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-surface">
                      <Icon className={`h-3.5 w-3.5 ${item.accentClass}`} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-medium text-fg">
                        {item.title}
                      </span>
                      <span className="mt-0.5 block text-[11px] text-fg-muted">
                        {item.description}
                      </span>
                    </span>
                  </button>
                );
              })}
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
              <div className="w-full max-w-[97%] rounded-lg border border-line-subtle bg-subtle/60 px-3 py-2.5 text-fg">
                <div className="space-y-2 text-[12.5px] leading-[1.6]">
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
                className={`max-w-[90%] whitespace-pre-wrap rounded-lg px-3 py-2 text-xs leading-relaxed ${
                  msg.role === "user"
                    ? "bg-fg font-medium text-app"
                    : "border border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-200"
                }`}
              >
                {msg.content}
                {msg.isLimitError && (
                  <div className="mt-2 flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={onOpenByok}
                      className="rounded-md bg-fg px-2.5 py-1 text-[11px] font-medium text-app transition-opacity hover:opacity-90"
                    >
                      Open API Key Settings
                    </button>
                    <button
                      type="button"
                      onClick={onOpenByok}
                      className="text-[11px] font-medium text-cb underline decoration-cb/40 underline-offset-2 transition-colors hover:decoration-cb"
                    >
                      How does this work?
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
                  <div className="mt-2 w-full max-w-[97%] rounded-lg border border-line bg-subtle p-2.5">
                    <p className="mb-2 text-[10px] font-medium uppercase tracking-wider text-fg-muted">
                      Covered in both courses
                    </p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {groups.map((group) => {
                        const accent = getInstructorAccent(group.id);
                        return (
                          <div
                            key={`${msg.id}-group-${group.id}`}
                            className="rounded-md border border-line bg-surface p-2"
                          >
                            <div className="mb-1.5 flex items-center gap-1.5">
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${accent.dot}`}
                              />
                              <span
                                className={`text-[10px] font-semibold uppercase tracking-wide ${accent.label}`}
                              >
                                {group.label}
                              </span>
                            </div>
                            <div className="flex flex-col gap-1">
                              {group.items.map((cit) => {
                                const sec = Math.max(
                                  0,
                                  Math.floor(cit.start_sec)
                                );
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
                                      className={`flex min-w-0 flex-1 items-center justify-between gap-2 rounded border px-2 py-1 text-left text-[11px] font-medium transition-colors ${accent.chip}`}
                                      title={cit.video_title}
                                    >
                                      <span className="truncate">
                                        {cit.chapter_title}
                                      </span>
                                      <span
                                        className={`shrink-0 font-mono text-[10px] ${accent.time}`}
                                      >
                                        {ts}
                                      </span>
                                    </button>
                                    <a
                                      href={ytHref}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex shrink-0 items-center justify-center rounded border border-line bg-elevated/60 p-1 text-fg-muted transition-colors hover:text-fg"
                                      title={`Open at ${ts} on YouTube`}
                                    >
                                      <ExternalLink className="h-2.5 w-2.5" />
                                    </a>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              }

              return (
                <div className="mt-1.5 flex max-w-[97%] flex-wrap gap-1.5">
                  {msg.citations.map((cit) => {
                    const shortChannel = getChannelShortName(cit.video_id);
                    const sec = Math.max(0, Math.floor(cit.start_sec));
                    const ts = formatMmSs(sec);
                    const ytHref = `https://youtu.be/${cit.video_id}?t=${sec}`;
                    const accent = getInstructorAccent(cit.video_id);
                    return (
                      <div
                        key={`${msg.id}-${cit.video_id}-${cit.start_sec}`}
                        className="inline-flex items-center gap-1"
                      >
                        <button
                          type="button"
                          onClick={() => onJumpTo(cit.video_id, cit.start_sec)}
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${accent.chip}`}
                          title={cit.video_title}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${accent.dot}`}
                          />
                          <span>{shortChannel}</span>
                          <span className="opacity-60">·</span>
                          <span className="max-w-[180px] truncate">
                            {cit.chapter_title}
                          </span>
                          <span className={`font-mono text-[10px] ${accent.time}`}>
                            {ts}
                          </span>
                        </button>
                        <a
                          href={ytHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-0.5 rounded-full border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px] text-fg-muted transition-colors hover:text-fg"
                          title={`Open at ${ts} on YouTube`}
                        >
                          <span>{ts}</span>
                          <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      </div>
                    );
                  })}
                </div>
              );
            })()}

            {msg.role === "assistant" && msg.timing && (
              <span
                className="mt-1 font-mono text-[10px] text-fg-muted"
                title={`Weaviate ${msg.timing.weaviateMs}ms · LLM ${msg.timing.llmMs}ms`}
              >
                {(msg.timing.totalMs / 1000).toFixed(1)}s
              </span>
            )}
          </div>
        ))}

        {sending && (
          <div className="flex items-start">
            <div className="inline-flex items-center gap-2 rounded-lg border border-line bg-subtle px-3 py-2 text-xs text-fg-secondary">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cb opacity-60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-cb" />
              </span>
              <span className="animate-pulse font-medium">{loadingText}</span>
            </div>
          </div>
        )}
        <div ref={listEndRef} />
      </div>

      {/* Pinned bottom composer */}
      <form
        onSubmit={handleSubmit}
        className="flex shrink-0 items-center gap-2 border-t border-line bg-elevated/60 p-2"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about Python or your editor code..."
          disabled={sending}
          className="flex-1 rounded-md border border-line bg-surface px-3 py-1.5 text-xs text-fg placeholder:text-fg-muted outline-none transition-colors focus:border-cb disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          aria-label="Send message"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-fg text-app transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-35"
        >
          <ArrowUp className="h-4 w-4" />
        </button>
      </form>
    </section>
  );
  }
);
