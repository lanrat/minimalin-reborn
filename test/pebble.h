#include <sys/types.h>
#include <string.h>
#include <stdint.h>


typedef enum { false, true } bool;
// Values as in the SDK's pebble.h: every status code is negative.
typedef enum { E_ERROR = -1, E_INTERNAL = -3, E_DOES_NOT_EXIST = -9 } StatusCode;

typedef struct {
  int hex;
} GColor;

GColor GColorFromHEX(const int hex);
int persist_write_data(const uint32_t key, const void * data, const size_t size);
bool persist_exists(const uint32_t key);
int persist_read_data(const uint32_t key, void * buffer, const size_t buffer_size);
