# Sour Cream: Pixel 8 Android QA

Tested commit `ec24e47fb9f483117a18c1f6b802ab4552d748a5` on `android-enhancement`, using [Android debug APK run 50630388571](https://github.com/mmpmendes/ja2-sour-cream/actions/runs/50630388571), [artifact 17368806584](https://github.com/mmpmendes/ja2-sour-cream/actions/runs/50630388571/artifacts/17368806584). The checksum, Android debug signature and ARM64 library were verified; the installed APK matched those bytes.

Device: physical Pixel 8 (`shiba`), Android 17 / API 37, arm64, 1080 × 2400. English original GOG data, no mods. A previously installed differently signed build was removed with approval. The clean install showed the older-target warning and requested broad media access. The selected data already existed on the device; a sampled original archive matched the bench copy. No device identifiers, paths, or game assets are included in this report.

| Check | Result |
| --- | --- |
| Intro, menu, fresh campaign | Passed. Laptop mail opened; hiring Magic led to A9 (Omerta) and a tactical encounter. Not a complete combat test. |
| Touch and inventory | Passed. Long-press on portrait opened inventory and the medkit was moved to a different slot. |
| Android IME and strategic save | Gboard entered `Pixel`. After force-stop and relaunch, it loaded A9, day 1 at 01:00, with $45,000. |
| Tactical save | Gboard entered `Tatico`. On reload: A9, day 1 at 07:00, one mercenary, $30,545, and the medkit still in the new slot. |
| Lifecycle, multitouch and audio | Returning from Recents resumed the same process. Márcio confirmed both second-finger release orders, audible sound and resume after screen lock/unlock. |

This was a validation of one phone and APK. It did not cover tablets, all combat actions or public-release readiness.

For scoped setup, retest a clean install through the system folder picker: no general media prompt, successful import, arrival in Omerta, and reload after force-stop. Reject incomplete data and cancel selection/import without losing the previous working copy. Verify a save can be imported and exported without overwriting an existing save. The older-target warning is separate.
