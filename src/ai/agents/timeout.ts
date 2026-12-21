import { RetryError } from "ai";

// The SDK timeouts and AbortSignal.timeout() abort with a DOMException with
// the name TimeoutError. The SDK can throw it as it is, or in a RetryError.
// When the abort comes during the wait between retries, the SDK throws an
// AbortError instead. The run has no abort signal of its own, so only a
// timeout can abort it.
export function isTimeout(error: unknown): boolean {
  if (RetryError.isInstance(error)) return isTimeout(error.lastError);
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}
