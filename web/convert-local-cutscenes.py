"""Convert locally owned JA2 Intro.slf cutscenes to WebM without uploading them."""
import argparse
import os
from pathlib import Path
import re
import shutil
import stat
import struct
import subprocess
import tempfile

NAMES = frozenset("rebel_cr omerta prague_cr prague throne_mig throne_nomig heli_flyby heli_sky heli_nosky splashscreen talonsoftid_endhold".split())
HEADER, RECORD, MAX_CLIP = 532, 280, 64 * 1024 * 1024
NAME = re.compile(rb"(?:intro[\\/])?([a-z0-9_]+)\.smk", re.I)


def entries(stream):
    size = os.fstat(stream.fileno()).st_size
    header = stream.read(HEADER)
    if len(header) != HEADER:
        raise ValueError("Truncated SLF header")
    count, valid, _, version = struct.unpack_from("<iiHH", header, 512)
    table_start = size - count * RECORD
    if version != 0x0200 or not 0 < valid <= count <= 4096 or table_start < HEADER:
        raise ValueError("Invalid SLF header or directory bounds")
    stream.seek(table_start)
    table = stream.read(count * RECORD)
    if len(table) != count * RECORD:
        raise ValueError("Truncated SLF directory")
    found = {}
    ranges = []
    for pos in range(0, len(table), RECORD):
        raw = table[pos:pos + RECORD]
        match = NAME.fullmatch(raw[:256].split(b"\0", 1)[0])
        offset, length, state = struct.unpack_from("<IIB", raw, 256)
        if state or not match:
            continue
        key = match[1].decode("ascii").lower()
        if key not in NAMES:
            continue
        if key in found or offset < HEADER or not 104 <= length <= MAX_CLIP or offset + length > table_start:
            raise ValueError(f"Duplicate or invalid clip: {key}")
        stream.seek(offset)
        if stream.read(4) not in (b"SMK2", b"SMK4"):
            raise ValueError(f"Invalid Smacker signature: {key}")
        found[key] = (offset, length)
        ranges.append((offset, offset + length))
    ranges.sort()
    if any(left[1] > right[0] for left, right in zip(ranges, ranges[1:])):
        raise ValueError("Overlapping clip entries")
    if "omerta" not in found:
        raise ValueError("Required omerta clip missing")
    return found


def convert(source, output, encoder):
    if not stat.S_ISREG(source.stat().st_mode):
        raise ValueError("Input must be a regular Intro.slf file")
    if not output.is_dir() or output.is_symlink() or any(output.iterdir()):
        raise ValueError("Output must be an existing, empty directory, not a symlink")
    with source.open("rb") as stream, tempfile.TemporaryDirectory(prefix=".cutscenes-", dir=output) as temp:
        items = entries(stream)
        work = Path(temp)
        for key, (offset, length) in sorted(items.items()):
            stream.seek(offset)
            contents = stream.read(length)
            if len(contents) != length or contents[:4] not in (b"SMK2", b"SMK4"):
                raise ValueError(f"Invalid or changed clip: {key}")
            dst = work / (key + ".webm")
            subprocess.run([encoder, "-nostdin", "-v", "error", "-xerror", "-n",
                            "-protocol_whitelist", "pipe", "-f", "smk", "-i", "pipe:0",
                            "-map", "0:v:0", "-map", "0:a:0?", "-map_metadata", "-1",
                            "-c:v", "libvpx-vp9", "-pix_fmt", "yuv420p",
                            "-crf", "30", "-b:v", "0", "-deadline", "good", "-cpu-used", "4",
                            "-threads", "2", "-c:a", "libopus", "-b:a", "64k", str(dst)],
                           input=contents, check=True, timeout=300)
            with dst.open("rb") as check:
                if check.read(4) != b"\x1a\x45\xdf\xa3" or dst.stat().st_size <= 4:
                    raise ValueError(f"FFmpeg did not produce WebM: {key}")
        linked = []
        try:
            for clip in sorted(work.iterdir()):
                destination = output / clip.name
                destination.hardlink_to(clip)  # Atomic no-overwrite publication within local filesystem.
                linked.append((destination, clip))
        except OSError:
            for destination, clip in linked:
                if destination.exists() and destination.samefile(clip):
                    destination.unlink()
            raise
    return sorted(items)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("intro_slf", type=Path)
    parser.add_argument("output_dir", type=Path, help="existing empty directory")
    args = parser.parse_args()
    encoder = shutil.which("ffmpeg")
    if not encoder:
        parser.exit(1, "FFmpeg is required (with libvpx-vp9 and libopus).\n")
    try:
        converted = convert(args.intro_slf, args.output_dir.resolve() if not args.output_dir.is_symlink() else args.output_dir, encoder)
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        parser.exit(1, f"Conversion failed: {exc}\n")
    print(f"Converted {len(converted)} local clip(s): {', '.join(converted)}")


if __name__ == "__main__":
    main()
