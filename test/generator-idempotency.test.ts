// Asset generator acceptance: `pnpm run gen` must be idempotent — the
// generated assets.ts, example preset, and preset.yml are byte-identical
// before and after regeneration, and always in sync with the checked-in
// sources (agents/, skills/, scripts/).

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, test } from "vitest";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const GEN_URL = pathToFileURL(path.join(ROOT, "script", "gen-assets.ts")).href;

const OUTPUTS = [
  "src/generated/assets.ts",
  "examples/presets/holos/agent.cordis.yml",
  "examples/presets/holos/preset.yml",
];

async function snapshot(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const rel of OUTPUTS) {
    out[rel] = await readFile(path.join(ROOT, rel), "utf-8");
  }
  return out;
}

describe("asset generator idempotency", () => {
  test("regenerating twice leaves every output byte-identical", async () => {
    const before = await snapshot();
    // Cache-busted dynamic imports execute main() fresh each time.
    await import(`${GEN_URL}?regen=1`);
    const afterFirst = await snapshot();
    await import(`${GEN_URL}?regen=2`);
    const afterSecond = await snapshot();

    for (const rel of OUTPUTS) {
      expect(afterFirst[rel], `${rel} after first regen`).toBe(before[rel]);
      expect(afterSecond[rel], `${rel} after second regen`).toBe(afterFirst[rel]);
    }
  });

  test("generated assets cover 4 agents, 17 skills, and script+theme files", async () => {
    const assets = await import("../src/generated/assets.ts");
    expect(Object.keys(assets.AGENTS).sort()).toEqual(["auditor", "critic", "editor", "methodologist"]);
    expect(Object.keys(assets.SKILLS)).toHaveLength(17);
    // At least the 5 utility scripts plus the 5 matplotlib themes.
    const scriptPaths = Object.keys(assets.SCRIPTS);
    expect(scriptPaths.filter((p) => p.startsWith("themes/"))).toHaveLength(5);
    expect(scriptPaths.length).toBeGreaterThanOrEqual(10);
  });
});
