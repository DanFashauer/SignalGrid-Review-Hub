# Effective local-logon read-back — can the drift auditor see what the device enforces?

> **Scope.** A sourcing note, no code (#489). It answers Puck 15's first task in
> `docs/BUILD_BACKLOG.md` ("source whether the EFFECTIVE user-rights list per device can be read
> back") and open question 7 of `docs/SESSION_PUCK_HARDWARE_HYPOTHESIS.md`. Compiled 2026-12-19 by
> the cloud offload worker from primary vendor documentation read that day. Every vendor fact below
> carries its primary URL; anything without one says **unsourced**. Nothing here was measured on a
> live tenant or device. SignalGrid never writes the list: every route below is a read, and none
> proposes a write call.

## The question

Puck 15 compares a declared-assigned workstation's local sign-in restriction with the confirmed
assigned user. There are two different things it could read:

- **Intended:** what an administrator configured (an Intune profile, a GPO, a Fleet profile).
- **Effective:** what the device actually enforces after every source has been merged (MDM, Group
  Policy, local edits).

Only the effective reading can show drift. If only the intended reading is available, the auditor
says so, and the finding stays `unknown`.

## Windows: `AllowLocalLogOn` / `DenyLocalLogOn`

What the policy is. The Policy CSP UserRights area defines
`./Device/Vendor/MSFT/Policy/Config/UserRights/AllowLocalLogOn` (and `.../DenyLocalLogOn`) as
device-scoped, format `chr`, access type "Add, Delete, Get, Replace", a list delimited by `0xF000`,
mapped to the Group Policy "Allow log on locally" under User Rights Assignment
(<https://learn.microsoft.com/en-us/windows/client-management/mdm/policy-csp-userrights>). Values are
users or groups, as SIDs or strings (same page).

| # | Route | Exact API or query | Permission | Effective or intended | Source |
|---|---|---|---|---|---|
| W1 | Policy CSP **Result** node, read over the MDM channel | OMA-DM `Get` on `./Device/Vendor/MSFT/Policy/Result/UserRights/AllowLocalLogOn` (and `.../DenyLocalLogOn`) | The device's MDM authority (only the enrolled MDM server can send the command) | **Effective across MDM-side providers.** The Result node "provides a read-only path to policies enforced on the device" and "groups the evaluated policies from all providers"; `Config` returns only what that one source set, and a source that wants "the result of conflict resolution" uses `Policy/Result`. Whether Result also reflects a right set by on-premises Group Policy or a local `secpol` edit is **unsourced**. | <https://learn.microsoft.com/en-us/windows/client-management/mdm/policy-configuration-service-provider> |
| W1a | W1 through Intune | No documented Intune or Graph operation sends an arbitrary OMA-DM `Get` and returns the value | — | **Unsourced.** No primary source found for reading a Result node's value back through Intune or Graph. | unsourced |
| W1b | W1 through Fleet | `POST /api/v1/fleet/commands/run` with a base64 SyncML payload, results from `GET /api/v1/fleet/commands/results?command_uuid=<uuid>` | Fleet API token for a role that can run MDM commands | Fleet's guide shows only an `<Exec>` example and does not name which SyncML verbs it supports or the Windows result format, so whether a `<Get>` on the Result node comes back with its value is **unsourced** | <https://fleetdm.com/guides/mdm-commands> |
| W2 | Intune configuration-profile reports ("Per setting status") | Intune admin center: Devices > Configuration > policy > Per setting status. A Graph export of this report is **unsourced** here. | Intune Read Only Operator, at least | **Intended (deployment state only).** The states are Succeeded ("the policy is applied successfully"), Error, Conflict, Pending, Not applicable. They report whether Intune's setting landed, not the list the device enforces. | <https://learn.microsoft.com/en-us/intune/intune-service/configuration/device-profile-monitor> |
| W3 | Fleet profile status "Verified" (Windows) | Fleet Controls > OS settings | Fleet admin | **Intended.** "All Windows profiles are 'Verified' after Fleet gets a 200 response from the Windows MDM protocol"; Fleet "only checks that the host returned a success status code, not which value is in effect." | <https://fleetdm.com/docs/using-fleet/mdm-custom-os-settings> |
| W4 | Defender Vulnerability Management **security baselines assessment**, read through advanced hunting | `POST https://graph.microsoft.com/v1.0/security/runHuntingQuery` with a KQL query on `DeviceBaselineComplianceAssessment` (columns `DeviceId`, `ConfigurationId`, `IsCompliant`, `Source`, `RecommendedValue`, `CurrentValue`), joined to `DeviceBaselineComplianceAssessmentKB` for the benchmark item | Graph `ThreatHunting.Read.All` (least privileged, delegated or application); licence: Defender Vulnerability Management Standalone, or the add-on for Defender for Endpoint Plan 2 | **Effective, if the item is assessed.** `CurrentValue` is the "set of detected values found on the device" and `Source` the "registry path or other location used to determine the current device setting". Caveats from the same pages: the table is marked prerelease; the benchmarks "currently only support Group Policy Object (GPO) configurations and not ... (Intune)"; non-English system locales are not supported; PowerShell Constrained Language Mode must be off; some items are "Manual check" and not assessed. Whether the CIS or STIG "Allow log on locally" item is automatically assessed is **unsourced** (the KB table on a live tenant would answer it). Whether "not supported for Intune" means an MDM-set right is misread is **unsourced**. | <https://learn.microsoft.com/en-us/defender-xdr/advanced-hunting-devicebaselinecomplianceassessment-table>, <https://learn.microsoft.com/en-us/defender-vulnerability-management/tvm-security-baselines>, <https://learn.microsoft.com/en-us/graph/api/security-security-runhuntingquery> |
| W5 | Entra ID or Intune device inventory (`managedDevice` and similar) | — | — | **Unsourced.** No primary source found that exposes a device's user-rights assignment as an inventory property. | unsourced |

## Mac: local accounts and Platform SSO `EnableCreateUserAtLogin`

What the setting is. Platform SSO's `EnableCreateUserAtLogin` is a key of the Extensible Single
Sign-On `PlatformSSO` dictionary, false by default
(<https://developer.apple.com/documentation/devicemanagement/extensiblesinglesignon/platformsso-data.dictionary>).
It stops new accounts being created at the login window; it does not remove an existing local
account, which is why the Mac half also reads the accounts (Puck 15's row says the same).

| # | Route | Exact API or query | Permission | Effective or intended | Source |
|---|---|---|---|---|---|
| M1 | Fleet osquery `users` table (local accounts) | Live query or Fleet policy: `SELECT uid, username, directory, shell FROM users;` | Fleet role that can run queries | **Effective.** "Local user accounts (including domain accounts that have logged on locally on Windows)", listed for macOS. The `type` column (local, roaming, system) is Windows only, so on a Mac telling a person's account from a system account needs another rule (for example `uid` range or `shell`); which rule is right is **unsourced**. | <https://fleetdm.com/tables/users> |
| M2 | Fleet osquery `managed_policies` table (installed managed preferences) | `SELECT domain, name, value, username FROM managed_policies WHERE domain LIKE 'com.apple.extensiblesso%';` | Fleet role that can run queries | **Effective for flat keys.** "The managed configuration policies from AD, MDM, MCX, etc.", macOS only, columns `domain` ("equivalent to a configuration profile's `PayloadType`"), `name`, `value`, `username`. `EnableCreateUserAtLogin` sits inside the nested `PlatformSSO` dictionary, and the page does not say how nested values are represented, so whether this query returns it is **unsourced**. | <https://fleetdm.com/tables/managed_policies> |
| M3 | Fleet profile status "Verified" (macOS) | Fleet Controls > OS settings | Fleet admin | **Intended, with a device check of unstated depth.** "For macOS configuration profiles, Fleet verified by running an osquery query"; which values that query compares is not stated, so whether it proves `EnableCreateUserAtLogin` is in effect is **unsourced**. | <https://fleetdm.com/docs/using-fleet/mdm-custom-os-settings> |
| M4 | Jamf Pro computer inventory, local accounts | `GET /api/v1/computers-inventory?section=LOCAL_USER_ACCOUNTS` (fields include `localUserAccounts[].username`, `localUserAccounts[].fullName`); `section=CONFIGURATION_PROFILES` lists installed profiles | Jamf Pro API privilege for computer inventory reads: exact name **unsourced** | **Effective for accounts**, as of the last inventory update, and only when inventory collection is set to collect local accounts (that setting's documentation is **unsourced** here). Whether the `CONFIGURATION_PROFILES` section returns payload values such as `EnableCreateUserAtLogin`, rather than profile identifiers, is **unsourced**. | <https://developer.jamf.com/jamf-pro/docs/deprecation-of-classic-api-computer-inventory-endpoints> |
| M5 | Intune for macOS | Device configuration reports (same states as W2) | Intune Read Only Operator | **Intended (deployment state only)**, as W2. A local-account inventory for macOS through Intune or Graph is **unsourced**. | <https://learn.microsoft.com/en-us/intune/intune-service/configuration/device-profile-monitor> |
| M6 | Apple MDM `ProfileList` command | — | — | **Unsourced.** The primary page was not readable here, so whether its response carries payload values or only profile metadata is not stated. | unsourced |

## What the repository has today

No reader for any of these routes exists in the code. `git grep -n -i "AllowLocalLogOn\|userrights\|user-rights" -- lib artifacts native`
returned nothing on 2026-12-19. `pnpm run check:absence AllowLocalLogOn` returned "INCONCLUSIVE":
no file, CI workflow or extension is named for it, and the word appears only in
`docs/BUILD_BACKLOG.md`, `docs/DECISION_RECORDS.md` and `docs/SESSION_PUCK_HARDWARE_HYPOTHESIS.md`,
all three planning prose, not a reader. `pnpm run check:absence --patterns "Policy/Result" "DeviceBaselineComplianceAssessment" "runHuntingQuery"`
returned "✓ CORROBORATED across 3 differently-shaped probes" (no tracked path holds any of them).

## Which reading Puck 15 can rely on

- **Windows: effective only where Defender security baselines assessment runs** (W4) and its
  "Allow log on locally" item is shown to be auto-assessed on that tenant; then `CurrentValue` is a
  device-observed list. The MDM Result node (W1) is the documented effective value across MDM
  sources, but no documented route returns it through Intune or Graph, and through Fleet it is
  unsourced. Everywhere else the auditor has **intended-only** state (W2, W3), which cannot show
  drift.
- **Mac: effective for local accounts** through Fleet's `users` table (M1) or Jamf inventory (M4).
  **`EnableCreateUserAtLogin` is unsourced as an effective read** (M2, M3 and M4 each leave it
  open), so the auditor treats it as intended-only.
- **Fail-closed consequence, unchanged from the backlog row:** where no effective reading is
  sourced and present for a device, the list is `unknown` → `ASSIGNMENT_NOT_ENFORCED_LOCALLY`,
  `step_up` for high-risk workflows from that workstation only. An intended-only reading never
  clears the finding; it can only be shown beside it.

## What would close the remaining gaps

Each is a read on a live tenant or device, not something more desk research can settle:

1. On a Defender tenant with the baselines add-on, query `DeviceBaselineComplianceAssessmentKB` for
   the "Allow log on locally" item and confirm it is auto-assessed, then compare `CurrentValue` with
   a device whose right was set by Intune (the "GPO only" caveat).
2. Through Fleet, send a SyncML `<Get>` on `./Device/Vendor/MSFT/Policy/Result/UserRights/AllowLocalLogOn`
   to a test Windows host and read the result payload.
3. On a Mac with a Platform SSO profile, run the M2 query and see whether `EnableCreateUserAtLogin`
   appears.
