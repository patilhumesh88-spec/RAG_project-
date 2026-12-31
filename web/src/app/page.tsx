"use client";

import { useCallback, useRef, useState } from "react";
import { ChatPane } from "@/components/ChatPane";
import { CompilerPane, type EditorSnapshot } from "@/components/CompilerPane";
import { VideoPane, type VideoPaneHandle } from "@/components/VideoPane";

const DEFAULT_VIDEO_ID = "rfscVS0vtbw";

export default function HomePage() {
  const videoRef = useRef<VideoPaneHandle | null>(null);
  const [activeVideoId, setActiveVideoId] = useState(DEFAULT_VIDEO_ID);
  const [editorContext, setEditorContext] = useState<EditorSnapshot>({
    code: "",
    stdin: "",
    stdout: "",
    stderr: "",
  });

  const handleJumpTo = useCallback((videoId: string, startSec: number) => {
    videoRef.current?.jumpTo(videoId, startSec);
  }, []);

  return (
    <div className="flex min-h-screen flex-col bg-zinc-950 text-zinc-100">
      <header className="flex items-center justify-between border-b border-zinc-800 bg-zinc-900/90 px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-sky-600 text-xs font-bold text-white">
            Py
          </span>
          <h1 className="text-sm font-semibold tracking-tight text-zinc-100">
            ISON Python Workspace
          </h1>
          <span className="hidden text-xs text-zinc-500 sm:inline">
            Dual-Video RAG • In-Browser Pyodide
          </span>
        </div>

        <a
          href="https://github.com/patilhumesh88-spec/RAG_project-"
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-md border border-zinc-700 px-2.5 py-1 text-xs text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
        >
          GitHub
        </a>
      </header>

      <main className="grid flex-1 grid-cols-1 gap-3 p-3 lg:grid-cols-12 lg:h-[calc(100vh-49px)] lg:overflow-hidden">
        <div className="flex flex-col gap-3 lg:col-span-7 lg:min-h-0 lg:overflow-y-auto">
          <VideoPane
            ref={videoRef}
            activeVideoId={activeVideoId}
            onActiveVideoChange={setActiveVideoId}
          />
          <CompilerPane onContextChange={setEditorContext} />
        </div>

        <div className="lg:col-span-5 lg:min-h-0 lg:h-full">
          <ChatPane
            activeVideoId={activeVideoId}
            editorContext={editorContext}
            onJumpTo={handleJumpTo}
          />
        </div>
      </main>
    </div>
  );
}
