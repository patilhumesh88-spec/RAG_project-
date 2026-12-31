"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

export interface EditorSnapshot {
  code: string;
  stdin: string;
  stdout: string;
  stderr: string;
}

interface CompilerPaneProps {
  onContextChange: (snapshot: EditorSnapshot) => void;
}

const EXECUTION_TIMEOUT_MS = 5000;

const STARTER_CODE = `# Try editing and running Python right in your browser!
student = {
    "name": "Alex",
    "course": "Python for AI",
    "scores": [88, 94, 91],
}

avg = sum(student["scores"]) / len(student["scores"])
print(f"{student['name']} - {student['course']}")
print(f"Average score: {avg:.1f}")
`;

type WorkerStatus = "idle" | "loading" | "ready" | "running" | "error";

export function CompilerPane({ onContextChange }: CompilerPaneProps) {
  const [code, setCode] = useState(STARTER_CODE);
  const [stdin, setStdin] = useState("");
  const [stdout, setStdout] = useState("");
  const [stderr, setStderr] = useState("");
  const [status, setStatus] = useState<WorkerStatus>("idle");
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [initializing, setInitializing] = useState(false);

  const workerRef = useRef<Worker | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const runIdRef = useRef(0);
  const isRunningRef = useRef(false);

  const clearTimer = useCallback(() => {
    if (timeoutRef.current !== null) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, []);

  const spawnWorker = useCallback(() => {
    if (workerRef.current) {
      workerRef.current.terminate();
      workerRef.current = null;
    }

    const worker = new Worker("/pyodide-worker.js");
    worker.onmessage = (event) => {
      const msg = event.data ?? {};
      if (msg.type === "status") {
        if (msg.status === "loading") {
          setInitializing(true);
          setStatus((prev) => (prev === "running" ? prev : "loading"));
        } else if (msg.status === "ready") {
          setInitializing(false);
          setStatus((prev) => (prev === "running" ? prev : "ready"));
        } else if (msg.status === "error") {
          clearTimer();
          isRunningRef.current = false;
          setInitializing(false);
          setStatus("error");
          setStderr(
            `Failed to load Pyodide: ${String(msg.error ?? "unknown error")}`
          );
        }
        return;
      }

      if (msg.type === "result" && msg.id === runIdRef.current) {
        clearTimer();
        isRunningRef.current = false;
        setInitializing(false);
        setStdout(String(msg.stdout ?? ""));
        setStderr(String(msg.stderr ?? ""));
        setStatus("ready");
      }
    };

    worker.onerror = (err) => {
      clearTimer();
      isRunningRef.current = false;
      setInitializing(false);
      setStatus("error");
      setStderr(err.message || "Pyodide worker encountered an error.");
    };

    workerRef.current = worker;
    return worker;
  }, [clearTimer]);

  // Only clean up on unmount; do NOT load Pyodide until the first click of Run.
  useEffect(() => {
    return () => {
      clearTimer();
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
    };
  }, [clearTimer]);

  useEffect(() => {
    onContextChange({ code, stdin, stdout, stderr });
  }, [code, stdin, stdout, stderr, onContextChange]);

  const handleRun = () => {
    const isFirstLoad = workerRef.current === null;
    const worker = workerRef.current ?? spawnWorker();
    const id = runIdRef.current + 1;
    runIdRef.current = id;
    isRunningRef.current = true;
    setStdout("");
    setStderr("");
    setStatusNote(null);
    if (isFirstLoad) {
      setInitializing(true);
    }
    setStatus("running");

    clearTimer();
    timeoutRef.current = setTimeout(() => {
      if (!isRunningRef.current || runIdRef.current !== id) return;
      isRunningRef.current = false;
      runIdRef.current += 1;
      setInitializing(false);
      spawnWorker();
      setStatus("ready");
      setStatusNote("Timed out (5s)");
      setStderr(
        "Execution timed out after 5 seconds (possible infinite loop). Worker restarted."
      );
    }, EXECUTION_TIMEOUT_MS);

    worker.postMessage({ type: "run", id, code, stdin });
  };

  const handleStop = () => {
    clearTimer();
    if (!isRunningRef.current && status !== "loading") return;
    isRunningRef.current = false;
    runIdRef.current += 1;
    setInitializing(false);
    spawnWorker();
    setStatus("ready");
    setStatusNote("Stopped");
    setStderr((prev) =>
      prev ? `${prev}\nExecution stopped.` : "Execution stopped."
    );
  };

  const handleClear = () => {
    setStdout("");
    setStderr("");
    setStatusNote(null);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Tab") return;
    event.preventDefault();
    const el = event.currentTarget;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const next = `${code.slice(0, start)}    ${code.slice(end)}`;
    setCode(next);
    requestAnimationFrame(() => {
      el.selectionStart = start + 4;
      el.selectionEnd = start + 4;
    });
  };

  const badgeLabel = statusNote
    ? statusNote
    : initializing
      ? "Loading Python..."
      : status === "running"
        ? "Running..."
        : status === "error"
          ? "Error"
          : status === "ready"
            ? "Python Ready"
            : "Lazy (loads on Run)";

  return (
    <section className="flex flex-1 flex-col rounded-lg border border-zinc-800 bg-zinc-900/60 overflow-hidden min-h-[280px]">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-800 bg-zinc-900 px-3 py-2">
        <span className="text-xs font-semibold text-zinc-200">
          Python Sandbox
        </span>
        <span className="rounded bg-zinc-800 px-2 py-0.5 text-[10px] font-medium text-zinc-400">
          {badgeLabel}
        </span>

        <div className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleRun}
            disabled={status === "running"}
            className="rounded-md bg-emerald-600 px-3 py-1 text-xs font-medium text-white transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Run
          </button>
          <button
            type="button"
            onClick={handleStop}
            disabled={status !== "running" && status !== "loading"}
            className="rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Stop
          </button>
          <button
            type="button"
            onClick={handleClear}
            className="rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-200"
          >
            Clear
          </button>
        </div>
      </div>

      {/* Code editor */}
      <textarea
        value={code}
        onChange={(e) => setCode(e.target.value)}
        onKeyDown={handleKeyDown}
        spellCheck={false}
        aria-label="Python code editor"
        className="min-h-[140px] flex-1 resize-y border-b border-zinc-800 bg-zinc-950 p-3 font-mono text-xs leading-relaxed text-zinc-100 outline-none focus:ring-1 focus:ring-inset focus:ring-sky-500/60"
      />

      {/* Stdin + Output */}
      <div className="grid grid-cols-1 gap-px bg-zinc-800 sm:grid-cols-3">
        <div className="flex flex-col bg-zinc-950/90 p-2">
          <label
            htmlFor="compiler-stdin"
            className="mb-1 text-[10px] font-medium uppercase tracking-wide text-zinc-500"
          >
            Input (stdin)
          </label>
          <textarea
            id="compiler-stdin"
            value={stdin}
            onChange={(e) => setStdin(e.target.value)}
            spellCheck={false}
            placeholder="Optional input lines..."
            rows={3}
            className="w-full flex-1 resize-none rounded border border-zinc-800 bg-zinc-900/70 p-2 font-mono text-xs text-zinc-200 placeholder-zinc-600 outline-none focus:border-zinc-600"
          />
        </div>

        <div className="flex flex-col bg-zinc-950/90 p-2 sm:col-span-2">
          <span className="mb-1 text-[10px] font-medium uppercase tracking-wide text-zinc-500">
            Output
          </span>
          <pre className="min-h-[68px] max-h-36 flex-1 overflow-auto whitespace-pre-wrap break-words rounded border border-zinc-800 bg-zinc-900/70 p-2 font-mono text-xs">
            {initializing && (
              <span className="text-sky-300">
                Loading Python runtime (first run only)...
              </span>
            )}
            {!initializing && stdout && (
              <span className="text-emerald-300">{stdout}</span>
            )}
            {!initializing && stderr && (
              <span className="text-rose-400">{stderr}</span>
            )}
            {!initializing && !stdout && !stderr && (
              <span className="text-zinc-600">Click Run to execute code.</span>
            )}
          </pre>
        </div>
      </div>
    </section>
  );
}
