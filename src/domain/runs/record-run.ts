import type { Database } from "../../infrastructure/database/client.js";
import type { TicketAnalysis } from "../../shared/schemas/ticket-analysis.js";

export interface RunInfo {
  model: string;
  promptVersion: string;
  latencyMs: number;
}

interface Tokens {
  inputTokens: number | null;
  outputTokens: number | null;
}

// A failed call has no tokens and no text. Output that does not match the
// schema has both, so the run keeps what the model returned.
export type AnalysisResult =
  | (RunInfo & Tokens & { ok: true; analysis: TicketAnalysis })
  | (RunInfo & { ok: false; error: string })
  | (RunInfo & Tokens & { ok: false; error: string; rawText: string });

// Writes one runs row for every model call. On success, output holds the
// analysis. On failure, error holds the message, and output holds
// { text } only when the model returned text.
export function recordRun(db: Database, ticketId: string, result: AnalysisResult) {
  const base = {
    ticketId,
    model: result.model,
    promptVersion: result.promptVersion,
    latencyMs: result.latencyMs,
  };

  if (result.ok) {
    return db.run.create({
      data: {
        ...base,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        output: result.analysis,
      },
    });
  }

  if ("rawText" in result) {
    return db.run.create({
      data: {
        ...base,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        output: { text: result.rawText },
        error: result.error,
      },
    });
  }

  return db.run.create({ data: { ...base, error: result.error } });
}
