#pragma once

// The watch's diagnostic event log: a fixed ring of compact events, kept in
// persistent storage and sent to the phone on request. Only DIAGNOSTICS builds
// use it (`make diag`). This part has no SDK dependencies, so the host tests
// cover it.

#include <stdbool.h>
#include <stdint.h>

// Codes shared with the phone's decoder (WATCH_EVENTS in
// src/pkjs/diagnostics.js): keep the numbers stable.
typedef enum {
  DiagAppStart = 1,          // the watchface started
  DiagBtConnected = 2,
  DiagBtDisconnected = 3,
  DiagJsReady = 4,           // the phone's JS said it started
  DiagRequestSent = 5,       // value: request number
  DiagRequestBusy = 6,       // outbox not available; value: AppMessageResult
  DiagRequestSendError = 7,  // app_message_outbox_send failed; value: result
  DiagRequestAcked = 8,      // value: request number
  DiagRequestFailed = 9,     // detail: request number (low byte); value: reason
  DiagWeatherReceived = 10,  // detail: 1 if it carried the low/high range
  DiagWeatherFailReply = 11, // the phone reported a failed update
  DiagInboxDropped = 12,     // value: AppMessageResult
  DiagWeatherDimmed = 13,    // the shown reading became overdue
  DiagWeatherHidden = 14,    // the shown reading expired (or there is none)
  DiagConfigReceived = 15,
  DiagUploadFailed = 16,     // sending this log failed; value: reason
} DiagCode;

typedef struct __attribute__((packed)) {
  uint32_t time;     // watch clock, seconds since the epoch (UTC), first occurrence
  uint8_t code;      // DiagCode
  uint8_t detail;
  uint16_t value;
  uint16_t repeats;  // further identical events folded into this one
} DiagEvent;         // 10 bytes, little-endian on the wire

// 48 events keep the whole ring (486 bytes) inside one AppMessage.
#define DIAG_RING_CAPACITY 48
#define DIAG_RING_VERSION 2

typedef struct __attribute__((packed)) {
  uint8_t version;
  uint8_t reserved;
  uint16_t head;   // where the next event goes
  uint16_t count;  // events held, at most DIAG_RING_CAPACITY
  DiagEvent events[DIAG_RING_CAPACITY];
} DiagRing;

void diag_ring_init(DiagRing * ring);
// True if a ring read back from storage is one this code wrote; otherwise the
// caller should start over with diag_ring_init.
bool diag_ring_valid(const DiagRing * ring);
// Adds an event, overwriting the oldest once full. An event identical to the
// newest one (same code, detail and value) only bumps that one's repeat count,
// so something failing every minute can't push the start of the trouble out.
void diag_ring_push(DiagRing * ring, const DiagEvent event);
// The newest event, or NULL when empty.
const DiagEvent * diag_ring_newest(const DiagRing * ring, const uint16_t age);
// Copies the events oldest first into out (room for max); returns how many.
uint16_t diag_ring_copy(const DiagRing * ring, DiagEvent * out, const uint16_t max);
