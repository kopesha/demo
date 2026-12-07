import { execFileSync, spawnSync } from "node:child_process";
import { formatFineractDate } from "@kopesha/fineract";
import { fineractFromEnv, loadDotEnv, loadTestnetKeys } from "./lib.js";

loadDotEnv();
const fineract = fineractFromEnv();
const keys = loadTestnetKeys();
const composeProgram = process.env.E2E_COMPOSE ?? "docker";
const composePrefix = process.env.E2E_COMPOSE ? [] : ["compose"];
const compose = (...args: string[]) => execFileSync(composeProgram, [...composePrefix, ...args], { encoding: "utf8" }).trim();
const sql = (query: string) => compose("exec", "-T", "kopesha-db", "psql", "-U", "kopesha", "-d", "kopesha", "-At", "-v", "ON_ERROR_STOP=1", "-c", query);
const assert = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(what: string, check: () => Promise<boolean>, seconds = 120) {
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    if (await check()) return;
    await pause(2000);
  }
  throw new Error(`Timed out waiting for ${what}`);
}
async function balance() {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(`https://horizon-testnet.stellar.org/accounts/${keys.borrower.publicKey()}`, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const account = await response.json() as { balances: { asset_code?: string; asset_issuer?: string; balance: string }[] };
      const asset = account.balances.find((b) => b.asset_code === keys.usdc.getCode() && b.asset_issuer === keys.usdc.getIssuer());
      if (!asset) throw new Error("borrower USDC trustline missing");
      return asset.balance;
    } catch (error) { lastError = error; await pause(3000); }
  }
  throw new Error(`Horizon testnet unavailable or invalid account response: ${String(lastError)}`);
}
const loanId = Number(sql("select fineract_loan_id from payouts order by id desc limit 1"));
assert(Number.isSafeInteger(loanId) && loanId > 0, "No demo payout found");
const repaymentCount = async () => (await fineract.getLoan(loanId, { associations: ["transactions"] })).transactions?.filter((t) => t.externalId?.startsWith("stellar-")).length ?? 0;
const before = await repaymentCount();
assert(before === 2, `Expected two demo repayments, found ${before}`);
console.log(`Stop connector and repay loan ${loanId}`);
compose("stop", "connector");
try {
  execFileSync("npm", ["run", "repay", "--", "--loan", String(loanId), "--amount", "3"], { stdio: "inherit" });
} finally {
  compose("start", "connector");
}
await waitFor("one repayment after connector restart", async () => (await repaymentCount()) >= before + 1);
for (let i = 0; i < 10; i++) {
  assert(await repaymentCount() === before + 1, "Repayment was booked more than once");
  await pause(2000);
}
assert(await repaymentCount() === before + 1, "Repayment was booked more than once");
console.log("Restart repayment was booked exactly once for 20 seconds");

const eventId = Number(sql("select id from webhook_events where upper(action) = 'DISBURSE' order by id desc limit 1"));
assert(Number.isSafeInteger(eventId) && eventId > 0, "No disbursement event found");
const countPayouts = () => Number(sql(`select count(*) from payouts where fineract_loan_id = ${loanId}`));
const notes = async () => (await fineract.request<{ note: string }[]>("GET", `/loans/${loanId}/notes`)).filter((n) => n.note.includes("paid out")).length;
assert(countPayouts() === 1 && await notes() === 1, "Expected one payout and one paid out note before replay");
const beforeBalance = await balance();
sql(`update webhook_events set processed_at = null, attempts = 0, next_attempt_at = now() where id = ${eventId}`);
await waitFor("replayed disbursement to finish", async () => sql(`select count(*) from webhook_events where id = ${eventId} and processed_at is not null and attempts > 0`) === "1");
await pause(5000);
assert(countPayouts() === 1 && await notes() === 1, "Replay changed payout or note count");
assert(await balance() === beforeBalance, "Replay changed borrower USDC balance");
console.log("Replayed disbursement kept one payout, one note and the same balance");

await waitFor("all events to finish", async () => sql("select count(*) from webhook_events where processed_at is null") === "0");
assert(sql("select count(*) from exceptions where status = 'open'") === "0", "Open exceptions remain");
console.log("No open exceptions or unprocessed events");

await fineract.request("POST", `/loans/${loanId}/transactions`, {
  query: { command: "repayment" },
  body: { transactionDate: formatFineractDate(new Date()), transactionAmount: 1, dateFormat: "dd MMMM yyyy", locale: "en" },
});
const result = spawnSync(composeProgram, [...composePrefix, "exec", "-T", "connector", "node", "dist/cli/reconcile.js", "--format", "json"], { encoding: "utf8" });
assert(result.status === 1, `Expected reconciliation exit 1, got ${result.status}: ${result.stderr}`);
const report = JSON.parse(result.stdout) as { summary: { byStatus: { missing_on_stellar: number } } };
assert(report.summary.byStatus.missing_on_stellar === 1, `Expected one missing_on_stellar, got ${report.summary.byStatus.missing_on_stellar}`);
console.log("Manual cash repayment produced exactly one missing_on_stellar and exit 1");
