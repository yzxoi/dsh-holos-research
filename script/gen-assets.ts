/**
 * Generate src/generated/assets.ts from agents/, skills/, scripts/ and emit
 * examples/presets/holos/agent.cordis.yml + preset.yml.
 *
 * The runtime cannot depend on `?raw` imports, so agent prompts, skill bodies,
 * reference files, and utility scripts are inlined as TS string constants at
 * generation time. The example preset inlines the four agent prompts as
 * `dsh-tool-subagent` persona rows.
 */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "src", "generated");
const outFile = path.join(outDir, "assets.ts");

function collect(dir: string, prefix = ""): Record<string, string> {
  const result: Record<string, string> = {};
  if (!statSync(dir, { throwIfNoEntry: false })) return result;
  for (const entry of readdirSync(dir).sort()) {
    // Skip Python bytecode caches and other non-source artifacts.
    if (entry === "__pycache__" || entry.endsWith(".pyc")) continue;
    const full = path.join(dir, entry);
    const rel = prefix ? `${prefix}/${entry}` : entry;
    if (statSync(full).isDirectory()) {
      Object.assign(result, collect(full, rel));
    } else {
      result[rel] = readFileSync(full, "utf-8");
    }
  }
  return result;
}

function main(): void {
  const agents = collect(path.join(root, "agents"));
  const skillsRoot = path.join(root, "skills");
  const scripts = collect(path.join(root, "scripts"));

  /** skill name → { description, content, references } */
  const SKILLS: Record<string, { description: string; content: string; references: Record<string, string> }> = {};
  for (const entry of readdirSync(skillsRoot).sort()) {
    const full = path.join(skillsRoot, entry);
    if (!statSync(full).isDirectory()) continue;
    const content = readFileSync(path.join(full, "content.txt"), "utf-8");
    const references = collect(path.join(full, "references"), "references");
    SKILLS[entry] = { description: SKILL_DESCRIPTIONS[entry] ?? "", content, references };
  }

  const AGENTS: Record<string, { description: string; prompt: string }> = {};
  for (const [name, content] of Object.entries(agents)) {
    const key = name.replace(/\.md$/, "");
    AGENTS[key] = { description: AGENT_DESCRIPTIONS[key] ?? "", prompt: content };
  }

  function literal(value: string): string {
    return JSON.stringify(value);
  }

  const lines = [
    "// GENERATED FILE — do not edit by hand. Run `pnpm run gen` to regenerate.",
    "// Inlines agents/*.md, skills/** and scripts/** into the runtime bundle.",
    "",
    "export interface AgentAsset {",
    "  readonly description: string;",
    "  readonly prompt: string;",
    "}",
    "",
    "export interface SkillAsset {",
    "  readonly description: string;",
    "  readonly content: string;",
    "  readonly references: Record<string, string>;",
    "}",
    "",
    "export const AGENTS: Record<string, AgentAsset> = {",
    ...Object.entries(AGENTS).map(
      ([name, asset]) =>
        `  ${literal(name)}: { description: ${literal(asset.description)}, prompt: ${literal(asset.prompt)} },`,
    ),
    "}",
    "",
    "export const SKILLS: Record<string, SkillAsset> = {",
    ...Object.entries(SKILLS).map(([name, asset]) => {
      const refs = Object.entries(asset.references)
        .map(([rel, content]) => `      ${literal(rel)}: ${literal(content)},`)
        .join("\n");
      return [
        `  ${literal(name)}: {`,
        `    description: ${literal(asset.description)},`,
        `    content: ${literal(asset.content)},`,
        "    references: {",
        refs,
        "    },",
        "  },",
      ].join("\n");
    }),
    "}",
    "",
    "export const SCRIPTS: Record<string, string> = {",
    ...Object.entries(scripts).map(([name, content]) => `  ${literal(name)}: ${literal(content)},`),
    "}",
    "",
    "export const SKILL_NAMES = Object.keys(SKILLS)",
    "export const AGENT_NAMES = Object.keys(AGENTS)",
    "",
  ];

  mkdirSync(outDir, { recursive: true });
  writeFileSync(outFile, lines.join("\n"));

  // ── Example agent preset ─────────────────────────────────────────────────────

  const presetDir = path.join(root, "examples", "presets", "holos");
  mkdirSync(presetDir, { recursive: true });

  const presetRows: string[] = [
    "# Example dsh agent preset mounting @yzxoi/dsh-holos-research plus four",
    "# persona-ized subagent tools (critic / methodologist / auditor / editor).",
    "#",
    "# Requires the host composition to provide the subagent seam:",
    "#   - @deepseek-ai/dsh-subagent-spawn-in-process (provider `spawn`)",
    "#   - @deepseek-ai/dsh-tool-subagent",
    "# Each row's persona inlines the matching agents/<name>.md prompt.",
    "# The research plugin resolves .research/ under the agent session cwd;",
    "# configure `cwd` on the agent row (or the plugin `root`) before use.",
    "- id: holos-research",
    "  name: '@yzxoi/dsh-holos-research'",
  ];

  const AGENT_ROWS: { id: string; toolName: string; prompt: string }[] = [
    { id: "subagent-critic", toolName: "subagent_critic", prompt: AGENTS["critic"]?.prompt ?? "" },
    { id: "subagent-methodologist", toolName: "subagent_methodologist", prompt: AGENTS["methodologist"]?.prompt ?? "" },
    { id: "subagent-auditor", toolName: "subagent_auditor", prompt: AGENTS["auditor"]?.prompt ?? "" },
    { id: "subagent-editor", toolName: "subagent_editor", prompt: AGENTS["editor"]?.prompt ?? "" },
  ];

  for (const row of AGENT_ROWS) {
    presetRows.push(
      "",
      `- id: ${row.id}`,
      "  name: '@deepseek-ai/dsh-tool-subagent'",
      "  config:",
      "    provider: spawn",
      `    toolName: ${row.toolName}`,
      `    persona: ${JSON.stringify(row.prompt)}`,
    );
  }

  writeFileSync(path.join(presetDir, "agent.cordis.yml"), presetRows.join("\n") + "\n");

  writeFileSync(
    path.join(presetDir, "preset.yml"),
    [
      "name: Holos Research",
      "description: Structured research management (14 tools + 4 persona-ized subagent tools).",
      "",
    ].join("\n"),
  );

  console.log(
    `generated ${outFile} (${Object.keys(AGENTS).length} agents, ${Object.keys(SKILLS).length} skills, ${Object.keys(scripts).length} scripts)`,
  );
  console.log(`generated ${path.join(presetDir, "agent.cordis.yml")}`);
}

