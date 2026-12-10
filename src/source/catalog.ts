import { Schema } from "effect";
import {
  activeTerminalBenchKey,
  evaluationKeys,
  validateSnapshot,
  type EvaluationKey,
  type Methodology,
  type Snapshot,
} from "./schema.ts";

export const evaluationApiSlugs: Readonly<Record<EvaluationKey, string>> = {
  briefcase: "aa-briefcase",
  automationBench: "automationbench-aa",
  gdpPdf: "gdp-pdf",
  frontierCode20: "frontiercode-2-0",
  terminalBench40: "terminalbench-4-0",
  terminalBench41: "terminalbench-4-1",
  terminalBenchScience: "terminal-bench-science",
  critptAgenticHard: "critpt-v2-hard",
  omniscience: "omniscience",
  hleDiamond: "hle-diamond",
};

export function evaluationApiUrl(key: EvaluationKey): string {
  return `https://artificialanalysis.ai/api/evaluations/${evaluationApiSlugs[key]}/models`;
}

const apiTokens = Schema.Struct({
  inputTokens: Schema.Finite,
  answerTokens: Schema.Finite,
  reasoningTokens: Schema.Finite,
  outputTokens: Schema.Finite,
});
const apiCost = Schema.Struct({
  nonCacheInput: Schema.Finite,
  cacheRead: Schema.Finite,
  cacheWrite: Schema.Finite,
  output: Schema.Finite,
});
const apiModel = Schema.Struct({
  id: Schema.String,
  slug: Schema.String,
  shortName: Schema.String,
  release: Schema.Struct({ name: Schema.String, slug: Schema.String }),
  creator: Schema.Struct({ name: Schema.String, color: Schema.String }),
  isOpenWeights: Schema.Boolean,
  releaseDate: Schema.NullOr(Schema.String),
  score: Schema.Finite,
  tokenCounts: Schema.optionalKey(Schema.NullOr(apiTokens)),
  evalCost: Schema.optionalKey(Schema.NullOr(apiCost)),
  evalTimePerTask: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  cacheHitRate: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
});
const apiEvaluation = Schema.Array(apiModel);
type ApiModel = typeof apiModel.Type;
type EvaluationLookup = Readonly<Record<string, ApiModel>>;
type EvaluationLookups = Readonly<Partial<Record<EvaluationKey, EvaluationLookup>>>;

export function makeSnapshot(
  payloads: Readonly<Partial<Record<EvaluationKey, unknown>>>,
  source: Snapshot["source"],
  methodology: Methodology,
): Snapshot {
  const terminalBenchKey = activeTerminalBenchKey(methodology.evaluations);
  const requiredKeys = evaluationKeys.filter(
    (key) => key === terminalBenchKey || (key !== "terminalBench40" && key !== "terminalBench41"),
  );
  const missing = requiredKeys.filter((key) => payloads[key] === undefined);
  if (missing.length > 0) throw new Error(`AA evaluation data is missing: ${missing.join(", ")}`);
  const evaluations: Partial<Record<EvaluationKey, Record<string, ApiModel>>> = {};
  for (const key of requiredKeys) {
    const rows = Schema.decodeUnknownSync(apiEvaluation)(payloads[key]);
    const byId = new Map<string, ApiModel>();
    for (const row of rows) {
      if (byId.has(row.id))
        throw new Error(`AA evaluation ${key} has duplicate configuration id: ${row.id}`);
      byId.set(row.id, row);
    }
    evaluations[key] = Object.fromEntries(byId);
  }
  const frontierRows = evaluations["frontierCode20"];
  if (!frontierRows) throw new Error("AA evaluation data is missing frontierCode20");
  const rows = Object.values(frontierRows).map((frontier) =>
    makeRow(frontier, evaluations, methodology),
  );
  return validateSnapshot({ source, methodology, rows });
}

function makeRow(
  frontier: ApiModel,
  evaluations: EvaluationLookups,
  methodology: Methodology,
): Snapshot["rows"][number] {
  const frontierTasks = methodology.evaluations.frontierCode20.taskCount;
  const metrics: Record<string, Snapshot["rows"][number]["evaluations"][string]> = {};
  for (const key of evaluationKeys) {
    const rows = evaluations[key];
    if (!rows) continue;
    const row = rows[frontier.id];
    const value = row ? evaluationMetrics(row) : undefined;
    if (value) metrics[key] = value;
  }
  return {
    slug: frontier.slug,
    shortName: frontier.shortName,
    release: frontier.release,
    creator: frontier.creator,
    isOpenWeights: frontier.isOpenWeights,
    releaseDate: frontier.releaseDate,
    frontierCode20: frontier.score,
    terminalBench40: scoreFor(frontier, evaluations, "terminalBench40"),
    terminalBench41: scoreFor(frontier, evaluations, "terminalBench41"),
    omniscience: scoreFor(frontier, evaluations, "omniscience"),
    outputSpeed: outputSpeed(frontier, frontierTasks),
    cacheHitRate: evaluations["briefcase"]?.[frontier.id]?.cacheHitRate ?? null,
    evaluations: metrics,
  };
}

function evaluationMetrics(
  row: Readonly<ApiModel>,
): Snapshot["rows"][number]["evaluations"][string] | undefined {
  if (!row.tokenCounts) return undefined;
  return {
    tokens: {
      input: row.tokenCounts.inputTokens,
      answer: row.tokenCounts.answerTokens,
      reasoning: row.tokenCounts.reasoningTokens,
    },
    cost: row.evalCost
      ? {
          nonCacheInput: row.evalCost.nonCacheInput,
          cacheRead: row.evalCost.cacheRead,
          cacheWrite: row.evalCost.cacheWrite,
          output: row.evalCost.output,
        }
      : null,
  };
}

function scoreFor(
  frontier: ApiModel,
  evaluations: EvaluationLookups,
  key: EvaluationKey,
): number | null {
  return evaluations[key]?.[frontier.id]?.score ?? null;
}

function outputSpeed(row: Readonly<ApiModel>, taskCount: number): number | null {
  if (
    row.tokenCounts === undefined ||
    row.tokenCounts === null ||
    row.evalTimePerTask === undefined ||
    row.evalTimePerTask === null ||
    row.evalTimePerTask <= 0
  )
    return null;
  return row.tokenCounts.outputTokens / taskCount / row.evalTimePerTask;
}
