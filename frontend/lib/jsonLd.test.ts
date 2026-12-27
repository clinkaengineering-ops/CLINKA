import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { jsonForScript } from "./jsonLd";

describe("JSON inside a <script>", () => {
  it("a title cannot close the element, and reads back the same", () => {
    const title = "Villa </script><script>alert(1)</script> <!-- & \u2028";
    const text = jsonForScript({ title });
    expect(text).not.toMatch(/[<>&\u2028]/);
    expect(JSON.parse(text)).toEqual({ title });
  });

  it("no page writes JSON.stringify straight into its HTML", () => {
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((n) => {
        const p = join(dir, n);
        return statSync(p).isDirectory() ? files(p) : p.endsWith(".tsx") ? [p] : [];
      });
    const root = join(__dirname, "..");
    const bad = [...files(join(root, "app")), ...files(join(root, "features"))].filter((f) => /__html:\s*JSON\.stringify/.test(readFileSync(f, "utf8")));
    expect(bad).toEqual([]);
  });
});
