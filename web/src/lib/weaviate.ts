import weaviate, { type WeaviateClient } from "weaviate-client";

export const COLLECTION_NAME = "PythonCourseChunk";
export const KNOWN_VIDEO_IDS = ["rfscVS0vtbw", "6GuyMZ-cSzE"] as const;

const SEARCH_TIMEOUT_MS = 5000;
const RETURN_PROPERTIES = [
  "video_id",
  "video_title",
  "chapter_title",
  "start_sec",
  "text",
] as const;

export interface CourseChunk {
  video_id: string;
  video_title: string;
  chapter_title: string;
  start_sec: number;
  text: string;
  score: number;
}

type RawChunkProps = {
  video_id?: string;
  video_title?: string;
  chapter_title?: string;
  start_sec?: number;
  text?: string;
};

const globalForWeaviate = globalThis as typeof globalThis & {
  __weaviateClientPromise?: Promise<WeaviateClient>;
};

function getWeaviateClient(): Promise<WeaviateClient> {
  if (!globalForWeaviate.__weaviateClientPromise) {
    const url = process.env.WEAVIATE_URL?.trim();
    const apiKey = process.env.WEAVIATE_API_KEY?.trim();

    if (!url || !apiKey) {
      return Promise.reject(
        new Error(
          "Missing WEAVIATE_URL or WEAVIATE_API_KEY environment variables."
        )
      );
    }

    const promise = weaviate
      .connectToWeaviateCloud(url, {
        authCredentials: new weaviate.ApiKey(apiKey),
      })
      .catch((err) => {
        globalForWeaviate.__weaviateClientPromise = undefined;
        throw err;
      });

    globalForWeaviate.__weaviateClientPromise = promise;
  }

  return globalForWeaviate.__weaviateClientPromise;
}

function resetWeaviateClient(failedClient?: WeaviateClient): void {
  globalForWeaviate.__weaviateClientPromise = undefined;
  if (failedClient) {
    failedClient.close().catch(() => {
      // Ignore close errors on already-dropped connections.
    });
  }
}

async function withWeaviateClient<T>(
  fn: (client: WeaviateClient) => Promise<T>
): Promise<T> {
  let client: WeaviateClient | undefined;
  try {
    client = await getWeaviateClient();
    return await fn(client);
  } catch {
    resetWeaviateClient(client);
    const freshClient = await getWeaviateClient();
    try {
      return await fn(freshClient);
    } catch (retryErr) {
      resetWeaviateClient(freshClient);
      throw retryErr;
    }
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms.`));
    }, ms);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function mapObjectToChunk(obj: {
  properties: Record<string, unknown>;
  metadata?: { score?: number };
}): CourseChunk {
  const p = obj.properties as RawChunkProps;
  return {
    video_id: String(p.video_id ?? ""),
    video_title: String(p.video_title ?? ""),
    chapter_title: String(p.chapter_title ?? ""),
    start_sec: Number(p.start_sec ?? 0),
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

  const runSearch = () =>
    withWeaviateClient(async (client) => {
      const collection = client.collections.get<RawChunkProps>(COLLECTION_NAME);

      if (searchAll) {
        const results = await Promise.all(
          KNOWN_VIDEO_IDS.map((vid) =>
            collection.query.hybrid(trimmed, {
              alpha: 0.5,
              queryProperties: [{ name: "chapter_title", weight: 2 }, "text"],
              returnProperties: [...RETURN_PROPERTIES],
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
        returnProperties: [...RETURN_PROPERTIES],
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

  return withTimeout(runSearch(), SEARCH_TIMEOUT_MS, "Weaviate search");
}

export async function pingWeaviate(): Promise<void> {
  await withWeaviateClient(async (client) => {
    const collection = client.collections.get<RawChunkProps>(COLLECTION_NAME);
    await collection.query.fetchObjects({ limit: 1 });
  });
}
