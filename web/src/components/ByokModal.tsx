"use client";

import { useState, type FormEvent } from "react";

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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="byok-modal-title"
    >
      <div className="w-full max-w-md rounded-xl border border-zinc-800 bg-zinc-900 p-5 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="byok-modal-title" className="text-sm font-semibold text-zinc-100">
            Bring Your Own API Key
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
          >
            Close
          </button>
        </div>

        <p className="mb-4 text-[11px] text-zinc-400">
          Stored only in your browser tab&apos;s <code className="text-zinc-300">sessionStorage</code> — never saved on the server.
        </p>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label
              htmlFor="byok-provider"
              className="mb-1 block text-xs font-medium text-zinc-300"
            >
              Provider
            </label>
            <select
              id="byok-provider"
              value={provider}
              onChange={(e) => setProvider(e.target.value as ByokProvider)}
              className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 outline-none focus:border-sky-500"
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
              className="mb-1 block text-xs font-medium text-zinc-300"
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
              className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-600 outline-none focus:border-sky-500"
            />
          </div>

          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="text-[11px] text-sky-400 hover:underline"
          >
            {showAdvanced ? "Hide advanced options" : "Show model / base URL options"}
          </button>

          {(showAdvanced || provider === "custom") && (
            <div className="space-y-2.5 rounded-md border border-zinc-800 bg-zinc-950/60 p-3">
              <div>
                <label
                  htmlFor="byok-model"
                  className="mb-1 block text-[11px] font-medium text-zinc-400"
                >
                  Model (optional)
                </label>
                <input
                  id="byok-model"
                  type="text"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="Leave blank for default fast model"
                  className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs text-zinc-100 placeholder-zinc-600 outline-none focus:border-sky-500"
                />
              </div>

              {provider === "custom" && (
                <div>
                  <label
                    htmlFor="byok-baseurl"
                    className="mb-1 block text-[11px] font-medium text-zinc-400"
                  >
                    Base URL (required for custom)
                  </label>
                  <input
                    id="byok-baseurl"
                    type="url"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="https://api.example.com/v1"
                    className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs text-zinc-100 placeholder-zinc-600 outline-none focus:border-sky-500"
                  />
                </div>
              )}
            </div>
          )}

          {error && (
            <p className="rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-300">
              {error}
            </p>
          )}

          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={handleForget}
              className="rounded-md border border-zinc-700 px-3 py-1.5 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
            >
              Forget Key
            </button>
            <button
              type="submit"
              className="rounded-md bg-sky-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
            >
              Save Key
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
