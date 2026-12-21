import {
  evaluationKeys,
  optionalEvaluationKeys,
  decodeMethodology,
  type Methodology,
} from "./schema.ts";

const methodPage = "https://artificialanalysis.ai/methodology/intelligence-benchmarking";
const evaluationNames = {
  briefcase: "AA-Briefcase v1.1",
  automationBench: "AutomationBench-AA",
  gdpPdf: "GDP.pdf",
  frontierCode20: "FrontierCode-AA 2.0",
  terminalBench40: "Terminal-Bench 4.0",
  terminalBench41: "Terminal-Bench 4.1",
  terminalBenchScience: "Terminal-Bench-Science 0.1",
  critptAgenticHard: "CritPt v2 (Hard Subset)",
  frontierPhysics: "FrontierPhysics",
  omniscience: "AA-Omniscience v1.1",
  hleDiamond: "HLE-Diamond",
} as const satisfies Record<(typeof evaluationKeys)[number], string>;
function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replaceAll(/[‐‑‒–−]/gu, "-")
    .replace(/ v(?=\d)/u, " ");
}

const evaluationByName = new Map<string, (typeof evaluationKeys)[number]>([
  ...evaluationKeys.map((key) => [normalizeName(evaluationNames[key]), key] as const),
  ["frontiercode 2.0", "frontierCode20"],
  ["automationbench-aa 1.5", "automationBench"],
  ["gdp.pdf 1.1", "gdpPdf"],
]);

function text(html: string): string {
  return html
    .replaceAll(/<br\s*\/?>/giu, " ")
    .replaceAll(/<[^>]*>/gu, " ")
    .replaceAll("&amp;", "&")
    .replaceAll("&nbsp;", " ")
    .replaceAll(/&#x([\da-f]+);/giu, (_match, code: string) =>
      String.fromCodePoint(Number.parseInt(code, 16)),
    )
    .replaceAll(/&#(\d+);/gu, (_match, code: string) => String.fromCodePoint(Number(code)))
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll(/\s+/gu, " ")
    .trim();
}

function cells(row: string, tag: "td" | "th"): readonly string[] {
  const values: string[] = [];
  const pattern = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "giu");
  for (const match of row.matchAll(pattern)) values.push(text(match[1] ?? ""));
  return values;
}

interface Columns {
  readonly width: number;
  readonly category: number;
  readonly evaluation: number;
  readonly questions: number;
  readonly weighting: number;
}

type EvaluationData = { readonly taskCount: number; readonly indexWeight: number };

function isMethodologyTable(candidate: string): boolean {
  const headerRow = candidate.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/iu)?.[0];
  if (headerRow === undefined) return false;
  const headers = new Set(cells(headerRow, "th").map((header) => header.replaceAll(/\s+/gu, " ")));
  return (
    headers.has("Evaluation") &&
    headers.has("Questions") &&
    headers.has("Intelligence Index Weighting")
  );
}

function columnsOf(table: string): Columns {
  const headerRow = table.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/iu)?.[0];
  if (headerRow === undefined) throw new Error("AA methodology evaluation table has no header row");
  const headers = cells(headerRow, "th").map((header) => header.replaceAll(/\s+/gu, " "));
  const evaluation = headers.indexOf("Evaluation");
  const questions = headers.indexOf("Questions");
  const weighting = headers.indexOf("Intelligence Index Weighting");
  if (evaluation < 0 || questions < 0 || weighting < 0) {
    throw new Error(
      "AA methodology table is missing Evaluation, Questions, or Intelligence Index Weighting columns",
    );
  }
  return {
    width: headers.length,
    category: headers.indexOf("Category"),
    evaluation,
    questions,
    weighting,
  };
}

