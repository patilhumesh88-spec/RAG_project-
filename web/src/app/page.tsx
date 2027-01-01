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
  KeyRound,
  List,
  Maximize2,
  Minimize2,
  Moon,
  Search,
  Star,
  Sun,
  TerminalSquare,
  X,
} from "lucide-react";
import {
  ByokModal,
  loadByokSettings,
  type ByokSettings,
} from "@/components/ByokModal";
import { ChatPane, type ChatPaneHandle } from "@/components/ChatPane";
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

const THEME_KEY = "ison_theme_v1";
const SPLIT_LEFT_KEY = "ison_split_left_pct_v1";
const SPLIT_VIDEO_KEY = "ison_split_video_pct_v1";
const DEFAULT_LEFT_PCT = 58;
const DEFAULT_VIDEO_PCT = 48;
const MIN_LEFT_PCT = 35;
const MAX_LEFT_PCT = 75;
const MIN_VIDEO_PCT = 30;
const MAX_VIDEO_PCT = 70;

type StudioTheme = "dark" | "light";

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

function getInstructorDotClass(videoId: string): string {
  return videoId === "rfscVS0vtbw" ? "bg-fcc" : "bg-cb";
}

function applyThemeClass(theme: StudioTheme) {
  const root = document.documentElement;
  if (theme === "light") {
    root.classList.remove("dark");
    root.classList.add("light");
  } else {
    root.classList.remove("light");
    root.classList.add("dark");
  }
}

