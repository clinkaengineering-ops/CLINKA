import type { Request, Response } from "express";
import { rejectCrossSiteWrites } from "./crossSite.middleware";

const ask = (method: string, headers: Record<string, string>, cookies: Record<string, string> = { token: "t" }) => {
  const next = jest.fn();
  rejectCrossSiteWrites({ method, headers, cookies } as unknown as Request, {} as Response, next);
  return next.mock.calls[0][0]?.statusCode ?? "through";
};

describe("requests sent by another site", () => {
  const env = { ...process.env };
  beforeAll(() => {
    process.env.NODE_ENV = "production";
    process.env.CLIENT_URL = "https://site.example";
    process.env.API_URL = "https://api.site.example/api";
  });
  afterAll(() => { process.env = env; });

  it("are refused when they would change something with the visitor's session", () => {
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) expect(ask(m, { origin: "https://evil.example" })).toBe(403);
    expect(ask("POST", { origin: "null" })).toBe(403);
    expect(ask("POST", { origin: "https://site.example.evil.example" })).toBe(403);
    expect(ask("POST", { "sec-fetch-site": "cross-site" })).toBe(403);
  });

  it("our own pages, reading, webhooks and Bearer tokens go on as before", () => {
    expect(ask("POST", { origin: "https://site.example" })).toBe("through");
    expect(ask("POST", { origin: "https://other.example", host: "other.example" })).toBe("through");
    expect(ask("GET", { origin: "https://evil.example" })).toBe("through");
    expect(ask("POST", {})).toBe("through");
    expect(ask("POST", { origin: "https://evil.example" }, {})).toBe("through");
  });
});
