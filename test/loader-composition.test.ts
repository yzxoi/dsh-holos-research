// Proves the plugin boots through the real Cordis Loader from a cordis.yml,
// registers all 14 research tools into ctx.tools, and research_init materializes
// the .research/ tree (state.yaml + scripts) under a configured root.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Context } from "@deepseek-ai/cordis";
import Include from "@deepseek-ai/cordis-plugin-include";
import Loader from "@deepseek-ai/cordis-plugin-loader";
import { CallId } from "@deepseek-ai/dsh-llm";
import SystemPrompt from "@deepseek-ai/dsh-system-prompt";
import ToolRuntime from "@deepseek-ai/dsh-tools";
import { afterEach, describe, expect, test } from "vitest";
import * as HolosResearch from "../src/index.ts";
import { TOOL_NAMES } from "../src/index.ts";

let root: string | undefined;
let projectRoot: string | undefined;
let context: Context | undefined;

afterEach(async () => {
  await context?.fiber.dispose();
  context = undefined;
  if (root !== undefined) await rm(root, { recursive: true, force: true });
  root = undefined;
  projectRoot = undefined;
});

async function boot(): Promise<Context> {
  root = await mkdtemp(join(tmpdir(), "dsh-holos-loader-"));
  projectRoot = join(root, "project");
  await writeFile(
    join(root, "cordis.yml"),
    [
      "- name: '@deepseek-ai/dsh-system-prompt'",
      "- name: '@deepseek-ai/dsh-tools'",
      "- name: '@yzxoi/dsh-holos-research'",
      "  config:",
      `    root: ${projectRoot}`,
      "",
    ].join("\n"),
  );

  const ctx = new Context();
  context = ctx;
  ctx.baseUrl = pathToFileURL(root).href + "/";
  await ctx.plugin(Loader);
  ctx.loader.builtins.include = Include;
  const modules = new Map<string, unknown>([
    ["@deepseek-ai/dsh-system-prompt", SystemPrompt],
    ["@deepseek-ai/dsh-tools", ToolRuntime],
    ["@yzxoi/dsh-holos-research", HolosResearch],
  ]);
  ctx.loader.internal = {
    version: "v2",
    async import(specifier: string) {
      if (!modules.has(specifier)) throw new Error(`unexpected Loader import: ${specifier}`);
      return modules.get(specifier);
    },
  } as unknown as NonNullable<typeof ctx.loader.internal>;
  await ctx.loader.create({ name: "cordis:include", config: { path: pathToFileURL(join(root, "cordis.yml")).href } });
  await ctx.loader.await();
  return ctx;
}

describe("holos-research real Loader composition", () => {
  test("registers exactly the 14 research tools with schemas", async () => {
    const ctx = await boot();
    const names = ctx.tools
      .schemas()
      .map((s) => s.name)
      .sort();
    expect(names).toEqual([...TOOL_NAMES].sort());
    // Schemas must not leak execute callbacks.
    for (const schema of ctx.tools.schemas()) {
      expect((schema as unknown as Record<string, unknown>).execute).toBeUndefined();
    }
  });

  test("research_init materializes .research/state.yaml and scripts/", async () => {
    const ctx = await boot();
    const result = await ctx.tools.execute({
      signal: new AbortController().signal,
      callId: CallId("init"),
      name: "research_init",
      arguments: { project: "Loader Smoke", anchor: "Test the loader path" },
    });
    expect(result.isError).toBe(false);

    const { access, readFile } = await import("node:fs/promises");
    await expect(access(join(projectRoot!, ".research", "state.yaml"))).resolves.toBeUndefined();
    await expect(access(join(projectRoot!, ".research", "timeline.jsonl"))).resolves.toBeUndefined();
    await expect(access(join(projectRoot!, ".research", "scripts", "stats.py"))).resolves.toBeUndefined();
    await expect(
      access(join(projectRoot!, ".research", "scripts", "themes", "neurips-vivid.mplstyle")),
    ).resolves.toBeUndefined();
    const state = await readFile(join(projectRoot!, ".research", "state.yaml"), "utf-8");
    expect(state).toContain("Loader Smoke");
    expect(state).toContain("schema_version: 2");
  }, 30_000);

  test("second init on the same project reloads without overwriting", async () => {
    const ctx = await boot();
    const first = await ctx.tools.execute({
      signal: new AbortController().signal,
      callId: CallId("init-1"),
      name: "research_init",
      arguments: { project: "Reload", anchor: "first" },
    });
    expect(first.isError).toBe(false);

    const second = await ctx.tools.execute({
      signal: new AbortController().signal,
      callId: CallId("init-2"),
      name: "research_init",
      arguments: { project: "Reload", anchor: "second" },
    });
    expect(second.isError).toBe(false);
    const text = (second.content ?? [])
      .filter((b) => b.type === "text")
      .map((b) => (b as { text?: string }).text ?? "")
      .join("");
    expect(text).toContain("already initialized");
  }, 30_000);
});
