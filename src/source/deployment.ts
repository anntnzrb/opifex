import { createHash } from "node:crypto";
import { evaluationKeys, type Row, type Snapshot } from "./schema.ts";

const canonicalRow = (row: Row) => ({
  ...row,
  evaluations: Object.fromEntries(evaluationKeys.map((key) => [key, row.evaluations[key]])),
});

// Decoded structs have a fixed field order. Evaluation records and API rows do not.
export function deploymentVersion(snapshot: Snapshot): string {
  const rows = snapshot.rows
    .toSorted((a, b) => (a.slug < b.slug ? -1 : Number(a.slug > b.slug)))
    .map((row) => canonicalRow(row));
  const evaluations = evaluationKeys.map((key) => [key, snapshot.methodology.evaluations[key]]);
  return createHash("sha256").update(JSON.stringify({ evaluations, rows })).digest("hex");
}

export function shouldDeploy(event: string, version: string, live: string): boolean {
  return event !== "schedule" || version !== live;
}
