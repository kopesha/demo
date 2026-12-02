// Plays the borrower: pays a loan's repayment address in USDC, or in the local stablecoin
// (the lender still receives exactly the USDC owed). Keys come from .env.testnet and are never printed.
//
//   npm run repay -- --loan 7 --amount 5
//   npm run repay -- --loan 7 --amount 5 --pay-with KESX
import { parseArgs } from "node:util";
import { LOCAL_CODE, NoPathError } from "@kopesha/stellar";
import { explorerUrl, loadDotEnv, loadTestnetKeys, repayOnChain, type PayWith } from "./lib.js";

loadDotEnv();

const { values } = parseArgs({
  options: {
    loan: { type: "string" },
    amount: { type: "string" },
    "pay-with": { type: "string", default: "USDC" },
    "slippage-bps": { type: "string", default: "100" },
  },
});

if (!values.loan || !values.amount) {
  console.error("usage: npm run repay -- --loan <fineract loan id> --amount <USDC> [--pay-with USDC|KESX] [--slippage-bps 100]");
  process.exit(1);
}

const payWith = values["pay-with"]!.toUpperCase();
if (payWith !== "USDC" && payWith !== LOCAL_CODE) {
  console.error(`--pay-with must be USDC or ${LOCAL_CODE}`);
  process.exit(1);
}

try {
  const keys = loadTestnetKeys();
  const r = await repayOnChain(keys, values.loan, values.amount, payWith as PayWith, Number(values["slippage-bps"]));
  console.log(`paying loan ${values.loan} at ${r.destination}`);
  if (r.quote) console.log(`lender receives ${values.amount} USDC, you pay about ${r.quote.sendAmount} ${r.quote.sendAsset.getCode()} (at most ${r.quote.sendMax})`);
  console.log(`done: ${r.hash}, ledger ${r.ledger}`);
  console.log(explorerUrl(r.hash));
} catch (e) {
  console.error(e instanceof NoPathError || e instanceof Error ? e.message : e);
  process.exitCode = 1;
}
