#!/bin/sh
# No target argument is accepted. Always restore to a new isolated container.
set -eu
umask 077
exec python3 -I "$(dirname "$0")/recovery.py" check "$@"
