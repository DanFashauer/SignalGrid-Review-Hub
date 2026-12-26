# What an iPad reports for `device.operating-system.family`: sourcing note

Status: research note for GitLab #501, written 2026-12-19. The two Apple web pages were
read again on 2026-12-25 and still say what is quoted here; the open-source repositories
were not read again. It changes no code. Every mapping decision stays with the owner (see
"Question 3"). It answers item 2 of
the `docs/BUILD_BACKLOG.md` row "A real iPhone/iPad DDM report cannot read
`standard` yet".

## Why it matters

`lib/ddm-connector/src/index.ts` lists `DDM_PLATFORMS` as `iOS`, `macOS`, `tvOS`,
`visionOS` and `watchOS`, and its comment says iPadOS sits under Apple's `iOS` key.
Any other family value, `iPadOS` included, normalizes to `unknown` and raises
assurance. If a real iPad sends `iPadOS`, every iPad reads platform unknown and steps up
on every decision.

## Short answer

**No source shows the string an iPad sends on the wire.** No Apple source and no
open-source MDM fixture we found holds a status report captured from an iPad. The
sources that name a value disagree:

| Says | Source | Kind |
| --- | --- | --- |
| `iOS` or `macOS` given as examples; `iPadOS` not named as a value | Apple schema, `device.operating-system.family.yaml` line 57, and Apple developer documentation | Apple, primary, schema |
| `iOS`, `iPadOS`, `macOS` or `tvOS` given as examples | Apple Platform Deployment guide, "Declarative status reports" | Apple, primary, prose |
| `iOS` on an **iPhone** (real device) | KMFDDM test data (iPhone 8 Plus, iOS 16.0) | open-source MDM, captured payload |
| `iPadOS` used in a predicate example | Jamf Platform Blueprints API spec | vendor API example, not a payload |
| `iPadOS` emitted for any `iPad*` model | go-apple-dm simulator | synthetic, not a payload |

So the wire value for an iPad is **unsourced**. Both `iOS` and `iPadOS` are possible
on the evidence we have.

## Question 1: what does an iPad (and a Shared iPad) report?

### Apple, primary

