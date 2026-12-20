import type { StepResult, ToolSet } from "ai";
import type { RunInfo, ToolCallRecord } from "../../domain/runs/record-run.js";

type Step = StepResult<ToolSet>;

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
    ...outcomeOf(step, call.toolCallId),
    durationMs: roundOrNull(step.performance.toolExecutionMs[call.toolCallId]),
  }));
}

function outcomeOf(step: Step, toolCallId: string): Pick<ToolCallRecord, "output" | "error"> {
  for (const part of step.content) {
    if (part.type === "tool-result" && part.toolCallId === toolCallId) {
      return { output: part.output, error: null };
    }
    if (part.type === "tool-error" && part.toolCallId === toolCallId) {
      return { output: null, error: realMessage(part.error) };
    }
  }
  return { output: null, error: "the tool did not run" };
}

// A tool that fails throws a generic error for the model. The cause has the
// real one.
function realMessage(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error ? error.cause.message : error.message;
}

function roundOrNull(ms: number | undefined): number | null {
  return ms === undefined ? null : Math.round(ms);
}
