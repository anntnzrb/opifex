import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "bun:test";
import { deploymentVersion, shouldDeploy } from "#src/source/deployment.ts";
import { assertCoverage, decodeHealth, health } from "#src/source/population.ts";
import { decodeSnapshot } from "#src/source/schema.ts";
import { tasks } from "#src/core/units.ts";

const snapshot = decodeSnapshot(await Bun.file("test/fixtures/aa-snapshot-2026-10-28.json").json());
const baseline = health(snapshot);

test("coverage protects plotted rows even with an unchanged scored population", () => {
  const rows = snapshot.rows.map((row, i) => {
    if (i === 0) return row;
    const { frontierCode20: _removed, ...evaluations } = row.evaluations;
    return { ...row, evaluations };
  });
  const partial = health(decodeSnapshot({ ...snapshot, rows }));
  expect(partial.scored).toBe(baseline.scored);
  expect(partial.plottable).toBeLessThanOrEqual(1);
  expect(() => {
    assertCoverage(partial, baseline, 0.5);
  }).toThrow("Plottable");
});

test("validate deployed counts and enforce the threshold separately for scores and costs", () => {
  expect(decodeHealth(baseline)).toEqual(baseline);
  for (const invalid of [{ costs: {} }, { scored: 1 }, { plottable: -1 }, { omniscience: 2.5 }]) {
    expect(() => decodeHealth({ ...baseline, ...invalid })).toThrow();
  }
  for (const key of ["terminalBench", "omniscience"]) {
    expect(() => {
      assertCoverage({ ...baseline, [key]: 0 }, baseline, 0.5);
    }).toThrow("score");
  }
  const costs = { ...baseline.costs, briefcase: 37 };
  expect(() => {
    assertCoverage({ ...baseline, costs }, baseline, 0.5);
  }).toThrow("briefcase cost");
  expect(() => {
    assertCoverage({ ...baseline, costs: { ...costs, briefcase: 38 } }, baseline, 0.5);
  }).not.toThrow();
  expect(() => {
    assertCoverage({ ...baseline, scored: 39 }, { ...baseline, scored: 199 }, 0.5);
  }).toThrow("Scored population");
});

test("deployment version ignores source metadata and ordering but tracks chart inputs", () => {
  const version = deploymentVersion(snapshot);
  const { methodology, source } = snapshot;
  const rows = [];
  for (const row of snapshot.rows.toReversed()) {
    const evaluations = Object.fromEntries(Object.entries(row.evaluations).toReversed());
    rows.push({ ...row, evaluations });
  }
  expect(
    deploymentVersion({
      rows,
      source: { ...source, fetched_at: "later", data_sha256: "different" },
      methodology: { ...methodology, source: { ...methodology.source, sha256: "different" } },
    }),
  ).toBe(version);
  const evaluations = {
    ...methodology.evaluations,
    frontierCode20: { ...methodology.evaluations.frontierCode20, taskCount: tasks.make(999) },
  };
  expect(deploymentVersion({ ...snapshot, methodology: { ...methodology, evaluations } })).not.toBe(
    version,
  );
  expect(deploymentVersion({ ...snapshot, rows: rows.slice(1) })).not.toBe(version);
  expect(shouldDeploy("schedule", version, version)).toBe(false);
  expect(shouldDeploy("schedule", version, "older")).toBe(true);
  for (const event of ["push", "workflow_dispatch"])
    expect(shouldDeploy(event, version, version)).toBe(true);
});

test("Pages migrates legacy versions and requires a valid baseline even on unchanged schedules", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "opifex-pages-"));
  const run = (live: string, ...args: readonly string[]) =>
    Bun.spawnSync(
      [
        process.execPath,
        resolve("src/pages.ts"),
        resolve("test/fixtures/aa-snapshot-2026-10-28.json"),
        "schedule",
        live,
        ...args,
      ],
      { cwd },
    );
  try {
    const legacy = "a".repeat(64);
    expect(run(`${legacy} ${legacy}`).stdout.toString().trim()).toBe("deploy=true");
    const version = (await Bun.file(join(cwd, "site/version.txt")).text()).trim();
    const path = join(cwd, "site/health.json");
    expect(decodeHealth(await Bun.file(path).json())).toEqual(baseline);
    expect(run(version, path).stdout.toString().trim()).toBe("deploy=false");
    expect(run(version).exitCode).not.toBe(0);
    await Bun.write(path, JSON.stringify({ ...baseline, scored: baseline.scored * 2 }));
    const rejected = run(version, path);
    expect(rejected.exitCode).not.toBe(0);
    expect(rejected.stderr.toString()).toContain("Scored population");
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
