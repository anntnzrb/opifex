import { expect, test } from "bun:test";
import { elbow } from "#src/core/elbow.ts";
import { frontier, provenChain, type Level } from "#src/core/index.ts";

const levels = [
  { cost: 1, score: 10, effort: "low", sigma: 1 },
  { cost: 2, score: 11, effort: "medium", sigma: 1 },
  { cost: 3, score: 14, effort: "high", sigma: 1 },
  { cost: 4, score: 13, effort: "max", sigma: 1 },
];

test("frontier excludes dominated points and orders by cost", () => {
  expect(frontier(levels.toReversed()).map((level) => level.effort)).toEqual([
    "low",
    "medium",
    "high",
  ]);
});

test("proven chain skips uncertain gains and handles empty input", () => {
  expect(provenChain(levels).map((level) => level.effort)).toEqual(["low", "high"]);
  expect(provenChain([])).toEqual([]);
});

test("elbow detects a clear diminishing return", () => {
  const result = elbow([
    { cost: 1, score: 0, effort: "low", sigma: 0.01 },
    { cost: 10, score: 10, effort: "medium", sigma: 0.01 },
    { cost: 100, score: 11, effort: "high", sigma: 0.01 },
  ]);
  expect(result.kind).toBe("proven");
  if (result.kind !== "proven") throw new Error("expected a proven elbow");
  expect(result.chosen.effort).toBe("medium");
  expect(result.candidate.index).toBe(1);
  expect(result.chain.map((point) => point.effort)).toEqual(["low", "medium", "high"]);
});

test("elbow with an empty or single-point frontier is insufficient", () => {
  const empty = elbow([]);
  expect(empty.kind).toBe("insufficient");
  if (empty.kind !== "insufficient") throw new Error("expected insufficient");
  expect(empty.reason).toBe("pair");
  expect(empty.front).toEqual([]);
  expect(empty.chain).toEqual([]);
  const single = elbow([{ cost: 1, score: 10, effort: "only", sigma: 1 }]);
  expect(single.kind).toBe("insufficient");
  if (single.kind !== "insufficient") throw new Error("expected insufficient");
  expect(single.reason).toBe("single");
  expect(single.front.map((level) => level.effort)).toEqual(["only"]);
});

test("elbow with only two non-dominated configurations is insufficient", () => {
  const result = elbow([
    { cost: 1, score: 0, effort: "low", sigma: 0.01 },
    { cost: 10, score: 10, effort: "high", sigma: 0.01 },
    { cost: 10, score: 4, effort: "dominated", sigma: 0.01 },
  ]);
  expect(result.kind).toBe("insufficient");
  if (result.kind !== "insufficient") throw new Error("expected insufficient");
  expect(result.reason).toBe("pair");
  expect(result.front.map((level) => level.effort)).toEqual(["low", "high"]);
});

test("elbow picks the top level when the curve keeps getting steeper", () => {
  const result = elbow([
    { cost: 1, score: 0, effort: "low", sigma: 0.01 },
    { cost: 10, score: 10, effort: "medium", sigma: 0.01 },
    { cost: 100, score: 30, effort: "high", sigma: 0.01 },
  ]);
  expect(result.kind).toBe("top");
  if (result.kind !== "top") throw new Error("expected top");
  expect(result.top.effort).toBe("high");
  expect(result.top.score).toBe(30);
  expect(result.front).toHaveLength(3);
});

test("elbow is possible when the only slope drop is within noise", () => {
  const result = elbow([
    { cost: 1, score: 0, effort: "low", sigma: 2 },
    { cost: 10, score: 10, effort: "medium", sigma: 2 },
    { cost: 100, score: 11, effort: "high", sigma: 2 },
  ]);
  expect(result.kind).toBe("possible");
  if (result.kind !== "possible") throw new Error("expected possible");
  expect(result.chosen.effort).toBe("medium");
  expect(result.clear).toBe(false);
  expect(result.candidate.drop).toBeLessThanOrEqual(2 * result.candidate.sigma);
  expect(result.ties).toEqual([]);
});

test("elbow is a region when candidates are statistically tied", () => {
  const result = elbow([
    { cost: 1, score: 0, effort: "a", sigma: 1 },
    { cost: 10, score: 10, effort: "b", sigma: 1 },
    { cost: 100, score: 10.5, effort: "c", sigma: 1 },
    { cost: 1000, score: 19.5, effort: "d", sigma: 1 },
    { cost: 10000, score: 20, effort: "e", sigma: 1 },
  ]);
  expect(result.kind).toBe("region");
  if (result.kind !== "region") throw new Error("expected region");
  expect(result.chosen.effort).toBe("b");
  expect(result.clear).toBe(true);
  expect(result.candidate.drop).toBeGreaterThan(2 * result.candidate.sigma);
  expect(result.ties.map((level) => level.effort)).toEqual(["d"]);
});

test("a region does not arise when the runner-up drop is clearly smaller", () => {
  const inputs: Level[] = [
    { cost: 1, score: 0, effort: "a", sigma: 0.01 },
    { cost: 10, score: 10, effort: "b", sigma: 0.01 },
    { cost: 100, score: 10.5, effort: "c", sigma: 0.01 },
    { cost: 1000, score: 19.5, effort: "d", sigma: 0.01 },
    { cost: 10000, score: 20, effort: "e", sigma: 0.01 },
  ];
  const result = elbow(inputs);
  expect(result.kind).toBe("proven");
  if (result.kind !== "proven") throw new Error("expected proven");
  expect(result.chosen.effort).toBe("b");
  expect(result.candidate.drop).toBeGreaterThan(2 * result.candidate.sigma);
});
