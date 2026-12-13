// Compiled only into DIAGNOSTICS builds (`make diag`), so release builds carry
// none of it.
#ifdef DIAGNOSTICS

#include <string.h>
#include "diag_ring.h"

void diag_ring_init(DiagRing * ring){
  memset(ring, 0, sizeof(*ring));
  ring->version = DIAG_RING_VERSION;
}

bool diag_ring_valid(const DiagRing * ring){
  return ring->version == DIAG_RING_VERSION
    && ring->head < DIAG_RING_CAPACITY
    && ring->count <= DIAG_RING_CAPACITY;
}

void diag_ring_push(DiagRing * ring, const DiagEvent event){
  if(ring->count > 0){
    DiagEvent * const last = &ring->events[(ring->head + DIAG_RING_CAPACITY - 1) % DIAG_RING_CAPACITY];
    if(last->code == event.code && last->detail == event.detail && last->value == event.value){
      if(last->repeats < UINT16_MAX){
        last->repeats++;
      }
      return;
    }
  }
  ring->events[ring->head] = event;
  ring->events[ring->head].repeats = 0;
  ring->head = (ring->head + 1) % DIAG_RING_CAPACITY;
  if(ring->count < DIAG_RING_CAPACITY){
    ring->count++;
  }
}

// age 0 is the newest event, 1 the one before, and so on.
const DiagEvent * diag_ring_newest(const DiagRing * ring, const uint16_t age){
  if(age >= ring->count){
    return NULL;
  }
  return &ring->events[(ring->head + 2 * DIAG_RING_CAPACITY - 1 - age) % DIAG_RING_CAPACITY];
}

uint16_t diag_ring_copy(const DiagRing * ring, DiagEvent * out, const uint16_t max){
  const uint16_t n = ring->count < max ? ring->count : max;
  // The oldest of the n newest events.
  const uint16_t start = (ring->head + DIAG_RING_CAPACITY - n) % DIAG_RING_CAPACITY;
  for(uint16_t i = 0; i < n; i++){
    out[i] = ring->events[(start + i) % DIAG_RING_CAPACITY];
  }
  return n;
}

#endif
