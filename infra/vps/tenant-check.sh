#!/usr/bin/env bash
# Read-only check for the dedicated deploy-irb user manager. Only fixed
# diagnostics go to the journal, never container details or response bodies.
set -euo pipefail
umask 077
export LC_ALL=C
unset DOCKER_CONTEXT DOCKER_TLS_VERIFY DOCKER_CERT_PATH DOCKER_API_VERSION
fail() { printf 'IRB tenant check failed - %s\n' "$1" >&2; exit 1; }

[[ $(id -un) == deploy-irb && $EUID -ne 0 ]] || fail 'wrong service account'
export DOCKER_HOST
DOCKER_HOST="unix:///run/user/$(id -u)/docker.sock"
docker=/opt/irb/docker/usr/bin/docker
private=$HOME/private
mountpoint -q /srv/irb-private || fail 'private mount missing'
usage=$(df --output=pcent /srv/irb-private 2>/dev/null | awk 'NR==2 {gsub(/[% ]/,""); print}') ||
  fail 'cannot read private disk usage'
[[ $usage =~ ^[0-9]+$ && $usage -lt 80 ]] || fail 'private disk usage invalid or at least 80%'
openssl x509 -in "$private/dbcerts/db.crt" -noout -checkend 2592000 >/dev/null 2>&1 ||
  fail 'database certificate unreadable or expires within 30 days'

systemctl --user is-active --quiet irb-engine.service 2>/dev/null || fail 'engine service inactive'
"$docker" info --format '{{json .SecurityOptions}}' 2>/dev/null | grep -q '"name=rootless"' ||
  fail 'rootless engine unavailable'
# Reject unknown projects and check this pilot independently of live health.
projects=$("$docker" ps --format '{{.Label "com.docker.compose.project"}}') || fail 'cannot list projects'
if grep -qvxE "irb-private|irb-live" <<<"$projects"; then fail "unknown project"; fi
# Image EXPOSE metadata
# alone does not imply a published host port.
names=$("$docker" ps --filter label=com.docker.compose.project=irb-private --format '{{.Names}}' 2>/dev/null) || fail 'cannot list containers'
[[ $(printf '%s\n' "$names" | wc -l) -eq 5 ]] || fail 'expected five pilot containers'
format='{{.State.Status}} {{.State.Health.Status}} {{.HostConfig.NetworkMode}} {{if .HostConfig.PortBindings}}published{{else}}0{{end}} {{.HostConfig.PublishAllPorts}}{{range .NetworkSettings.Ports}}{{if .}} published{{end}}{{end}}'
for service in app caddy db clamav clamav-fallback; do
  name="irb-private-$service-1"
  grep -Fxq "$name" <<<"$names" || fail "$service missing"
  state=$("$docker" inspect --type container --format "$format" "$name" 2>/dev/null) ||
    fail "$service health unavailable"
  [[ $state == 'running healthy '* ]] || fail "$service unhealthy"
  [[ $state == 'running healthy irb-private_'*' 0 false' ]] || fail "$service network isolation failed"
done

probe() {
  curl -q --unix-socket "$private/edge/https.sock" --cacert "$private/edge.crt" --noproxy '*' \
    --silent --connect-timeout 5 --max-time 15 --max-filesize 65536 --write-out '\n%{http_code}' \
    "https://irb-stage.test/api/$1" 2>/dev/null |
    python3 -I -c '
import json, sys
body, _, status = sys.stdin.read().rpartition("\n")
sys.exit(0 if status == "200" and json.loads(body).get(sys.argv[1]) is True else 1)
' "$2" 2>/dev/null || fail "$1 HTTPS check"
}
probe ready ok
probe health ok
probe uploads/ready ready
