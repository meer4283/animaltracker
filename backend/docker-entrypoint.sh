#!/bin/sh
# Container start-up: wait for MySQL, run Sequelize migrations, then start
# the API, the worker, or both (PROCESS_TYPE=api | worker | all).
set -e

if [ "$RUN_MIGRATIONS" = "true" ] && [ "$PROCESS_TYPE" != "worker" ]; then
  echo "[entrypoint] Running database migrations..."
  tries=0
  until node_modules/.bin/sequelize-cli db:migrate; do
    tries=$((tries + 1))
    if [ "$tries" -ge "${MIGRATION_RETRIES:-20}" ]; then
      echo "[entrypoint] Migrations failed after $tries attempts" >&2
      exit 1
    fi
    echo "[entrypoint] Database not ready, retrying in 3s ($tries)..."
    sleep 3
  done
fi

if [ "$RUN_SEED" = "true" ]; then
  echo "[entrypoint] Seeding demo data..."
  node --import tsx node_modules/sequelize-cli/lib/sequelize db:seed:all || echo "[entrypoint] Seed skipped (already seeded?)"
fi

case "$PROCESS_TYPE" in
  api)
    exec node dist/server.js
    ;;
  worker)
    exec node dist/worker.js
    ;;
  all)
    # API + background worker in one container. If either exits, stop the
    # container so Dokploy restarts it.
    node dist/worker.js &
    WORKER=$!
    node dist/server.js &
    API=$!
    STOPPING=0
    trap 'STOPPING=1; kill -TERM $API $WORKER 2>/dev/null' TERM INT
    while [ "$STOPPING" = 0 ] && kill -0 $API 2>/dev/null && kill -0 $WORKER 2>/dev/null; do
      sleep 2
    done
    kill -TERM $API $WORKER 2>/dev/null || true
    wait
    if [ "$STOPPING" = 1 ]; then exit 0; fi
    echo "[entrypoint] A process exited unexpectedly" >&2
    exit 1
    ;;
  *)
    echo "[entrypoint] Unknown PROCESS_TYPE '$PROCESS_TYPE' (use api, worker or all)" >&2
    exit 1
    ;;
esac
