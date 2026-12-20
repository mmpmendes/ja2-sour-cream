import importlib.util
from pathlib import Path
import struct
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("converter", Path(__file__).parent.parent.joinpath("convert-local-cutscenes.py"))
converter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(converter)


class ConverterTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.src = self.root / "Intro.slf"
        self.out = self.root / "out"
        self.out.mkdir()

    def fixture(self, names, records=None, contents=None):
        contents = contents or [b"SMK2" + bytes(100)] * len(names)
        header = bytearray(532)
        struct.pack_into("<iiHH", header, 512, len(names), len(names), 0, 0x0200)
        table = bytearray(280 * len(names))
        offset = 532
        for i, (name, clip) in enumerate(zip(names, contents)):
            start = i * 280
            table[start:start + len(name)] = name
            struct.pack_into("<IIB", table, start + 256,
                             *(records[i] if records else (offset, len(clip), 0)))
            offset += len(clip)
        self.src.write_bytes(header + b"".join(contents) + table)

    def entries(self):
        with self.src.open("rb") as stream:
            return converter.entries(stream)

    def test_select_known_and_ignore_traversal(self):
        self.fixture([b"INTRO\\OMERTA.SMK", b"../heli_sky.smk", b"other.smk"])
        self.assertEqual(list(self.entries()), ["omerta"])

    def test_reject_duplicate_and_overlap(self):
        self.fixture([b"omerta.smk", b"intro/omerta.smk"])
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            self.entries()
        self.fixture([b"omerta.smk", b"heli_sky.smk"], [(532, 104, 0)] * 2)
        with self.assertRaisesRegex(ValueError, "Overlapping"):
            self.entries()

    def test_invalid_bounds_and_signature(self):
        self.fixture([b"omerta.smk"], [(12, 104, 0)])
        with self.assertRaisesRegex(ValueError, "invalid clip"):
            self.entries()
        self.fixture([b"omerta.smk"], contents=[bytes(104)])
        with self.assertRaisesRegex(ValueError, "signature"):
            self.entries()

    def test_require_omerta(self):
        self.fixture([b"heli_nosky.smk"])
        with self.assertRaisesRegex(ValueError, "omerta"):
            self.entries()

    def test_local_command_and_no_overwrite(self):
        self.fixture([b"omerta.smk"])
        def encoder(args, **kwargs):
            self.assertEqual(kwargs["input"][:4], b"SMK2")
            self.assertEqual(args[args.index("-protocol_whitelist") + 1], "pipe")
            Path(args[-1]).write_bytes(b"\x1a\x45\xdf\xa3fixture")
        with patch.object(converter.subprocess, "run", side_effect=encoder):
            self.assertEqual(converter.convert(self.src, self.out, "fake-ffmpeg"), ["omerta"])
        with self.assertRaisesRegex(ValueError, "empty"):
            converter.convert(self.src, self.out, "fake-ffmpeg")

    def test_encoder_failure_cleans_all_outputs(self):
        self.fixture([b"heli_sky.smk", b"omerta.smk"])
        def encoder(args, **kwargs):
            Path(args[-1]).write_bytes(b"\x1a\x45\xdf\xa3fixture")
            if args[-1].endswith("omerta.webm"):
                raise converter.subprocess.CalledProcessError(1, args)
        with patch.object(converter.subprocess, "run", side_effect=encoder):
            with self.assertRaises(converter.subprocess.CalledProcessError):
                converter.convert(self.src, self.out, "fake-ffmpeg")
        self.assertEqual(list(self.out.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
