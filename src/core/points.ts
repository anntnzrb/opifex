import type { Row, Snapshot } from "#src/source/schema.ts";
import { activeTerminalBenchKey, evaluationKeys } from "#src/source/schema.ts";
import { rules } from "./rules.ts";
import { dollars, scorePoints, tokens, weight, type indexWeight, type tasks } from "./units.ts";

type Evaluation = (typeof evaluationKeys)[number];
type Evaluations = Snapshot["methodology"]["evaluations"];
type Dollars = typeof dollars.Type;
type IndexWeight = typeof indexWeight.Type;
interface Metrics {
  readonly cb: readonly [Dollars, Dollars, Dollars];
  readonly ot: typeof tokens.Type;
  readonly rt: typeof tokens.Type;
}

function perTask(row: Row, key: Evaluation, count: typeof tasks.Type): Metrics | null {
  const evaluation = row.evaluations[key];
  if (!evaluation?.cost) return null;
  const output = evaluation.tokens.reasoning + evaluation.tokens.answer;
  return {
    cb: [
      dollars.make(evaluation.cost.cacheRead / count),
      dollars.make((evaluation.cost.cacheWrite + evaluation.cost.nonCacheInput) / count),
      dollars.make(evaluation.cost.output / count),
    ],
    ot: tokens.make(output / count),
    rt: tokens.make(evaluation.tokens.reasoning / count),
  };
}

function combine(parts: readonly (readonly [IndexWeight, Metrics | null])[]): Metrics | null {
  if (parts.some((part) => part[1] === null)) return null;
  const total = parts.reduce((sum, part) => sum + part[0], 0);
  const weighted = (get: (metrics: Metrics) => number): number =>
    parts.reduce((sum, [share, metrics]) => sum + (metrics ? share * get(metrics) : 0), 0) / total;
  return {
    cb: [
      dollars.make(weighted((m) => m.cb[0])),
      dollars.make(weighted((m) => m.cb[1])),
      dollars.make(weighted((m) => m.cb[2])),
    ],
    ot: tokens.make(weighted((m) => m.ot)),
    rt: tokens.make(weighted((m) => m.rt)),
  };
}

function terminalBenchEvaluation(evaluations: Evaluations) {
  const key = activeTerminalBenchKey(evaluations);
  const data = evaluations[key];
  if (data === undefined) throw new Error("Snapshot methodology has no Terminal-Bench evaluation");
  return { key, data } as const;
}

function resolveEvaluation(evaluations: Evaluations, key: "frontierCode20" | "terminalBench") {
  if (key === "terminalBench") return terminalBenchEvaluation(evaluations);
  return { key, data: evaluations.frontierCode20 } as const;
}

function metricsFor(row: Row, methodology: Snapshot["methodology"]) {
  const evaluations = methodology.evaluations;
  const terminalBench = terminalBenchEvaluation(evaluations);
  const fc = perTask(row, "frontierCode20", evaluations.frontierCode20.taskCount);
  const tb = perTask(row, terminalBench.key, terminalBench.data.taskCount);
  const index = evaluationKeys.flatMap((key) => {
    const evaluation = evaluations[key];
    return evaluation === undefined
      ? []
      : [[evaluation.indexWeight, perTask(row, key, evaluation.taskCount)] as const];
  });
  const firstCoding = resolveEvaluation(evaluations, rules.scores.coding[0]);
  const secondCoding = resolveEvaluation(evaluations, rules.scores.coding[1]);
  const codingWeights = normalizedWeights2(
    firstCoding.data.indexWeight,
    secondCoding.data.indexWeight,
  );
  return {
    metrics: {
      fc,
      tb,
      coding: combine([
        [firstCoding.data.indexWeight, perTask(row, firstCoding.key, firstCoding.data.taskCount)],
        [
          secondCoding.data.indexWeight,
          perTask(row, secondCoding.key, secondCoding.data.taskCount),
        ],
      ]),
      idx: combine(index),
    },
    scoring: {
      weights: { das: rules.dasWeights, coding: codingWeights },
      sampleCounts: {
        fc: evaluations.frontierCode20.taskCount,
        tb: terminalBench.data.taskCount,
        om: evaluations.omniscience.taskCount,
      },
    },
    terminalBenchKey: terminalBench.key,
  } as const;
}

function createPoint(row: Row, methodology: Snapshot["methodology"]) {
  const { metrics, scoring, terminalBenchKey } = metricsFor(row, methodology);
  const terminalBenchScore = row[terminalBenchKey] ?? null;
  if (!metrics.fc || metrics.fc.cb.reduce((a, b) => a + b, 0) <= 0) return null;
  const effort = /\(([^)]*)\)\s*$/u.exec(row.shortName)?.[1]?.replace(" with fallback", "") ?? "";
  const allowed = ["non-reasoning", "low", "medium", "high", "xhigh", "max"];
  return {
    id: row.slug,
    n: row.shortName,
    r: row.release.name,
    e: allowed.includes(effort) ? effort : "",
    c: row.creator.name,
    col: row.creator.color,
    o: row.isOpenWeights,
    rd: row.releaseDate,
    fc: scorePoints.make(row.frontierCode20 * 100),
    tb: terminalBenchScore === null ? null : scorePoints.make(terminalBenchScore * 100),
    om: row.omniscience,
    scoring,
    sp:
      row.outputSpeed !== null && row.outputSpeed !== 0
        ? Math.round(row.outputSpeed * 10) / 10
        : null,
    ch: row.cacheHitRate === null ? null : Math.round(row.cacheHitRate * 1000) / 1000,
    m: metrics,
  } as const;
}

export function points(snapshot: Snapshot) {
  return snapshot.rows.flatMap((row) => {
    const point = createPoint(row, snapshot.methodology);
    return point === null ? [] : [point];
  });
}

function normalizedWeights2(a: IndexWeight, b: IndexWeight) {
  const total = a + b;
  if (total <= 0) throw new Error("Score components have no methodology weight");
  return [weight.make(a / total), weight.make(b / total)] as const;
}
