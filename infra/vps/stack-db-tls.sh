#!/bin/sh
# Create a new set in a fresh, absolute private directory outside the repo.
# Reissue into a NEW directory before expiry. Recreate db and app together.
set -eu
umask 077
die() { printf '%s\n' "$*" >&2; exit 1; }
[ "$#" = 1 ] || die 'Usage: stack-db-tls.sh /absolute/new/private-directory'
case "$1" in /*) ;; *) die 'An absolute destination is required.' ;; esac
repo=$(CDPATH='' cd -- "$(dirname -- "$0")/../.." && pwd -P)
parent=$(CDPATH='' cd -- "$(dirname -- "$1")" && pwd -P)
case "$parent/" in "$repo/"*) die 'Use a directory outside the checkout.' ;; esac
dest="$parent/$(basename -- "$1")"
mkdir -m 0700 "$dest" || die 'Refusing to replace existing material.'
cd "$dest"

# The signing key only lives during issuance. The app receives ca.crt only.
cleanup() {
  for f in issuer.key db.csr openssl.cnf; do
    [ ! -f "$f" ] || unlink "$f"
  done
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
cat > openssl.cnf <<'CFG'
[req]
distinguished_name = issuer
prompt = no
[issuer]
CN = IRB private database root
[ca]
basicConstraints = critical,CA:TRUE,pathlen:0
keyUsage = critical,keyCertSign,cRLSign
subjectKeyIdentifier = hash
nameConstraints = critical,permitted;DNS:db
[server]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = DNS:db
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid
CFG
openssl genrsa -out issuer.key 3072
openssl req -x509 -new -sha256 -days 730 -config openssl.cnf -extensions ca -key issuer.key -out ca.crt
openssl genrsa -out db.key 3072
openssl req -new -key db.key -subj '/CN=db' -config openssl.cnf -out db.csr
openssl x509 -req -in db.csr -CA ca.crt -CAkey issuer.key -set_serial "0x$(openssl rand -hex 16)" \
  -out db.crt -days 365 -sha256 -extfile openssl.cnf -extensions server
openssl verify -purpose sslserver -CAfile ca.crt db.crt
chmod 0444 db.crt ca.crt
chmod 0400 db.key
openssl x509 -in db.crt -noout -enddate
