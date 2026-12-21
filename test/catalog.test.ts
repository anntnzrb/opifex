import { expect, test } from "bun:test";
import { parseMethodology, methodologySourceUrl } from "#src/source/methodology.ts";
import { decodeMethodology, decodeSnapshot } from "#src/source/schema.ts";
import { indexWeight, tasks } from "#src/core/units.ts";

const methodologyHtml = await Bun.file("test/fixtures/aa-methodology-table.html").text();
const fixtureMethodology = parseMethodology(methodologyHtml, {
  url: methodologySourceUrl,
  fetched_at: "2026-10-28T16:00:00Z",
  sha256: "fixture",
});
test("decodes legacy snapshots into evaluation costs", async () => {
  const raw: unknown = await Bun.file("test/fixtures/aa-snapshot-2026-10-28.json").json();
  const snapshot = decodeSnapshot(raw);
  expect(snapshot.rows).toHaveLength(77);
  const opus = snapshot.rows.find((row) => row.slug === "claude-opus-5-5");
  expect(opus?.outputSpeed).toBeCloseTo(153.023224706091, 8);
  expect(opus?.evaluations["frontierCode20"]?.cost?.output).toBeCloseTo(527.99114, 8);
});

test("rejects duplicate models and invalid benchmark scores", async () => {
  const snapshot = decodeSnapshot(
    await Bun.file("test/fixtures/aa-snapshot-2026-10-28.json").json(),
  );
  const first = snapshot.rows[0];
  if (!first) throw new Error("Fixture is empty");
  expect(() => decodeSnapshot({ ...snapshot, rows: [first, first] })).toThrow(
    "duplicate model slug",
  );
  expect(() => decodeSnapshot({ ...snapshot, rows: [{ ...first, frontierCode20: 2 }] })).toThrow(
    "Invalid benchmark score",
  );
  expect(() => decodeSnapshot({ ...snapshot, rows: [{ ...first, cacheHitRate: 1.5 }] })).toThrow(
    "Invalid speed or cache rate",
  );
});

test("rejects evaluation data with no data for the active Terminal-Bench version", async () => {
  const snapshot = decodeSnapshot(
    await Bun.file("test/fixtures/aa-snapshot-2026-10-28.json").json(),
  );
  const terminalBench40 = snapshot.methodology.evaluations.terminalBench40;
  if (!terminalBench40) throw new Error("Snapshot fixture has no Terminal-Bench methodology");
  const evaluations = {
    ...snapshot.methodology.evaluations,
    terminalBench41: terminalBench40,
  };
  delete evaluations.terminalBench40;
  const methodology = { ...snapshot.methodology, evaluations };
  const withoutScoresOrCounts = snapshot.rows.map((row) => ({
    ...row,
    terminalBench41: null,
  }));
  expect(() => decodeSnapshot({ ...snapshot, methodology, rows: withoutScoresOrCounts })).toThrow(
    "no scores for the active Terminal-Bench evaluation",
  );
  const withoutCounts = snapshot.rows.map((row) => ({
    ...row,
    terminalBench41: 0.5,
  }));
  expect(() => decodeSnapshot({ ...snapshot, methodology, rows: withoutCounts })).toThrow(
    "no token counts for the active Terminal-Bench evaluation",
  );
});

test("parses all nine task counts and weights from AA methodology", async () => {
  const bytes = await Bun.file("test/fixtures/aa-methodology-table.html").arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const parsed = parseMethodology(methodologyHtml, {
    url: methodologySourceUrl,
    fetched_at: "2026-10-28T16:00:00Z",
    sha256: Buffer.from(digest).toString("hex"),
  });
  expect(parsed.evaluations.frontierCode20).toEqual({
    taskCount: tasks.make(132),
    indexWeight: indexWeight.make(15),
  });
  expect(parsed.evaluations.terminalBench40).toEqual({
    taskCount: tasks.make(66),
    indexWeight: indexWeight.make(10),
  });
  expect(parsed.evaluations.omniscience).toEqual({
    taskCount: tasks.make(3000),
    indexWeight: indexWeight.make(15),
  });
  expect(Object.keys(parsed.evaluations)).toHaveLength(9);
  expect(
    Object.values(parsed.evaluations).reduce((sum, evaluation) => sum + evaluation.indexWeight, 0),
  ).toBe(100);
  expect(parsed.source.sha256).toBe(Buffer.from(digest).toString("hex"));
});

test("parses the renamed FrontierCode-AA 2.0 methodology without changing its data", () => {
  const renamed = methodologyHtml.replace("FrontierCode 2.0", "FrontierCode-AA 2.0");
  expect(parseMethodology(renamed, fixtureMethodology.source)).toEqual(fixtureMethodology);
  const unknownVersion = methodologyHtml.replace("FrontierCode 2.0", "FrontierCode-AA 3.0");
  expect(() => parseMethodology(unknownVersion, fixtureMethodology.source)).toThrow(
    "missing evaluations",
  );
});

test("parses Terminal-Bench 4.1 as the current terminal benchmark", () => {
  const updated = methodologyHtml.replace("Terminal-Bench 4.0", "Terminal-Bench 4.1");
  const parsed = parseMethodology(updated, fixtureMethodology.source);
  expect(parsed.evaluations).toMatchObject({
    terminalBench41: { taskCount: 66, indexWeight: 10 },
  });
  expect(parsed.evaluations).not.toHaveProperty("terminalBench40");
  expect(Object.keys(parsed.evaluations)).toHaveLength(9);
  const unknownVersion = updated.replace("Terminal-Bench 4.1", "Terminal-Bench 4.2");
  expect(() => parseMethodology(unknownVersion, fixtureMethodology.source)).toThrow(
    "missing evaluations",
  );
});

