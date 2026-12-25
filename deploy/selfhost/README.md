# Private Sour Cream self-host

This Docker Compose prototype serves the compiled Web engine and a protected
read-only data API. The browser can keep verified assets in an origin-private
cache and synchronize saves through a private SQLite database. It does NOT
include the original game files or contact a third-party cloud save service.
No store credentials are needed.

## Build directly from the repository

The root `compose.yaml` builds the WASM engine and .NET server together.
Set the paths in `deploy/selfhost/.env.source.example` and copy it to `.env`
in the repository root (or use `--env-file` with an external file), then run
`docker compose build && docker compose up -d`. No staged site path is required.
The image stages the Web engine, static launcher and .NET backend separately.
After the first build with the split Dockerfile, launcher-only edits reuse
the engine and API compilation layers; API edits reuse the Web engine. Normal
Compose commands remain unchanged. Preserve the Docker build cache for faster
updates.
The project name and named save volume are unchanged. See [INSTALL-PT.md](INSTALL-PT.md).
The following prebuilt package path remains supported.

## Prepare

1. Build/stage the matching Web engine using the repository's WebAssembly build
   workflow. The staged directory must include the eleven engine/launcher files
   (index.html, style.css, launcher.mjs, import.mjs, backup.mjs, sync.mjs,
   devices.mjs, i18n.mjs, ja2.js, ja2.wasm, ja2.data).
   The compiled motor is mounted read-only in this phase rather than rebuilt by
   the backend Dockerfile. Do not copy the original game or videos into it.
2. Keep the original `Data` directory separate, using your own acquired game.
   Mount the existing folder (not its parent) read-only. Source file names and
   contents must remain unchanged while the server is running.
3. Create a private directory on the host (mode 0700) for the owner's password
   file, with a unique strong password; it must be readable by the container's
   non-root user (the Docker bind mount is read-only). For example, on a private
   Linux owner account: `mkdir -m 700 ~/.sourcream-private`, then
   `(umask 077; openssl rand -base64 32 > ~/.sourcream-private/password.txt)`.
   Grant only the container's app UID 1654 read access with ACL if needed
   (`setfacl -m u:1654:r ~/.sourcream-private/password.txt`); alternatively mode
   0644 within the private 0700 host directory if ACL is unavailable. Never
   put the password in the Compose file, source repository or command line.
4. Copy .env.example to .env and fill the actual absolute paths and owner name.
   The .env does not hold the password.

## Start privately

From deploy/selfhost:
```sh
docker compose build
docker compose up -d
docker compose ps
```

Open http://127.0.0.1:8085/ on the host only; use the configured local owner
username and password. Select the server game data mode. The progress screen
shows transfer and verification. Use Play to start; local-folder mode remains
available. Saves are first committed in the browser and then synchronized
with the private server; export .sav or .scsaves remains supported.

For access from another machine, put the service behind your private HTTPS
reverse proxy (or VPN plus HTTPS). Keep the published port bound to loopback,
with the proxy on the same host; for a containerized proxy use a private
shared network instead of publishing to all interfaces. Forward the original
Host and Authorization header. Set `SOURCREAM_PUBLIC_ORIGIN` to the exact
external HTTPS origin (scheme, host and optional port, no path), so write
requests can be checked against the trusted configured origin. The app, not
an arbitrary identity header,
enforces browser account credentials and scoped Android tokens. Do not expose a raw unencrypted HTTP port to the
network. Avoid CDN/shared caches, and do not publicly distribute game data.
HTTPS also enables browser storage and integrity APIs.

## Browser game cache (Phase 2)

- **Keep game data on this browser** is enabled by default for this private,
  authenticated server. First load may transfer nearly 1 GiB. Subsequent loads
  fetch the authenticated manifest, reuse verified blobs by SHA-256, and only
  fetch missing or changed content. The panel separates cached and downloaded
  bytes; a corrupt blob is replaced using a verified download.
- Data is stored in the Origin Private File System (OPFS), under
  `sourcream-game-cache-v1`, or in a separate IndexedDB game-blob database
  `sourcream-game-blobs-v1` when OPFS is unavailable. Neither is the IDBFS
  save profile. Unchanged files are reused across manifest revisions, obsolete hashes are removed,
  and a canceled or failed load keeps earlier verified entries. The game still
  needs RAM for its in-memory data tree; caching reduces network use, not RAM.
- The browser estimates storage usage before cache writes and reserves at
  least 128 MiB of estimated origin quota for saves. Persistent storage is
  requested without blocking the game, but browser eviction and quota changes
  can still happen. If a browser cannot estimate quota, the fallback cache
  has a conservative size cap. If committing a local save fails, the launcher
  can reclaim the reconstructable game cache and retry the save once. If
  storage is unavailable, full or busy in another tab,
  missing files download directly to memory. HTTPS or loopback is required.
