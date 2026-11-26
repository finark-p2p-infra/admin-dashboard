#!/bin/sh
set -eu

cd "$(dirname "$0")"
# A unique project and disposable volumes prevent touching application data.
project="p2p-admin-integration-$$"
cleanup() {
  docker compose -p "$project" -f docker-compose.yml down --volumes --remove-orphans
}
trap cleanup EXIT HUP INT TERM
docker compose -p "$project" -f docker-compose.yml up --build --abort-on-container-exit --exit-code-from tests tests
