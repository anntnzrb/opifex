import { expect, test } from "bun:test";
import { Predicate } from "effect";
import { points } from "#src/core/points.ts";
import { score } from "#src/core/score.ts";
import { decodeSnapshot } from "#src/source/schema.ts";
import { tasks, weight } from "#src/core/units.ts";

test("published snapshot yields the expected Opus cost and output tokens", async () => {
  const snapshot = decodeSnapshot(
    await Bun.file("test/fixtures/aa-snapshot-2026-10-28.json").json(),
  );
  const result = points(snapshot);
  const opus = result.find((point) => point.id === "claude-opus-5-5");
  expect(result.length).toBe(73);
  expect(opus?.m.idx?.cb.reduce((a, b) => a + b, 0)).toBeCloseTo(10.04, 2);
  expect(opus?.m.idx?.ot).toBeCloseTo(173312.64, 2);
  expect(opus?.scoring.weights.das).toEqual([weight.make(0.6), weight.make(0.2), weight.make(0.2)]);
  expect(opus?.scoring.weights.coding).toEqual([weight.make(0.6), weight.make(0.4)]);
  expect(opus?.scoring.sampleCounts).toEqual({
    fc: tasks.make(132),
    tb: tasks.make(66),
    om: tasks.make(3000),
  });
});

test("uses Terminal-Bench 4.1 when the methodology selects it", async () => {
  const snapshot = decodeSnapshot(
    await Bun.file("test/fixtures/aa-snapshot-2026-10-28.json").json(),
  );
  const first = snapshot.rows[0];
  const terminalBench40 = snapshot.methodology.evaluations.terminalBench40;
  if (!first || !terminalBench40) throw new Error("Snapshot fixture is empty");
  const evaluations = {
    ...snapshot.methodology.evaluations,
    terminalBench41: terminalBench40,
  };
  delete evaluations.terminalBench40;
  const point = points(
    decodeSnapshot({
      ...snapshot,
      methodology: { ...snapshot.methodology, evaluations },
      rows: [
        {
          ...first,
          terminalBench40: 0.1,
          terminalBench41: 0.6,
          evaluations: {
            ...first.evaluations,
            terminalBench41: {
              tokens: { input: 66, answer: 66, reasoning: 0 },
              cost: { nonCacheInput: 66, cacheRead: 0, cacheWrite: 0, output: 66 },
            },
          },
        },
      ],
    }),
  )[0];
  expect(point?.tb).toBeCloseTo(60, 10);
  expect(point?.m.tb?.ot).toBeCloseTo(1, 10);
  expect(point?.m.coding).not.toBeNull();
  expect(point?.scoring.sampleCounts.tb).toBe(tasks.make(66));
});

test("all model elbow results match the reviewed baseline", async () => {
  const { elbowTable } = await import("#src/core/table.ts");
  const snapshot = decodeSnapshot(
    await Bun.file("test/fixtures/aa-snapshot-2026-10-28.json").json(),
  );
  expect(elbowTable(legacyPoints(points(snapshot)))).toBe(
    await Bun.file("test/fixtures/elbow-table.txt").text(),
  );
});

test("all plotted values match the reviewed baseline", async () => {
  const snapshot = decodeSnapshot(
    await Bun.file("test/fixtures/aa-snapshot-2026-10-28.json").json(),
  );
  const expected = (await Bun.file("test/fixtures/points.jsonl").text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as unknown);
  const actual = legacyPoints(points(snapshot));
  expect(actual.length).toBe(expected.length);
  for (const [index, point] of actual.entries()) {
    const reference = expected[index];
    compareValues(reference, point);
  }
});

function compareValues(expected: unknown, actual: unknown): void {
  if (typeof expected === "number" && typeof actual === "number") {
    expect(Math.abs(expected - actual)).toBeLessThan(1e-8);
    return;
  }
  if (Array.isArray(expected) && Array.isArray(actual)) {
    expect(actual.length).toBe(expected.length);
    for (const [index, value] of expected.entries()) compareValues(value, actual[index]);
    return;
  }
  if (Predicate.isObject(expected) && Predicate.isObject(actual)) {
    const actualKeys = Object.keys(actual);
    for (const key of Object.keys(expected)) {
      expect(actualKeys).toContain(key);
      compareValues(expected[key], actual[key]);
    }
    return;
  }
  expect(actual).toEqual(expected);
}

function legacyPoints(input: Readonly<ReturnType<typeof points>>): ReturnType<typeof points> {
  return input.map((point) => ({
    ...point,
    scoring: {
      ...point.scoring,
      weights: {
        ...point.scoring.weights,
        das: [weight.make(0.375), weight.make(0.25), weight.make(0.375)],
      },
    },
  }));
}

test("Opifex Score applies local 60 / 20 / 20 weights", async () => {
  const snapshot = decodeSnapshot(
    await Bun.file("test/fixtures/aa-snapshot-2026-10-28.json").json(),
  );
  const point = points(snapshot).find((item) => item.n === "Claude Haiku 5.5 (xhigh)");
  expect(point).toBeDefined();
  if (!point) throw new Error("Haiku configuration missing");
  expect(score(point, "das")).toBeCloseTo(25.36, 1);
});

test("task counts and coding weights flow from snapshot methodology", async () => {
  const snapshot = decodeSnapshot(
    await Bun.file("test/fixtures/aa-snapshot-2026-10-28.json").json(),
  );
  const baseline = points(snapshot).find((point) => point.id === "claude-opus-5-5");
  const revised = {
    ...snapshot,
    methodology: {
      ...snapshot.methodology,
      evaluations: {
        ...snapshot.methodology.evaluations,
        frontierCode20: { taskCount: 264, indexWeight: 20 },
        hleDiamond: { ...snapshot.methodology.evaluations.hleDiamond, indexWeight: 5 },
      },
    },
  };
  const recalculated = points(decodeSnapshot(revised)).find(
    (point) => point.id === "claude-opus-5-5",
  );
  expect(recalculated?.scoring.sampleCounts.fc).toBe(tasks.make(264));
  expect(recalculated?.scoring.weights.coding[0]).toBeCloseTo(2 / 3, 10);
  expect(recalculated?.fc).toBe(baseline?.fc);
  expect(recalculated?.m.fc?.ot).toBeCloseTo((baseline?.m.fc?.ot ?? 0) / 2, 8);
  expect(recalculated?.scoring.weights.das).toEqual([
    weight.make(0.6),
    weight.make(0.2),
    weight.make(0.2),
  ]);
});
