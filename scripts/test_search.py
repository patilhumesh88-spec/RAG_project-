"""Run hybrid search smoke tests against Weaviate Cloud (PythonCourseChunk).

Usage:
    python scripts/test_search.py
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

from dotenv import load_dotenv
import weaviate
from weaviate.classes.init import Auth
from weaviate.classes.query import Filter, MetadataQuery

COLLECTION_NAME = "PythonCourseChunk"
COURSES_PATH = Path("data/courses.json")
FALLBACK_VIDEO_IDS = ["rfscVS0vtbw", "6GuyMZ-cSzE"]

TEST_QUERIES = [
    "how do dictionaries work in python",
    "how to use pydantic structured output with fastapi",
    "how does inheritance work with classes",
]


def load_env_and_credentials() -> tuple[str, str]:
    """Load .env and read Weaviate credentials."""
    load_dotenv(".env", override=False)

    weaviate_url = (
        os.getenv("WEAVIATE_URL")
        or os.getenv("WEAVIATE_CLUSTER_URL")
        or os.getenv("WCD_URL")
        or os.getenv("WCS_URL")
        or ""
    ).strip()
    weaviate_api_key = (
        os.getenv("WEAVIATE_API_KEY")
        or os.getenv("WCD_API_KEY")
        or os.getenv("WCS_API_KEY")
        or ""
    ).strip()

    missing: list[str] = []
    if not weaviate_url:
        missing.append("WEAVIATE_URL")
    if not weaviate_api_key:
        missing.append("WEAVIATE_API_KEY")
    if missing:
        raise EnvironmentError(
            f"Missing required environment variable(s): {', '.join(missing)}. "
            "Add them to .env (see .env.example) and re-run."
        )
    return weaviate_url, weaviate_api_key


def get_video_ids() -> list[str]:
    """Load video IDs from data/courses.json if present."""
    if COURSES_PATH.exists():
        courses = json.loads(COURSES_PATH.read_text(encoding="utf-8"))
        ids = [str(c["id"]) for c in courses if c.get("id")]
        if ids:
            return ids
    return list(FALLBACK_VIDEO_IDS)


def format_mm_ss(seconds: int | float) -> str:
    """Format seconds as MM:SS."""
    total = max(0, int(round(float(seconds))))
    mins, secs = divmod(total, 60)
    return f"{mins:02d}:{secs:02d}"


def main() -> int:
    try:
        weaviate_url, weaviate_api_key = load_env_and_credentials()
    except EnvironmentError as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        return 1

    video_ids = get_video_ids()
    client = weaviate.connect_to_weaviate_cloud(
        cluster_url=weaviate_url,
        auth_credentials=Auth.api_key(weaviate_api_key),
    )
    try:
        collection = client.collections.get(COLLECTION_NAME)
        for q_idx, query in enumerate(TEST_QUERIES, start=1):
            print("=" * 80)
            print(f"QUERY {q_idx}: {query!r}")
            print("=" * 80)
            for vid in video_ids:
                print(f"\n  Video: {vid}")
                response = collection.query.hybrid(
                    query=query,
                    alpha=0.5,
                    query_properties=["chapter_title^2", "text"],
                    filters=Filter.by_property("video_id").equal(vid),
                    limit=3,
                    return_metadata=MetadataQuery(score=True),
                )
                if not response.objects:
                    print("    (no hits)")
                    continue
                for rank, obj in enumerate(response.objects, start=1):
                    props = obj.properties
                    ts = format_mm_ss(props.get("start_sec", 0))
                    score = obj.metadata.score if obj.metadata else None
                    score_str = f"{score:.4f}" if score is not None else "n/a"
                    snippet = str(props.get("text", ""))[:140]
                    print(
                        f"    {rank}. [{props.get('video_id')}] "
                        f"{props.get('chapter_title')} @ {ts} | score={score_str}"
                    )
                    print(f"       {snippet!r}")
            print()
        return 0
    finally:
        client.close()


if __name__ == "__main__":
    raise SystemExit(main())
