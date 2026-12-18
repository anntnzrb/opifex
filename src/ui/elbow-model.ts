import { elbow as detectElbow, type Candidate, type Elbow } from "#src/core/elbow.ts";
import type { Level } from "#src/core/index.ts";
import { step, type ScoredPoint, type Step } from "./model.ts";

interface Slope {
  readonly v: number;
  readonly from: string;
}
interface ChainLink {
  readonly d: ScoredPoint;
  readonly st: Step | null;
}

interface ElbowAnalysisBase {
  readonly fr: readonly ScoredPoint[];
  readonly fid: ReadonlySet<string>;
  readonly slope: ReadonlyMap<string, Slope>;
  readonly chain: readonly ChainLink[];
}

export interface InsufficientAnalysis extends ElbowAnalysisBase {
  readonly kind: "insufficient";
  readonly why: string;
}

export interface TopAnalysis extends ElbowAnalysisBase {
  readonly kind: "top";
  readonly top: ScoredPoint;
  /** Highlighted levels; the top level stands in for the missing elbow. */
  readonly region: readonly [ScoredPoint];
  readonly why: string;
}

export interface PossibleAnalysis extends ElbowAnalysisBase {
  readonly kind: "possible";
  readonly elbow: ScoredPoint;
  readonly candidate: Candidate;
  readonly clear: boolean;
  readonly ties: readonly ScoredPoint[];
  readonly region: readonly ScoredPoint[];
  readonly why: string;
}

export interface RegionAnalysis extends ElbowAnalysisBase {
  readonly kind: "region";
  readonly elbow: ScoredPoint;
  readonly candidate: Candidate;
  readonly clear: boolean;
  readonly ties: readonly [ScoredPoint, ...ScoredPoint[]];
  readonly region: readonly [ScoredPoint, ...ScoredPoint[]];
  readonly why: string;
}

export interface ProvenAnalysis extends ElbowAnalysisBase {
  readonly kind: "proven";
  readonly elbow: ScoredPoint;
  readonly candidate: Candidate;
  readonly region: readonly [ScoredPoint];
  readonly why: string;
}

export type ElbowAnalysis =
  | InsufficientAnalysis
  | TopAnalysis
  | PossibleAnalysis
  | RegionAnalysis
  | ProvenAnalysis;

export function computeElbow(
  points: readonly ScoredPoint[],
  z: number,
  name: (point: Readonly<ScoredPoint>) => string,
): ElbowAnalysis {
  const result = detectElbow(
    points.map((point) => toLevel(point)),
    z,
  );
  const lookup = new Map(points.map((point) => [point.id, point]));
  const pointFor = (id: string): ScoredPoint => {
    const point = lookup.get(id);
    if (!point) throw new Error(`Elbow result references unknown configuration: ${id}`);
    return point;
  };
  const fr = result.front.map((level) => pointFor(level.effort));
  const base = {
    fr,
    fid: new Set(fr.map((point) => point.id)),
    slope: slopes(fr, name),
    chain: makeChain(result.chain, pointFor, z),
  };
  if (result.kind === "insufficient")
    return {
      ...base,
      kind: "insufficient",
      why:
        result.reason === "single"
          ? "only one configuration in the data"
          : "only 2 non-dominated configurations: no elbow to detect",
    };
  if (result.kind === "top") {
    const top = pointFor(result.top.effort);
    return {
      ...base,
      kind: "top",
      top,
      region: [top],
      why: "no real elbow: the curve keeps getting steeper up to the top level",
    };
  }
  const elbow = pointFor(result.chosen.effort);
  if (result.kind === "proven")
    return {
      ...base,
      kind: "proven",
      elbow,
      candidate: result.candidate,
      region: [elbow],
      why: provenElbowReason(result, elbow, fr, base.slope, z),
    };
  const ties = result.ties.map((level) => pointFor(level.effort));
  const region = [elbow, ...ties].toSorted((a, b) => a.axis - b.axis);
  const why = uncertainElbowReason(result.candidate, ties, z);
  if (result.kind === "possible")
    return {
      ...base,
      kind: "possible",
      elbow,
      candidate: result.candidate,
      clear: result.clear,
      ties,
      region,
      why,
    };
  const firstTie = ties[0];
  const firstRegion = region[0];
  if (!firstTie || !firstRegion) throw new Error("Elbow region is empty");
  return {
    ...base,
    kind: "region",
    elbow,
    candidate: result.candidate,
    clear: result.clear,
    ties: [firstTie, ...ties.slice(1)],
    region: [firstRegion, ...region.slice(1)],
    why,
  };
}

function toLevel(point: Readonly<ScoredPoint>): Level {
  return {
    cost: point.axis,
    score: point.s,
    sigma: point.uncertainty,
    effort: point.id,
  };
}

function slopes(
  points: readonly ScoredPoint[],
  name: (point: Readonly<ScoredPoint>) => string,
): ReadonlyMap<string, Slope> {
  const result = new Map<string, Slope>();
  for (let i = 1; i < points.length; i++) {
    const previous = points[i - 1];
    const current = points[i];
    if (previous && current) {
      result.set(current.id, {
        v: (current.s - previous.s) / Math.log10(current.axis / previous.axis),
        from: name(previous),
      });
    }
  }
  return result;
}

function provenElbowReason(
  result: Extract<Elbow, { kind: "proven" }>,
  elbow: ScoredPoint,
  points: readonly ScoredPoint[],
  slope: ReadonlyMap<string, Slope>,
  z: number,
): string {
  const candidate = result.candidate;
  const before = slope.get(elbow.id);
  const next = points[candidate.index + 1];
  const after = next ? slope.get(next.id) : undefined;
  if (!before || !after) throw new Error("Proven elbow is missing its adjacent frontier slopes");
  return `proven at ${z}σ: slope drops ${Math.round(before.v)} → ${Math.round(after.v)} after it (drop ${candidate.drop.toFixed(1)} ± ${candidate.sigma.toFixed(1)})`;
}

function uncertainElbowReason(
  candidate: Candidate,
  ties: readonly ScoredPoint[],
  z: number,
): string {
  const clear = candidate.drop > z * candidate.sigma;
  const withinNoise = clear ? "" : " is within noise";
  const tied = ties.length > 0 ? ", and other candidates are statistically tied" : "";
  return `not proven at ${z}σ: largest slope drop ${candidate.drop.toFixed(1)} ± ${candidate.sigma.toFixed(1)}${withinNoise}${tied}. The data cannot single out one configuration`;
}

function makeChain(
  levels: readonly Level[],
  pointFor: (id: string) => ScoredPoint,
  z: number,
): ChainLink[] {
  return levels.map((level, index) => {
    const point = pointFor(level.effort);
    const previous = levels[index - 1];
    return {
      d: point,
      st: previous ? step(pointFor(previous.effort), point, z) : null,
    };
  });
}
