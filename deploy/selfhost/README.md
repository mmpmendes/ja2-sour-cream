# Private Sour Cream self-host — Phase 1

This Docker Compose prototype serves the compiled Web engine and a protected
read-only data API. It does NOT include the original game files, a cloud save
service or persistent game-asset cache yet. No store credentials are needed.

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
available. Saves remain in the browser in Phase 1; export .sav or .scsaves
before moving to a different browser or site address.

For access from another machine, put the service behind your private HTTPS
reverse proxy (or VPN plus HTTPS). Keep the published port bound to loopback,
with the proxy on the same host; for a containerized proxy use a private
shared network instead of publishing to all interfaces. Forward the original
Host and Authorization header; the app, not an arbitrary identity header,
enforces owner credentials. Do not expose a raw unencrypted HTTP port to the
network. Avoid CDN/shared caches, and do not publicly distribute game data.
HTTPS also enables browser storage and integrity APIs.

Phase 1 intentionally re-transfers game bytes for a fresh session; Phase 2
will add a versioned cache. Server saves and Android sync come later.
