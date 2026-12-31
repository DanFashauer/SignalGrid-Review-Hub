# One test iPhone, one Mac, one network

`scripts/mac/iphone-way.sh` gives one test iPhone an https way to the api-server on
a Mac in the same network, for as long as the script runs. No public address, no
tunnel service, and no exception for insecure connections in the app.

## What is proven, and what is not

Proven on Linux with real sockets (`scripts/mac/iphone-way-proof.mjs`), also with
bash 3.2.57 and LibreSSL 3.3.6 on Linux: https with the test authority works;
without it, over plain http or under a wrong name it is refused; nothing listens
on all addresses; after the script ends nothing listens and the folder is gone.
A caller that sends what the app sends signs in, gets a decision for its work, and
the server holds that decision under the same number. A second phone, an unknown
device and an unknown person get nothing.

**Not proven:** it has not run on a Mac, an iPhone or the iOS simulator. The taps
below come from Apple's pages and have not been tried. Handing the address and the
token to the app (below) has not been tried either. On a real iPhone the app's work
screen does not get an answer from the server yet; the sign-in does not depend on that.

## Run it on the Mac

```bash
pnpm --filter @workspace/api-server run build
bash scripts/mac/iphone-way.sh      # Ctrl-C stops it and removes everything
```

It prints the https address, the profile file and the token file. It stops by itself
after 120 minutes (`SG_PHONE_MINUTES`).

The server starts when the phone first asks. It is started the way a customer would,
and reads its people and devices from a stand-in for Microsoft Graph on this Mac. The
stand-in holds this phone and one made-up person, nothing else; no real tenant is
read. `SG_PHONE_ANSWER` (`allow`, `step_up`, `restrict`, `deny`; default `allow`) says
how the stand-in describes the phone, so each answer can be seen once.

`SG_PHONE_ADDRESS`, `SG_PHONE_NAME` and `SG_PHONE_PORT` override what it detects.
If macOS asks whether `node` may accept incoming connections, allow it.

What it makes, in a private temporary folder outside the repository (files 600):

- a test authority and one server certificate for `<Mac name>.local` and the Mac's
  local address, both valid for 3 days. The authority's key is deleted as soon as
  that certificate is signed;
- a profile (`.mobileconfig`) holding the authority's certificate only;
- a token for this run.

The certificate follows Apple's
[requirements for trusted certificates](https://support.apple.com/en-us/103769):
RSA 2048, SHA-256, the name in subjectAltName, `serverAuth`, at most 825 days.

Every run makes a new authority, so the phone steps are once per run.

## On the iPhone

Sources, read 2026-12-30:
[install a profile](https://support.apple.com/en-us/102400),
[turn on trust](https://support.apple.com/en-us/102390),
[delete a profile](https://support.apple.com/guide/personal-safety/review-and-delete-configuration-profiles-ips327569a75/web).
These pages name no iOS version for the taps. The certificate rules apply from
iOS 13; the current iPhone User Guide is for iOS 27.

Same Wi-Fi as the Mac. If Stolen Device Protection is on and you are not in a
familiar location, Apple says to turn it off first, and on again afterwards.

**Install** (within 8 minutes of receiving the file, or the iPhone deletes it):

1. On the Mac, AirDrop the profile file to the iPhone (`open -R <profile file>`
   shows it in Finder).
2. On the iPhone, open the **Settings** app.
3. Tap **Profile Downloaded**.
4. Tap **Install** in the upper-right corner, then follow the onscreen instructions.

**Turn on full trust** (installing alone is not enough):

5. Go to **Settings > General > About > Certificate Trust Settings**.
6. Under **Enable full trust for root certificates**, turn on
   **SignalGrid test** *(date and time)*.

**Check:** open the printed address followed by `/api/healthz` in Safari. There
should be a short reply and no certificate warning.

If iOS asks whether the app may find devices on your local network, tap **Allow**.

## Hand the address and the token to the app

The app must be installed from Xcode. Both values go to this one start of the app;
opened from the home screen it has no server and signs nobody in.

First with the address only. The lock screen must then name the Mac under "Backend":

```bash
DEVICECTL_CHILD_BACKEND_BASE_URL="https://<Mac name>.local:8443" \
  xcrun devicectl device process launch --terminate-existing --device "<iPhone name>" com.enterprise.shell
```

Only when that worked, the same with the token. It is read from its file and is never
part of the command line:

```bash
DEVICECTL_CHILD_BACKEND_BASE_URL="https://<Mac name>.local:8443" \
DEVICECTL_CHILD_BACKEND_BEARER_TOKEN="$(cat "<token file>")" \
  xcrun devicectl device process launch --terminate-existing --device "<iPhone name>" com.enterprise.shell
```

If the lock screen names no backend, stop there: do not put the token anywhere else.

On the iPhone, once: **Settings > Enterprise Shell**, turn on **Allow local sign-in on
this unmanaged device**. Then tap **Manual login** in the app. That signs in the
made-up person.

## Remove the profile and the trust, afterwards

7. **Settings > General > About > Certificate Trust Settings**: turn
   **SignalGrid test** off.
8. **Settings > General > VPN & Device Management**, select the **SignalGrid test**
   profile, tap **Delete Profile** (some iOS screens say **Remove Profile**) and
   follow the onscreen instructions.
9. Restart the iPhone.
