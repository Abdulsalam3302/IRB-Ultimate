#!/usr/bin/env bash
# Synthetic tenant only. No global Docker, plaintext dumps or application secrets.
set -euo pipefail
umask 077
[[ $(id -un) == deploy-irb && $EUID -ne 0 ]]
unset DOCKER_CONTEXT DOCKER_TLS_VERIFY DOCKER_CERT_PATH
export DOCKER_HOST="unix:///run/user/$EUID/docker.sock"
docker=/opt/irb/docker/usr/bin/docker
age=/opt/irb/age/usr/bin/age
base=/srv/irb-private/snapshots
recipient=$HOME/private/snapshot-x.pub
mountpoint -q /srv/irb-private
[[ -d $base && ! -L $base && $(stat -c '%u:%a' "$base") == "$EUID:700" ]]
[[ $(wc -l < "$recipient") -eq 1 ]] && grep -qxE 'age1[a-z0-9]{58}' "$recipient" || exit 1
exec 9>"$base/.lock"
flock -n 9
[[ $("$docker" info --format '{{.DockerRootDir}}') == /srv/irb-private/engine ]]
app=irb-private-app-1
db=irb-private-db-1
"$docker" exec "$app" node -e '
const e=process.env,u=new URL(e.DATABASE_URL);
if(e.IRB_SYNTHETIC_PILOT!=="true" || e.STORAGE_PROVIDER!=="vps-private" ||
   u.hostname!=="db" || u.pathname!=="/irb" || e.MAIL_PROVIDER!=="disabled" ||
   e.IRB_ISSUANCE_ENABLED!=="false") process.exit(1)'
sql() {
  # Expand the database password only inside its container.
  # shellcheck disable=SC2016
  "$docker" exec "$db" sh -ec '
    test "$MARIADB_DATABASE" = irb
    export MYSQL_PWD="$MARIADB_PASSWORD"
    exec "$@" "$MARIADB_DATABASE"' snapshot "$@"
}
# Fail on pending cleanup, foreign stores or an inconsistent file inventory.
inventory() {
  sql mariadb --no-defaults --protocol=socket -uirb -BN -e "
    SELECT COUNT(*) FROM storage_deletion_jobs WHERE status NOT IN ('completed','cancelled');
    SELECT COUNT(*) FROM file_uploads WHERE storageProvider IS NULL OR storageProvider<>'vps-private';
    SELECT SHA2(fileKey,256),fileSize,storageBucket FROM file_uploads ORDER BY 1"
}
before=$(inventory)
[[ $before == $'0\n0' || $before == $'0\n0\n'* ]]
work=$(mktemp -d "$base/.pending-XXXXXXXX")
trap 'rm -f -- "$work/db.sql.age" "$work/objects.tar.age" "$work/SHA256SUMS"; rmdir -- "$work"' EXIT
sql mariadb-dump --no-defaults --protocol=socket -uirb --single-transaction --quick --hex-blob \
  --skip-lock-tables --routines --events --triggers --default-character-set=utf8mb4 |
  "$age" -R "$recipient" > "$work/db.sql.age"
"$docker" exec "$app" tar -C /app/private-objects -cf - . |
  "$age" -R "$recipient" > "$work/objects.tar.age"
[[ $(inventory) == "$before" ]]
[[ $(stat -c %s "$work/db.sql.age") -gt 2048 && $(stat -c %s "$work/objects.tar.age") -gt 1024 ]]
(cd "$work" && sha256sum db.sql.age objects.tar.age >SHA256SUMS)
stamp=$(date -u +'%Y%m%dT%H%M%SZ')
mv -T "$work" "$base/$stamp"
trap - EXIT
echo "Encrypted synthetic snapshot $stamp"
# Only prune complete snapshots from this directory, always keep the latest 7.
mapfile -t old < <(find "$base" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' |
  grep -xE '[0-9]{8}T[0-9]{6}Z' | sort -r | tail -n +8)
for stamp in "${old[@]}"; do
  [[ ! -L "$base/$stamp" && -f "$base/$stamp/SHA256SUMS" ]] || continue
  rm -f -- "$base/$stamp/db.sql.age" "$base/$stamp/objects.tar.age" "$base/$stamp/SHA256SUMS"
  rmdir -- "$base/$stamp"
done
