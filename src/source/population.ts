import { Schema } from "effect";
import { points } from "../core/points.ts";
import {
  activeTerminalBenchKey,
  evaluationKeys,
  methodologyEvaluationKeys,
  optionalEvaluationKeys,
  type Snapshot,
} from "./schema.ts";

export function assertMinimumScoredPopulation(
  current: number,
  previous: number,
  minimumRatio: number,
): void {
  if (current <= previous * minimumRatio) {
    throw new Error(
      `Scored population ${current} is at or below the ${(minimumRatio * 100).toFixed(0)}% minimum of ${previous} (${previous} in the last snapshot)`,
    );
  }
}

const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const positive = Schema.Int.check(Schema.isGreaterThan(0));
const healthSchema = Schema.Struct({
  scored: positive,
  plottable: positive,
  terminalBench: count,
  omniscience: count,
  costs: Schema.Record(Schema.String, count),
});
export type Health = typeof healthSchema.Type;

export function health(snapshot: Snapshot): Health {
  const { rows, methodology } = snapshot;
  const terminal = activeTerminalBenchKey(methodology.evaluations);
  const costs = Object.fromEntries(
    methodologyEvaluationKeys(methodology.evaluations).map((key) => [
      key === terminal ? "terminalBench" : key,
      rows.filter((row) => row.evaluations[key]?.cost).length,
    ]),
  );
  return {
    scored: rows.length,
    plottable: points(snapshot).length,
    terminalBench: rows.filter((row) => row[terminal] !== null).length,
    omniscience: rows.filter((row) => row.omniscience !== null).length,
    costs,
  };
}

export function decodeHealth(input: unknown): Health {
  const value = Schema.decodeUnknownSync(healthSchema)(input);
  for (const key of [
    "terminalBench",
    ...evaluationKeys.filter((k) => !optionalEvaluationKeys[k]),
  ]) {
    if (value.costs[key] === undefined) throw new Error(`Missing deployed cost count for ${key}`);
  }
  if (
    [value.plottable, value.terminalBench, value.omniscience, ...Object.values(value.costs)].some(
      (n) => n > value.scored,
    )
  )
    throw new Error("Deployed coverage exceeds scored population");
  return value;
}

export function assertCoverage(current: Health, previous: Health, ratio: number): void {
  assertMinimumScoredPopulation(current.scored, previous.scored, ratio);
  const check = (label: string, now: number, before: number) => {
    if (before > 0 && now <= before * ratio)
      throw new Error(
        `${label} coverage fell to ${now} from ${before} (must exceed ${ratio * 100}%)`,
      );
  };
  check("Plottable", current.plottable, previous.plottable);
  check("Terminal-Bench score", current.terminalBench, previous.terminalBench);
  check("Omniscience score", current.omniscience, previous.omniscience);
  for (const [key, now] of Object.entries(current.costs)) {
    check(`${key} cost`, now, previous.costs[key] ?? 0);
  }
}