- On a shared computer, uncheck **Keep game data on this browser** before
  loading and use **Clear game cache (keep saves)** to remove existing blobs
  before leaving. Unchecking alone does not delete prior cached files.
  Use a separate/private browser profile: browser cookies can be revoked, but local files remain
  persisted unless the profile is temporary. Do not clear all site data unless
  saved campaigns have been exported.
- Cache use does not grant offline access: each load must obtain the current
  manifest from the authenticated private server. Do not expose assets through
  a shared CDN or distribute the original data. Native Android uses its own original game files and only synchronizes saves.

## Server saves (Phase 3)

The private API stores owner save bytes and metadata transactionally in
SQLite at `/state/saves.sqlite3`, and additional user saves in
`/state/account-saves/<id>/saves.sqlite3`, within the named volume `sourcream-state`.
The original game directory, static engine, password mount and root filesystem
are still read-only. No saves are sent to any external service.

- The server keeps up to five revisions per named slot, up to 128 slots and
  a 256 MiB logical save-data quota. A save is 432 bytes to 8 MiB; hash
  verification and conditional revisions protect against stale writes.
- Browser saves persist first. Synchronization retries when possible without
  requiring the tab to remain online during a campaign. A new browser restores
  the server's saves before Play; if storage or network fails, local saves are
  still usable. The game must already have been started to continue playing
  without network; the next launch needs the authenticated manifest.
- Conflicts preserve both versions rather than silently discarding progress.
  Choose the desired campaign by its day/sector/description in Load Game; the
  launcher export selector shows the exact original and conflict filenames. If
  the in-game descriptions match, export both distinct files for safekeeping.
  Native raw .sav and
  .scsaves export/import remain available. No deletion is propagated between
  devices. Use the same engine, original game version, language and mods on
  all devices.
- With shared computers use distinct browser profiles. Account switching protects
  server synchronization and uses separate local profiles inside the app; do not
  rely on this as protection from someone with local access to browser storage.
  Do not rely on browser cache as a backup.

## Browser account management

Sign in with the username and password file configured for the server owner;
this account retains all existing saves and Android devices. Use **Manage
users** to create, disable and reset passwords for additional accounts. No
public registration. Sessions are opaque random cookies (only token digests
are stored); password hashes use the built-in ASP.NET Identity PasswordHasher.
Accounts and sessions are stored in `/state/accounts.sqlite3`; one SQLite save
database per additional account preserves the original owner database and its
revision history. Changing the bootstrap owner's configured password and
recreating the service invalidates old owner sessions. Password resets and
disabling secondary accounts revoke their sessions, without deleting saves.

A browser tab's account identifier is fixed; a login in a different tab
cannot make the first tab synchronize into the other account. On sign-in
expiration, a campaign can continue locally and reauthenticate without
reloading the engine. Login requires HTTPS using the configured public origin,
or direct loopback HTTP before public origin configuration. Android pairing
remains owner-only until a separate Android account-management phase.

Backup the entire volume plus the external owner configuration and password
file. Do not publish backups. The default browser authentication uses the
login page and cookies. `SOURCREAM_LEGACY_BASIC=1` is an explicit temporary
compatibility switch for existing private automation tests; leave it unset in
normal deployments.

## Login protections and audit

Login budgets are bounded per socket origin and normalized origin/account pair;
account-wide failure pressure adds a bounded delay, not permanent lockout.
Verification concurrency is bounded globally, per peer and per account. HTTP 429 includes
Retry-After. Budgets are in-memory and reset on process restart.
Forwarding headers are ignored by default. Only an isolated, exact-IP Cloudflare
Tunnel connector that overwrites CF-Connecting-IP may be explicitly trusted via
`SOURCREAM_TRUSTED_CF_PROXY_IP`; see [the installation guide](INSTALL-PT.md).
Do not enable legacy Basic authentication in normal deployments.

The private state volume holds `security-audit.sqlite3`. Audit retention is
30 days or 10,000 rows, with hourly/startup/write pruning. The authenticated
administrator can view up to 200 recent events in Manage users → Security audit,
or at `GET /api/security/audit`
with `X-SourCream-Account: owner`. Logs contain only timestamps, outcomes,
opaque account/device IDs and keyed pseudonyms for login names and origins.
Rate-limited refusals are sampled once per 30 seconds; storage failures produce
a fixed operator warning. Keep the audit database and backups private.

## Pair an Android device (Phase 4)

1. Access the private site using HTTPS and sign in as the owner. Open
   **Manage Android devices**, give the device a name (e.g. Pixel), and generate
   a token. Copy it now; the server stores only its SHA-256 digest and cannot
   show it again.
2. On the Android launcher, select **SAVE SYNC → CONFIGURE**, enter the
   private HTTPS origin (scheme and hostname, no path) and paste the token,
   then select **CONNECT**. The token grants access
   only to the save API, not the game files, engine or owner controls. The app
   must still have its own original game Data folder imported.
