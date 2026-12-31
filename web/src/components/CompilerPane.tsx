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
import {
  AlertTriangle,
  Bug,
  Keyboard,
  Play,
  Sparkles,
  Square,
  Terminal,
  Trash2,
} from "lucide-react";
import { detectLocalIdeIssues } from "@/lib/browserCompat";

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
  theme: "dark" | "light";
  onContextChange: (snapshot: EditorSnapshot) => void;
  onAskTutor: (prompt: string) => void;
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

function buildEditorSurfaceTheme(isDark: boolean) {
  return EditorView.theme(
    {
      "&": {
        height: "100%",
        backgroundColor: isDark ? "#111114" : "#f8f4ec",
        color: isDark ? "#f4f4f5" : "#27221c",
        fontSize: "12px",
      },
      ".cm-scroller": {
        overflow: "auto",
        fontFamily:
          "var(--font-jetbrains-mono), ui-monospace, SFMono-Regular, Menlo, monospace",
        lineHeight: "1.65",
      },
      ".cm-content": {
        padding: "10px 0",
        caretColor: isDark ? "#38bdf8" : "#256b9a",
      },
      ".cm-gutters": {
        backgroundColor: isDark ? "#111114" : "#f8f4ec",
        color: isDark ? "#52525b" : "#9c9181",
        borderRight: isDark ? "1px solid #1f1f23" : "1px solid #e6dfd3",
      },
      ".cm-lineNumbers .cm-gutterElement": {
        padding: "0 10px 0 8px",
      },
      ".cm-activeLine": {
        backgroundColor: isDark
          ? "rgba(255, 255, 255, 0.035)"
          : "rgba(39, 34, 28, 0.045)",
      },
      ".cm-activeLineGutter": {
        backgroundColor: isDark
          ? "rgba(255, 255, 255, 0.035)"
          : "rgba(39, 34, 28, 0.045)",
        color: isDark ? "#a1a1aa" : "#5c5347",
      },
      ".cm-cursor, .cm-dropCursor": {
        borderLeftColor: isDark ? "#38bdf8" : "#256b9a",
      },
      "&.cm-focused": {
        outline: "none",
      },
      ".cm-selectionBackground, ::selection": {
        backgroundColor: isDark
          ? "rgba(14, 165, 233, 0.22) !important"
          : "rgba(37, 107, 154, 0.16) !important",
      },
    },
    { dark: isDark }
  );
}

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

