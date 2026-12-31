"use client";

import { useState, type FormEvent } from "react";
import {
  ExternalLink,
  KeyRound,
  Lock,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";

export type ByokProvider =
  | "gemini"
  | "openai"
  | "groq"
  | "openrouter"
  | "anthropic"
  | "custom";

export interface ByokSettings {
  provider: ByokProvider;
  apiKey: string;
  model: string;
  baseUrl: string;
}

export const BYOK_STORAGE_KEY = "rag_course_byok_v1";

const PROVIDER_LABELS: Record<ByokProvider, string> = {
  gemini: "Google Gemini",
  openai: "OpenAI",
  groq: "Groq",
  openrouter: "OpenRouter",
  anthropic: "Anthropic",
  custom: "Custom (OpenAI-compatible)",
};

export function detectProviderFromKey(key: string): ByokProvider | null {
  const trimmed = key.trim();
  if (trimmed.startsWith("AIza")) return "gemini";
  if (trimmed.startsWith("gsk_")) return "groq";
  if (trimmed.startsWith("sk-or-")) return "openrouter";
  if (trimmed.startsWith("sk-ant-")) return "anthropic";
  if (trimmed.startsWith("sk-")) return "openai";
  return null;
}

export function loadByokSettings(): ByokSettings | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(BYOK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ByokSettings>;
    if (!parsed.apiKey || !parsed.provider) return null;
    return {
      provider: parsed.provider,
      apiKey: parsed.apiKey,
      model: parsed.model ?? "",
      baseUrl: parsed.baseUrl ?? "",
    };
  } catch {
    return null;
  }
}

export function saveByokSettings(settings: ByokSettings): void {
  if (typeof window === "undefined") return;
  window.sessionStorage.setItem(BYOK_STORAGE_KEY, JSON.stringify(settings));
}

export function clearByokSettings(): void {
  if (typeof window === "undefined") return;
  window.sessionStorage.removeItem(BYOK_STORAGE_KEY);
}

interface ByokModalProps {
  open: boolean;
  initialSettings: ByokSettings | null;
  onClose: () => void;
  onSave: (settings: ByokSettings) => void;
  onForget: () => void;
}

