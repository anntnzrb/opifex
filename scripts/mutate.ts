import { cpSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

interface Mutation {
  readonly file: string;
  readonly target: string;
  readonly replacement: string;
  readonly description: string;
  readonly killedBy?: "properties";
}

const scoreTs = "src/core/score.ts";
const indexTs = "src/core/index.ts";
const elbowTs = "src/core/elbow.ts";
const pointsTs = "src/core/points.ts";
const mutant = (
  file: string,
  target: string,
  replacement: string,
  description: string,
  killedBy?: "properties",
): Mutation => ({ file, target, replacement, description, ...(killedBy ? { killedBy } : {}) });

const provenChainThreshold =
  "level.score - current.score > z * Math.hypot(current.sigma, level.sigma)";

/* eslint-disable max-lines -- the mutations catalog is data; splitting it across files adds indirection */
// Arithmetic inside the scorePoints.make(...) wrappers and standard-error propagation in
// score.ts; comparisons and arithmetic in frontier/provenChain in index.ts.
const mutations: readonly Mutation[] = [
  mutant(
    scoreTs,
    "fc * point.fc + tb * point.tb)",
    "fc * point.fc - tb * point.tb)",
    "coding composite adds the Terminal-Bench term instead of subtracting it",
  ),
  mutant(
    scoreTs,
    "fc * point.fc + tb * point.tb + om * point.om)",
    "fc * point.fc + tb * point.tb - om * point.om)",
    "Opifex Score adds the Omniscience term instead of subtracting it",
  ),
  mutant(
    scoreTs,
    "fc * point.fc + tb * point.tb)",
    "fc * point.fc * tb * point.tb)",
    "coding composite multiplies the weighted terms instead of adding them",
  ),
  mutant(
    scoreTs,
    "Math.sqrt(((point.fc / 100) * (1 - point.fc / 100)) / point.scoring.sampleCounts.fc)",
    "Math.sqrt(((point.fc / 100) * (1 - point.fc / 100)) * point.scoring.sampleCounts.fc)",
    "fc standard error divides the variance by the sample count",
    "properties",
  ),
  mutant(
    scoreTs,
    "Math.sqrt(((point.tb / 100) * (1 - point.tb / 100)) / point.scoring.sampleCounts.tb)",
    "Math.sqrt(((point.tb / 100) * (1 - point.tb / 100)) * point.scoring.sampleCounts.tb)",
    "tb standard error divides the variance by the sample count",
    "properties",
  ),
  mutant(
    scoreTs,
    "(1 - point.fc / 100)",
    "(1 + point.fc / 100)",
    "fc standard error uses the variance factor 1 - p",
  ),
  mutant(
    scoreTs,
    "(1 - point.tb / 100)",
    "(1 + point.tb / 100)",
    "tb standard error uses the variance factor 1 - p",
  ),
  mutant(
    scoreTs,
    "1 - (point.om / 100) ** 2",
    "1 + (point.om / 100) ** 2",
    "om standard error subtracts the squared scaled score from 1",
  ),
  mutant(
    scoreTs,
    "return Math.hypot(fc * seFc, tb * seTb);",
    "return Math.hypot(fc * seFc + tb * seTb);",
    "coding sigma combines independent errors in quadrature, not their sum",
  ),
  mutant(
    scoreTs,
    "return Math.hypot(fc * seFc, tb * seTb, om * seOm);",
    "return Math.hypot(fc * seFc + tb * seTb, om * seOm);",
    "Opifex Score sigma combines independent errors in quadrature, not their sum",
  ),
  mutant(
    indexTs,
    "level.score > best",
    "level.score >= best",
    "frontier keeps only levels that strictly improve on the best score",
    "properties",
  ),
  mutant(
    indexTs,
    "a.cost - b.cost || b.score - a.score",
    "a.cost - b.cost || a.score - b.score",
    "equal-cost levels sort by descending score",
    "properties",
  ),
  mutant(
    indexTs,
    provenChainThreshold,
    "level.score - current.score < z * Math.hypot(current.sigma, level.sigma)",
    "proven chain requires gains larger than the significance threshold",
  ),
  mutant(
    indexTs,
    provenChainThreshold,
    "level.score + current.score > z * Math.hypot(current.sigma, level.sigma)",
    "proven chain measures the score gain as a difference",
  ),
  mutant(
    indexTs,
    provenChainThreshold,
    "level.score - current.score >= z * Math.hypot(current.sigma, level.sigma)",
    "proven chain requires the gain to strictly exceed the significance threshold",
    "properties",
  ),
  mutant(
    elbowTs,
    "const drop = slope - (c.score - b.score) / right;",
    "const drop = slope + (c.score - b.score) / right;",
    "elbow drop subtracts the next slope",
  ),
  mutant(
    elbowTs,
    "if (drop > 0 && later)",
    "if (drop > 0)",
    "elbow candidates require no steeper later step",
  ),
  mutant(
    elbowTs,
    "(2 * b.sigma ** 2) / (left * right)",
    "(2 * b.sigma ** 2) * (left * right)",
    "elbow drop variance divides the covariance by both log spans",
  ),
  mutant(
    elbowTs,
    "b.drop - a.drop || b.sigma - a.sigma",
    "a.drop - b.drop || b.sigma - a.sigma",
    "elbow candidates rank by largest drop",
  ),
  mutant(
    elbowTs,
    "candidate.drop - item.drop <= z * Math.hypot(candidate.sigma, item.sigma)",
    "candidate.drop - item.drop > z * Math.hypot(candidate.sigma, item.sigma)",
    "elbow ties are candidates within noise of the best drop",
  ),
  mutant(
    elbowTs,
    "if (candidate.drop > z * candidate.sigma && ties.length === 0)",
    "if (ties.length === 0)",
    "a proven elbow needs a drop beyond the noise threshold",
  ),
  mutant(
    pointsTs,
    "evaluation.cost.output / count",
    "evaluation.cost.output * count",
    "per-task output cost divides by the task count",
  ),
  mutant(
    pointsTs,
    "(evaluation.cost.cacheWrite + evaluation.cost.nonCacheInput) / count",
    "(evaluation.cost.cacheWrite - evaluation.cost.nonCacheInput) / count",
    "input cost adds cache writes and non-cache input",
  ),
  mutant(
    pointsTs,
    "const output = evaluation.tokens.reasoning + evaluation.tokens.answer;",
    "const output = evaluation.tokens.answer;",
    "output tokens include reasoning tokens",
  ),
  mutant(
    pointsTs,
    "return [weight.make(a / total), weight.make(b / total)] as const;",
    "return [weight.make(a / total), weight.make(a / total)] as const;",
    "coding weights normalize each component separately",
  ),
];

const allTestFiles = [
  "test/core.test.ts",
  "test/regressions.test.ts",
  "test/points.test.ts",
  "test/properties.test.ts",
] as const;

const root = join(import.meta.dir, "..");

function requireUniqueMatch(content: string, mutation: Mutation): number {
  const first = content.indexOf(mutation.target);
  if (first === -1) {
    throw new Error(
      `Mutation target not found in ${mutation.file}: ${JSON.stringify(mutation.target)}`,
    );
  }
  if (content.includes(mutation.target, first + 1)) {
    throw new Error(
      `Mutation target is not unique in ${mutation.file}: ${JSON.stringify(mutation.target)}`,
    );
  }
  if (mutation.target === mutation.replacement) {
    throw new Error(`Mutation replacement is identical to its target in ${mutation.file}`);
  }
  return first;
}

async function runTests(
  cwd: string,
  files: readonly string[],
): Promise<{ ok: boolean; output: string }> {
  const run = Bun.spawn(["bun", "test", ...files], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, CI: "1" },
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
    run.exited,
  ]);
  return { ok: code === 0, output: stdout + stderr };
}

