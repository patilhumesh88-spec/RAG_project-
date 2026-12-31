"""Ingest chapter-aware course chunks into Weaviate Cloud (PythonCourseChunk).

Usage:
    python scripts/ingest_weaviate.py
    python scripts/ingest_weaviate.py --recreate
    python scripts/ingest_weaviate.py --video-id rfscVS0vtbw
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
import weaviate
from weaviate.classes.config import Configure, DataType, Property
from weaviate.classes.init import Auth
from weaviate.classes.query import Filter
from weaviate.util import generate_uuid5

COLLECTION_NAME = "PythonCourseChunk"
DEFAULT_CHUNKS_PATH = Path("data/processed/chunks.json")
DEFAULT_BATCH_SIZE = 50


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


def ensure_collection(client: weaviate.WeaviateClient, recreate: bool) -> Any:
    """Create PythonCourseChunk collection (or recreate it if requested)."""
    exists = client.collections.exists(COLLECTION_NAME)
    if exists and recreate:
        print(f"Deleting existing collection '{COLLECTION_NAME}' (--recreate)...")
        client.collections.delete(COLLECTION_NAME)
        exists = False

    if not exists:
        print(f"Creating collection '{COLLECTION_NAME}'...")
        return client.collections.create(
            name=COLLECTION_NAME,
            vector_config=Configure.Vectors.text2vec_weaviate(
                source_properties=["chapter_title", "text"]
            ),
            properties=[
                Property(
                    name="chunk_id",
                    data_type=DataType.TEXT,
                    index_filterable=True,
                    index_searchable=False,
                ),
                Property(
                    name="video_id",
                    data_type=DataType.TEXT,
                    index_filterable=True,
                    index_searchable=False,
                ),
                Property(name="video_title", data_type=DataType.TEXT),
                Property(name="channel", data_type=DataType.TEXT),
                Property(name="chapter_title", data_type=DataType.TEXT),
                Property(name="chapter_start_sec", data_type=DataType.INT),
                Property(name="start_sec", data_type=DataType.INT),
                Property(name="end_sec", data_type=DataType.INT),
                Property(
                    name="source",
                    data_type=DataType.TEXT,
                    index_filterable=True,
                    index_searchable=False,
                ),
                Property(name="text", data_type=DataType.TEXT),
            ],
        )

    print(f"Using existing collection '{COLLECTION_NAME}'.")
    return client.collections.get(COLLECTION_NAME)


def load_chunks(chunks_path: Path, video_id_filter: str | None) -> dict[str, list[dict[str, Any]]]:
    """Load chunks.json and group by video_id, applying optional --video-id filter."""
    if not chunks_path.exists():
        raise FileNotFoundError(
            f"Chunks file not found: '{chunks_path}'. Run scripts/build_chunks.py first."
        )
    raw_chunks = json.loads(chunks_path.read_text(encoding="utf-8"))
    grouped: dict[str, list[dict[str, Any]]] = {}
    for chunk in raw_chunks:
        vid = str(chunk["video_id"])
        if video_id_filter and vid != video_id_filter:
            continue
        grouped.setdefault(vid, []).append(chunk)

    if video_id_filter and not grouped:
        raise ValueError(
            f"No chunks found for --video-id '{video_id_filter}' in '{chunks_path}'."
        )
    return grouped


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Ingest Python course chunks into Weaviate Cloud."
    )
    parser.add_argument(
        "--chunks-file",
        type=Path,
        default=DEFAULT_CHUNKS_PATH,
        help=f"Path to chunks JSON file (default: {DEFAULT_CHUNKS_PATH})",
    )
    parser.add_argument(
        "--video-id",
        type=str,
        default=None,
        help="Optional single YouTube video_id to re-ingest.",
    )
    parser.add_argument(
        "--recreate",
        action="store_true",
        help="Delete and recreate the PythonCourseChunk collection before ingesting.",
    )
    parser.add_argument(
        "--batch-size",
        type=int,
        default=DEFAULT_BATCH_SIZE,
        help=f"Weaviate fixed batch size (default: {DEFAULT_BATCH_SIZE})",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    try:
        weaviate_url, weaviate_api_key = load_env_and_credentials()
    except EnvironmentError as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        return 1

    grouped = load_chunks(args.chunks_file, args.video_id)
    total_to_upload = sum(len(items) for items in grouped.values())
    print(
        f"Loaded {total_to_upload} chunks across {len(grouped)} video(s): "
        f"{', '.join(sorted(grouped))}"
    )

    client = weaviate.connect_to_weaviate_cloud(
        cluster_url=weaviate_url,
        auth_credentials=Auth.api_key(weaviate_api_key),
    )
    try:
        collection = ensure_collection(client, recreate=args.recreate)
        failed_total = 0

        for vid in sorted(grouped):
            chunks = grouped[vid]
            print(f"\n[{vid}] Deleting any existing chunks before upload...")
            del_res = collection.data.delete_many(
                where=Filter.by_property("video_id").equal(vid)
            )
            print(f"[{vid}] Deleted {del_res.successful} existing object(s).")

            print(f"[{vid}] Uploading {len(chunks)} chunk(s) (batch_size={args.batch_size})...")
            with collection.batch.fixed_size(batch_size=args.batch_size) as batch:
                for chunk in chunks:
                    properties = {
                        "chunk_id": str(chunk["chunk_id"]),
                        "video_id": str(chunk["video_id"]),
                        "video_title": str(chunk["video_title"]),
                        "channel": str(chunk["channel"]),
                        "chapter_title": str(chunk["chapter_title"]),
                        "chapter_start_sec": int(chunk["chapter_start_sec"]),
                        "start_sec": int(chunk["start_sec"]),
                        "end_sec": int(chunk["end_sec"]),
                        "source": str(chunk["source"]),
                        "text": str(chunk["text"]),
                    }
                    batch.add_object(
                        properties=properties,
                        uuid=generate_uuid5(properties["chunk_id"]),
                    )

            failed = collection.batch.failed_objects
            if failed:
                failed_total += len(failed)
                print(
                    f"[ERROR] [{vid}] {len(failed)} object(s) failed during batch upload:",
                    file=sys.stderr,
                )
                for err in failed[:10]:
                    print(f"  - {err.message}", file=sys.stderr)
            else:
                print(f"[{vid}] Uploaded {len(chunks)} chunk(s) with 0 failures.")

        print("\n=== WEAVIATE AGGREGATE COUNTS ===")
        total_agg = collection.aggregate.over_all(total_count=True)
        print(f"Total objects in '{COLLECTION_NAME}': {total_agg.total_count}")
        for vid in sorted(grouped):
            vid_agg = collection.aggregate.over_all(
                filters=Filter.by_property("video_id").equal(vid),
                total_count=True,
            )
            print(f"  - {vid}: {vid_agg.total_count} object(s)")

        print(f"Total failed objects: {failed_total}")
        return 1 if failed_total > 0 else 0
    finally:
        client.close()


if __name__ == "__main__":
    raise SystemExit(main())
