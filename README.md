# ISON Python Workspace

A dual-video Python learning platform combining two full YouTube courses (**freeCodeCamp.org** and **codebasics**), an **in-browser Pyodide Python sandbox**, and a **timestamp-citing RAG tutor** backed by Weaviate and Gemini (plus Bring Your Own Key support for 6 LLM providers).

**Live Demo:** [https://rag-project-three-delta.vercel.app/](https://rag-project-three-delta.vercel.app/)

[![ISON Python Studio Screenshot](./docs/demo.jpg)](https://rag-project-three-delta.vercel.app/)

## Architecture

```mermaid
flowchart LR
  U["Browser UI (Next.js App Router)"] --> YT["YouTube IFrame Player API"]
  U --> PY["Pyodide Web Worker (lazy-loaded)"]
  U --> API["Next.js API Routes (/api/chat, /api/quota, /api/keepalive)"]
  API --> RD["Upstash Redis (20/IP & 200/day demo limits)"]
  API --> WV["Weaviate (Hybrid Search: BM25 + Vector)"]
  API --> LLM["Gemini 3.5 Flash-Lite (Demo) / BYOK Provider"]
  ING["Python Pipeline (yt-dlp, faster-whisper, build_chunks, ingest_weaviate)"] --> WV
  ING --> MAN["data/courses.json & web/src/data/courses.json"]
```

## Key Features
- **Cross-video hybrid RAG:** Searches `PythonCourseChunk` (`alpha: 0.5`, weighted `chapter_title` + `text`) across both courses in parallel and groups timestamps side-by-side (`freeCodeCamp` vs `codebasics`) whenever both instructors cover a topic.
- **Grounded timestamp citations:** Every citation is strictly post-validated against retrieved Weaviate chunks and jumps the distraction-free YouTube player directly (with custom pause/end overlays and an `Open at MM:SS ↗` fallback link).
- **Single-viewport IDE workspace:** Resizable split panes (persisted in `localStorage`), **Dark / Warm Cream Light** theme toggle, searchable slide-over **Chapters** drawer, and a header **Focus Mode** toggle that collapses chat for full-width video + coding.
- **CodeMirror 6 Python editor & Pyodide sandbox:** Syntax-highlighted Python editor (`oneDark` / warm cream light theme, line numbers, 4-space Tab, `Ctrl/Cmd+Enter` to run) with a tabbed **Output / Input (stdin)** console, 24px status bar, lazy-loaded Pyodide (`v0.27.5`) Web Worker, and a 5-second watchdog.
- **Ask Tutor & Local IDE awareness:** 1-click **Ask Tutor** and **Debug with Tutor** actions from the editor plus automatic **Local IDE** detection (FastAPI, `requests`, LLM SDKs, `pip install`, OS paths) with local setup steps and browser-runnable mock snippets.
- **Markdown tutor + Load in Editor:** Assistant replies render formatted GFM Markdown (newline-normalized inside JSON responses) with fenced code block headers offering one-click **Copy** and **Load in Editor**.
- **Smart debugging RAG:** Only the user question + regex-extracted Python error types from `stderr` are embedded for retrieval, while full editor code/output is passed to the LLM prompt.
- **Demo quota + Keep-alive:** Upstash Redis limits hosted demo usage (`20` chats/IP, `200`/day global); Vercel cron (`web/vercel.json`) pings both Weaviate Cloud and Upstash Redis daily via `/api/keepalive` (`CRON_SECRET`).

## BYOK Privacy Note
Users can supply their own API key (`gemini`, `openai`, `groq`, `openrouter`, `anthropic`, or any OpenAI-compatible `custom` endpoint) via the **API Key** modal:
- Keys are stored **only in `window.sessionStorage`** for the current browser tab (never `localStorage`).
- Keys are forwarded per request via `X-User-*` headers to a stateless serverless route and are **never logged, cached, or persisted** on the server.

## Local Development

### 1. Configure Environment
```bash
cp .env.example .env
cp web/.env.example web/.env.local
```
Fill in `WEAVIATE_URL`, `WEAVIATE_API_KEY`, `GEMINI_API_KEY`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, and a random 32-byte hex `CRON_SECRET`.

### 2. Run the Web App
```bash
cd web
npm install
npm run dev
```
Open `http://localhost:3000`.

### 3. Optional: Ingestion Pipeline (Python)
```bash
python -m venv venv
# Windows: .\venv\Scripts\Activate.ps1
pip install -r requirements.txt
python scripts/build_chunks.py      # builds data/processed/chunks.json & syncs courses.json
python scripts/ingest_weaviate.py   # uploads chunks to Weaviate
python scripts/test_search.py       # verifies hybrid search results
```
*(An optional RTX 3050 CUDA transcription script is available at `scripts/transcribe.py` for upgrading `.json3` captions to `faster-whisper` transcripts.)*

### 4. Optional: Self-Host Weaviate Locally
```bash
docker compose up -d
```
Exposes Weaviate `1.41.3` on HTTP port `8080` and gRPC port `50051` with persistent volume `weaviate_data`.

## Repository Layout
```text
├── data/
│   ├── courses.json          # Public syllabus manifest (safe to commit)
│   ├── raw/                  # Local subtitles/audio/info.json (git-ignored)
│   └── processed/            # Local chunks.json (git-ignored)
├── docs/
│   └── demo.jpg              # Live app screenshot embedded in README
├── scripts/                  # transcribe.py, build_chunks.py, ingest_weaviate.py, test_search.py
├── web/                      # Next.js App Router app (UI, API routes, Pyodide worker)
├── docker-compose.yml        # Local Weaviate 1.41.3 container
├── requirements.txt          # Pinned Python ingestion dependencies
├── CONTEXT.md                # Full architecture & session handoff guide
└── LICENSE                   # MIT
```

## License
[MIT](./LICENSE)
