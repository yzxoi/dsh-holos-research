import type { Context } from "@deepseek-ai/cordis";
import type {
  SkillCandidate,
  SkillDefinition,
  SkillLookupOptions,
  SkillProvider,
  SkillProviderControl,
} from "@deepseek-ai/dsh-skill";
import type z from "zod";
import { Config } from "./config.ts";
import { AGENTS, SCRIPTS, SKILLS } from "./generated/assets.ts";
import type { ResearchToolSpec } from "./tools/adapter.ts";
import { defineResearchTool } from "./tools/adapter.ts";
import { checkpointBrief } from "./tools/checkpoint-brief.ts";
import { researchClaim } from "./tools/claim.ts";
import { researchExhibit } from "./tools/exhibit.ts";
import { researchExperiment } from "./tools/experiment.ts";
import { researchIdea } from "./tools/idea.ts";
import { researchInit } from "./tools/init.ts";
import { researchJournal } from "./tools/journal.ts";
import { researchMonitor } from "./tools/monitor.ts";
import { researchPaper } from "./tools/paper.ts";
import { researchPlan } from "./tools/plan.ts";
import { researchState } from "./tools/state.ts";
import { researchSubmission } from "./tools/submission.ts";
import { researchTimeline } from "./tools/timeline.ts";
import { researchWiki } from "./tools/wiki.ts";

/**
 * dsh (Cordis) plugin port of the holos-research Synergy plugin.
 *
 * Registers 14 model-facing research tools, a package-backed skill provider
 * (17 skills with reference assets), and exports the agent prompt assets.
 * The `.research/` directory remains the single source of truth; the plugin
 * does not migrate, rewrite, or move existing project data.
 *
 * The plugin depends only on `ctx.tools`; the skill provider is registered
 * opportunistically when `ctx.skills` exists (deployments without the skill
 * seam keep every tool working).
 *
 * @module @yzxoi/dsh-holos-research
 */

export const name = "holos-research";
export const inject = ["tools"];

export { AGENTS, SCRIPTS, SKILLS } from "./generated/assets.ts";
export { Config };

/** Model-facing tool names registered by this plugin. */
export const TOOL_NAMES = [
  "research_init",
  "research_state",
  "research_idea",
  "research_plan",
  "research_experiment",
  "research_claim",
  "research_exhibit",
  "research_paper",
  "research_submission",
  "research_wiki",
  "research_timeline",
  "research_monitor",
  "research_journal",
  "research_checkpoint_brief",
] as const;

/** Provider name under which the package's 17 skills are served. */
export const SKILL_PROVIDER_NAME = "holos-package";

/**
 * Package-backed skill provider: serves the 17 skills inlined from the
 * skills/ directory. `list()` returns every candidate with model and user
 * invocation enabled; `get()` returns the body plus reference assets.
 */
class HolosSkillProvider implements SkillProvider {
  readonly name = SKILL_PROVIDER_NAME;

  async list(_options: SkillLookupOptions): Promise<readonly SkillCandidate[]> {
    return Object.entries(SKILLS).map(([skillName, asset]) => ({
      name: skillName,
      description: asset.description,
      invocation: { modelInvocable: true, userInvocable: true },
      source: "bundled",
      provider: this.name,
      rank: 600,
      locator: skillName,
      metadata: Object.keys(asset.references).length > 0 ? { references: Object.keys(asset.references) } : undefined,
    }));
  }

  async get(candidate: SkillCandidate, _options: SkillLookupOptions): Promise<SkillDefinition | undefined> {
    const asset = SKILLS[candidate.name];
    if (!asset) return undefined;
    const references = Object.keys(asset.references);
    return {
      name: candidate.name,
      description: asset.description,
      invocation: { modelInvocable: true, userInvocable: true },
      source: "bundled",
      provider: this.name,
      content: asset.content,
      metadata: references.length > 0 ? { references } : undefined,
      resourceBase:
        references.length > 0 ? { kind: "opaque", description: `references of skill ${candidate.name}` } : undefined,
    };
  }
}

export function apply(ctx: Context, config: Config): void {
  const configRoot = config.root;

  // ── Register the 14 research tools ──────────────────────────────────────────
  const tools: [string, ResearchToolSpec<z.ZodRawShape>][] = [
    ["research_init", researchInit],
    ["research_state", researchState],
    ["research_idea", researchIdea],
    ["research_plan", researchPlan],
    ["research_experiment", researchExperiment],
    ["research_claim", researchClaim],
    ["research_exhibit", researchExhibit],
    ["research_paper", researchPaper],
    ["research_submission", researchSubmission],
    ["research_wiki", researchWiki],
    ["research_timeline", researchTimeline],
    ["research_monitor", researchMonitor],
    ["research_journal", researchJournal],
    ["research_checkpoint_brief", checkpointBrief],
  ];

  // Registration is effect-scoped: Cordis unwinds every `ctx.tools.register`
  // and `ctx.skills.registerProvider` call when the plugin fiber disposes, so
  // no explicit disposer list is kept here.
  for (const [toolName, spec] of tools) {
    ctx.tools.register(defineResearchTool(toolName, spec, configRoot));
  }

  // ── Register the skill provider when the skill seam exists ─────────────────
  // Optional dependency: `ctx.inject` defers the callback until the skill
  // registry is available; deployments without the seam never run it, and the
  // research tools keep working either way.
  ctx.inject(["skills"], (skillsCtx) => {
    skillsCtx.skills.registerProvider((_control: SkillProviderControl) => new HolosSkillProvider());
  });
}

/** Re-export agent prompts for consumers that mount persona-ized subagents. */
export const AGENT_PROMPTS = AGENTS;
