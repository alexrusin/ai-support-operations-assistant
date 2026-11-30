import { generateText, NoObjectGeneratedError, Output } from "ai";
import type { AnalysisResult, RunInfo } from "../../domain/runs/record-run.js";
import { ticketAnalysisSchema } from "../../shared/schemas/ticket-analysis.js";
import type { Model } from "../model.js";
import * as prompt from "../prompts/analyze-ticket.js";

const TIMEOUT_MS = 30_000;

// Never throws for a model error or for output that does not match the schema.
// The caller records the failure as a run.
// Latency is wall-clock time for the whole call, the SDK's 2 retries included.
export async function analyzeTicket(
  ticket: { subject: string; body: string },
  model: Model,
): Promise<AnalysisResult> {
  const info = { model: model.modelId, promptVersion: prompt.version };
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);

  try {
    const result = await generateText({
      model,
      system: prompt.system,
      prompt: prompt.buildPrompt(ticket),
      output: Output.object({ schema: ticketAnalysisSchema }),
      abortSignal: AbortSignal.timeout(TIMEOUT_MS),
    });

    return {
      ...info,
      ok: true,
      analysis: result.output,
      inputTokens: result.totalUsage.inputTokens ?? null,
      outputTokens: result.totalUsage.outputTokens ?? null,
      latencyMs: elapsed(),
    };
  } catch (error) {
    return failure(error, { ...info, latencyMs: elapsed() });
  }
}

function failure(error: unknown, info: RunInfo): AnalysisResult {
  // The SDK throws this when the text is not JSON or does not match the
  // schema. Keep the text, so a developer can see what the model returned.
  if (NoObjectGeneratedError.isInstance(error)) {
    return {
      ...info,
      ok: false,
      error: "output did not match schema",
      rawText: error.text ?? "",
      inputTokens: error.usage?.inputTokens ?? null,
      outputTokens: error.usage?.outputTokens ?? null,
    };
  }

  return {
    ...info,
    ok: false,
    error: error instanceof Error ? error.message : String(error),
  };
}