3. Synchronization runs before Play and after returning normally from the
   game to the launcher. Keep the local copy if the connection fails;
   use **SAVE SYNC → Sync now / retry** to reconnect. Revisions and conflict copies use the same protocol as Web.
4. To disconnect, clear the device credentials in the app. In the Web owner
   panel revoke the token to prevent future access. A backup restored from
   an older date can also restore old token digests; review and revoke any
   device again as needed. Backups must be treated as private.

Production requires HTTPS with a normally trusted certificate. Do not
disable certificate verification. Loopback HTTP is for a debug-only isolated
emulator test, not remote installation. No store account credentials are
needed and the owner password must not be used as an Android device token.

### Back up and recover the state volume

Stop the service to make a consistent archive of the entire SQLite volume,
including any WAL/SHM files. Keep backups private (they contain campaigns).
From deploy/selfhost, confirm the actual volume name first, especially if
Compose project names are customized:

```sh
docker compose ps -a
docker volume ls --filter label=com.docker.compose.volume=sourcream-state
# Set to the exact volume that belongs to this project:
```

Use the exact volume name in the following commands:
```sh
volume=selfhost_sourcream-state
mkdir -p -m 700 backups
backup="$PWD/backups/state-$(date -u +%Y%m%dT%H%M%SZ).tgz"
docker compose stop sourcream
(umask 077; docker run --rm --read-only --network none --user 0:0 \
  -v "$volume:/state:ro" --entrypoint tar sour-cream-selfhost:local \
  -czf - -C /state . > "$backup")
docker compose start sourcream
tar -tzf "$backup" >/dev/null
```

Use a new empty volume for recovery verification rather than overwriting the
live volume. Stop the destination service before restoring; preserve numeric
UID/GID metadata (archive from the trusted owner only). To create a separate
recovery volume from that archive:

```sh
restored=sourcream-state-recovery-$(date -u +%Y%m%dT%H%M%SZ)
docker volume create "$restored"
docker run --rm -i --read-only --network none --user 0:0 \
  -v "$restored:/state:rw" --entrypoint tar sour-cream-selfhost:local \
  -xzpf - --numeric-owner -C /state < "$backup"
```

A clean test project can then mount the restored volume at /state.
Check API save names and hashes
before switching production. Never use `docker compose down -v` for updates:
it removes the save database. Do not copy only `saves.sqlite3` while the service
is active. The original game data and credentials are separate backups.

## Verify

`node --test web/tests/backup.test.mjs web/tests/import.test.mjs web/tests/sync.test.mjs`

With a staged Web build and Playwright installed, run
`node web/tests/selfhost-progress-smoke.cjs /path/to/site` and
`node web/tests/selfhost-cache-smoke.cjs /path/to/site`. The latter checks
a browser restart, selective updates, hash corruption, authentication,
opt-out, cache clear, failure and retry, low quota and unsupported storage,
and persistence of an independent test save.

For actual game testing on a private loopback deployment, run
`web/tests/selfhost-real-smoke.cjs` as documented in its environment checks.
Use a fresh disposable server save volume. It starts a campaign in a temporary
profile, syncs a real save, reopens with zero game asset downloads, simulates
an offline save and reconnection, and loads the campaign in another clean
Chrome profile. Original data is never written.

`web/tests/selfhost-conflict-real.cjs` tests concurrent divergent updates
through two actual Chrome profiles and the real server API using synthetic
saves. A third clean profile must get both exact saves, without extra copies
on retry. It requires the same test credential environment and a fresh
disposable loopback state volume.

After building the image, `bash web/tests/selfhost-volume-smoke.sh` exercises
two save revisions, container recreation and a stopped-volume backup/restore
into a new isolated volume (synthetic data only; also runs in backend CI).

### Private installation bundle

See [INSTALL-PT.md](INSTALL-PT.md) for a step-by-step Portuguese installation,
HTTPS, backup, update and rollback guide. From a matching local Web engine
build, `python3 deploy/selfhost/package.py BUILD_DIR OUTPUT.tar.gz` packages
the exact engine/launcher files and small .NET backend build context without
original game data, saves, videos or credentials. This is a private local
artifact, not a release or public download. For an existing verified build,
specify its source commit with `--engine-commit`; the packager refuses
engine-affecting source mismatches. To rebuild from source use
`bash web/build-selfhost-web.sh BUILD_WORK_DIRECTORY EMPTY_SITE_DIRECTORY`.

Validation on 2026-12-22: Chrome on PC and Playwright Firefox/WebKit (Linux),
each loaded the real game and showed zero original asset transfers when the
same profile reopened. WebKit used the dedicated IndexedDB fallback.
The Linux WebKit test is not a physical Safari/iOS certification. Actual
Android x86_64 emulator synchronized offline and resumed in a fresh Chrome
profile. The extracted private package was built and run behind Nginx with a
disposable trusted TLS certificate.
