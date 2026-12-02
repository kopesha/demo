# Contributing to Kopesha

Kopesha is four small repositories, see the [README](README.md). Pick the one your change belongs to:

| Change | Repository |
|---|---|
| An event handler, payouts, repayments, the reconciliation report | [connector](https://github.com/kopesha/connector) |
| Talking to Fineract: a new call, webhook or journal helper | [fineract](https://github.com/kopesha/fineract) |
| Talking to Stellar: addresses, payments, reading the ledger | [stellar](https://github.com/kopesha/stellar) |
| The demo, the Docker stack, the scripts | here |

The connector's [CONTRIBUTING](https://github.com/kopesha/connector/blob/main/CONTRIBUTING.md) covers what a
change needs, mainly tests for the unhappy paths and checking against the real systems.

## Working across repositories

The connector and this repository install the two libraries from GitHub. To try a library change, build it and
point the dependent repository at your checkout:

```sh
cd fineract && npm ci && npm run build
cd ../connector && npm install ../fineract
```

Do not commit that change to `package.json`.

## Where help is wanted

Each of these is a self-contained piece of work, and the first few need no Stellar knowledge.

- **A screen or API for the connector's `exceptions` table**, with a retry button for failed payouts and
  repayments. Today they are fixed with SQL, see the connector README.
- **Close the loan** in Fineract when it is fully repaid.
- **Reconcile a date range**, and on a schedule, with the report sent somewhere.
- **A write-off handler.** A write-off in Fineract should be reflected on the Stellar side.
- **Savings deposits** using the same muxed address per account.
- **Fiat cash-out through an anchor** (SEP-24 or SEP-31), so a borrower can turn USDC into local money.
- **Docker hardening** for the connector image and the compose stack: non-default passwords, secrets handling.
- **More Fineract versions.** This is tested against 1.12.1 only.

Open an issue before starting anything large, and say which one you are taking.

## Security

Never put a secret key in an issue, a pull request, a log or a test. If you find a security problem, tell the
maintainers privately before posting it.
