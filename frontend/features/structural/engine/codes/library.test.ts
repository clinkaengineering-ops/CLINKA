import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ALL_RULES, PROFILES, verificationSummary } from "./index";

const ENGINE = path.resolve(__dirname, "..");

describe("code library", () => {
  it("every rule names its code and edition and has a status", () => {
    for (const r of ALL_RULES) {
      expect(r.id).toMatch(/^(ECP203|ECP201|SBC304|SBC301|ACI318|ASCE7|EN1992|EN1998|EN1991|METHOD)\./);
      expect(r.ref.edition.length).toBeGreaterThan(0);
      expect(["draft", "verified-text", "verified-example", "engineer-reviewed"]).toContain(r.status);
      // a rule can only claim to be checked against the text when its clause is recorded
      if (r.status !== "draft") expect(r.ref.clause).not.toBeNull();
    }
    expect(new Set(ALL_RULES.map((r) => r.id)).size).toBe(ALL_RULES.length);
  });

  it("all four profiles are available, and the Egyptian one uses cube strength", () => {
    expect(PROFILES.filter((p) => p.available).map((p) => p.id)).toEqual(["EG", "SA", "US", "UK"]);
    expect(PROFILES.find((p) => p.id === "EG")!.concreteStrength).toBe("cube");
    expect(verificationSummary("EG").draft).toBeGreaterThan(0);
  });

  // Guard: code numbers must live in engine/codes only — never typed again in the engine.
  it("no code coefficient is written outside the library", () => {
    const forbidden: [RegExp, string][] = [
      [/\bGAMMA_[CS]\s*=/, "material factor defined outside codes/"],
      [/0\.67\s*\*\s*(inputs\.)?fcu/, "stress block written outside codes/"],
      [/0\.35\s*\*\s*(inputs\.)?fcu/, "column axial formula written outside codes/"],
      [/0\.24\s*\*\s*Math\.sqrt/, "shear strength written outside codes/"],
      [/0\.316\s*\*/, "punching strength written outside codes/"],
      [/\b1\.4\s*\*\s*\(/, "dead load factor written outside codes/"],
      [/\b1\.6\s*\*\s*inputs\.liveLoad/, "live load factor written outside codes/"],
      [/\bag:\s*\{\s*1:/, "seismic zone table written outside codes/"],
    ];
    const offenders: string[] = [];
    for (const f of readdirSync(ENGINE)) {
      if (!f.endsWith(".ts") || f.endsWith(".test.ts")) continue;
      const text = readFileSync(path.join(ENGINE, f), "utf8");
      for (const [re, why] of forbidden) if (re.test(text)) offenders.push(`${f}: ${why}`);
    }
    expect(offenders).toEqual([]);
  });
});
