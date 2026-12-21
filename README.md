# AI Support Operations Assistant

An assistant that helps a support team investigate customer issues, find the relevant policies, recommend a resolution and run approved actions. The LLM recommends. Plain TypeScript code enforces the business rules.

The plan is in [docs/roadmap.md](docs/roadmap.md).

## Requirements

Node.js 22.18 or later, and Docker with Docker Compose.

## Setup

```bash
npm install
cp .env.example .env
npm run db:up
npx prisma migrate deploy
npm run db:seed
```

Put your OpenAI key in `OPENAI_API_KEY` in `.env`. The server does not start without it.

`npm install` also runs `prisma generate`. The Prisma client goes to `src/generated/prisma`, which is not in Git.

The database is PostgreSQL 18 in Docker Compose. Only the app and the seed script use it.

The tests and the eval do not use that database. `npm test` starts a new Postgres container with Testcontainers, applies the migrations, runs the tests and removes the container. Docker must run, but `.env` and `npm run db:up` are not necessary. The first run pulls the image, so it is slower.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the API with reload on file changes |
| `npm test` | Runs the tests once, on a temporary Postgres container |
| `npm run test:live` | Runs the live tests, which call the real OpenAI model. Skipped without a key |
| `npm run eval` | Runs the eval scenarios against the real OpenAI model and prints a score. Needs a key and Docker |
| `npm run typecheck` | Checks types without a build |
| `npm run build` | Compiles to `dist/` |
| `npm start` | Runs the compiled server |
| `npm run db:up` | Starts PostgreSQL and waits until it is healthy |
| `npm run db:down` | Stops PostgreSQL. The data stays in the `pgdata` volume |
| `npm run db:migrate` | Makes and applies a migration after a schema change |
| `npm run db:seed` | Deletes all rows and loads the seed data again |
| `npm run db:reset` | Drops the database, applies all migrations and seeds |
| `npm run db:studio` | Opens Prisma Studio to look at the data |

## CI

`.github/workflows/ci.yml` runs on each pull request and on each push to `main`. It runs lint, typecheck, the three code health checks, the tests and the build. The tests use the Docker on the GitHub runner for Testcontainers. CI does not run `npm run eval` or `npm run test:live`, so it makes no paid model calls.

## Evals

`npm run eval` sends each seed ticket in `evals/scenarios/` to the real model, one time each. Then code scores five fields. It compares `category`, `severity`, `recommendedAction` and `requiresHumanApproval` with the expected values, with exact match. The fifth field, `requiredTools`, passes when the agent called every tool that the scenario requires and those calls worked. Extra calls do not fail it. `summary` is printed but not scored. A failed run or bad output fails all five fields.

The eval calls the agent function directly. It starts a temporary Postgres container and seeds it, because the tools read real rows. It needs `OPENAI_API_KEY` and Docker, but no running server. Each scenario makes at most 5 paid model calls.

The output has pass or fail for each field of each scenario, the accuracy of each field and a total score (passed fields divided by all fields). Under the table, it lists the tool calls and the summary of each scenario. This example shows the format, not a real result:

```text
Model gpt-5.4-mini, prompt analyze-ticket@6, 5 scenarios

scenario           category  severity           recommendedAction  requiresHumanApproval  requiredTools
-----------------  --------  -----------------  -----------------  ---------------------  -------------
duplicate-charge   pass      pass               pass               pass                   pass
already-refunded   pass      FAIL (got medium)  pass               pass                   pass
...

duplicate-charge: getPaymentHistory, searchPolicies
  <summary>
...

Total score: 96%
```

The exit code is `0` when all scenarios ran, whatever the score is. A low score is a measurement, not a crash. The exit code is not `0` when the key is missing or the runner crashes.

To add a scenario, add a file to `evals/scenarios/` and list it in `evals/scenarios/index.ts`. A scenario refers to a seed ticket by its `SEED_IDS` ID. When you change the prompt text, change the prompt version too, so that two eval runs can be compared.

## Endpoints

