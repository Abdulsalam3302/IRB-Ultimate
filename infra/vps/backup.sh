#!/bin/sh
# Only for the bundled MariaDB. Configure the separate backup account first.
set -eu
umask 077
exec python3 -I "$(dirname "$0")/recovery.py" backup "$@"