// ── Skill and agent catalog metadata (mirrors the Synergy plugin's index.ts) ─

const SKILL_DESCRIPTIONS: Record<string, string> = {
  research:
    "Start or continue a research project. Routes to the correct phase skill based on current state. Loads AGENTS.md behavioral rules and research state on every session. Use /research 'topic' to begin a new project, or /research to check status and advance. Triggers: 'start research', 'what next', 'where are we', '开始课题', '接下来做什么', '推进研究', '什么进度'.",
  "idea-explore":
    "Multi-round, multi-agent idea discovery: layered survey (academia + industry + open-source) via parallel scholar/scout dispatches, structured ideation with anchor alignment, per-claim novelty verification, adversarial review via critic, pilot validation, and proactive wiki ingestion. Triggers: 'explore direction', 'find research gaps', 'generate ideas', '调研', '找idea', '发现idea'.",
  "novelty-ground":
    "Ground novelty claims against existing work: closest-work search via parallel scholar dispatches, contribution-type classification, multi-agent adversarial review (devil's advocate + novelty verification + overclaim audit), positioning matrix construction, drift check, revision loop, and wiki writeback. Triggers: 'position our contribution', 'what is our novelty', '定位贡献'.",
  "method-design":
    "Design a complete, implementation-ready research method across five co-dependent dimensions: method (algorithm/mechanism), benchmark selection, dataset design, baseline selection and fairness audit, evaluation protocol (metrics/statistics/presentation), and infrastructure (training recipe/reproducibility/efficiency). Dimensions run in parallel via subagent dispatches, converge at synthesis, then undergo multi-round adversarial review via critic. Loads references/benchmark-design.md, references/dataset-design.md, references/baseline-design.md, references/evaluation-design.md, references/training-design.md, and references/experiment-efficiency.md as needed. Triggers: 'design method', 'plan experiments', 'concretize approach', '细化方案', '设计实验'.",
  "method-realize":
    "Realize the designed method into production-ready code artifacts: implement the algorithm, set up training and evaluation pipelines, enforce sanity and quality contracts, and prepare the experiment matrix. Includes code review gate and reproducibility checklist. Triggers: 'implement method', 'realize design', 'write code', '实现方法', '写代码'.",
  "experiment-cycle":
    "Execute the full experiment lifecycle with dual-gate integrity: Gate 1 (inspector subagent) audits code quality before submission, Gate 2 (auditor subagent + R1-R7 red-lines) verifies experiment design before registration and results before completion. Registers experiments from the active plan with red-line declarations, submits to compute platforms (Inspire/local/API) with parallel-by-default execution, monitors health via agenda_watch, collects results, diagnoses failures, and assesses evidence sufficiency. Triggers: 'run experiment', 'submit job', 'check experiments', '跑实验', '看看进度'.",
  "idea-refine":
    "Incremental idea optimization from feedback, not full re-survey. Refines an existing explored idea using review results, novelty grounding feedback, or user direction. Includes anchor drift check and feasibility gate. Produces updated idea with preserved provenance. Triggers: 'refine idea', 'improve idea', 'iterate on idea', '优化idea', '迭代idea'.",
  "method-iterate":
    "Feedback-driven plan revision across all five experiment design dimensions. Revises an existing plan using review scores, experiment results, or user feedback. Classifies feedback by category (mechanism/simplification/addition/recipe/scope/feasibility/experiment-driven), checks anchor drift, and creates superseded version. Triggers: 'revise plan', 'iterate method', 'update plan', '修改方案', '迭代方案'.",
  "experiment-iterate":
    "Result-driven optimization cycle with config adequacy guard. Diagnoses experiment outcomes after verifying configuration was adequate (token limits, model scale, seeds), identifies improvements via methodologist, runs next iteration with regression guard. Not for initial experiments — use experiment-cycle instead. Triggers: 'iterate experiment', 'optimize results', 'next iteration', '迭代实验', '优化实验'.",
  "claim-build":
    "Transform experiment results into structured claims with evidence chains, strength calibration, and overclaim detection. Includes red-line gate: research_claim(action='support') automatically blocks promotion if any evidence experiment has red-line violations. Uses methodologist for evidence assessment, critic for overclaim detection, and auditor for evidence chain verification. Triggers: 'build claims', 'what can we claim', '提炼结论', '整理claim'.",
  "lit-knowledge":
    "Manage the literature knowledge base: ingest papers, build relationship graphs, register research gaps, and generate compressed context views. Uses research_wiki for all operations. Maintains .research/literature/ with paper metadata, gap maps, edge relationships, and LIT_CONTEXT.md. Triggers: 'ingest paper', 'manage literature', '文献管理', '整理论文'.",
  "paper-audit":
    "Pre-submission integrity and quality assurance across 7 dimensions: data truthfulness, citation accuracy, claim-evidence consistency, format/completeness, visual quality, reproducibility, and simulated venue review. Deploys auditor, critic, and editor subagents. Includes multi-round fix loop with convergence rules and rollback classification. Triggers: 'audit paper', 'pre-submission check', '检查论文', '审阅'.",
  "paper-compose":
    "From claims to complete manuscript: plan exhibits, generate figures/tables, write sections via scribe+editor, run prose quality audits, and compile LaTeX. StorySpine drives intro arc. Includes claim gate for ambition calibration. Produces paper with status ready and all exhibits approved. Triggers: 'write paper', 'compose manuscript', '写论文', '撰写'.",
  "paper-revise":
    "Feedback-driven manuscript revision: triage feedback, revise targeted sections, update exhibits, audit changed sections, and verify full-paper coherence. Supports user feedback, editor/critic reviews, audit findings, and venue reviewer comments. NOT a full rewrite — targeted changes only. Triggers: 'revise paper', 'update manuscript', '修改论文', '修订'.",
  "peer-review":
    "Structured adversarial evaluation at any research stage. Dispatches critic subagent with reviewer independence protocol (fresh task per round, zero-context for audit, no leading language). Supports parallel independent reviews, sequential deepening, and cross-agent synthesis. Records structured reviews with scores and action items. Triggers: 'review', 'evaluate', '评估', '评审'.",
  "project-archive":
    "Freeze, package, and preserve the complete research record. Generates experiment index, claim-evidence map, exhibit provenance table, reproducibility package, and timeline summary. All objects moved to terminal states. Outputs to .research/archive/. Triggers: 'archive project', 'freeze research', '归档', '存档'.",
  "venue-cycle":
    "Submission, review, rebuttal, and revision management. Registers submissions, records external reviews, plans rebuttals, executes phase rollbacks for reviewer demands, and handles resubmission. Supports multiple review rounds and terminal states (accepted/rejected/closed). Triggers: 'submit paper', 'handle reviews', '投稿', '审稿回复'.",
};

