"""Build chapter-aware transcript chunks and a lightweight frontend syllabus manifest.

Inputs:
    - data/raw/*.info.json              (official metadata & chapters)
    - data/transcripts/<video_id>.json  (preferred Whisper transcript, if present)
    - data/raw/<video_id>*.en.json3     (fallback YouTube captions)
    - data/raw/<video_id>*.en-orig.json3 (secondary fallback if .en.json3 missing)

Outputs:
    - data/processed/chunks.json        (ignored by git)
    - data/courses.json                 (safe syllabus metadata for the UI)
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

RAW_DIR = Path("data/raw")
TRANSCRIPTS_DIR = Path("data/transcripts")
CHUNKS_OUTPUT = Path("data/processed/chunks.json")
COURSES_OUTPUT = Path("data/courses.json")
WEB_COURSES_OUTPUT = Path("web/src/data/courses.json")

TARGET_CHUNK_SEC = 45.0
MIN_CHUNK_SEC = 15.0
MAX_CHUNK_SEC = 65.0
OVERLAP_SEC = 10.0

NON_BROWSER_RUNNABLE_KEYWORDS = (
    "Installing",
    "Installation",
    "Call LLM",
    "Chatbot",
    "Structured Output",
    "API calling",
    "FastAPI",
    "Project",
    "Modules & Pip",
    "Python Interpreter",
)

# Matches bracketed/parenthesized non-speech cues such as [Music], (music), [Applause], ♪
MUSIC_CUE_RE = re.compile(
    r"^(?:\s*(?:\[(?:music|applause|laughter|cheering|singing|silence|audio|sound)[^\]]*\]"
    r"|\((?:music|applause|laughter|cheering|singing|silence|audio|sound)[^)]*\)"
    r"|[♪♫♩♬]+)\s*)+$",
    re.IGNORECASE,
)
MUSIC_SYMBOLS_RE = re.compile(r"[♪♫♩♬]+")
WHITESPACE_RE = re.compile(r"\s+")


def clean_text(text: str) -> str:
    """Strip newlines, music symbols, and extra whitespace; drop music-only markers."""
    if not text:
        return ""
    stripped = WHITESPACE_RE.sub(" ", text).strip()
    if not stripped or MUSIC_CUE_RE.match(stripped):
        return ""
    stripped = MUSIC_SYMBOLS_RE.sub(" ", stripped)
    stripped = WHITESPACE_RE.sub(" ", stripped).strip()
    if not stripped or MUSIC_CUE_RE.match(stripped):
        return ""
    return stripped


def is_browser_runnable(chapter_title: str) -> bool:
    """Return False if the chapter requires local setup, APIs, or external tools."""
    lowered = chapter_title.lower()
    return not any(keyword.lower() in lowered for keyword in NON_BROWSER_RUNNABLE_KEYWORDS)


def parse_whisper_json(path: Path) -> list[dict[str, Any]]:
    """Load normalized Whisper segment output [{start, end, text}, ...]."""
    raw = json.loads(path.read_text(encoding="utf-8"))
    segments: list[dict[str, Any]] = []
    for item in raw:
        text = clean_text(str(item.get("text", "")))
        if not text:
            continue
        start = float(item.get("start", 0.0))
        end = float(item.get("end", start))
        if end < start:
            end = start
        segments.append({"start": start, "end": end, "text": text})
    segments.sort(key=lambda s: (s["start"], s["end"]))
    return segments


def parse_json3(path: Path) -> list[dict[str, Any]]:
    """Parse YouTube json3 caption events into normalized {start, end, text} segments."""
    data = json.loads(path.read_text(encoding="utf-8"))
    events = data.get("events") or []
    segments: list[dict[str, Any]] = []

    for event in events:
        segs = event.get("segs")
        if not segs:
            continue
        # Join UTF-8 pieces inside the event; ignore append-only newline events after cleaning.
        raw_text = "".join(str(seg.get("utf8", "")) for seg in segs)
        text = clean_text(raw_text)
        if not text:
            continue

        start_ms = float(event.get("tStartMs", 0))
        dur_ms = float(event.get("dDurationMs", 0))
        start_sec = start_ms / 1000.0
        end_sec = (start_ms + max(dur_ms, 0.0)) / 1000.0
        segments.append({"start": start_sec, "end": end_sec, "text": text})

    segments.sort(key=lambda s: (s["start"], s["end"]))
    return segments


def find_json3_for_video(video_id: str, raw_dir: Path) -> Path | None:
    """Return a single json3 file for video_id, preferring .en.json3 over .en-orig.json3."""
    candidates = sorted(raw_dir.glob(f"{video_id}*.json3"))
    en_matches = [p for p in candidates if p.name.endswith(".en.json3")]
    if en_matches:
        return en_matches[0]
    en_orig_matches = [p for p in candidates if p.name.endswith(".en-orig.json3")]
    if en_orig_matches:
        return en_orig_matches[0]
    return None


def load_transcript(
    video_id: str,
    raw_dir: Path,
    transcripts_dir: Path,
) -> tuple[str, Path, list[dict[str, Any]]]:
    """Load transcript segments with priority: Whisper JSON > .en.json3 > .en-orig.json3."""
    whisper_path = transcripts_dir / f"{video_id}.json"
    if whisper_path.exists():
        return "whisper", whisper_path, parse_whisper_json(whisper_path)

    json3_path = find_json3_for_video(video_id, raw_dir)
    if json3_path is not None:
        return "json3", json3_path, parse_json3(json3_path)

    raise FileNotFoundError(
        f"No transcript found for video_id='{video_id}' in '{transcripts_dir}' or '{raw_dir}'."
    )


def normalize_chapters(info: dict[str, Any]) -> list[dict[str, Any]]:
    """Normalize official YouTube chapters with fallback to a single full-video chapter."""
    duration = float(info.get("duration") or 0)
    raw_chapters = info.get("chapters") or []
    if not raw_chapters:
        return [
            {
                "title": str(info.get("title") or "Full Video"),
                "start_time": 0,
                "end_time": int(round(duration)),
            }
        ]

    chapters: list[dict[str, Any]] = []
    for ch in raw_chapters:
        start_time = int(round(float(ch.get("start_time", 0))))
        end_time = int(round(float(ch.get("end_time", duration))))
        title = str(ch.get("title") or "").strip() or "Untitled Chapter"
        chapters.append(
            {
                "title": title,
                "start_time": start_time,
                "end_time": max(end_time, start_time),
            }
        )
    chapters.sort(key=lambda c: c["start_time"])
    return chapters


def map_segments_to_chapters(
    segments: list[dict[str, Any]],
    chapters: list[dict[str, Any]],
) -> list[list[dict[str, Any]]]:
    """Assign each transcript segment to exactly one chapter based on its start time."""
    grouped: list[list[dict[str, Any]]] = [[] for _ in chapters]
    if not chapters:
        return grouped

    chapter_idx = 0
    last_idx = len(chapters) - 1

    for seg in segments:
        seg_start = seg["start"]
        while chapter_idx < last_idx and seg_start >= chapters[chapter_idx]["end_time"]:
            chapter_idx += 1
        # If a segment falls slightly before the current chapter start (unlikely), rewind.
        idx = chapter_idx
        while idx > 0 and seg_start < chapters[idx]["start_time"]:
            idx -= 1
        grouped[idx].append(seg)

    return grouped


def _window_span(segs: list[dict[str, Any]], chapter_end: float) -> float:
    if not segs:
        return 0.0
    start = segs[0]["start"]
    end = min(max(s["end"] for s in segs), chapter_end) if chapter_end > 0 else max(s["end"] for s in segs)
    return max(0.0, end - start)


def _next_overlap_index(segs: list[dict[str, Any]], start_idx: int, end_idx: int) -> int:
    """Choose next chunk start index providing ~10s of overlap while always advancing."""
    last_end = segs[end_idx - 1]["end"]
    overlap_target = last_end - OVERLAP_SEC

    # Walk backward from end_idx - 1 to include segments starting near/after overlap_target.
    next_idx = end_idx - 1
    while next_idx > start_idx + 1 and segs[next_idx - 1]["start"] >= overlap_target:
        next_idx -= 1

    # Always make strict forward progress inside the chapter.
    if next_idx <= start_idx:
        next_idx = start_idx + 1
    if next_idx >= end_idx:
        next_idx = end_idx
    return next_idx


def chunk_chapter_segments(
    segs: list[dict[str, Any]],
    chapter_end: float,
) -> list[tuple[float, float, str]]:
    """Group consecutive same-chapter segments into ~45s chunks (15-65s) with ~10s overlap."""
    if not segs:
        return []

    n = len(segs)
    windows: list[list[dict[str, Any]]] = []
    i = 0

    while i < n:
        j = i
        current: list[dict[str, Any]] = []
        while j < n:
            candidate = current + [segs[j]]
            span = _window_span(candidate, chapter_end)
            if current and span > MAX_CHUNK_SEC:
                break
            current.append(segs[j])
            j += 1
            if span >= TARGET_CHUNK_SEC:
                break

        # If a short trailing remainder (<15s) is left at the chapter end, merge it with
        # the previous chunk when possible rather than emitting a tiny fragment.
        if (
            windows
            and _window_span(current, chapter_end) < MIN_CHUNK_SEC
            and j == n
        ):
            merged_end = min(max(s["end"] for s in current), chapter_end) if chapter_end > 0 else max(s["end"] for s in current)
            prev_start = windows[-1][0]["start"]
            if merged_end - prev_start <= MAX_CHUNK_SEC + 5.0:
                existing_keys = {(s["start"], s["text"]) for s in windows[-1]}
                for seg in current:
                    key = (seg["start"], seg["text"])
                    if key not in existing_keys:
                        windows[-1].append(seg)
                        existing_keys.add(key)
                break

        windows.append(current)
        if j >= n:
            break

        next_i = _next_overlap_index(segs, i, j)
        i = next_i

    results: list[tuple[float, float, str]] = []
    for window in windows:
        start = window[0]["start"]
        raw_end = max(s["end"] for s in window)
        end = min(raw_end, chapter_end) if chapter_end > start else raw_end
        text = clean_text(" ".join(s["text"] for s in window))
        if not text:
            continue
        results.append((start, max(start, end), text))
    return results


def build_all(
    raw_dir: Path = RAW_DIR,
    transcripts_dir: Path = TRANSCRIPTS_DIR,
    chunks_output: Path = CHUNKS_OUTPUT,
    courses_output: Path = COURSES_OUTPUT,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, dict[str, Any]]]:
    """Process all *.info.json videos, write outputs, and return report stats."""
    info_paths = sorted(raw_dir.glob("*.info.json"))
    if not info_paths:
        raise FileNotFoundError(f"No *.info.json files found in '{raw_dir}'.")

    seen_ids: set[str] = set()
    videos: list[dict[str, Any]] = []
    for path in info_paths:
        info = json.loads(path.read_text(encoding="utf-8"))
        video_id = str(info.get("id") or "").strip()
        if not video_id:
            raise ValueError(f"Missing 'id' field in '{path.name}'.")
        if video_id in seen_ids:
            continue
        seen_ids.add(video_id)
        videos.append(info)

    # Sort deterministically by video_id
    videos.sort(key=lambda item: str(item["id"]))

    all_chunks: list[dict[str, Any]] = []
    courses_manifest: list[dict[str, Any]] = []
    stats: dict[str, dict[str, Any]] = {}

    for info in videos:
        video_id = str(info["id"])
        video_title = str(info.get("title") or video_id)
        channel = str(info.get("channel") or info.get("uploader") or "Unknown")
        duration_sec = int(round(float(info.get("duration") or 0)))
        chapters = normalize_chapters(info)

        source, transcript_path, segments = load_transcript(
            video_id=video_id,
            raw_dir=raw_dir,
            transcripts_dir=transcripts_dir,
        )
        grouped = map_segments_to_chapters(segments, chapters)

        video_chunks: list[dict[str, Any]] = []
        chunk_index = 0
        manifest_chapters: list[dict[str, Any]] = []

        for chapter, ch_segs in zip(chapters, grouped):
            manifest_chapters.append(
                {
                    "title": chapter["title"],
                    "start_time": chapter["start_time"],
                    "end_time": chapter["end_time"],
                    "browser_runnable": is_browser_runnable(chapter["title"]),
                }
            )
            windows = chunk_chapter_segments(ch_segs, float(chapter["end_time"]))
            for start_sec, end_sec, text in windows:
                video_chunks.append(
                    {
                        "chunk_id": f"{video_id}_{chunk_index}",
                        "video_id": video_id,
                        "video_title": video_title,
                        "channel": channel,
                        "chapter_title": chapter["title"],
                        "chapter_start_sec": int(chapter["start_time"]),
                        "start_sec": int(round(start_sec)),
                        "end_sec": int(round(end_sec)),
                        "source": source,
                        "text": text,
                    }
                )
                chunk_index += 1

        all_chunks.extend(video_chunks)
        courses_manifest.append(
            {
                "id": video_id,
                "title": video_title,
                "channel": channel,
                "duration_sec": duration_sec,
                "chapters": manifest_chapters,
            }
        )

        durations = [max(0, c["end_sec"] - c["start_sec"]) for c in video_chunks]
        word_counts = [len(c["text"].split()) for c in video_chunks]
        stats[video_id] = {
            "title": video_title,
            "source": source,
            "transcript_file": transcript_path.name,
            "segments": len(segments),
            "chapters": len(chapters),
            "chunks": len(video_chunks),
            "avg_duration_sec": (sum(durations) / len(durations)) if durations else 0.0,
            "avg_words": (sum(word_counts) / len(word_counts)) if word_counts else 0.0,
            "sample": video_chunks[0] if video_chunks else None,
        }

    chunks_output.parent.mkdir(parents=True, exist_ok=True)
    chunks_output.write_text(
        json.dumps(all_chunks, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    courses_json = json.dumps(courses_manifest, indent=2, ensure_ascii=False)
    courses_output.parent.mkdir(parents=True, exist_ok=True)
    courses_output.write_text(courses_json, encoding="utf-8")

    if Path("web").is_dir():
        WEB_COURSES_OUTPUT.parent.mkdir(parents=True, exist_ok=True)
        WEB_COURSES_OUTPUT.write_text(courses_json, encoding="utf-8")

    return all_chunks, courses_manifest, stats


def print_report(
    all_chunks: list[dict[str, Any]],
    courses_manifest: list[dict[str, Any]],
    stats: dict[str, dict[str, Any]],
) -> None:
    print("=== CHUNKING VERIFICATION REPORT ===")
    print(f"Total videos processed: {len(courses_manifest)}")
    print(f"Total chunks written:   {len(all_chunks)} -> {CHUNKS_OUTPUT}")
    print(f"Course manifest:        {COURSES_OUTPUT}")
    print()

    for video_id, info in stats.items():
        print(f"Video: {video_id} ({info['title']})")
        print(f"  Source:           {info['source']} ({info['transcript_file']}, {info['segments']} segments)")
        print(f"  Total chapters:   {info['chapters']}")
        print(f"  Total chunks:     {info['chunks']}")
        print(f"  Avg duration:     {info['avg_duration_sec']:.1f}s")
        print(f"  Avg word count:   {info['avg_words']:.1f} words")
        print()

    print("=== SAMPLE CHUNKS ===")
    for vid in ("rfscVS0vtbw", "6GuyMZ-cSzE"):
        sample = stats.get(vid, {}).get("sample")
        if sample is None:
            print(f"[{vid}] No sample chunk found.")
            continue
        print(
            f"[{vid}] chapter_title={sample['chapter_title']!r} | "
            f"start_sec={sample['start_sec']} | end_sec={sample['end_sec']}"
        )
        print(f"  text[:200]: {sample['text'][:200]!r}")
        print()


def main() -> int:
    all_chunks, courses_manifest, stats = build_all()
    print_report(all_chunks, courses_manifest, stats)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
