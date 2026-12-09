#pragma once

#include <stdbool.h>
#include <stdint.h>

// A dimmer version of a text color: each channel moved halfway toward the
// background, never all the way, so the text stays visible. Colors are Pebble
// ARGB8 (2 bits per channel). False when no channel can move, as with dark
// gray on black: nothing in the palette sits between them, so the caller has
// to dim some other way. Plain bytes rather than GColor so the host tests can
// run it without the SDK.
bool dim_color_argb8(const uint8_t text, const uint8_t background, uint8_t * out);