1. **Apple's schema repository**, apple/device-management, tag `Release-v27.0`,
   commit 09f249a06e7e3289930bf6d05f38fb562f748ebf (the commit this repo vendors,
   per `third_party/apple-device-management/VENDORED.md`). The file is
   [declarative/status/device.operating-system.family.yaml](https://github.com/apple/device-management/blob/09f249a06e7e3289930bf6d05f38fb562f748ebf/declarative/status/device.operating-system.family.yaml).
   Line 57 says: "The operating system family in use on the device, such as `macOS`
   or `iOS`." It has no `rangelist`, so Apple does not list the allowed values. Its
   `supportedOS` block has `iOS` (with a `sharedipad` scope, system and user
   channels), `macOS`, `tvOS`, `visionOS` and `watchOS`, and no `iPadOS` key. Every
   release of this file back to `Release_iOS-15_macOS-12` (2022-06-03) keeps the same
   "such as macOS or iOS" wording. The only example,
   [examples/declarative/status/device.operating-system.family/example1.json](https://github.com/apple/device-management/blob/09f249a06e7e3289930bf6d05f38fb562f748ebf/examples/declarative/status/device.operating-system.family/example1.json),
   is `{"device": {"operating-system": {"family": "iOS"}}}` and does not say which
   device it came from. The same holds at the repository head we checked,
   4247d8083a5d86f9e10df303ba5f60d7e5f48f3c (2026-12-17).
2. **Apple developer documentation**,
   [StatusDeviceOperatingSystemFamily](https://developer.apple.com/documentation/devicemanagement/statusdeviceoperatingsystemfamily),
   read 2026-12-19. Availability lists "iPadOS 15.0+" as a platform, next to iOS 15.0,
   macOS 13.0, tvOS 16.0, visionOS 1.1 and watchOS 10.0. The value text is the same as
   the schema: "such as `macOS` or `iOS`". Listing iPadOS as a platform that sends the
   item does not say which string it sends.
3. **Apple Platform Deployment guide**,
   [Declarative status reports](https://support.apple.com/guide/deployment/declarative-status-reports-depd90ee8a5f/web),
   published 2026-09-17, read 2026-12-19. The row "Device operating system family"
   says: "Operating system family, such as iOS, iPadOS, macOS, or tvOS". This is the
   only Apple text we found that names `iPadOS` beside this item. It is weak evidence
   for the wire string, because the same table writes values in a human-readable form
   that differs from the wire:
   - It gives "Device operating system version" as "such as iOS 15.4". A real payload
     (KMFDDM, below) sends `"version": "16.0"` with no OS name; "iOS 16.0" is in
     `marketing-name`.
   - It gives "Device model family" as "such as iPhone, iPad, Mac, or Apple TV".
     Apple's own predicate example,
     [examples/declarative/declarations/activations/simple/example2.json](https://github.com/apple/device-management/blob/09f249a06e7e3289930bf6d05f38fb562f748ebf/examples/declarative/declarations/activations/simple/example2.json)
     line 6, matches `@status(device.model.family) == 'AppleTV'`, with no space.

   So the guide shows that iPadOS is a platform that reports this item. It does not
   show the exact string.

**Shared iPad.** The schema allows the item on both the system and user channels of
a Shared iPad (`sharedipad` under `supportedOS.iOS`). No source says the value
differs by channel or between a Shared iPad and a single-user iPad, and none shows
either one. Shared iPad, both channels: **unsourced**.

### Open-source MDMs, recorded payloads

4. **KMFDDM** (jessepeterson/kmfddm, commit
   544a789d887069cd29b33086711d19fc62bf0ae7). The captured report
   [ddm/testdata/A047820F-FC6B-4104-BED0-466876D82BB8.20220628-103225.001918.status.json](https://github.com/jessepeterson/kmfddm/blob/544a789d887069cd29b33086711d19fc62bf0ae7/ddm/testdata/A047820F-FC6B-4104-BED0-466876D82BB8.20220628-103225.001918.status.json)
   lines 134–142 is from an **iPhone**: model family `iPhone`, marketing name
   "iPhone 8 Plus", operating-system family `iOS`, marketing name "iOS 16.0", version
   `16.0`. The end-to-end fixture
   [test/e2e/testdata/status.1st.json](https://github.com/jessepeterson/kmfddm/blob/544a789d887069cd29b33086711d19fc62bf0ae7/test/e2e/testdata/status.1st.json)
   lines 77–80 is from a Mac (model family `Mac`, OS family `macOS`). No KMFDDM
   fixture is from an iPad.
5. **Zentral** (zentralopensource/zentral, commit
   93687d0d00faa5be4d004f1756947477c8f93034). Its status-report fixture
   [tests/mdm/testdata/status_report.json](https://github.com/zentralopensource/zentral/blob/93687d0d00faa5be4d004f1756947477c8f93034/tests/mdm/testdata/status_report.json)
   lines 82–91 is from a Mac (`Mac`, `macOS`). Zentral does not read the DDM family
   to tell an iPad from an iPhone. It works the platform out from the hardware model
   ([zentral/contrib/mdm/inventory.py](https://github.com/zentralopensource/zentral/blob/93687d0d00faa5be4d004f1756947477c8f93034/zentral/contrib/mdm/inventory.py)
   lines 63–65: a model containing "IPAD" on major version 13 or later becomes
   iPadOS). That fits a wire value that does not separate the two, but it does not
   prove one.
6. **go-adm** (korylprince/go-adm, commit
   3ac7d3b5fae56fc8d6079eb46e38d18d0dde6d73). Its report fixture
   [generator/declarative/testdata/reports/kmfddm.status.1st.json](https://github.com/korylprince/go-adm/blob/3ac7d3b5fae56fc8d6079eb46e38d18d0dde6d73/generator/declarative/testdata/reports/kmfddm.status.1st.json)
   is a copy of the KMFDDM Mac fixture. It adds no iPad data.

## Question 2: does any source show `iPadOS` (or another value) on the wire?

**No source found** shows `iPadOS` in a status report a device actually sent. Two
non-Apple sources use `iPadOS` as if it were the wire value. Neither is a capture:

- **Jamf Platform Blueprints API spec**, mirrored in jamf/jamfplatform-go-sdk at commit
  a601da2eba17d9a23addab0cf818344e34723a21,
  [api/blueprints_api.json](https://github.com/jamf/jamfplatform-go-sdk/blob/a601da2eba17d9a23addab0cf818344e34723a21/api/blueprints_api.json)
  line 683. Its `activationPredicate` example is
  `@status(device.operating-system.family) == 'iPadOS'`. This is the strongest hint
  for `iPadOS`, because it is in an MDM vendor's own API spec. But it is an API-doc
  example string, not a recorded payload, and the spec does not say it was checked on
  a device.
- **go-apple-dm simulator** (deploymenttheory/go-apple-dm, commit
  4e0cd9f56c03d17207f5d73871a18d34fd594a45),
  [devicemanagement/simulator/ddm_status.go](https://github.com/deploymenttheory/go-apple-dm/blob/4e0cd9f56c03d17207f5d73871a18d34fd594a45/devicemanagement/simulator/ddm_status.go)
  lines 286–302, maps any `iPad*` model to `iPadOS`. This is synthetic. The same
  function emits model family `Apple TV`, where Apple's example uses `AppleTV`, and
  line 282 sets the OS `marketing-name` to the family name, where a real report says
  "iOS 16.0". It is not faithful to the wire. The same repository's
  [devicemanagement/schema/support/support.go](https://github.com/deploymenttheory/go-apple-dm/blob/4e0cd9f56c03d17207f5d73871a18d34fd594a45/devicemanagement/schema/support/support.go)
  line 336 says "iPadOS is keyed as iOS in the schema", which is about the
  `supportedOS` key, not the reported value.

No other value (for example `iPhone OS`) appeared in any source cited here.

**Searches run (2026-12-19, unless a line gives another date):**

- The eleven Apple status schema files vendored in `third_party/apple-device-management/`
  (same commit as source 1), searched again on 2026-12-26: `grep -rn iPadOS
  third_party/apple-device-management` prints nothing. This covers those files only,
  not the rest of Apple's repository.
- The history of `device.operating-system.family.yaml` and its example in
  apple/device-management, every release from 2022-06-03 to 2026-09-17: the value text
  is always "such as macOS or iOS". The example file first appears in `Release-v27.0`
  (2026-09-17) and says `iOS`, so it is evidence from one release, not a history.
- GitHub code search for `"operating-system.family" iPadOS`,
  `"operating-system.family"` and `"family" "iPadOS" StatusItems`. The payload fixtures
  this note relies on are the ones pinned to a commit above: KMFDDM (iPhone, Mac),
  Zentral (Mac) and go-adm (a copy of KMFDDM's Mac fixture). None is from an iPad. This
  note makes no claim about any other repository.
- Web search: `"device.operating-system.family" iPad "iPadOS" status report`. It found
  the Apple Platform Deployment guide quoted above, and no capture.
- Apple developer documentation JSON for `StatusDeviceOperatingSystemFamily` and
  `ActivationSimple`: no list of values, and no predicate example on this item.

## Question 3: recommendation for the owner

**Keep the fail-closed `unknown` for now. Do not map anything yet.** The sources
disagree and no capture settles it:

- If the wire value is `iOS`, today's code already reads an iPad's platform value
  correctly, and this item needs no mapping change. Items 1 and 3 of the same backlog
  row are separate and stay open.
- If the wire value is `iPadOS`, every iPad reads platform unknown and steps up on
  every decision. That is safe but never ends. The fix would map exactly `iPadOS` to
  the `iOS` key (where Apple's `supportedOS` puts iPadOS), and nothing else, following
  lesson L80 ("map only the exact forms you know").

The two outcomes need opposite changes, so the mapping should wait for a capture.
That change would touch `lib/` (the decision path) and needs its own needs-owner
ticket.

**The zero-cost live check that settles it.** From `docs/ZERO_COST_LIVE_TEST_MATRIX.md`
(the `lib/ddm-connector` row and "KMFDDM on NanoMDM"): enroll one real iPad in a
NanoMDM + KMFDDM rig, subscribe to `device.operating-system.family` through a
management status-subscriptions declaration, and save the first status report. Then
do the same with the iPad set up as a Shared iPad and save the reports from the
system channel and from one user channel. Commit the raw JSON as a fixture. The rig is
free open-source software, but it needs an APNs MDM push certificate, which waits on
Apple Business Manager enrollment (an owner step on that same page). A device already
enrolled in any DDM-capable MDM would also do: one exported status report for an iPad
settles the single-user case.

Until then, the backlog row's item 2 stays open with this note as its source.
