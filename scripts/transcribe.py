"""Transcribe local course audio files using faster-whisper on CUDA (RTX 3050).

Usage:
    python scripts/transcribe.py --input-dir data/raw --output-dir data/transcripts
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

AUDIO_EXTENSIONS = {".m4a", ".opus", ".webm", ".mp3", ".wav"}
VIDEO_ID_PATTERN = re.compile(r"^([A-Za-z0-9_-]{11})(?:[_\s\-\.]|$)")

DEFAULT_MODEL = "large-v3-turbo"
DEFAULT_BATCH_SIZE = 4
DEFAULT_INITIAL_PROMPT = (
    "Python tutorial covering def, elif, tuple, dict, list comprehension, "
    "kwargs, Pydantic, FastAPI, SQLite, PEP 8, Streamlit, Gemini API, virtualenv."
)


def extract_video_id(audio_path: Path) -> str:
    """Extract the 11-character YouTube video_id from the filename prefix."""
    stem = audio_path.stem
    match = VIDEO_ID_PATTERN.match(stem)
    if match:
        return match.group(1)
    if len(stem) >= 11:
        print(
            f"[WARN] Could not match standard 11-char prefix delimiter in "
            f"'{audio_path.name}'; using first 11 characters: '{stem[:11]}'",
            file=sys.stderr,
        )
        return stem[:11]
    raise ValueError(
        f"Cannot extract an 11-character YouTube video_id from '{audio_path.name}'."
    )


def _is_cuda_dll_error(exc: Exception) -> bool:
    message = str(exc).lower()
    keywords = (
        "cudnn",
        "cublas",
        "libcud",
        "cudart",
        "cuda",
        "could not load library",
        "cannot open shared object",
        "dll load failed",
        "winerror 126",
    )
    return any(keyword in message for keyword in keywords)


def _print_cuda_help(exc: Exception) -> None:
    print(f"\n[ERROR] CUDA / cuDNN library error: {exc}", file=sys.stderr)
    print(
        "\nHelpful troubleshooting steps for RTX 3050 on Windows:\n"
        "  1. Verify GPU detection:\n"
        "     .\\venv\\Scripts\\python.exe -c \"import ctranslate2; print(ctranslate2.get_cuda_device_count())\"\n"
        "  2. Install the NVIDIA runtime DLL wheels into venv (no full toolkit needed):\n"
        "     .\\venv\\Scripts\\python.exe -m pip install nvidia-cublas-cu12 nvidia-cudnn-cu12\n"
        "  3. Ensure the NVIDIA driver is up to date and restart your terminal if you\n"
        "     installed CUDA/cuDNN manually so PATH includes their bin folders.\n",
        file=sys.stderr,
    )


def find_audio_files(input_dir: Path) -> list[Path]:
    """Return sorted audio files in input_dir matching supported extensions."""
    if not input_dir.exists():
        return []
    return sorted(
        p
        for p in input_dir.iterdir()
        if p.is_file() and p.suffix.lower() in AUDIO_EXTENSIONS
    )


def load_batched_pipeline(model_name: str):
    """Initialize WhisperModel + BatchedInferencePipeline on CUDA with int8."""
    try:
        from faster_whisper import BatchedInferencePipeline, WhisperModel
    except ImportError as exc:
        print(
            f"[ERROR] faster-whisper is not installed ({exc}). "
            "Install it with: pip install faster-whisper",
            file=sys.stderr,
        )
        raise SystemExit(1) from exc

    try:
        model = WhisperModel(model_name, device="cuda", compute_type="int8")
        return BatchedInferencePipeline(model=model)
    except (OSError, RuntimeError) as exc:
        if _is_cuda_dll_error(exc):
            _print_cuda_help(exc)
            raise SystemExit(1) from exc
        raise


def transcribe_file(
    pipeline,
    audio_path: Path,
    batch_size: int,
    initial_prompt: str,
) -> list[dict[str, float | str]]:
    """Transcribe a single audio file and return normalized segment dicts."""
    segments_iter, info = pipeline.transcribe(
        str(audio_path),
        batch_size=batch_size,
        vad_filter=True,
        language="en",
        initial_prompt=initial_prompt,
    )
    print(
        f"  Detected language={info.language} "
        f"(prob={info.language_probability:.2f}), duration={info.duration:.1f}s"
    )

    normalized: list[dict[str, float | str]] = []
    for seg in segments_iter:
        text = " ".join(seg.text.split())
        if not text:
            continue
        normalized.append(
            {
                "start": round(float(seg.start), 3),
                "end": round(float(seg.end), 3),
                "text": text,
            }
        )
    return normalized


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Transcribe course audio files with faster-whisper on CUDA."
    )
    parser.add_argument(
        "--input-dir",
        type=Path,
        default=Path("data/raw"),
        help="Directory containing audio files (default: data/raw)",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path("data/transcripts"),
        help="Directory for output <video_id>.json transcripts (default: data/transcripts)",
    )
    parser.add_argument(
        "--model",
        type=str,
        default=DEFAULT_MODEL,
        help=f"Whisper model name (default: {DEFAULT_MODEL})",
    )
    parser.add_argument(
        "--batch-size",
        type=int,
        default=DEFAULT_BATCH_SIZE,
        help=f"Batched inference size (default: {DEFAULT_BATCH_SIZE})",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    audio_files = find_audio_files(args.input_dir)
    if not audio_files:
        print(
            f"[INFO] No audio files ({', '.join(sorted(AUDIO_EXTENSIONS))}) "
            f"found in '{args.input_dir}'. Nothing to transcribe."
        )
        return 0

    args.output_dir.mkdir(parents=True, exist_ok=True)
    print(
        f"Loading faster-whisper model='{args.model}' "
        f"(device='cuda', compute_type='int8', batch_size={args.batch_size})..."
    )
    pipeline = load_batched_pipeline(args.model)

    for audio_path in audio_files:
        video_id = extract_video_id(audio_path)
        output_path = args.output_dir / f"{video_id}.json"
        print(f"\nTranscribing '{audio_path.name}' -> '{output_path}'...")
        try:
            segments = transcribe_file(
                pipeline=pipeline,
                audio_path=audio_path,
                batch_size=args.batch_size,
                initial_prompt=DEFAULT_INITIAL_PROMPT,
            )
        except (OSError, RuntimeError) as exc:
            if _is_cuda_dll_error(exc):
                _print_cuda_help(exc)
                return 1
            raise

        output_path.write_text(
            json.dumps(segments, indent=2, ensure_ascii=False),
            encoding="utf-8",
        )
        print(f"  Saved {len(segments)} segments to '{output_path}'.")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
