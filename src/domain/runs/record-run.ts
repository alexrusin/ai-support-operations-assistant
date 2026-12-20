import type { Prisma } from "../../generated/prisma/client.js";
import type { Database } from "../../infrastructure/database/client.js";
import type { TicketAnalysis } from "../../shared/schemas/ticket-analysis.js";

// One of output and error is null. durationMs is null when the tool did not
// run, for example because the input was invalid.
export interface ToolCallRecord {
  toolName: string;
  input: unknown;
  output: unknown;
  error: string | null;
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
  | (RunInfo & { ok: false; error: string; rawText?: string });

// Writes one runs row for every agent run. On success, output holds the
// analysis. On failure, error holds the message, and output holds
// { text } only when the model returned text that did not match the schema.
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
  if (result.rawText === undefined) return { error: result.error };
  return { error: result.error, output: { text: result.rawText } };
}
