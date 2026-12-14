#pragma once

// Weather diagnostics on the watch, compiled in only by `make diag`
// (DIAGNOSTICS defined). Events go into a ring kept in persistent storage, so
// they survive the watchface being closed, and the phone asks for them when
// its JS starts and when its diagnostics report is opened. In every other
// build DIAG_LOG and the rest expand to nothing.

#include <pebble.h>
#include "diag_ring.h"

// Message keys, as in package.template.json's messageKeys.
#define DIAG_APP_KEY_REQUEST 26  // phone -> watch: an action; watch -> phone: its clock
#define DIAG_APP_KEY_LOG 27      // watch -> phone: the stored ring, as bytes
#define DIAG_ACTION_SEND 1
#define DIAG_ACTION_CLEAR 2

#ifdef DIAGNOSTICS

void diag_init(void);
void diag_deinit(void);
void diag_log(const DiagCode code, const uint8_t detail, const uint16_t value);
// The phone asked for the log (action 1) or for it to be cleared (action 2).
void diag_request(const int32_t action);
// Whether an outgoing message is this log (for the outbox callbacks).
bool diag_is_upload(DictionaryIterator * iter);
// The on-watch viewer: a layer over the whole face, hidden until shown. It
// lists the newest events under a status line, for a few seconds.
void diag_overlay_create(Layer * parent);
void diag_overlay_destroy(void);
void diag_overlay_show(const char * status);
void diag_overlay_hide(void);
bool diag_overlay_visible(void);

#define DIAG_LOG(code, detail, value) diag_log((code), (detail), (value))

#else

#define DIAG_LOG(code, detail, value) do {} while(0)

#endif
