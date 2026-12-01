// Seeds a fresh Fineract with what the demo needs. Safe to run twice.
import { FineractError, createFineractClient, formatFineractDate } from "@kopesha/fineract";

const client = createFineractClient({
  baseUrl: process.env.FINERACT_BASE_URL ?? "http://localhost:8080",
  tenant: process.env.FINERACT_TENANT ?? "default",
  user: process.env.FINERACT_USER ?? "mifos",
  password: process.env.FINERACT_PASSWORD ?? "password",
});

const FMT = { dateFormat: "dd MMMM yyyy", locale: "en" };
const today = formatFineractDate(new Date());

const DEMO_CLIENT_REF = "kopesha-demo-borrower";
const DEMO_LOAN_REF = "kopesha-demo-loan-1";
const PRODUCT_SHORT_NAME = "KUSD";
const DATATABLE = "stellar_client";

// type ids: 1 asset, 2 liability, 4 income, 5 expense
const ACCOUNTS = {
  treasury: { glCode: "11000", name: "Stellar treasury (USDC)", type: 1 },
  portfolio: { glCode: "11100", name: "Loan portfolio", type: 1 },
  overpayment: { glCode: "21000", name: "Overpayment liability", type: 2 },
  suspense: { glCode: "11200", name: "Transfers in suspense", type: 1 },
  interest: { glCode: "41000", name: "Interest income", type: 4 },
  fees: { glCode: "42000", name: "Fee income", type: 4 },
  penalties: { glCode: "43000", name: "Penalty income", type: 4 },
  recovery: { glCode: "44000", name: "Recovery income", type: 4 },
  writeOff: { glCode: "51000", name: "Loan write-offs", type: 5 },
} as const;

type AccountKey = keyof typeof ACCOUNTS;

async function ensureAccounts(): Promise<Record<AccountKey, number>> {
  const existing = await client.request<{ id: number; glCode: string }[]>("GET", "/glaccounts");
  const ids = {} as Record<AccountKey, number>;
  for (const [key, a] of Object.entries(ACCOUNTS) as [AccountKey, (typeof ACCOUNTS)[AccountKey]][]) {
    const found = existing.find((e) => e.glCode === a.glCode);
    if (found) {
      ids[key] = found.id;
      continue;
    }
    const created = await client.request<{ resourceId: number }>("POST", "/glaccounts", {
      body: { name: a.name, glCode: a.glCode, type: a.type, usage: 1, manualEntriesAllowed: true },
    });
    ids[key] = created.resourceId;
  }
  return ids;
}

async function ensureProduct(gl: Record<AccountKey, number>): Promise<number> {
  const products = await client.request<{ id: number; shortName: string }[]>("GET", "/loanproducts");
  const found = products.find((p) => p.shortName === PRODUCT_SHORT_NAME);
  if (found) return found.id;

  const created = await client.request<{ resourceId: number }>("POST", "/loanproducts", {
    body: {
      name: "Kopesha USDC loan",
      shortName: PRODUCT_SHORT_NAME,
      // 1 USDC is booked as 1 USD, Fineract has no USDC currency
      currencyCode: "USD",
      digitsAfterDecimal: 2,
      inMultiplesOf: 0,
      principal: 100,
      minPrincipal: 10,
      maxPrincipal: 5000,
      numberOfRepayments: 3,
      repaymentEvery: 1,
      repaymentFrequencyType: 2,
      interestRatePerPeriod: 1.5,
      interestRateFrequencyType: 2,
      amortizationType: 1,
      interestType: 0,
      interestCalculationPeriodType: 1,
      transactionProcessingStrategyCode: "mifos-standard-strategy",
      daysInYearType: 1,
      daysInMonthType: 1,
      isInterestRecalculationEnabled: false,
      // cash based, so every disbursement and repayment writes journal entries
      accountingRule: 2,
      fundSourceAccountId: gl.treasury,
      loanPortfolioAccountId: gl.portfolio,
      transfersInSuspenseAccountId: gl.suspense,
      interestOnLoanAccountId: gl.interest,
      incomeFromFeeAccountId: gl.fees,
      incomeFromPenaltyAccountId: gl.penalties,
      incomeFromRecoveryAccountId: gl.recovery,
      writeOffAccountId: gl.writeOff,
      overpaymentLiabilityAccountId: gl.overpayment,
      locale: "en",
    },
  });
  return created.resourceId;
}

