import weaviate, { type WeaviateClient } from "weaviate-client";

export const COLLECTION_NAME = "PythonCourseChunk";
export const KNOWN_VIDEO_IDS = ["rfscVS0vtbw", "6GuyMZ-cSzE"] as const;

export interface CourseChunk {
  chunk_id: string;
  video_id: string;
  video_title: string;
  channel: string;
  chapter_title: string;
  chapter_start_sec: number;
  start_sec: number;
  end_sec: number;
  source: string;
  text: string;
  score: number;
}

type RawChunkProps = {
  chunk_id?: string;
  video_id?: string;
  video_title?: string;
  channel?: string;
  chapter_title?: string;
  chapter_start_sec?: number;
  start_sec?: number;
  end_sec?: number;
  source?: string;
  text?: string;
};

async function withWeaviateClient<T>(
  fn: (client: WeaviateClient) => Promise<T>
): Promise<T> {
  const url = process.env.WEAVIATE_URL?.trim();
  const apiKey = process.env.WEAVIATE_API_KEY?.trim();

  if (!url || !apiKey) {
    throw new Error(
      "Missing WEAVIATE_URL or WEAVIATE_API_KEY environment variables."
    );
  }

  const client = await weaviate.connectToWeaviateCloud(url, {
    authCredentials: new weaviate.ApiKey(apiKey),
  });

  try {
    return await fn(client);
  } finally {
    await client.close();
  }
}

function mapObjectToChunk(obj: {
  properties: Record<string, unknown>;
  metadata?: { score?: number };
}): CourseChunk {
  const p = obj.properties as RawChunkProps;
  return {
    chunk_id: String(p.chunk_id ?? ""),
    video_id: String(p.video_id ?? ""),
    video_title: String(p.video_title ?? ""),
    channel: String(p.channel ?? ""),
    chapter_title: String(p.chapter_title ?? ""),
    chapter_start_sec: Number(p.chapter_start_sec ?? 0),
    start_sec: Number(p.start_sec ?? 0),
    end_sec: Number(p.end_sec ?? 0),
    source: String(p.source ?? ""),
    text: String(p.text ?? ""),
    score: typeof obj.metadata?.score === "number" ? obj.metadata.score : 0,
  };
}

export async function searchCourseChunks(
  query: string,
  videoFilter?: string
): Promise<CourseChunk[]> {
  const trimmed = query.trim();
  if (!trimmed) {
    return [];
  }

  const normalizedFilter = videoFilter?.trim();
  const searchAll = !normalizedFilter || normalizedFilter === "all";

  return withWeaviateClient(async (client) => {
    const collection = client.collections.get<RawChunkProps>(COLLECTION_NAME);

    if (searchAll) {
      const results = await Promise.all(
        KNOWN_VIDEO_IDS.map((vid) =>
          collection.query.hybrid(trimmed, {
            alpha: 0.5,
            queryProperties: [{ name: "chapter_title", weight: 2 }, "text"],
            filters: collection.filter.byProperty("video_id").equal(vid),
            limit: 3,
            returnMetadata: ["score"],
          })
        )
      );

      return results
        .flatMap((res) =>
          res.objects.map((obj) =>
            mapObjectToChunk({
              properties: obj.properties as Record<string, unknown>,
              metadata: obj.metadata,
            })
          )
        )
        .sort((a, b) => b.score - a.score);
    }

    const res = await collection.query.hybrid(trimmed, {
      alpha: 0.5,
      queryProperties: [{ name: "chapter_title", weight: 2 }, "text"],
      filters: collection.filter.byProperty("video_id").equal(normalizedFilter),
      limit: 6,
      returnMetadata: ["score"],
    });

    return res.objects
      .map((obj) =>
        mapObjectToChunk({
          properties: obj.properties as Record<string, unknown>,
          metadata: obj.metadata,
        })
      )
      .sort((a, b) => b.score - a.score);
  });
}

export async function pingWeaviate(): Promise<void> {
  await withWeaviateClient(async (client) => {
    const collection = client.collections.get<RawChunkProps>(COLLECTION_NAME);
    await collection.query.fetchObjects({ limit: 1 });
  });
}
