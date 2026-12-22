# Private Sour Cream self-host — Phases 1–2

This Docker Compose prototype serves the compiled Web engine and a protected
read-only data API. The browser can keep verified assets in an origin-private
cache. It does NOT include the original game files or a cloud save service.
No store credentials are needed.

## Prepare

1. Build/stage the matching Web engine using the repository's WebAssembly build
   workflow. The staged directory must include the eight engine/launcher files
   (index.html, style.css, launcher.mjs, import.mjs, backup.mjs, ja2.js,
   ja2.wasm, ja2.data), plus any additional launcher modules from this revision.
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
available. Saves remain in the browser in this version; export .sav or .scsaves
before moving to a different browser or site address.

For access from another machine, put the service behind your private HTTPS
reverse proxy (or VPN plus HTTPS). Keep the published port bound to loopback,
with the proxy on the same host; for a containerized proxy use a private
shared network instead of publishing to all interfaces. Forward the original
Host and Authorization header; the app, not an arbitrary identity header,
enforces owner credentials. Do not expose a raw unencrypted HTTP port to the
network. Avoid CDN/shared caches, and do not publicly distribute game data.
HTTPS also enables browser storage and integrity APIs.

## Browser game cache (Phase 2)

- **Keep game data on this browser** is enabled by default for this private,
  single-owner server. First load may transfer nearly 1 GiB. Subsequent loads
  fetch the authenticated manifest, reuse verified blobs by SHA-256, and only
  fetch missing or changed content. The panel separates cached and downloaded
  bytes; a corrupt blob is replaced using a verified download.
- Data is stored in the Origin Private File System (OPFS), under
  `sourcream-game-cache-v1`, separate from the IDBFS save profile. Unchanged
  files are reused across manifest revisions, obsolete hashes are removed,
  and a canceled or failed load keeps earlier verified entries. The game still
  needs RAM for its in-memory data tree; caching reduces network use, not RAM.
- The browser estimates storage usage before cache writes and reserves at
  least 128 MiB of estimated origin quota for saves. Persistent storage is
  requested without blocking the game, but browser eviction and quota changes
  can still happen. If storage is unavailable, full or busy in another tab,
  missing files download directly to memory. HTTPS or loopback is required.
- On a shared computer, uncheck **Keep game data on this browser** before
  loading and use **Clear game cache (keep saves)** to remove existing blobs
  before leaving. Unchecking alone does not delete prior cached files.
  Use a separate/private browser profile: browser Basic authentication can
  retain credentials until the browser is closed, and saves are independently
  persisted unless the profile is temporary. Do not clear all site data unless
  saved campaigns have been exported.
- Cache use does not grant offline access: each load must obtain the current
  manifest from the authenticated private server. Do not expose assets through
  a shared CDN or distribute the original data. Server saves and Android sync
  come later.

## Verify

`node --test web/tests/backup.test.mjs web/tests/import.test.mjs`

With a staged Web build and Playwright installed, run
`node web/tests/selfhost-progress-smoke.cjs /path/to/site` and
`node web/tests/selfhost-cache-smoke.cjs /path/to/site`. The latter checks
a browser restart, selective updates, hash corruption, authentication,
opt-out, cache clear, failure and retry, low quota and unsupported storage,
and persistence of an independent test save.

For actual game testing on a private loopback deployment, run
`web/tests/selfhost-real-smoke.cjs` as documented in its environment checks.
It creates a temporary separate browser profile, starts a campaign, creates
a test save, reopens the browser, and asserts zero game asset downloads
on the second load. Original data is never written.
