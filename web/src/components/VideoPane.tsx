"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import coursesRaw from "@/data/courses.json";

export interface CourseChapter {
  title: string;
  start_time: number;
  end_time: number;
  browser_runnable: boolean;
}

export interface CourseItem {
  id: string;
  title: string;
  channel: string;
  duration_sec: number;
  chapters: CourseChapter[];
}

export interface VideoPaneHandle {
  jumpTo: (videoId: string, startSec: number) => void;
  switchCourse: (videoId: string) => void;
}

interface VideoPaneProps {
  activeVideoId: string;
  onActiveVideoChange: (videoId: string) => void;
  onActiveChapterChange?: (startSec: number) => void;
  disablePointerEvents?: boolean;
}

interface YTPlayer {
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  playVideo: () => void;
  loadVideoById: (options: { videoId: string; startSeconds?: number }) => void;
  cueVideoById: (options: { videoId: string; startSeconds?: number }) => void;
  getCurrentTime?: () => number;
  getDuration?: () => number;
  getIframe?: () => HTMLIFrameElement;
  destroy: () => void;
}

interface YTNamespace {
  Player: new (
    element: HTMLElement | string,
    config: {
      videoId: string;
      playerVars?: Record<string, number | string>;
      events?: {
        onReady?: (event: { target: YTPlayer }) => void;
        onStateChange?: (event: { target: YTPlayer; data: number }) => void;
      };
    }
  ) => YTPlayer;
  PlayerState?: {
    UNSTARTED: number;
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

type FocusOverlayMode = "none" | "paused" | "ended";

const YT_STATE_ENDED = 0;
const YT_STATE_PLAYING = 1;
const YT_STATE_PAUSED = 2;

const courses = coursesRaw as CourseItem[];

function formatMmSs(seconds: number): string {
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

function findChapterForTime(course: CourseItem | undefined, sec: number): CourseChapter | undefined {
  if (!course || course.chapters.length === 0) return undefined;
  let matched = course.chapters[0];
  for (const ch of course.chapters) {
    if (sec >= ch.start_time) matched = ch;
  }
  return matched;
}

export const VideoPane = forwardRef<VideoPaneHandle, VideoPaneProps>(
  function VideoPane(
    {
      activeVideoId,
      onActiveVideoChange,
      onActiveChapterChange,
      disablePointerEvents = false,
    },
    ref
  ) {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const playerRef = useRef<YTPlayer | null>(null);
    const playerReadyRef = useRef(false);
    const activeVideoIdRef = useRef<string>(activeVideoId);
    const currentLoadedIdRef = useRef<string>(activeVideoId);
    const pendingJumpRef = useRef<{
      videoId: string;
      startSec: number;
      autoplay: boolean;
    } | null>(null);

    const [lastJumpSec, setLastJumpSec] = useState<number>(0);
    const [overlayMode, setOverlayMode] = useState<FocusOverlayMode>("none");

    useEffect(() => {
      activeVideoIdRef.current = activeVideoId;
    }, [activeVideoId]);

    const activeCourse = useMemo(
      () => courses.find((c) => c.id === activeVideoId) ?? courses[0],
      [activeVideoId]
    );

    const otherCourse = useMemo(
      () => courses.find((c) => c.id !== activeCourse?.id) ?? courses[0],
      [activeCourse]
    );

    const currentChapter = useMemo(
      () => findChapterForTime(activeCourse, lastJumpSec),
      [activeCourse, lastJumpSec]
    );

    const syncChapter = useCallback(
      (videoId: string, sec: number) => {
        const course = courses.find((c) => c.id === videoId);
        const chapter = findChapterForTime(course, sec);
        onActiveChapterChange?.(chapter?.start_time ?? 0);
      },
      [onActiveChapterChange]
    );

    const executeJump = useCallback(
      (videoId: string, startSec: number) => {
        const clampedSec = Math.max(0, Math.floor(startSec));
        const targetCourse = courses.find((c) => c.id === videoId);
        if (targetCourse && videoId !== activeVideoIdRef.current) {
          activeVideoIdRef.current = videoId;
          onActiveVideoChange(videoId);
        }

        syncChapter(videoId, clampedSec);
        setLastJumpSec(clampedSec);
        setOverlayMode("none");

        const player = playerRef.current;
        if (!player || !playerReadyRef.current) {
          pendingJumpRef.current = {
            videoId,
            startSec: clampedSec,
            autoplay: true,
          };
          return;
        }

        if (currentLoadedIdRef.current === videoId) {
          player.seekTo(clampedSec, true);
          player.playVideo();
        } else {
          currentLoadedIdRef.current = videoId;
          player.loadVideoById({ videoId, startSeconds: clampedSec });
        }
      },
      [onActiveVideoChange, syncChapter]
    );

    const executeSwitchCourse = useCallback(
      (videoId: string) => {
        if (videoId === activeVideoIdRef.current) return;
        activeVideoIdRef.current = videoId;
        onActiveVideoChange(videoId);
        syncChapter(videoId, 0);
        setLastJumpSec(0);
        setOverlayMode("none");

        const player = playerRef.current;
        if (!player || !playerReadyRef.current) {
          currentLoadedIdRef.current = videoId;
          pendingJumpRef.current = { videoId, startSec: 0, autoplay: false };
          return;
        }
        currentLoadedIdRef.current = videoId;
        player.cueVideoById({ videoId, startSeconds: 0 });
      },
      [onActiveVideoChange, syncChapter]
    );

    useImperativeHandle(
      ref,
      () => ({
        jumpTo: executeJump,
        switchCourse: executeSwitchCourse,
      }),
      [executeJump, executeSwitchCourse]
    );

    // Mount YT.Player strictly ONCE (empty dependency array).
    useEffect(() => {
      let cancelled = false;

      const setIframeAllow = (player: YTPlayer) => {
        try {
          const iframe = player.getIframe?.();
          if (iframe) {
            iframe.setAttribute(
              "allow",
              "autoplay; encrypted-media; picture-in-picture"
            );
          }
        } catch {
          // Ignore if iframe handle isn't exposed yet.
        }
      };

      const initPlayer = () => {
        if (cancelled || !mountRef.current || !window.YT?.Player) return;
        if (playerRef.current) return;

        const player = new window.YT.Player(mountRef.current, {
          videoId: currentLoadedIdRef.current,
          playerVars: {
            autoplay: 0,
            rel: 0,
            iv_load_policy: 3,
            playsinline: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: (event) => {
              if (cancelled) return;
              playerReadyRef.current = true;
              setIframeAllow(event.target);

              const pending = pendingJumpRef.current;
              if (pending) {
                pendingJumpRef.current = null;
                if (pending.autoplay) {
                  if (currentLoadedIdRef.current === pending.videoId) {
                    event.target.seekTo(pending.startSec, true);
                    event.target.playVideo();
                  } else {
                    currentLoadedIdRef.current = pending.videoId;
                    event.target.loadVideoById({
                      videoId: pending.videoId,
                      startSeconds: Math.floor(pending.startSec),
                    });
                  }
                } else {
                  currentLoadedIdRef.current = pending.videoId;
                  event.target.cueVideoById({
                    videoId: pending.videoId,
                    startSeconds: Math.floor(pending.startSec),
                  });
                }
              }
            },
            onStateChange: (event) => {
              if (cancelled) return;
              const state = event.data;
              const endedState = window.YT?.PlayerState?.ENDED ?? YT_STATE_ENDED;
              const playingState =
                window.YT?.PlayerState?.PLAYING ?? YT_STATE_PLAYING;
              const pausedState =
                window.YT?.PlayerState?.PAUSED ?? YT_STATE_PAUSED;

              if (state === playingState) {
                setOverlayMode("none");
              } else if (state === pausedState) {
                const current = Math.floor(event.target.getCurrentTime?.() ?? 0);
                setLastJumpSec(current);
                setOverlayMode("paused");
              } else if (state === endedState) {
                setOverlayMode("ended");
              }
            },
          },
        });

        playerRef.current = player;
        setIframeAllow(player);
      };

      if (window.YT?.Player) {
        initPlayer();
      } else {
        const previousReady = window.onYouTubeIframeAPIReady;
        window.onYouTubeIframeAPIReady = () => {
          previousReady?.();
          initPlayer();
        };

        const existingScript = document.querySelector(
          'script[src="https://www.youtube.com/iframe_api"]'
        );
        if (!existingScript) {
          const script = document.createElement("script");
          script.src = "https://www.youtube.com/iframe_api";
          script.async = true;
          document.head.appendChild(script);
        }
      }

      return () => {
        cancelled = true;
        playerReadyRef.current = false;
        if (playerRef.current) {
          playerRef.current.destroy();
          playerRef.current = null;
        }
      };
    }, []);

    const handleResume = () => {
      setOverlayMode("none");
      playerRef.current?.playVideo();
    };

    const handleSkip = (deltaSec: number) => {
      const player = playerRef.current;
      if (!player) return;
      const now = player.getCurrentTime?.() ?? lastJumpSec;
      const duration = player.getDuration?.() ?? 0;
      const maxTime = duration > 0 ? duration : Number.POSITIVE_INFINITY;
      const target = Math.max(0, Math.min(maxTime, Math.floor(now + deltaSec)));
      setLastJumpSec(target);
      syncChapter(activeVideoIdRef.current, target);
      setOverlayMode("none");
      player.seekTo(target, true);
      player.playVideo();
    };

    const handleReplay = () => {
      setLastJumpSec(0);
      syncChapter(activeVideoIdRef.current, 0);
      setOverlayMode("none");
      playerRef.current?.seekTo(0, true);
      playerRef.current?.playVideo();
    };

    const handleWatchOtherCourse = () => {
      if (!otherCourse) return;
      executeJump(otherCourse.id, 0);
    };

    const fallbackHref = `https://youtu.be/${activeCourse?.id ?? activeVideoId}?t=${lastJumpSec}`;

    return (
      <section className="flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/60">
        {/* YouTube IFrame + Distraction-Free Focus Overlay */}
        <div
          className={`relative aspect-video w-full min-h-0 flex-1 bg-black lg:aspect-auto ${
            disablePointerEvents ? "pointer-events-none" : ""
          }`}
        >
          <div ref={mountRef} className="h-full w-full" />

          {overlayMode === "paused" && (
            <div
              className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-zinc-950/82 p-4 backdrop-blur-sm"
              role="region"
              aria-label="Video paused controls"
            >
              <div className="text-center">
                <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                  Paused • {getShortChannel(activeCourse?.channel ?? "")}
                </p>
                {currentChapter && (
                  <p className="mt-0.5 max-w-md truncate text-xs font-medium text-zinc-200">
                    {currentChapter.title}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={handleResume}
                  className="rounded-md bg-sky-600 px-4 py-1.5 text-xs font-semibold text-white shadow transition-colors hover:bg-sky-500"
                >
                  Resume
                </button>
                <button
                  type="button"
                  onClick={() => handleSkip(-10)}
                  className="rounded-md border border-zinc-700 bg-zinc-900/90 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 hover:text-white"
                >
                  -10s
                </button>
                <button
                  type="button"
                  onClick={() => handleSkip(10)}
                  className="rounded-md border border-zinc-700 bg-zinc-900/90 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 hover:text-white"
                >
                  +10s
                </button>
                {otherCourse && otherCourse.id !== activeCourse?.id && (
                  <button
                    type="button"
                    onClick={handleWatchOtherCourse}
                    className="rounded-md border border-zinc-700 bg-zinc-900/90 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 hover:text-white"
                  >
                    Switch to {getShortChannel(otherCourse.channel)}
                  </button>
                )}
              </div>
            </div>
          )}

          {overlayMode === "ended" && (
            <div
              className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-zinc-950/94 p-4 backdrop-blur-sm"
              role="region"
              aria-label="Video completed controls"
            >
              <div className="text-center">
                <p className="text-[11px] font-medium uppercase tracking-wider text-emerald-400">
                  Course Complete
                </p>
                <p className="mt-1 max-w-md truncate text-sm font-semibold text-zinc-100">
                  {activeCourse?.title}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={handleReplay}
                  className="rounded-md bg-sky-600 px-4 py-1.5 text-xs font-semibold text-white shadow transition-colors hover:bg-sky-500"
                >
                  Replay
                </button>
                {otherCourse && otherCourse.id !== activeCourse?.id && (
                  <button
                    type="button"
                    onClick={handleWatchOtherCourse}
                    className="rounded-md border border-zinc-700 bg-zinc-900 px-4 py-1.5 text-xs font-medium text-zinc-100 transition-colors hover:bg-zinc-800"
                  >
                    Watch {getShortChannel(otherCourse.channel)}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Thin 28px bar with fallback YouTube link */}
        <div className="flex h-7 shrink-0 items-center gap-2 border-t border-zinc-800 bg-zinc-900 px-2.5 text-[11px]">
          <span className="truncate text-zinc-400">
            <span className="font-medium text-zinc-200">
              {getShortChannel(activeCourse?.channel ?? "")}
            </span>
            {currentChapter ? ` • ${currentChapter.title}` : ""}
          </span>
          <a
            href={fallbackHref}
            target="_blank"
            rel="noopener noreferrer"
            className="ml-auto shrink-0 rounded px-1.5 py-0.5 text-[11px] text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
            title="Open current position directly on YouTube"
          >
            Open at {formatMmSs(lastJumpSec)} ↗
          </a>
        </div>
      </section>
    );
  }
);
