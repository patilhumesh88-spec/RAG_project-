# Project Context & Handoff Guide — ISON Python Workspace (`ison-python-studio`)

> **Use this file to resume work immediately in any new chat or terminal session.**
> Contains **zero secrets** — only architecture, exact state, variable names, decisions, gotchas, and next steps.

---

## 1. Current State (Snapshot)

- **Repo URL:** `https://github.com/patilhumesh88-spec/ison-python-studio` (`origin/main`)
- **Live Demo:** `https://rag-project-three-delta.vercel.app/`
- **Local Workspace Path:** `C:\Users\Lenovo\Projects\RAG_project-` (**outside OneDrive** — always work here!)
  - Old abandoned copy inside OneDrive: `C:\Users\Lenovo\OneDrive\Pictures\Documents\GitHub\RAG_project-` (safe to delete manually once confirmed).
- **Status:** Full-stack v1 **complete, verified locally, and pushed to `main`** (Vercel env vars confirmed ready).
- **Python Environment:** `C:\Users\Lenovo\Projects\RAG_project-\venv` (Python `3.14.3`, `pip 26.3.1`, CUDA GPU detected: `1` RTX 3050).
- **Node Environment:** Node `v24.19.0`, npm `12.2.1`.

### Recent Commit Timeline
| Commit | Summary |
| --- | --- |
| `5ae152f` | Scaffold initial Python RAG repository structure |
| `bbdf58f` | Harden `.gitignore` (`node_modules/`, `.next/`, `data/raw/*.json3`, media files) |
| `d74d5e5` | Add chapter-aware ingestion pipeline (`scripts/`) & Weaviate Cloud setup |
| `583c1c7` | Add Next.js App Router RAG backend (`web/`), Weaviate, Upstash 20-chat limit, BYOK |
| `68dd0be` | Optimize RAG latency, fix YouTube player jumps, add `LICENSE`, `docker-compose.yml`, recruiter `README.md` |
| *(latest)* | Remove unused Next.js SVGs/README and empty placeholder folders (`src/`, `notebooks/`, `tests/`); add `CONTEXT.md` |

---

## 2. Repository Structure (After Cleanup)

```text
RAG_project-/
├── .env                        # LOCAL ONLY (git-ignored) — single source of truth for secrets
├── .env.example                # Tracked empty placeholder template
├── .gitignore                  # Ignores venv/, .env*, API.env, node_modules/, .next/, data/raw/*, data/processed/*
├── CONTEXT.md                  # This handoff guide
├── LICENSE                     # MIT License
├── README.md                   # Concise recruiter-facing overview & setup
├── docker-compose.yml          # Optional local Weaviate 1.41.3 self-hosting (8080, 50051)
├── requirements.txt            # Pinned Python ingestion dependencies
├── data/
│   ├── courses.json            # Tracked syllabus manifest (2 courses, chapters, browser_runnable flags)
│   ├── raw/                    # LOCAL ONLY (git-ignored) — .info.json & .json3 subtitles (or future audio)
│   └── processed/              # LOCAL ONLY (git-ignored) — chunks.json (592 chunks)
├── scripts/
│   ├── transcribe.py           # Optional RTX 3050 CUDA faster-whisper transcriber (large-v3-turbo, int8)
│   ├── build_chunks.py         # Chapter-aware chunker + syncs data/courses.json & web/src/data/courses.json
│   ├── ingest_weaviate.py      # Idempotent Weaviate Cloud uploader (per-video delete + batch 50 + uuid5)
│   └── test_search.py          # Hybrid search smoke test across both videos
└── web/                        # Next.js 16.5.3 App Router (Vercel Root Directory = "web")
    ├── .env.local              # LOCAL ONLY (git-ignored) — copy of root .env
    ├── .env.example            # Tracked empty placeholder template
    ├── AGENTS.md               # Auto-managed by `next dev` (keep committed to avoid dirty diffs)
    ├── next.config.ts          # serverExternalPackages: ["weaviate-client"]
    ├── vercel.json             # Daily cron 06:00 UTC -> GET /api/keepalive
    ├── public/
    │   └── pyodide-worker.js   # Dedicated Web Worker loading Pyodide v0.27.5 from jsDelivr CDN
    └── src/
        ├── data/courses.json   # Synced copy of data/courses.json for UI bundling
        ├── lib/
        │   ├── weaviate.ts     # globalThis-cached client, retry once, 5s timeout, parallel hybrid search
        │   ├── ratelimit.ts    # Upstash Redis: 20 chats/IP (30d TTL) + 200 global/day (48h TTL)
        │   └── llm.ts          # Stateless Demo (Gemini 3.5 Flash-Lite Interactions API) + 6 BYOK providers
        ├── components/
        │   ├── VideoPane.tsx   # Single-mount YT.Player, tabs, chapters, Local IDE badges, Open at MM:SS ↗
        │   ├── CompilerPane.tsx# Lazy-loaded Pyodide sandbox, stdin/stdout/stderr, 5s infinite-loop watchdog
        │   ├── ByokModal.tsx   # Provider auto-detect + sessionStorage-only key storage
        │   └── ChatPane.tsx    # Quota badge, scope toggle, editor context checkbox, dual-course citation cards, timing pill
        └── app/
            ├── globals.css
            ├── layout.tsx
            ├── page.tsx        # 3-pane responsive layout (Video + Sandbox left, Chat right)
            └── api/
                ├── chat/route.ts       # POST: Zod validation, parallel quota+Weaviate, error-type RAG query, timing JSON
                ├── quota/route.ts      # GET: read-only { remaining, limit: 20, globalExhausted }
                └── keepalive/route.ts  # GET: Bearer CRON_SECRET (timing-safe) -> pingWeaviate()
```

