"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  ByokModal,
  loadByokSettings,
  type ByokSettings,
} from "@/components/ByokModal";
import { ChatPane } from "@/components/ChatPane";
import {
  CompilerPane,
  type CompilerPaneHandle,
  type EditorSnapshot,
} from "@/components/CompilerPane";
import {
  VideoPane,
  type CourseItem,
  type VideoPaneHandle,
} from "@/components/VideoPane";
import coursesRaw from "@/data/courses.json";

const courses = coursesRaw as CourseItem[];
const DEFAULT_VIDEO_ID = "rfscVS0vtbw";

const SPLIT_LEFT_KEY = "ison_split_left_pct_v1";
const SPLIT_VIDEO_KEY = "ison_split_video_pct_v1";
const DEFAULT_LEFT_PCT = 58;
const DEFAULT_VIDEO_PCT = 48;
const MIN_LEFT_PCT = 35;
const MAX_LEFT_PCT = 75;
const MIN_VIDEO_PCT = 30;
const MAX_VIDEO_PCT = 70;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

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
  const compilerRef = useRef<CompilerPaneHandle | null>(null);
  const workspaceRef = useRef<HTMLElement | null>(null);
  const leftColRef = useRef<HTMLDivElement | null>(null);

  const [activeVideoId, setActiveVideoId] = useState(DEFAULT_VIDEO_ID);
  const [activeChapterStart, setActiveChapterStart] = useState(0);
  const [chaptersOpen, setChaptersOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);

  const [leftPct, setLeftPct] = useState(DEFAULT_LEFT_PCT);
  const [videoPct, setVideoPct] = useState(DEFAULT_VIDEO_PCT);
  const [dragging, setDragging] = useState<"horizontal" | "vertical" | null>(
    null
  );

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
    let savedLeft: number | null = null;
    let savedVideo: number | null = null;
    try {
      const rawLeft = Number(window.localStorage.getItem(SPLIT_LEFT_KEY));
      const rawVideo = Number(window.localStorage.getItem(SPLIT_VIDEO_KEY));
      if (Number.isFinite(rawLeft) && rawLeft > 0) {
        savedLeft = clamp(rawLeft, MIN_LEFT_PCT, MAX_LEFT_PCT);
      }
      if (Number.isFinite(rawVideo) && rawVideo > 0) {
        savedVideo = clamp(rawVideo, MIN_VIDEO_PCT, MAX_VIDEO_PCT);
      }
    } catch {
      // Ignore storage access errors.
    }

    Promise.resolve().then(() => {
      if (!active) return;
      if (stored) setByok(stored);
      if (savedLeft !== null) setLeftPct(savedLeft);
      if (savedVideo !== null) setVideoPct(savedVideo);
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

  const handleLoadCode = useCallback((snippet: string) => {
    compilerRef.current?.setCode(snippet);
  }, []);

  const handleOpenByok = useCallback(() => {
    setByokMountKey((k) => k + 1);
    setByokOpen(true);
  }, []);

  const handleQuotaExhausted = useCallback(() => {
    setQuotaRemaining(0);
  }, []);

  const persistSplit = (key: string, value: number) => {
    try {
      window.localStorage.setItem(key, String(Math.round(value * 10) / 10));
    } catch {
      // Ignore storage access errors.
    }
  };

  const handleHorizontalPointerDown = (
    event: ReactPointerEvent<HTMLDivElement>
  ) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging("horizontal");
  };

  const handleHorizontalPointerMove = (
    event: ReactPointerEvent<HTMLDivElement>
  ) => {
    if (dragging !== "horizontal" || !workspaceRef.current) return;
    const rect = workspaceRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const nextPct = clamp(
      ((event.clientX - rect.left) / rect.width) * 100,
      MIN_LEFT_PCT,
      MAX_LEFT_PCT
    );
    setLeftPct(nextPct);
  };

  const handleHorizontalPointerEnd = (
    event: ReactPointerEvent<HTMLDivElement>
  ) => {
    if (dragging !== "horizontal") return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDragging(null);
    persistSplit(SPLIT_LEFT_KEY, leftPct);
  };

  const handleVerticalPointerDown = (
    event: ReactPointerEvent<HTMLDivElement>
  ) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging("vertical");
  };

  const handleVerticalPointerMove = (
    event: ReactPointerEvent<HTMLDivElement>
  ) => {
    if (dragging !== "vertical" || !leftColRef.current) return;
    const rect = leftColRef.current.getBoundingClientRect();
    if (rect.height <= 0) return;
    const nextPct = clamp(
      ((event.clientY - rect.top) / rect.height) * 100,
      MIN_VIDEO_PCT,
      MAX_VIDEO_PCT
    );
    setVideoPct(nextPct);
  };

  const handleVerticalPointerEnd = (
    event: ReactPointerEvent<HTMLDivElement>
  ) => {
    if (dragging !== "vertical") return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDragging(null);
    persistSplit(SPLIT_VIDEO_KEY, videoPct);
  };

  const workspaceStyle = {
    "--left-pct": `${leftPct}%`,
  } as CSSProperties;

  const leftColStyle = {
    "--video-pct": `${videoPct}%`,
  } as CSSProperties;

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
    <div
      className={`flex min-h-screen flex-col bg-zinc-950 text-zinc-100 lg:h-screen lg:overflow-hidden ${
        dragging === "horizontal"
          ? "cursor-col-resize select-none"
          : dragging === "vertical"
            ? "cursor-row-resize select-none"
            : ""
      }`}
    >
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

        {/* Right controls: Focus + Quota + API Key + GitHub */}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setFocusMode((prev) => !prev)}
            aria-pressed={focusMode}
            title={
              focusMode
                ? "Show Tutor chat pane"
                : "Collapse Tutor chat pane for full-width Video + Editor"
            }
            className={`hidden whitespace-nowrap rounded-md border px-2.5 py-1 text-xs font-medium transition-colors lg:inline-flex ${
              focusMode
                ? "border-sky-500/50 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25"
                : "border-zinc-700 bg-zinc-800/70 text-zinc-200 hover:bg-zinc-800 hover:text-white"
            }`}
          >
            {focusMode ? "Exit Focus" : "Focus"}
          </button>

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

      {/* Main Single-Viewport Resizable Workspace */}
      <main
        ref={workspaceRef}
        style={workspaceStyle}
        className={`grid flex-1 grid-cols-1 gap-2 p-2 lg:min-h-0 lg:gap-0 lg:overflow-hidden ${
          focusMode
            ? "lg:grid-cols-1"
            : "lg:grid-cols-[minmax(0,var(--left-pct))_8px_minmax(0,1fr)]"
        }`}
      >
        {/* Left Column: Video + Vertical Handle + Python Workbench */}
        <div
          ref={leftColRef}
          style={leftColStyle}
          className="grid min-h-0 grid-cols-1 gap-2 lg:h-full lg:grid-rows-[minmax(0,var(--video-pct))_8px_minmax(0,1fr)] lg:gap-0 lg:overflow-hidden"
        >
          <div className="flex min-h-0 flex-col lg:overflow-hidden">
            <VideoPane
              ref={videoRef}
              activeVideoId={activeVideoId}
              onActiveVideoChange={setActiveVideoId}
              onActiveChapterChange={setActiveChapterStart}
              disablePointerEvents={dragging !== null}
            />
          </div>

          {/* Vertical Resize Handle (desktop only) */}
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize video and editor panes"
            tabIndex={0}
            onPointerDown={handleVerticalPointerDown}
            onPointerMove={handleVerticalPointerMove}
            onPointerUp={handleVerticalPointerEnd}
            onPointerCancel={handleVerticalPointerEnd}
            onDoubleClick={() => {
              setVideoPct(DEFAULT_VIDEO_PCT);
              persistSplit(SPLIT_VIDEO_KEY, DEFAULT_VIDEO_PCT);
            }}
            className="group hidden cursor-row-resize items-center justify-center lg:flex"
            title="Drag to resize Video / Editor (double-click to reset)"
          >
            <div
              className={`h-1 w-12 rounded-full transition-colors ${
                dragging === "vertical"
                  ? "bg-sky-500"
                  : "bg-zinc-800 group-hover:bg-sky-500/70"
              }`}
            />
          </div>

          <div className="flex min-h-0 flex-col lg:overflow-hidden">
            <CompilerPane ref={compilerRef} onContextChange={setEditorContext} />
          </div>
        </div>

        {/* Horizontal Resize Handle (desktop only, hidden in Focus mode) */}
        {!focusMode && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize left workspace and chat pane"
            tabIndex={0}
            onPointerDown={handleHorizontalPointerDown}
            onPointerMove={handleHorizontalPointerMove}
            onPointerUp={handleHorizontalPointerEnd}
            onPointerCancel={handleHorizontalPointerEnd}
            onDoubleClick={() => {
              setLeftPct(DEFAULT_LEFT_PCT);
              persistSplit(SPLIT_LEFT_KEY, DEFAULT_LEFT_PCT);
            }}
            className="group hidden cursor-col-resize items-center justify-center lg:flex"
            title="Drag to resize Workspace / Chat (double-click to reset)"
          >
            <div
              className={`h-12 w-1 rounded-full transition-colors ${
                dragging === "horizontal"
                  ? "bg-sky-500"
                  : "bg-zinc-800 group-hover:bg-sky-500/70"
              }`}
            />
          </div>
        )}

        {/* Right Column: Full-height Chat (hidden on desktop when Focus mode is active) */}
        <div
          className={`flex min-h-0 flex-col lg:h-full lg:overflow-hidden ${
            focusMode ? "lg:hidden" : ""
          }`}
        >
          <ChatPane
            activeVideoId={activeVideoId}
            editorContext={editorContext}
            byok={byok}
            onJumpTo={handleJumpTo}
            onLoadCode={handleLoadCode}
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
