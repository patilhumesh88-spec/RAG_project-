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
import CodeMirror, {
  EditorSelection,
  EditorView,
  Prec,
  keymap,
} from "@uiw/react-codemirror";
import { python } from "@codemirror/lang-python";
import { oneDark } from "@codemirror/theme-one-dark";

export interface EditorSnapshot {
  code: string;
  stdin: string;
  stdout: string;
  stderr: string;
}

export interface CompilerPaneHandle {
  setCode: (nextCode: string) => void;
}

interface CompilerPaneProps {
  onContextChange: (snapshot: EditorSnapshot) => void;
}

const EXECUTION_TIMEOUT_MS = 5000;
const INDENT = "    ";

const STARTER_CODE = `# Try editing and running Python right in your browser!
# Press Ctrl+Enter (or Cmd+Enter) to run.
student = {
    "name": "Alex",
    "course": "Python for AI",
    "scores": [88, 94, 91],
}

avg = sum(student["scores"]) / len(student["scores"])
print(f"{student['name']} - {student['course']}")
print(f"Average score: {avg:.1f}")
`;

const ideEditorTheme = EditorView.theme({
  "&": {
    height: "100%",
    backgroundColor: "#09090b",
    color: "#f4f4f5",
    fontSize: "12px",
  },
  ".cm-scroller": {
    overflow: "auto",
    fontFamily: "var(--font-geist-mono), ui-monospace, SFMono-Regular, monospace",
    lineHeight: "1.6",
  },
  ".cm-content": {
    padding: "10px 0",
  },
  ".cm-gutters": {
    backgroundColor: "#09090b",
    color: "#52525b",
    borderRight: "1px solid #27272a",
  },
  ".cm-activeLine": {
    backgroundColor: "rgba(39, 39, 42, 0.55)",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "rgba(39, 39, 42, 0.55)",
    color: "#a1a1aa",
  },
  ".cm-cursor, .cm-dropCursor": {
    borderLeftColor: "#38bdf8",
  },
  "&.cm-focused": {
    outline: "none",
  },
  ".cm-selectionBackground, ::selection": {
    backgroundColor: "rgba(14, 165, 233, 0.25) !important",
  },
});

const indentFourSpaces = (view: EditorView): boolean => {
  const { state } = view;
  const changes = state.changeByRange((range) => {
    if (range.empty) {
      return {
        changes: { from: range.from, to: range.to, insert: INDENT },
        range: EditorSelection.cursor(range.from + INDENT.length),
      };
    }
    const startLine = state.doc.lineAt(range.from);
    const endLine = state.doc.lineAt(range.to);
    const lineChanges: Array<{ from: number; to: number; insert: string }> = [];
    for (let ln = startLine.number; ln <= endLine.number; ln++) {
      const line = state.doc.line(ln);
      lineChanges.push({ from: line.from, to: line.from, insert: INDENT });
    }
    const added = INDENT.length * lineChanges.length;
    const isForward = range.anchor <= range.head;
    return {
      changes: lineChanges,
      range: EditorSelection.range(
        isForward ? range.from + INDENT.length : range.to + added,
        isForward ? range.to + added : range.from + INDENT.length
      ),
    };
  });
  view.dispatch(changes);
  return true;
};

const unindentFourSpaces = (view: EditorView): boolean => {
  const { state } = view;
  const line = state.doc.lineAt(state.selection.main.from);
  const leadingMatch = line.text.match(/^ {1,4}/);
  if (!leadingMatch) return true;
  const removeCount = leadingMatch[0].length;
  view.dispatch({
    changes: { from: line.from, to: line.from + removeCount, insert: "" },
  });
  return true;
};

type WorkerStatus = "idle" | "loading" | "ready" | "running" | "error";
type ConsoleTab = "output" | "input";

