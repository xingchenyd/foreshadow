"""Build the two local CJK fonts from Noto Sans SC using fontTools + Brotli."""
import argparse
import re
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "site"
UI = ROOT / "desktop" / "ui"


def required(folder):
    files = [p for p in folder.iterdir() if p.suffix in {".html", ".js", ".css"}]
    if folder == UI:
        files.extend(folder.parent.glob("*.cjs"))
    return {ord(ch) for f in files for ch in re.findall("[\u3000-\uffff]", f.read_text(encoding="utf8"))}


def process(folder, name, source):
    target = folder / "fonts" / name
    assert (target.parent / "OFL.txt").is_file()
    chars = required(folder)
    if source:
        font = TTFont(source, recalcTimestamp=False)
        assert "Noto Sans SC" in font["name"].getDebugName(1)
        opts = subset.Options()
        opts.recalc_timestamp = False
        make = subset.Subsetter(options=opts)
        make.populate(unicodes=chars)
        make.subset(font)
        instantiateVariableFont(font, {"wght": (350, 700)}, inplace=True)
        font.flavor = "woff2"
        font.save(target)
    font = TTFont(target)
    axis, = font["fvar"].axes
    assert (axis.axisTag, axis.minValue, axis.maxValue) == ("wght", 350, 700)
    missing = chars.difference(font.getBestCmap())
    # Non-CJK symbols such as replacement characters use system fallbacks.
    assert not [c for c in missing if 0x4E00 <= c <= 0x9FFF], sorted(map(chr, missing))
    print(target.relative_to(ROOT), len(chars), "codepoints,", len(missing), "fallbacks", target.stat().st_size, "bytes")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    mode = p.add_mutually_exclusive_group(required=True)
    mode.add_argument("--source", type=Path)
    mode.add_argument("--check", action="store_true")
    args = p.parse_args()
    process(WEB, "foreshadow-sc.woff2", args.source)
    process(UI, "ui-sc.woff2", args.source)
