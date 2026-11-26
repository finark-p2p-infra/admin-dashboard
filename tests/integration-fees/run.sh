#!/bin/sh
set -eu

cd "$(dirname "$0")"
# A unique Compose project gives each run disposable, isolated PostgreSQL data.
project="p2p-admin-fees-$$"
cleanup() {
  docker compose -p "$project" -f docker-compose.yml down --volumes --remove-orphans
}
trap cleanup EXIT HUP INT TERM
docker compose -p "$project" -f docker-compose.yml up --build --abort-on-container-exit --exit-code-from tests tests