function failingLines(output: string): string {
  return output
    .split("\n")
    .filter((line) => line.startsWith("(fail)") || line.includes("error:"))
    .slice(0, 5)
    .join("\n");
}

interface Outcome {
  readonly mutation: Mutation;
  readonly status: "killed" | "survived" | "error";
}

async function readSources(): Promise<ReadonlyMap<string, string>> {
  const files = [...new Set(mutations.map((mutation) => mutation.file))];
  const entries = await Promise.all(
    files.map(async (file) => [file, await Bun.file(join(root, file)).text()] as const),
  );
  const sources: ReadonlyMap<string, string> = new Map(entries);
  for (const mutation of mutations) {
    const content = sources.get(mutation.file);
    if (content === undefined) throw new Error(`Missing source for ${mutation.file}`);
    requireUniqueMatch(content, mutation);
  }
  return sources;
}

function createSandbox(): string {
  const sandbox = mkdtempSync(join(tmpdir(), "opifex-mutate-"));
  for (const directory of ["src", "test", "config"]) {
    cpSync(join(root, directory), join(sandbox, directory), { recursive: true });
  }
  cpSync(join(root, "package.json"), join(sandbox, "package.json"));
  symlinkSync(join(root, "node_modules"), join(sandbox, "node_modules"), "dir");
  return sandbox;
}