---

## 3. Environment Variables (Names Only — Never Commit Values)

All 6 are configured in both root `.env` and `web/.env.local` (both git-ignored):

| Name | Purpose |
| --- | --- |
| `WEAVIATE_URL` | Weaviate Cloud REST URL (`https://...weaviate.cloud`) |
| `WEAVIATE_API_KEY` | Weaviate Cloud API key |
| `GEMINI_API_KEY` | Google Gemini API key (hosted Demo mode + verified working on `gemini-3.5-flash-lite`) |
| `UPSTASH_REDIS_REST_URL` | Upstash Redis REST URL (`https://...`) for rate limiting |
| `UPSTASH_REDIS_REST_TOKEN` | Upstash Redis REST token |
| `CRON_SECRET` | Random 32-byte hex (64 chars) authenticating `/api/keepalive` |

*Note:* Old duplicate `API.env` was deleted after verifying its `GEMINI_API_KEY` matched `.env`.

---

## 4. Data & Vector Database Summary

### Courses Indexed in Weaviate Cloud (`PythonCourseChunk`)
| Video ID | Channel | Title | Duration | Chapters | Non-Browser-Runnable (`Local IDE`) | Chunks | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| `rfscVS0vtbw` | `freeCodeCamp.org` | Learn Python - Full Course for Beginners [Tutorial] | `16,012s` | `35` | `3` (`Installing Python & PyCharm`, `Modules & Pip`, `Python Interpreter`) | `397` (avg `46.7s`, `150.0` words) | `.en.json3` |
| `6GuyMZ-cSzE` | `codebasics` | Python Tutorial for AI: Everything You Need in 2 Hours | `7,372s` | `17` | `7` (`Installation`, `Call LLM`, `Chatbot with Memory`, `Structured Output`, `API calling using requests`, `FastAPI`, `Project`) | `195` (avg `45.5s`, `106.5` words) | `.en.json3` (deduplicated vs `.en-orig.json3`) |

- **Total chunks:** **`592`** (`min_dur = 15s`, `max_dur = 57s`, `0` chapter-boundary crossings, `0` upload failures).
- **Weaviate schema:** `text2vec_weaviate` over `["chapter_title", "text"]`; explicit properties: `chunk_id`, `video_id`, `video_title`, `channel`, `chapter_title`, `chapter_start_sec`, `start_sec`, `end_sec`, `source`, `text`.
- **Hybrid search:** `alpha: 0.5`, `queryProperties: [{ name: "chapter_title", weight: 2 }, "text"]`, `returnProperties: ["video_id", "video_title", "chapter_title", "start_sec", "text"]`.
  - When `videoScope === "all"`, runs **two parallel filtered queries** (`limit: 3` per video) so overlapping topics return citations from BOTH instructors!

---

## 5. Key Engineering Decisions & Optimizations Applied

1. **Latency optimizations:**
   - Weaviate client promise cached on `globalThis.__weaviateClientPromise` (reset + single retry on dropped connection).
   - 5-second timeout guard inside `searchCourseChunks()` + minimal `returnProperties`.
   - Demo mode runs Upstash quota check and Weaviate search in parallel (`Promise.all`).
   - Chat history trimmed to last **4 messages**; output capped at **`512` tokens** (`generation_config.max_output_tokens: 512` for Gemini Interactions API; `max_tokens: 512` for OpenAI-compatible & Anthropic).
   - API returns `timing: { weaviateMs, llmMs, totalMs }` displayed as a subtle pill (e.g., `1.6s`) under each AI reply.
2. **YouTube player reliability (`VideoPane.tsx`):**
   - `YT.Player` mounts strictly **once** in `useEffect([])` (never destroyed on course/chapter switches).
   - `playerVars: { autoplay: 0, rel: 0, playsinline: 1, origin: window.location.origin }` + `allow="autoplay; encrypted-media; picture-in-picture"`.
   - Queues pre-`onReady` jumps in `pendingJumpRef`; same-video uses `seekTo` + `playVideo()`, cross-video uses `loadVideoById`.
   - Fallback `Open at MM:SS ↗` YouTube links on the player bar and citation cards.