async function ensureStellarDatatable() {
  // GET on a missing datatable answers 200 with an empty body, so look at the list instead
  const tables = await client.request<{ registeredTableName: string }[]>("GET", "/datatables");
  if (tables.some((t) => t.registeredTableName === DATATABLE)) return;
  await client.request("POST", "/datatables", {
    body: {
      datatableName: DATATABLE,
      apptableName: "m_client",
      entitySubType: "PERSON",
      multiRow: false,
      columns: [{ name: "stellar_address", type: "String", length: 56, mandatory: false }],
    },
  });
}

async function ensureClient(): Promise<number> {
  const res = await client.request<{ pageItems: { id: number }[] }>("GET", "/clients", {
    query: { externalId: DEMO_CLIENT_REF },
  });
  if (res.pageItems[0]) return res.pageItems[0].id;
  const created = await client.request<{ clientId: number }>("POST", "/clients", {
    body: {
      officeId: 1,
      firstname: "Amina",
      lastname: "Demo",
      externalId: DEMO_CLIENT_REF,
      legalFormId: 1,
      active: true,
      activationDate: today,
      ...FMT,
    },
  });
  return created.clientId;
}

async function setStellarAddress(clientId: number, address: string) {
  const path = `/datatables/${DATATABLE}/${clientId}`;
  const body = { stellar_address: address, ...FMT };
  try {
    await client.request("POST", path, { body });
  } catch (createErr) {
    // a row may already exist, in which case update it
    try {
      await client.request("PUT", path, { body });
    } catch {
      throw createErr;
    }
  }
}

async function ensureLoan(clientId: number, productId: number): Promise<number> {
  const res = await client.request<{ pageItems: { id: number }[] }>("GET", "/loans", {
    query: { externalId: DEMO_LOAN_REF },
  });
  if (res.pageItems[0]) return res.pageItems[0].id;
  // left pending approval on purpose, approving it is the first step of the demo
  const created = await client.request<{ loanId: number }>("POST", "/loans", {
    body: {
      clientId,
      productId,
      externalId: DEMO_LOAN_REF,
      principal: 100,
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
  return created.loanId;
}

// Fineract only accepts a url ending in a slash and has no secret field, so the secret is a path segment
async function ensureWebhook() {
  const secret = process.env.WEBHOOK_SECRET;
  if (!secret) {
    console.warn("WEBHOOK_SECRET not set, Fineract will not tell the connector about approvals and disbursements");
    return undefined;
  }
  // the address as the Fineract container sees it, not as your shell does
  const base = (process.env.CONNECTOR_URL ?? "http://host.docker.internal:3000").replace(/\/+$/, "");
  return client.ensureWebhook({ displayName: "kopesha", url: `${base}/webhooks/fineract/${secret}/` });
}

async function main() {
  const address = process.env.BORROWER_STELLAR_ADDRESS;
  if (address && !/^G[A-Z2-7]{55}$/.test(address)) {
    throw new Error("BORROWER_STELLAR_ADDRESS is not a valid Stellar public key");
  }

  const gl = await ensureAccounts();
  const productId = await ensureProduct(gl);
  await ensureStellarDatatable();
  const clientId = await ensureClient();
  if (address) await setStellarAddress(clientId, address);
  else console.warn("BORROWER_STELLAR_ADDRESS not set, the borrower has no Stellar address yet");
  const loanId = await ensureLoan(clientId, productId);
  const hook = await ensureWebhook();

  console.log(JSON.stringify({ productId, clientId, loanId, webhook: hook, glAccounts: gl }, null, 2));
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  if (e instanceof FineractError) {
    for (const f of e.errors) console.error(`  ${f.parameterName ?? "-"}: ${f.defaultUserMessage}`);
  }
  process.exit(1);
});
