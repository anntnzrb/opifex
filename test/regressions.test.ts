import { expect, test } from "bun:test";
import { elbow } from "#src/core/elbow.ts";
import { provenChain } from "#src/core/index.ts";
import { points } from "#src/core/points.ts";
import { elbowTable } from "#src/core/table.ts";
import { dollars, scorePoints } from "#src/core/units.ts";
import { decodeSnapshot } from "#src/source/schema.ts";

test("an equally steep later segment does not disqualify a candidate elbow", () => {
  const result = elbow([
    { cost: 1, score: 0, effort: "first", sigma: 0.01 },
    { cost: 10, score: 10, effort: "bend", sigma: 0.01 },
    { cost: 100, score: 11, effort: "third", sigma: 0.01 },
    { cost: 1000, score: 21, effort: "last", sigma: 0.01 },
  ]);
  expect(result.kind).toBe("proven");
  if (result.kind !== "proven") throw new Error("expected a proven elbow");
  expect(result.chosen.effort).toBe("bend");
});

test("gain significance uses full precision before display rounding", () => {
  const result = provenChain([
    { cost: 1, score: 10.04, effort: "low", sigma: 0.02 },
    { cost: 2, score: 10.09, effort: "high", sigma: 0.02 },
  ]);
  expect(result.map((value) => value.effort)).toEqual(["low"]);
});

test("missing benchmark tokens leave the coding cost unavailable, and zero costs cannot be plotted", async () => {
  const snapshot = decodeSnapshot(
    await Bun.file("test/fixtures/aa-snapshot-2026-10-28.json").json(),
  );
  const original = snapshot.rows[0];
  if (!original) throw new Error("Snapshot fixture is empty");
  const counts = { ...original.evaluations };
  delete counts["terminalBench40"];
  const partial = points({
    ...snapshot,
    rows: [{ ...original, evaluations: counts }],
  });
  expect(partial.length).toBe(1);
  expect(partial[0]?.m.coding).toBeNull();
  expect(partial[0]?.m.fc?.ot).toBeCloseTo(199996.64, 2);
  const zeroCosts = { ...original.evaluations };
  for (const [key, evaluation] of Object.entries(original.evaluations)) {
    zeroCosts[key] = {
      ...evaluation,
      cost:
        evaluation.cost === null
          ? null
          : {
              nonCacheInput: dollars.make(0),
              cacheRead: dollars.make(0),
              cacheWrite: dollars.make(0),
              output: dollars.make(0),
            },
    };
  }
  const free = points({
    ...snapshot,
    rows: [{ ...original, evaluations: zeroCosts }],
  });
  expect(free).toEqual([]);
});

test("the elbow table note column lists only real notes when outcomes differ by score", async () => {
  const base = points(
    decodeSnapshot(await Bun.file("test/fixtures/aa-snapshot-2026-10-28.json").json()),
  ).find((point) => point.m.coding !== null && point.om !== null);
  const coding = base?.m.coding;
  if (!base || !coding) throw new Error("Fixture has no fully scored configuration");
  // Costs 1, 10, 100, 1000. Coding steps are +4, +8, +16 per decade, so the Coding bucket keeps
  // getting steeper; Omniscience jumps at medium only, so the Opifex Score bends there.
  const shape = [
    ["low", 0, 10, 10, -60],
    ["medium", 1, 14, 14, 90],
    ["high", 2, 22, 22, 90],
    ["max", 3, 38, 38, 90],
  ] as const;
  const group: (typeof base)[] = [];
  for (const [effort, decade, fc, tb, om] of shape) {
    group.push({
      ...base,
      id: `synthetic-${effort}`,
      e: effort,
      fc: scorePoints.make(fc),
      tb: scorePoints.make(tb),
      om: scorePoints.make(om),
      m: {
        ...base.m,
        coding: {
          ...coding,
          cb: [dollars.make(10 ** decade), dollars.make(0), dollars.make(0)],
        },
      },
    });
  }
  const row = elbowTable(group).split("\n").at(-1) ?? "";
  expect(row, "Opifex Score bends").toContain("proven");
  expect(row, "note column").toEndWith(
    "| no real elbow: the curve keeps getting steeper up to the top level |",
  );
});
