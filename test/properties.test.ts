import { expect, test } from "bun:test";
import { elbow } from "#src/core/elbow.ts";
import { frontier, provenChain, type Level } from "#src/core/index.ts";
import { score, sigma, type Scores } from "#src/core/score.ts";
import { scorePoints, tasks, weight } from "#src/core/units.ts";

const runs = 500;

function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function levels(next: () => number): Level[] {
  const count = Math.floor(next() * 8);
  return Array.from({ length: count }, (_, index) => ({
    // Coarse grids create the equal-cost and equal-score ties the rules must resolve.
    cost: 10 ** Math.floor(next() * 4) * (1 + Math.floor(next() * 3)),
    score: Math.floor(next() * 12) * 5 - 10,
    effort: `level-${index}`,
    sigma: 0.25 + next() * 4,
  }));
}

function shuffled<T>(values: readonly T[], next: () => number): T[] {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index--) {
    const other = Math.floor(next() * (index + 1));
    const value = result[index];
    const swap = result[other];
    if (value === undefined || swap === undefined) throw new Error("Invalid shuffle index");
    result[index] = swap;
    result[other] = value;
  }
  return result;
}

function pairs<T>(values: readonly T[]): (readonly [T, T])[] {
  return values.slice(1).flatMap((value, index) => {
    const previous = values[index];
    return previous === undefined ? [] : [[previous, value] as const];
  });
}

test("frontier is the ordered set of non-dominated configurations", () => {
  const next = random(20261218);
  for (let run = 0; run < runs; run++) {
    const input = levels(next);
    const front = frontier(input);
    for (const [a, b] of pairs(front)) {
      expect(b.cost, "frontier cost order").toBeGreaterThan(a.cost);
      expect(b.score, "frontier score order").toBeGreaterThan(a.score);
    }
    for (const level of input) {
      const dominated = input.some(
        (other) =>
          (other.cost < level.cost && other.score >= level.score) ||
          (other.cost === level.cost && other.score > level.score),
      );
      expect(front.includes(level), `frontier membership for ${level.effort}`).toBe(
        !dominated && front.every((kept) => kept.cost !== level.cost || kept === level),
      );
    }
    expect(frontier(shuffled(input, next)).map(({ cost, score: value }) => [cost, value])).toEqual(
      front.map(({ cost, score: value }) => [cost, value]),
    );
  }
});

test("proven chain takes every first significant gain along the frontier", () => {
  const next = random(42);
  for (let run = 0; run < runs; run++) {
    const input = levels(next);
    const z = 1 + Math.floor(next() * 3);
    const front = frontier(input);
    const chain = provenChain(input, z);
    expect(chain[0], "chain starts at the cheapest frontier level").toBe(front[0]);
    for (const [a, b] of pairs(chain)) {
      expect(b.score - a.score, "chain step is significant").toBeGreaterThan(
        z * Math.hypot(a.sigma, b.sigma),
      );
      const skipped = front.slice(front.indexOf(a) + 1, front.indexOf(b));
      for (const level of skipped) {
        expect(level.score - a.score, "skipped level is not significant").toBeLessThanOrEqual(
          z * Math.hypot(a.sigma, level.sigma),
        );
      }
    }
    const last = chain.at(-1);
    if (last !== undefined) {
      for (const level of front.slice(front.indexOf(last) + 1)) {
        expect(level.score - last.score, "no significant gain after the chain").toBeLessThanOrEqual(
          z * Math.hypot(last.sigma, level.sigma),
        );
      }
    }
  }
});

