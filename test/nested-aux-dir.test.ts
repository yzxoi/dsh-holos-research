import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { initContext, runWithDirectory } from "../src/ctx";
import { ResearchFS } from "../src/fs";
import { installIndexHooks } from "../src/index-registry";
import type { ResearchToolContext } from "../src/tools/adapter";
import { researchIdea } from "../src/tools/idea";
import { researchWiki } from "../src/tools/wiki";
import { seedProject } from "./helpers";

/**
 * Regression test for the nested AUX_DIRS bucket mismatch:
 * after index.yaml exists (created by any entity write), a paper ingested
 * under literature/papers/<slug>.yaml must be registered in
 * files["literature/papers"] (not files["literature"]) so that
 * research_wiki stats/lint/query still see it.
 */

const TMP = path.join(process.env.TMPDIR || "/tmp", `holos-nested-aux-test-${Date.now()}`);

const toolCtx: ResearchToolContext = { abort: new AbortController().signal };

async function callIdea(action: string, params: Record<string, unknown> = {}) {
  return researchIdea.execute({ action, ...params } as never, toolCtx as never);
}

async function callWiki(action: string, params: Record<string, unknown> = {}) {
  return researchWiki.execute({ action, ...params } as never, toolCtx as never);
}

beforeEach(async () => {
  initContext({ directory: TMP });
  installIndexHooks();
  await fs.mkdir(path.join(TMP, ".research"), { recursive: true });
});

afterEach(async () => {
  await fs.rm(TMP, { recursive: true, force: true }).catch(() => {});
});

describe("nested aux dirs (literature/papers) with existing index.yaml", () => {
  test("wiki stats and lint see papers after an entity write creates index.yaml", async () => {
    await runWithDirectory(TMP, async () => {
      await seedProject(TMP);

      // 1. Entity write → creates .research/index.yaml (production order:
      //    research_init → research_idea → wiki ingest).
      const idea = (await callIdea("create", { title: "Nested Aux Idea" })) as { metadata?: Record<string, unknown> };
      expect(idea.metadata?.id).toBeTruthy();
      const indexExists = await ResearchFS.exists(ResearchFS.resolve("index.yaml"));
      expect(indexExists).toBe(true);

      // 2. Ingest a paper → writes literature/papers/<slug>.yaml.
      const ingest = (await callWiki("ingest_paper", {
        title: "Nested Aux Paper",
        authors: ["Nested"],
        year: 2026,
      })) as {
        output: string;
        metadata?: Record<string, unknown>;
      };
      expect(ingest.output).toContain("✅");
      const slug = ingest.metadata?.slug as string;
      expect(slug).toBeTruthy();

      // 3. listYaml("literature/papers") must list the paper via the index.
      const files = await ResearchFS.listYaml(ResearchFS.resolve("literature/papers"));
      expect(files).toContain(`${slug}.yaml`);

      // 4. research_wiki stats counts the paper.
      const stats = (await callWiki("stats", {})) as { output: string; metadata?: Record<string, unknown> };
      expect(stats.output).toContain("Papers:");
      expect((stats.metadata as Record<string, unknown>)?.papers ?? 0).toBeGreaterThanOrEqual(1);

      // 5. research_wiki lint flags the paper as orphan (no edges).
      const lint = (await callWiki("lint", {})) as { output: string };
      expect(lint.output).toContain("ORPHAN");
    });
  });

  test("top-level literature files still register under files[literature]", async () => {
    await runWithDirectory(TMP, async () => {
      await seedProject(TMP);
      await callIdea("create", { title: "Top-Level Literature Idea" });

      // gap_map.yaml lives at literature/gap_map.yaml (top-level aux dir).
      await ResearchFS.writeYaml(ResearchFS.resolve("literature/gap_map.yaml"), { gaps: [] });
      const files = await ResearchFS.listYaml(ResearchFS.resolve("literature"));
      expect(files).toContain("gap_map.yaml");
    });
  });
});
