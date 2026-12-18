import { defaultZ } from "./rules.ts";
import { frontier, provenChain, type Level } from "./index.ts";

export interface Candidate {
  readonly index: number;
  readonly drop: number;
  readonly sigma: number;
}

interface ElbowBase {
  readonly front: readonly Level[];
  readonly chain: readonly Level[];
}

export interface InsufficientElbow extends ElbowBase {
  readonly kind: "insufficient";
  readonly reason: "single" | "pair";
}

export interface TopElbow extends ElbowBase {
  readonly kind: "top";
  readonly top: Level;
}

export interface PossibleElbow extends ElbowBase {
  readonly kind: "possible";
  readonly chosen: Level;
  readonly candidate: Candidate;
  readonly clear: boolean;
  readonly ties: readonly Level[];
}

export interface RegionElbow extends ElbowBase {
  readonly kind: "region";
  readonly chosen: Level;
  readonly candidate: Candidate;
  readonly clear: boolean;
  readonly ties: readonly [Level, ...Level[]];
}

export interface ProvenElbow extends ElbowBase {
  readonly kind: "proven";
  readonly chosen: Level;
  readonly candidate: Candidate;
}

export type Elbow = InsufficientElbow | TopElbow | PossibleElbow | RegionElbow | ProvenElbow;

function candidates(front: readonly Level[]): Candidate[] {
  const result: Candidate[] = [];
  for (let i = 1; i < front.length - 1; i++) {
    const a = front[i - 1],
      b = front[i],
      c = front[i + 1];
    if (!a || !b || !c) throw new Error("Invalid frontier");
    const left = Math.log10(b.cost / a.cost),
      right = Math.log10(c.cost / b.cost);
    const slope = (b.score - a.score) / left;
    const drop = slope - (c.score - b.score) / right;
    const later = front.slice(i + 1).every((point, j) => {
      const previous = front[i + j];
      return (
        previous !== undefined &&
        (point.score - previous.score) / Math.log10(point.cost / previous.cost) <= slope
      );
    });
    if (drop > 0 && later) {
      const variance =
        (a.sigma ** 2 + b.sigma ** 2) / left ** 2 +
        (b.sigma ** 2 + c.sigma ** 2) / right ** 2 +
        (2 * b.sigma ** 2) / (left * right);
      result.push({ index: i, drop, sigma: Math.sqrt(variance) });
    }
  }
  return result.toSorted((a, b) => b.drop - a.drop || b.sigma - a.sigma || b.index - a.index);
}

export function elbow(levels: readonly Level[], z = defaultZ): Elbow {
  const front = frontier(levels);
  const chain = provenChain(levels, z);
  if (front.length < 3)
    return {
      kind: "insufficient",
      reason: front.length === 1 ? "single" : "pair",
      front,
      chain,
    };
  const ranked = candidates(front);
  const candidate = ranked[0];
  if (!candidate) {
    const top = front.at(-1);
    if (!top) throw new Error("Invalid frontier");
    return { kind: "top", top, front, chain };
  }
  const chosen = front[candidate.index];
  if (!chosen) throw new Error("Invalid elbow index");
  const ties = ranked
    .slice(1)
    .filter((item) => candidate.drop - item.drop <= z * Math.hypot(candidate.sigma, item.sigma))
    .flatMap((item) => {
      const value = front[item.index];
      return value ? [value] : [];
    });
  if (candidate.drop > z * candidate.sigma && ties.length === 0)
    return { kind: "proven", chosen, candidate, front, chain };
  const clear = candidate.drop > z * candidate.sigma;
  const first = ties[0];
  if (first === undefined)
    return { kind: "possible", chosen, candidate, clear, ties, front, chain };
  return {
    kind: "region",
    chosen,
    candidate,
    clear,
    ties: [first, ...ties.slice(1)],
    front,
    chain,
  };
}
