// Runs the whole journey on a loan: approve, disburse, repay in USDC, repay in the local stablecoin,
// then reconcile. Needs the stack, the connector and the seed data running, see the README.
//
//   npm run demo
//   npm run demo -- --amount 40 --no-reconcile
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { formatFineractDate } from "@kopesha/fineract";
import { explorerUrl, fineractFromEnv, loadDotEnv, loadTestnetKeys, repayOnChain } from "./lib.js";

loadDotEnv();

const { values } = parseArgs({ options: { amount: { type: "string", default: "25" }, "no-reconcile": { type: "boolean" } } });
const principal = Number(values.amount);
if (!Number.isFinite(principal) || principal < 10) {
  console.error("--amount must be a number of at least 10, the loan product's minimum");
  process.exit(1);
}

const fineract = fineractFromEnv();
const FMT = { dateFormat: "dd MMMM yyyy", locale: "en" };
const today = formatFineractDate(new Date());
const step = (n: number, text: string) => console.log(`\n${n}. ${text}`);
const fail = (msg: string): never => {
  console.error(`\n${msg}`);
  process.exit(1);
};

async function waitFor<T>(what: string, hint: string, check: () => Promise<T | undefined>, seconds = 90): Promise<T> {
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    const found = await check();
    if (found !== undefined) return found;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return fail(`Gave up waiting for ${what}. ${hint}`);
}

const notes = async (loanId: number) => (await fineract.request<{ note: string }[]>("GET", `/loans/${loanId}/notes`)).map((n) => n.note);

// before touching anything, make sure the pieces are there
const keys = (() => {
  try {
    return loadTestnetKeys();
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
})();
const demoClient = await fineract
  .request<{ pageItems: { id: number }[] }>("GET", "/clients", { query: { externalId: "kopesha-demo-borrower" } })
  .catch(() => fail("Cannot reach Fineract. Start the stack first, see the README."));
const clientId = demoClient.pageItems[0]?.id ?? fail("The demo borrower does not exist yet. Run npm run seed.");
const productId = (await fineract.request<{ id: number; shortName: string }[]>("GET", "/loanproducts")).find((p) => p.shortName === "KUSD")?.id ?? fail("The loan product is missing. Run npm run seed.");
if (!(await fineract.listHooks()).some((h) => h.displayName === "kopesha")) {
  fail("Fineract has no Kopesha webhook, so the connector would never hear about the loan. Start the connector, then run npm run seed.");
}

step(1, `Create a ${principal} USD loan for the demo borrower, approve it and disburse it in Fineract`);
const created = await fineract.request<{ loanId: number }>("POST", "/loans", {
  body: {
    clientId,
    productId,
    externalId: `kopesha-demo-${Date.now()}`,
    principal,
    loanTermFrequency: 3,
    loanTermFrequencyType: 2,
    numberOfRepayments: 3,
    repaymentEvery: 1,
    repaymentFrequencyType: 2,
    interestRatePerPeriod: 1.5,
    amortizationType: 1,
    interestType: 0,
    interestCalculationPeriodType: 1,
    transactionProcessingStrategyCode: "mifos-standard-strategy",
    loanType: "individual",
    expectedDisbursementDate: today,
    submittedOnDate: today,
    ...FMT,
  },
});
const loanId = created.loanId;
await fineract.request("POST", `/loans/${loanId}`, { query: { command: "approve" }, body: { approvedOnDate: today, ...FMT } });

step(2, "Fineract tells the connector. It gives the loan its own repayment address and notes it on the loan");
const addressNote = await waitFor("the connector to note the repayment address", "Is the connector running, and does the webhook point at it?", async () =>
  (await notes(loanId)).find((n) => n.includes("repayment address")),
);
console.log(`   ${addressNote}`);

await fineract.request("POST", `/loans/${loanId}`, { query: { command: "disburse" }, body: { actualDisbursementDate: today, ...FMT } });

step(3, "The connector pays the borrower in USDC on Stellar");
const payoutNote = await waitFor("the USDC payout", "Does the treasury hold USDC, and does the borrower have a USDC trustline? See the connector's exceptions table.", async () =>
  (await notes(loanId)).find((n) => n.includes("paid out")),
);
const payoutHash = /transaction ([0-9a-f]{64})/.exec(payoutNote)?.[1];
console.log(`   ${payoutNote.split(". ")[0]}`);
if (payoutHash) console.log(`   ${explorerUrl(payoutHash)}`);

step(4, "The borrower repays 4 USDC straight to the loan's address");
const direct = await repayOnChain(keys, loanId, "4");
console.log(`   ${explorerUrl(direct.hash)}`);

step(5, "The borrower repays 2 USDC while paying in the local stablecoin, KESX");
const path = await repayOnChain(keys, loanId, "2", "KESX");
console.log(`   lender receives exactly 2 USDC, borrower pays about ${path.quote?.sendAmount} KESX`);
console.log(`   ${explorerUrl(path.hash)}`);

step(6, "The connector books both repayments in Fineract");
const loan = await waitFor("the repayments to be booked in Fineract", "Is the connector running? See its exceptions table.", async () => {
  const l = await fineract.getLoan(loanId, { associations: ["transactions"] });
  return (l.transactions ?? []).filter((t) => t.externalId?.startsWith("stellar-")).length >= 2 ? l : undefined;
});
for (const t of loan.transactions ?? []) {
  if (t.externalId?.startsWith("stellar-")) console.log(`   repayment ${t.amount} booked with external id ${t.externalId}`);
}
console.log(`   outstanding on the loan: ${loan.summary?.totalOutstanding} USD`);

if (values["no-reconcile"]) process.exit(0);

step(7, "Reconcile Fineract's books against the Stellar ledger");
const cmd = process.env.RECONCILE_COMMAND ?? "docker compose exec -T connector node dist/cli/reconcile.js";
console.log(`   ${cmd}\n`);
const r = spawnSync("sh", ["-c", cmd], { stdio: "inherit" });
if (r.status !== 0) {
  console.error("\nThe report found something to look at, or could not run. Earlier runs on the same stack can leave entries behind.");
  process.exit(r.status ?? 1);
}
console.log("\nEverything matches.");
