"""Makes test/fonts/old.woff2 from the Inter next to it: a font from before GPOS, with a kern table and nothing to place
marks, plus variation selectors.

  python3 tools/old-font.py   (needs fonttools and brotli)
"""
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont, newTable
from fontTools.ttLib.tables._c_m_a_p import CmapSubtable
from fontTools.ttLib.tables._k_e_r_n import KernTable_format_0

FONTS = Path(__file__).parent.parent / 'test' / 'fonts'
font = TTFont(FONTS / 'inter-latin-700-normal.woff2')

options = subset.Options(drop_tables=['GSUB', 'GPOS', 'GDEF', 'STAT'], notdef_outline=True, glyph_names=True)
subsetter = subset.Subsetter(options)
subsetter.populate(text=' AVTaeoqy0', unicodes=[0x301, 0x323])
subsetter.subset(font)
names = font.getBestCmap()

kern = KernTable_format_0()
kern.coverage = 1
kern.tupleIndex = None
pairs = {'AV': -150, 'VA': -150, 'AT': -140, 'TA': -140, 'To': -200, 'Va': -90}
kern.kernTable = {(names[ord(a)], names[ord(b)]): by for (a, b), by in pairs.items()}
font['kern'] = newTable('kern')
font['kern'].version = 0
font['kern'].kernTables = [kern]

selectors = CmapSubtable.newSubtable(14)
selectors.platformID, selectors.platEncID, selectors.language, selectors.cmap = 0, 5, 0, {}
selectors.uvsDict = {0xFE00: [(ord('0'), names[ord('o')]), (ord('a'), None)]}
font['cmap'].tables.append(selectors)

for record in font['name'].names:
    if record.nameID in (1, 3, 4, 6, 16):
        record.string = 'OldTest'
font.save(FONTS / 'old.woff2')
