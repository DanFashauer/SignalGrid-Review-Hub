# Kiosk lockdown — MDM configuration

**The device-side half of the kiosk.** An iOS app cannot make itself
non-removable, keep the worker from leaving it, or auto-relaunch — those are OS
capabilities gated on **supervision + MDM**. The app does its half alone: it
declares full screen (`UIRequiresFullScreen` in
`native/ios/EnterpriseShell/Info.plist`, which on current iPadOS opts out of Split
View, Slide Over and resizable windows; an app-declared key, no MDM needed — Apple
is deprecating it, so re-check on each major iPadOS), and `KioskController` requests
Autonomous Single App Mode, which only a supervised device carrying this profile
grants. This profile does the other half. **None of the MDM half works on an
unsupervised device or the simulator** — that is why the shell is removable and
can be left there.

## What `EnterpriseShell-Kiosk.mobileconfig` does

| Payload | Effect |
| --- | --- |
| `com.apple.applicationaccess` | `allowAppRemoval = false` (the app is non-deletable) and `autonomousSingleAppModePermittedAppIDs` (**authorizes** `com.enterprise.shell` to enter Autonomous Single App Mode — ASAM). |
| `PayloadRemovalDisallowed = true` | The profile itself can't be removed on-device (it is still removable remotely by the MDM that installed it). |

The lock is **ASAM, which the app controls** — `KioskController` enters it while
the device is badge-idle and **releases it on authentication** so the worker
reaches their admin-allowlisted apps. That is what makes "the worker can't remove
the app, and the device self-locks to the shell between users" true **without**
permanently trapping the device.

> **Why not hard Single App Mode (`com.apple.app_lock`)?** That payload pins the
> device to one app from the server side, and the app *cannot exit it on its own* —
> so `KioskController.releaseLock()` on sign-in would be a no-op and the worker
> would never reach normal apps. It is intentionally **omitted**: this product's
> model is kiosk-**until-auth**, then release, which only ASAM can express. (A true
> never-leaves-one-app kiosk — a wall display, a single-purpose scanner — is the
> case where `app_lock` is correct; this isn't that.)

## Deploy

1. **Supervise the device** — via Apple Business/School Manager + Automated Device
   Enrollment (preferred, for fleets) or Apple Configurator (for a few devices).
   ASAM authorization requires supervision; it is refused otherwise.
2. **Enroll in your MDM** — Fleet is the MDM this repo is built against (see
   `fleet/README.md` and `fleet/profiles/signalgrid-restrictions.mobileconfig`,
   the Fleet-delivered twin of this profile); Jamf, Intune, Kandji, Mosyle and
   the rest deliver the same payload.
3. **Install this profile** through the MDM (or scope it to the kiosk device
   group). Push the Enterprise Shell app as a **managed, non-removable** app.
4. Verify: at badge-idle the device is locked to Enterprise Shell (Home
   gesture/button do nothing) and the app has no delete affordance; after a valid
   badge tap the shell releases ASAM and the allowlisted apps become reachable.

## Managed App Configuration (per-app, set in the MDM — not in this profile)

The shell reads these keys from Managed App Config (delivered under
`com.apple.configuration.managed`). Set them on the app assignment in your MDM:

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `SingleAppModeEnabled` | Boolean | `true` | Shell requests ASAM when active. |
| `AllowManualOverride` | Boolean | `false` | Show the disaster-recovery override on the lock screen. **Not recommended.** Default `false` whether or not any app-config is delivered; the unmanaged path is the holder's Settings-bundle switch `local_session_allowed`, refused whenever a kiosk lock is engaged. |
| `RecoveryCode` | String | — | Admin code that releases the kiosk for recovery (only if `AllowManualOverride`). Rotate per fleet. |
| `BackendBaseURL` | String | — | Control-plane base URL (`https://`; http only for loopback). Required on a managed device for any session to start. |
| `BackendBearerToken` | String | — | Tenant bearer the served `/v1` surface requires. |
| `BackendWorkflowKey` | String | `clinical-session` | `workflowKey` sent at session start. |
| `ExpectedZone` | String | — | The zone the device belongs in. Elsewhere, or somewhere unknown, the work screen is refused; no trusted source of the current zone is built yet, so a named zone refuses every real phone today. Exactly `none` declares that no zone rule applies. Unset, empty or not a string ⇒ refused (`ZONE_RULE_NOT_DECLARED`). Without a managed dictionary, `EXPECTED_ZONE` in the environment; never a launch argument. |
| `DeviceRef` | String | — | The name the server knows this phone by. **One value per device**, e.g. the management system's device id variable; the same value on all phones makes the server answer about one device for all of them. Unset or an unfilled placeholder ⇒ the app's own id, and every `allow` keeps one extra step. Without a managed dictionary, `DEVICE_REF` in the environment; never a launch argument. |
| `badge_reader_type` | String | `keyboard_wedge` | Which badge-reader provider the shell builds (`BadgeReaderType` raw value). A present managed dictionary answers only from itself; the environment fallback exists on the simulator or with no dictionary. |
| `badge_reader_service_uuid` | String | — | The Bluetooth service the `bluetooth_le` reader searches for: a UUID, full or in the 4- or 8-digit short form. Required for that reader, with `badge_reader_characteristic_uuid`; without both, no reader is built and the lock screen says which one is missing. Same precedence as `badge_reader_type` (`BADGE_READER_SERVICE_UUID` in the environment). |
| `badge_reader_characteristic_uuid` | String | — | The one characteristic in that service that carries the badge number. Same form, precedence and effect when missing as `badge_reader_service_uuid` (`BADGE_READER_CHAR_UUID` in the environment). |
| `identity_provider_type` | String | — | `IdentityProviderType` raw value, same precedence as `badge_reader_type`; unset ⇒ the control-plane session provider. |

## Not in this profile: declarative configurations

Three controls a shared clinical device should carry are **declarations**, which
the MDM delivers over its declarative channel — they cannot be expressed in this
`.mobileconfig`. All three are supervised-only. From the Apple Platform
Deployment guide, 2026-09-17 edition (`native/ios/FLEET_MDM.md` items c and d):

| Declaration | Minimum OS | What it does here |
| --- | --- | --- |
| App settings | iOS / iPadOS 27 | The allow-list of (c) as a declaration, plus default privacy permissions for the shell (camera, Bluetooth, local network) with a justification string. |
| External intelligence | iOS / iPadOS 26.4 | Turns off external intelligence integrations and their sign-in on a device that passes between clinicians. |
| Apple Intelligence | iOS / iPadOS 26.4 | Turns off Writing Tools, Genmoji, Image Playground, Visual Intelligence and the per-app summaries; forces on-device dictation and translation. |

## What the simulator can and can't show

- **Can**: the full session flow, the configured per-role workspace and its
  launchable apps, teardown, idle-lock, the Assist gate, and the app's own
  full-screen declaration (`UIRequiresFullScreen` is app-declared and needs no MDM
  on current iPadOS).
- **Can't**: Autonomous Single App Mode (the device held on the shell so the
  worker cannot leave it), non-removability, auto-relaunch — all require a
  supervised device with this profile. On the simulator the app is removable and
  can be left; that is expected, not a bug.
