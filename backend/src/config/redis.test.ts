/**
 * Redis is really used (audit of January 2027): the very first command used to be refused, and that one error turned Redis
 * off until the next restart — signed-out sessions came back to life with every update of the site. A small server here
 * speaks just enough of its language.
 */
import net from "node:net";
import type { Redis } from "ioredis";

const store = new Map<string, string>();
const sockets = new Set<net.Socket>();
const bulk = (s: string) => `$${Buffer.byteLength(s)}\r\n${s}\r\n`;
function answer(args: string[]): string {
  const [cmd, key, value] = args;
  switch (cmd.toLowerCase()) {
    case "info": return bulk("redis_version:7.0.0\r\nloading:0\r\n");
    case "set": store.set(key, value); return "+OK\r\n";
    case "get": return store.has(key) ? bulk(store.get(key)!) : "$-1\r\n";
    case "del": return `:${store.delete(key) ? 1 : 0}\r\n`;
    default: return "+OK\r\n";
  }
}
const start = (port = 0) => new Promise<net.Server>((ok) => {
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket)).on("error", () => undefined);
    socket.on("data", (data) => {
      const parts = data.toString().split("\r\n");
      for (let i = 0; i < parts.length; ) {
        if (!parts[i].startsWith("*")) { i++; continue; }
        const n = Number(parts[i].slice(1)), args: string[] = [];
        for (let k = 0; k < n; k++) args.push(parts[i + 2 + 2 * k]);
        i += 1 + 2 * n;
        socket.write(answer(args));
      }
    });
  });
  server.listen(port, "127.0.0.1", () => ok(server));
});
const stop = (server: net.Server) => new Promise<void>((ok) => { for (const s of sockets) s.destroy(); server.close(() => ok()); });
const until = async (what: () => boolean) => { for (let i = 0; i < 100 && !what(); i++) await new Promise((r) => setTimeout(r, 50)); expect(what()).toBe(true); };

it("the first thing kept is in Redis, and Redis is used again after it was away", async () => {
  jest.spyOn(console, "log").mockImplementation(() => undefined);
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
  let server = await start();
  const port = (server.address() as net.AddressInfo).port;
  process.env.REDIS_URL = `redis://127.0.0.1:${port}`;
  delete process.env.DISABLE_REDIS;
  const { cacheSet, cacheGet, cacheDel, getRedisClient } = await import("./redis");

  await cacheSet("signed-out:1", "yes", 60);
  expect(store.get("signed-out:1")).toBe("yes");
  const client = getRedisClient() as Redis;
  expect(client).not.toBeNull();

  // away: nothing is lost, and nothing throws
  await stop(server);
  await until(() => getRedisClient() === null);
  await cacheSet("signed-out:2", "yes", 60);
  expect(await cacheGet("signed-out:2")).toBe("yes");

  // back: used again by itself
  server = await start(port);
  await until(() => getRedisClient() !== null);
  await cacheSet("signed-out:3", "yes", 60);
  expect(store.get("signed-out:3")).toBe("yes");
  await cacheDel("signed-out:3");
  expect(await cacheGet("signed-out:3")).toBeNull();

  client.disconnect();
  await stop(server);
}, 20_000);