3. **Cross-video citations (`llm.ts` + `ChatPane.tsx`):**
   - System prompt requires citing **both** videos when both genuinely cover the topic (and only the matching video for single-video topics like FastAPI, Pydantic, Streamlit).
   - Post-validation in `llm.ts` drops any citation whose `(video_id, Math.round(start_sec))` doesn't match a retrieved Weaviate chunk (zero hallucinated timestamps).
   - When both courses appear in `citations`, UI displays grouped side-by-side cards (`freeCodeCamp` vs `codebasics`).
4. **Debugging RAG safety:**
   - Raw `editorContext.code` is **never** embedded into Weaviate; only `message` + regex-extracted Python error types from `stderr` (e.g., `ZeroDivisionError`, `ValueError`, `TypeError`) are queried.
   - Full `editorContext` is still passed into the LLM prompt when `"Include editor code & output"` is checked.
5. **Pyodide sandbox (`CompilerPane.tsx` + `public/pyodide-worker.js`):**
   - **Lazy-loaded only on the first click of `Run`** (`"Loading Python runtime (first run only)..."`).
   - Runs in a dedicated Web Worker with `io.StringIO` stdin/stdout/stderr and a **5s watchdog** that terminates & restarts the worker on infinite loops.
6. **BYOK Privacy (`ByokModal.tsx` + `llm.ts`):**
   - Supports `gemini`, `openai`, `groq`, `openrouter`, `anthropic`, `custom` (OpenAI-compatible) with prefix auto-detection (`AIza`, `gsk_`, `sk-or-`, `sk-ant-`, `sk-`).
   - Stored **only in `window.sessionStorage`**; sent per request via `X-User-*` headers; never logged or saved server-side.
   - Gemini SDK uses `@google/genai` Interactions API with **`store: false`**.

---

## 6. Known Gotchas & Troubleshooting

- **Always run commands from `C:\Users\Lenovo\Projects\RAG_project-`** (NOT the old OneDrive folder). For Next.js, `cd web` first.
- **Gemini model/SDK:** `gemini-2.5-flash` returns HTTP 404 for new keys, and `google-generativeai` is deprecated. Always use **`@google/genai` / `google-genai`** + **`gemini-3.5-flash-lite`** via the **Interactions API**.
- **`weaviate-client` JS v3.15.4:** Weighted `queryProperties` requires `{ name: "chapter_title", weight: 2 }` (not `"chapter_title^2"`).
- **Next.js `web/AGENTS.md`:** Automatically maintained by `next dev` — keep it committed to avoid dirty git diffs.
- **YouTube audio downloads on current ISP:** `googlevideo.com` media streams cut off at ~2 MiB (`HTTP 503` / `4161 bytes read`) on the original Wi-Fi. `.json3` captions download in <1s. Switch to a hotspot/VPN if you want to download audio and upgrade to Whisper transcripts later.
- **Antigravity CLI (`agy`) paste:** `Ctrl+V` triggers media attachment paste; use **`Ctrl+Shift+V`** (or right-click) to paste plain text.

---

## 7. Quick Commands

```powershell
# Run Next.js app locally
cd C:\Users\Lenovo\Projects\RAG_project-\web
npm run dev          # http://localhost:3000
npm run lint         # ESLint check
npm run build        # Production build check

# Optional Python ingestion / Whisper upgrade (from repo root)
cd C:\Users\Lenovo\Projects\RAG_project-
.\venv\Scripts\python.exe scripts/transcribe.py --input-dir data/raw --output-dir data/transcripts
.\venv\Scripts\python.exe scripts/build_chunks.py
.\venv\Scripts\python.exe scripts/ingest_weaviate.py
.\venv\Scripts\python.exe scripts/test_search.py

# Optional self-hosted Weaviate
docker compose up -d
```

---

## 8. Where to Resume Next

1. **Verify production Vercel deployment (`https://rag-project-three-delta.vercel.app/`):**
   - Test `GET https://rag-project-three-delta.vercel.app/api/quota` (expect `limit: 20`).
   - Test `GET https://rag-project-three-delta.vercel.app/api/keepalive` (expect `401` without auth, `200 { ok: true }` with `Bearer <CRON_SECRET>`).
   - Confirm Vercel **Root Directory** is set to `web` and all 6 env vars are set in **Production**.
2. **Delete the old OneDrive copy** (from a terminal outside it) if you haven't already:
   ```powershell
   Remove-Item "C:\Users\Lenovo\OneDrive\Pictures\Documents\GitHub\RAG_project-" -Recurse -Force
   ```
3. **Optional v2 enhancements:**
   - Download both audio files on a different network and run `transcribe.py` → `build_chunks.py` → `ingest_weaviate.py` to upgrade from `.json3` auto-captions (`6GuyMZ-cSzE`) to Whisper `large-v3-turbo` transcripts.
   - Polish UI styling (split-pane resize handle, markdown/code-block rendering in chat replies, mobile tab switcher).
   - Add automated unit/integration tests (e.g., citation post-validation, error-type regex extraction, quota rollback).
   - Add more Python courses to `data/raw/` and re-run `build_chunks.py` + `ingest_weaviate.py` (update `KNOWN_VIDEO_IDS` in `web/src/lib/weaviate.ts` and `ChatRequestSchema` in `web/src/app/api/chat/route.ts`).
