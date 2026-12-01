// Sets up the Stellar testnet accounts and assets the demo uses.
// Secret keys are kept in .env.testnet (owner read only) and never printed.
import {
  Keypair,
  LOCAL_PER_USDC,
  TESTNET,
  bootstrapTestnet,
  createStellar,
  readEnvFile,
  writeSecretFile,
} from "@kopesha/stellar";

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

const assets = await bootstrapTestnet(createStellar(TESTNET), keys, { log: (l) => console.log(l) });

console.log("\nPublic keys");
for (const n of NAMES) console.log(`  ${n.toLowerCase().padEnd(9)} ${keys[n.toLowerCase() as Role].publicKey()}`);
console.log(`\nUSDC issuer (for USDC_ISSUER in the connector): ${assets.usdc.getIssuer()}`);
console.log(`Local stablecoin ${assets.local.getCode()}, ${LOCAL_PER_USDC} per USDC`);
console.log(`\nSecrets are in ${FILE}`);
