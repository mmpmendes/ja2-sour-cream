# SC-13 M1b.1 — private lobby foundation (local)
Base: web-enhancement after PR #95, not an integration of the M0/M1a experimental hooks.
User confirmed on 25 Dec: select singleplayer or multiplayer explicitly. The existing launch and personal saves stay separate.

- Opt-in `SOURCREAM_COOP_LOBBY=1` adds a mode navigation to the authenticated browser's launcher and an independent lobby. Off by default. No legacy Basic or device-token-only access. No public registration, matchmaking, invitations outside the service, saves exposed, or tactical simulation in this step.
- Existing browser accounts and revocable cookie sessions, exact origin and account header checked on every API write and after reading the bounded JSON body. Private campaign membership is derived from the account, not supplied by the browser. Invite by exact existing active username. Only invited users see the lobby; nonmembers receive 404. One active invite competes for the remaining slot; transactional SQLite writes serialize requests.
- Two players initially, data model supports capacity through ten, but no larger group offered yet. Each participant has stable campaign slot; creator and invited participant accept and individually mark ready. Membership changes reset readiness. Only the creator can lock when all slots are ready and active; immutable roster afterward. Lock means **group confirmed, not campaign started**.
- Dedicated `coop-lobby.sqlite3`, no access to singleplayer save database. Campaign creation idempotent by creator/request ID. Successful mutation IDs and payloads stored durably within the transaction; same ID/different payload conflicts, old retry never changes state a second time. Bounded quotas. The lobby is not an authoritative engine command ledger. No checkpoint is claimed when there is no native worker.
- Browser lobby tests use independent authenticated Chrome contexts and synthetic game fixtures; existing API/account/security suites use loopback and synthetic data. Checked unauthorized users, stale account header, wrong origin, unknown JSON property, invitations and competing last slot, withdrawal/decline, acceptance, readiness, lock, replay across restart, exact roster persistence, singleplayer saves unchanged, responsive lobby and return to existing launcher.
- This is a local foundation only. Next M1b: native fresh campaign creation with normal validated I.M.P. profiles, private checkpoints and durable ownership mapping, single-worker supervision, session presence and immediate pause/autosave on active disconnect. The scoped opt-in lobby is not ready to deploy or play.

## M1b.2: native bootstrap integration proof
Additional explicit QA flags `SOURCREAM_COOP_NATIVE_PROOF` and
`SOURCREAM_COOP_ENGINE_GAME_ROOT` require the experimental native binary
and the exact original dataset served by the self-host. Do not configure
these in production. Private authenticated draft API accepts only original
vanilla questionnaire choices, attributes, sex, portrait/voice choice and
narrow proof names. Account and stable slot come from locked campaign
membership; only the owner can initialize, both drafts required. No client
save/profile ID. Two concurrent calls: one worker, one conflict; bounded
finite worker and attempt/lease, compare-and-set commit of checkpoint BLOB,
SHA-256 and server-assigned account→profile mapping in SQLite. Retry after
successful commit and restart does not recreate characters or charge.
Metadata only to members, each receives its own profile ID; outsiders 404.
The checkpoint does not appear in personal saves. Both original save
reload in independent native test and server restart in API proof passed.
No production worker lifetime/session pause or automatic gameplay checkpoints
yet. Normal browser IMP editing (original question text, portraits/voices,
attributes) and handoff to running authoritative engine remain next.
