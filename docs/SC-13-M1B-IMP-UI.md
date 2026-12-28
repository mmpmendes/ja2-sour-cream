# M1b.3 — IMP creation interface proof

Opt-in native bootstrap flag, member-only schema and assets (locked campaign, authentication rechecked after loading), self-only draft, readiness count, creator-only startup. Schema export cached only in server memory; temporary export removed. Original gender-specific quiz, 10 attributes and original point budget, 16 portraits and six original spoken samples decoded by SDL to browser WAV. Audio is not autoplayed; Playwright verifies metadata only. PT-PT UI and NFC Latin names. No protected game assets are in this repository. The native engine remains the final validator and creates each IMP through its normal confirmation and recruitment path.

Validation 26/12/2026:
- Native engine freshly rebuilt on the secondary SSD; 165 unit tests pass.
- .NET build (0 warnings/errors), API race/auth/origin/restart tests both feature-off and native-enabled.
- Original questions and both gender variants, portraits, PCM speech metadata, invalid portrait/attributes/forged profile rejected, outsider forbidden.
- Two real independent Chromium accounts complete all 16 questions, assign attributes and select portraits/voices; disjoint private drafts, accented names, draft persistence on reload, 390px mobile layout, creator-only startup; distinct profile IDs on one shared private checkpoint. Real native worker API verifies 51/52, same hash, retry and restart, personal saves untouched.
- Singleplayer lobby return and normal opt-in/disabled behavior remain.
- Planning docs consolidated separately on plan/sc13-coop-campaign.

This is still an experimental bootstrap, not a running campaign: next gate is a single persistent engine worker loading the private checkpoint, per-account authorized projection (M1a.2), presence/reconnection and pause/autosave with verified checkpoint recovery and durable command ledger. No push, merge, or production deployment.
