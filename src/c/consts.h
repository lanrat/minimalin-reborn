#pragma once

#include <pebble.h>


#define NOW 0

// How long a weather reading stays on screen without a newer one (seconds).
#define WEATHER_STALE_LIMIT (2 * 60 * 60)
// How long past its refresh time a reading is still shown at full strength
// (seconds), leaving time for the refresh itself; after that it is dimmed.
#define WEATHER_DIM_GRACE (5 * 60)
// First retry delay after an unanswered weather request (seconds); it doubles
// on each further one, up to the refresh rate.
#define WEATHER_RETRY_MIN 60
// Retries are checked once a minute; one due within this many seconds of a
// check goes out on that check rather than the next.
#define WEATHER_RETRY_SLACK 15

#ifdef PBL_PLATFORM_EMERY
#define RAINBOW_HAND_OFFSET_X 5
#define RAINBOW_HAND_OFFSET_Y 81
#define TIME_CONFLICT_PERP 20
#define TIME_CONFLICT_INSET 16
#define TICK_WIDTH 2
#define HOUR_HAND_WIDTH 8
#define MINUTE_HAND_WIDTH 8
#define CENTER_CIRCLE_RADIUS 7
#define MINUTE_HAND_RADIUS 78
#define HOUR_HAND_RADIUS 58
static GPoint ticks_points[12][2] = {
  {{100, 0}, {100, 10}},
  {{167, 0}, {163, 10}},
  {{200, 57}, {190, 62}},
  {{200, 114}, {190, 114}},
  {{200, 171}, {190, 166}},
  {{167, 228}, {163, 219}},
  {{100, 228}, {100, 219}},
  {{33, 228}, {38, 219}},
  {{0, 171}, {10, 166}},
  {{0, 114}, {10, 114}},
  {{0, 57}, {10, 62}},
  {{33, 0}, {38, 10}}
};
static GPoint time_points[12] = {
  {100, 21},
  {156, 21},
  {177, 65},
  {177, 112},
  {177, 160},
  {156, 198},
  {100, 198},
  {44, 198},
  {23, 160},
  {23, 112},
  {23, 65},
  {44, 21}
};
#elif defined(PBL_PLATFORM_GABBRO)
#define RAINBOW_HAND_OFFSET_X 7
#define RAINBOW_HAND_OFFSET_Y 78
#define TIME_CONFLICT_PERP 23
#define TIME_CONFLICT_INSET 17
#define TICK_WIDTH 2
#define HOUR_HAND_WIDTH 8
#define MINUTE_HAND_WIDTH 8
#define CENTER_CIRCLE_RADIUS 7
#define MINUTE_HAND_RADIUS 75
#define HOUR_HAND_RADIUS 56
static GPoint ticks_points[12][2] = {
  {{130, 0}  , {130, 9}  },
  {{195, 17} , {191, 25} },
  {{243, 65} , {235, 70} },
  {{260, 130}, {251, 130}},
  {{243, 195}, {235, 190}},
  {{195, 243}, {191, 235}},
  {{130, 260}, {130, 251}},
  {{65,  243}, {70,  235}},
  {{17,  195}, {25,  190}},
  {{0,   130}, {9,   130}},
  {{17,  65} , {25,  70} },
  {{65,  17} , {70,  25} }
};
static GPoint time_points[12] = {
  {130, 25} ,
  {179, 40} ,
  {217, 72} ,
  {233, 124},
  {214, 179},
  {179, 211},
  {130, 230},
  {78,  212},
  {42,  179},
  {26,  126},
  {43,  75} ,
  {78,  40} ,
};
#elif PBL_ROUND
#define RAINBOW_HAND_OFFSET_X 5
#define RAINBOW_HAND_OFFSET_Y 55
#define TIME_CONFLICT_PERP 16
#define TIME_CONFLICT_INSET 12
#define TICK_WIDTH 2
#define HOUR_HAND_WIDTH 6
#define MINUTE_HAND_WIDTH 6
#define CENTER_CIRCLE_RADIUS 5
#define MINUTE_HAND_RADIUS 52
#define HOUR_HAND_RADIUS 39
static GPoint ticks_points[12][2] = {
  {{90, 0}  , {90, 6}  },
  {{135,12} , {132,18}  },
  {{168,45} , {162,48} },
  {{180,90} , {174,90} },
  {{168,135}, {162,132}},
  {{135,168}, {132,162}},
  {{90, 180}, {90, 174}},
  {{45, 168}, {48, 162}},
  {{12, 135}, {18, 132}},
  {{0,  90} , {6,  90} },
  {{12, 45} , {18, 48} },
  {{45, 12} , {48, 18}  }
};
static GPoint time_points[12] = {
  {90,  17} ,
  {124, 28} ,
  {150, 50} ,
  {161, 86} ,
  {148, 124},
  {124, 146},
  {90,  159},
  {54,  147},
  {29,  124},
  {18,  87} ,
  {30,  52} ,
  {54,  28} ,
};
#else
#define RAINBOW_HAND_OFFSET_X 5
#define RAINBOW_HAND_OFFSET_Y 55
#define TIME_CONFLICT_PERP 16
#define TIME_CONFLICT_INSET 12
#define TICK_WIDTH 2
#define HOUR_HAND_WIDTH 6
#define MINUTE_HAND_WIDTH 6
#define CENTER_CIRCLE_RADIUS 5
#define MINUTE_HAND_RADIUS 52
#define HOUR_HAND_RADIUS 39
static GPoint ticks_points[12][2] = {
  {{72, 0}  , {72, 7}  },
  {{120,0}  , {117,7}  },
  {{144,42} , {137,46} },
  {{144,84} , {137,84} },
  {{144,126}, {137,122}},
  {{120,168}, {117,161}},
  {{72, 168}, {72, 161}},
  {{24, 168}, {27, 161}},
  {{0,  126}, {7,  122}},
  {{0,  84} , {7,  84} },
  {{0,  42} , {7,  46} },
  {{24, 0}  , {27, 7}  }
};
static GPoint time_points[12] = {
  {72,  15} ,
  {112, 15} ,
  {126, 47} ,
  {126, 82},
  {126, 117},
  {112, 145} ,
  {72,  145},
  {32,  145},
  {18,  117},
  {18,  82} ,
  {18,  47} ,
  {32,  15} ,
};
#endif
