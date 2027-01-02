#!/usr/bin/env bash
# iphone-way — an https way from one test iPhone to the api-server on this Mac,
# for as long as this script runs. See docs/IPHONE_TEST_CONNECTION.md.
#
# Each run: a new test authority and server certificate in a private temporary
# folder, a profile holding the authority's certificate only, and an https front on
# ONE local network address. Behind it the api-server runs on loopback, the way a
# customer would start it, with a stand-in for Microsoft Graph that knows one device
# name and one made-up person. start-app.sh in that folder starts the app with them.
# Ctrl-C (or the time limit) stops everything and removes the folder.
#
#   bash scripts/mac/iphone-way.sh
#
# Optional: SG_PHONE_ADDRESS, SG_PHONE_NAME (<name>.local), SG_PHONE_PORT (8443),
# SG_PHONE_MINUTES (120), SG_PHONE_ANSWER (allow; or step_up, restrict, deny: how the
# stand-in describes the phone). Stock bash 3.2 and openssl; Linux needs the first two.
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
ANSWER="${SG_PHONE_ANSWER:-allow}"

die() { echo "iphone-way: $*" >&2; exit 1; }

if [ "$(uname -s)" = "Darwin" ]; then
  if [ -z "$ADDRESS" ]; then
    IFACE="$(route -n get default 2>/dev/null | awk '/interface:/{print $2}')"
    ADDRESS="$(ipconfig getifaddr "${IFACE:-en0}")" || die "no local network address on ${IFACE:-en0} (set SG_PHONE_ADDRESS)"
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
case "$ANSWER" in allow|step_up|restrict|deny) ;; *) die "SG_PHONE_ANSWER must be allow, step_up, restrict or deny" ;; esac
[ -f "$SERVER" ] || die "build the server first: pnpm --filter @workspace/api-server run build"

DIR=""
FRONT_PID=""
cleanup() {
  trap '' INT TERM HUP
  set +e
  [ -z "$FRONT_PID" ] || { kill "$FRONT_PID" 2>/dev/null; wait "$FRONT_PID" 2>/dev/null; }
  if [ -n "$DIR" ]; then
    rm -rf "$DIR"
    if [ -e "$DIR" ]; then
      echo "iphone-way: FAIL: could not remove $DIR. It holds this run's keys and token: delete it by hand." >&2
      echo "iphone-way: and remove the profile from the iPhone." >&2
      exit 1
    fi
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

node "$HERE/iphone-way-front.mjs" "$DIR" "$ADDRESS" "$PORT" "$MINUTES" "$ANSWER" "$$" &
FRONT_PID=$!

for _ in $(seq 1 150); do
  [ -f "$DIR/ready" ] && break
  kill -0 "$FRONT_PID" 2>/dev/null || break
  sleep 0.2
done
[ -f "$DIR/ready" ] || die "the https front did not come up"

# What a management system would hand the app, for one start of it. The token is read
# from its file, so it is never part of a command line.
cat > "$DIR/start-app.sh" <<APP
set -eu
[ \$# -ge 1 ] || { echo 'usage: bash start-app.sh "<iPhone name>" [--no-token]' >&2; exit 1; }
export DEVICECTL_CHILD_BACKEND_BASE_URL="https://$NAME:$PORT"
export DEVICECTL_CHILD_DEVICE_REF="$(cat "$DIR/device")"
export DEVICECTL_CHILD_EXPECTED_ZONE="none"
if [ "\${2:-}" != "--no-token" ]; then
  DEVICECTL_CHILD_BACKEND_BEARER_TOKEN="\$(cat "$DIR/token")"
  export DEVICECTL_CHILD_BACKEND_BEARER_TOKEN
fi
exec xcrun devicectl device process launch --terminate-existing --device "\$1" "\${SHELL_BUNDLE_ID:-com.enterprise.shell}"
APP

echo "iphone-way: listening on https://$NAME:$PORT (address $ADDRESS)"
echo "iphone-way: SAMPLE DATA: people and devices come from a stand-in on this Mac, not from a real tenant"
echo "iphone-way: profile for the iPhone: $PROFILE"
echo "iphone-way: token file:             $DIR/token"
echo "iphone-way: start the app with:     bash $DIR/start-app.sh \"<iPhone name>\""
echo "iphone-way: (an app signed under your own bundle id: put SHELL_BUNDLE_ID=<bundle id> in front)"
echo "iphone-way: stops after $MINUTES minutes, or press Ctrl-C"

wait "$FRONT_PID" || die "the https front stopped"