test("elbow outcomes describe the frontier and chain they were computed from", () => {
  const next = random(7);
  for (let run = 0; run < runs; run++) {
    const input = levels(next);
    const result = elbow(input, 2);
    expect(result.front).toEqual(frontier(input));
    expect(result.chain).toEqual(provenChain(input, 2));
    if (result.kind === "insufficient") {
      expect(result.front.length, "insufficient frontier size").toBeLessThan(3);
    } else if (result.kind === "top") {
      expect(result.front.at(-1), "top level").toBe(result.top);
    } else {
      const index = result.front.indexOf(result.chosen);
      expect(index, "interior elbow").toBeGreaterThan(0);
      expect(index, "interior elbow").toBeLessThan(result.front.length - 1);
      expect(result.candidate.drop, "elbow slope drop").toBeGreaterThan(0);
      if (result.kind === "proven") {
        expect(result.candidate.drop, "proven drop").toBeGreaterThan(2 * result.candidate.sigma);
      }
    }
  }
});

test("frontier boundary ties keep only strict improvements", () => {
  expect(
    frontier([
      { cost: 2, score: 10, effort: "same-score", sigma: 1 },
      { cost: 1, score: 10, effort: "cheaper", sigma: 1 },
      { cost: 3, score: 9, effort: "lower", sigma: 1 },
      { cost: 3, score: 12, effort: "same-cost", sigma: 1 },
    ]).map((level) => level.effort),
  ).toEqual(["cheaper", "same-cost"]);
});

test("proven chain requires the gain to strictly exceed the threshold", () => {
  const threshold = 2 * Math.hypot(1, 1);
  for (const [gain, expected] of [
    [threshold, ["base"]],
    [threshold * 1.5, ["base", "step"]],
  ] as const) {
    const chain = provenChain([
      { cost: 1, score: 0, effort: "base", sigma: 1 },
      { cost: 2, score: gain, effort: "step", sigma: 1 },
    ]);
    expect(
      chain.map((level) => level.effort),
      `gain ${gain}`,
    ).toEqual([...expected]);
  }
});

interface ScoreInput {
  readonly fc: number;
  readonly tb: number;
  readonly om: number;
  readonly counts?: { readonly fc: number; readonly tb: number; readonly om: number };
  readonly das?: readonly [number, number, number];
  readonly coding?: readonly [number, number];
}

function point(input: ScoreInput): Scores {
  const counts = input.counts ?? { fc: 100, tb: 100, om: 10_000 };
  const das = input.das ?? [0.6, 0.2, 0.2];
  const coding = input.coding ?? [0.6, 0.4];
  return {
    fc: scorePoints.make(input.fc),
    tb: scorePoints.make(input.tb),
    om: scorePoints.make(input.om),
    scoring: {
      weights: {
        das: [weight.make(das[0]), weight.make(das[1]), weight.make(das[2])],
        coding: [weight.make(coding[0]), weight.make(coding[1])],
      },
      sampleCounts: {
        fc: tasks.make(counts.fc),
        tb: tasks.make(counts.tb),
        om: tasks.make(counts.om),
      },
    },
  };
}

test("standard errors match hand-computed anchor values", () => {
  // p = 0.5 over 100 tasks: √(0.25 / 100) = 0.05, i.e. 5 points.
  const half = point({ fc: 50, tb: 50, om: 0, counts: { fc: 100, tb: 25, om: 10_000 } });
  expect(sigma(half, "fc")).toBeCloseTo(5, 12);
  // p = 0.5 over 25 tasks: √(0.25 / 25) = 0.1, i.e. 10 points.
  expect(sigma(half, "tb")).toBeCloseTo(10, 12);
  // Coding: independent errors in quadrature, hypot(0.6 × 5, 0.4 × 10) = hypot(3, 4) = 5.
  expect(sigma(half, "coding")).toBeCloseTo(5, 12);
  // I = 0 over 10,000 questions: √(1 / 10,000) = 0.01, i.e. 1 point.
  // Opifex: hypot(0.6 × 5, 0.2 × 10, 0.2 × 1) = √13.04.
  expect(sigma(half, "das")).toBeCloseTo(Math.sqrt(13.04), 12);
  expect(score(half, "coding")).toBeCloseTo(50, 12);
  expect(score(point({ fc: 40, tb: 70, om: -20 }), "das")).toBeCloseTo(34, 12);
});

