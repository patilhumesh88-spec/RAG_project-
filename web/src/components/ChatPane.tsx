"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import coursesRaw from "@/data/courses.json";
import {
  ByokModal,
  loadByokSettings,
  type ByokSettings,
} from "./ByokModal";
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
  onJumpTo: (videoId: string, startSec: number) => void;
}

const courses = coursesRaw as CourseItem[];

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

export function ChatPane({
  activeVideoId,
  editorContext,
  onJumpTo,
}: ChatPaneProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [scope, setScope] = useState<"all" | "current">("all");
  const [includeEditorContext, setIncludeEditorContext] = useState(true);

  const [quotaRemaining, setQuotaRemaining] = useState<number | null>(null);
  const [quotaLimit, setQuotaLimit] = useState<number>(20);
  const [globalExhausted, setGlobalExhausted] = useState(false);

  const [byok, setByok] = useState<ByokSettings | null>(null);
  const [byokOpen, setByokOpen] = useState(false);
  const [byokMountKey, setByokMountKey] = useState(0);

  const listEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    const stored = loadByokSettings();
    Promise.resolve().then(() => {
      if (active && stored) setByok(stored);
    });

    fetch("/api/quota")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setQuotaRemaining(
          typeof data.remaining === "number" ? data.remaining : null
        );
        if (typeof data.limit === "number") setQuotaLimit(data.limit);
        setGlobalExhausted(Boolean(data.globalExhausted));
      })
      .catch(() => {
        // Leave badge as fallback text if offline.
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  const openByokModal = () => {
    setByokMountKey((k) => k + 1);
    setByokOpen(true);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || sending) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      content: trimmed,
    };

    const history = messages
      .filter((m) => !m.isError)
      .slice(-6)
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
        setQuotaRemaining(0);
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: "assistant",
            content:
              "Free demo chat limit reached. Click 'API Key' above to add your own key and keep chatting unlimited.",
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
            id: `e-${Date.now()}`,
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
        setQuotaRemaining(data.remaining);
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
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
          id: `e-${Date.now()}`,
          role: "assistant",
          content: "Network error while contacting /api/chat.",
          isError: true,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const quotaBadge = byok
    ? {
        text: `BYOK Active (${byok.provider})`,
        className:
          "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
      }
    : globalExhausted
      ? {
          text: `0 / ${quotaLimit} free chats left`,
          className: "border-rose-500/40 bg-rose-500/10 text-rose-300",
        }
      : {
          text:
            quotaRemaining !== null
              ? `${quotaRemaining} / ${quotaLimit} free chats left`
              : `— / ${quotaLimit} free chats left`,
          className: "border-zinc-700 bg-zinc-800/80 text-zinc-300",
        };

  return (
    <section className="flex h-full min-h-[520px] flex-col rounded-lg border border-zinc-800 bg-zinc-900/60 overflow-hidden">
      {/* Top bar */}
      <div className="flex items-center gap-2 border-b border-zinc-800 bg-zinc-900 px-3 py-2">
        <span className="text-xs font-semibold text-zinc-200">
          Course Tutor
        </span>
        <span
          className={`ml-auto rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${quotaBadge.className}`}
        >
          {quotaBadge.text}
        </span>
        <button
          type="button"
          onClick={openByokModal}
          className="rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-700"
        >
          API Key
        </button>
      </div>

      {/* Scope & editor context controls */}
      <div className="flex flex-wrap items-center gap-3 border-b border-zinc-800 bg-zinc-900/40 px-3 py-2 text-xs">
        <div className="inline-flex rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
          <button
            type="button"
            onClick={() => setScope("all")}
            className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
              scope === "all"
                ? "bg-zinc-800 text-zinc-100"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Both Videos
          </button>
          <button
            type="button"
            onClick={() => setScope("current")}
            className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
              scope === "current"
                ? "bg-zinc-800 text-zinc-100"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Current Video
          </button>
        </div>

        <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-zinc-400 select-none">
          <input
            type="checkbox"
            checked={includeEditorContext}
            onChange={(e) => setIncludeEditorContext(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-zinc-700 bg-zinc-950 accent-sky-500"
          />
          Include editor code &amp; output
        </label>
      </div>

      {/* Message list */}
      <div className="flex-1 space-y-3 overflow-y-auto p-3">
        {messages.length === 0 && (
          <div className="rounded-lg border border-dashed border-zinc-800 bg-zinc-950/40 p-4 text-xs text-zinc-400">
            <p className="mb-1.5 font-medium text-zinc-300">
              Ask anything about the two Python courses.
            </p>
            <p className="text-zinc-500">
              Try: &ldquo;How do dictionaries work in Python?&rdquo;, &ldquo;Explain inheritance with classes&rdquo;, or run code and ask why you hit an error.
            </p>
          </div>
        )}

        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex flex-col ${
              msg.role === "user" ? "items-end" : "items-start"
            }`}
          >
            <div
              className={`max-w-[92%] rounded-lg px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap ${
                msg.role === "user"
                  ? "bg-sky-600/90 text-white"
                  : msg.isError
                    ? "border border-rose-500/40 bg-rose-500/10 text-rose-200"
                    : "border border-zinc-800 bg-zinc-950 text-zinc-200"
              }`}
            >
              {msg.content}
              {msg.isLimitError && (
                <div className="mt-2">
                  <button
                    type="button"
                    onClick={openByokModal}
                    className="rounded bg-zinc-100 px-2.5 py-1 text-[11px] font-medium text-zinc-950 hover:bg-white"
                  >
                    Open API Key Settings
                  </button>
                </div>
              )}
            </div>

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
                  <div className="mt-2 w-full max-w-[92%] rounded-lg border border-zinc-800 bg-zinc-950/70 p-2.5">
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
                <div className="mt-1.5 flex max-w-[92%] flex-wrap gap-1.5">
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

      {/* Input form */}
      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 border-t border-zinc-800 bg-zinc-900 p-2.5"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about Python or your editor code..."
          disabled={sending}
          className="flex-1 rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-sky-500 disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          className="rounded-md bg-sky-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Send
        </button>
      </form>

      <ByokModal
        key={byokMountKey}
        open={byokOpen}
        initialSettings={byok}
        onClose={() => setByokOpen(false)}
        onSave={(settings) => setByok(settings)}
        onForget={() => setByok(null)}
      />
    </section>
  );
}
