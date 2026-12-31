# First pilot: what is still missing

DRAFT, internal: needs the owner's approval before it is shown to anyone outside.

What the pilot in [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) needs, read from this repository on 2026-12-28. **Not known** means that no file or command here can show it.

| What a pilot needs | State | What shows it |
| --- | --- | --- |
| A demo with sample data | Ready | [Demo run sheet](PILOT_DEMO_RUN_SHEET.md): the commands, and the result to expect from each |
| The offer: scope, length and price | Partly ready | [Pilot package](../PILOT_PACKAGE.md); the row "fee and length" in the [backlog](../BUILD_BACKLOG.md) is still open |
| Pages for the customer, from scope to closing | Partly ready | Written, all still drafts: `grep -l "DRAFT, not in use" docs/company/PILOT_*.md` |
| Reading the customer's devices | Partly ready | Microsoft: built, not yet run on a customer's tenant ([Positioning](../POSITIONING.md) § 2). Fleet: not read by the [served API](../../artifacts/api-server/src/lib/core.ts) (`buildCore`). A large tenant may not fit: [access request](PILOT_ACCESS_REQUEST.md) § 7, point 7 |
| An app that asks for decisions | Partly ready | The route exists: `POST /v1/authorize` in [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts). What asks in a shadow pilot is open: [scope sheet](PILOT_SCOPE_SHEET.md) § 7 |
| A place to run it | Partly ready | [Deployment guide](../DEPLOYMENT.md); [what the customer must provide](PILOT_SERVER_PLACE.md), a draft; no customer deployment exists yet ([Pilot package](../PILOT_PACKAGE.md)) |
| Backup and restore of saved records | Partly ready | Tools and a test exist: [Backup and restore](../BACKUP_AND_RESTORE.md). No backup runs by itself; the operator has to set a schedule |
| Answers to the six pilot questions | Partly ready | Three can be measured, one needs a timed exercise, two can't be answered yet: [results template](PILOT_RESULTS_REPORT_TEMPLATE.md) § 3 |
| A source connection that lasts the whole pilot | Missing | [Access request](PILOT_ACCESS_REQUEST.md) § 7, point 1 |
| A full copy of the records for the customer | Missing | [Scope sheet](PILOT_SCOPE_SHEET.md) § 5 |
| A way to delete stored records | Missing | [Data retention](../DATA_RETENTION_AND_PERSONAL_DATA.md), section of 2026-09-18: code exists, but no job an operator can run |
| A support promise and an incident process | Partly ready | A draft page says [who is called and what they do first](PILOT_WHO_TO_CALL.md). Still open: nobody has agreed to it, and no response time is promised ([Security questionnaire](../SECURITY_QUESTIONNAIRE_PACK.md) "Operations — honest gaps") |
| A pilot agreement to sign | Not known | No text of one is here; [launch plan](../REALISTIC_LAUNCH_PLAN.md) lists it as a draft to write |
| A customer who wants the pilot | Not known | The [discovery log](../agent/DISCOVERY_LOG.md) has no conversation yet; talks outside it can't be seen here |
