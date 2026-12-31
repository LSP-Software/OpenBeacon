#!/bin/sh
# This shell stays PID 1 and forwards SIGTERM to whichever step is running; the backend then finishes its requests and queued work before exiting.
# Migrations run in the foreground so the shell only acts on SIGTERM once they finish: Prisma marks an interrupted migration as failed and refuses to start on that database again.
trap 'kill -TERM "$child" 2>/dev/null; wait "$child"; exit 143' TERM INT

run() {
  "$@" &
  child=$!
  wait "$child"
}

run bun run apps/backend/src/validateEnv.ts || exit
bun run --cwd packages/database prisma migrate deploy || exit
run env OPENBEACON_ENV_ALREADY_VALIDATED=1 bun run apps/backend/src/index.ts
