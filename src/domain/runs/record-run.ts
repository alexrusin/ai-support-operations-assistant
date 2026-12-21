import type { Prisma, RunErrorCode } from "../../generated/prisma/client.js";
import type { Database } from "../../infrastructure/database/client.js";
import type { TicketAnalysis } from "../../shared/schemas/ticket-analysis.js";

export type { RunErrorCode };

// Why a tool call failed:
// - invalid_input: the model sent input that did not match the input schema.
// - timeout: the tool was slower than the tool timeout.
// - invalid_result: the result did not match the result schema.
// - failed: the tool threw.
export type ToolErrorCode = "invalid_input" | "timeout" | "invalid_result" | "failed";

// One of output and error is null. errorCode is null when error is null.
// durationMs is null when the tool did not run, for example because the input
// was invalid.
export interface ToolCallRecord {
  toolName: string;
  input: unknown;
  output: unknown;
  error: string | null;
  errorCode: ToolErrorCode | null;
  durationMs: number | null;
}

// Tokens and tool calls come from the steps that finished, also when the run
// failed later. Tokens are null when no step finished.
export interface RunInfo {
  model: string;
  promptVersion: string;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  toolCalls: ToolCallRecord[];
}

// rawText is what the model returned when it did not match the schema.
export type AnalysisResult =
  | (RunInfo & { ok: true; analysis: TicketAnalysis })
  | (RunInfo & { ok: false; error: string; errorCode: RunErrorCode; rawText?: string });

// Writes one runs row for every agent run. On success, output holds the
// analysis. On failure, error holds the message and errorCode the type, and
// output holds { text } only when the model returned text that did not match
// the schema.
export function recordRun(db: Database, ticketId: string, result: AnalysisResult) {
  return db.run.create({
    data: {
      ticketId,
      model: result.model,
      promptVersion: result.promptVersion,
      latencyMs: result.latencyMs,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      // Tool inputs and results are plain JSON. The tools return no Date.
      toolCalls: result.toolCalls as unknown as Prisma.InputJsonArray,
      ...outcome(result),
    },
  });
}

function outcome(result: AnalysisResult) {
  if (result.ok) return { output: result.analysis };
  const failure = { error: result.error, errorCode: result.errorCode };
  if (result.rawText === undefined) return failure;
  return { ...failure, output: { text: result.rawText } };
}
