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

static DiagRing s_ring;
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

void diag_log(const DiagCode code, const uint8_t detail, const uint16_t value){
  diag_ring_push(&s_ring, (DiagEvent) {
    .time = (uint32_t) time(NULL),
    .code = code,
    .detail = detail,
    .value = value
  });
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
