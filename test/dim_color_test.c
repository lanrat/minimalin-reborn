#include <stdarg.h>
#include <stddef.h>
#include <stdint.h>
#include <setjmp.h>
#include <cmocka.h>
#include "dim_color.h"

// Pebble ARGB8, opaque: 0b11rrggbb, each channel 0-3 (0x00, 0x55, 0xAA, 0xFF).
#define BLACK      0xC0
#define DARK_GRAY  0xD5  // 0x555555
#define LIGHT_GRAY 0xEA  // 0xAAAAAA
#define WHITE      0xFF
#define YELLOW     0xFC  // 0xFFFF00
#define BLUE       0xC2  // 0x0000AA

static void test_default_theme_has_no_dimmer_color(void **state){
  uint8_t out = 0x42;
  assert_false(dim_color_argb8(DARK_GRAY, BLACK, &out));
  assert_int_equal(out, 0x42);  // left alone
}

static void test_white_on_black_dims_to_dark_gray(void **state){
  uint8_t out;
  assert_true(dim_color_argb8(WHITE, BLACK, &out));
  assert_int_equal(out, DARK_GRAY);
}

static void test_black_on_white_dims_to_light_gray(void **state){
  uint8_t out;
  assert_true(dim_color_argb8(BLACK, WHITE, &out));
  assert_int_equal(out, LIGHT_GRAY);
}

static void test_yellow_on_blue_dims_to_gray(void **state){
  uint8_t out;
  assert_true(dim_color_argb8(YELLOW, BLUE, &out));
  assert_int_equal(out, DARK_GRAY);
}

static void test_same_color_cannot_dim(void **state){
  uint8_t out;
  assert_false(dim_color_argb8(WHITE, WHITE, &out));
}

// Over every pair of opaque colors: a dimmer color always moves each channel
// toward the background without reaching it, so the text never vanishes into
// the background or stays unchanged.
static void test_every_pair(void **state){
  for(int text = 0; text < 64; text++){
    for(int background = 0; background < 64; background++){
      uint8_t out;
      if(!dim_color_argb8(0xC0 | text, 0xC0 | background, &out)){
        continue;
      }
      assert_int_equal(out & 0xC0, 0xC0);
      assert_int_not_equal(out, 0xC0 | background);
      assert_int_not_equal(out, 0xC0 | text);
      for(int shift = 0; shift <= 4; shift += 2){
        const int t = (text >> shift) & 3, b = (background >> shift) & 3, o = (out >> shift) & 3;
        assert_true(t <= b ? (o >= t && o <= b) : (o <= t && o >= b));
        if(t != b){
          assert_int_not_equal(o, b);
        }
      }
    }
  }
}

int main(void){
  const struct CMUnitTest tests[] = {
    cmocka_unit_test(test_default_theme_has_no_dimmer_color),
    cmocka_unit_test(test_white_on_black_dims_to_dark_gray),
    cmocka_unit_test(test_black_on_white_dims_to_light_gray),
    cmocka_unit_test(test_yellow_on_blue_dims_to_gray),
    cmocka_unit_test(test_same_color_cannot_dim),
    cmocka_unit_test(test_every_pair),
  };
  return cmocka_run_group_tests(tests, NULL, NULL);
}
