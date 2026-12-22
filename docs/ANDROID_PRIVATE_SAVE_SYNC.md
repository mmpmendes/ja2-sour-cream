# Optional private save sync on Android

In the private Web launcher, generate a device token in the saves settings. On
Android, open **Save sync → Configure**, then enter the server's HTTPS origin
(without a trailing slash or path) and the device token. The APK never sends this
token to another origin and never needs the owner's Web login.

The app synchronizes its private `.ja2/SavedGames` folder before starting the game
and after returning to the launcher. **Sync now / retry** is also available.
Failures do not stop local play. This is sync for supported `.sav` files, not
original game assets or other configuration. It does not propagate deletions.
The existing Import and Export Save buttons still work independently.

If local and server versions differ and the app cannot establish which one is
newer, it keeps the local version under a separate `[conflict …].sav` name,
verifies the separate server copy, and only then downloads the server version.
A stale revision, failed checksum, invalid filename, or exhausted quota will
not replace an existing save. Review conflict copies in the game and at the
server; remove unwanted copies explicitly on each device.

Use **Disconnect (keep saves)** to remove the credential from the device and
continue offline. Revoke the device token from the Web launcher to invalidate
it at the server, including for a lost device.

Credentials are protected by Android Keystore and stored outside app backups.
Use HTTPS with a normally trusted certificate. Only debug builds permit
`http://127.0.0.1:<port>` for development (e.g. `adb reverse` on an isolated
emulator); this exception is not present in the release manifest.

Sync supports 432 bytes to 8 MiB per file, with server quotas of 128 slots and
256 MiB in total. Larger saves may still be moved manually via the Android
launcher.
