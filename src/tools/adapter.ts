import type { ContentBlock } from "@deepseek-ai/dsh-llm";
import type { ToolDefinition, ToolRunContext } from "@deepseek-ai/dsh-tools";
import z from "zod";
import { resolveResearchRoot, runWithDirectory } from "../ctx.ts";

/**
 * Research tool adapter: maps the legacy Synergy `tool({ description, args,
 * execute })` shape onto the dsh `ToolDefinition` contract.
 *
 * - `args` is a zod raw shape. The adapter compiles it to a standard JSON
 *   Schema for `parameters` (the dsh registry passes parameters through to
 *   the model) and keeps the zod schema for runtime argument validation.
 * - The canonical output value is `{ title?, output, metadata? }`; the model
 *   sees `output` rendered as a text block.
 * - Expected domain failures (`not_initialized`, `not_found`,
 *   `corrupt_yaml`, `corrupt_jsonl`, ...) are encoded in `metadata.error` by
 *   the domain layer. The adapter converts those into thrown errors so dsh
 *   normalizes them as `isError` results with the actionable repair text as
 *   the message — exactly the behavior the original `adaptTool` produced via
 *   ToolResult metadata.
 * - The research root is resolved per execution (`Config.root` override,
 *   else the calling agent session `cwd`, else `process.cwd()`) and bound to
 *   the async context so `scopeDir()` / `researchDir()` resolve it.
 */

/** Legacy research tool result shape (title + text output + metadata). */
export interface ResearchToolResult {
  title?: string;
  output: string;
  metadata?: Record<string, unknown>;
}

/** Execution context handed to a research tool body. */
export interface ResearchToolContext {
  abort?: AbortSignal;
}

/** The legacy tool spec shape kept by every research tool file. */
export interface ResearchToolSpec<S extends z.ZodRawShape> {
  description: string;
  args: S;
  execute(params: z.infer<z.ZodObject<S>>, ctx?: ResearchToolContext): Promise<ResearchToolResult>;
}

/**
 * Identity helper so tool files keep the legacy `tool({...})` call shape;
 * the spec is registered later by `defineResearchTool`.
 */
export function tool<S extends z.ZodRawShape>(spec: ResearchToolSpec<S>): ResearchToolSpec<S> {
  return spec;
}

/** Canonical output is always the research result object. */
const OUTPUT_SCHEMA = { type: "object", additionalProperties: true } as const;

/** Build a dsh ToolDefinition from a research tool spec. */
export function defineResearchTool<S extends z.ZodRawShape>(
  name: string,
  spec: ResearchToolSpec<S>,
  configRoot?: string,
): ToolDefinition {
  const argsSchema = z.object(spec.args);
  // zod's toJSONSchema may emit `undefined` annotation values (e.g. optional
  // defaults); the dsh registry requires lossless JSON parameters, so the
  // compiled schema is JSON-round-tripped to drop non-lossless keys.
  const parameters = JSON.parse(JSON.stringify(z.toJSONSchema(argsSchema))) as unknown as Record<string, unknown>;

  return {
    name,
    description: spec.description,
    parameters,
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args: unknown, value: unknown): ContentBlock[] => {
        const result = value as ResearchToolResult;
        return [{ type: "text", text: result.output }];
      },
    },
    async execute(rawArgs: unknown, exec: ToolRunContext): Promise<unknown> {
      const parsed = argsSchema.safeParse(rawArgs);
      if (!parsed.success) {
        const violations = parsed.error.issues.map(
          (issue) => `${issue.path.join(".") || "arguments"}: ${issue.message}`,
        );
        throw new Error(`invalid arguments: ${violations.join("; ")}`);
      }
      const root = resolveResearchRoot(exec, configRoot);
      return runWithDirectory(root, async () => {
        const result = await spec.execute(parsed.data, { abort: exec.signal });
        if (result.metadata?.error) {
          // Expected domain failure: surface the actionable text as the error
          // message so the model sees repair guidance.
          throw new Error(result.output);
        }
        // The dsh registry requires output values to be lossless JSON; the
        // domain metadata may carry nested `undefined` fields (e.g. optional
        // state config), so the value is JSON-round-tripped like parameters.
        return JSON.parse(
          JSON.stringify({
            ...(result.title !== undefined ? { title: result.title } : {}),
            output: result.output,
            ...(result.metadata !== undefined ? { metadata: result.metadata } : {}),
          }),
        );
      });
    },
  };
}
