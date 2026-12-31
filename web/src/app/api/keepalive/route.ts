import { timingSafeEqual } from "node:crypto";
import { Redis } from "@upstash/redis";
import { NextResponse } from "next/server";
import { pingWeaviate } from "@/lib/weaviate";

function isAuthorized(
  authHeader: string | null,
  secret: string | undefined
): boolean {
  if (!authHeader || !secret) return false;
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(authHeader, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function GET(req: Request) {
  const authHeader = req.headers.get("authorization");
  if (!isAuthorized(authHeader, process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const redis = Redis.fromEnv();
    await Promise.all([pingWeaviate(), redis.ping()]);
    return NextResponse.json({
      ok: true,
      services: { weaviate: "ok", redis: "ok" },
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error("[/api/keepalive] Keepalive ping failed:", err);
    return NextResponse.json(
      { ok: false, error: "Keepalive ping failed." },
      { status: 500 }
    );
  }
}
