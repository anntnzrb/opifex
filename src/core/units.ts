import { Schema } from "effect";

export const dollars = Schema.Finite.check(
  Schema.isGreaterThanOrEqualTo(0, { message: "Invalid evaluation cost" }),
).pipe(Schema.brand("Dollars"));
export const tokens = Schema.Finite.check(
  Schema.isGreaterThanOrEqualTo(0, { message: "Invalid token counts" }),
).pipe(Schema.brand("Tokens"));
export const tasks = Schema.Int.check(
  Schema.isGreaterThan(0, { message: "Methodology task counts must be positive" }),
).pipe(Schema.brand("TaskCount"));

// AA reports weights in percentage points; composite scores use fractions.
export const indexWeight = Schema.Finite.check(
  Schema.isGreaterThanOrEqualTo(0, { message: "Methodology weights must be nonnegative" }),
).pipe(Schema.brand("IndexWeight"));
export const weight = Schema.Finite.check(
  Schema.isBetween({ minimum: 0, maximum: 1 }, { message: "Invalid Opifex Score weights" }),
).pipe(Schema.brand("Weight"));
export const passRate = Schema.Finite.check(
  Schema.isBetween({ minimum: 0, maximum: 1 }, { message: "Invalid benchmark score" }),
).pipe(Schema.brand("PassRate"));
export const scorePoints = Schema.Finite.check(
  Schema.isBetween({ minimum: -100, maximum: 100 }, { message: "Invalid benchmark score" }),
).pipe(Schema.brand("ScorePoints"));
