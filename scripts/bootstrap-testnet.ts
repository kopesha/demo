// Sets up the Stellar testnet accounts and assets the demo uses.
// Secret keys are kept in .env.testnet (owner read only) and never printed.
import { randomBytes } from "node:crypto";
import {
  Keypair,
  LOCAL_PER_USDC,
  TESTNET,
  bootstrapTestnet,
  createStellar,
  readEnvFile,
  writeSecretFile,
} from "@kopesha/stellar";
import { DOTENV } from "./lib.js";

const FILE = process.env.TESTNET_ENV_FILE ?? ".env.testnet";
const NAMES = ["ISSUER", "TREASURY", "BORROWER", "MAKER"] as const;
type Role = Lowercase<(typeof NAMES)[number]>;

const saved = readEnvFile(FILE);
const keys = Object.fromEntries(
  NAMES.map((n) => [n.toLowerCase(), saved[`${n}_SECRET`] ? Keypair.fromSecret(saved[`${n}_SECRET`]!) : Keypair.random()]),
) as Record<Role, Keypair>;

// saved before the network is touched, so a failed run never loses a generated key
writeSecretFile(
  FILE,
  Object.fromEntries(NAMES.map((n) => [`${n}_SECRET`, keys[n.toLowerCase() as Role].secret()])),
  "Testnet keys for the Kopesha demo. Do not commit, do not reuse on mainnet.",
);

const dotenv = readEnvFile(DOTENV);
const webhookSecret = dotenv.WEBHOOK_SECRET || randomBytes(16).toString("hex");
if (process.env.GITHUB_ACTIONS === "true") {
  for (const key of Object.values(keys)) console.log(`::add-mask::${key.secret()}`);
  console.log(`::add-mask::${webhookSecret}`);
}

const assets = await bootstrapTestnet(createStellar(TESTNET), keys, { log: (l) => console.log(l) });

// What docker compose and the other scripts need. Only the treasury key goes in, the borrower's, the
// issuer's and the market maker's secrets stay in the testnet file and never reach the lender's service.
writeSecretFile(
  DOTENV,
  {
    ...dotenv,
    TREASURY_SECRET: keys.treasury.secret(),
    USDC_ISSUER: keys.issuer.publicKey(),
    BORROWER_STELLAR_ADDRESS: keys.borrower.publicKey(),
    WEBHOOK_SECRET: webhookSecret,
    CONNECTOR_URL: dotenv.CONNECTOR_URL || "http://connector:3000",
  },
  "Written by npm run bootstrap:testnet, read by docker compose and the demo scripts. Do not commit.",
);

console.log("\nPublic keys");
for (const n of NAMES) console.log(`  ${n.toLowerCase().padEnd(9)} ${keys[n.toLowerCase() as Role].publicKey()}`);
console.log(`\nUSDC issuer: ${keys.issuer.publicKey()}`);
console.log(`Local stablecoin ${assets.local.getCode()}, ${LOCAL_PER_USDC} per USDC`);
console.log(`\nTestnet secrets are in ${FILE}, the connector settings are in ${DOTENV}`);
