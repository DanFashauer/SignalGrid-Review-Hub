# Set up a pilot server: from empty to backed up every day

For the person who sets up a Linux server for a pilot. This page gives the order of the steps. The commands are in the
guides that it links to. No customer runs this server yet.

## Before you start

- **The tools.** You need Docker Compose, a copy of this repository, Node 22 or newer, pnpm, and the PostgreSQL client
  tools (`psql`, `pg_dump`, `pg_restore`). The migration, the ready check and the backup run from the copy of the
  repository, not from the container
  ([`docker-compose.migrate.yml`](../docker-compose.migrate.yml) says why).
- **The place.** Put the copy in `/opt/signalgrid`, because the daily backup looks there
  ([`signalgrid-backup.service`](../scripts/pilot/signalgrid-backup.service)). Run `pnpm install --frozen-lockfile` in it.
- **The pnpm version.** Install the version that `packageManager` in [`package.json`](../package.json) names. With
  another version, pnpm downloads the named one and runs that
  ([pnpm: `managePackageManagerVersions`](https://pnpm.io/10.x/settings#managepackagemanagerversions)).

## The order

1. **Choose the settings.** See ["Environment variables"](DEPLOYMENT.md#environment-variables) and
   ["Enterprise sign-in"](DEPLOYMENT.md#enterprise-sign-in-oidc--gated). Without the sign-in settings the server never
   becomes ready. To decide on your own data and not on sample data, also read
   ["What this deployment decides about"](DEPLOYMENT.md#what-this-deployment-decides-about).
2. **Prepare the database, then start the server.** Follow the four steps of
   ["Schema — migrate first, then boot"](DEPLOYMENT.md#schema--migrate-first-then-boot) in their order. The server must
   use the restricted database login, not the admin login.
3. **Put your proxy in front of it.** See
   ["Running behind a proxy or ingress"](DEPLOYMENT.md#running-behind-a-proxy-or-ingress). Encryption is
   [not included](DEPLOYMENT.md#not-included-here-needs-your-infrastructure).
4. **Ask whether it is ready.** In the copy of the repository, run:

   ```bash
   node scripts/pilot/server-ready.mjs http://localhost:8080
   ```

   The last line must be `READY`. If it is `NOT READY`, see
   [What each failed line means](#what-each-failed-line-means).
5. **Check what the ready check can't see.** See [What READY does not say](#what-ready-does-not-say).
6. **Take one backup by hand, check it, and restore it once** into an empty test database **on a separate PostgreSQL
   server**, not beside the pilot database. ["Try a restore"](BACKUP_AND_RESTORE.md#try-a-restore) says why. See also
   ["Take a backup"](BACKUP_AND_RESTORE.md#take-a-backup),
   ["Check a backup"](BACKUP_AND_RESTORE.md#check-a-backup-without-touching-a-database) and
   ["Restore"](BACKUP_AND_RESTORE.md#restore). A restore overwrites the database that it is pointed at.
7. **Switch on the daily backup.** See ["Backup every day by itself"](BACKUP_AND_RESTORE.md#backup-every-day-by-itself).
   If you use the database that comes with the server, read
   ["How the backup reaches the database"](BACKUP_AND_RESTORE.md#how-the-backup-reaches-the-database) first. That point
   needs a decision.

## What each failed line means

[`server-ready.mjs`](../scripts/pilot/server-ready.mjs) asks the server three questions and prints one line for each. A
line that starts with `NOT GOOD` failed. The brackets at its end hold the reason.

| The line says | What it means | What to do |
| --- | --- | --- |
| `The server is not up, or something else answers at this address.` | `/api/healthz` did not give the expected answer | See the reasons in the next table. If nothing answers, read the server's log: `docker compose -f docker-compose.prod.yml logs api`. With incomplete sign-in settings the server refuses to start, and the log says which setting ([`context.ts`](../artifacts/api-server/src/middlewares/context.ts)) |
| `It says itself that it is not ready to take work: check the sign-in settings and the database.` | `/api/readyz` answered 503. Either no sign-in is set up, or the database can't be reached, or the database login has too few or too many rights. The admin login has too many | The answer does not say which one it is, on purpose ([`health.ts`](../artifacts/api-server/src/routes/health.ts), `verbose`). Check the `OIDC_*` settings first. Then repeat steps 1 to 3 of ["Schema — migrate first, then boot"](DEPLOYMENT.md#schema--migrate-first-then-boot). `pnpm run db:migrate` also repairs missing rights |
| `It is not ready to take work.` | `/api/readyz` gave no answer, or one that we don't know | If the first line failed too, repair that one first. Otherwise see the next table |
| `It GIVES sample keys to strangers: this is the demo setting. A pilot server must never run it.` | Anyone who can reach the server can get a working key | Stop the server now. Start it with `docker-compose.prod.yml` by name, and with `SIGNALGRID_PRODUCT_PROFILE` unset or `shared-device-gateway`. A plain `docker compose up` starts the demo setting |
| `It is not certain that it keeps sample keys from strangers.` | `/api/v1/keys` did not give the one answer that is good | If the first line failed too, repair that one first. Otherwise treat it like the line above until you know |

The reason in brackets:

| The reason | What it means |
| --- | --- |
| `no answer, or no trusted certificate` | Nothing listens at this address, the port is wrong, or this machine does not trust the certificate of an `https` address |
| `no full answer in 5 seconds` | Something accepted the connection, but did not finish its answer |
| `code ..., expected ...` | The answer had another status code. If it adds that it sends us to another address, a proxy redirects. Give the final address |
| `the answer is not JSON`, or `not the expected one` | The code was right and the text was not. Something else probably answers, for example a proxy page |

If it prints `usage:`, the address was not plain. Give only `http://` or `https://`, the name and the port.

## What READY does not say

The command names these four points itself, and each needs its own check:

- **Records are kept in a database.** A server without `DATABASE_URL` is also `READY`, and it forgets everything at a
  restart ([`health.ts`](../artifacts/api-server/src/routes/health.ts), `store === null`). `docker-compose.prod.yml`
  always sets it.
- **A backup works.** Steps 6 and 7 show it.
- **A real person can sign in.** Try one real sign-in.
- **It decides on your own data.** After a sign-in, `/api/v1/connectors` shows the mode `live`. The mode `fixture` means
  sample data ([`DEPLOYMENT.md`](DEPLOYMENT.md#read-only-microsoft-graph-connector--gated-and-wired)). With
  [`docker-compose.prod.yml`](../docker-compose.prod.yml) it stays `fixture` until somebody changes
  `SIGNALGRID_LIVE_INTEGRATIONS` in that file on purpose.
