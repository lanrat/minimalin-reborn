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
  ring->events[ring->head] = event;
  ring->head = (ring->head + 1) % DIAG_RING_CAPACITY;
  if(ring->count < DIAG_RING_CAPACITY){
    ring->count++;
  }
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
