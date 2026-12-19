#!/bin/bash
set -eu
node=$1
recorder=$2
attempt=$3
shift 3
"$node" "$recorder" "$attempt" "$$"
exec "$@"
