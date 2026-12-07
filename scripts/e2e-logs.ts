import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { readEnvFile } from "@kopesha/stellar";

const program = process.env.E2E_COMPOSE ?? "docker";
const prefix = process.env.E2E_COMPOSE ? [] : ["compose"];
const fileNames = [process.env.DEMO_ENV_FILE ?? ".env", process.env.TESTNET_ENV_FILE ?? ".env.testnet"];
const secrets = fileNames.flatMap((file) => existsSync(file) ? Object.entries(readEnvFile(file)).filter(([name]) => name.endsWith("_SECRET")).map(([, value]) => value).filter(Boolean) : []);
const readLogs = (...services: string[]) => {
  const result = spawnSync(program, [...prefix, "logs", "--no-color", ...services], { encoding: "utf8", maxBuffer: 50 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(`Could not collect compose logs: ${result.error?.message ?? result.stderr}`);
  return result.stdout;
};
if (process.argv[2] === "check") {
  const logs = readLogs("connector");
  if (secrets.some((secret) => logs.includes(secret))) throw new Error("A secret appeared in the connector logs");
  if (logs.split("\n").some((line) => /"level"\s*:\s*(?:50|60|"error"|"fatal")/i.test(line))) throw new Error("Connector logs contain error or fatal level entries");
  console.log("Connector logs contain no secrets or error level entries");
} else if (process.argv[2] === "collect") {
  let logs = readLogs();
  for (const secret of secrets) logs = logs.split(secret).join("[REDACTED]");
  logs = logs.replace(/S[A-Z2-7]{55}/g, "[REDACTED]");
  writeFileSync("e2e-compose.log", logs, { mode: 0o600 });
  console.log("Sanitized compose logs saved");
} else {
  throw new Error("Usage: e2e-logs.ts check|collect");
}
