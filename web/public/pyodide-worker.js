/* Dedicated Web Worker for isolated Python execution via Pyodide */

const PYODIDE_CDN = "https://cdn.jsdelivr.net/pyodide/v0.27.5/full/";
let pyodidePromise = null;

async function ensurePyodide() {
  if (!pyodidePromise) {
    self.postMessage({ type: "status", status: "loading" });
    importScripts(`${PYODIDE_CDN}pyodide.js`);
    pyodidePromise = self
      .loadPyodide({ indexURL: PYODIDE_CDN })
      .then((pyodide) => {
        self.postMessage({ type: "status", status: "ready" });
        return pyodide;
      })
      .catch((err) => {
        pyodidePromise = null;
        self.postMessage({
          type: "status",
          status: "error",
          error: err instanceof Error ? err.message : String(err),
        });
        throw err;
      });
  }
  return pyodidePromise;
}

const RUNNER_CODE = `
import io
import sys
import traceback

def _run_user_code(source, stdin_text):
    old_stdin, old_stdout, old_stderr = sys.stdin, sys.stdout, sys.stderr
    out_buf = io.StringIO()
    err_buf = io.StringIO()
    sys.stdin = io.StringIO(stdin_text or "")
    sys.stdout = out_buf
    sys.stderr = err_buf
    namespace = {"__name__": "__main__"}
    try:
        compiled = compile(source, "<editor>", "exec")
        exec(compiled, namespace)
    except SystemExit as exc:
        code = exc.code
        if code not in (None, 0):
            err_buf.write(f"SystemExit: {code}\\n")
    except BaseException:
        err_buf.write(traceback.format_exc())
    finally:
        sys.stdin, sys.stdout, sys.stderr = old_stdin, old_stdout, old_stderr
    return out_buf.getvalue(), err_buf.getvalue()
`;

self.onmessage = async (event) => {
  const data = event.data || {};

  if (data.type === "init") {
    try {
      await ensurePyodide();
    } catch {
      // Status message already posted.
    }
    return;
  }

  if (data.type === "run") {
    const { id, code, stdin } = data;
    try {
      const pyodide = await ensurePyodide();
      pyodide.globals.set("_user_code", String(code ?? ""));
      pyodide.globals.set("_user_stdin", String(stdin ?? ""));
      await pyodide.runPythonAsync(RUNNER_CODE);
      const resultProxy = pyodide.runPython(
        "_run_user_code(_user_code, _user_stdin)"
      );
      const [stdout, stderr] = resultProxy.toJs();
      resultProxy.destroy();
      self.postMessage({
        type: "result",
        id,
        stdout: String(stdout ?? ""),
        stderr: String(stderr ?? ""),
      });
    } catch (err) {
      self.postMessage({
        type: "result",
        id,
        stdout: "",
        stderr: err instanceof Error ? err.message : String(err),
      });
    }
  }
};
