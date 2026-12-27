# Jamf Pro *User and Location* — field list, read route, population paths, change record

> **Scope.** A sourcing note for GitLab #494, no code. It answers the Jamf step of Puck 12 in
> `docs/BUILD_BACKLOG.md` ("its field list is unsourced, so sourcing it is this row's first step for
> Jamf"). Written 2026-12-19 from Jamf's own documentation: the Jamf Pro Documentation 11.35.0 on
> learn.jamf.com and the API reference on developer.jamf.com. Every page cited here was read again
> on 2026-12-27, when 11.35.0 was still the current version. Every vendor fact carries its primary
> URL; anything without one says **unsourced**. Nothing here was measured on a live Jamf Pro
> instance. SignalGrid only reads the assignment: every route below is a read, and none proposes a
> write call. The write routes in § 3 are named only so that Puck 12 can label a value an API wrote
> as `api_override`.

## 1. The field list

**Computers.** The *User and Location* category holds: Username, Full Name, Email address,
Position, Department, Building, Room. "All User and Location category inventory attributes are
editable and can be populated automatically by assigning a user to a computer."
(<https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/User_and_Location_Category_macOS>)
The Jamf Pro API's computer schema `ComputerUserAndLocation` also carries `phone` and
`extensionAttributes`, and gives department and building as IDs: `username`, `realname`, `email`,
`position`, `phone`, `departmentId`, `buildingId`, `room`, `extensionAttributes`
(<https://developer.jamf.com/jamf-pro/reference/get_v4-computers-inventory>).

**Mobile devices.** Username, Managed Apple Account ("only displays for devices enrolled using User
Enrollment"), Full Name, Email Address, Phone Number, Position, Department, Building, Room
(<https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/User_and_Location_Category_iOS>).
The API schema `MobileDeviceUserAndLocation`: `username`, `realName`, `emailAddress`, `position`,
`phoneNumber`, `departmentId`, `buildingId`, `room`, `building`, `department`,
`extensionAttributes` (<https://developer.jamf.com/jamf-pro/reference/get_v2-mobile-devices-detail>).
Whether the Managed Apple Account is returned in this section, or elsewhere, is **unsourced**: the
schema above does not list it.

**Puck 12's `assignedUser`** maps to `username`. The other fields describe the person and place.
They are not an assignment.

One caveat from the same two category pages: "The Username field does not automatically populate in
the inventory record when a computer or mobile device is enrolled by a Jamf Pro user who has an
account in Settings > System > User accounts and groups." An empty username therefore does not
prove that nobody is assigned. Puck 12 reads it as `assignedUser: null`, with the reason left
unknown.

## 2. The read-only route and its privilege

| # | Route | Exact call | Privilege | Source |
|---|---|---|---|---|
| R1 | Jamf Pro API, computers | `GET /api/v4/computers-inventory?section=USER_AND_LOCATION` (paginated; `USER_AND_LOCATION` is a value of `ComputerSectionV4`) | Read Computers | <https://developer.jamf.com/jamf-pro/reference/get_v4-computers-inventory> |
| R2 | Jamf Pro API, mobile devices | `GET /api/v2/mobile-devices/detail?section=USER_AND_LOCATION` (paginated; `USER_AND_LOCATION` is a value of `MobileDeviceSection`) | Read Mobile Devices | <https://developer.jamf.com/jamf-pro/reference/get_v2-mobile-devices-detail> |
| R3 | Classic API, computer history | `GET /JSSResource/computerhistory/id/{id}/subset/UserLocation` | Read - Computers | <https://developer.jamf.com/jamf-pro/reference/findcomputerhistorybyidsubset>, <https://developer.jamf.com/jamf-pro/docs/classic-api-minimum-required-privileges-and-endpoint-mapping> |
| R4 | Classic API, mobile-device history | `GET /JSSResource/mobiledevicehistory/id/{id}/subset/UserLocation` | Read - Mobile Devices | <https://developer.jamf.com/jamf-pro/reference/findmobiledevicehistorybyidsubset>, <https://developer.jamf.com/jamf-pro/docs/classic-api-minimum-required-privileges-and-endpoint-mapping> |

Use R1 rather than the older computer endpoints. The Classic `GET /computers` is "Deprecated
2025-02-11" (privilege mapping page above). The v1 computer inventory endpoint is "Deprecated on
2025-06-30 - use /v4/computers-inventory instead"
(<https://developer.jamf.com/jamf-pro/reference/get_v1-computers-inventory>). The field mapping
from the Classic `location.*` names to `userAndLocation.*` is in
<https://developer.jamf.com/jamf-pro/docs/deprecation-of-classic-api-computer-inventory-endpoints>.

**Freshness.** Computers submit inventory through the preconfigured "Update Inventory" policy, "once
a week" by default
(<https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/Computer_Inventory_Information>).
Mobile devices submit "once every day" by default
(<https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/Mobile_Device_Inventory_Collection_Settings>).
Whether an admin edit shows in the API before the next inventory report is **unsourced**. Puck 12's
freshness, "the time since the last successful read", is SignalGrid's own read time and does not
rely on either schedule.

## 3. How the fields get populated, mapped to Puck 12's `provenance`

| # | Path | What the source says | `provenance` | Source |
|---|---|---|---|---|
| P1 | Admin assigns a user in the console | Computers or Devices > the record > *User and Location* > Edit, then search for a user and **Choose** (Full Name, Email Address, Phone Number and Position fill in), or "assign and create a new user". Requires the device to be enrolled. For mobile devices, the account needs the "Assign Users to Mobile Devices" privilege. | `admin_set` | <https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/User_Assignments>, <https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/Manually_Assigning_a_User_to_a_Computer_or_Mobile_Device> |
| P2 | Admin edits a user's details | Changes to User and Location "are applied in the Users tab. This specified information is also applied in the inventory information for mobile devices and other computers that the user is assigned to." **One edit changes every device assigned to that user.** | `admin_set` | <https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/Viewing_and_Editing_Inventory_Information_macOS> |
| P3a | User-initiated enrollment, the person signs in with a directory account | User assignment happens "During user-initiated enrollment (LDAP users only)". "When a user logs in with an LDAP directory account, user and location information is submitted to Jamf Pro during enrollment." | `enrolling_user` | <https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/User_Assignments>, <https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/Providing_an_Enrollment_URL_to_Users> |
| P3b | User-initiated enrollment, a Jamf Pro account signs in | "When a user logs in with a Jamf Pro user account, an LDAP user can be assigned to the device." The assigned person is chosen, and **need not be the person who enrolled the device.** | `admin_set`, never `enrolling_user` | <https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/Providing_an_Enrollment_URL_to_Users> |
| P4 | Automated Device Enrollment (PreStage) with authentication | "LDAP authentication during enrollment also automatically populates user and location information" in the inventory record, on computers and on mobile devices. Which fields it fills, and whether a cloud identity provider does the same, is **unsourced** here. | `enrolling_user` | <https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/Configuring_Remote_Management_Settings_during_Automated_Device_Enrollment>, <https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/Supervising_Devices> |
| P5 | PreStage *User and Location* payload | An admin-set value stored "for each computer enrolled using a PreStage enrollment", "most useful when computers in scope of the PreStage are associated with a static, known location". | `admin_set` (one value for every device in the PreStage, so it says nothing about one person) | <https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/Computer_PreStage_Enrollment_Payload_Reference>, <https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/Mobile_Device_PreStage_Enrollment_Payload_Reference> |
| P5b | Enrollment profile for Apple Configurator (mobile devices) | The admin can "specify user and location information for the devices" in the profile. | `admin_set` (one value for every device enrolled with that profile, as in P5) | <https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/Creating_an_Enrollment_Profile_for_Use_with_Apple_Configurator> |
| P6 | Inventory Preload (CSV) | Admin uploads a CSV keyed on serial number. Its fields include Username, Full Name, Email Address, Phone Number, Position, Department, Building and Room. Preload "takes precedence over Directory Service device data", and "any manual edits or mass action updates … will be overwritten by the Inventory Preload data when inventory collection runs." | `admin_set` | <https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/Inventory_Preload> |
| P7 | Inventory update from a directory | Inventory collection can "Collect user and location from a directory service (only available if a directory service is set up in LDAP Servers or Cloud Identity Providers in Jamf Pro)". The category page says this setting must be on "to collect User and Location information for computers". Whether it can set the *username* itself, or only fills the other fields for a username already set, is **unsourced**. | no exact term. Use `unknown` until the mechanism is sourced; it is not the enrolling user and not an admin choice per device. | <https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/Computer_Inventory_Collection_Settings>, <https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/Mobile_Device_Inventory_Collection_Settings>, <https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/User_and_Location_Category_macOS> |
| P8 | API write | The Classic API's `PUT /computers/id/{id}` needs "Update - Computers" and "Update - Users". The privilege mapping lists the write routes; SignalGrid never calls them. | `api_override` | <https://developer.jamf.com/jamf-pro/docs/classic-api-minimum-required-privileges-and-endpoint-mapping> |
| P9 | Mass action | The computer mass actions edit building, department or site, not the username. | not an assignment path (location only) | <https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/Mass_Actions_for_Computers> |
| — | `first_sign_in`, `dem` | No Jamf page read here describes a first-sign-in or device-enrollment-manager assignment. In Puck 12's row both terms describe Intune. | do not use for Jamf | unsourced |

**Re-enrollment can blank the fields and erase their history.** Two Jamf Pro settings apply when a
device that already has a record enrolls again. "Clear user and location information on mobile
devices and computers" leaves the fields blank, unless the person who signs in or is assigned at
enrollment fills them. "Clear user and location history information on mobile devices and computers"
removes every *User and Location History* entry
(<https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/Re-enrollment_Settings>). A blank
username after a re-enrollment therefore does not show that somebody ended the assignment.

**The reading does not name its own path.** Nothing in R1 or R2 says which path in the table set the
value. A per-device `provenance` cannot come from the read alone. It is `unknown` unless the
organization declares how it populates Jamf (for example "Inventory Preload only"), and a declared
path is the organization's statement, not something Jamf observed.

## 4. Change time and change author

| # | Route | What it carries | `changedAt` | `changedBy` | Source |
|---|---|---|---|---|---|
| C1 | Computer history, *User and Location History* (R3) | "A record of the current information is added to the list whenever changes are made to the User and Location category." Each `user_location[].location` entry has `date_time`, `date_time_epoch`, `date_time_utc`, `username`, `full_name`, `email_address`, `phone_number`, `department`, `building`, `room`, `position`. | **Available, with the checks below**: the `date_time_utc` of the newest entry, read with no username filter | **unknown**: the entry has no author field | <https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/Computer_History_Information>, <https://developer.jamf.com/jamf-pro/reference/findcomputerhistorybyidsubset> |
| C2 | Mobile-device history, *User and Location History* (R4) | Same sentence for mobile devices. The API page names the `UserLocation` subset but documents no response body. | **unsourced** until the response shape is read on a live instance | **unknown** | <https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/Mobile_Device_History_Information>, <https://developer.jamf.com/jamf-pro/reference/findmobiledevicehistorybyidsubset> |
| C3 | Computer history, *Audit Logs* | Lists two events: FileVault key viewed and Wipe Computer sent, each with the time and "the username of the administrator who initiated the event". A User and Location change is not one of them. | — | **not from this route** | <https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/Computer_History_Information> |
| C3b | Mobile-device history, `Audits` subset of R4 | The API page lists `Audits` as a subset value and documents no response body. The manual's *Audit Logs* entry for mobile devices does not list which events it holds. Whether a User and Location change appears there, or who made it, is **unsourced**. | — | **unsourced** | <https://developer.jamf.com/jamf-pro/reference/findmobiledevicehistorybyidsubset>, <https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/Mobile_Device_History_Information> |
| C4 | Object history (*History* on a Jamf Pro object) | Shows "the date/time the Jamf Pro object was created or edited" and "the username of the administrator who made the change". Whether a computer or mobile-device record is such an object, and whether its User and Location edits appear there, is **unsourced**. Inventory Preload has its own history (`GET /api/v2/inventory-preload/history`, privilege Read Inventory Preload Records, entries `username`, `date`, `note`, `details`), but it records preload changes, not per-device assignments. | — | **unsourced** for a device | <https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/Viewing_the_History_of_a_Jamf_Pro_Object>, <https://developer.jamf.com/jamf-pro/reference/get_v2-inventory-preload-history> |

**How to read `changedAt` from C1 (fail-closed):**

1. Take the newest history entry by `date_time_utc`. Do not filter by username first: a filter would
   skip a newer entry for somebody else and return an old time as if nothing had happened since.
2. If that entry's `username` differs from the username in the current read (R1), report the
   disagreement and set `changedAt` to `unknown`.
3. If there is no entry, or any entry's time is missing or cannot be parsed, `changedAt` is
   `unknown`. An unreadable entry could be the newest one, and an empty history can also mean that a
   re-enrollment erased it (§ 3).
4. The time covers **any** edit to the category. A new room or phone number adds an entry too, so
   `changedAt` says when the record last changed, not when this person was assigned.

**Answer for Puck 12.** On computers, `changedAt` can be filled from C1 under those four rules. On
mobile devices it is `unknown` until C2's response is read. `changedBy` reads `unknown` on both: no
Jamf route sourced here names who changed a device's User and Location. `ticketRef` does not appear
in any schema read here and stays the organization's to supply.

## What the repository has today

No reader for any of these routes was found. On 2026-12-27, before this note was added:

- `git grep -n -i -E "userAndLocation|user_and_location|computerhistory" -- lib artifacts native scripts`
  printed nothing.
- `pnpm run check:absence --patterns userAndLocation computerhistory USER_AND_LOCATION` printed
  "✓ CORROBORATED across 3 differently-shaped probes".
- `pnpm run check:absence jamf_user_and_location` printed "? INCONCLUSIVE" (exit 2). The exact term
  appears only in `docs/BUILD_BACKLOG.md`, in Puck 12's row, which is planning text and not a reader.

The two `check:absence` probes also match file names, so with this note in the tree they find the
note itself. The `git grep` line is the one to repeat.

## Consequences for Puck 12 (fail-closed)

- `source: jamf_user_and_location`, `assignedUser` = `username` from R1 or R2. An empty username is
  `null` with the reason unknown (§ 1 caveat, and re-enrollment in § 3).
- `provenance` is `unknown` unless the organization declares its population path (§ 3).
  `api_override` applies only where the organization says an integration writes the field.
- `changedAt` comes from C1 on computers, under the rules in § 4, and is `unknown` on mobile
  devices. `changedBy` is `unknown`.
- One P2 edit changes every device assigned to that user, and a P6 Preload overwrites manual edits
  at the next inventory. A device's value can therefore change without anyone touching that device.
  Puck 12 compares each read with the last one, not with what an admin says they set.