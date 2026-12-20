import { generateText, isStepCount, NoObjectGeneratedError, Output } from "ai";
import type { AnalysisResult } from "../../domain/runs/record-run.js";
import type { Database } from "../../infrastructure/database/client.js";
import { ticketAnalysisSchema } from "../../shared/schemas/ticket-analysis.js";
import type { Model } from "../model.js";
import * as prompt from "../prompts/analyze-ticket.js";
import { createSupportTools } from "../tools/support-tools.js";
import { createStepRecorder } from "./step-recorder.js";

const TIMEOUT_MS = 60_000;
// One step is one model call and the tools it asks for. The final answer also
// uses a step.
const MAX_STEPS = 5;

interface AnalyzeTicketDependencies {
  db: Database;
  model: Model;
}

// The model selects and calls tools, then writes the analysis.
// Never throws for a model error or for output that does not match the schema.
// The caller records the failure as a run.
// Latency is wall-clock time for the whole run, tools and retries included.
export async function analyzeTicket(
  ticket: { customerId: string; subject: string; body: string },
  { db, model }: AnalyzeTicketDependencies,
): Promise<AnalysisResult> {
  const recorder = createStepRecorder();
  const started = performance.now();
  const info = () => ({
    model: model.modelId,
    promptVersion: prompt.version,
    latencyMs: Math.round(performance.now() - started),
    ...recorder.summary(),
  });

  try {
    const result = await generateText({
      model,
      system: prompt.system,
      prompt: prompt.buildPrompt(ticket),
      tools: createSupportTools({ db, customerId: ticket.customerId }),
      stopWhen: isStepCount(MAX_STEPS),
      output: Output.object({ schema: ticketAnalysisSchema }),
      abortSignal: AbortSignal.timeout(TIMEOUT_MS),
      onStepEnd: recorder.onStepEnd,
    });

    // The loop stopped while the model still wanted tools, so there is no
    // answer. Reading result.output would throw.
    if (result.finishReason === "tool-calls") {
      return { ...info(), ok: false, error: "step limit reached" };
    }

    return { ...info(), ok: true, analysis: result.output };
  } catch (error) {
    return { ...info(), ok: false, ...describeFailure(error) };
  }
}

function describeFailure(error: unknown): { error: string; rawText?: string } {
  // The SDK throws this when the text is not JSON or does not match the
  // schema. Keep the text, so a developer can see what the model returned.
  if (NoObjectGeneratedError.isInstance(error)) {
    return { error: "output did not match schema", rawText: error.text ?? "" };
  }
  return { error: error instanceof Error ? error.message : String(error) };
}
