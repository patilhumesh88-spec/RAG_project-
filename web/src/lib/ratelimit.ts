import { createHash } from "node:crypto";
import { Redis } from "@upstash/redis";

export const DEMO_IP_LIMIT = 20;
export const DEMO_GLOBAL_DAILY_LIMIT = 200;

const IP_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const GLOBAL_TTL_SECONDS = 48 * 60 * 60; // 48 hours

let redisClient: Redis | null = null;

function getRedis(): Redis {
  if (!redisClient) {
    redisClient = Redis.fromEnv();
  }
  return redisClient;
}

function getTodayKey(): string {
  const date = new Date().toISOString().slice(0, 10); // YYYY-MM-DD (UTC)
  return `demo:global:${date}`;
}

function getIpKey(ipHash: string): string {
  return `demo:ip:${ipHash}`;
}

export function extractClientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "127.0.0.1";
}

export function hashClientIp(ip: string): string {
  const salt = process.env.CRON_SECRET ?? "";
  return createHash("sha256").update(`${ip}${salt}`).digest("hex");
}

export interface QuotaStatus {
  remaining: number;
  limit: number;
  globalExhausted: boolean;
}

export interface ConsumeQuotaResult {
  allowed: boolean;
  remaining: number;
  limit: number;
  reason: "DEMO_LIMIT_REACHED" | "GLOBAL_LIMIT_REACHED" | null;
}

export async function getQuotaStatus(ipHash: string): Promise<QuotaStatus> {
  const redis = getRedis();
  const [ipRaw, globalRaw] = await redis.mget<[number | null, number | null]>(
    getIpKey(ipHash),
    getTodayKey()
  );

  const ipCount = Number(ipRaw ?? 0);
  const globalCount = Number(globalRaw ?? 0);
  const globalExhausted = globalCount >= DEMO_GLOBAL_DAILY_LIMIT;
  const remaining = globalExhausted
    ? 0
    : Math.max(0, DEMO_IP_LIMIT - ipCount);

  return {
    remaining,
    limit: DEMO_IP_LIMIT,
    globalExhausted,
  };
}

export async function consumeDemoQuota(
  ipHash: string
): Promise<ConsumeQuotaResult> {
  const redis = getRedis();
  const ipKey = getIpKey(ipHash);
  const globalKey = getTodayKey();

  const status = await getQuotaStatus(ipHash);
  if (status.globalExhausted) {
    return {
      allowed: false,
      remaining: 0,
      limit: DEMO_IP_LIMIT,
      reason: "GLOBAL_LIMIT_REACHED",
    };
  }
  if (status.remaining <= 0) {
    return {
      allowed: false,
      remaining: 0,
      limit: DEMO_IP_LIMIT,
      reason: "DEMO_LIMIT_REACHED",
    };
  }

  const pipeline = redis.pipeline();
  pipeline.incr(ipKey);
  pipeline.incr(globalKey);
  const results = await pipeline.exec<[number, number]>();

  const ipCount = Number(results[0] ?? 1);
  const globalCount = Number(results[1] ?? 1);

  const ttlPipeline = redis.pipeline();
  if (ipCount === 1) {
    ttlPipeline.expire(ipKey, IP_TTL_SECONDS);
  }
  if (globalCount === 1) {
    ttlPipeline.expire(globalKey, GLOBAL_TTL_SECONDS);
  }
  if (ipCount === 1 || globalCount === 1) {
    await ttlPipeline.exec();
  }

  if (globalCount > DEMO_GLOBAL_DAILY_LIMIT || ipCount > DEMO_IP_LIMIT) {
    const rollback = redis.pipeline();
    rollback.decr(ipKey);
    rollback.decr(globalKey);
    await rollback.exec();

    return {
      allowed: false,
      remaining: 0,
      limit: DEMO_IP_LIMIT,
      reason:
        globalCount > DEMO_GLOBAL_DAILY_LIMIT
          ? "GLOBAL_LIMIT_REACHED"
          : "DEMO_LIMIT_REACHED",
    };
  }

  return {
    allowed: true,
    remaining: Math.max(0, DEMO_IP_LIMIT - ipCount),
    limit: DEMO_IP_LIMIT,
    reason: null,
  };
}
