import { Schema } from "effect";

const nullableNumber = Schema.NullOr(Schema.Finite);
const tokens = Schema.Struct({
  input: Schema.Finite,
  answer: Schema.Finite,
  reasoning: Schema.Finite,
});
const cost = Schema.Struct({
  nonCacheInput: Schema.Finite,
  cacheRead: Schema.Finite,
  cacheWrite: Schema.Finite,
  output: Schema.Finite,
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
const scores = {
  frontierCode20: Schema.Finite,
  terminalBench40: nullableNumber,
  terminalBench41: nullableNumber,
  omniscience: nullableNumber,
};
const row = Schema.Struct({
  ...identity,
  ...scores,
  outputSpeed: nullableNumber,
  cacheHitRate: nullableNumber,
  evaluations: Schema.Record(Schema.String, evaluationMetrics),
});
const legacyTokens = Schema.Struct({
  input: Schema.Finite,
  answer: nullableNumber,
  reasoning: nullableNumber,
  cacheableInput: nullableNumber,
});
const legacyRow = Schema.Struct({
  ...identity,
  ...scores,
  terminalBench41: Schema.optionalKey(nullableNumber),
  price1mInputTokens: nullableNumber,
  price1mOutputTokens: nullableNumber,
  cacheHitPrice: nullableNumber,
  cacheWritePrice: nullableNumber,
  cacheHitRate: nullableNumber,
  medianCanonicalAnswerOutputSpeed: nullableNumber,
  canonicalEvalTokenCounts: Schema.Record(Schema.String, legacyTokens),
});
const methodologyEvaluation = Schema.Struct({ taskCount: Schema.Int, indexWeight: Schema.Finite });
export const methodologySchema = Schema.Struct({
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
export const snapshotSchema = Schema.Struct({
  source: Schema.Struct({
    url: Schema.String,
    fetched_at: Schema.String,
    data_sha256: Schema.String,
  }),
  methodology: methodologySchema,
  rows: Schema.Array(row),
});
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
export type Row = typeof row.Type;
export type Methodology = typeof methodologySchema.Type;
type LegacySnapshot = typeof legacySnapshotSchema.Type;
type LegacyRow = typeof legacyRow.Type;
type LegacyTokens = typeof legacyTokens.Type;
type EvaluationCost = typeof cost.Type;

export function decodeSnapshot(input: unknown): Snapshot {
  if (Schema.is(legacySnapshotMarker)(input)) {
    return upgradeLegacySnapshot(Schema.decodeUnknownSync(legacySnapshotSchema)(input));
  }
  return Schema.decodeUnknownSync(snapshotSchema)(input);
}

function upgradeLegacySnapshot(snapshot: LegacySnapshot): Snapshot {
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

function upgradeLegacyRow(model: LegacyRow): Row {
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

function upgradeLegacyEvaluations(model: LegacyRow): Row["evaluations"] {
  const evaluations: Record<string, Row["evaluations"][string]> = {};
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

export function validateMethodology(value: Methodology): Methodology {
  const terminalBenchCount = [
    value.evaluations.terminalBench40,
    value.evaluations.terminalBench41,
  ].filter((evaluation) => evaluation !== undefined).length;
  if (terminalBenchCount !== 1) {
    throw new Error("Methodology must contain exactly one Terminal-Bench evaluation");
  }
  const evaluations = Object.values(value.evaluations).filter(
    (evaluation) => evaluation !== undefined,
  );
  if (evaluations.some((evaluation) => evaluation.taskCount <= 0 || evaluation.indexWeight < 0)) {
    throw new Error("Methodology task counts must be positive and weights must be nonnegative");
  }
  const weightTotal = evaluations.reduce((sum, evaluation) => sum + evaluation.indexWeight, 0);
  if (Math.abs(weightTotal - 100) > 0.001) {
    throw new Error(`Methodology evaluation weights sum to ${weightTotal}, expected 100`);
  }
  return value;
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

function validateRow(model: Row): void {
  if (
    model.frontierCode20 < 0 ||
    model.frontierCode20 > 1 ||
    (model.terminalBench40 !== null && (model.terminalBench40 < 0 || model.terminalBench40 > 1)) ||
    (model.terminalBench41 !== null && (model.terminalBench41 < 0 || model.terminalBench41 > 1)) ||
    (model.omniscience !== null && (model.omniscience < -100 || model.omniscience > 100))
  )
    throw new Error(`Invalid benchmark score: ${model.slug}`);
  if (
    (model.outputSpeed !== null && model.outputSpeed < 0) ||
    (model.cacheHitRate !== null && (model.cacheHitRate < 0 || model.cacheHitRate > 1))
  )
    throw new Error(`Invalid speed or cache rate: ${model.slug}`);
  for (const evaluation of Object.values(model.evaluations)) {
    if (
      evaluation.tokens.input < 0 ||
      evaluation.tokens.answer < 0 ||
      evaluation.tokens.reasoning < 0
    ) {
      throw new Error(`Invalid token counts: ${model.slug}`);
    }
    if (
      evaluation.cost !== null &&
      [
        evaluation.cost.nonCacheInput,
        evaluation.cost.cacheRead,
        evaluation.cost.cacheWrite,
        evaluation.cost.output,
      ].some((value) => value < 0)
    ) {
      throw new Error(`Invalid evaluation cost: ${model.slug}`);
    }
  }
}

export function validateSnapshot(snapshot: Snapshot): Snapshot {
  if (snapshot.rows.length === 0) throw new Error("Snapshot has no scored rows");
  validateMethodology(snapshot.methodology);
  const terminalBenchKey = activeTerminalBenchKey(snapshot.methodology.evaluations);
  const slugs = new Set<string>();
  for (const model of snapshot.rows) {
    if (!model.slug || slugs.has(model.slug))
      throw new Error(`Invalid or duplicate model slug: ${model.slug}`);
    slugs.add(model.slug);
    validateRow(model);
  }
  if (!snapshot.rows.some((model) => (model[terminalBenchKey] ?? null) !== null)) {
    throw new Error("Catalog has no scores for the active Terminal-Bench evaluation");
  }
  if (!snapshot.rows.some((model) => model.evaluations[terminalBenchKey])) {
    throw new Error("Catalog has no token counts for the active Terminal-Bench evaluation");
  }
  return snapshot;
}
