#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [ "$#" -ne 1 ]; then echo 'Usage: bash self-hosted/install.sh https://example.invalid' >&2; exit 2; fi
command -v docker >/dev/null
docker compose version >/dev/null
DOCKER=(docker)
if ! docker info >/dev/null 2>&1; then
 if sudo -n docker info >/dev/null 2>&1; then DOCKER=(sudo -n docker); else echo 'Docker is unavailable for the current user and passwordless sudo cannot access it.' >&2; exit 1; fi
fi
if command -v ss >/dev/null && [[ -n "$(ss -ltnH 'sport = :3180')" ]]; then
 existing_id="$("${DOCKER[@]}" compose -f self-hosted/compose.yaml ps -q planner 2>/dev/null || true)"
 existing_port=''
 if [[ -n "$existing_id" ]]; then existing_port="$("${DOCKER[@]}" port "$existing_id" 3180/tcp 2>/dev/null || true)"; fi
 if [[ "$existing_port" != '127.0.0.1:3180' ]]; then echo 'Port 3180 is occupied by another service. Inspect it before deployment.' >&2; exit 1; fi
 echo 'Port 3180 belongs to the existing planner container; updating it in place.'
fi
config_exists=false
if [[ -f self-hosted/secrets/runtime.env ]]; then
 config_exists=true
elif command -v sudo >/dev/null 2>&1 && sudo -n test -f self-hosted/secrets/runtime.env 2>/dev/null; then
 config_exists=true
fi
if [[ "$config_exists" == false ]]; then
 "${DOCKER[@]}" run --rm --volume "$PWD:/app" --workdir /app node:24-bookworm-slim node self-hosted/configure.mjs "$1"
else
 echo 'Existing configuration preserved.'
fi
"${DOCKER[@]}" compose -f self-hosted/compose.yaml up -d --build --wait
printf '%s\n' 'Local service is ready at 127.0.0.1:3180. Configure the existing HTTPS proxy for the chosen domain before opening the app.'
