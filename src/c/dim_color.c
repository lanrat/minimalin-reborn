#include "dim_color.h"

bool dim_color_argb8(const uint8_t text, const uint8_t background, uint8_t * out){
  uint8_t result = text & 0xC0;  // keep the text's alpha
  bool changed = false;
  for(int shift = 4; shift >= 0; shift -= 2){
    int channel = (text >> shift) & 0x3;
    const int target = (background >> shift) & 0x3;
    const int distance = target > channel ? target - channel : channel - target;
    // Half the way, rounded up, but always at least one level short of the
    // background: 3 levels apart moves 2, 2 moves 1, 1 can't move.
    int step = (distance + 1) / 2;
    if(step > distance - 1){
      step = distance - 1;
    }
    if(step > 0){
      channel += target > channel ? step : -step;
      changed = true;
    }
    result |= (uint8_t) (channel << shift);
  }
  if(changed){
    *out = result;
  }
  return changed;
}
