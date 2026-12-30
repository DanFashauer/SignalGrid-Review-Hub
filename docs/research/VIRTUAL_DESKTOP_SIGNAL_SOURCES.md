# Virtual desktop signals: what Citrix, Horizon, Azure Virtual Desktop and Windows 365 report

> **Scope.** A sourcing note, no code. It asks which documented fields could answer seven questions
> about a virtual desktop. Compiled 2026-12-29 from the vendors' own pages, read that day. Every
> field below was found in the text of the page linked beside it. "Not found" means: not on the pages
> named here. It does not mean that the vendor has no such field. Nothing was measured on a live
> system. A search of the code found no reader for the fields of the four products themselves; the
> search and one neighbour, the Intune reader, are under
> [what the repository has today](#what-the-repository-has-today). Nothing here is a shipped feature.
> Every route below is a read. None proposes to start, stop, reset or assign a machine.

## The question

A person on a virtual desktop uses two machines: the device in their hands and the desktop in the
data centre or cloud. To judge the second one, seven things must be known.

| # | Question | Wanted values |
|---|---|---|
| 1 | Kind | persistent, non-persistent, unknown |
| 2 | Assignment | one person, pool, unknown |
| 3 | Base image | approved and current, outdated, unknown |
| 4 | Session | fresh, reconnected, unknown |
| 5 | Reset after the last person | proven, not proven, unknown |
| 6 | Host health | healthy, at risk, unknown |
| 7 | Device in front | known and tied to the session, not tied, unknown |

Two limits hold for all four brands:

- **A setting is not proof.** "Refresh after logoff" says what should happen, not that it happened.
- **"Healthy" here means "can take a session".** The host fields below are about power, registration
  and agents. They say nothing about missing patches, except where a row says so.

## Citrix

Read: the Citrix Virtual Apps and Desktops SDK, version 2603, and the Monitor Service data model.
Names and values differ between versions: the DaaS console page still calls a static machine
"Permanent" ([manage machines](https://docs.citrix.com/us/en/citrix-daas/manage-deployment/search/manage-machines.html)),
while the 2603 object says "Static".

| Question | Field and values | Page | Read-only right | What is missing |
|---|---|---|---|---|
| 1 Kind | `PersistUserChanges`: `OnLocal` (kept on the local disk), `Discard` | [Get-BrokerMachineV2](https://developer-docs.citrix.com/us/en/citrix-virtual-apps-desktops-sdk/2603/about_broker_accesspolicy/get-brokermachinev2.html) | R1 | It is how the machine is set up, not a check that changes were discarded. |
| 2 Assignment | `AllocationType`: `Random`, `Static`. `IsAssigned`, `AssignedUserSID` can be used as filters. | [Get-BrokerMachineV2](https://developer-docs.citrix.com/us/en/citrix-virtual-apps-desktops-sdk/2603/about_broker_accesspolicy/get-brokermachinev2.html) | R1 | Nothing for this question. |
| 3 Base image | `ImageOutOfDate`; the filter text limits it to machines provisioned with MCS | [Get-BrokerMachineV2](https://developer-docs.citrix.com/us/en/citrix-virtual-apps-desktops-sdk/2603/about_broker_accesspolicy/get-brokermachinev2.html) | R1 | No field says that an image is approved. |
| 3 Base image | `AssignedImage` and `BootedImage` (the image the machine is started with now); `AssignedPvsVDisk`, `BootedPvsVDisk`, `PvsVDiskOutOfDate` for PVS | [Get-ProvVM](https://developer-docs.citrix.com/us/en/citrix-virtual-apps-desktops-sdk/2603/about_provmachinecreationsnapin/get-provvm.html) | R1 | Identifiers only. The list of approved images has to come from the customer. |
| 4 Session | `Origin`: `Launch`, `Reconnect`, `Audit`, with `SessionKey`, one entry per brokered connection attempt | [Get-BrokerConnectionLog](https://developer-docs.citrix.com/us/en/citrix-virtual-apps-desktops-sdk/2603/about_broker_accesspolicy/get-brokerconnectionlog.html) | R1 | The page says that some sessions have no entry, for example console sessions, and that entries are removed after 48 hours by default. No entry means unknown, not fresh. |
| 4 Session | `IsReconnect` on `Connection`: "a reconnection to an existing session" | [Monitor data model](https://developer-docs.citrix.com/us/en/monitor-service-odata-api/monitor-model.html) | R2 | How soon a new connection appears here was not found. |
| 5 Reset | `CleanOnBoot` (setting): machines "will be reset to a clean state on each start" | [Get-ProvScheme](https://developer-docs.citrix.com/us/en/citrix-virtual-apps-desktops-sdk/2603/about_provmachinecreationsnapin/get-provscheme.html) | R1 | A setting, not an event. |
| 5 Reset | `LastBootTime`: "the last start of the VM" | [Get-ProvVM](https://developer-docs.citrix.com/us/en/citrix-virtual-apps-desktops-sdk/2603/about_provmachinecreationsnapin/get-provvm.html) | R1 | Together with `CleanOnBoot` and the end of the previous session, a later start points to a reset. That is a conclusion. No field was found that states it. |
| 6 Host health | `FaultState`: `None`, `FailedToStart`, `StuckOnBoot`, `Unregistered`, `MaxCapacity` and more. `RegistrationState`: `Unregistered`, `Initializing`, `Registered`, `AgentError` | [Get-BrokerMachineV2](https://developer-docs.citrix.com/us/en/citrix-virtual-apps-desktops-sdk/2603/about_broker_accesspolicy/get-brokermachinev2.html) | R1 | `MaxCapacity` is a full machine, not a sick one. No patch state found. |
| 7 Device in front | `ClientName`, `ClientAddress`, `DeviceId`, `HardwareId` | [Get-BrokerSession](https://developer-docs.citrix.com/us/en/citrix-virtual-apps-desktops-sdk/2603/about_broker_accesspolicy/get-brokersession.html) | R1 | `DeviceId` is the device "most recently" tied to the session. How it maps to a device record in a management system was not found. |

**Rights.**

- **R1:** the built-in role "Read Only Administrator" can see all objects in its scope and change
  nothing ([delegated administration](https://docs.citrix.com/us/en/citrix-virtual-apps-desktops/current-release/manage-deployment/delegated-administration.html)).
  The command pages do not name the role they need, so check it with this role on a test site.
- **R2:** the Monitor pages ask for "appropriate administrative permissions" and name no role
  ([access methods](https://developer-docs.citrix.com/us/en/monitor-service-odata-api/access-methods.html)).
  The least right is not found.

**Watch for.** On multi-session machines all session fields of `Get-BrokerMachineV2` are always empty.
Read sessions with `Get-BrokerSession` instead. `SessionState` can say `Reconnecting`. That is a
passing state, so its absence does not show a fresh session.

## Omnissa Horizon

Read: the Horizon Server API, version 2612. The page is drawn by a script. The text is in the API
description file behind it. Names in brackets are the object names in that file.
"API" in the table links to the [Horizon Server API page](https://developer.omnissa.com/horizon-apis/horizon-server/versions/2612/),
and "file" to the [description file](https://developer.omnissa.com/horizon-apis/horizon-server/versions/2612/rest-api-swagger-docs.json).

| Question | Field and values | Page | Read-only right | What is missing |
|---|---|---|---|---|
| 1 Kind | No single field. `desktop_pool_source` (`INSTANT_CLONE`, `LINKED_CLONE` and more) with the two settings in row 5 (`MachineInfoV12`, `DesktopPoolSessionSettingsV4`) | [API](https://developer.omnissa.com/horizon-apis/horizon-server/versions/2612/), [file](https://developer.omnissa.com/horizon-apis/horizon-server/versions/2612/rest-api-swagger-docs.json) | `MACHINE_VIEW`; `POOL_VIEW` for the settings | A dedicated desktop can also be refreshed at logoff, so assignment alone does not show that it is persistent. `persistent_disk_ids` shows a disk that is kept. |
| 2 Assignment | `desktop_pool_user_assignment`: `DEDICATED`, `FLOATING`; `user_ids` (`MachineInfoV12`) | [API](https://developer.omnissa.com/horizon-apis/horizon-server/versions/2612/), [file](https://developer.omnissa.com/horizon-apis/horizon-server/versions/2612/rest-api-swagger-docs.json) | `MACHINE_VIEW` | Nothing for this question. |
| 3 Base image | `base_vm_path`, `base_snapshot_path`, `image_display_name`, and the same names with `pending_` in front (`ManagedMachineDataV7`) | [API](https://developer.omnissa.com/horizon-apis/horizon-server/versions/2612/), [file](https://developer.omnissa.com/horizon-apis/horizon-server/versions/2612/rest-api-swagger-docs.json) | `MACHINE_VIEW` | A pending image shows that a change is waiting. No pending image does not show that the image is current. No field says that it is approved. |
| 4 Session | `disconnected_time`: when the session was last disconnected; unset if it never was (`SessionInfoV9`). A connected session that has this time was disconnected before. | [API](https://developer.omnissa.com/horizon-apis/horizon-server/versions/2612/), [file](https://developer.omnissa.com/horizon-apis/horizon-server/versions/2612/rest-api-swagger-docs.json) | `MACHINE_VIEW` | It is also unset when the machine has an error, so unset alone does not prove a fresh session. No field was found that is named for a reconnect. |
| 5 Reset | `delete_or_refresh_machine_after_logoff`: `DELETE`, `REFRESH`, `NEVER` (floating). `refresh_os_disk_after_logoff`: `ALWAYS`, `AT_SIZE`, `EVERY`, `NEVER` (dedicated). (`DesktopPoolSessionSettingsV4`) | [API](https://developer.omnissa.com/horizon-apis/horizon-server/versions/2612/), [file](https://developer.omnissa.com/horizon-apis/horizon-server/versions/2612/rest-api-swagger-docs.json) | `POOL_VIEW` and `FEDERATED_LDAP_VIEW` | Settings only. No time of the last refresh was found. `create_time` (`ManagedMachineDataV7`) says when the machine was made: with `DELETE` a new machine points to a reset, but no field states it. `used_vm_policy` can be `ALLOW_WITHOUT_REFRESH`: after an unclean logoff the machine is then handed on without a refresh. |
| 6 Host health | `state`: `AVAILABLE`, `CONNECTED`, `AGENT_UNREACHABLE`, `ERROR`, `UNKNOWN` and more (`MachineInfoV12`) | [API](https://developer.omnissa.com/horizon-apis/horizon-server/versions/2612/), [file](https://developer.omnissa.com/horizon-apis/horizon-server/versions/2612/rest-api-swagger-docs.json) | `MACHINE_VIEW` | One field mixes use and health. No patch state found. |
| 7 Device in front | `client_data`: `name`, `address`, `type`, `version` (`ClientData`) | [API](https://developer.omnissa.com/horizon-apis/horizon-server/versions/2612/), [file](https://developer.omnissa.com/horizon-apis/horizon-server/versions/2612/rest-api-swagger-docs.json) | `MACHINE_VIEW` | Each of these "need not be set". A host name is no device identity, and no device identifier was found. |

**Rights.** Each privilege name comes from the description of the request that returns the object.
The built-in role "Inventory Administrators (Read only)" can view inventory objects and change none
([predefined roles](https://docs.omnissa.com/Horizon-Administration-Vmulti/PredefinedAdministratorRoles/)).
The descriptions also name `GLOBAL_CONFIG_VIEW` for unmanaged machines and `FEDERATED_SESSIONS_VIEW`
for sessions of global entitlements. Whether the role holds every privilege named here was not found. A custom role with only these is the
narrower choice to test.

**Watch for.** `state` can be `UNASSIGNED_USER_CONNECTED`: someone other than the assigned person is
on a dedicated desktop. That is a finding of its own.

## Azure Virtual Desktop

Read: the REST API, version 2026-04-16, the log tables in Azure Monitor, and one preview page. The log
tables hold data only after diagnostics have been switched on
([send diagnostics](https://learn.microsoft.com/en-us/azure/virtual-desktop/diagnostics-log-analytics)).

| Question | Field and values | Page | Read-only right | What is missing |
|---|---|---|---|---|
| 1 Kind | not found | not found | not found | `hostPoolType` (row 2) says how people get a host. It does not say that a host is wiped between them. |
| 2 Assignment | `hostPoolType`: `Personal`, `Pooled`, `BYODesktop` | [Host pools, get](https://learn.microsoft.com/en-us/rest/api/desktopvirtualization/host-pools/get?view=rest-desktopvirtualization-2026-04-16) | A1 | Nothing for this question. |
| 2 Assignment | `assignedUser` on the host | [Session hosts, get](https://learn.microsoft.com/en-us/rest/api/desktopvirtualization/session-hosts/get?view=rest-desktopvirtualization-2026-04-16) | A1 | Nothing for this question. |
| 3 Base image | `storageProfile.imageReference` with `exactVersion` on the virtual machine. The session host gives its `resourceId`. | [Virtual machines, get](https://learn.microsoft.com/en-us/rest/api/compute/virtual-machines/get?view=rest-compute-2026-04-01), [session hosts, get](https://learn.microsoft.com/en-us/rest/api/desktopvirtualization/session-hosts/get?view=rest-desktopvirtualization-2026-04-16) | A2, and A1 for the host | `exactVersion` is for platform and marketplace images. It is the image at creation, not today's patch level. No field says "approved". |
| 3 Base image | **Preview only** (2026-09-01-preview): `imageInfo` of the session host configuration | [Session host configurations, get](https://learn.microsoft.com/en-us/rest/api/desktopvirtualization/session-host-configurations/get?view=rest-desktopvirtualization-2026-09-01-preview) | A1 | It is the image the pool should have, not the one a given host runs. Host pools with this configuration are pooled only ([management approaches](https://learn.microsoft.com/en-us/azure/virtual-desktop/host-pool-management-approaches)). |
| 4 Session | `PredecessorConnectionId`: the connection before this one, "if the current connection is an auto-reconnect" | [WVDConnections](https://learn.microsoft.com/en-us/azure/azure-monitor/reference/tables/wvdconnections) | A3 | It covers automatic reconnects only. No mark was found for a person who comes back to a disconnected session, so an empty value means unknown. |
| 4 Session | `sessionState`: `Active`, `Disconnected`, `Pending` and more; `createTime` | [User sessions, get](https://learn.microsoft.com/en-us/rest/api/desktopvirtualization/user-sessions/get?view=rest-desktopvirtualization-2026-04-16) | A1 | The state now, not how the session began. |
| 5 Reset | not found | not found | not found | The virtual machine has a `timeCreated` ([virtual machines, get](https://learn.microsoft.com/en-us/rest/api/compute/virtual-machines/get?view=rest-compute-2026-04-01)). It shows when the machine was made, not that it was reset after a person. |
| 6 Host health | `status`: `Available`, `Unavailable`, `NeedsAssistance` and more; `sessionHostHealthCheckResults`; `lastHeartBeat` | [Session hosts, get](https://learn.microsoft.com/en-us/rest/api/desktopvirtualization/session-hosts/get?view=rest-desktopvirtualization-2026-04-16) | A1 | The page marks several checks "Currently Disabled". `Available` therefore does not mean that every listed check ran. No patch state found. |
| 7 Device in front | `ClientOS`, `ClientType`, `ClientVersion`, `ClientSideIPAddress` | [WVDConnections](https://learn.microsoft.com/en-us/azure/azure-monitor/reference/tables/wvdconnections) | A3 | No device name and no device identifier in this table. The diagnostics page says that client information can be missing. |

**Rights.**

- **A1:** the built-in role "Desktop Virtualization Reader", with `Microsoft.DesktopVirtualization/*/read`
  ([built-in roles](https://learn.microsoft.com/en-us/azure/virtual-desktop/rbac)).
- **A2:** A1 lists no right on virtual machines. The built-in role "Reader" has `*/read`
  ([general roles](https://learn.microsoft.com/en-us/azure/role-based-access-control/built-in-roles/general)),
  which is wide. A custom role with read on virtual machines only is the narrower choice to test.
- **A3:** the built-in role "Log Analytics Data Reader", described as the bare minimum to run queries
  ([manage access](https://learn.microsoft.com/en-us/azure/azure-monitor/logs/manage-access)).

## Windows 365

Read: Microsoft Graph v1.0. Where only the beta page has a field, the row says so. Microsoft does not
support beta in production ([connectivity result, beta](https://learn.microsoft.com/en-us/graph/api/resources/cloudpcconnectivityresult?view=graph-rest-beta)).

| Question | Field and values | Page | Read-only right | What is missing |
|---|---|---|---|---|
| 1 Kind | No field. The product page says that in Shared mode "all user data is deleted" when a person signs out, and that in Dedicated mode it stays. | [Windows 365 Flex](https://learn.microsoft.com/en-us/windows-365/enterprise/introduction-windows-365-flex) | not found | It is a description of the product. It has to be joined with the type in row 2, and only beta can name the type clearly. |
| 2 Assignment | `provisioningType`: `dedicated`, `shared`; `userPrincipalName` | [cloudPC, v1.0](https://learn.microsoft.com/en-us/graph/api/resources/cloudpc?view=graph-rest-1.0) | W1 | The page calls it a type of licence. **`shared` does not mean a pool:** see "Watch for". |
| 2 Assignment | **Beta only:** `sharedByUser` (each person always gets the same Cloud PC), `sharedByEntraGroup` (any person in the group, perhaps another Cloud PC each time) | [Provisioning policy, beta](https://learn.microsoft.com/en-us/graph/api/resources/cloudpcprovisioningpolicy?view=graph-rest-beta) | W1 | These values come only with the request header `Prefer: include-unknown-enum-members`. |
| 3 Base image | `imageDisplayName` on the Cloud PC | [cloudPC, v1.0](https://learn.microsoft.com/en-us/graph/api/resources/cloudpc?view=graph-rest-1.0) | W1 | A name, not a version. |
| 3 Base image | For the customer's own images: `version`, `osBuildNumber`, `osStatus` (`supported`, `supportedWithWarning`, `unknown`), `expirationDate` | [cloudPcDeviceImage, v1.0](https://learn.microsoft.com/en-us/graph/api/resources/cloudpcdeviceimage?view=graph-rest-1.0) | W1 | It describes the image in the list. A link from a Cloud PC to the image version it was built from was not found. |
| 4 Session | not found | not found | not found | **Beta only:** `sharedDeviceDetail.sessionStartDateTime` gives the start of the current session on a shared device ([cloudPC, beta](https://learn.microsoft.com/en-us/graph/api/resources/cloudpc?view=graph-rest-beta), [shared device detail, beta](https://learn.microsoft.com/en-us/graph/api/resources/cloudpcfrontlineshareddevicedetail?view=graph-rest-beta)), but not whether the person reconnected. |
| 5 Reset | No event. **Beta only:** `snapshotResetMode` (`enabled`, `disabled`, `notApplicable`), "whether snapshot reset is available" | [Provisioning policy, beta](https://learn.microsoft.com/en-us/graph/api/resources/cloudpcprovisioningpolicy?view=graph-rest-beta) | W1 | A setting. The time of a finished reset was not found. |
| 6 Host health | Through `managedDeviceId`: `complianceState` and `osVersion` of the Intune device | [managedDevice, v1.0](https://learn.microsoft.com/en-us/graph/api/resources/intune-devices-manageddevice?view=graph-rest-1.0) | W2 | It is the result of the customer's compliance policy, not host health. `managedDeviceId` is always null for Windows 365 Business. |
| 6 Host health | **Beta only:** `connectivityResult.status`: `available`, `availableWithWarning`, `unavailable`, `inUse` and more, with the failed checks | [Connectivity result, beta](https://learn.microsoft.com/en-us/graph/api/resources/cloudpcconnectivityresult?view=graph-rest-beta), [cloudPC, beta](https://learn.microsoft.com/en-us/graph/api/resources/cloudpc?view=graph-rest-beta) | W1 | Not in v1.0. |
| 7 Device in front | not found | not found | not found | The Cloud PC pages name no client device. Sign-in logs were not read for this note. |

**Rights.**

- **W1:** `CloudPC.Read.All`, the least privileged right on the pages for
  [a Cloud PC](https://learn.microsoft.com/en-us/graph/api/cloudpc-get?view=graph-rest-1.0) and
  [an image](https://learn.microsoft.com/en-us/graph/api/cloudpcdeviceimage-get?view=graph-rest-1.0), and
  on the beta page for [a provisioning policy](https://learn.microsoft.com/en-us/graph/api/cloudpcprovisioningpolicy-get?view=graph-rest-beta).
- **W2:** `DeviceManagementManagedDevices.Read.All`
  ([get a managed device](https://learn.microsoft.com/en-us/graph/api/intune-devices-manageddevice-get?view=graph-rest-1.0)).

**Watch for.** The beta page retires `shared` on 2027-04-30 and names `sharedByUser` as its successor.
That suggests that `shared` in v1.0 stands for a Cloud PC that belongs to one person, although the name
suggests a pool. The v1.0 page does not list `sharedByEntraGroup`, the real pool. A reader that uses v1.0 alone
must treat `shared` and every value it does not know as unknown.

## Summary

- **yes:** a documented field gives the answer.
- **partly:** a field covers some cases, gives only a setting, or exists only in beta or preview.
- **not found:** nothing on the pages read.

| Question | Citrix | Omnissa Horizon | Azure Virtual Desktop | Windows 365 |
|---|---|---|---|---|
| 1 Kind | [yes](#citrix) | [partly](#omnissa-horizon) | not found | [partly](#windows-365) |
| 2 Assignment | [yes](#citrix) | [yes](#omnissa-horizon) | [yes](#azure-virtual-desktop) | [partly](#windows-365) |
| 3 Base image | [partly](#citrix) | [partly](#omnissa-horizon) | [partly](#azure-virtual-desktop) | [partly](#windows-365) |
| 4 Session | [yes](#citrix) | [partly](#omnissa-horizon) | [partly](#azure-virtual-desktop) | not found |
| 5 Reset | [partly](#citrix) | [partly](#omnissa-horizon) | not found | [partly](#windows-365) |
| 6 Host health | [yes](#citrix) | [yes](#omnissa-horizon) | [yes](#azure-virtual-desktop) | [partly](#windows-365) |
| 7 Device in front | [partly](#citrix) | [partly](#omnissa-horizon) | [partly](#azure-virtual-desktop) | not found |

## What this means for a shared signal

1. **No brand proves a reset.** On these pages there is a setting, or a setting and a start time, but
   no record that says "this machine was reset after the last person". Until one is found, the answer
   is `unknown` for a non-persistent desktop, and unknown raises the bar.
2. **"Approved image" is the customer's word.** Every brand can name an image. None says that it is
   approved. The list of approved images has to be supplied beside the signal.
3. **An empty reconnect field is not a fresh session.** Citrix can state a reconnect. Horizon and Azure
   Virtual Desktop can show some of them. For Windows 365 nothing was found.
4. **The device in front is the weakest link.** A host name or an address is not a device identity.
   On these pages only Citrix gives a device identifier, and its tie to a management record is still open.
5. **Persistence and assignment are two questions.** At Horizon and Azure Virtual Desktop the
   assignment does not show whether the desktop is kept, so neither may be derived from the other.

## What the repository has today

**No reader for the products' own fields.** On 2026-12-29 this search for their commands, tables and
field names printed nothing (exit 1):

```bash
git grep -n -i -E "PersistUserChanges|AllocationType|BrokerMachine|BrokerSession|BrokerConnectionLog|ProvVM|ProvScheme|desktop_pool_|base_snapshot_path|client_data|refresh_os_disk|hostPoolType|DesktopVirtualization|WVDConnections|sessionHostHealth|cloudPc|virtualEndpoint|provisioningType" -- lib artifacts native
```

It shows that these names are not in the code. It cannot show that no other name is used.

**One neighbour: Intune devices.** The Graph connector lists `/deviceManagement/managedDevices` and
reads `complianceState` (`listManagedDevices` and `normalizeCompliance` in
`lib/integrations/src/integrations/graph/posture-connector.ts`), and
`lib/integrations/src/integrations/uem/intune.ts` reads `osVersion`. Those are the two Intune fields of
question 6 for Windows 365. The search above found no name that would tell such a record apart as a
Cloud PC.

**A place for question 4.** `SessionOrigin` (`fresh`, `reconnected`, `unknown`) in
`lib/integrations/src/integrations/session-readiness/types.ts`. A new signal should feed that value,
not add a second one.

## What a live system would have to settle

1. Citrix: does "Read Only Administrator" run all five commands above, and what does `Origin` say for a
   person who moves a session to another device?
2. Citrix: does a machine with `CleanOnBoot` always have a `LastBootTime` later than the end of the
   previous session before the next person gets it?
3. Horizon: does `disconnected_time` stay filled after a reconnect?
4. Azure Virtual Desktop: what does `WVDConnections` record when a person returns to a disconnected
   session by hand?
5. Windows 365: what does v1.0 return for a Cloud PC in Shared mode?
