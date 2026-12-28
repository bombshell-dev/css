// Prints what HarfBuzz knows about each character that JavaScript can't be asked, for tables.ts to pack.
//   g++ -std=c++17 -I$HARFBUZZ/src tables.cc $HARFBUZZ/src/harfbuzz.cc -o tables && ./tables | node tables.ts
#include <cstdio>
#include "hb.hh"
#include "hb-ot-shaper-use-machine.hh"
#include "hb-ot-shaper-use-table.hh"
#include "hb-ot-shaper-arabic-table.hh"
#include "hb-ot-shaper-indic.hh"

int main() {
  hb_unicode_funcs_t *funcs = hb_unicode_funcs_get_default();
  for (unsigned c = 0; c < 0x110000; c++) {
    unsigned indic = hb_indic_get_categories(c);
    printf("%u %u %u %u %u %u\n", c, joining_type(c), (unsigned) hb_use_get_category(c), indic & 255, indic >> 8,
           hb_unicode_mirroring(funcs, c));
  }
}
