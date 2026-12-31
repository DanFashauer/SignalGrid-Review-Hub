# What we need from you to run the pilot server

**DRAFT, not in use: needs the owner's approval before it is shown to a prospect.**

For the IT person who gives the pilot server a place. **Open** means that no file in our repository answers it yet, so
we settle it together. A filled-in copy holds details of your network, so keep it out of this repository, which is
public.

No customer runs this server yet. The one-command start in our guide is a first check, not a server that is ready for
a ward.

## 1. What it is

Two services that start together with Docker Compose on one machine:

| Service | What it does | Version |
| --- | --- | --- |
| `api` | Answers the apps that ask for a decision | Built from a copy of our repository, on Node 22. We have no release number for it: we write down the exact commit we build |
| `db` | Keeps the saved records in PostgreSQL | PostgreSQL 16 |

## 2. What we need from you

| What | What to know | Your answer |
| --- | --- | --- |
| A machine that can run it | It needs Docker Compose, and a copy of our repository with Node 22 or newer and pnpm, and the PostgreSQL client tools for setup and backups. The build is fixed to `linux/amd64`. **Size is open:** nobody has measured processor, memory or disk for a ward | `________` |
| A name and a certificate for encrypted access | The server itself speaks plain HTTP on port 8080. Your proxy in front of it holds the certificate and does the encryption | `________` |
| Sign-in details from your identity provider | Issuer, audience, the address of its signing keys, and which of your tenants and roles match ours. It must sign its tokens with RS256 | `________` |
| Who may log in to the machine | Whoever controls Docker there can read the settings, the secrets and the saved records. Keep the list short | `________` |
| Where backups go | A backup is not encrypted and holds everything the database holds. Choose a place that you protect like the database | `________` |

Send no password, token or key with this page.

## 3. Which connections it makes

**In**

- Port 8080 of the machine: the apps and your operators. Let only your proxy reach it. Unless we set `METRICS_TOKEN`,
  the usage figures at `/metrics` need no sign-in.
- The database has no port outside. Only during setup it is opened, on the machine itself (`127.0.0.1:55432`), and
  closed again afterwards.

**Out**

- To your identity provider, to fetch its signing keys, once sign-in is set up.
- To Docker Hub for both services, and to the npm registry and the Alpine package servers while `api` is built.
- **To a vendor such as Microsoft: none, unless that is switched on.** The file `docker-compose.prod.yml` fixes
  `SIGNALGRID_LIVE_INTEGRATIONS` to `"false"`. To read your devices, someone has to change that line on purpose,
  set `SIGNALGRID_CORE` to `estate` and add a read-only token. Until then the server answers from sample data.

## 4. What it stores