const AGENT_DESCRIPTIONS: Record<string, string> = {
  critic:
    "Adversarial academic evaluator. Challenges novelty, contribution claims, method soundness, experiment design quality, and paper quality. Applies structured tests (reduction, engineering-vs-insight, assumption, straw-man, scope, sprawl, simplicity, necessity), scores dimensions 1-10, and demands concrete fixes. Use for idea review, novelty challenge, method review (including benchmark/baseline/evaluation adequacy), claim evaluation, and simulated venue review. Use via task(subagent_type='critic').",
  methodologist:
    "Constructive research design expert. Helps design methods, experiment matrices, baselines, ablations, evaluation protocols, validation strategies, and benchmark selection. Provides concrete, implementation-ready advice. NOT adversarial — works WITH the researcher. Use for method route selection, experiment planning, result interpretation, evidence strategy, and optimization diagnosis. Use via task(subagent_type='methodologist').",
  auditor:
    "Forensic research integrity checker. Verifies data provenance, figure-data consistency, citation accuracy, experiment traceability, reproducibility, and red-line compliance (R1-R7). Does NOT judge novelty or quality — only checks whether facts are true, traceable, and methodologically sound. Use for experiment design audit (pre-registration), experiment integrity checks (post-completion), evidence chain verification, paper audit, and reproducibility assessment. Use via task(subagent_type='auditor').",
  editor:
    "Academic writing specialist. Reviews narrative structure, argument flow, related work fairness, abstract accuracy, figure/table presentation, and technical writing quality. Different from scribe (who writes from scratch) — editor REVIEWS and IMPROVES existing text. Use for paper composition review, narrative coherence checks, and camera-ready preparation. Use via task(subagent_type='editor').",
};

main();
