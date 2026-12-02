import { existsSync } from "node:fs";
import { createFineractClient } from "@kopesha/fineract";
import {
  Keypair,
  LOCAL_CODE,
  TESTNET,
  buildRepayment,
  createStellar,
  muxedAddressForLoan,
  readEnvFile,
  testnetAssets,
  type RepaymentQuote,
} from "@kopesha/stellar";

/** Settings the scripts share with docker compose live in .env. */
export const DOTENV = process.env.DEMO_ENV_FILE ?? ".env";

export function loadDotEnv() {
  if (existsSync(DOTENV)) process.loadEnvFile(DOTENV);
}

export function fineractFromEnv() {
  return createFineractClient({
    baseUrl: process.env.FINERACT_BASE_URL ?? "http://localhost:8080",
    tenant: process.env.FINERACT_TENANT ?? "default",
    user: process.env.FINERACT_USER ?? "mifos",
    password: process.env.FINERACT_PASSWORD ?? "password",
  });
}

export const explorerUrl = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;

/** The testnet accounts from `npm run bootstrap:testnet`. Secrets are read here and never printed. */
export function loadTestnetKeys(file = process.env.TESTNET_ENV_FILE ?? ".env.testnet") {
  const env = readEnvFile(file);
  for (const k of ["BORROWER_SECRET", "TREASURY_SECRET", "ISSUER_SECRET"]) {
    if (!env[k]) throw new Error(`${k} not found in ${file}, run npm run bootstrap:testnet first`);
  }
  const { usdc, local } = testnetAssets(Keypair.fromSecret(env.ISSUER_SECRET!).publicKey());
  return {
    borrower: Keypair.fromSecret(env.BORROWER_SECRET!),
    treasury: Keypair.fromSecret(env.TREASURY_SECRET!).publicKey(),
    usdc,
    local,
  };
}

export type PayWith = "USDC" | typeof LOCAL_CODE;

export interface Repayment {
  destination: string;
  hash: string;
  ledger: number;
  quote?: RepaymentQuote;
}

/** Plays the borrower: pays a loan's repayment address in USDC, or in the local stablecoin. */
export async function repayOnChain(
  keys: ReturnType<typeof loadTestnetKeys>,
  loanId: number | string,
  amount: string,
  payWith: PayWith = "USDC",
  slippageBps = 100,
): Promise<Repayment> {
  const s = createStellar(TESTNET);
  const destination = muxedAddressForLoan(keys.treasury, loanId);
  const { tx, quote } = await buildRepayment(s, {
    source: keys.borrower,
    destination,
    asset: keys.usdc,
    amount,
    payWith: payWith === "USDC" ? keys.usdc : keys.local,
    slippageBps,
    memoText: `loan ${loanId}`,
  });
  const res = await s.submit(tx);
  return { destination, hash: res.hash, ledger: res.ledger, quote };
}
