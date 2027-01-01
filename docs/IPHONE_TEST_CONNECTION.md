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
device and an unknown person get nothing. The first phone that signs in is the phone of the
run: from then on every question with the token has to come from its network address. Wi-Fi
switched off and on, or a renewed private address, can give the phone a new one. It then gets
403 until the script is started again; that is this rule and not a fault in the app.

Run on a Mac on 2027-01-01: the checks of that day (not yet the other network address and
the script killed outright), and the app itself over this way in the iPhone simulator (iOS
27.0). With the authority trusted it signs in and works, and each of `allow`, `step_up`,
`restrict` and `deny` shows as it should; without the trust it uses no answer and names the
invalid certificate. There the trust, the values and the badge were given by simulator
commands, not by the steps below.

**Not proven:** it has not run on a real iPhone. The taps below come from Apple's pages
and have not been tried, and neither has `start-app.sh`.

## Run it on the Mac

```bash
pnpm --filter @workspace/api-server run build
bash scripts/mac/iphone-way.sh      # Ctrl-C stops it and removes everything
```

It prints the https address, the profile file, the token file and the command that starts
the app. It stops by itself after 120 minutes (`SG_PHONE_MINUTES`). If the script is killed
outright once it is listening, its https front stops everything and removes the folder. If
it is killed earlier, if both are killed at once, or if the Mac loses power, the folder can
stay: delete `sg-iphone-…` in the temporary folder by hand. It can hold keys and that run's
token.

The server is started the way a customer would start it, and reads its people and
devices from a stand-in for Microsoft Graph on this Mac. The stand-in holds one device
name (`sample-phone-…`) and one made-up person, nothing else; no real tenant is read.
The answers say `live` because the server really read a source. **That source is sample
data**, and the script says so when it starts. `SG_PHONE_ANSWER` (`allow`, `step_up`, `restrict`, `deny`; default `allow`) says
how the stand-in describes the phone, so each answer can be seen once.

Two settings the app depends on, and the script makes both. For a server or a start of your own:
the server needs `SIGNALGRID_ESTATE_WORKFLOWS=clinical-session=elevated`, or the sign-in gets
a 404; and the app is told its device name by `DEVICE_REF`. The demo flag
`-DemoBackendDevice` is not the same: with it the app rightly asks for one more step.

`SG_PHONE_ADDRESS`, `SG_PHONE_NAME` and `SG_PHONE_PORT` override what it detects. With a
VPN on, or a network cable next to Wi-Fi, it can find the wrong address: give it the
Wi-Fi one.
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

## Start the app

The app must be installed from Xcode. A build for a real iPhone is signed under a bundle id
of your own (`native/ios/Signing.local.xcconfig.example`): put `SHELL_BUNDLE_ID=<bundle id>`
in front of the commands below, or an app is asked for that is not on the phone. For
`<iPhone name>`, the identifier that `xcrun devicectl list devices` shows is the safer
choice: a name can hold an apostrophe or a space that is easily typed differently.

The script writes `start-app.sh` into its folder
and prints the whole command. It gives this one start of the app what a management system
would give it for good: the address, the token, the device name the server knows this
phone by (`DeviceRef`) and that no zone is expected (`ExpectedZone` is `none`; reading the
zone on a real phone is deferred).
Opened from the home screen the app has none of these. It has no server, so no session on the
server starts; with the local sign-in below turned on, **Manual login** then opens a session on
the phone alone.

First without the token. The lock screen must then name the Mac under "Backend":

```bash
bash <folder>/start-app.sh "<iPhone name>" --no-token
```

Only when that worked, with it. The token is read from its file and is never part of the
command line:

```bash
bash <folder>/start-app.sh "<iPhone name>"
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
