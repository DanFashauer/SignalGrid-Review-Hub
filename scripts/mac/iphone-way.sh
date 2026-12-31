#!/usr/bin/env bash
# iphone-way — an https way from one test iPhone to the api-server on this Mac,
# for as long as this script runs. See docs/IPHONE_TEST_CONNECTION.md.
#
# Each run: a new test authority and server certificate in a private temporary
# folder, a profile holding the authority's certificate only, the api-server on
# loopback with sample data, and an https front on ONE local network address.
# Ctrl-C (or the time limit) stops both and removes the folder.
#
#   bash scripts/mac/iphone-way.sh
#
# Optional: SG_PHONE_ADDRESS, SG_PHONE_NAME (<name>.local), SG_PHONE_PORT (8443),
# SG_PHONE_MINUTES (120). Stock bash 3.2 and openssl; Linux needs the first two.
set -eu
umask 077

HERE="$(cd "$(dirname "$0")" && pwd -P)"
REPO="$(cd "$HERE/../.." && pwd -P)"
SERVER="$REPO/artifacts/api-server/dist/index.mjs"
PORT="${SG_PHONE_PORT:-8443}"
MINUTES="${SG_PHONE_MINUTES:-120}"
DAYS=3
ADDRESS="${SG_PHONE_ADDRESS:-}"
NAME="${SG_PHONE_NAME:-}"

die() { echo "iphone-way: $*" >&2; exit 1; }

if [ "$(uname -s)" = "Darwin" ]; then
  if [ -z "$ADDRESS" ]; then
    IFACE="$(route -n get default 2>/dev/null | awk '/interface:/{print $2}')"
    ADDRESS="$(ipconfig getifaddr "${IFACE:-en0}" || true)"
  fi
  [ -n "$NAME" ] || NAME="$(scutil --get LocalHostName).local"
fi

# Local network addresses only. 0.0.0.0, loopback and public addresses are refused.
echo "$ADDRESS" | grep -Eq '^[0-9]{1,3}(\.[0-9]{1,3}){3}$' || die "no local network IPv4 address (set SG_PHONE_ADDRESS)"
case "$ADDRESS" in
  10.*|192.168.*|169.254.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*) ;;
  192.0.2.*|198.51.100.*|203.0.113.*) ;; # documentation ranges, never public
  *) die "$ADDRESS is not a local network address" ;;
esac
echo "$NAME" | grep -Eq '^[A-Za-z0-9-]+\.local$' || die "name must look like <name>.local (set SG_PHONE_NAME)"
[ -f "$SERVER" ] || die "build the server first: pnpm --filter @workspace/api-server run build"