test("standard errors shrink with the square root of the task count", () => {
  const next = random(99);
  for (let run = 0; run < runs; run++) {
    const fc = 1 + next() * 98;
    const tb = 1 + next() * 98;
    const om = next() * 198 - 99;
    const base = {
      fc: 1 + Math.floor(next() * 400),
      tb: 1 + Math.floor(next() * 400),
      om: 1 + Math.floor(next() * 4000),
    };
    const small = point({ fc, tb, om, counts: base });
    const large = point({
      fc,
      tb,
      om,
      counts: { fc: base.fc * 4, tb: base.tb * 4, om: base.om * 4 },
    });
    for (const kind of ["fc", "tb", "coding", "das"] as const) {
      expect(sigma(large, kind), `${kind} σ at four times the tasks`).toBeCloseTo(
        (sigma(small, kind) ?? Number.NaN) / 2,
        9,
      );
    }
  }
});

test("standard errors are symmetric around even odds and largest there", () => {
  const next = random(5);
  for (let run = 0; run < runs; run++) {
    const value = next() * 100;
    const low = point({ fc: value, tb: value, om: value - 50 });
    const mirrored = point({ fc: 100 - value, tb: 100 - value, om: 50 - value });
    const even = point({ fc: 50, tb: 50, om: 0 });
    for (const kind of ["fc", "tb", "das"] as const) {
      expect(sigma(low, kind), `${kind} σ symmetry`).toBeCloseTo(
        sigma(mirrored, kind) ?? Number.NaN,
        9,
      );
      expect(sigma(low, kind), `${kind} σ maximum`).toBeLessThanOrEqual(
        (sigma(even, kind) ?? Number.NaN) + 1e-12,
      );
    }
  }
  expect(sigma(point({ fc: 0, tb: 100, om: 100 }), "das"), "certain outcomes have no noise").toBe(
    0,
  );
});

test("composite scores are convex combinations of their components", () => {
  const next = random(11);
  for (let run = 0; run < runs; run++) {
    const shares = [next() + 1e-3, next() + 1e-3, next() + 1e-3] as const;
    const total = shares[0] + shares[1] + shares[2];
    const coding = next();
    const input = point({
      fc: next() * 100,
      tb: next() * 100,
      om: next() * 200 - 100,
      das: [shares[0] / total, shares[1] / total, shares[2] / total],
      coding: [coding, 1 - coding],
    });
    const parts = [input.fc, input.tb ?? Number.NaN, input.om ?? Number.NaN];
    const das = score(input, "das") ?? Number.NaN;
    expect(das, "Opifex Score lower bound").toBeGreaterThanOrEqual(Math.min(...parts) - 1e-9);
    expect(das, "Opifex Score upper bound").toBeLessThanOrEqual(Math.max(...parts) + 1e-9);
    const codingScore = score(input, "coding") ?? Number.NaN;
    expect(codingScore, "coding lower bound").toBeGreaterThanOrEqual(
      Math.min(input.fc, input.tb ?? Number.NaN) - 1e-9,
    );
    expect(codingScore, "coding upper bound").toBeLessThanOrEqual(
      Math.max(input.fc, input.tb ?? Number.NaN) + 1e-9,
    );
    const quadrature = sigma(input, "coding") ?? Number.NaN;
    const fcTerm = coding * (sigma(input, "fc") ?? Number.NaN);
    const tbTerm = (1 - coding) * (sigma(input, "tb") ?? Number.NaN);
    expect(quadrature, "quadrature is at least the largest term").toBeGreaterThanOrEqual(
      Math.max(fcTerm, tbTerm) - 1e-9,
    );
    expect(quadrature, "quadrature is at most the plain sum").toBeLessThanOrEqual(
      fcTerm + tbTerm + 1e-9,
    );
  }
});
