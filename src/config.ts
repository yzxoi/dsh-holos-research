import z from "@deepseek-ai/schemastery";

/** Plugin configuration for `@yzxoi/dsh-holos-research`. */
export interface Config {
  /**
   * Absolute research root override. When set, every research tool resolves
   * `.research/` under this directory instead of the calling agent session
   * `cwd` (or the process working directory). Intended for deployments and
   * tests that must pin the project root.
   */
  root?: string;
}

/** Schemastery configuration. */
export const Config: z<Config> = z.object({
  root: z.string(),
});
