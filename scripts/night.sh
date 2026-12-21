#!/bin/bash
set -e

usage() {
  echo 'Usage: scripts/night.sh --id <id> [--chrono-local|--chrono-azure|--chrono-azure-probe]' >&2
  exit 2
}

validate() {
  local LC_ALL=C
  [[ $# == 2 || $# == 3 ]] || usage
  [[ $1 == --id && $2 =~ ^[a-z0-9][a-z0-9-]{0,62}$ ]] || usage
  if [[ $# == 3 ]]; then
    case $3 in
      --chrono-local|--chrono-azure|--chrono-azure-probe) ;;
      *) usage ;;
    esac
  fi
}
validate "$@"

unset CDPATH
cd "$(dirname "$0")/.."
dir=.nightshift/$2
lock=$dir/night.lock
delay=${NIGHTSHIFT_RESTART_DELAY:-30}
limit=${NIGHTSHIFT_MAX_RESTARTS:-20}
grace=${NIGHTSHIFT_STOP_GRACE:-10}
if ! [[ $delay =~ ^[0-9]+$ && $limit =~ ^[0-9]+$ && $grace =~ ^[0-9]+$ ]]; then
  echo 'Restart delay, restart limit and stop grace must be non-negative integers' >&2
  exit 2
fi
# Test-only override: split a command prefix into words, never evaluate it.
read -r -a command <<< "${NIGHTSHIFT_NIGHT_COMMAND:-npm run -s nightshift --}"

log() {
  local line
  line="$(date -u '+%Y-%m-%dT%H:%M:%SZ') $1"
  printf '%s\n' "$line" >> "$dir/night.log"
  printf '%s\n' "$line"
}

locked() {
  echo 'Night supervisor already running or case locked' >&2
  exit 1
}

cleanup() {
  if [[ $recovering == yes ]]; then rmdir "$lock/recover"; fi
  if [[ $owns_lock == yes ]]; then
    rm -f "$lock/pid"
    rmdir "$lock"
  fi
}

# The group can outlive its leader. Poll in tenths of a second so a quick
# shutdown doesn't cost the whole grace period.
wait_group() {
  local ticks=$1
  while kill -0 -- "-$child" 2>/dev/null; do
    if (( ticks <= 0 )); then return 1; fi
    sleep 0.1
    ticks=$((ticks - 1))
  done
}

cleanup_attempt() {
  if kill -TERM -- "-$child" 2>/dev/null; then
    if ! wait_group "$((10#$grace * 10))"; then
      kill -KILL -- "-$child" 2>/dev/null || true
      # Allow time for reaping, but don't wait forever on zombies.
      wait_group 10 || true
    fi
    log "cleaned up attempt $attempt"
  fi
}

# Defer shutdown while acquiring the lock, recording $!, or draining a group.
child=
signal=
defer=yes
stop() {
  trap '' INT TERM
  if [[ -n $child ]]; then
    if [[ $phase == shift ]]; then
      if [[ $signal == INT ]]; then
        kill -INT -- "-$child" 2>/dev/null || true
        wait_group 1 || true
      fi
      cleanup_attempt
    else
      kill -s "$signal" "$child" 2>/dev/null || true
    fi
    wait "$child" 2>/dev/null || true
  fi
  log 'supervisor stopped by signal'
  if [[ $signal == INT ]]; then exit 130; fi
  exit 143
}
request_stop() {
  signal=$1
  if [[ $defer == no ]]; then stop; fi
}
ready() {
  defer=no
  if [[ -n $signal ]]; then stop; fi
}
start() {
  defer=yes
  phase=$1
  shift
  "$@" &
  child=$!
  ready
}

owns_lock=no
recovering=no
trap cleanup EXIT
trap 'request_stop INT' INT
trap 'request_stop TERM' TERM
(umask 077; mkdir -p "$dir")
if ! mkdir -m 700 "$lock" 2>/dev/null; then
  owner=$(<"$lock/pid") || locked
  [[ $owner =~ ^[1-9][0-9]*$ ]] || locked
  if kill -0 "$owner" 2>/dev/null; then locked; fi
  # Serialize stale takeovers and recheck in case another contender won.
  mkdir "$lock/recover" 2>/dev/null || locked
  recovering=yes
  [[ $(<"$lock/pid") == "$owner" ]] || locked
fi
owns_lock=yes
printf '%s\n' "$$" > "$lock/pid"
if [[ $recovering == yes ]]; then
  rmdir "$lock/recover"
  recovering=no
fi
ready

# Give each command its own process group so INT works in the background
# and signals reach the shift through npm. Wait asynchronously even for sleep.
set -m
attempt=1
while :; do
  log "start attempt $attempt"
  start shift "${command[@]}" shift "$@"
  status=0
  wait "$child" || status=$?
  defer=yes
  cleanup_attempt
  child=
  ready
  if [[ $status == 0 ]]; then
    suffix=s
    if [[ $attempt == 1 ]]; then suffix=; fi
    log "closed after $attempt attempt$suffix"
    exit 0
  fi
  log "stop attempt $attempt exit $status"
  if (( attempt > 10#$limit )); then
    log "restart limit $limit reached"
    exit 1
  fi
  attempt=$((attempt + 1))
  log "restart attempt $attempt after $delay s"
  start delay sleep "$delay"
  wait "$child"
  child=
done
