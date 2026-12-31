# One test iPhone, one Mac, one network

`scripts/mac/iphone-way.sh` gives one test iPhone an https way to the api-server on
a Mac in the same network, for as long as the script runs. No public address, no
tunnel service, and no exception for insecure connections in the app.

## What is proven, and what is not

Proven on Linux with real sockets (`scripts/mac/iphone-way-proof.mjs`), also with
bash 3.2.57 and LibreSSL 3.3.6 on Linux: https with the test authority works;
without it, over plain http or under a wrong name it is refused; nothing listens
on all addresses; after the script ends nothing listens and the folder is gone.

**Not proven:** it has not run on a Mac, an iPhone or the iOS simulator. The taps
below come from Apple's pages and have not been tried. The script also does not put
the server's address or the token into the app; this page does not cover that step.

## Run it on the Mac

```bash
pnpm --filter @workspace/api-server run build
bash scripts/mac/iphone-way.sh      # Ctrl-C stops it and removes everything
```

It prints the https address, the profile file and the token file. The server holds
sample data only. It stops by itself after 120 minutes (`SG_PHONE_MINUTES`).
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

**Remove both, afterwards:**

7. **Settings > General > About > Certificate Trust Settings**: turn
   **SignalGrid test** off.
8. **Settings > General > VPN & Device Management**, select the **SignalGrid test**
   profile, tap **Delete Profile** (some iOS screens say **Remove Profile**) and
   follow the onscreen instructions.
9. Restart the iPhone.
