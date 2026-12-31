"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ByokModal,
  loadByokSettings,
  type ByokSettings,
} from "@/components/ByokModal";
import { ChatPane } from "@/components/ChatPane";
import { CompilerPane, type EditorSnapshot } from "@/components/CompilerPane";
import {
  VideoPane,
  type CourseItem,
  type VideoPaneHandle,
} from "@/components/VideoPane";
import coursesRaw from "@/data/courses.json";

const courses = coursesRaw as CourseItem[];
const DEFAULT_VIDEO_ID = "rfscVS0vtbw";

function formatChapterTimestamp(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function getShortChannel(channel: string): string {
  return channel.replace(/\.org$/i, "");
}

export default function HomePage() {
  const videoRef = useRef<VideoPaneHandle | null>(null);
  const [activeVideoId, setActiveVideoId] = useState(DEFAULT_VIDEO_ID);
  const [activeChapterStart, setActiveChapterStart] = useState(0);
  const [chaptersOpen, setChaptersOpen] = useState(false);

  const [editorContext, setEditorContext] = useState<EditorSnapshot>({
    code: "",
    stdin: "",
    stdout: "",
    stderr: "",
  });

  const [quotaRemaining, setQuotaRemaining] = useState<number | null>(null);
  const [quotaLimit, setQuotaLimit] = useState<number>(20);
  const [globalExhausted, setGlobalExhausted] = useState(false);

  const [byok, setByok] = useState<ByokSettings | null>(null);
  const [byokOpen, setByokOpen] = useState(false);
  const [byokMountKey, setByokMountKey] = useState(0);

  const activeCourse = useMemo(
    () => courses.find((c) => c.id === activeVideoId) ?? courses[0],
    [activeVideoId]
  );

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
        // Leave fallback badge if offline.
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!chaptersOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setChaptersOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [chaptersOpen]);

  const handleJumpTo = useCallback((videoId: string, startSec: number) => {
    videoRef.current?.jumpTo(videoId, startSec);
  }, []);

  const handleCourseSwitch = useCallback((videoId: string) => {
    videoRef.current?.switchCourse(videoId);
  }, []);

  const handleOpenByok = useCallback(() => {
    setByokMountKey((k) => k + 1);
    setByokOpen(true);
  }, []);

  const handleQuotaExhausted = useCallback(() => {
    setQuotaRemaining(0);
  }, []);

  const quotaBadge = byok
    ? {
        text: `BYOK (${byok.provider})`,
        className:
          "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
      }
    : globalExhausted
      ? {
          text: `0/${quotaLimit} free`,
          className: "border-rose-500/40 bg-rose-500/10 text-rose-300",
        }
      : {
          text:
            quotaRemaining !== null
              ? `${quotaRemaining}/${quotaLimit} free`
              : `—/${quotaLimit} free`,
          className: "border-zinc-700 bg-zinc-800/80 text-zinc-300",
        };

  return (
    <div className="flex min-h-screen flex-col bg-zinc-950 text-zinc-100 lg:h-screen lg:overflow-hidden">
      {/* Compact 48px top header */}
      <header className="relative z-30 flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b border-zinc-800 bg-zinc-900/95 px-3 py-1.5 lg:h-12 lg:flex-nowrap lg:py-0">
        {/* Brand */}
        <div className="flex shrink-0 items-center gap-2">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-sky-600 text-[11px] font-bold text-white">
            Py
          </span>
          <h1 className="whitespace-nowrap text-sm font-semibold tracking-tight text-zinc-100">
            ISON Python
          </h1>
        </div>

        <span className="hidden h-5 w-px bg-zinc-800 sm:block" />

        {/* 2-course switcher tabs */}
        <nav
          aria-label="Course switcher"
          className="flex shrink-0 items-center rounded-md border border-zinc-800 bg-zinc-950 p-0.5"
        >
          {courses.map((course) => {
            const isActive = course.id === activeCourse?.id;
            return (
              <button
                key={course.id}
                type="button"
                onClick={() => handleCourseSwitch(course.id)}
                title={course.title}
                className={`whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  isActive
                    ? "bg-zinc-100 text-zinc-950"
                    : "text-zinc-400 hover:bg-zinc-800/80 hover:text-zinc-100"
                }`}
              >
                {getShortChannel(course.channel)}
              </button>
            );
          })}
        </nav>

        {/* Chapters slide-over toggle */}
        <button
          type="button"
          onClick={() => setChaptersOpen((prev) => !prev)}
          aria-expanded={chaptersOpen}
          aria-controls="chapters-drawer"
          className={`flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
            chaptersOpen
              ? "border-sky-500/50 bg-sky-500/15 text-sky-200"
              : "border-zinc-700 bg-zinc-800/70 text-zinc-200 hover:bg-zinc-800 hover:text-white"
          }`}
        >
          <span>Chapters</span>
          <span className="rounded bg-zinc-950/70 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
            {activeCourse?.chapters.length ?? 0}
          </span>
        </button>

        {/* Right controls: Quota + API Key + GitHub */}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <span
            className={`whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${quotaBadge.className}`}
            title={
              byok
                ? `Using your own ${byok.provider} key`
                : `Hosted demo chats remaining (${quotaLimit} per IP)`
            }
          >
            {quotaBadge.text}
          </span>
          <button
            type="button"
            onClick={handleOpenByok}
            className="whitespace-nowrap rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-700 hover:text-white"
          >
            API Key
          </button>
          <a
            href="https://github.com/patilhumesh88-spec/RAG_project-"
            target="_blank"
            rel="noopener noreferrer"
            className="hidden whitespace-nowrap rounded-md border border-zinc-700 px-2.5 py-1 text-xs text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white sm:inline-flex"
          >
            GitHub
          </a>
        </div>
      </header>

      {/* Slide-over Chapters Drawer */}
      {chaptersOpen && (
        <div className="fixed inset-0 top-12 z-40 flex">
          <div
            className="fixed inset-0 top-12 bg-black/55 backdrop-blur-[1px]"
            onClick={() => setChaptersOpen(false)}
            aria-hidden="true"
          />
          <aside
            id="chapters-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Course chapters"
            className="relative z-10 flex h-full w-80 max-w-[90vw] flex-col border-r border-zinc-800 bg-zinc-900 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-zinc-800 px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-zinc-100">
                  {getShortChannel(activeCourse?.channel ?? "")} Chapters
                </p>
                <p className="truncate text-[11px] text-zinc-400">
                  {activeCourse?.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setChaptersOpen(false)}
                className="ml-2 shrink-0 rounded-md border border-zinc-700 px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800 hover:text-white"
              >
                Close
              </button>
            </div>

            <div className="flex-1 divide-y divide-zinc-800/60 overflow-y-auto">
              {activeCourse?.chapters.map((chapter) => {
                const isSelected = activeChapterStart === chapter.start_time;
                return (
                  <button
                    key={`${activeCourse.id}-${chapter.start_time}-${chapter.title}`}
                    type="button"
                    onClick={() => {
                      handleJumpTo(activeCourse.id, chapter.start_time);
                      setChaptersOpen(false);
                    }}
                    className={`flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs transition-colors ${
                      isSelected
                        ? "bg-sky-500/15 text-sky-200"
                        : "text-zinc-300 hover:bg-zinc-800/80"
                    }`}
                  >
                    <span className="w-14 shrink-0 font-mono text-[11px] text-zinc-400">
                      {formatChapterTimestamp(chapter.start_time)}
                    </span>
                    <span className="truncate">{chapter.title}</span>
                    {!chapter.browser_runnable && (
                      <span className="ml-auto shrink-0 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                        Local IDE
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </aside>
        </div>
      )}

      {/* Main Single-Viewport Workspace */}
      <main className="grid flex-1 grid-cols-1 gap-2 p-2 lg:min-h-0 lg:grid-cols-[minmax(0,58fr)_minmax(0,42fr)] lg:overflow-hidden">
        {/* Left Column: Video (~48%) + Python Workbench (~52%) */}
        <div className="flex min-h-0 flex-col gap-2 lg:h-full lg:overflow-hidden">
          <div className="flex min-h-0 flex-col lg:flex-[48] lg:overflow-hidden">
            <VideoPane
              ref={videoRef}
              activeVideoId={activeVideoId}
              onActiveVideoChange={setActiveVideoId}
              onActiveChapterChange={setActiveChapterStart}
            />
          </div>
          <div className="flex min-h-0 flex-col lg:flex-[52] lg:overflow-hidden">
            <CompilerPane onContextChange={setEditorContext} />
          </div>
        </div>

        {/* Right Column: Full-height Chat */}
        <div className="flex min-h-0 flex-col lg:h-full lg:overflow-hidden">
          <ChatPane
            activeVideoId={activeVideoId}
            editorContext={editorContext}
            byok={byok}
            onJumpTo={handleJumpTo}
            onOpenByok={handleOpenByok}
            onQuotaRemainingChange={setQuotaRemaining}
            onQuotaExhausted={handleQuotaExhausted}
          />
        </div>
      </main>

      <ByokModal
        key={byokMountKey}
        open={byokOpen}
        initialSettings={byok}
        onClose={() => setByokOpen(false)}
        onSave={(settings) => setByok(settings)}
        onForget={() => setByok(null)}
      />
    </div>
  );
}