function testFilesFor(mutation: Mutation, present: readonly string[]): readonly string[] {
  if (mutation.killedBy === "properties" && !present.includes("test/properties.test.ts")) return [];
  return present;
}

async function tryMutant(
  mutation: Mutation,
  index: number,
  sandbox: string,
  original: string,
  present: readonly string[],
): Promise<Outcome> {
  const target = join(sandbox, mutation.file);
  const position = requireUniqueMatch(original, mutation);
  const mutated =
    original.slice(0, position) +
    mutation.replacement +
    original.slice(position + mutation.target.length);
  await Bun.write(target, mutated);
  let result;
  try {
    result = await runTests(sandbox, testFilesFor(mutation, present));
  } finally {
    await Bun.write(target, original);
  }
  const label = `[${index + 1}/${mutations.length}] ${mutation.file}: ${mutation.description}`;
  if (result.ok) {
    process.stdout.write(`SURVIVED  ${label}\n`);
    return { mutation, status: "survived" };
  }
  if (result.output.includes("(fail)")) {
    process.stdout.write(`killed    ${label}\n`);
    return { mutation, status: "killed" };
  }
  process.stdout.write(`ERROR     ${label}\n${failingLines(result.output)}\n`);
  return { mutation, status: "error" };
}

function report(outcomes: readonly Outcome[]): void {
  const survivors = outcomes.filter((outcome) => outcome.status === "survived");
  const errors = outcomes.filter((outcome) => outcome.status === "error");
  const killed = outcomes.length - survivors.length - errors.length;
  process.stdout.write(
    `\n${outcomes.length} mutants: ${killed} killed, ${survivors.length} survived, ${errors.length} errors\n`,
  );
  if (survivors.length > 0) {
    process.stdout.write("\nSurviving mutants (tests did not detect them):\n");
    for (const { mutation } of survivors) {
      process.stdout.write(`  ${mutation.file}: ${mutation.description}\n`);
      process.stdout.write(`    - ${mutation.target}\n    + ${mutation.replacement}\n`);
    }
  }
  if (errors.length > 0) {
    process.stdout.write("\nMutants that errored instead of failing assertions (inconclusive):\n");
    for (const { mutation } of errors) {
      process.stdout.write(`  ${mutation.file}: ${mutation.description}\n`);
    }
  }
  if (survivors.length + errors.length > 0) process.exitCode = 1;
}

async function presentTests(): Promise<readonly string[]> {
  const checks = await Promise.all(
    allTestFiles.map(async (file) => [file, await Bun.file(join(root, file)).exists()] as const),
  );
  return checks.flatMap(([file, exists]) => (exists ? [file] : []));
}

async function runBaseline(sandbox: string, present: readonly string[]): Promise<boolean> {
  process.stdout.write(`baseline (unmutated copy in ${sandbox}): `);
  const baseline = await runTests(sandbox, present);
  if (baseline.ok) {
    process.stdout.write("pass\n\n");
    return true;
  }
  process.stdout.write("FAIL\n");
  process.stdout.write(
    "The unmutated test suite does not pass; mutation results would be meaningless.\n",
  );
  process.stdout.write(`${failingLines(baseline.output)}\n`);
  return false;
}

async function main(): Promise<void> {
  const present = await presentTests();
  if (!present.includes("test/properties.test.ts")) {
    process.stdout.write(
      "note: test/properties.test.ts not present yet; running without it (some mutants may falsely survive)\n",
    );
  }
  const sources = await readSources();

  const sandbox = createSandbox();
  try {
    if (!(await runBaseline(sandbox, present))) {
      process.exitCode = 1;
      return;
    }
    const outcomes: Outcome[] = [];
    for (const [index, mutation] of mutations.entries()) {
      const original = sources.get(mutation.file);
      if (original === undefined) throw new Error(`Missing source for ${mutation.file}`);
      // eslint-disable-next-line no-await-in-loop -- mutants must run one at a time: they share the sandbox files
      // eslint-disable-next-line no-await-in-loop -- mutants must run one at a time: they share the sandbox files
      outcomes.push(await tryMutant(mutation, index, sandbox, original, present));
    }
    report(outcomes);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
}

await main();
