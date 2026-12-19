"""Verify the Android package contains a non-empty engine for each supported ABI."""

from pathlib import Path
import sys
import zipfile


SUPPORTED_ABIS = ("armeabi-v7a", "arm64-v8a", "x86", "x86_64")


def verify(apk: Path) -> None:
    with zipfile.ZipFile(apk) as package:
        for path in ("AndroidManifest.xml", *(f"lib/{abi}/libja2.so" for abi in SUPPORTED_ABIS)):
            matches = [entry for entry in package.infolist() if entry.filename == path]
            if len(matches) != 1 or matches[0].file_size == 0:
                raise ValueError(f"{path}: expected one non-empty entry")
        corrupted = package.testzip()
        if corrupted is not None:
            raise ValueError(f"{corrupted}: invalid ZIP entry")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("usage: verify-android-debug-apk.py APK")
    try:
        verify(Path(sys.argv[1]))
    except (OSError, ValueError, zipfile.BadZipFile) as exc:
        raise SystemExit(f"APK verification failed: {exc}") from exc
    print("APK contains the manifest and engine for " + ", ".join(SUPPORTED_ABIS))
