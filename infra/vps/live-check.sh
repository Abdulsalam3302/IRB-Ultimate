#!/usr/bin/env bash
# Private to deploy-irb. No response bodies, credentials or addresses in journals.
set -euo pipefail
umask 077
export LC_ALL=C
unset DOCKER_CONTEXT DOCKER_TLS_VERIFY DOCKER_CERT_PATH DOCKER_API_VERSION
fail() { echo "IRB live check failed - $1" >&2; exit 1; }
[[ $(id -un) == deploy-irb && $EUID -ne 0 ]] || fail 'service account'
export DOCKER_HOST="unix:///run/user/$(id -u)/docker.sock"
engine=/opt/irb/docker/usr/bin/docker
cd "$HOME/hybrid"
mountpoint -q /srv/irb-private || fail 'data mount'
usage=$(df --output=pcent /srv/irb-private | awk 'NR==2 {gsub(/[% ]/,""); print}')
[[ $usage =~ ^[0-9]+$ && $usage -lt 80 ]] || fail 'disk usage'
[[ $("$engine" info --format '{{.DockerRootDir}}') == /srv/irb-private/engine ]] || fail 'unexpected engine'
"$engine" info --format '{{json .SecurityOptions}}' | grep -q '"name=rootless"' || fail 'rootless mode'
[[ $(stat -c %a header) == 600 && $(stat -c %a application.env) == 400 && -S edge/ingress.sock && $(stat -c %a edge/ingress.sock) == 600 ]] || fail 'secret or socket mode'
[[ $("$engine" ps -aq --filter label=com.docker.compose.project=irb-live | wc -l) -eq 4 ]] || fail 'service count'
fmt='{{.State.Status}} {{.State.Health.Status}} {{.HostConfig.NetworkMode}} {{len .HostConfig.PortBindings}} {{.HostConfig.PublishAllPorts}} {{.HostConfig.Privileged}} {{.HostConfig.ReadonlyRootfs}} {{range $n,$x := .NetworkSettings.Networks}}{{$n}} {{end}}'
for svc in app caddy clamav clamav-fallback; do
  state=$("$engine" inspect --type container --format "$fmt" "irb-live-$svc-1") || fail "$svc missing"
  [[ $state == 'running healthy irb-live_'*' 0 false false true '* ]] || fail "$svc health or privilege"
  nets=${state#*' true '}
  for net in $nets; do [[ $net == irb-live_* ]] || fail "$svc network"; done
done
origin=$(sed -n 's/^IRB_ORIGIN=//p' deployment.env)
release=$(sed -n 's/^RELEASE=//p' deployment.env)
[[ $origin =~ ^vmi[0-9]+\.contaboserver\.net$ && $release =~ ^[a-f0-9]{40}$ ]] || fail 'configuration'
for path in health ready uploads/ready; do
  sed -nE 's/^header X-Irb-Edge ([0-9a-f]{64})$/X-Irb-Edge: \1/p' header |
    curl -q --fail --silent --noproxy '*' --max-time 25 --max-filesize 65536 \
      --unix-socket edge/ingress.sock -H @- -H 'X-Irb-Client-IP: 192.0.2.243' \
      "https://$origin/api/$path" |
    python3 -I -c '
import json, sys
d=json.load(sys.stdin)
p=sys.argv[1]
ok=d.get("ready" if p=="uploads/ready" else "ok") is True
if p=="health": ok=ok and d.get("host")=="vps" and d.get("version")==sys.argv[2]
sys.exit(0 if ok else 1)
' "$path" "$release" 2>/dev/null || fail "$path"
done
