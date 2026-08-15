import { Context } from "@deepseek-ai/cordis";
import SkillRegistry from "@deepseek-ai/dsh-skill";
import SystemPrompt from "@deepseek-ai/dsh-system-prompt";
import ToolRuntime from "@deepseek-ai/dsh-tools";
import { describe, expect, test } from "vitest";
import * as HolosResearch from "../src/index.ts";

/** Mount the skill seam plus the research plugin. */
async function setup(): Promise<Context> {
  const ctx = new Context();
  await ctx.plugin(SystemPrompt);
  await ctx.plugin(ToolRuntime);
  await ctx.plugin(SkillRegistry);
  await ctx.plugin(HolosResearch);
  return ctx;
}

describe("holos skill provider", () => {
  test("lists all 17 skills with model and user invocation enabled", async () => {
    const ctx = await setup();
    const skills = await ctx.skills.list();
    const names = skills.map((s) => s.name).sort();
    expect(names).toEqual([
      "claim-build",
      "experiment-cycle",
      "experiment-iterate",
      "idea-explore",
      "idea-refine",
      "lit-knowledge",
      "method-design",
      "method-iterate",
      "method-realize",
      "novelty-ground",
      "paper-audit",
      "paper-compose",
      "paper-revise",
      "peer-review",
      "project-archive",
      "research",
      "venue-cycle",
    ]);
    for (const skill of skills) {
      expect(skill.invocation.modelInvocable).toBe(true);
      expect(skill.invocation.userInvocable).toBe(true);
      expect(skill.provider).toBe("holos-package");
      expect(skill.source).toBe("bundled");
      expect(skill.description.length).toBeGreaterThan(0);
    }
  });

  test("loads a skill body verbatim from the bundled asset", async () => {
    const ctx = await setup();
    const skill = await ctx.skills.get("research");
    expect(skill).toBeDefined();
    expect(skill!.name).toBe("research");
    expect(skill!.content).toContain("# Research — Global Research Routing and Phase Management");
    expect(skill!.content.length).toBeGreaterThan(1000);
  });

  test("reference assets are exposed as skill metadata", async () => {
    const ctx = await setup();
    const skill = await ctx.skills.get("method-design");
    expect(skill).toBeDefined();
    const references = (skill!.metadata as { references?: string[] } | undefined)?.references ?? [];
    expect(references).toContain("references/benchmark-design.md");
    expect(references).toContain("references/evaluation-design.md");
    expect(skill!.content).toContain("# Method Spec");
  });

  test("agent prompts are exported for persona-ized subagent mounts", () => {
    expect(Object.keys(HolosResearch.AGENTS).sort()).toEqual(["auditor", "critic", "editor", "methodologist"]);
    expect(HolosResearch.AGENTS.critic.description).toContain("Adversarial academic evaluator");
    expect(HolosResearch.AGENTS.critic.prompt).toContain("You are a research critic");
    expect(HolosResearch.AGENT_PROMPTS).toBe(HolosResearch.AGENTS);
  });
});