See [Data retention and personal data](../DATA_RETENTION_AND_PERSONAL_DATA.md): the table
["Per-store inventory"](../DATA_RETENTION_AND_PERSONAL_DATA.md#per-store-inventory) lists every store, and the section
of 2026-09-18 says what can and can't be deleted today.

## 5. What must be true before the ward uses it

| Check | How to see it | Done (name, date) |
| --- | --- | --- |
| The server is ready | `/api/readyz` answers 200. After the one-command start it answers 503, and that is correct: sign-in and the restricted database account are still missing. A 200 does not show that a person can sign in, so try one real sign-in too | `________` |
| The demo setting is off | `SIGNALGRID_PRODUCT_PROFILE` is `shared-device-gateway`, and `/api/v1/keys` gives no keys to a caller without a sign-in | `________` |
| It does not run on the built-in demo company | `SIGNALGRID_CORE` is `estate`. If it is not set, the server uses the demo company | `________` |
| A backup was made and restored once | The three commands in [Backup and restore](../BACKUP_AND_RESTORE.md). A restore overwrites the database it is pointed at, so try it on an empty test database | `________` |

The steps to get there are in the [deployment guide](../DEPLOYMENT.md#schema--migrate-first-then-boot).

---

**Remove everything below this line before a prospect sees the page.**

## 6. Open points

1. **Machine size.** Nobody has measured it for a ward.
2. **The database admin password.** `docker-compose.prod.yml` sets a fixed one, and the file is public. The deployment
   guide sets a password for the restricted account only. Decide how the admin password is changed before a customer's
   records are in there.
3. **How the backup reaches the database.** The backup command needs an address for the database, and the compose file
   opens no port for it. The guides name the setup file `docker-compose.migrate.yml` for the migration only.
4. **Reading the customer's devices.** That needs the change in section 3 and a token that lasts the whole pilot:
   [access request](PILOT_ACCESS_REQUEST.md) § 7, point 1.
5. **Which proxy.** The repository ships none, and the server does not trust forwarded addresses. The deployment guide
   says what that means for the request limit.
6. **Processor type.** Only the build step is fixed to `linux/amd64`. No file says that another type was tried.

## 7. Claim trace

| § | Statement | Source |
| --- | --- | --- |
| Top | No customer deployment exists yet | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "How organizations run it" |
| Top, 5 | The one-command start answers 503 on `/api/readyz`, on purpose | [`DEPLOYMENT.md`](../DEPLOYMENT.md) "One command" |
| 1 | Two services, PostgreSQL 16, `api` built from the repository | [`docker-compose.prod.yml`](../../docker-compose.prod.yml), `services` |
| 1, 2 | Node 22; the build step is fixed to `linux/amd64` | [`Dockerfile.api`](../../Dockerfile.api), both `FROM` lines |
| 2 | Setup commands run from a copy of the repository, with Node 22 or newer | [`DEPLOYMENT.md`](../DEPLOYMENT.md) "Schema — migrate first, then boot"; [`package.json`](../../package.json), `engines` |
| 2 | `psql` sets the password of the restricted account, `pg_dump` and `pg_restore` make and check a backup | [`DEPLOYMENT.md`](../DEPLOYMENT.md) "Schema — migrate first, then boot"; [`BACKUP_AND_RESTORE.md`](../BACKUP_AND_RESTORE.md) "Take a backup" and "Check a backup without touching a database" |
| 2 | The settings and secrets are variables of the `api` service, the records are in a Docker volume | [`docker-compose.prod.yml`](../../docker-compose.prod.yml), `environment` and `volumes` |
| 2 | Plain HTTP on port 8080; encryption, the proxy and backups belong to whoever runs it | [`index.ts`](../../artifacts/api-server/src/index.ts), `app.listen`; [`DEPLOYMENT.md`](../DEPLOYMENT.md) "Not included here" |
| 2 | The sign-in settings, and RS256 only | [`DEPLOYMENT.md`](../DEPLOYMENT.md) "Environment variables" and "Enterprise sign-in (OIDC)" |
| 2 | A backup is not encrypted and holds everything | [`BACKUP_AND_RESTORE.md`](../BACKUP_AND_RESTORE.md) "What this does NOT give you" |
| 3 | `/metrics` is open without `METRICS_TOKEN` | [`app.ts`](../../artifacts/api-server/src/app.ts), `METRICS_BEARER_REQUIRED` |
| 3 | The database port is opened for setup only, on the machine itself | [`docker-compose.migrate.yml`](../../docker-compose.migrate.yml) |
| 3 | The server fetches the signing keys of the identity provider | [`context.ts`](../../artifacts/api-server/src/middlewares/context.ts), `defaultJwksFetch` |
| 3 | What is downloaded | [`docker-compose.prod.yml`](../../docker-compose.prod.yml), `image`; [`Dockerfile.api`](../../Dockerfile.api), `FROM`, `apk upgrade` and `pnpm install` |
| 3 | No vendor call unless switched on, sample data until then | [`docker-compose.prod.yml`](../../docker-compose.prod.yml), `SIGNALGRID_LIVE_INTEGRATIONS`; [`tier.ts`](../../artifacts/api-server/src/lib/tier.ts), `isLiveIntegrationsEnabled`; [`DEPLOYMENT.md`](../DEPLOYMENT.md) "Read-only Microsoft Graph connector" |
| 5 | What `/api/readyz` checks: the sign-in settings and the database account, not a real sign-in | [`health.ts`](../../artifacts/api-server/src/routes/health.ts), `/readyz` |
| 5 | The demo setting and its key route | [`profile.ts`](../../artifacts/api-server/src/lib/profile.ts); [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts), `/v1/keys` |
| 5 | The demo company is the default | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), `SIGNALGRID_CORE`; [`DEPLOYMENT.md`](../DEPLOYMENT.md) "What this deployment decides about" |
| 5 | A restore overwrites the database | [`BACKUP_AND_RESTORE.md`](../BACKUP_AND_RESTORE.md) "Restore" |
