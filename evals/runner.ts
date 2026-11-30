// Runs every scenario against the real model and prints a score.
// Run it with `npm run eval`. It makes one paid call for each scenario.
// Exit code 0 when all scenarios ran, whatever the score is.
import { tickets } from "../prisma/seed-data.js";
import { analyzeTicket } from "../src/ai/agents/analyze-ticket.js";
import { createOpenAIModel, type Model } from "../src/ai/model.js";
import { version as promptVersion } from "../src/ai/prompts/analyze-ticket.js";
import { config } from "../src/config/env.js";
import type { AnalysisResult } from "../src/domain/runs/record-run.js";
import type { Scenario } from "./scenario.js";
import { scenarios } from "./scenarios/index.js";
import { type FieldScores, SCORED_FIELDS, scoreScenario, summarize } from "./score.js";

interface Row {
  scenario: Scenario;
  result: AnalysisResult;
  scores: FieldScores;
}

async function runScenario(scenario: Scenario, model: Model): Promise<Row> {
  const ticket = tickets.find((t) => t.id === scenario.ticketId);
  if (!ticket) throw new Error(`Scenario ${scenario.name}: no seed ticket ${scenario.ticketId}`);

  const result = await analyzeTicket(ticket, model);
  return { scenario, result, scores: scoreScenario(scenario.expected, result) };
}

function cell(row: Row, field: (typeof SCORED_FIELDS)[number]): string {
  if (row.scores[field]) return "pass";
  return row.result.ok ? `FAIL (got ${row.result.analysis[field]})` : "FAIL";
}

function formatTable(header: string[], body: string[][]): string {
  const widths = header.map((h, i) => Math.max(h.length, ...body.map((r) => r[i]!.length)));
  const line = (cells: string[]) => cells.map((c, i) => c.padEnd(widths[i]!)).join("  ");
  return [line(header), line(widths.map((w) => "-".repeat(w))), ...body.map(line)].join("\n");
}

const percent = (value: number) => `${Math.round(value * 100)}%`;

function printReport(rows: Row[]) {
  const header = ["scenario", ...SCORED_FIELDS];
  const body = rows.map((row) => [row.scenario.name, ...SCORED_FIELDS.map((f) => cell(row, f))]);
  console.log(formatTable(header, body));

  for (const { scenario, result } of rows) {
    if (!result.ok) console.log(`\n${scenario.name}: ${result.error}`);
  }

  const { fieldAccuracy, total } = summarize(rows.map((r) => r.scores));
  console.log("\nField accuracy:");
  for (const field of SCORED_FIELDS) console.log(`  ${field}: ${percent(fieldAccuracy[field])}`);
  console.log(`\nTotal score: ${percent(total)}`);
}

async function main() {
  if (!config.OPENAI_API_KEY) {
    console.error("OPENAI_API_KEY is not set. The eval calls the real model.");
    process.exitCode = 1;
    return;
  }

  const model = createOpenAIModel(config.OPENAI_API_KEY, config.AI_MODEL);
  console.log(`Model ${config.AI_MODEL}, prompt ${promptVersion}, ${scenarios.length} scenarios\n`);

  // One at a time, so the output order is fixed and no rate limit is hit.
  const rows: Row[] = [];
  for (const scenario of scenarios) rows.push(await runScenario(scenario, model));

  printReport(rows);
}

// A crash rejects this promise, and Node exits with a non-zero code.
await main();
