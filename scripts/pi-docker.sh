#!/usr/bin/env bash
# Run pinned Pi inside Docker with the router extension mounted read-only.
#
#   scripts/pi-docker.sh [pi args...]      e.g.  scripts/pi-docker.sh --version
#
# Safety rules (BRIEF: "Run Pi in a container... never where your keys sit"):
#   - Pi works in ./.sandbox (git-ignored), never in this repository.
#   - src/ is mounted read-only at /opt/router; Pi cannot change the router.
#   - Keys come only from ./.env via --env-file (if present); nothing is read from the host shell.
#   - Runs as the image's non-root user, all Linux capabilities dropped.
#   - src/, policy/ and the one runtime dependency (yaml) are mounted read-only under /opt/router.
#   - Only router settings pass through from the host environment; no other host variables do.
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
image="${PI_IMAGE:-pi-router-dev:1.8.0}"
sandbox="${PI_SANDBOX:-$repo_root/.sandbox}"
mkdir -p "$sandbox"

env_args=()
if [[ -f "$repo_root/.env" ]]; then
  env_args=(--env-file "$repo_root/.env")
fi

tty_args=()
if [[ -t 0 && -t 1 ]]; then
  tty_args=(-it)
elif [[ ! -t 0 ]]; then
  # Piped stdin (RPC mode, `git diff | pi -p ...`): keep it attached, without a TTY.
  tty_args=(-i)
fi

# Router settings (not secrets) pass through from the host when set; unset ones are not passed.
router_env=(-e ROUTER_POLICY_DIR -e ROUTER_TRACE_DIR -e COPPERLINE_SUBTASKS)

exec docker run --rm "${tty_args[@]}" \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  "${env_args[@]}" \
  "${router_env[@]}" \
  -v "$sandbox:/workspace" \
  -v "$repo_root/src:/opt/router/src:ro" \
  -v "$repo_root/policy:/opt/router/policy:ro" \
  -v "$repo_root/node_modules/yaml:/opt/router/node_modules/yaml:ro" \
  -v pi-router-dev-home:/home/node/.pi/agent \
  "$image" "$@"
