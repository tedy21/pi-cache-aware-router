#!/usr/bin/env bash
# Run one SWE-rebench task through Harbor with Pi 1.8.0 and the Copperline router loaded.
#
#   scripts/harbor-run.sh <A|B|Best> <task-id> <tune|heldout>
#   e.g.  scripts/harbor-run.sh Best BerriAI__litellm-14715 tune
#
# Configurations (BRIEF "Configurations"), all through the same agent, install and trace format:
#   A     Pi pinned to the strongest model in the pool (policy.yaml off_model), default effort
#   B     Pi pinned to the cheapest model in the pool (policy.yaml first economy model)
#   Best  Pi on copperline/auto: the router decides per call (engine named in policy.yaml)
#
# Purpose is part of the job name (tune-* or heldout-*) so tuning and training never read a
# held-out run (plan T25). Keys come only from ./.env via Harbor's --env-file; the agent passes an
# allow-list of key names to the pi process and nothing else (harbor_agent/copperline_pi.py).
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root"

config="${1:?config: A, B or Best}"
task="${2:?task id, e.g. BerriAI__litellm-14715}"
purpose="${3:?purpose: tune or heldout}"

case "$purpose" in
  tune|heldout) ;;
  *) echo "purpose must be tune or heldout" >&2; exit 2 ;;
esac

if [[ "$purpose" == "tune" ]] && grep -qF "$task" HELDOUT.md; then
  echo "refusing: $task is a held-out task; run it only as 'heldout'" >&2
  exit 2
fi

# Models are read from policy.yaml so the run uses exactly the pool the policy allows.
read_policy() {
  node --input-type=module -e '
    import { readFileSync } from "node:fs";
    import { parse } from "yaml";
    const p = parse(readFileSync("policy/policy.yaml", "utf8"));
    const want = process.argv[1];
    if (want === "A") console.log(p.off_model);
    else if (want === "B") console.log(p.tiers[0].models[0]);
    else console.log(p.version);
  ' "$1"
}

case "$config" in
  A) model="$(read_policy A)" ;;
  B) model="$(read_policy B)" ;;
  Best) model="copperline/auto" ;;
  *) echo "config must be A, B or Best" >&2; exit 2 ;;
esac

policy_version="$(read_policy version)"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
job="${purpose}-${config}-${task}-p${policy_version}-${stamp}"

env_args=()
if [[ -f .env ]]; then
  env_args=(--env-file .env)
else
  echo "warning: no .env; provider calls will fail (useful only to check the plugin loads)" >&2
fi

echo "job=$job model=$model policy=$policy_version" >&2
PYTHONPATH="$repo_root" exec harbor run \
  -t "swe-rebench/${task}" \
  -a harbor_agent.copperline_pi:CopperlinePi \
  -m "$model" \
  "${env_args[@]}" \
  --skip-credential-checks \
  --agent-setup-timeout-multiplier 4 \
  -n 1 -o jobs --job-name "$job" -y