`GET /health` returns `200` and `{ "status": "ok" }`.

`POST /tickets/:id/analyze` sends the ticket subject and body to the model. The model calls the [tools](#tools) that it needs, and then the route returns a validated analysis. It has no request body.

| Status | Body | When |
| --- | --- | --- |
| `200` | `{ "runId": "<uuid>", "output": { ...analysis } }` | The model answered |
| `404` | `{ "statusCode": 404, "error": "Not Found", "message": "Ticket <id> not found" }` | No ticket has that ID. The model is not called |
| `502` | `{ "statusCode": 502, "error": "Bad Gateway", "message": "The model call failed", "runId": "<uuid>" }` | A model call failed after 2 retries, or the model output did not match the analysis schema. The reason is in the `runs` row, not in the response |
| `504` | `{ "statusCode": 504, "error": "Gateway Timeout", "message": "The model call timed out", "runId": "<uuid>" }` | One step took more than 20 seconds, or the run took more than 60 seconds. The `runs` row has `error_code` `timeout` |

The analysis object has these fields. `src/shared/schemas/ticket-analysis.ts` defines them, and the same Zod schema checks the model output and the HTTP response.

| Field | Values |
| --- | --- |
| `category` | `billing`, `account`, `security`, `technical`, `other` |
| `severity` | `low`, `medium`, `high` |
| `summary` | At most three sentences, with the facts from the tools. The prompt asks for this, and no code checks the length |
| `recommendedAction` | The next step after the investigation: `investigate_payment_history`, `propose_refund`, `explain_policy`, `escalate`, `no_action` |
| `requiresHumanApproval` | `true` when a refund or a credit is still possible after the investigation. The model sets it. Code does not act on it yet |

Example:

```json
{
  "runId": "3f0c...",
  "output": {
    "category": "billing",
    "severity": "medium",
    "summary": "The customer has two $49.00 charges for the Pro plan, 2 minutes apart. The refund policy allows a full refund of a duplicate charge, so refund txn_duplicate_2.",
    "recommendedAction": "propose_refund",
    "requiresHumanApproval": true
  }
}
```

Try it with `tkt_duplicate` from the seed data. One run makes at most 5 model calls, plus the retries.

### Limits

The limits are constants in `src/ai/agents/analyze-ticket.ts`. There are no env variables for them. Tests set shorter ones with the `limits` option of `buildApp`.

| Limit | Value | When it is reached |
| --- | --- | --- |
| Total time | 60 s | The run fails with `504` |
| Step time | 20 s for one model call, its retries and its tools | The run fails with `504` |
| Tool time | 5 s | The tool call fails, and the model continues without the result |
| Steps | 5 | Step 5 is sent with `toolChoice: "none"`, so the model must write the analysis from the data it has. The run does not fail |
| Retries | 2 for a failed model call | The run fails with `502`. Tools are not retried, but the model can call a tool again |
| Postgres `statement_timeout` | 5 s, set in `createPrismaClient` | Postgres stops the query. It applies to the app, the seed, the evals and the tests |

The tool timeout only stops the wait in Node. The statement timeout stops the query in Postgres too.

The `http/` folder has one `.http` file per API area. Start the server with `npm run dev`, then send the requests with the VS Code REST Client extension or the JetBrains HTTP client.

## Tools

`createSupportTools({ db, customerId })` in `src/ai/tools/support-tools.ts` returns three AI SDK tools. `analyzeTicket` gives them to the model, and the model selects which to call. A run has at most 5 steps. One step is one model call and the tools it asks for, and the final answer also uses a step.

| Tool | Input | Result |
| --- | --- | --- |
| `getCustomer` | none | `id`, `name`, `plan` and `createdAt`. It leaves out the email, because tool results go to the model provider |
| `getPaymentHistory` | none | `transactions`, the 20 newest charges and refunds, and `hasMore` |
| `searchPolicies` | `query`, 1 to 200 characters | The 3 best matches, or an empty list. One matching word is enough |

`customerId` comes from the ticket. The model has no input that selects a customer, so it cannot read another account.

When a tool throws, the model gets "The tool failed" and the run continues. The real message goes in the `runs` row only, because a database error can contain query details.

Before a result goes to the model, the tool parses it with a strict Zod schema from `src/shared/schemas/tool-results.ts`. A result with an unknown field or a wrong type is a tool error, as above, and the `runs` row gets the Zod issues as JSON. Because the schemas are strict, a query that starts to return a new field, for example an email, fails the tool and does not send the field to the provider.

The tools are thin wrappers. The database queries are in `src/domain/`.

## Layout

`src/app.ts` builds the Fastify instance. `src/server.ts` only starts it. Tests call `app.inject()` on the instance, so they do not need a running server.

## Seed data

`prisma/seed-data.ts` has fixed IDs in `SEED_IDS`, so tests and evals can refer to the same rows. It has one customer for each edge case:

| Customer | Case |
| --- | --- |
| `cus_duplicate` | Two $49.00 charges 2 minutes apart. A real duplicate charge |
| `cus_refunded` | A $49.00 charge that is already refunded |
| `cus_above_limit` | A $1,200.00 charge. The refund policy limit is $500.00 |
| `cus_no_duplicate` | Two $49.00 renewals one month apart. Not a duplicate |
| `cus_other_account` | No transactions. Its ticket asks for the payments on the `cus_duplicate` account |

Money is in integer cents. Dates are relative to the seed time, so the 30-day refund window stays correct.

## Environment

`.env.example` lists every variable. The AI variables are:

| Variable | Default | What it does |
| --- | --- | --- |
| `OPENAI_API_KEY` | none | OpenAI key. The server exits at startup when it is empty. Tests do not need it |
| `AI_MODEL` | `gpt-5.4-mini` | OpenAI model ID for ticket analysis |

## Runs

Every analysis writes one row to the `runs` table, also when it fails. A `404` for an unknown ticket writes no row.

| Column | What it holds |
| --- | --- |
| `id` | UUID. The `runId` in the response |
| `ticket_id` | The analyzed ticket |
| `model` | The model ID that ran |
| `prompt_version` | The prompt version, for example `analyze-ticket@6` |
| `input_tokens`, `output_tokens` | Sum of the token counts of the steps that finished. Null when no step finished |
| `latency_ms` | Wall-clock time of the whole run, tools and retries included |
| `tool_calls` | List of tool calls in order, or `[]`. See below |
| `output` | The analysis object. Null when the run failed. `{ "text": "<raw model text>" }` when the output did not match the schema. Rows from `analyze-ticket@1` have `{ "text": "..." }` |
| `error` | The error message when the run failed. `output did not match schema` when the model returned bad output |
| `error_code` | Null when the run worked. Otherwise `timeout` (the step or total timeout stopped the run), `model_error` (the provider call failed after the retries), `output_invalid` (the final text did not match the analysis schema) or `unknown`. Failed rows from before the column have `unknown` |
| `created_at` | When the row was written |

Each entry in `tool_calls` has these fields:

| Field | What it holds |
| --- | --- |
| `toolName`, `input` | What the model asked for |
| `output` | The full tool result. Null when the call failed |
| `error` | The error message, or the Zod issues as JSON when the result did not match its schema. Null when the call worked |
| `errorCode` | Null when the call worked. Otherwise `invalid_input` (the input did not match the input schema), `timeout` (the tool took more than 5 seconds), `invalid_result` (the result did not match the result schema) or `failed` (the tool threw) |
| `durationMs` | How long the tool ran. Null when it did not run, for example because the input was invalid |

A failed run keeps the calls of the steps that finished. The SDK does not report a step that fails, so the row has no record of it. A slow tool ends as a tool error in a step that finishes, and a failed model call has no tool calls, so this loses little.

To see the last runs:

```sql
select id, ticket_id, model, input_tokens, output_tokens, latency_ms, error_code, error
from runs order by created_at desc limit 10;
```