export const CompilerPane = forwardRef<CompilerPaneHandle, CompilerPaneProps>(
  function CompilerPane({ onContextChange }, ref) {
    const [code, setCode] = useState(STARTER_CODE);
    const [stdin, setStdin] = useState("");
    const [stdout, setStdout] = useState("");
    const [stderr, setStderr] = useState("");
    const [status, setStatus] = useState<WorkerStatus>("idle");
    const [statusNote, setStatusNote] = useState<string | null>(null);
    const [initializing, setInitializing] = useState(false);
    const [activeTab, setActiveTab] = useState<ConsoleTab>("output");

    const workerRef = useRef<Worker | null>(null);
    const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const runIdRef = useRef(0);
    const isRunningRef = useRef(false);
    const runHandlerRef = useRef<() => void>(() => {});
    const editorViewRef = useRef<EditorView | null>(null);

    const needsStdin = useMemo(() => /\binput\s*\(/.test(code), [code]);

    useImperativeHandle(
      ref,
      () => ({
        setCode: (nextCode: string) => {
          setCode(nextCode);
          setStatusNote("Loaded snippet");
          setActiveTab("output");
          requestAnimationFrame(() => {
            editorViewRef.current?.focus();
          });
        },
      }),
      []
    );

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

    const handleRun = useCallback(() => {
      if (isRunningRef.current) return;
      const isFirstLoad = workerRef.current === null;
      const worker = workerRef.current ?? spawnWorker();
      const id = runIdRef.current + 1;
      runIdRef.current = id;
      isRunningRef.current = true;
      setActiveTab("output");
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
        setStatus("idle");
        setStatusNote("Timed out (5s)");
        setStderr(
          "Execution timed out after 5 seconds (possible infinite loop). Worker restarted."
        );
      }, EXECUTION_TIMEOUT_MS);

      worker.postMessage({ type: "run", id, code, stdin });
    }, [clearTimer, code, spawnWorker, stdin]);

    useEffect(() => {
      runHandlerRef.current = handleRun;
    }, [handleRun]);

    const extensions = useMemo(
      () => [
        python(),
        ideEditorTheme,
        Prec.high(
          keymap.of([
            {
              key: "Mod-Enter",
              run: () => {
                runHandlerRef.current();
                return true;
              },
            },
            {
              key: "Tab",
              run: indentFourSpaces,
            },
            {
              key: "Shift-Tab",
              run: unindentFourSpaces,
            },
          ])
        ),
      ],
      []
    );

    const handleStop = () => {
      clearTimer();
      if (!isRunningRef.current && status !== "loading") return;
      isRunningRef.current = false;
      runIdRef.current += 1;
      setInitializing(false);
      spawnWorker();
      setStatus("idle");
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

    const badgeLabel = statusNote
      ? statusNote
      : initializing
        ? "Loading..."
        : status === "running"
          ? "Running..."
          : status === "error"
            ? "Error"
            : status === "ready"
              ? "Ready"
              : "Lazy";

    return (
      <section className="grid h-full min-h-[280px] grid-cols-1 gap-px overflow-hidden rounded-lg border border-zinc-800 bg-zinc-800 sm:min-h-0 sm:grid-cols-[minmax(0,60fr)_minmax(0,40fr)]">
        {/* Left Pane (60%): CodeMirror 6 Python Editor + Compact Toolbar */}
        <div className="flex h-full min-h-0 flex-col overflow-hidden bg-zinc-950">
          <div className="flex h-9 shrink-0 items-center gap-2 border-b border-zinc-800 bg-zinc-900 px-2.5">
            <span className="text-xs font-semibold text-zinc-200">Python</span>
            <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-medium text-zinc-400">
              {badgeLabel}
            </span>
            <span className="hidden text-[10px] text-zinc-500 xl:inline">
              Ctrl/Cmd+Enter
            </span>

            <div className="ml-auto flex items-center gap-1">
              <button
                type="button"
                onClick={handleRun}
                disabled={status === "running"}
                title="Run code (Ctrl+Enter / Cmd+Enter)"
                className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Run
              </button>
              <button
                type="button"
                onClick={handleStop}
                disabled={status !== "running" && status !== "loading"}
                className="rounded border border-zinc-700 bg-zinc-800 px-2 py-1 text-[11px] font-medium text-zinc-200 transition-colors hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Stop
              </button>
              <button
                type="button"
                onClick={handleClear}
                className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-200"
              >
                Clear
              </button>
            </div>
          </div>

          <div className="min-h-[160px] flex-1 overflow-hidden sm:min-h-0">
            <CodeMirror
              value={code}
              height="100%"
              className="h-full"
              theme={oneDark}
              extensions={extensions}
              onChange={(val) => setCode(val)}
              onCreateEditor={(view) => {
                editorViewRef.current = view;
              }}
              basicSetup={{
                lineNumbers: true,
                highlightActiveLine: true,
                highlightActiveLineGutter: true,
                foldGutter: false,
                bracketMatching: true,
                closeBrackets: true,
                autocompletion: true,
                indentOnInput: true,
                highlightSelectionMatches: true,
                tabSize: 4,
              }}
            />
          </div>
        </div>

        {/* Right Pane (40%): Tabbed Console (Output / Input) */}
        <div className="flex h-full min-h-0 flex-col overflow-hidden bg-zinc-950">
          <div
            role="tablist"
            aria-label="Console tabs"
            className="flex h-9 shrink-0 items-center gap-1 border-b border-zinc-800 bg-zinc-900 px-2"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "output"}
              onClick={() => setActiveTab("output")}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[11px] font-medium transition-colors ${
                activeTab === "output"
                  ? "bg-zinc-800 text-zinc-100"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <span>Output</span>
              {activeTab !== "output" && stderr && (
                <span
                  className="h-1.5 w-1.5 rounded-full bg-rose-400"
                  aria-label="Has error output"
                />
              )}
              {activeTab !== "output" && !stderr && stdout && (
                <span
                  className="h-1.5 w-1.5 rounded-full bg-emerald-400"
                  aria-label="Has output"
                />
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "input"}
              onClick={() => setActiveTab("input")}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[11px] font-medium transition-colors ${
                activeTab === "input"
                  ? "bg-zinc-800 text-zinc-100"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
              title={
                needsStdin
                  ? "Your code uses input() — provide stdin lines here"
                  : "Optional stdin lines for input()"
              }
            >
              <span>Input (stdin)</span>
              {needsStdin && (
                <span
                  className="h-1.5 w-1.5 rounded-full bg-amber-400"
                  aria-label="Code uses input()"
                />
              )}
            </button>
          </div>

          <div className="flex min-h-[100px] flex-1 flex-col overflow-hidden sm:min-h-0">
            {activeTab === "output" ? (
              <pre
                role="tabpanel"
                className="h-full min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words bg-zinc-950 p-3 font-mono text-xs"
              >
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
                  <span className="text-zinc-600">
                    Click Run or press Ctrl/Cmd+Enter.
                  </span>
                )}
              </pre>
            ) : (
              <textarea
                role="tabpanel"
                id="compiler-stdin"
                aria-label="Standard input (stdin)"
                value={stdin}
                onChange={(e) => setStdin(e.target.value)}
                spellCheck={false}
                placeholder={
                  needsStdin
                    ? "Type input() values here, one per line..."
                    : "Optional stdin lines..."
                }
                className="h-full min-h-0 w-full flex-1 resize-none overflow-auto bg-zinc-950 p-3 font-mono text-xs leading-relaxed text-zinc-200 placeholder-zinc-600 outline-none focus:ring-1 focus:ring-inset focus:ring-sky-500/50"
              />
            )}
          </div>
        </div>
      </section>
    );
  }
);
