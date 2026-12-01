// Plays the borrower: pays a loan's repayment address in USDC, or in the local stablecoin
// (the lender still receives exactly the USDC owed). Keys come from .env.testnet and are never printed.
//
//   npm run repay -- --loan 7 --amount 5
//   npm run repay -- --loan 7 --amount 5 --pay-with KESX
import { parseArgs } from "node:util";
import {
  Keypair,
  LOCAL_CODE,
  NoPathError,
  TESTNET,
  buildRepayment,
  createStellar,
  muxedAddressForLoan,
  readEnvFile,
  testnetAssets,
} from "@kopesha/stellar";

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

const env = readEnvFile(process.env.TESTNET_ENV_FILE ?? ".env.testnet");
for (const k of ["BORROWER_SECRET", "TREASURY_SECRET", "ISSUER_SECRET"]) {
  if (!env[k]) {
    console.error(`${k} not found, run npm run bootstrap:testnet first`);
    process.exit(1);
  }
}

const borrower = Keypair.fromSecret(env.BORROWER_SECRET!);
const treasury = Keypair.fromSecret(env.TREASURY_SECRET!).publicKey();
const { usdc, local } = testnetAssets(Keypair.fromSecret(env.ISSUER_SECRET!).publicKey());

const payWith = { USDC: usdc, [LOCAL_CODE]: local }[values["pay-with"]!.toUpperCase()];
if (!payWith) {
  console.error(`--pay-with must be USDC or ${LOCAL_CODE}`);
  process.exit(1);
}

const destination = muxedAddressForLoan(treasury, values.loan);
const s = createStellar(TESTNET);

try {
  const { tx, quote } = await buildRepayment(s, {
    source: borrower,
    destination,
    asset: usdc,
    amount: values.amount,
    payWith,
    slippageBps: Number(values["slippage-bps"]),
    memoText: `loan ${values.loan}`,
  });
  console.log(`paying loan ${values.loan} at ${destination}`);
  if (quote) console.log(`lender receives ${values.amount} USDC, you pay about ${quote.sendAmount} ${quote.sendAsset.getCode()} (at most ${quote.sendMax})`);
  const res = await s.submit(tx);
  console.log(`done: ${res.hash}, ledger ${res.ledger}`);
  console.log(`https://stellar.expert/explorer/testnet/tx/${res.hash}`);
} catch (e) {
  if (e instanceof NoPathError) console.error(e.message);
  else console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
}
