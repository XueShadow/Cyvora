import "server-only";
import type { NextRequest } from "next/server";
import { createHmac } from "node:crypto";
import { getSessionSecret } from "@/lib/admin/env";

type RateLimitResult = { allowed: boolean; retryAfterSeconds: number };
const localBuckets = new Map<string, number[]>();
const redisWindowScript = [
  "local key = KEYS[1]",
  "local now = tonumber(ARGV[1])",
  "local window = tonumber(ARGV[2])",
  "local limit = tonumber(ARGV[3])",
  "redis.call('ZREMRANGEBYSCORE', key, 0, now - window)",
  "local count = redis.call('ZCARD', key)",
  "if count >= limit then",
  "  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')",
  "  return {0, math.max(1, math.ceil((tonumber(oldest[2]) + window - now) / 1000))}",
  "end",
  "redis.call('ZADD', key, now, ARGV[4])",
  "redis.call('PEXPIRE', key, window)",
  "return {1, 0}",
].join("\n");

function trustedClientIp(request: NextRequest): string {
  if (process.env.NODE_ENV !== "production") return "local-development";
  const hops = Number(process.env.TRUSTED_PROXY_HOPS);
  const chain = request.headers.get("x-forwarded-for")?.split(",").map((part) => part.trim());
  if (!Number.isInteger(hops) || hops < 1 || !chain || chain.length < hops) {
    throw new Error("Trusted proxy configuration is required for administrator rate limiting.");
  }
  const ip = chain[chain.length - hops];
  if (!ip || ip.length > 64 || !/^[0-9a-fA-F:.]+$/.test(ip)) {
    throw new Error("The proxy supplied an invalid client address.");
  }
  return ip;
}

export async function enforceRateLimit(
  request: NextRequest,
  scope: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  const ip = trustedClientIp(request);
  const identifier = createHmac("sha256", getSessionSecret()).update(`${scope}:${ip}`).digest("hex");
  const key = `cyvora-admin:${scope}:${identifier}`;

  const endpoint = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!endpoint || !token) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("A shared Redis rate-limit store is required in production.");
    }
    const now = Date.now();
    const bucket = (localBuckets.get(key) ?? []).filter((timestamp) => timestamp > now - windowSeconds * 1000);
    if (bucket.length >= limit) {
      localBuckets.set(key, bucket);
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((bucket[0] + windowSeconds * 1000 - now) / 1000)) };
    }
    bucket.push(now);
    localBuckets.set(key, bucket);
    return { allowed: true, retryAfterSeconds: 0 };
  }

  const redisUrl = new URL(endpoint);
  if (redisUrl.protocol !== "https:") throw new Error("Redis REST must use HTTPS.");
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(["EVAL", redisWindowScript, "1", key, Date.now(), windowSeconds * 1000, limit, crypto.randomUUID()]),
    cache: "no-store",
    signal: AbortSignal.timeout(3_000),
  });
  if (!response.ok) throw new Error("The shared administrator rate-limit store is unavailable.");
  const payload: unknown = await response.json();
  if (
    typeof payload !== "object" || payload === null || !("result" in payload) ||
    !Array.isArray(payload.result) || payload.result.length !== 2 ||
    (payload.result[0] !== 0 && payload.result[0] !== 1)
  ) throw new Error("The shared administrator rate-limit store returned an invalid response.");
  return {
    allowed: payload.result[0] === 1,
    retryAfterSeconds: Number(payload.result[1]) || 0,
  };
}
