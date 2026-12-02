# Kopesha

**Apache Fineract to Stellar, for microfinance lenders and SACCOs.**

Fineract is the open-source core banking system many microfinance lenders run on. Kopesha connects it to
Stellar: when a loan is disbursed in Fineract, the borrower is paid in USDC. Every loan gets its own
repayment address, so when the borrower pays it the repayment lands on the right loan with no memo to get
wrong, and it is booked back into Fineract automatically. A report then checks Fineract's books against the
Stellar ledger and shows anything that does not agree.

This repository is the place to start: it runs the whole thing on your machine against Stellar's testnet.

## Why Stellar

- **Muxed addresses.** One Stellar account, one repayment address per loan. The borrower pays an address, not
  an account plus a memo, and the lender can tell which loan a payment is for from the payment itself.
- **Path payments.** A borrower can pay in a local stablecoin while the lender receives exactly the USDC owed.
  The exchange happens inside the payment, and the borrower sets the most they will pay.

## Try it

You need Docker with Compose v2, Node 22 and git. It takes about ten minutes, most of it waiting for Fineract
to start.

```sh
git clone https://github.com/kopesha/demo.git && cd demo
npm ci

npm run bootstrap:testnet        # creates the testnet accounts and writes .env
docker compose up -d --build     # Fineract, its database, the connector and its database
docker compose ps                # wait until fineract shows (healthy), about two minutes

npm run seed                     # a loan product, a borrower and the webhook that connects Fineract to the connector
npm run demo                     # the whole journey, ending with a reconciliation
```

`npm run demo` creates a loan, approves it and disburses it in Fineract, then you watch the connector work:

```
1. Create a 25 USD loan for the demo borrower, approve it and disburse it in Fineract

2. Fineract tells the connector. It gives the loan its own repayment address and notes it on the loan
   Kopesha repayment address (pay USDC here): MCL2EH5Y2L4Y6QE75RTNR4OJS5D4FQA5UAEFCRERGHD2P6CQTQSBEAAAAAAAAAAAAINV2

3. The connector pays the borrower in USDC on Stellar
   Kopesha paid out 25 USDC to GB65HNNW7J5UXZOWBYR5SUOP5NR7WQ363O5W7I32U5NU6FCAKSRDPXSY
   https://stellar.expert/explorer/testnet/tx/2c90d9f3...

4. The borrower repays 4 USDC straight to the loan's address
5. The borrower repays 2 USDC while paying in the local stablecoin, KESX
   lender receives exactly 2 USDC, borrower pays about 260.0000000 KESX

6. The connector books both repayments in Fineract
   repayment 4 booked with external id stellar-25856669489598465
   repayment 2 booked with external id stellar-25856673784545281
   outstanding on the loan: 19.76 USD

7. Reconcile Fineract's books against the Stellar ledger
   matched 3, in Fineract not on Stellar 0, on Stellar not in Fineract 0
   Everything matches.
```

Every Stellar link opens the real transaction on the testnet explorer.

### Poke at it

```sh
npm run repay -- --loan 2 --amount 3                      # repay a loan yourself, in USDC
npm run repay -- --loan 2 --amount 3 --pay-with KESX      # or by spending the local stablecoin
docker compose exec connector node dist/cli/reconcile.js  # reconcile again, add --format csv for a spreadsheet
docker compose logs -f connector                          # watch the connector work
```

Fineract is at `http://localhost:8080/fineract-provider/api/v1`, with the login `mifos` / `password` and the
header `Fineract-Platform-TenantId: default`. This stack does not include Fineract's web app.

To break something on purpose and watch the report catch it, type a repayment into Fineract by hand, or send
USDC from the treasury to someone. The connector's [README](https://github.com/kopesha/connector#reconciliation)
explains each state the report can show.

## How it works

```
                    approve / disburse webhook
   Fineract  ────────────────────────────────────▶  connector  ──── USDC payout ────▶  borrower
      ▲                                                  │                               (Stellar)
      │                                                  │
      │   repayment booked, external id                  │  watches the treasury account
      │   "stellar-<operation id>"                       ▼  for incoming payments
      └──────────────────────────────────────────  repayment listener  ◀──── repayment, in USDC
                                                                          or a path payment in KESX
```

1. A loan is approved in Fineract. The connector gives it a muxed repayment address and notes it on the loan.
2. The loan is disbursed. The connector pays the borrower in USDC, once, even if it crashes and retries.
3. The borrower repays the loan's address, in USDC or by path payment in the local stablecoin.
4. The connector sees the payment on Stellar and books it in Fineract, once, even if it crashes and retries.
5. The reconciliation report lines up Fineract's journal entries with the Stellar ledger.

Fineract has no USDC currency, so loans are booked in USD at 1 to 1.

## The repositories

| Repository | What it is |
|---|---|
| [kopesha/demo](https://github.com/kopesha/demo) | This one: the Docker stack, seed data and the scripted demo |
| [kopesha/connector](https://github.com/kopesha/connector) | The service. How it works, its settings, what to do when something needs attention |
| [kopesha/fineract](https://github.com/kopesha/fineract) | A typed Fineract client and webhook helpers, usable on their own |
| [kopesha/stellar](https://github.com/kopesha/stellar) | Muxed addresses, retry-safe payouts, path payments and a payment reader, usable on their own |

## What is in this repository

| | |
|---|---|
| `docker-compose.yml` | Fineract 1.12.1, its Postgres, the connector and its Postgres |
| `npm run bootstrap:testnet` | Creates an issuer, a treasury, a borrower and a market maker on the testnet, a test USDC and a test local stablecoin (KESX at 130 per USDC), and writes `.env` and `.env.testnet`. Safe to run again |
| `npm run seed` | Creates the GL accounts, a USD loan product with cash accounting, a borrower with a Stellar address, and the Fineract webhook. Safe to run again |
| `npm run demo` | The journey above. `--amount 40` for a different loan size, `--no-reconcile` to skip the report |
| `npm run repay` | Plays the borrower |

The keys: `.env.testnet` holds all four accounts' secret keys. `.env` holds only the treasury's secret key, the
one thing the connector needs to sign payouts, plus public values and the webhook secret. Both are created
readable by you only and are not committed. They are testnet keys, never use them anywhere else.

## Running the connector yourself

To work on the connector, build it from your own checkout:

```sh
CONNECTOR_CONTEXT=../connector docker compose up -d --build
```

Or run it outside Docker. Start Fineract's pieces with
`docker compose up -d fineract-db fineract kopesha-db`, run the connector from its repository with the settings
from its README, then in `.env` set `CONNECTOR_URL=http://host.docker.internal:3000` and run `npm run seed`.
Start the connector before the seed: Fineract calls the webhook address while saving it, and refuses to save
a hook it cannot reach.

## If something does not work

- **`url.invalid` or "could not reach the webhook url" from the seed.** The connector is not running yet, or
  `CONNECTOR_URL` is not an address the Fineract container can reach. Start the connector first.
- **The demo waits and gives up on step 2 or 3.** The connector did not do its part. Read
  `docker compose logs connector`, and look at its `exceptions` table, which says why: no Stellar address,
  no USDC trustline, an empty treasury.
- **"no path found" when repaying in KESX.** The order book offer from the bootstrap is gone or too small.
  `npm run bootstrap:testnet` puts it back.
- **Timeouts talking to Stellar.** The testnet is sometimes slow. The scripts retry, run it again.

## Contributing

See [CONTRIBUTING](CONTRIBUTING.md). There is a list of work that would help.

## License

Apache-2.0, see [LICENSE](LICENSE).
