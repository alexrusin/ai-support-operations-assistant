import type { StepResult, ToolSet } from "ai";
import { ZodError } from "zod";
import type { RunInfo, ToolCallRecord, ToolErrorCode } from "../../domain/runs/record-run.js";
import { isTimeout } from "./timeout.js";

type Step = StepResult<ToolSet>;
type ToolCall = Step["toolCalls"][number];

// Collects the steps while the agent runs. When a later step fails,
// generateText throws and its error does not have the earlier steps.
export function createStepRecorder() {
  const steps: Step[] = [];

  return {
    onStepEnd: (step: Step) => {
      steps.push(step);
    },
    summary: (): Pick<RunInfo, "inputTokens" | "outputTokens" | "toolCalls"> => ({
      inputTokens: sum(steps.map((step) => step.usage.inputTokens)),
      outputTokens: sum(steps.map((step) => step.usage.outputTokens)),
      toolCalls: steps.flatMap(toolCallsOf),
    }),
  };
}

function sum(counts: (number | undefined)[]): number | null {
  const known = counts.filter((count) => count !== undefined);
  return known.length > 0 ? known.reduce((total, count) => total + count, 0) : null;
}

function toolCallsOf(step: Step): ToolCallRecord[] {
  return step.toolCalls.map((call) => ({
    toolName: call.toolName,
    input: call.input,
    ...outcomeOf(step, call),
    durationMs: roundOrNull(step.performance.toolExecutionMs[call.toolCallId]),
  }));
}

type Outcome = Pick<ToolCallRecord, "output" | "error" | "errorCode">;

function outcomeOf(step: Step, call: ToolCall): Outcome {
  for (const part of step.content) {
    if (part.type === "tool-result" && part.toolCallId === call.toolCallId) {
      return { output: part.output, error: null, errorCode: null };
    }
    if (part.type === "tool-error" && part.toolCallId === call.toolCallId) {
      // The SDK did not run the tool. The error is only a message.
      if (call.invalid) return { output: null, error: String(part.error), errorCode: "invalid_input" };
      return { output: null, ...describeToolError(part.error) };
    }
  }
  return { output: null, error: "the tool did not run", errorCode: "failed" };
}

// A tool that fails throws a generic error for the model. The cause has the
// real one.
function describeToolError(error: unknown): { error: string; errorCode: ToolErrorCode } {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  return {
    error: cause instanceof Error ? cause.message : String(cause),
    errorCode: toolErrorCode(cause),
  };
}

function toolErrorCode(cause: unknown): ToolErrorCode {
  if (cause instanceof ZodError) return "invalid_result";
  if (isTimeout(cause)) return "timeout";
  return "failed";
}

function roundOrNull(ms: number | undefined): number | null {
  return ms === undefined ? null : Math.round(ms);
}
