import { Effect, Schema } from "effect";
import { mkdir } from "node:fs/promises";
import { request } from "./source/request.ts";
import { evaluationApiUrl, makeSnapshot } from "./source/catalog.ts";
import { points } from "./core/points.ts";
import { rules } from "./core/rules.ts";
import { methodologySourceUrl, parseMethodology } from "./source/methodology.ts";
import {
  activeTerminalBenchKey,
  decodeSnapshot,
  evaluationKeys,
  validateSnapshot,
  type EvaluationKey,
} from "./source/schema.ts";
import { assertMinimumScoredPopulation } from "./source/population.ts";
import { publishSnapshot } from "./source/snapshot-file.ts";

class RefreshError extends Schema.TaggedError<RefreshError, { readonly brand: unique symbol }>()(
  "RefreshError",
  {
    message: Schema.String,
    cause: Schema.Defect(),
  },
) {}
// AbortSignal is a host API object passed through to fetch.
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types
const attempt = <A>(message: string, f: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({ try: f, catch: (cause) => new RefreshError({ message, cause }) });
// Web Crypto consumes an ArrayBuffer without mutating it.
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types
async function parseMethodologyBytes(bytes: ArrayBuffer, fetched_at: string) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return parseMethodology(new TextDecoder().decode(bytes), {
    url: methodologySourceUrl,
    fetched_at,
    sha256: Buffer.from(digest).toString("hex"),
  });
}
// The entries carry Web API ArrayBuffer bytes through to crypto.
function versionPayload(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types
  entries: readonly (readonly [EvaluationKey, ArrayBuffer])[],
): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  for (const [key, bytes] of entries) {
    chunks.push(encoder.encode(`${key}\0`), new Uint8Array(bytes), encoder.encode("\0"));
  }
  let length = 0;
  for (const chunk of chunks) length += chunk.length;
  const output = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

// The entries carry Web API ArrayBuffer bytes through to JSON parsing.
function parsePayloads(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types
  entries: readonly (readonly [EvaluationKey, ArrayBuffer])[],
): Partial<Record<EvaluationKey, unknown>> {
  const payloads: Partial<Record<EvaluationKey, unknown>> = {};
  for (const [key, bytes] of entries) {
    payloads[key] = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  }
  return payloads;
}
const download = Effect.gen(function* () {
  const methodologyBytes = yield* request(methodologySourceUrl);
  const fetched_at = new Date().toISOString();
  const methodology = yield* attempt("AA methodology did not match expected table", () =>
    parseMethodologyBytes(methodologyBytes, fetched_at),
  );
  const terminalBenchKey = activeTerminalBenchKey(methodology.evaluations);
  const keys = evaluationKeys.filter(
    (key) => key === terminalBenchKey || (key !== "terminalBench40" && key !== "terminalBench41"),
  );
  const responses: Array<readonly [EvaluationKey, ArrayBuffer]> = [];
  for (const key of keys) {
    responses.push([key, yield* request(evaluationApiUrl(key))] as const);
  }
  const hash = yield* attempt("Could not hash AA evaluation data", () =>
    crypto.subtle.digest("SHA-256", versionPayload(responses)),
  );
  const snapshot = yield* Effect.try({
    try: () =>
      makeSnapshot(
        parsePayloads(responses),
        {
          url: evaluationApiUrl("frontierCode20"),
          fetched_at,
          data_sha256: Buffer.from(hash).toString("hex"),
        },
        methodology,
      ),
    catch: (cause) =>
      new RefreshError({ message: "AA evaluation data did not match expected schema", cause }),
  });
  return snapshot;
});
const program = Effect.gen(function* () {
  const checkOnly = Bun.argv.includes("--check");
  const snapshot = yield* download;
  if (points(snapshot).length === 0)
    return yield* new RefreshError({
      message: "Catalog contains no plottable models",
      cause: null,
    });
  const previous = yield* attempt("Could not read the last saved snapshot", async () => {
    await mkdir("data", { recursive: true });
    const files = (
      await Array.fromAsync(new Bun.Glob("aa-snapshot-*.json").scan("data"))
    ).toSorted();
    const latest = files.at(-1);
    if (latest === undefined) return null;
    const raw: unknown = await Bun.file(`data/${latest}`).json();
    return validateSnapshot(decodeSnapshot(raw));
  });
  if (previous !== null) {
    yield* Effect.try({
      try: () => {
        assertMinimumScoredPopulation(
          snapshot.rows.length,
          previous.rows.length,
          rules.minimumScoredPopulationRatio,
        );
      },
      catch: (cause) =>
        new RefreshError({ message: "AA scored model population dropped unexpectedly", cause }),
    });
  }
  if (checkOnly) {
    console.log(
      `Live check passed for ${snapshot.rows.length} scored models; no snapshot written.`,
    );
    return null;
  }
  const path = `data/aa-snapshot-${snapshot.source.fetched_at.replaceAll(":", "-")}.json`;
  yield* attempt("Could not write snapshot", () => publishSnapshot(path, JSON.stringify(snapshot)));
  console.log(`Saved ${snapshot.rows.length} configurations to ${path}`);
  return path;
});
await Effect.runPromise(program);
