#include "diag.h"

#ifdef DIAGNOSTICS

// The ring is stored across consecutive persist keys, each holding at most
// PERSIST_DATA_MAX_LENGTH bytes. Well clear of the config and weather keys.
#define DIAG_PERSIST_KEY_FIRST 10
// Persist writes wear flash, so events are saved every few, except those that
// tend to come right before trouble, which are saved at once.
#define DIAG_FLUSH_EVERY 4
#define DIAG_UPLOAD_ATTEMPTS 5
#define DIAG_UPLOAD_RETRY_MS 1000
#define DIAG_OVERLAY_MS 8000
#define DIAG_OVERLAY_LINES 9

static DiagRing s_ring;
static Layer * s_overlay;
static AppTimer * s_overlay_timer;
static char s_overlay_text[48 + DIAG_OVERLAY_LINES * 32];
static uint8_t s_unflushed;
static AppTimer * s_upload_timer;
static int s_upload_attempts;

static void diag_flush(void){
  const uint8_t * bytes = (const uint8_t *) &s_ring;
  size_t left = sizeof(s_ring);
  uint32_t key = DIAG_PERSIST_KEY_FIRST;
  while(left > 0){
    const size_t n = left > PERSIST_DATA_MAX_LENGTH ? PERSIST_DATA_MAX_LENGTH : left;
    persist_write_data(key++, bytes, n);
    bytes += n;
    left -= n;
  }
  s_unflushed = 0;
}

static void diag_load(void){
  uint8_t * bytes = (uint8_t *) &s_ring;
  size_t left = sizeof(s_ring);
  uint32_t key = DIAG_PERSIST_KEY_FIRST;
  bool complete = true;
  while(left > 0){
    const size_t n = left > PERSIST_DATA_MAX_LENGTH ? PERSIST_DATA_MAX_LENGTH : left;
    if(persist_read_data(key++, bytes, n) != (int) n){
      complete = false;
      break;
    }
    bytes += n;
    left -= n;
  }
  if(!complete || !diag_ring_valid(&s_ring)){
    diag_ring_init(&s_ring);
  }
}

// Short names for AppMessageResult values, for the watch's small screen.
static const char * result_name(const uint16_t result){
  switch(result){
    case APP_MSG_OK: return "OK";
    case APP_MSG_SEND_TIMEOUT: return "TIMEOUT";
    case APP_MSG_SEND_REJECTED: return "REJECTED";
    case APP_MSG_NOT_CONNECTED: return "NOCONN";
    case APP_MSG_APP_NOT_RUNNING: return "NOTRUN";
    case APP_MSG_BUSY: return "BUSY";
    case APP_MSG_BUFFER_OVERFLOW: return "OVERFLOW";
    case APP_MSG_OUT_OF_MEMORY: return "NOMEM";
    case APP_MSG_CLOSED: return "CLOSED";
    default: return "ERR";
  }
}

// One event as a short line ("req#3 FAIL NOTRUN"), for the overlay and logs.
static void describe(const DiagEvent * e, char * out, const size_t size){
  switch(e->code){
    case DiagAppStart: snprintf(out, size, "start"); break;
    case DiagBtConnected: snprintf(out, size, "BT on"); break;
    case DiagBtDisconnected: snprintf(out, size, "BT OFF"); break;
    case DiagJsReady: snprintf(out, size, "JS ready"); break;
    case DiagRequestSent: snprintf(out, size, "req#%u sent", e->value); break;
    case DiagRequestBusy: snprintf(out, size, "req busy %s", result_name(e->value)); break;
    case DiagRequestSendError: snprintf(out, size, "req err %s", result_name(e->value)); break;
    case DiagRequestAcked: snprintf(out, size, "req#%u ok", e->value); break;
    case DiagRequestFailed: snprintf(out, size, "req#%u FAIL %s", e->detail, result_name(e->value)); break;
    case DiagWeatherReceived: snprintf(out, size, "weather in"); break;
    case DiagWeatherFailReply: snprintf(out, size, "phone fail %u", e->value); break;
    case DiagInboxDropped: snprintf(out, size, "in drop %s", result_name(e->value)); break;
    case DiagWeatherDimmed: snprintf(out, size, "dimmed"); break;
    case DiagWeatherHidden: snprintf(out, size, e->value ? "hidden" : "no weather"); break;
    case DiagConfigReceived: snprintf(out, size, "settings"); break;
    case DiagUploadFailed: snprintf(out, size, "log FAIL %s", result_name(e->value)); break;
    default: snprintf(out, size, "code %u", e->code); break;
  }
  if(e->repeats){
    const size_t len = strlen(out);
    snprintf(out + len, size - len, " x%u", e->repeats + 1);
  }
}

void diag_log(const DiagCode code, const uint8_t detail, const uint16_t value){
  diag_ring_push(&s_ring, (DiagEvent) {
    .time = (uint32_t) time(NULL),
    .code = code,
    .detail = detail,
    .value = value
  });
  // For `pebble logs`, when a computer is at hand.
  char line[32];
  describe(diag_ring_newest(&s_ring, 0), line, sizeof(line));
  APP_LOG(APP_LOG_LEVEL_INFO, "diag: %s", line);
  const bool urgent = code == DiagAppStart || code == DiagBtDisconnected || code == DiagWeatherHidden;
  if(urgent || ++s_unflushed >= DIAG_FLUSH_EVERY){
    diag_flush();
  }
}

