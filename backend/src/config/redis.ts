import Redis from "ioredis";

type MemoryEntry = { value: string; expiresAt?: number };
const memoryStore = new Map<string, MemoryEntry>();

let redisClient: Redis | null = null;
/** the connection is down: kept in memory until it is back (it was one error, and never Redis again until a restart) */
let redisUnavailable = false;

function memoryGet(key: string): string | null {
  const entry = memoryStore.get(key);
  if (!entry) return null;
  if (entry.expiresAt && Date.now() > entry.expiresAt) {
    memoryStore.delete(key);
    return null;
  }
  return entry.value;
}

function memorySet(key: string, value: string, ttlSec?: number) {
  memoryStore.set(key, {
    value,
    expiresAt: ttlSec ? Date.now() + ttlSec * 1000 : undefined,
  });
}

function memoryDel(key: string) {
  memoryStore.delete(key);
}

export function getRedisClient(): Redis | null {
  if (!process.env.REDIS_URL?.trim() || process.env.DISABLE_REDIS === "true") return null;
  if (!redisClient) {
    redisClient = new Redis(process.env.REDIS_URL, {
      maxRetriesPerRequest: 1,
      // the first command waits for the connection: refused at once, it turned Redis off for the life of the process
      enableOfflineQueue: true,
      connectTimeout: 5000,
    });
    redisClient.on("ready", () => {
      redisUnavailable = false;
      console.log("✅ Redis connected");
    });
    redisClient.on("error", (err) => {
      console.warn("Redis unavailable, using in-memory OTP store:", err.message);
      redisUnavailable = true;
    });
  }
  return redisUnavailable ? null : redisClient;
}

export async function cacheSet(
  key: string,
  value: string,
  ttlSec: number,
): Promise<void> {
  const redis = getRedisClient();
  if (redis && !redisUnavailable) {
    try {
      await redis.set(key, value, "EX", ttlSec);
      return;
    } catch {
      /* away: kept in memory, and Redis is used again when it is back */
    }
  }
  memorySet(key, value, ttlSec);
}

export async function cacheGet(key: string): Promise<string | null> {
  const redis = getRedisClient();
  if (redis && !redisUnavailable) {
    try {
      const value = await redis.get(key);
      if (value !== null) return value;
    } catch {
      /* away: what is in memory */
    }
  }
  return memoryGet(key);
}

export async function cacheDel(key: string): Promise<void> {
  memoryDel(key); // (it may have been kept here while Redis was away)
  const redis = getRedisClient();
  if (redis) {
    try {
      await redis.del(key);
    } catch {
      /* away: it comes back by itself */
    }
  }
}
