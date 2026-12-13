#include <stdarg.h>
#include <stddef.h>
#include <stdint.h>
#include <setjmp.h>
#include <cmocka.h>
#include "diag_ring.h"

static DiagEvent ev(uint32_t time, uint8_t code){
  return (DiagEvent) { .time = time, .code = code, .detail = 0, .value = (uint16_t) time };
}

static void test_wire_layout(void **state){
  // The phone decodes 8-byte little-endian events from a 6-byte header.
  assert_int_equal(sizeof(DiagEvent), 8);
  assert_int_equal(sizeof(DiagRing), 6 + 8 * DIAG_RING_CAPACITY);
}

static void test_empty(void **state){
  DiagRing ring;
  diag_ring_init(&ring);
  assert_true(diag_ring_valid(&ring));
  DiagEvent out[DIAG_RING_CAPACITY];
  assert_int_equal(diag_ring_copy(&ring, out, DIAG_RING_CAPACITY), 0);
}

static void test_oldest_first_before_wrap(void **state){
  DiagRing ring;
  diag_ring_init(&ring);
  for(uint32_t t = 1; t <= 5; t++){
    diag_ring_push(&ring, ev(t, DiagRequestSent));
  }
  DiagEvent out[DIAG_RING_CAPACITY];
  assert_int_equal(diag_ring_copy(&ring, out, DIAG_RING_CAPACITY), 5);
  for(int i = 0; i < 5; i++){
    assert_int_equal(out[i].time, i + 1);
  }
}

static void test_wrap_keeps_newest(void **state){
  DiagRing ring;
  diag_ring_init(&ring);
  const uint32_t total = DIAG_RING_CAPACITY + 17;
  for(uint32_t t = 1; t <= total; t++){
    diag_ring_push(&ring, ev(t, DiagBtDisconnected));
  }
  assert_int_equal(ring.count, DIAG_RING_CAPACITY);
  DiagEvent out[DIAG_RING_CAPACITY];
  assert_int_equal(diag_ring_copy(&ring, out, DIAG_RING_CAPACITY), DIAG_RING_CAPACITY);
  for(int i = 0; i < DIAG_RING_CAPACITY; i++){
    assert_int_equal(out[i].time, total - DIAG_RING_CAPACITY + 1 + i);
  }
}

static void test_copy_limited_returns_newest(void **state){
  DiagRing ring;
  diag_ring_init(&ring);
  for(uint32_t t = 1; t <= 10; t++){
    diag_ring_push(&ring, ev(t, DiagJsReady));
  }
  DiagEvent out[3];
  assert_int_equal(diag_ring_copy(&ring, out, 3), 3);
  assert_int_equal(out[0].time, 8);
  assert_int_equal(out[2].time, 10);
}

static void test_rejects_foreign_data(void **state){
  DiagRing ring;
  diag_ring_init(&ring);
  ring.version = 0;  // e.g. storage never written
  assert_false(diag_ring_valid(&ring));
  diag_ring_init(&ring);
  ring.head = DIAG_RING_CAPACITY;
  assert_false(diag_ring_valid(&ring));
  diag_ring_init(&ring);
  ring.count = DIAG_RING_CAPACITY + 1;
  assert_false(diag_ring_valid(&ring));
}

int main(void){
  const struct CMUnitTest tests[] = {
    cmocka_unit_test(test_wire_layout),
    cmocka_unit_test(test_empty),
    cmocka_unit_test(test_oldest_first_before_wrap),
    cmocka_unit_test(test_wrap_keeps_newest),
    cmocka_unit_test(test_copy_limited_returns_newest),
    cmocka_unit_test(test_rejects_foreign_data),
  };
  return cmocka_run_group_tests(tests, NULL, NULL);
}
