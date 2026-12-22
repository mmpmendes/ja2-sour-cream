# Transfer a campaign between Sour Cream Web and Android

Use matching Sour Cream engine revisions and the same original game version, language,
and gameplay-affecting mods on both devices.

## Android to Chrome

1. Save the campaign in the game and return to the Android launcher.
2. On Data, choose **Export save**, pick the named save, and choose a destination.
3. Transfer the resulting `.sav` file to your computer.
4. Open your local Web build. Before pressing Play, use **Import a save (.sav) or backup (.scsaves)**.
5. Select the original game data and press Play, then use Continue Saved Game.

## Chrome to Android

1. Save in the browser game. Wait until it says **Saved in this browser**.
2. Select that save under **Save to continue on Android or desktop** and press **Export selected save (.sav)**.
3. Transfer the file to the phone.
4. In the Android launcher's Data tab, choose **Import save** and select that file.
5. Start the game and load the imported campaign.

The file is copied byte for byte. Neither import silently replaces an existing save;
if the names collide, rename a copy of the transferred file first. The browser
also supports its existing multi-save .scsaves backup format, which is not an
Android save file. Transfer uses files, not a cloud service. The browser's raw-save
limits are 432 bytes to 8 MiB per file; the engine checks the save's compatibility
when loading. Only import saves from a source you trust.
