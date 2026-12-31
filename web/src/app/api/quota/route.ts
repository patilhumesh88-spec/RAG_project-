import { NextResponse } from "next/server";
import {
  extractClientIp,
  getQuotaStatus,
  hashClientIp,
} from "@/lib/ratelimit";

export async function GET(req: Request) {
  const ip = extractClientIp(req.headers);
  const ipHash = hashClientIp(ip);
  try {
    const status = await getQuotaStatus(ipHash);
    return NextResponse.json(status);
  } catch (err) {
    console.error("[/api/quota] Error checking quota:", err);
    return NextResponse.json(
      { error: "Unable to check demo quota." },
      { status: 500 }
    );
  }
}