test("parses the AutomationBench 1.5 and GDP.pdf v1.1 renames and FrontierPhysics replacing CritPt", () => {
  const updated = methodologyHtml
    .replace("AutomationBench-AA", "AutomationBench-AA 1.5")
    .replace("657 tasks", "100 tasks")
    .replace("GDP.pdf", "GDP.pdf v1.1")
    .replace("CritPt v2 (Hard Subset)", "FrontierPhysics")
    .replace("40 (hard subset of 70)", "54");
  const parsed = parseMethodology(updated, fixtureMethodology.source);
  expect(parsed.evaluations).toMatchObject({
    automationBench: { taskCount: 100, indexWeight: 5 },
    gdpPdf: { taskCount: 100, indexWeight: 5 },
    frontierPhysics: { taskCount: 54, indexWeight: 10 },
  });
  expect(parsed.evaluations).not.toHaveProperty("critptAgenticHard");
  expect(Object.keys(parsed.evaluations)).toHaveLength(9);
  const prefixed = updated.replace("AutomationBench-AA 1.5", "AutomationBench-AA v1.5");
  expect(parseMethodology(prefixed, fixtureMethodology.source)).toEqual(parsed);
  const unknownReplacement = updated.replace("FrontierPhysics", "FrontierChemistry");
  expect(() => parseMethodology(unknownReplacement, fixtureMethodology.source)).toThrow("sum to");
});

test("fails closed when AA methodology rows or weighting drift", () => {
  const missing = methodologyHtml.replace("FrontierCode 2.0", "FrontierCode X");
  expect(() => parseMethodology(missing, fixtureMethodology.source)).toThrow("missing evaluations");
  const invalid = methodologyHtml.replace("15%</td><td class=", "99%</td><td class=");
  expect(() => parseMethodology(invalid, fixtureMethodology.source)).toThrow("sum to");
});

test("accepts a zero index weight but rejects negative methodology weights", () => {
  const zeroWeight = {
    ...fixtureMethodology,
    evaluations: {
      ...fixtureMethodology.evaluations,
      briefcase: { taskCount: 91, indexWeight: 0 },
      automationBench: { taskCount: 657, indexWeight: 20 },
    },
  };
  expect(decodeMethodology(zeroWeight)).toMatchObject({
    evaluations: { briefcase: { taskCount: 91, indexWeight: 0 } },
  });
  expect(() =>
    decodeMethodology({
      ...zeroWeight,
      evaluations: {
        ...zeroWeight.evaluations,
        briefcase: { taskCount: 91, indexWeight: -1 },
        automationBench: { taskCount: 657, indexWeight: 21 },
      },
    }),
  ).toThrow("weights must be nonnegative");
});

const parse = (html: string) => parseMethodology(html, fixtureMethodology.source);

test("cosmetic label and table variations preserve methodology", () => {
  const baseline = parse(methodologyHtml.replace("AutomationBench-AA", "AutomationBench-AA 1.5"));
  for (const dash of ["-", "‐", "‑", "–"]) {
    for (const prefix of ["", "v", "V"]) {
      for (const gap of ["  ", "&nbsp;", "<br>"]) {
        const label = `AUTOMATIONBENCH${dash}aa${gap}<strong>${prefix}1.5</strong>`;
        expect(parse(methodologyHtml.replace("AutomationBench-AA", label))).toEqual(baseline);
      }
    }
  }
  const rows = methodologyHtml.match(/<tr\b[\s\S]*?<\/tr>/giu) ?? [];
  const reordered = [rows[0], ...rows.slice(1).toReversed()].join("");
  expect(parse(`<table>${reordered}</table>`)).toEqual(fixtureMethodology);
  // Swap Questions and Repeats in the header and every data row.
  const swapped = methodologyHtml.replaceAll(/<tr\b[\s\S]*?<\/tr>/giu, (row) => {
    const cells = row.match(/<t[dh]\b[\s\S]*?<\/t[dh]>/giu) ?? [];
    const pair = cells.slice(-7, -5);
    return row.replace(pair.join(""), pair.toReversed().join(""));
  });
  expect(swapped).not.toBe(methodologyHtml);
  expect(parse(swapped)).toEqual(fixtureMethodology);
});

test("rejects ambiguous counts, duplicate rows and unknown versions with diagnostics", () => {
  for (const count of ["657.5 tasks", "657–700 tasks", "6,5,7 tasks", "657 tasks plus 2", "0"]) {
    expect(() => parse(methodologyHtml.replace("657 tasks", count))).toThrow("invalid task count");
  }
  const duplicate = methodologyHtml.replace("GDP.pdf", "AutomationBench-AA V1.5");
  expect(() => parse(duplicate)).toThrow("duplicate evaluation");
  const changed = methodologyHtml.replace("AutomationBench-AA", "AutomationBench-AA v1.6");
  expect(() => parse(changed)).toThrow(
    /missing evaluations: automationBench.*AutomationBench-AA v1\.6/u,
  );
});