export default function HomePage() {
  const videoRef = useRef<VideoPaneHandle | null>(null);
  const compilerRef = useRef<CompilerPaneHandle | null>(null);
  const chatRef = useRef<ChatPaneHandle | null>(null);
  const workspaceRef = useRef<HTMLElement | null>(null);
  const leftColRef = useRef<HTMLDivElement | null>(null);

  const [theme, setTheme] = useState<StudioTheme>("dark");
  const [activeVideoId, setActiveVideoId] = useState(DEFAULT_VIDEO_ID);
  const [activeChapterStart, setActiveChapterStart] = useState(0);
  const [chaptersOpen, setChaptersOpen] = useState(false);
  const [chapterQuery, setChapterQuery] = useState("");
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

  const filteredChapters = useMemo(() => {
    const all = activeCourse?.chapters ?? [];
    const q = chapterQuery.trim().toLowerCase();
    if (!q) return all;
    return all.filter((ch) => ch.title.toLowerCase().includes(q));
  }, [activeCourse, chapterQuery]);

  useEffect(() => {
    let active = true;
    const stored = loadByokSettings();
    let savedLeft: number | null = null;
    let savedVideo: number | null = null;
    let savedTheme: StudioTheme | null = null;

    try {
      const rawLeft = Number(window.localStorage.getItem(SPLIT_LEFT_KEY));
      const rawVideo = Number(window.localStorage.getItem(SPLIT_VIDEO_KEY));
      const rawTheme = window.localStorage.getItem(THEME_KEY);
      if (Number.isFinite(rawLeft) && rawLeft > 0) {
        savedLeft = clamp(rawLeft, MIN_LEFT_PCT, MAX_LEFT_PCT);
      }
      if (Number.isFinite(rawVideo) && rawVideo > 0) {
        savedVideo = clamp(rawVideo, MIN_VIDEO_PCT, MAX_VIDEO_PCT);
      }
      if (rawTheme === "light" || rawTheme === "dark") {
        savedTheme = rawTheme;
      }
    } catch {
      // Ignore storage access errors.
    }

    Promise.resolve().then(() => {
      if (!active) return;
      if (stored) setByok(stored);
      if (savedLeft !== null) setLeftPct(savedLeft);
      if (savedVideo !== null) setVideoPct(savedVideo);
      if (savedTheme) {
        setTheme(savedTheme);
        applyThemeClass(savedTheme);
      }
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

  const toggleTheme = () => {
    const next: StudioTheme = theme === "dark" ? "light" : "dark";
    setTheme(next);
    applyThemeClass(next);
    try {
      window.localStorage.setItem(THEME_KEY, next);
    } catch {
      // Ignore storage access errors.
    }
  };

  const handleJumpTo = useCallback((videoId: string, startSec: number) => {
    videoRef.current?.jumpTo(videoId, startSec);
  }, []);

  const handleCourseSwitch = useCallback((videoId: string) => {
    videoRef.current?.switchCourse(videoId);
    setChapterQuery("");
  }, []);

  const handleLoadCode = useCallback((snippet: string) => {
    compilerRef.current?.setCode(snippet);
  }, []);

  const handleAskTutor = useCallback((prompt: string) => {
    setFocusMode(false);
    requestAnimationFrame(() => {
      chatRef.current?.askWithEditorContext(prompt);
    });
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
        text: `BYOK · ${byok.provider}`,
        className:
          "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
      }
    : globalExhausted
      ? {
          text: `0/${quotaLimit} free`,
          className:
            "border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300",
        }
      : {
          text:
            quotaRemaining !== null
              ? `${quotaRemaining}/${quotaLimit} free`
              : `—/${quotaLimit} free`,
          className: "border-line bg-surface text-fg-secondary",
        };

  return (
    <div
      className={`flex min-h-screen flex-col bg-app text-fg lg:h-screen lg:overflow-hidden ${
        dragging === "horizontal"
          ? "cursor-col-resize select-none"
          : dragging === "vertical"
            ? "cursor-row-resize select-none"
            : ""
      }`}
    >
      {/* Compact 48px Studio Top Header */}
      <header className="relative z-30 flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b border-line bg-surface/95 px-3 py-1.5 backdrop-blur-sm lg:h-12 lg:flex-nowrap lg:py-0">
        {/* Brand */}
        <div className="flex shrink-0 items-center gap-2">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-line bg-elevated text-fg">
            <TerminalSquare className="h-3.5 w-3.5" />
          </span>
          <h1 className="whitespace-nowrap text-[13px] font-semibold tracking-tight text-fg">
            ISON Studio
          </h1>
        </div>

        <span className="hidden h-4 w-px bg-line sm:block" />

        {/* 2-Course Switcher with Consistent Instructor Accent Dots */}
        <nav
          aria-label="Course switcher"
          className="flex shrink-0 items-center gap-0.5 rounded-md border border-line bg-app p-0.5"
        >
          {courses.map((course) => {
            const isActive = course.id === activeCourse?.id;
            return (
              <button
                key={course.id}
                type="button"
                onClick={() => handleCourseSwitch(course.id)}
                title={course.title}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium transition-all ${
                  isActive
                    ? "bg-surface text-fg shadow-xs ring-1 ring-line"
                    : "text-fg-muted hover:text-fg"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full transition-opacity ${getInstructorDotClass(
                    course.id
                  )} ${isActive ? "opacity-100" : "opacity-55"}`}
                />
                <span>{getShortChannel(course.channel)}</span>
              </button>
            );
          })}
        </nav>

        {/* Chapters Drawer Toggle */}
        <button
          type="button"
          onClick={() => {
            setChaptersOpen((prev) => !prev);
            setChapterQuery("");
          }}
          aria-expanded={chaptersOpen}
          aria-controls="chapters-drawer"
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
            chaptersOpen
              ? "border-fg-muted/40 bg-elevated text-fg"
              : "border-line bg-surface text-fg-secondary hover:bg-elevated hover:text-fg"
          }`}
        >
          <List className="h-3.5 w-3.5" />
          <span>Chapters</span>
          <span className="rounded bg-elevated px-1 py-0.5 font-mono text-[10px] leading-none text-fg-muted">
            {activeCourse?.chapters.length ?? 0}
          </span>
        </button>

        {/* Right Controls: Focus + Theme Toggle + Quota + API Key + GitHub */}
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setFocusMode((prev) => !prev)}
            aria-pressed={focusMode}
            title={
              focusMode
                ? "Show Tutor chat pane"
                : "Collapse chat for full-width Video + Editor"
            }
            className={`hidden items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 py-1 text-xs font-medium transition-colors lg:inline-flex ${
              focusMode
                ? "border-cb/40 bg-sky-500/10 text-sky-700 dark:text-sky-300"
                : "border-line bg-surface text-fg-secondary hover:bg-elevated hover:text-fg"
            }`}
          >
            {focusMode ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
            <span>{focusMode ? "Exit Focus" : "Focus"}</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={
              theme === "dark" ? "Switch to Warm Light mode" : "Switch to Dark mode"
            }
            title={theme === "dark" ? "Warm Light mode" : "Dark mode"}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface text-fg-secondary transition-colors hover:bg-elevated hover:text-fg"
          >
            {theme === "dark" ? (
              <Sun className="h-3.5 w-3.5" />
            ) : (
              <Moon className="h-3.5 w-3.5" />
            )}
          </button>

          <span
            className={`whitespace-nowrap rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-medium ${quotaBadge.className}`}
            title={
              byok
                ? `Using your own ${byok.provider} key`
                : `Hosted demo chats remaining (${quotaLimit} per IP)`
            }
          >
            {quotaBadge.text}
          </span>

          <div className="group/byok relative shrink-0">
            <button
              type="button"
              onClick={handleOpenByok}
              title="20 free demo chats included. Bring your own key for unlimited chats — stays in this tab only."
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-line bg-surface px-2.5 py-1 text-xs font-medium text-fg-secondary transition-colors hover:bg-elevated hover:text-fg"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>API Key</span>
            </button>
            <div
              role="tooltip"
              className="pointer-events-none invisible absolute top-full right-0 z-50 mt-1.5 hidden w-60 rounded-md border border-line bg-surface px-2.5 py-2 text-[11px] leading-snug text-fg-secondary opacity-0 shadow-lg transition-all duration-150 group-hover/byok:visible group-hover/byok:opacity-100 group-focus-within/byok:visible group-focus-within/byok:opacity-100 sm:block"
            >
              20 free demo chats included. Bring your own key for unlimited
              chats — stays in this tab only.
            </div>
          </div>

          <a
            href="https://github.com/patilhumesh88-spec/ison-python-studio"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Enjoying the workspace? Star the repo on GitHub"
            title="Enjoying the workspace? Star the repo!"
            className="star-cta group inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-fg-secondary transition-colors hover:border-amber-500/40 hover:bg-elevated hover:text-fg"
          >
            <svg
              viewBox="0 0 16 16"
              fill="currentColor"
              aria-hidden="true"
              className="relative z-10 h-3.5 w-3.5 shrink-0"
            >
              <path d="M8 0C3.58 0 0 3.58 0 8a8 8 0 0 0 5.47 7.59c.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.5 7.5 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8 8 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
            </svg>
            <Star className="relative z-10 h-3 w-3 shrink-0 transition-transform duration-200 group-hover:-rotate-12 group-hover:scale-110 group-hover:fill-amber-400 group-hover:text-amber-400" />
            <span className="relative z-10 hidden sm:inline">Star</span>
          </a>
        </div>
      </header>

      {/* Searchable Slide-Over Chapters Drawer */}
      {chaptersOpen && (
        <div className="fixed inset-0 top-12 z-40 flex">
          <div
            className="fixed inset-0 top-12 bg-black/45 backdrop-blur-[1px]"
            onClick={() => setChaptersOpen(false)}
            aria-hidden="true"
          />
          <aside
            id="chapters-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Course chapters"
            className="relative z-10 flex h-full w-80 max-w-[90vw] flex-col border-r border-line bg-surface shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-line px-3 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${getInstructorDotClass(
                    activeCourse?.id ?? ""
                  )}`}
                />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-fg">
                    {getShortChannel(activeCourse?.channel ?? "")} Chapters
                  </p>
                  <p className="truncate text-[11px] text-fg-muted">
                    {activeCourse?.title}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setChaptersOpen(false)}
                aria-label="Close chapters drawer"
                className="ml-2 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-line text-fg-muted transition-colors hover:bg-elevated hover:text-fg"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Quick filter input */}
            <div className="border-b border-line-subtle p-2.5">
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-fg-muted" />
                <input
                  type="text"
                  autoFocus
                  value={chapterQuery}
                  onChange={(e) => setChapterQuery(e.target.value)}
                  placeholder="Filter chapters..."
                  aria-label="Filter chapters"
                  className="w-full rounded-md border border-line bg-app py-1.5 pl-8 pr-7 text-xs text-fg placeholder:text-fg-muted outline-none transition-colors focus:border-cb"
                />
                {chapterQuery && (
                  <button
                    type="button"
                    onClick={() => setChapterQuery("")}
                    aria-label="Clear filter"
                    className="absolute right-2 rounded p-0.5 text-fg-muted hover:text-fg"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 divide-y divide-line-subtle overflow-y-auto">
              {filteredChapters.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-fg-muted">
                  No chapters match &ldquo;{chapterQuery}&rdquo;.
                </div>
              ) : (
                filteredChapters.map((chapter) => {
                  const isSelected = activeChapterStart === chapter.start_time;
                  const isFcc = activeCourse?.id === "rfscVS0vtbw";
                  const activeHighlight = isFcc
                    ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-l-2 border-fcc"
                    : "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-l-2 border-cb";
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
                          ? activeHighlight
                          : "border-l-2 border-transparent text-fg-secondary hover:bg-subtle hover:text-fg"
                      }`}
                    >
                      <span className="w-12 shrink-0 font-mono text-[11px] text-fg-muted">
                        {formatChapterTimestamp(chapter.start_time)}
                      </span>
                      <span className="truncate font-medium">
                        {chapter.title}
                      </span>
                      {!chapter.browser_runnable && (
                        <span className="ml-auto shrink-0 rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                          Local IDE
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Main Single-Viewport Resizable Studio Workspace */}
      <main
        ref={workspaceRef}
        style={workspaceStyle}
        className={`grid flex-1 grid-cols-1 gap-2 p-2 lg:min-h-0 lg:gap-0 lg:overflow-hidden ${
          focusMode
            ? "lg:grid-cols-1"
            : "lg:grid-cols-[minmax(0,var(--left-pct))_10px_minmax(0,1fr)]"
        }`}
      >
        {/* Left Column: Video + Vertical Grip Handle + Python Workbench */}
        <div
          ref={leftColRef}
          style={leftColStyle}
          className="grid min-h-0 grid-cols-1 gap-2 lg:h-full lg:grid-rows-[minmax(0,var(--video-pct))_10px_minmax(0,1fr)] lg:gap-0 lg:overflow-hidden"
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

          {/* Vertical Resize Handle with subtle grip pill */}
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
              className={`h-1 rounded-full transition-all duration-150 ${
                dragging === "vertical"
                  ? "w-14 bg-cb"
                  : "w-9 bg-line group-hover:w-14 group-hover:bg-fg-muted/60"
              }`}
            />
          </div>

          <div className="flex min-h-0 flex-col lg:overflow-hidden">
            <CompilerPane
              ref={compilerRef}
              theme={theme}
              onContextChange={setEditorContext}
              onAskTutor={handleAskTutor}
            />
          </div>
        </div>

        {/* Horizontal Resize Handle with subtle grip pill */}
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
              className={`w-1 rounded-full transition-all duration-150 ${
                dragging === "horizontal"
                  ? "h-14 bg-cb"
                  : "h-9 bg-line group-hover:h-14 group-hover:bg-fg-muted/60"
              }`}
            />
          </div>
        )}

        {/* Right Column: Full-height Chat (hidden on desktop in Focus Mode) */}
        <div
          className={`flex min-h-0 flex-col lg:h-full lg:overflow-hidden ${
            focusMode ? "lg:hidden" : ""
          }`}
        >
          <ChatPane
            ref={chatRef}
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
