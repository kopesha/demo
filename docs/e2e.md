# End-to-end test

The `e2e` workflow runs nightly at 02:17 UTC, after pushes to main, and on demand in GitHub Actions. It builds the connector from its main branch, starts Fineract and Postgres, seeds a fresh testnet setup, and runs the complete loan journey. It also runs on the `codex/e2e-nightly` branch while the workflow is being reviewed.

The resilience script stops the connector during a repayment and checks that Fineract records it exactly once. It replays the disbursement and checks the payout count, loan note and borrower balance. Finally it posts a cash repayment and expects reconciliation to exit 1 with one `missing_on_stellar` entry. It also checks for open exceptions, pending webhooks, error logs and secrets in connector logs.

To run locally with Node 22, Docker and Compose v2:

```sh
npm ci
npm run bootstrap:testnet
docker compose up -d --build --wait --wait-timeout 480
npm run seed
npm run demo
npx tsx scripts/e2e-resilience.ts
npx tsx scripts/e2e-logs.ts check
docker compose down -v
```

Use a fresh stack and fresh testnet accounts. The cash repayment is deliberately unmatched, so run it last. Bootstrap stores disposable keys in `.env.testnet` and `.env`; do not commit or reuse them. Always clean up the stack if a command fails.

Without Compose v2, build the connector image first and use the Compose v1 container. Pick a unique project name and ports that are free on the host:

```sh
export COMPOSE_PROJECT_NAME=kopesha-e2e-local
docker build -t "${COMPOSE_PROJECT_NAME}_connector" 'https://github.com/kopesha/connector.git#main'
cat > /tmp/kopesha-compose-v1 <<'WRAPPER'
#!/bin/sh
set -eu
project=$COMPOSE_PROJECT_NAME
case "$1" in
  exec)
    shift
    [ "$1" != -T ] || shift
    service=$1; shift
    exec docker exec -i "${project}_${service}_1" "$@"
    ;;
  stop|start)
    action=$1; service=$2
    exec docker "$action" "${project}_${service}_1"
    ;;
  logs)
    shift
    [ "${1:-}" != --no-color ] || shift
    if [ "$#" -gt 0 ]; then
      docker logs "${project}_${1}_1" 2>&1
    else
      for service in fineract-db fineract kopesha-db connector; do
        docker logs "${project}_${service}_1" 2>&1
      done
    fi
    ;;
  *)
    exec docker run --rm -e FINERACT_PORT -e CONNECTOR_PORT -e KOPESHA_DB_PORT -v /var/run/docker.sock:/var/run/docker.sock -v "$PWD":"$PWD" -w "$PWD" docker/compose:1.29.2 -p "$project" "$@"
    ;;
esac
WRAPPER
chmod +x /tmp/kopesha-compose-v1
export E2E_COMPOSE=/tmp/kopesha-compose-v1
export RECONCILE_COMMAND="docker exec ${COMPOSE_PROJECT_NAME}_connector_1 node dist/cli/reconcile.js"
"$E2E_COMPOSE" up -d --no-build
# Wait until all four containers are healthy before running seed and the checks above.
```

Afterward run `"$E2E_COMPOSE" down -v`. The wrapper uses the host Docker client for exec, start, stop and logs because the v1 client may be too old for the daemon. The v1 container cannot build images or reliably recreate existing containers, so start with a fresh project and do not use it to replace existing containers.

A bootstrap failure names Friendbot or Stellar testnet; Horizon failures name Horizon. Retry the workflow if those services are unavailable. For other failures, inspect the failing step and the sanitized `e2e-compose-logs` artifact. Reconciliation exit 1 identifies a mismatch; exit 2 means the report could not run. A workflow timeout or unhealthy container points to startup, connectivity or the service logs. The workflow always attempts to remove its own stack and volumes.

The nightly run picks up connector main. The demo installs tagged versions of the client libraries, so library changes require a release and dependency update before the run exercises them.
