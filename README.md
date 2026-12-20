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

The tests do not use that database. `npm test` starts a new Postgres container with Testcontainers, applies the migrations, runs the tests and removes the container. Docker must run, but `.env` and `npm run db:up` are not necessary. The first run pulls the image, so it is slower.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the API with reload on file changes |
| `npm test` | Runs the tests once, on a temporary Postgres container |
| `npm run test:live` | Runs the live tests, which call the real OpenAI model. Skipped without a key |
| `npm run eval` | Runs the eval scenarios against the real OpenAI model and prints a score. Needs a key |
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

`npm run eval` sends each seed ticket in `evals/scenarios/` to the real model, one time each. Then code compares four fields of each analysis with the expected values: `category`, `severity`, `recommendedAction` and `requiresHumanApproval`. It uses exact match. `summary` is not scored. A failed call or bad output fails all four fields.

The eval calls the agent function directly. It needs `OPENAI_API_KEY`, but no database, no Docker and no running server. One run makes one paid call for each scenario.

The output has pass or fail for each field of each scenario, the accuracy of each field and a total score (passed fields divided by all fields):

```text
Model gpt-5.4-mini, prompt analyze-ticket@3, 5 scenarios

scenario          category  severity           recommendedAction  requiresHumanApproval
----------------  --------  -----------------  -----------------  ---------------------
duplicate-charge  pass      pass               pass               pass
already-refunded  pass      FAIL (got medium)  pass               pass
...

Total score: 90%
```

The exit code is `0` when all scenarios ran, whatever the score is. A low score is a measurement, not a crash. The exit code is not `0` when the key is missing or the runner crashes.

To add a scenario, add a file to `evals/scenarios/` and list it in `evals/scenarios/index.ts`. A scenario refers to a seed ticket by its `SEED_IDS` ID. When you change the prompt text, change the prompt version too, so that two eval runs can be compared.

## Endpoints

`GET /health` returns `200` and `{ "status": "ok" }`.

`POST /tickets/:id/analyze` sends the ticket subject and body to the model and returns a validated analysis. It has no request body.

| Status | Body | When |
| --- | --- | --- |
| `200` | `{ "runId": "<uuid>", "output": { ...analysis } }` | The model answered |
| `404` | `{ "statusCode": 404, "error": "Not Found", "message": "Ticket <id> not found" }` | No ticket has that ID. The model is not called |
| `502` | `{ "statusCode": 502, "error": "Bad Gateway", "message": "The model call failed", "runId": "<uuid>" }` | The model call failed after 2 retries or the 30 second timeout, or the model output did not match the analysis schema. The reason is in the `runs` row, not in the response |

The analysis object has these fields. `src/shared/schemas/ticket-analysis.ts` defines them, and the same Zod schema checks the model output and the HTTP response.

| Field | Values |
| --- | --- |
| `category` | `billing`, `account`, `security`, `technical`, `other` |
| `severity` | `low`, `medium`, `high` |
| `summary` | One sentence |
| `recommendedAction` | `investigate_payment_history`, `propose_refund`, `explain_policy`, `escalate`, `no_action` |
| `requiresHumanApproval` | `true` when the ticket can lead to a refund or a credit. The model sets it. Code does not act on it yet |

Example:

```json
{
  "runId": "3f0c...",
  "output": {
    "category": "billing",
    "severity": "medium",
    "summary": "The customer was charged two times for the Pro plan and wants one refund.",
    "recommendedAction": "investigate_payment_history",
    "requiresHumanApproval": true
  }
}
```

Try it with `tkt_duplicate` from the seed data. One call to the default model costs less than one cent.

The `http/` folder has one `.http` file per API area. Start the server with `npm run dev`, then send the requests with the VS Code REST Client extension or the JetBrains HTTP client.

## Tools

`createSupportTools({ db, customerId })` in `src/ai/tools/support-tools.ts` returns three AI SDK tools. The agent does not call them yet. That is week 6 of the roadmap.

| Tool | Input | Result |
| --- | --- | --- |
| `getCustomer` | none | `id`, `name`, `plan` and `createdAt`. It leaves out the email, because tool results go to the model provider |
| `getPaymentHistory` | none | `transactions`, the 20 newest charges and refunds, and `hasMore` |
| `searchPolicies` | `query`, 1 to 200 characters | The 3 best matches, or an empty list. One matching word is enough |

`customerId` comes from the ticket. The model has no input that selects a customer, so it cannot read another account.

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

Every model call writes one row to the `runs` table, also when the call fails. A `404` for an unknown ticket writes no row.

| Column | What it holds |
| --- | --- |
| `id` | UUID. The `runId` in the response |
| `ticket_id` | The analyzed ticket |
| `model` | The model ID that ran |
| `prompt_version` | The prompt version, for example `analyze-ticket@3` |
| `input_tokens`, `output_tokens` | Token counts from the provider. Null when the call failed. Set when the output did not match the schema |
| `latency_ms` | Wall-clock time of the whole call, retries included |
| `tool_calls` | Empty `[]` until the assistant has tools |
| `output` | The analysis object. Null when the call failed. `{ "text": "<raw model text>" }` when the output did not match the schema. Rows from `analyze-ticket@1` have `{ "text": "..." }` |
| `error` | The error message when the call failed. `output did not match schema` when the model returned bad output |
| `created_at` | When the row was written |

To see the last runs:

```sql
select id, ticket_id, model, input_tokens, output_tokens, latency_ms, error
from runs order by created_at desc limit 10;
```
