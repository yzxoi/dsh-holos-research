// Data-compatibility fixtures (S3): a `.research/` tree written by the
// Synergy version of holos-research must be readable as-is, and a legacy
// project without index.yaml must auto-bootstrap (one-time scan) on first
// read. The disk format is shared — nothing is migrated or rewritten.

import fs from "fs/promises";
import path from "path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import YAML from "yaml";
import { initContext, runWithDirectory } from "../src/ctx";
import { ResearchFS } from "../src/fs";
import type { StateYaml } from "../src/schema";
import type { ResearchToolResult as ToolResult } from "../src/tools/adapter";
import { researchIdea } from "../src/tools/idea";
import { researchState } from "../src/tools/state";
import { readTextMaybe } from "./helpers";

const TMP = path.join(process.env.TMPDIR || "/tmp", `holos-data-compat-${Date.now()}`);

const stubCtx = {
  sessionID: "test-session",
  messageID: "test-message",
  agent: "test",
  abort: new AbortController().signal,
};

beforeAll(() => {
  initContext({ directory: TMP });
});

afterAll(async () => {
  await fs.rm(TMP, { recursive: true, force: true });
});

// ── Fixture builders ─────────────────────────────────────────────────────────

/** The minimal directories every Synergy-era project has. */
const STANDARD_DIRS = [
  "ideas",
  "plans",
  "experiments",
  "claims",
  "exhibits",
  "manuscripts",
  "submissions",
  "literature",
  "literature/by-topic",
  "literature/papers",
  "phase_runs",
  "journal",
  "snapshots",
  "positioning",
  "code_artifacts",
  "rqg",
  "compose",
  "diagnoses",
  "checkpoint_briefs",
];

/** A minimal Synergy-shaped state.yaml (config sections may be absent). */
const STATE = {
  project: "legacy-project",
  anchor: "Read an existing Synergy project without any migration",
  schema_version: 2,
  created: "2026-05-01T00:00:00Z",
  updated: "2026-05-01T00:00:00Z",
  config: {
    participation_mode: "collaborative",
    stalled_days: 7,
  },
  counters: { idea: 1, plan: 0, exp: 0, claim: 0, exh: 0, paper: 0, sub: 0 },
  focus: { since: "2026-05-01T00:00:00Z", phase: "explore", blocked_on: null },
};

const IDEA = {
  id: "idea_001",
  title: "Legacy fixture idea",
  status: "selected",
  round: 1,
  created: "2026-05-01T00:00:00Z",
};

/** Build a full Synergy-era .research/ tree (entity files only, no index). */
async function seedLegacyTree(projectDir: string): Promise<void> {
  const rd = path.join(projectDir, ".research");
  for (const dir of STANDARD_DIRS) {
    await fs.mkdir(path.join(rd, dir), { recursive: true });
  }
  await fs.writeFile(path.join(rd, "state.yaml"), YAML.stringify(STATE));
  await fs.writeFile(path.join(rd, "timeline.jsonl"), "");
  await fs.writeFile(path.join(rd, "ideas", "idea_001.yaml"), YAML.stringify(IDEA));
}

/** Write the exact index.yaml shape the Synergy version maintains. */
async function writeSynergyIndex(projectDir: string): Promise<void> {
  const rd = path.join(projectDir, ".research");
  const index = {
    version: 1,
    entities: {
      idea: [{ id: "idea_001", file: "ideas/idea_001.yaml", status: "selected" }],
      plan: [],
      experiment: [],
      claim: [],
      exhibit: [],
      paper: [],
      submission: [],
    },
    phaseRuns: [],
    diagnoses: [],
    journalNotes: [],
    files: {},
    updatedAt: "2026-05-01T00:00:00Z",
  };
  await fs.writeFile(path.join(rd, "index.yaml"), YAML.stringify(index));
}

// ── Indexed project: direct read without bootstrap ───────────────────────────

describe("indexed Synergy project reads directly", () => {
  test("research_state read + idea list work and index.yaml is untouched", async () => {
    const projectDir = path.join(TMP, "indexed");
    await seedLegacyTree(projectDir);
    await writeSynergyIndex(projectDir);
    const indexPath = path.join(projectDir, ".research", "index.yaml");
    const before = await fs.readFile(indexPath, "utf-8");

    await runWithDirectory(projectDir, async () => {
      const state = (await researchState.execute({ action: "read" }, stubCtx as never)) as ToolResult;
      expect(state.metadata?.error).toBeUndefined();
      expect((state.metadata!.state as StateYaml).project).toBe("legacy-project");
      expect((state.metadata!.state as StateYaml).focus?.phase).toBe("explore");

      const listed = await ResearchFS.listYaml(path.join(projectDir, ".research", "ideas"));
      expect(listed).toEqual(["idea_001.yaml"]);

      const ideas = (await researchIdea.execute({ action: "list" }, stubCtx as never)) as ToolResult;
      expect(ideas.metadata?.error).toBeUndefined();
      expect(ideas.metadata!.count).toBe(1);
      expect(ideas.output).toContain("idea_001");
      expect(ideas.output).toContain("Legacy fixture idea");
      expect(ideas.output).toContain("[selected]");
    });

    // Indexed project must not be re-bootstrapped: file byte-identical.
    const after = await fs.readFile(indexPath, "utf-8");
    expect(after).toBe(before);
  });
});

// ── Legacy project: one-time bootstrap scan on first read ────────────────────

describe("legacy project auto-bootstraps on first read", () => {
  test("missing index.yaml is discovered and written from the file scan", async () => {
    const projectDir = path.join(TMP, "legacy");
    await seedLegacyTree(projectDir);
    const indexPath = path.join(projectDir, ".research", "index.yaml");
    expect(await readTextMaybe(indexPath)).toBeUndefined();

    await runWithDirectory(projectDir, async () => {
      const listed = await ResearchFS.listYaml(path.join(projectDir, ".research", "ideas"));
      expect(listed).toEqual(["idea_001.yaml"]);
    });

    // Bootstrap must have materialized index.yaml.
    const raw = await readTextMaybe(indexPath);
    expect(raw).toBeDefined();
    const index = YAML.parse(raw!) as { entities: Record<string, unknown[]> };
    expect(index.version).toBe(1);
    expect(index.entities.idea).toEqual([{ id: "idea_001", file: "ideas/idea_001.yaml" }]);

    // And the tool layer works through the bootstrapped index.
    await runWithDirectory(projectDir, async () => {
      const ideas = (await researchIdea.execute({ action: "list" }, stubCtx as never)) as ToolResult;
      expect(ideas.metadata?.error).toBeUndefined();
      expect(ideas.metadata!.count).toBe(1);
    });
  });

  test("bootstrap is one-time: a second list does not rewrite the index", async () => {
    const projectDir = path.join(TMP, "legacy-once");
    await seedLegacyTree(projectDir);
    const indexPath = path.join(projectDir, ".research", "index.yaml");

    await runWithDirectory(projectDir, async () => {
      await ResearchFS.listYaml(path.join(projectDir, ".research", "ideas"));
      const first = await fs.readFile(indexPath, "utf-8");
      await ResearchFS.listYaml(path.join(projectDir, ".research", "ideas"));
      const second = await fs.readFile(indexPath, "utf-8");
      expect(second).toBe(first);
    });
  });
});
