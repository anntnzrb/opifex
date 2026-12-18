import { Schema } from "effect";
import { weight } from "./units.ts";
import rawRules from "#config/rules.json";

const rulesSchema = Schema.Struct({
  z: Schema.Finite.check(Schema.isGreaterThan(0, { message: "z must be greater than 0" })),
  minimumScoredPopulationRatio: Schema.Finite.check(
    Schema.isBetween(
      { minimum: 0, exclusiveMinimum: true, maximum: 1 },
      { message: "minimumScoredPopulationRatio must be greater than 0 and at most 1" },
    ),
  ),
  dasWeights: Schema.Tuple([weight, weight, weight]).check(
    Schema.makeFilter(
      ([fc, tb, om]) => Math.abs(fc + tb + om - 1) <= 1e-10 || "Opifex Score weights must sum to 1",
    ),
  ),
  scores: Schema.Struct({
    das: Schema.Tuple([
      Schema.Literal("frontierCode20"),
      Schema.Literal("terminalBench"),
      Schema.Literal("omniscience"),
    ]),
    coding: Schema.Tuple([Schema.Literal("frontierCode20"), Schema.Literal("terminalBench")]),
  }),
});
export const parseRules = Schema.decodeUnknownSync(rulesSchema);
export const rules = parseRules(rawRules);
export const defaultZ = rules.z;
