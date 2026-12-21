import { assertCoverage, health } from "#src/source/population.ts";
import { expect, test } from "bun:test";
import { evaluationApiSlugs, makeSnapshot } from "#src/source/catalog.ts";
import { parseMethodology, methodologySourceUrl } from "#src/source/methodology.ts";
import { evaluationKeys, type EvaluationKey, type Methodology } from "#src/source/schema.ts";
import { dollars, passRate, tokens } from "#src/core/units.ts";

const methodologyHtml = await Bun.file("test/fixtures/aa-methodology-table.html").text();
const methodology41 = parseMethodology(
  methodologyHtml.replace("Terminal-Bench 4.0", "Terminal-Bench 4.1"),
  {
    url: methodologySourceUrl,
    fetched_at: "2026-10-28T16:00:00Z",
    sha256: "fixture",
  },
);
const source = { url: "https://example.com", fetched_at: "2026-01-01", data_sha256: "x" };

function apiRow(
  id: string,
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    id,
    slug: "model-release",
    name: "Model (Max)",
    shortName: "Model (max)",
    suffix: "Max",
    releaseDate: "2026-01-01",
    deprecated: false,
    chartDefaultSelected: true,
    isReasoning: true,
    effort: { slug: "max", label: "max", level: 60 },
    isOpenWeights: false,
    creator: { name: "Test", color: "#000000" },
    intelligenceIndex: 50,
    release: { slug: "model-release", name: "Model" },
    score: 0.5,
    tokenCounts: {
      inputTokens: 1000,
      answerTokens: 132 * 80,
      reasoningTokens: 132 * 20,
      outputTokens: 132 * 100,
    },
    evalCost: {
      total: 3,
      input: 1,
      nonCacheInput: 0.2,
      cacheRead: 0.3,
      cacheWrite: 0.5,
      output: 2,
      reasoning: 1.5,
      answer: 0.5,
    },
    evalTimePerTask: 4,
    ...overrides,
  };
}

function payloads(
  methodology: Methodology,
  rows: Partial<Record<EvaluationKey, readonly unknown[]>> = {},
): Partial<Record<EvaluationKey, unknown>> {
  const result: Partial<Record<EvaluationKey, unknown>> = {};
  for (const key of evaluationKeys) {
    if (methodology.evaluations[key]) result[key] = rows[key] ?? [];
  }
  return result;
}

test("builds a snapshot from AA evaluation API payloads", () => {
  const id = "configuration-id";
  const snapshot = makeSnapshot(
    payloads(methodology41, {
      frontierCode20: [apiRow(id)],
      terminalBench41: [apiRow(id, { score: 0.6 })],
      omniscience: [apiRow(id, { score: 40 })],
      briefcase: [apiRow(id, { cacheHitRate: 0.9 })],
    }),
    source,
    methodology41,
  );
  expect(snapshot.rows).toHaveLength(1);
  expect(snapshot.rows[0]).toMatchObject({
    slug: "model-release",
    frontierCode20: 0.5,
    terminalBench41: 0.6,
    omniscience: 40,
    outputSpeed: 25,
    cacheHitRate: 0.9,
  });
  expect(snapshot.rows[0]?.evaluations["frontierCode20"]).toEqual({
    tokens: {
      input: tokens.make(1000),
      answer: tokens.make(132 * 80),
      reasoning: tokens.make(132 * 20),
    },
    cost: {
      nonCacheInput: dollars.make(0.2),
      cacheRead: dollars.make(0.3),
      cacheWrite: dollars.make(0.5),
      output: dollars.make(2),
    },
  });
});

test("joins repeated release slugs by configuration id", () => {
  const high = {
    effort: { slug: "high", label: "high", level: 40 },
    suffix: "High",
    name: "Model (High)",
    shortName: "Model (high)",
  };
  const snapshot = makeSnapshot(
    payloads(methodology41, {
      frontierCode20: [
        apiRow("max-id"),
        apiRow("high-id", { ...high, slug: "aa-high-configuration", score: 0.4 }),
      ],
      terminalBench41: [apiRow("max-id", { score: 0.6 }), apiRow("high-id", { score: 0.7 })],
    }),
    source,
    methodology41,
  );
  expect(snapshot.rows.map((row) => row.slug)).toEqual(["model-release", "aa-high-configuration"]);
  expect(snapshot.rows.map((row) => row.terminalBench41)).toEqual([
    passRate.make(0.6),
    passRate.make(0.7),
  ]);
});

test("keeps a missing evaluation cost missing", () => {
  const row = apiRow("configuration-id");
  delete row["evalCost"];
  const snapshot = makeSnapshot(
    payloads(methodology41, {
      frontierCode20: [row],
      terminalBench41: [apiRow("configuration-id")],
    }),
    source,
    methodology41,
  );
  expect(snapshot.rows[0]?.evaluations["frontierCode20"]?.cost).toBeNull();
  expect(snapshot.rows[0]?.evaluations["frontierCode20"]?.tokens.input).toBe(tokens.make(1000));
});

test("uses the CritPt hard subset endpoint", () => {
  expect(evaluationApiSlugs.critptAgenticHard).toBe("critpt-v2-hard");
});

test("rejects malformed evaluation rows", () => {
  expect(() =>
    makeSnapshot(
      payloads(methodology41, { frontierCode20: [{ score: 0.5 }] }),
      source,
      methodology41,
    ),
  ).toThrow();
  expect(() =>
    makeSnapshot(
      payloads(methodology41, {
        frontierCode20: [apiRow("configuration-id", { score: "broken" })],
      }),
      source,
      methodology41,
    ),
  ).toThrow();
});

test("rejects negative evaluation token counts", () => {
  const bad = apiRow("configuration-id", {
    tokenCounts: { inputTokens: -1, answerTokens: 1, reasoningTokens: 1, outputTokens: 2 },
  });
  expect(() =>
    makeSnapshot(
      payloads(methodology41, {
        frontierCode20: [bad],
        terminalBench41: [apiRow("configuration-id")],
      }),
      source,
      methodology41,
    ),
  ).toThrow("Invalid token counts");
});

test("rejects incomplete payloads and detects a broken score join with all FrontierCode rows intact", () => {
  const data = payloads(methodology41, {
    frontierCode20: [apiRow("one"), apiRow("two", { slug: "another" })],
    terminalBench41: [apiRow("one"), apiRow("two")],
    omniscience: [apiRow("one"), apiRow("two")],
  });
  const previous = health(makeSnapshot(data, source, methodology41));
  const current = health(
    makeSnapshot(
      { ...data, omniscience: [apiRow("one"), apiRow("unmatched")] },
      source,
      methodology41,
    ),
  );
  expect(() => {
    assertCoverage(current, previous, 0.5);
  }).toThrow("Omniscience score");
  const { omniscience: _missing, ...partial } = data;
  expect(() => makeSnapshot(partial, source, methodology41)).toThrow("missing: omniscience");
});