function evaluationFromRow(
  values: readonly string[],
  columns: Columns,
): { readonly name: string; readonly key: string; readonly data: EvaluationData } | null {
  const name = values[columns.evaluation];
  if (name === undefined) return null;
  const key = evaluationByName.get(normalizeName(name));
  if (key === undefined) return null;

  const taskText = values[columns.questions];
  const weightText = values[columns.weighting];
  const taskMatch = taskText?.match(
    /^([1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)(?: tasks?(?: across \d+ (?:scenarios|domains))?| \((?:\d+ domains|hard subset of \d+|\d+ reasoning, \d+ knowledge)\))?$/iu,
  );
  const weightMatch = weightText?.match(/^(\d+(?:\.\d+)?)%$/u);
  if (!taskMatch || !weightMatch) {
    throw new Error(
      `AA methodology has invalid task count or index weight for ${name}: ${taskText?.slice(0, 100)} / ${weightText?.slice(0, 100)}`,
    );
  }
  const taskCount = Number(taskMatch[1]?.replaceAll(",", ""));
  const indexWeight = Number(weightMatch[1]);
  if (!Number.isSafeInteger(taskCount) || taskCount <= 0 || !Number.isFinite(indexWeight)) {
    throw new Error(`AA methodology has invalid numeric values for ${name}`);
  }
  return { name, key, data: { taskCount, indexWeight } };
}

function readTable(html: string) {
  let selectedTable: string | undefined;
  for (const match of html.matchAll(/<table\b[\s\S]*?<\/table>/giu)) {
    const candidate = match[0] ?? "";
    if (isMethodologyTable(candidate)) {
      selectedTable = candidate;
      break;
    }
  }
  if (selectedTable === undefined)
    throw new Error("AA methodology page has no Intelligence Index evaluation table");
  const columns = columnsOf(selectedTable);
  const found = new Map<string, EvaluationData>();
  const unknown: string[] = [];
  for (const row of selectedTable.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/giu)) {
    const body = row[1] ?? "";
    const raw = cells(body, "td");
    // AA omits the category cell on subsequent rows of a rowspan.
    const values =
      raw.length === columns.width - 1 && columns.category >= 0
        ? raw.toSpliced(columns.category, 0, "")
        : raw;
    if (values.length === 0) continue;
    const evaluation = evaluationFromRow(values, columns);
    if (evaluation === null) {
      unknown.push(values[columns.evaluation]?.slice(0, 100) ?? "(missing label)");
      continue;
    }
    if (found.has(evaluation.key))
      throw new Error(`AA methodology contains duplicate evaluation ${evaluation.name}`);
    found.set(evaluation.key, evaluation.data);
  }

  return { found, unknown };
}

export function parseMethodology(
  html: string,
  source: { readonly url: string; readonly fetched_at: string; readonly sha256: string },
): Methodology {
  const { found, unknown } = readTable(html);
  const hasTerminalBench40 = found.has("terminalBench40");
  const hasTerminalBench41 = found.has("terminalBench41");
  if (hasTerminalBench40 && hasTerminalBench41) {
    throw new Error("AA methodology contains multiple Terminal-Bench versions");
  }
  // Optional evaluations need no presence check: an unrecognized replacement leaves the
  // weights short of 100%, which decodeMethodology rejects.
  const missingKeys = evaluationKeys.filter(
    (key) => optionalEvaluationKeys[key] !== true && !found.has(key),
  );
  const missing: string[] = [...missingKeys];
  const expected: string[] = [];
  for (const [name, key] of evaluationByName) {
    if (missingKeys.includes(key)) expected.push(name);
  }
  if (!hasTerminalBench40 && !hasTerminalBench41) {
    missing.push("terminalBench");
    expected.push(evaluationNames.terminalBench40, evaluationNames.terminalBench41);
  }
  const detail =
    unknown.length > 0 ? `; unrecognized labels: ${unknown.slice(0, 10).join(", ")}` : "";
  if (missing.length > 0)
    throw new Error(
      `AA methodology is missing evaluations: ${missing.join(", ")}; expected: ${expected.join(", ")}${detail}`,
    );
  const evaluations = Object.fromEntries(
    evaluationKeys.flatMap((key) => {
      const value = found.get(key);
      return value === undefined ? [] : [[key, value] as const];
    }),
  );
  try {
    return decodeMethodology({ source, evaluations });
  } catch (cause) {
    if (!detail) throw cause;
    throw new Error(`${String(cause)}${detail}`, { cause });
  }
}

export const methodologySourceUrl = methodPage;
