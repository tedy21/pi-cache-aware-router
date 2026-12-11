#!/usr/bin/env bash
# Run one configuration on a list of SWE-rebench tasks through Harbor, with Pi 1.8.0 and the
# Copperline router loaded, and collect each run into runs/.
#
#   scripts/harbor-run.sh <A|B|Best> <tune|heldout> [task-id ...]
#   e.g.  scripts/harbor-run.sh Best tune BerriAI__litellm-14715
#         scripts/harbor-run.sh A heldout              # every id in HELDOUT.md
#
# Configurations (BRIEF "Configurations"), all through the same agent, install and trace format:
#   A     Pi pinned to the strongest model in the pool (policy.yaml off_model), default effort
#   B     Pi pinned to the cheapest model in the pool (policy.yaml first economy model)
#   Best  Pi on copperline/auto: the router decides per call (engine named in policy.yaml)
#
# Purpose is part of the job name (tune-* or heldout-*) so tuning and training never read a
# held-out run (plan T25); a held-out id is refused as `tune`. Tasks run one after another; each
# finished job is copied into runs/<purpose>/<config>/<task>/<stamp>/ by `npm run collect` (which
# refuses files containing key values). A failed task does not stop the list; the exit code is 1
# if any task or collect failed. Keys come only from ./.env via Harbor's --env-file; the agent
# passes an allow-list of key names to the pi process and nothing else
# (harbor_agent/copperline_pi.py).
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root"

config="${1:?config: A, B or Best}"
purpose="${2:?purpose: tune or heldout}"
shift 2

case "$purpose" in
  tune|heldout) ;;
  *) echo "purpose must be tune or heldout" >&2; exit 2 ;;
esac

heldout_ids() {
  sed -n 's/^\([A-Za-z0-9_.-]*__[A-Za-z0-9_.-]*\):[[:space:]]*https:\/\/.*/\1/p' HELDOUT.md
}

tasks=("$@")
if [[ ${#tasks[@]} -eq 0 ]]; then
  if [[ "$purpose" == "heldout" ]]; then
    mapfile -t tasks < <(heldout_ids)
  else
    echo "tune needs at least one task id" >&2
    exit 2
  fi
fi

if [[ "$purpose" == "tune" ]]; then
  for task in "${tasks[@]}"; do
    if heldout_ids | grep -qxF "$task"; then
      echo "refusing: $task is a held-out task; run it only as 'heldout'" >&2
      exit 2
    fi
  done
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

env_args=()
if [[ -f .env ]]; then
  env_args=(--env-file .env)
else
  echo "warning: no .env; provider calls will fail (useful only to check the plugin loads)" >&2
fi

failed=()
for task in "${tasks[@]}"; do
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  job="${purpose}-${config}-${task}-p${policy_version}-${stamp}"
  echo "== job=$job model=$model policy=$policy_version" >&2
  if ! PYTHONPATH="$repo_root" harbor run \
    -t "swe-rebench/${task}" \
    -a harbor_agent.copperline_pi:CopperlinePi \
    -m "$model" \
    "${env_args[@]}" \
    --skip-credential-checks \
    --agent-setup-timeout-multiplier 4 \
    -n 1 -o jobs --job-name "$job" -y; then
    failed+=("$task (harbor)")
  fi
  if [[ -d "jobs/$job" ]]; then
    npm run -s collect -- "jobs/$job" || failed+=("$task (collect)")
  else
    failed+=("$task (no job folder)")
  fi
done

if [[ ${#failed[@]} -gt 0 ]]; then
  printf 'failed: %s\n' "${failed[@]}" >&2
  exit 1
fi
echo "done: ${#tasks[@]} task(s), config $config, purpose $purpose" >&2
