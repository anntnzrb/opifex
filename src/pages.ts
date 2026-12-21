import { mkdir, writeFile } from "node:fs/promises";
import { rules } from "./core/rules.ts";
import { decodeSnapshot } from "./source/schema.ts";
import { assertCoverage, decodeHealth, health } from "./source/population.ts";
import { deploymentVersion, shouldDeploy } from "./source/deployment.ts";

const [path, event, live, baseline] = Bun.argv.slice(2);
if (path === undefined || event === undefined || live === undefined)
  throw new Error("Expected snapshot, event and live version");
const snapshot = decodeSnapshot(await Bun.file(path).json());
const current = health(snapshot);
if (baseline !== undefined) {
  const previous = decodeHealth(await Bun.file(baseline).json());
  assertCoverage(current, previous, rules.minimumScoredPopulationRatio);
} else if (live && !/^[a-f0-9]{64} [a-f0-9]{64}$/u.test(live)) {
  throw new Error("Missing health.json for the deployed version");
}
const version = deploymentVersion(snapshot);
const deploy = shouldDeploy(event, version, live);
if (deploy) {
  await mkdir("site", { recursive: true });
  await writeFile("site/health.json", JSON.stringify(current));
  await writeFile("site/version.txt", `${version}\n`);
}
console.log(`deploy=${deploy}`);
