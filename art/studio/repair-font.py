"""
Drop the oversized legacy kern table from the bundled heavy italic face.

Original upstream font is archived at art/studio/upstream-fonts/. The runtime
copy keeps its glyphs, metrics, GSUB/GPOS and license; only the 112 KB legacy
kern table is removed because Firefox rejects it as too large. Run with
fontTools installed: py -3 art/studio/repair-font.py
"""
from pathlib import Path
from fontTools.ttLib import TTFont

path = Path("public/assets/fonts/OpenSans-ExtraBoldItalic.ttf")
font = TTFont(path)
if "kern" in font:
    del font["kern"]
font.save(path, reorderTables=True)
print("Repaired", path)
