export interface LocalIdeCompatResult {
  isLocalOnly: boolean;
  matchedItems: string[];
  reason: string;
}

const LOCAL_ONLY_PACKAGES = [
  "fastapi",
  "uvicorn",
  "requests",
  "httpx",
  "openai",
  "anthropic",
  "google.genai",
  "langchain",
  "streamlit",
  "flask",
  "django",
  "pydantic",
  "dotenv",
  "tkinter",
  "pygame",
  "cv2",
  "torch",
  "tensorflow",
  "selenium",
  "subprocess",
  "socket",
] as const;

const SHELL_COMMAND_PREFIXES = [
  { prefix: "pip install", label: "pip install" },
  { prefix: "python ", label: "python CLI command" },
  { prefix: "uvicorn ", label: "uvicorn CLI command" },
] as const;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function addUnique(list: string[], value: string): void {
  if (value && !list.includes(value)) {
    list.push(value);
  }
}

export function detectLocalIdeIssues(
  code: string,
  stderr?: string
): LocalIdeCompatResult {
  const matchedItems: string[] = [];
  const reasons: string[] = [];

  const lines = (code ?? "").split(/\r?\n/);
  const activeLines: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    activeLines.push(trimmed);

    const lowered = trimmed.toLowerCase();
    for (const cmd of SHELL_COMMAND_PREFIXES) {
      if (lowered.startsWith(cmd.prefix)) {
        addUnique(matchedItems, cmd.label);
        if (!reasons.includes("shell commands require a local terminal")) {
          reasons.push("shell commands require a local terminal");
        }
      }
    }
  }

  const activeSource = activeLines.join("\n");

  for (const pkg of LOCAL_ONLY_PACKAGES) {
    if (pkg === "google.genai") {
      if (
        /\b(?:from\s+google\.genai\b|import\s+google\.genai\b|from\s+google\s+import\s+genai\b|google\.genai\b)/.test(
          activeSource
        )
      ) {
        addUnique(matchedItems, "google.genai");
      }
      continue;
    }

    const escaped = escapeRegex(pkg);
    const importRe = new RegExp(
      `\\b(?:from\\s+${escaped}(?:\\.[A-Za-z0-9_]+)*\\s+import\\b|import\\s+(?:[A-Za-z0-9_]+\\s*,\\s*)*${escaped}(?:\\.[A-Za-z0-9_]+)*\\b)`
    );
    if (importRe.test(activeSource)) {
      addUnique(matchedItems, pkg);
    }
  }

  if (
    matchedItems.some((item) =>
      (LOCAL_ONLY_PACKAGES as readonly string[]).includes(item)
    )
  ) {
    reasons.push("uses packages or system/network APIs unavailable in Pyodide");
  }

  const errText = stderr ?? "";
  if (errText.trim()) {
    const moduleNotFoundMatch = errText.match(
      /ModuleNotFoundError:\s*No module named ['"]([^'"]+)['"]/
    );
    if (moduleNotFoundMatch) {
      addUnique(matchedItems, `ModuleNotFoundError (${moduleNotFoundMatch[1]})`);
      reasons.push("required package is not installed in browser Pyodide");
    } else if (/\bModuleNotFoundError\b/.test(errText)) {
      addUnique(matchedItems, "ModuleNotFoundError");
      reasons.push("required package is not installed in browser Pyodide");
    }

    if (
      /\b(?:OSError|ConnectionError|URLError|TimeoutError|gaierror)\b/i.test(
        errText
      ) ||
      /network is unreachable|failed to establish a new connection|name or service not known/i.test(
        errText
      )
    ) {
      addUnique(matchedItems, "OSError / network error");
      reasons.push("OS or network access is blocked inside the browser sandbox");
    }

    if (/(?:[A-Za-z]:\\|\/Users\/)/.test(errText)) {
      addUnique(matchedItems, "local OS file path");
      reasons.push("references a local machine file path inaccessible in browser");
    }
  }

  const isLocalOnly = matchedItems.length > 0;
  return {
    isLocalOnly,
    matchedItems,
    reason: isLocalOnly ? Array.from(new Set(reasons)).join("; ") : "",
  };
}
