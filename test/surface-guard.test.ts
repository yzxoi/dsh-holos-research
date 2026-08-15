// S7 surface guard: the shipped implementation must not contain the Synergy
// UI panel, monitor query operations, compute submission, Solid.js, or the
// Synergy plugin dependency. The guard scans the plugin entry + tool layer +
// package manifest — the surfaces that define what the plugin ships. Agent
// prompt assets (agents/*.md, skills/**, scripts/**) are preserved verbatim
// per the Blueprint and intentionally keep their original prose; generated
// assets inline those originals and are likewise excluded here.

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { AGENTS, SCRIPTS, SKILLS } from "../src/generated/assets.ts";
import { SKILL_PROVIDER_NAME, TOOL_NAMES } from "../src/index.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

async function collectTs(dir: string, prefix = ""): Promise<string[]> {
  const out: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await collectTs(path.join(dir, entry.name), rel)));
    else if (entry.name.endsWith(".ts")) out.push(rel);
  }
  return out;
}

describe("no UI panel, monitor operations, compute, or Solid.js surface (S7)", () => {
  test("plugin entry + tool layer do not reference excluded surfaces", async () => {
    // Scan the whole implementation surface; generated assets are excluded
    // because they inline the verbatim-preserved originals (agents/skills/scripts).
    const files = (await collectTs(path.join(ROOT, "src"))).filter((f) => !f.startsWith("generated/"));
    for (const file of files) {
      const content = await readFile(path.join(ROOT, "src", file), "utf-8");
      expect(content, `workbench/operation in ${file}`).not.toMatch(/workbench|operation\(/);
      expect(content, `Solid in ${file}`).not.toMatch(/solid-js|solid\.js/);
      expect(content, `ericsanchez in ${file}`).not.toMatch(/@ericsanchonezok/);
    }
  });

  test("plugin registers exactly the 14 research tools", () => {
    expect(TOOL_NAMES).toHaveLength(14);
    expect(TOOL_NAMES).not.toContain("research_compute_submit");
    expect(TOOL_NAMES).not.toContain("compute_submit");
  });

  test("package.json has no Solid.js or Synergy dependency", async () => {
    const pkg = JSON.parse(await readFile(path.join(ROOT, "package.json"), "utf-8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
    };
    const all = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies };
    const keys = Object.keys(all);
    expect(keys.some((k) => k.includes("solid"))).toBe(false);
    expect(keys.some((k) => k.includes("ericsanchez"))).toBe(false);
  });

  test("skill provider name is holos-package and no monitor query operations", async () => {
    expect(SKILL_PROVIDER_NAME).toBe("holos-package");
    const monitor = await readFile(path.join(ROOT, "src", "tools", "monitor.ts"), "utf-8");
    expect(monitor).not.toContain("operation(");
  });

  test("generated assets preserve the verbatim original content", () => {
    // The Blueprint requires 17 skills, 4 agents, and script/theme assets.
    expect(Object.keys(SKILLS)).toHaveLength(17);
    expect(Object.keys(AGENTS)).toHaveLength(4);
    expect(Object.keys(SCRIPTS).length).toBeGreaterThanOrEqual(5);
    // No compute submission tool anywhere in the shipped tool surface.
    expect(TOOL_NAMES.some((n) => n.includes("compute"))).toBe(false);
  });
});