DIR=""
API_PID=""
FRONT_PID=""
cleanup() {
  trap '' INT TERM HUP
  set +e
  for pid in $FRONT_PID $API_PID; do
    kill "$pid" 2>/dev/null
    wait "$pid" 2>/dev/null
  done
  if [ -n "$DIR" ]; then
    rm -rf "$DIR"
    echo "iphone-way: stopped. Keys, token and profile removed from this Mac."
    echo "iphone-way: now remove the profile from the iPhone."
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

DIR="$(mktemp -d "${TMPDIR:-/tmp}/sg-iphone-XXXXXX")"
DIR="$(cd "$DIR" && pwd -P)"
case "$DIR/" in "$REPO"/*) die "the temporary folder is inside the repository (check TMPDIR)" ;; esac

# Apple's rules for a TLS server certificate (support.apple.com/en-us/103769):
# RSA 2048+, SHA-2, the name in subjectAltName, serverAuth, 825 days at most.
# Both names go in by -subj: LibreSSL ignores it beside "prompt = no".
LABEL="SignalGrid test $(date '+%m-%d %H:%M')"
cat > "$DIR/openssl.cnf" <<CNF
[req]
distinguished_name = dn
[dn]
[ca]
basicConstraints = critical,CA:TRUE,pathlen:0
keyUsage = critical,keyCertSign
subjectKeyIdentifier = hash
[server]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = DNS:$NAME,IP:$ADDRESS
authorityKeyIdentifier = keyid
CNF
{
  openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days "$DAYS" -config "$DIR/openssl.cnf" \
    -subj "/CN=$LABEL" -extensions ca -keyout "$DIR/ca.key" -out "$DIR/ca.pem" &&
  openssl req -new -newkey rsa:2048 -nodes -sha256 -config "$DIR/openssl.cnf" \
    -subj "/CN=$NAME" -keyout "$DIR/server.key" -out "$DIR/server.csr" &&
  openssl x509 -req -sha256 -days "$DAYS" -in "$DIR/server.csr" -CA "$DIR/ca.pem" -CAkey "$DIR/ca.key" \
    -set_serial "0x$(openssl rand -hex 16)" -extfile "$DIR/openssl.cnf" -extensions server -out "$DIR/server.pem"
} >"$DIR/openssl.log" 2>&1 || { cat "$DIR/openssl.log" >&2; die "openssl failed"; }
# One certificate is all this authority ever signs: its key goes now.
rm -f "$DIR/ca.key" "$DIR/server.csr" "$DIR/openssl.cnf" "$DIR/openssl.log"

uuid() { node -e 'console.log(crypto.randomUUID())'; }
PROFILE="$DIR/signalgrid-test.mobileconfig"
CERT_B64="$(openssl x509 -in "$DIR/ca.pem" -outform der | openssl base64)"
cat > "$PROFILE" <<XML
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadType</key><string>Configuration</string>
  <key>PayloadVersion</key><integer>1</integer>
  <key>PayloadIdentifier</key><string>test.signalgrid.iphone-way</string>
  <key>PayloadUUID</key><string>$(uuid)</string>
  <key>PayloadDisplayName</key><string>$LABEL</string>
  <key>PayloadDescription</key><string>Test authority for one test run. Remove it afterwards.</string>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>PayloadType</key><string>com.apple.security.root</string>
      <key>PayloadVersion</key><integer>1</integer>
      <key>PayloadIdentifier</key><string>test.signalgrid.iphone-way.authority</string>
      <key>PayloadUUID</key><string>$(uuid)</string>
      <key>PayloadDisplayName</key><string>$LABEL</string>
      <key>PayloadCertificateFileName</key><string>authority.cer</string>
      <key>PayloadContent</key>
      <data>
$CERT_B64
      </data>
    </dict>
  </array>
</dict>
</plist>
XML

# The token the phone presents. Read it from the file; it is never printed.
openssl rand -hex 32 > "$DIR/token"

API_PORT="$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')"
# A clean environment: no database or credential of yours reaches this server.
env -i PATH="$PATH" HOME="${HOME:-$DIR}" PORT="$API_PORT" \
  node --import "$HERE/iphone-way-loopback.mjs" "$SERVER" >"$DIR/server.log" 2>&1 &
API_PID=$!
node "$HERE/iphone-way-front.mjs" "$DIR" "$ADDRESS" "$PORT" "$API_PORT" "$MINUTES" &
FRONT_PID=$!

for _ in $(seq 1 100); do
  [ -f "$DIR/ready" ] && break
  kill -0 "$FRONT_PID" 2>/dev/null && kill -0 "$API_PID" 2>/dev/null || break
  sleep 0.2
done
[ -f "$DIR/ready" ] || die "the server did not come up"

echo "iphone-way: listening on https://$NAME:$PORT (address $ADDRESS), server on 127.0.0.1:$API_PORT, sample data only"
echo "iphone-way: profile for the iPhone: $PROFILE"
echo "iphone-way: token file:             $DIR/token"
echo "iphone-way: stops after $MINUTES minutes, or press Ctrl-C"

while kill -0 "$API_PID" 2>/dev/null && kill -0 "$FRONT_PID" 2>/dev/null; do sleep 1; done
kill -0 "$API_PID" 2>/dev/null || die "the server stopped"
wait "$FRONT_PID" || die "the https front stopped"