export function ByokModal({
  open,
  initialSettings,
  onClose,
  onSave,
  onForget,
}: ByokModalProps) {
  const [provider, setProvider] = useState<ByokProvider>(
    initialSettings?.provider ?? "gemini"
  );
  const [apiKey, setApiKey] = useState(initialSettings?.apiKey ?? "");
  const [model, setModel] = useState(initialSettings?.model ?? "");
  const [baseUrl, setBaseUrl] = useState(initialSettings?.baseUrl ?? "");
  const [showAdvanced, setShowAdvanced] = useState(
    Boolean(initialSettings?.model || initialSettings?.baseUrl)
  );
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleKeyChange = (value: string) => {
    setApiKey(value);
    setError(null);
    const detected = detectProviderFromKey(value);
    if (detected) {
      setProvider(detected);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmedKey = apiKey.trim();
    if (!trimmedKey) {
      setError("Please enter an API key.");
      return;
    }
    if (provider === "custom" && !baseUrl.trim()) {
      setError("Base URL is required for custom OpenAI-compatible providers.");
      return;
    }
    const next: ByokSettings = {
      provider,
      apiKey: trimmedKey,
      model: model.trim(),
      baseUrl: baseUrl.trim(),
    };
    saveByokSettings(next);
    onSave(next);
    onClose();
  };

  const handleForget = () => {
    clearByokSettings();
    setApiKey("");
    setModel("");
    setBaseUrl("");
    setError(null);
    onForget();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="byok-modal-title"
    >
      <div className="w-full max-w-md rounded-xl border border-line bg-surface p-5 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-line bg-elevated text-fg-secondary">
              <KeyRound className="h-3.5 w-3.5" />
            </span>
            <h2 id="byok-modal-title" className="text-sm font-semibold text-fg">
              Bring Your Own API Key
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-md p-1 text-fg-muted transition-colors hover:bg-elevated hover:text-fg"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* How Your Key Works explainer */}
        <div className="mb-3.5 rounded-lg border border-line-subtle bg-subtle p-3">
          <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
            How Your Key Works
          </p>
          <ul className="space-y-2 text-[11px] leading-snug text-fg-secondary">
            <li className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-fcc" />
              <span>
                <strong className="font-medium text-fg">
                  Stays in this tab:
                </strong>{" "}
                Saved only in{" "}
                <code className="rounded bg-code-inline px-1 py-0.5 font-mono text-[10px] text-fg">
                  sessionStorage
                </code>{" "}
                and wiped automatically when you close the tab.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cb" />
              <span>
                <strong className="font-medium text-fg">
                  Never stored or logged:
                </strong>{" "}
                Sent over HTTPS strictly to run your active chat request — zero
                database storage.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>
                <strong className="font-medium text-fg">
                  Unlimited chats:
                </strong>{" "}
                Bypasses the 20-chat demo cap with your own provider key
                (auto-detects Gemini, Groq, OpenAI, OpenRouter, Anthropic).
              </span>
            </li>
          </ul>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line-subtle pt-2 text-[11px] text-fg-muted">
            <span>Need a free key?</span>
            <a
              href="https://aistudio.google.com/apikey"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 font-medium text-cb hover:underline"
            >
              <span>Google AI Studio</span>
              <ExternalLink className="h-2.5 w-2.5" />
            </a>
            <span className="opacity-50">·</span>
            <a
              href="https://console.groq.com/keys"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 font-medium text-cb hover:underline"
            >
              <span>Groq Console</span>
              <ExternalLink className="h-2.5 w-2.5" />
            </a>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label
              htmlFor="byok-provider"
              className="mb-1 block text-xs font-medium text-fg-secondary"
            >
              Provider
            </label>
            <select
              id="byok-provider"
              value={provider}
              onChange={(e) => setProvider(e.target.value as ByokProvider)}
              className="w-full rounded-md border border-line bg-app px-3 py-2 text-xs text-fg outline-none transition-colors focus:border-cb"
            >
              {(Object.keys(PROVIDER_LABELS) as ByokProvider[]).map((key) => (
                <option key={key} value={key}>
                  {PROVIDER_LABELS[key]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="byok-key"
              className="mb-1 block text-xs font-medium text-fg-secondary"
            >
              API Key
            </label>
            <input
              id="byok-key"
              type="password"
              value={apiKey}
              onChange={(e) => handleKeyChange(e.target.value)}
              placeholder="AIza... / sk-... / gsk_... / sk-ant-... / sk-or-..."
              autoComplete="off"
              className="w-full rounded-md border border-line bg-app px-3 py-2 font-mono text-xs text-fg placeholder:text-fg-muted outline-none transition-colors focus:border-cb"
            />
          </div>

          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="text-[11px] font-medium text-cb hover:underline"
          >
            {showAdvanced ? "Hide advanced options" : "Show model / base URL options"}
          </button>

          {(showAdvanced || provider === "custom") && (
            <div className="space-y-2.5 rounded-md border border-line-subtle bg-subtle p-3">
              <div>
                <label
                  htmlFor="byok-model"
                  className="mb-1 block text-[11px] font-medium text-fg-secondary"
                >
                  Model (optional)
                </label>
                <input
                  id="byok-model"
                  type="text"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="Leave blank for default fast model"
                  className="w-full rounded-md border border-line bg-surface px-2.5 py-1.5 font-mono text-xs text-fg placeholder:text-fg-muted outline-none focus:border-cb"
                />
              </div>

              {provider === "custom" && (
                <div>
                  <label
                    htmlFor="byok-baseurl"
                    className="mb-1 block text-[11px] font-medium text-fg-secondary"
                  >
                    Base URL (required for custom)
                  </label>
                  <input
                    id="byok-baseurl"
                    type="url"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="https://api.example.com/v1"
                    className="w-full rounded-md border border-line bg-surface px-2.5 py-1.5 font-mono text-xs text-fg placeholder:text-fg-muted outline-none focus:border-cb"
                  />
                </div>
              )}
            </div>
          )}

          {error && (
            <p className="rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-500 dark:text-rose-300">
              {error}
            </p>
          )}

          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={handleForget}
              className="rounded-md border border-line bg-elevated px-3 py-1.5 text-xs font-medium text-fg-secondary transition-colors hover:text-fg"
            >
              Forget Key
            </button>
            <button
              type="submit"
              className="rounded-md bg-fg px-4 py-1.5 text-xs font-medium text-app transition-opacity hover:opacity-90"
            >
              Save Key
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
