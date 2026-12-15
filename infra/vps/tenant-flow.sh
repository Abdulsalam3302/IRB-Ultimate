#!/usr/bin/env bash
# Run as the deployment account from its private SSH session.
# A disposable client has only the socket, public CA and synthetic test code.
set -euo pipefail
[[ $(id -un) == deploy-irb && $EUID -ne 0 ]]
unset DOCKER_CONTEXT DOCKER_TLS_VERIFY DOCKER_CERT_PATH
export DOCKER_HOST="unix:///run/user/$EUID/docker.sock"
docker=/opt/irb/docker/usr/bin/docker
private=$HOME/private
[[ -S $private/edge/https.sock && -f $private/edge.crt ]]
[[ $("$docker" info --format '{{.DockerRootDir}}') == /srv/irb-private/engine ]]
cd "$HOME/current"
node_image=$(awk '/^FROM node:24-.*@sha256:/{print $2}' Dockerfile)
[[ $node_image =~ ^node:24-[a-z0-9-]+@sha256:[a-f0-9]{64}$ ]]
exec "$docker" run --rm -i --pull=never --network=none --read-only --cap-drop=ALL \
  --security-opt no-new-privileges --pids-limit=50 --cpus=0.5 --memory=192m \
  --mount "type=bind,src=$private/edge,dst=/opt/edge,readonly" \
  --mount "type=bind,src=$private/edge.crt,dst=/opt/edge.crt,readonly" \
  -e IRB_PILOT_SOCKET=/opt/edge/https.sock -e IRB_PILOT_CA=/opt/edge.crt \
  -e "IRB_PILOT_TEST_AI=${IRB_PILOT_TEST_AI:-0}" \
  -e "IRB_PILOT_SNAPSHOT_WINDOW=${IRB_PILOT_SNAPSHOT_WINDOW:-0}" \
  "$node_image" node --input-type=module - <scripts/test-private-pilot.mjs
