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
}

interface VideoPaneProps {
  activeVideoId: string;
  onActiveVideoChange: (videoId: string) => void;
}

interface YTPlayer {
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  playVideo: () => void;
  loadVideoById: (options: { videoId: string; startSeconds?: number }) => void;
  cueVideoById: (options: { videoId: string; startSeconds?: number }) => void;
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
      };
    }
  ) => YTPlayer;
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const courses = coursesRaw as CourseItem[];

function formatTimestamp(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatMmSs(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export const VideoPane = forwardRef<VideoPaneHandle, VideoPaneProps>(
  function VideoPane({ activeVideoId, onActiveVideoChange }, ref) {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const playerRef = useRef<YTPlayer | null>(null);
    const playerReadyRef = useRef(false);
    const activeVideoIdRef = useRef<string>(activeVideoId);
    const currentLoadedIdRef = useRef<string>(activeVideoId);
    const pendingJumpRef = useRef<{ videoId: string; startSec: number } | null>(
      null
    );

    const [activeChapterStart, setActiveChapterStart] = useState<number>(0);
    const [lastJumpSec, setLastJumpSec] = useState<number>(0);

    useEffect(() => {
      activeVideoIdRef.current = activeVideoId;
    }, [activeVideoId]);

    const activeCourse = useMemo(
      () => courses.find((c) => c.id === activeVideoId) ?? courses[0],
      [activeVideoId]
    );

    const executeJump = useCallback(
      (videoId: string, startSec: number) => {
        const clampedSec = Math.max(0, Math.floor(startSec));
        const targetCourse = courses.find((c) => c.id === videoId);
        if (targetCourse && videoId !== activeVideoIdRef.current) {
          activeVideoIdRef.current = videoId;
          onActiveVideoChange(videoId);
        }

        if (targetCourse) {
          let matchedStart = 0;
          for (const ch of targetCourse.chapters) {
            if (clampedSec >= ch.start_time) matchedStart = ch.start_time;
          }
          setActiveChapterStart(matchedStart);
        }
        setLastJumpSec(clampedSec);

        const player = playerRef.current;
        if (!player || !playerReadyRef.current) {
          pendingJumpRef.current = { videoId, startSec: clampedSec };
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
      [onActiveVideoChange]
    );

    useImperativeHandle(
      ref,
      () => ({
        jumpTo: executeJump,
      }),
      [executeJump]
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

    const handleTabClick = (courseId: string) => {
      if (courseId === activeVideoIdRef.current) return;
      activeVideoIdRef.current = courseId;
      onActiveVideoChange(courseId);
      setActiveChapterStart(0);
      setLastJumpSec(0);

      const player = playerRef.current;
      if (!player || !playerReadyRef.current) {
        currentLoadedIdRef.current = courseId;
        pendingJumpRef.current = { videoId: courseId, startSec: 0 };
        return;
      }
      currentLoadedIdRef.current = courseId;
      player.cueVideoById({ videoId: courseId, startSeconds: 0 });
    };

    const fallbackHref = `https://youtu.be/${activeCourse?.id ?? activeVideoId}?t=${lastJumpSec}`;

    return (
      <section className="flex flex-col rounded-lg border border-zinc-800 bg-zinc-900/60 overflow-hidden">
        {/* Course selector tabs + YouTube fallback link */}
        <div className="flex items-center gap-1 border-b border-zinc-800 bg-zinc-900 px-2 py-2 overflow-x-auto">
          {courses.map((course) => {
            const isActive = course.id === activeCourse?.id;
            return (
              <button
                key={course.id}
                type="button"
                onClick={() => handleTabClick(course.id)}
                className={`shrink-0 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  isActive
                    ? "bg-zinc-100 text-zinc-950"
                    : "text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                }`}
                title={course.title}
              >
                {course.channel}
              </button>
            );
          })}
          <a
            href={fallbackHref}
            target="_blank"
            rel="noopener noreferrer"
            className="ml-auto shrink-0 rounded border border-zinc-700 px-2 py-1 text-[11px] text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
            title="Open current position directly on YouTube"
          >
            Open at {formatMmSs(lastJumpSec)} ↗
          </a>
        </div>

        {/* YouTube IFrame container */}
        <div className="relative aspect-video w-full bg-black">
          <div ref={mountRef} className="h-full w-full" />
        </div>

        {/* Chapter list */}
        <div className="border-t border-zinc-800">
          <div className="flex items-center justify-between px-3 py-1.5 text-[11px] font-medium uppercase tracking-wide text-zinc-400 bg-zinc-900/80 border-b border-zinc-800/80">
            <span>Chapters</span>
            <span>{activeCourse?.chapters.length ?? 0} sections</span>
          </div>
          <div className="max-h-40 overflow-y-auto divide-y divide-zinc-800/60">
            {activeCourse?.chapters.map((chapter) => {
              const isSelected = activeChapterStart === chapter.start_time;
              return (
                <button
                  key={`${activeCourse.id}-${chapter.start_time}-${chapter.title}`}
                  type="button"
                  onClick={() => executeJump(activeCourse.id, chapter.start_time)}
                  className={`flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-xs transition-colors ${
                    isSelected
                      ? "bg-sky-500/15 text-sky-200"
                      : "text-zinc-300 hover:bg-zinc-800/70"
                  }`}
                >
                  <span className="w-14 shrink-0 font-mono text-[11px] text-zinc-400">
                    {formatTimestamp(chapter.start_time)}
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
        </div>
      </section>
    );
  }
);
