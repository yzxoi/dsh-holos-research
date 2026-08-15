// S6 preset-mount smoke: mount the four `dsh-tool-subagent` rows from the
// generated example preset on a real subagent seam with a scripted provider,
// and prove the inlined persona actually reaches the provider request.

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Context } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
import { CallId } from "@deepseek-ai/dsh-llm";
import { SessionId } from "@deepseek-ai/dsh-session";
import type {
  ResolvedSubagentStartRequest,
  SubagentCapabilities,
  SubagentProvider,
  SubagentResult,
  SubagentRun,
} from "@deepseek-ai/dsh-subagent";
import SubagentRuntime from "@deepseek-ai/dsh-subagent";
import SystemPrompt from "@deepseek-ai/dsh-system-prompt";
import * as toolSubagent from "@deepseek-ai/dsh-tool-subagent";
import ToolRuntime from "@deepseek-ai/dsh-tools";
import { describe, expect, test } from "vitest";
import YAML from "yaml";
import { AGENTS, TOOL_NAMES } from "../src/index.ts";

const PRESET_PATH = fileURLToPath(new URL("../examples/presets/holos/agent.cordis.yml", import.meta.url));

/** A scripted provider that records the persona each start receives. */
class CapturingProvider implements SubagentProvider {
  readonly name: string;
  readonly capabilities: SubagentCapabilities = {
    outputSchema: true,
    depthLimit: true,
    toolFilter: true,
    persona: true,
  };
  readonly inheritsParentContext = false;
  readonly received: ResolvedSubagentStartRequest[] = [];

  constructor(name: string) {
    this.name = name;
  }

  async start(request: ResolvedSubagentStartRequest): Promise<SubagentRun> {
    this.received.push(request);
    const result: Promise<SubagentResult> = Promise.resolve({
      output: [{ type: "text", text: "captured" }],
      stopReason: "completed",
    });
    return {
      id: SessionId(`captured:${this.received.length}`),
      localAgent: undefined,
      result,
      dispose: async () => {},
    };
  }
}

/** Minimal parent agent passed to the tool execution (per harness pattern). */
function fakeAgent(): Agent {
  return { id: SessionId("parent-1") } as unknown as Agent;
}

interface PresetRow {
  id?: string;
  name?: string;
  config?: { provider?: string; toolName?: string; persona?: string };
}

async function readPresetRows(): Promise<PresetRow[]> {
  const raw = await readFile(PRESET_PATH, "utf-8");
  return YAML.parse(raw) as PresetRow[];
}

describe("example preset mounts persona-ized subagent tools (S6)", () => {
  test("preset declares 4 dsh-tool-subagent rows inlining the agent prompts", async () => {
    const rows = await readPresetRows();
    const subagentRows = rows.filter((r) => r.name === "@deepseek-ai/dsh-tool-subagent");
    expect(subagentRows).toHaveLength(4);
    const expected = [
      { id: "subagent-critic", toolName: "subagent_critic", agent: "critic" },
      { id: "subagent-methodologist", toolName: "subagent_methodologist", agent: "methodologist" },
      { id: "subagent-auditor", toolName: "subagent_auditor", agent: "auditor" },
      { id: "subagent-editor", toolName: "subagent_editor", agent: "editor" },
    ];
    for (const [i, exp] of expected.entries()) {
      const row = subagentRows[i]!;
      expect(row.id).toBe(exp.id);
      expect(row.config?.provider).toBe("spawn");
      expect(row.config?.toolName).toBe(exp.toolName);
      // The persona must be the verbatim agent prompt asset.
      expect(row.config?.persona).toBe(AGENTS[exp.agent]!.prompt);
    }
    // The plugin row is also mounted.
    expect(rows.some((r) => r.name === "@yzxoi/dsh-holos-research")).toBe(true);
  });

  test("mounting the 4 rows registers 4 tools and the persona reaches the provider", async () => {
    const ctx = new Context();
    await ctx.plugin(SystemPrompt);
    await ctx.plugin(ToolRuntime);
    await ctx.plugin(SubagentRuntime);
    const provider = new CapturingProvider("spawn");
    ctx.subagents.registerProvider(provider);

    const rows = (await readPresetRows()).filter((r) => r.name === "@deepseek-ai/dsh-tool-subagent");
    for (const row of rows) {
      await ctx.plugin(toolSubagent, {
        provider: row.config!.provider!,
        toolName: row.config!.toolName!,
        persona: row.config!.persona!,
      });
    }

    // All four tools are registered and visible to the model.
    const names = ctx.tools
      .schemas()
      .map((s) => s.name)
      .sort();
    expect(names).toContain("subagent_critic");
    expect(names).toContain("subagent_methodologist");
    expect(names).toContain("subagent_auditor");
    expect(names).toContain("subagent_editor");

    // Execute one delegation; the persona captured by the provider must be the
    // exact prompt asset from the plugin's generated assets.
    const result = await ctx.tools.execute({
      signal: new AbortController().signal,
      callId: CallId("preset-critic"),
      name: "subagent_critic",
      arguments: { description: "review the idea", prompt: "Review idea_001" },
      agent: fakeAgent(),
    });
    expect(result.isError).toBe(false);
    expect(provider.received).toHaveLength(1);
    expect(provider.received[0]!.persona).toBe(AGENTS.critic!.prompt);
    const text = (result.content ?? [])
      .filter((b) => b.type === "text")
      .map((b) => (b as { text?: string }).text ?? "")
      .join("");
    expect(text).toContain("captured");

    await ctx.fiber.dispose();
  });

  test("tool names from the preset are distinct and not research tools", async () => {
    const rows = await readPresetRows();
    const toolNames = rows.filter((r) => r.name === "@deepseek-ai/dsh-tool-subagent").map((r) => r.config?.toolName);
    expect(new Set(toolNames).size).toBe(4);
    for (const name of toolNames) {
      expect(TOOL_NAMES).not.toContain(name);
    }
  });
});
