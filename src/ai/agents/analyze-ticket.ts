import {
  APICallError,
  generateText,
  isStepCount,
  NoObjectGeneratedError,
  NoOutputGeneratedError,
  Output,
  RetryError,
} from "ai";
import type { AnalysisResult, RunErrorCode } from "../../domain/runs/record-run.js";
import type { Database } from "../../infrastructure/database/client.js";
import { ticketAnalysisSchema } from "../../shared/schemas/ticket-analysis.js";
import type { Model } from "../model.js";
import * as prompt from "../prompts/analyze-ticket.js";
import { createSupportTools } from "../tools/support-tools.js";
import { createStepRecorder } from "./step-recorder.js";
import { isTimeout } from "./timeout.js";

const DEFAULT_LIMITS = {
  // The whole run, tools and retries included.
  totalMs: 60_000,
  // One model call, its retries and the tools it asks for.
  stepMs: 20_000,
  // One tool call. A slower tool is a tool error, and the run continues.
  toolMs: 5_000,
  // One step is one model call and the tools it asks for. The final answer
  // also uses a step.
  maxSteps: 5,
  // Retries of a failed model call. Tools are not retried.
  maxRetries: 2,
};

export type AnalyzeLimits = typeof DEFAULT_LIMITS;

interface AnalyzeTicketDependencies {
  db: Database;
  model: Model;
  // For the tests. The app uses the defaults.
  limits?: Partial<AnalyzeLimits>;
}

// The model selects and calls tools, then writes the analysis.
// Never throws for a model error, a timeout or output that does not match the
// schema. The caller records the failure as a run.
// Latency is wall-clock time for the whole run, tools and retries included.
export async function analyzeTicket(
  ticket: { customerId: string; subject: string; body: string },
  { db, model, limits }: AnalyzeTicketDependencies,
): Promise<AnalysisResult> {
  const { totalMs, stepMs, toolMs, maxSteps, maxRetries } = { ...DEFAULT_LIMITS, ...limits };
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
      stopWhen: isStepCount(maxSteps),
      // The last step cannot call tools, so the model must write the analysis
      // from the data it has.
      prepareStep: ({ stepNumber }) =>
        stepNumber === maxSteps - 1 ? { toolChoice: "none" as const } : undefined,
      output: Output.object({ schema: ticketAnalysisSchema }),
      timeout: { totalMs, stepMs, toolMs },
      maxRetries,
      onStepEnd: recorder.onStepEnd,
    });

    return { ...info(), ok: true, analysis: result.output };
  } catch (error) {
    return { ...info(), ok: false, ...describeFailure(error) };
  }
}

function describeFailure(error: unknown): {
  error: string;
  errorCode: RunErrorCode;
  rawText?: string;
} {
  // The SDK throws this when the text is not JSON or does not match the
  // schema. Keep the text, so a developer can see what the model returned.
  if (NoObjectGeneratedError.isInstance(error)) {
    return {
      error: "output did not match schema",
      errorCode: "output_invalid",
      rawText: error.text ?? "",
    };
  }
  return { error: error instanceof Error ? error.message : String(error), errorCode: codeOf(error) };
}

function codeOf(error: unknown): RunErrorCode {
  if (isTimeout(error)) return "timeout";
  // No output, for example when a provider ignores toolChoice "none".
  if (NoOutputGeneratedError.isInstance(error)) return "output_invalid";
  if (APICallError.isInstance(error) || RetryError.isInstance(error)) return "model_error";
  return "unknown";
}
