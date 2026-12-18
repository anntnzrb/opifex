import { Schema } from "effect";
import {
  dollars,
  indexWeight,
  passRate,
  scorePoints,
  tasks,
  tokens as tokenCount,
} from "#src/core/units.ts";

const rateError = { message: "Invalid speed or cache rate" };
const nullableNumber = Schema.NullOr(Schema.Finite);
const tokens = Schema.Struct({
  input: tokenCount,
  answer: tokenCount,
  reasoning: tokenCount,
});
const cost = Schema.Struct({
  nonCacheInput: dollars,
  cacheRead: dollars,
  cacheWrite: dollars,
  output: dollars,
});
const evaluationMetrics = Schema.Struct({
  tokens,
  cost: Schema.NullOr(cost),
});
const identity = {
  slug: Schema.String,
  shortName: Schema.String,
  release: Schema.Struct({ name: Schema.String, slug: Schema.String }),
  creator: Schema.Struct({ name: Schema.String, color: Schema.String }),
  isOpenWeights: Schema.Boolean,
  releaseDate: Schema.NullOr(Schema.String),
};
const row = Schema.Struct({
  ...identity,
  frontierCode20: passRate,
  terminalBench40: Schema.NullOr(passRate),
  terminalBench41: Schema.NullOr(passRate),
  omniscience: Schema.NullOr(scorePoints),
  outputSpeed: Schema.NullOr(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0, rateError))),
  cacheHitRate: Schema.NullOr(
    Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }, rateError)),
  ),
  evaluations: Schema.Record(Schema.String, evaluationMetrics),
});
const legacyScores = {
  frontierCode20: Schema.Finite,
  terminalBench40: nullableNumber,
  terminalBench41: nullableNumber,
  omniscience: nullableNumber,
};
const legacyTokens = Schema.Struct({
  input: Schema.Finite,
  answer: nullableNumber,
  reasoning: nullableNumber,
  cacheableInput: nullableNumber,
});
const legacyRow = Schema.Struct({
  ...identity,
  ...legacyScores,
  terminalBench41: Schema.optionalKey(nullableNumber),
  price1mInputTokens: nullableNumber,
  price1mOutputTokens: nullableNumber,
  cacheHitPrice: nullableNumber,
  cacheWritePrice: nullableNumber,
  cacheHitRate: nullableNumber,
  medianCanonicalAnswerOutputSpeed: nullableNumber,
  canonicalEvalTokenCounts: Schema.Record(Schema.String, legacyTokens),
});
const methodologyEvaluation = Schema.Struct({
  taskCount: tasks,
  indexWeight,
});
const methodologyFields = Schema.Struct({
  source: Schema.Struct({
    url: Schema.String,
    fetched_at: Schema.String,
    sha256: Schema.String,
  }),
  evaluations: Schema.Struct({
    briefcase: methodologyEvaluation,
    automationBench: methodologyEvaluation,
    gdpPdf: methodologyEvaluation,
    frontierCode20: methodologyEvaluation,
    terminalBench40: Schema.optionalKey(methodologyEvaluation),
    terminalBench41: Schema.optionalKey(methodologyEvaluation),
    terminalBenchScience: methodologyEvaluation,
    critptAgenticHard: Schema.optionalKey(methodologyEvaluation),
    frontierPhysics: Schema.optionalKey(methodologyEvaluation),
    omniscience: methodologyEvaluation,
    hleDiamond: methodologyEvaluation,
  }),
});
const methodologySchema = methodologyFields.check(
  Schema.makeFilter(({ evaluations }) => {
    if ((evaluations.terminalBench40 === undefined) === (evaluations.terminalBench41 === undefined))
      return "Methodology must contain exactly one Terminal-Bench evaluation";
    const total = Object.values(evaluations).reduce(
      (sum, evaluation) => sum + (evaluation?.indexWeight ?? 0),
      0,
    );
    return (
      Math.abs(total - 100) <= 0.001 ||
      `Methodology evaluation weights sum to ${total}, expected 100`
    );
  }),
);
const snapshotFields = Schema.Struct({
  source: Schema.Struct({
    url: Schema.String,
    fetched_at: Schema.String,
    data_sha256: Schema.String,
  }),
  methodology: methodologySchema,
  rows: Schema.Array(row).check(Schema.isMinLength(1, { message: "Snapshot has no scored rows" })),
});
const snapshotSchema = snapshotFields.check(
  Schema.makeFilter(({ methodology, rows }) => {
    const slugs = new Set<string>();
    for (const model of rows) {
      if (!model.slug || slugs.has(model.slug))
        return `Invalid or duplicate model slug: ${model.slug}`;
      slugs.add(model.slug);
    }
    const key = activeTerminalBenchKey(methodology.evaluations);
    if (!rows.some((model) => model[key] !== null))
      return "Catalog has no scores for the active Terminal-Bench evaluation";
    return (
      rows.some((model) => model.evaluations[key] !== undefined) ||
      "Catalog has no token counts for the active Terminal-Bench evaluation"
    );
  }),
);
const legacySnapshotSchema = Schema.Struct({
  source: Schema.Struct({
    url: Schema.String,
    fetched_at: Schema.String,
    manifest_sha256: Schema.String,
  }),
  methodology: methodologySchema,
  rows: Schema.Array(legacyRow),
});
const legacySnapshotMarker = Schema.Struct({
  rows: Schema.Array(Schema.Struct({ canonicalEvalTokenCounts: Schema.Unknown })),
});
export const evaluationKeys = [
  "briefcase",
  "automationBench",
  "gdpPdf",
  "frontierCode20",
  "terminalBench40",
  "terminalBench41",
  "terminalBenchScience",
  "critptAgenticHard",
  "frontierPhysics",
  "omniscience",
  "hleDiamond",
] as const;
export type EvaluationKey = (typeof evaluationKeys)[number];
/** Index evaluations AA may drop or swap; every other key is required in each methodology. */
export const optionalEvaluationKeys: Readonly<Partial<Record<EvaluationKey, true>>> = {
  terminalBench40: true,
  terminalBench41: true,
  critptAgenticHard: true,
  frontierPhysics: true,
};