// The whole ring as stored (the phone puts it in order from head and count),
// with the watch's clock so the phone can line it up with its own.
static void diag_upload(void * context){
  s_upload_timer = NULL;
  DictionaryIterator * iter;
  AppMessageResult result = app_message_outbox_begin(&iter);
  if(result == APP_MSG_OK){
    dict_write_data(iter, DIAG_APP_KEY_LOG, (const uint8_t *) &s_ring, sizeof(s_ring));
    dict_write_int32(iter, DIAG_APP_KEY_REQUEST, (int32_t) time(NULL));
    result = app_message_outbox_send();
    if(result == APP_MSG_OK){
      return;
    }
  }
  // Usually the outbox is busy with a weather request: try again shortly.
  if(++s_upload_attempts < DIAG_UPLOAD_ATTEMPTS){
    s_upload_timer = app_timer_register(DIAG_UPLOAD_RETRY_MS, diag_upload, NULL);
  }else{
    diag_log(DiagUploadFailed, 0, (uint16_t) result);
  }
}

void diag_request(const int32_t action){
  if(action == DIAG_ACTION_CLEAR){
    diag_ring_init(&s_ring);
    diag_flush();
    return;
  }
  s_upload_attempts = 0;
  if(!s_upload_timer){
    // Not from inside the inbox handler: the outbox may still be in use.
    s_upload_timer = app_timer_register(50, diag_upload, NULL);
  }
}

bool diag_is_upload(DictionaryIterator * iter){
  return dict_find(iter, DIAG_APP_KEY_LOG) != NULL;
}

static void overlay_update(Layer * layer, GContext * ctx){
  const GRect bounds = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, GColorBlack);
  graphics_fill_rect(ctx, bounds, 0, GCornerNone);
  // Clear of the curve on round screens.
  const GRect text = grect_inset(bounds, GEdgeInsets(PBL_IF_ROUND_ELSE(bounds.size.h / 8, 4),
                                                     PBL_IF_ROUND_ELSE(bounds.size.w / 8, 4)));
  graphics_context_set_text_color(ctx, GColorWhite);
  graphics_draw_text(ctx, s_overlay_text, fonts_get_system_font(FONT_KEY_GOTHIC_14), text,
                     GTextOverflowModeTrailingEllipsis, PBL_IF_ROUND_ELSE(GTextAlignmentCenter, GTextAlignmentLeft), NULL);
}

static void overlay_hide(void * context){
  s_overlay_timer = NULL;
  layer_set_hidden(s_overlay, true);
}

void diag_overlay_hide(void){
  if(s_overlay_timer){
    app_timer_cancel(s_overlay_timer);
  }
  if(s_overlay){
    overlay_hide(NULL);
  }
}

bool diag_overlay_visible(void){
  return s_overlay && !layer_get_hidden(s_overlay);
}

void diag_overlay_create(Layer * parent){
  s_overlay = layer_create(layer_get_bounds(parent));
  layer_set_update_proc(s_overlay, overlay_update);
  layer_set_hidden(s_overlay, true);
  layer_add_child(parent, s_overlay);
}

void diag_overlay_destroy(void){
  if(s_overlay_timer){
    app_timer_cancel(s_overlay_timer);
    s_overlay_timer = NULL;
  }
  if(s_overlay){
    layer_destroy(s_overlay);
    s_overlay = NULL;
  }
}

// Newest first, each line "HH:MM what", under the caller's status line.
void diag_overlay_show(const char * status){
  if(!s_overlay){
    return;
  }
  size_t len = snprintf(s_overlay_text, sizeof(s_overlay_text), "%s\n", status);
  for(uint16_t age = 0; age < DIAG_OVERLAY_LINES && len < sizeof(s_overlay_text); age++){
    const DiagEvent * const e = diag_ring_newest(&s_ring, age);
    if(!e){
      break;
    }
    const time_t when = e->time;
    const struct tm * const t = localtime(&when);
    char what[32];
    describe(e, what, sizeof(what));
    len += snprintf(s_overlay_text + len, sizeof(s_overlay_text) - len, "%02d:%02d %s\n", t->tm_hour, t->tm_min, what);
  }
  layer_set_hidden(s_overlay, false);
  layer_mark_dirty(s_overlay);
  if(s_overlay_timer){
    app_timer_reschedule(s_overlay_timer, DIAG_OVERLAY_MS);
  }else{
    s_overlay_timer = app_timer_register(DIAG_OVERLAY_MS, overlay_hide, NULL);
  }
}

void diag_init(void){
  diag_load();
  diag_log(DiagAppStart, 0, 0);
}

void diag_deinit(void){
  if(s_upload_timer){
    app_timer_cancel(s_upload_timer);
    s_upload_timer = NULL;
  }
  diag_flush();
}

#endif
