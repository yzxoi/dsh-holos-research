import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";
import type { ToolRunContext } from "@deepseek-ai/dsh-tools";

/**
 * Research directory context.
 *
 * dsh has no "workspace Host Service": the research root is derived from the
 * tool execution's agent session `cwd` (or an explicit Config.root override),
 * and the filesystem layer reads/writes real files with node:fs. The
 * AsyncLocalStorage keeps the per-invocation directory available to the
 * synchronous `scopeDir()` / `researchDir()` helpers used throughout the
 * domain layer, exactly like the original Synergy plugin's context did.
 */
interface ResearchContext {
  directory: string;
}

const store = new AsyncLocalStorage<ResearchContext>();

let _defaultContext: ResearchContext | undefined;
/**
 * Initialize the process-wide default research context (tests and bare
 * non-agent usage). Without this, `scopeDir()` throws.
 */
export function initContext(input: { directory: string }): void {
  _defaultContext = { directory: input.directory };
}

/** Run `fn` with one research directory bound to the current async context. */
export function runWithDirectory<T>(directory: string | undefined, fn: () => Promise<T>): Promise<T> {
  const base = _defaultContext;
  const ctx: ResearchContext = base
    ? { ...base, directory: directory ?? base.directory }
    : { directory: directory ?? "" };
  return store.run(ctx, fn);
}

/** The scope directory (project root) for the current invocation. */
export function scopeDir(): string {
  const ctx = store.getStore() ?? _defaultContext;
  if (!ctx) {
    throw new Error("ResearchFS not initialized — call initContext() first");
  }
  return ctx.directory;
}

/** The research directory: `<scopeDir>/.research`. */
export function researchDir(): string {
  return path.join(scopeDir(), ".research");
}

/**
 * Resolve the research root directory for one tool execution.
 *
 * Precedence: `Config.root` (explicit deployment override) → the calling
 * agent's session `cwd` → the process working directory. A missing cwd is a
 * configuration error: the agent preset must configure `cwd` (or the plugin
 * row a `root`) before research tools are used.
 *
 * @param exec - the tool run context carrying the calling agent.
 * @param configRoot - optional plugin-config `root` override.
 * @returns the absolute project root directory.
 */
export function resolveResearchRoot(exec: ToolRunContext, configRoot?: string): string {
  if (configRoot) return path.resolve(configRoot);
  const cwd = exec.agent?.session?.header?.cwd;
  if (cwd) return path.resolve(cwd);
  return path.resolve(process.cwd());
}