/** Evaluations listed in a methodology, in canonical order. */
export function methodologyEvaluationKeys(
  evaluations: Methodology["evaluations"],
): readonly EvaluationKey[] {
  return evaluationKeys.filter((key) => evaluations[key] !== undefined);
}
export type Snapshot = typeof snapshotSchema.Type;
export type SnapshotInput = typeof snapshotSchema.Encoded;
export type Row = typeof row.Type;
export type RowInput = typeof row.Encoded;
export type Methodology = typeof methodologySchema.Type;
export const decodeMethodology = Schema.decodeUnknownSync(methodologySchema);
const decodeCurrentSnapshot = Schema.decodeUnknownSync(snapshotSchema);
type LegacySnapshot = typeof legacySnapshotSchema.Type;
type LegacyRow = typeof legacyRow.Type;
type LegacyTokens = typeof legacyTokens.Type;
type EvaluationCost = typeof cost.Encoded;

/** Parses current or legacy snapshot data into a fully validated snapshot. */
export function decodeSnapshot(input: unknown): Snapshot {
  return decodeCurrentSnapshot(
    Schema.is(legacySnapshotMarker)(input)
      ? upgradeLegacySnapshot(Schema.decodeUnknownSync(legacySnapshotSchema)(input))
      : input,
  );
}

function upgradeLegacySnapshot(snapshot: LegacySnapshot): SnapshotInput {
  return {
    source: {
      url: snapshot.source.url,
      fetched_at: snapshot.source.fetched_at,
      data_sha256: snapshot.source.manifest_sha256,
    },
    methodology: snapshot.methodology,
    rows: snapshot.rows.map(upgradeLegacyRow),
  };
}

function upgradeLegacyRow(model: LegacyRow): RowInput {
  return {
    slug: model.slug,
    shortName: model.shortName,
    release: model.release,
    creator: model.creator,
    isOpenWeights: model.isOpenWeights,
    releaseDate: model.releaseDate,
    frontierCode20: model.frontierCode20,
    terminalBench40: model.terminalBench40,
    terminalBench41: model.terminalBench41 ?? null,
    omniscience: model.omniscience,
    outputSpeed: model.medianCanonicalAnswerOutputSpeed,
    cacheHitRate: model.cacheHitRate,
    evaluations: upgradeLegacyEvaluations(model),
  };
}

function upgradeLegacyEvaluations(model: LegacyRow): RowInput["evaluations"] {
  const evaluations: Record<string, RowInput["evaluations"][string]> = {};
  for (const [key, value] of Object.entries(model.canonicalEvalTokenCounts)) {
    evaluations[key] = {
      tokens: {
        input: value.input,
        answer: value.answer ?? 0,
        reasoning: value.reasoning ?? 0,
      },
      cost: upgradeLegacyCost(model, value),
    };
  }
  return evaluations;
}

function upgradeLegacyCost(model: LegacyRow, counts: LegacyTokens): EvaluationCost | null {
  const inputPrice = model.price1mInputTokens;
  const outputPrice = model.price1mOutputTokens;
  if (inputPrice === null || outputPrice === null) return null;
  if (counts.cacheableInput !== null && model.cacheHitRate === null) return null;
  const output = (((counts.reasoning ?? 0) + (counts.answer ?? 0)) * outputPrice) / 1e6;
  if (counts.cacheableInput === null) {
    return {
      nonCacheInput: (counts.input * inputPrice) / 1e6,
      cacheRead: 0,
      cacheWrite: 0,
      output,
    };
  }
  const readTokens = counts.cacheableInput * (model.cacheHitRate ?? 0);
  const restTokens = counts.input - readTokens;
  return {
    nonCacheInput: 0,
    cacheRead: (readTokens * (model.cacheHitPrice ?? inputPrice)) / 1e6,
    cacheWrite: (restTokens * (model.cacheWritePrice ?? inputPrice)) / 1e6,
    output,
  };
}

export function activeTerminalBenchKey(
  evaluations: Methodology["evaluations"],
): "terminalBench40" | "terminalBench41" {
  const hasTerminalBench40 = evaluations.terminalBench40 !== undefined;
  const hasTerminalBench41 = evaluations.terminalBench41 !== undefined;
  if (hasTerminalBench40 === hasTerminalBench41) {
    throw new Error("Methodology must contain exactly one Terminal-Bench evaluation");
  }
  return hasTerminalBench41 ? "terminalBench41" : "terminalBench40";
}
