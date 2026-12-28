# M1b native bootstrap proof, 25 Dec 2026
Experimental branch derived from M1a.2 for reuse of its local build cache.
No M0 save was used. InitNewGame on a fresh isolated HOME, vanilla difficulty
default (easy, $45,000), real original game data read-only. Two validated
drafts from slot order, stock 16-question scoring, stock profile generation,
stock hiring, equipment, finance/history, email and normal arrival scheduling.
Shared ConfirmCompiledIMPCharacter extracts the existing confirm callback
without alternate cost/hiring. Draft validation preflights the entire batch
against original attribute min/max, bonus pool, zero skills, gender portraits
and voices, and question bounds. Proof accepts narrow ASCII names and vanilla
quiz policy, no client-provided traits, money, profile IDs or save. The
temporary entry point is not to be integrated wholesale into production.

Actual native result: slot 1 profile 51 Alpha agility 75; slot 2 profile 52
Bravo agility 65. Both assignment 24 (in transit); balance 39,000 after exactly
two $3,000 fees. Day minute 1500. Save size 414,589 bytes. Reload in a new native
process produced identical profile IDs, names, attributes/arrival assignment,
face/voice, balance and world minute; SHA256 unchanged
76785359e332bac45bf86814b9d790244b873d986434f299826fabad50e011c1.
An over-budget draft batch was rejected with zero save/profile files.
165/165 native unit tests passed (49 suites).
Reproduce with experiments/sc13/m1b-bootstrap-run.sh NATIVE GAME_ROOT.
Do not commit generated saves, media, original assets or local credentials.
Next: production IPC and worker lifetime, normal user-facing editor with
original quiz/portrait/voice UI, validate data/policy/engine identity and
persist checkpoints and assignments in server. No combat or pause test here.
