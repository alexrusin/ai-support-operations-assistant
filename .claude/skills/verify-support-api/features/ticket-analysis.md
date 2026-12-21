# Ticket analysis

A support operator sends a ticket ID and gets a structured analysis from the OpenAI model in the same HTTP response. The model calls the tools that it needs first. Every analysis writes one `runs` row with the model ID, prompt version, token counts, latency, tool calls and output, also when it fails. An unknown ticket returns `404` and writes no row.

## Sub-features

- `analysis-ok` returns `200` with `{ runId, output }` for a seed ticket. `output` has `category`, `severity`, `summary`, `recommendedAction` and `requiresHumanApproval`.
- `analysis-run-row` writes a `runs` row for that `runId` with real token counts, the `AI_MODEL` ID, `analyze-ticket@6`, the analysis object in `output`, a latency above 0, a null `error` and a null `error_code`.
- `analysis-tool-calls` writes each tool call to `tool_calls` with `toolName`, `input`, `output`, `error`, `errorCode` and `durationMs`.
- `analysis-unknown-ticket` returns `404` with `Ticket <id> not found` and writes no `runs` row.
- `analysis-missing-key` stops the server at startup with exit code `1` and names `OPENAI_API_KEY` when the key is empty.

## How to get to it (user POV)

- Send `POST /tickets/:id/analyze` to the running server, as in `http/tickets.http`.
- Start the server without `OPENAI_API_KEY` (`npm run dev` or `npm start`).

## Driving it with verify.mjs

Preconditions:

- `.env` has a real `OPENAI_API_KEY`. Without it, launch fails, because the server exits at startup. The launch output then has `OPENAI_API_KEY is not set`. Report that as the missing-key proof and report the other steps as skipped.
- `$V doctor` reports `DOCTOR OK`.

- **Analyze a seed ticket.** Run `$V http POST tickets/tkt_duplicate/analyze --name ticket-analysis--ok`. The status is `200`, `runId` is a UUID, and `output` has the five fields. `category`, `severity` and `recommendedAction` have values from the lists in the README, `summary` is not empty and `requiresHumanApproval` is a boolean. The call takes a few seconds.
- **Run row.** Run `$V sql "select id, ticket_id, model, prompt_version, input_tokens, output_tokens, latency_ms, tool_calls, error, error_code, output from runs order by created_at" --name ticket-analysis--run-row`. There is one row. Its `id` is the `runId` from the first step, `ticket_id` is `tkt_duplicate`, `model` is the `AI_MODEL` value (default `gpt-5.4-mini`), `prompt_version` is `analyze-ticket@6`, both token counts are above 0, `error` and `error_code` are empty and `output` is the same object as in the response.
- **Tool calls.** In the same row, `tool_calls` has at least one entry. A `getPaymentHistory` entry has `txn_duplicate_1` and `txn_duplicate_2` in `output`, a null `error`, a null `errorCode` and a number in `durationMs`. The model selects the tools, so the number of calls and their order can change.
- **Unknown ticket.** Run `$V http POST tickets/tkt_unknown/analyze --name ticket-analysis--unknown-ticket`. The status is `404` and the body is `{"statusCode":404,"error":"Not Found","message":"Ticket tkt_unknown not found"}`. Run the run-row query again with `--name ticket-analysis--no-new-row`. The row count did not change.
- **Missing key.** Run `$V run-server --name ticket-analysis--missing-key --env OPENAI_API_KEY=`. `exitCode` is `1` and the output has `OPENAI_API_KEY is not set`.

## Gotchas

- The analyze steps call the paid OpenAI API. One analysis makes at most 5 model calls. Do not loop them.
- `--env OPENAI_API_KEY=` sets an empty value, and the config treats empty as not set. dotenv does not fill a variable that is already set, so `.env` cannot override it.
- The `502` and the `504` are not reachable here. `502` is for a failed model call (`error_code` `model_error`) or output that does not match the schema (`output_invalid`). `504` is for a step or total timeout (`timeout`). `$V http` sends requests only to the launched server, and that server has a working key and the real limits. Report `502` and `504` as skipped. The Vitest suite covers them with a mock model and short limits.
- The field values can change on each call. Check that each value is in its list, not that it is a given value.
