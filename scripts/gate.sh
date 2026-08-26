#!/usr/bin/env bash
# The pre-commit gate, as a script so its exit code cannot be swallowed by a pipe.
#
# Running these through `cmd | grep` to filter noise silently discards the failure:
# grep succeeds when it finds a line, so `pnpm typecheck | grep error && git commit`
# commits *because* there were errors. Each step here is run for its status.
set -uo pipefail
cd "$(dirname "$0")/.."

status=0
for step in "check:arch" "typecheck" "test" "assets:validate"; do
  printf '%-16s ' "$step"
  if output=$(pnpm run "$step" 2>&1); then
    printf 'PASS\n'
  else
    printf 'FAIL\n'
    printf '%s\n' "$output" | grep -E "error TS|✗|×|→|FAIL|error " | head -20
    status=1
  fi
done

if [ "$status" -eq 0 ]; then
  printf '\nGATE PASS\n'
else
  printf '\nGATE FAIL\n'
fi
exit "$status"