function formatDuration(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.round(ms)}ms`;
}

type WorkerStatus = "idle" | "loading" | "ready" | "running" | "error";
type ConsoleTab = "output" | "input";

export const CompilerPane = forwardRef<CompilerPaneHandle, CompilerPaneProps>(
  function CompilerPane({ theme, onContextChange, onAskTutor }, ref) {
    const [code, setCode] = useState(STARTER_CODE);
    const [stdin, setStdin] = useState("");
    const [stdout, setStdout] = useState("");
    const [stderr, setStderr] = useState("");
    const [status, setStatus] = useState<WorkerStatus>("idle");
    const [statusNote, setStatusNote] = useState<string | null>(null);
    const [initializing, setInitializing] = useState(false);
    const [activeTab, setActiveTab] = useState<ConsoleTab>("output");
    const [lastRunMs, setLastRunMs] = useState<number | null>(null);

    const workerRef = useRef<Worker | null>(null);
    const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const runIdRef = useRef(0);
    const runStartRef = useRef<number | null>(null);
    const isRunningRef = useRef(false);
    const runHandlerRef = useRef<() => void>(() => {});
    const editorViewRef = useRef<EditorView | null>(null);

    const isDark = theme === "dark";
    const needsStdin = useMemo(() => /\binput\s*\(/.test(code), [code]);
    const localIdeIssues = useMemo(
      () => detectLocalIdeIssues(code, stderr),
      [code, stderr]
    );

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
          if (runStartRef.current !== null) {
            setLastRunMs(performance.now() - runStartRef.current);
            runStartRef.current = null;
          }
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
      runStartRef.current = performance.now();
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
        runStartRef.current = null;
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
        buildEditorSurfaceTheme(isDark),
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
      [isDark]
    );

    const handleStop = () => {
      clearTimer();
      if (!isRunningRef.current && status !== "loading") return;
      isRunningRef.current = false;
      runIdRef.current += 1;
      runStartRef.current = null;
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
      setLastRunMs(null);
    };

    const statusMeta = initializing
      ? { dot: "bg-sky-500 animate-pulse", label: "Loading..." }
      : status === "running"
        ? { dot: "bg-amber-500 animate-pulse", label: "Running" }
        : status === "error"
          ? { dot: "bg-rose-500", label: "Error" }
          : status === "ready"
            ? { dot: "bg-emerald-500", label: "Ready" }
            : { dot: "bg-zinc-500/70", label: "Idle" };

    return (
      <section className="flex h-full min-h-[280px] flex-col overflow-hidden rounded-lg border border-line bg-surface sm:min-h-0">
        {/* 2-Pane Split: Editor (60%) + Console (40%) */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-px bg-line sm:grid-cols-[minmax(0,60fr)_minmax(0,40fr)]">
          {/* Left Pane (60%): CodeMirror 6 Python Editor */}
          <div className="flex h-full min-h-0 flex-col overflow-hidden bg-surface">
            <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line bg-elevated/70 px-2.5">
              <span className="font-mono text-[11px] font-medium text-fg-secondary">
                main.py
              </span>
              {statusNote && (
                <span className="rounded border border-line bg-surface px-1.5 py-0.5 text-[10px] font-medium text-fg-muted">
                  {statusNote}
                </span>
              )}

              <div className="ml-auto flex items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    onAskTutor(
                      "Review and explain my code in the editor. Point out any issues, best practices, or next concepts to try."
                    )
                  }
                  title="Ask Tutor to review or explain your code"
                  className="inline-flex items-center gap-1 rounded-md border border-cb/35 bg-sky-500/10 px-2 py-1 text-[11px] font-medium text-sky-700 transition-colors hover:bg-sky-500/20 dark:text-sky-300"
                >
                  <Sparkles className="h-3 w-3" />
                  <span className="hidden sm:inline">Ask Tutor</span>
                </button>
                <button
                  type="button"
                  onClick={handleRun}
                  disabled={status === "running"}
                  title="Run code (Ctrl+Enter / Cmd+Enter)"
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Play className="h-3 w-3 fill-current" />
                  <span>Run</span>
                </button>
                <button
                  type="button"
                  onClick={handleStop}
                  disabled={status !== "running" && status !== "loading"}
                  title="Stop execution"
                  className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 text-[11px] font-medium text-fg-secondary transition-colors hover:bg-subtle hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                  <span>Stop</span>
                </button>
                <button
                  type="button"
                  onClick={handleClear}
                  title="Clear output"
                  className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 text-[11px] font-medium text-fg-muted transition-colors hover:bg-subtle hover:text-fg"
                >
                  <Trash2 className="h-3 w-3" />
                  <span className="hidden xl:inline">Clear</span>
                </button>
              </div>
            </div>

            <div className="min-h-[160px] flex-1 overflow-hidden bg-surface sm:min-h-0">
              <CodeMirror
                value={code}
                height="100%"
                className="h-full"
                theme={isDark ? oneDark : "light"}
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
          <div className="flex h-full min-h-0 flex-col overflow-hidden bg-surface">
            <div
              role="tablist"
              aria-label="Console tabs"
              className="flex h-9 shrink-0 items-center gap-1 border-b border-line bg-elevated/70 px-2"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "output"}
                onClick={() => setActiveTab("output")}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  activeTab === "output"
                    ? "bg-surface text-fg shadow-xs ring-1 ring-line"
                    : "text-fg-muted hover:text-fg"
                }`}
              >
                <Terminal className="h-3 w-3" />
                <span>Output</span>
                {activeTab !== "output" && stderr && (
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-rose-500"
                    aria-label="Has error output"
                  />
                )}
                {activeTab !== "output" && !stderr && stdout && (
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-emerald-500"
                    aria-label="Has output"
                  />
                )}
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "input"}
                onClick={() => setActiveTab("input")}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  activeTab === "input"
                    ? "bg-surface text-fg shadow-xs ring-1 ring-line"
                    : "text-fg-muted hover:text-fg"
                }`}
                title={
                  needsStdin
                    ? "Your code uses input() — provide stdin lines here"
                    : "Optional stdin lines for input()"
                }
              >
                <Keyboard className="h-3 w-3" />
                <span>Input</span>
                {needsStdin && (
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-amber-500"
                    aria-label="Code uses input()"
                  />
                )}
              </button>
            </div>

            <div className="flex min-h-[100px] flex-1 flex-col overflow-hidden sm:min-h-0">
              {activeTab === "output" ? (
                <div
                  role="tabpanel"
                  className="flex h-full min-h-0 flex-1 flex-col overflow-auto bg-surface p-3"
                >
                  <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed">
                    {initializing && (
                      <span className="text-cb">
                        Loading Python runtime (first run only)...
                      </span>
                    )}
                    {!initializing && stdout && (
                      <span className="text-emerald-600 dark:text-emerald-300">
                        {stdout}
                      </span>
                    )}
                    {!initializing && stderr && (
                      <span className="text-rose-600 dark:text-rose-400">
                        {stderr}
                      </span>
                    )}
                    {!initializing && !stdout && !stderr && (
                      <span className="text-fg-muted">
                        No output yet. Press Run to execute main.py.
                      </span>
                    )}
                  </pre>

                  {!initializing && stderr.trim().length > 0 && (
                    <div className="mt-3 shrink-0 border-t border-line-subtle pt-2.5">
                      <button
                        type="button"
                        onClick={() =>
                          onAskTutor(
                            "Explain why my code produced this error in stderr and show me how to fix it with a clean runnable Python snippet."
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-700 transition-colors hover:bg-rose-500/20 dark:text-rose-300"
                      >
                        <Bug className="h-3 w-3" />
                        <span>Debug with Tutor</span>
                      </button>
                    </div>
                  )}
                </div>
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
                  className="h-full min-h-0 w-full flex-1 resize-none overflow-auto bg-surface p-3 font-mono text-xs leading-relaxed text-fg placeholder:text-fg-muted outline-none focus:ring-1 focus:ring-inset focus:ring-cb/40"
                />
              )}
            </div>
          </div>
        </div>

        {/* Subtle Local IDE Notice Banner */}
        {localIdeIssues.isLocalOnly && (
          <div
            role="status"
            className="flex shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 border-t border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] leading-snug text-amber-800 dark:text-amber-200"
          >
            <div className="flex min-w-0 flex-1 items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>
                <strong className="font-semibold">Runs locally only:</strong>{" "}
                {localIdeIssues.matchedItems.join(", ")} isn&apos;t supported in
                the browser Python sandbox (Pyodide). Use VS Code / PyCharm
                locally, or ask the tutor for setup steps or a browser-runnable
                alternative.
              </span>
            </div>
            <button
              type="button"
              onClick={() =>
                onAskTutor(
                  `My code uses ${localIdeIssues.matchedItems.join(", ")} which cannot run in the browser Pyodide sandbox. Give me exact local IDE setup steps and a pure-Python browser-runnable equivalent/mock snippet I can practice right here.`
                )
              }
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-600/35 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-900 transition-colors hover:bg-amber-500/25 dark:border-amber-400/35 dark:text-amber-100"
            >
              <Sparkles className="h-3 w-3" />
              <span>Ask Tutor how to run this</span>
            </button>
          </div>
        )}

        {/* Sleek 24px Bottom IDE Status Bar */}
        <div className="flex h-6 shrink-0 items-center justify-between border-t border-line bg-elevated/80 px-2.5 font-mono text-[10px] text-fg-muted">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 text-fg-secondary">
              <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dot}`} />
              <span>Pyodide: {statusMeta.label}</span>
            </span>
            {lastRunMs !== null && (
              <span className="text-fg-muted">
                Last run: {formatDuration(lastRunMs)}
              </span>
            )}
          </div>
          <span className="hidden sm:inline">Ctrl+Enter to run</span>
        </div>
      </section>
    );
  }
);
