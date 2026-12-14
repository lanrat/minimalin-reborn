// Weather diagnostics, for `make diag` builds only (window.DIAGNOSTICS, set in
// build_config.js). The phone logs every step of a weather update, merges in
// the watch's own log (src/c/diag.c), and Settings opens a report of both
// instead of the settings page. In every other build each function here does
// nothing, so released builds behave exactly as before.
//
// No location is ever recorded: only whether a fix worked, its accuracy and age.

var ENABLED = typeof window !== 'undefined' && window.DIAGNOSTICS === true;

var PHONE_KEY = 'diag_phone_log';
var WATCH_KEY = 'diag_watch_log';
var CLOCK_KEY = 'diag_watch_clock_offset_ms';
var LOCATION_TIME_KEY = 'diag_last_location_time';
var MAX_PHONE_EVENTS = 300;
var MAX_WATCH_EVENTS = 300;
var MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;
var WATCH_LOG_WAIT_MS = 3000;

// AppMessageResult (pebble.h) values the watch reports.
var RESULTS = {
  0: 'OK', 2: 'SEND_TIMEOUT: the phone did not answer', 4: 'SEND_REJECTED: the phone refused it',
  8: 'NOT_CONNECTED: no Bluetooth link', 16: 'APP_NOT_RUNNING: the phone app is not running this watchface\'s JS',
  32: 'INVALID_ARGS', 64: 'BUSY', 128: 'BUFFER_OVERFLOW', 512: 'ALREADY_RELEASED',
  1024: 'CALLBACK_ALREADY_REGISTERED', 2048: 'CALLBACK_NOT_REGISTERED', 4096: 'OUT_OF_MEMORY',
  8192: 'CLOSED', 16384: 'INTERNAL_ERROR', 32768: 'INVALID_STATE'
};
var result = function(v) { return RESULTS[v] || ('result ' + v); };

// DiagCode (src/c/diag_ring.h): keep the numbers in step.
var WATCH_EVENTS = {
  1: function() { return 'watchface started'; },
  2: function() { return 'Bluetooth connected'; },
  3: function() { return 'Bluetooth disconnected'; },
  4: function() { return 'phone JS ready received'; },
  5: function(d, v) { return 'weather request #' + v + ' sent'; },
  6: function(d, v) { return 'weather request not sent: outbox busy (' + result(v) + ')'; },
  7: function(d, v) { return 'weather request not sent: ' + result(v); },
  8: function(d, v) { return 'weather request #' + v + ' delivered to the phone'; },
  9: function(d, v) { return 'weather request #' + d + ' (low byte) not delivered: ' + result(v); },
  10: function(d) { return 'weather received' + (d ? ' (with low/high)' : ''); },
  11: function(d, v) { return 'phone reported a failed update (code ' + v + ')'; },
  12: function(d, v) { return 'incoming message dropped: ' + result(v); },
  13: function() { return 'weather now dimmed (overdue)'; },
  14: function(d, v) { return v ? 'weather now hidden (over 2 hours old)' : 'no weather to show'; },
  15: function() { return 'settings received'; },
  16: function(d, v) { return 'log upload to the phone failed: ' + result(v); }
};

var LOCATION_ERRORS = { 1: 'PERMISSION_DENIED', 2: 'POSITION_UNAVAILABLE', 3: 'TIMEOUT' };

var PHONE_EVENTS = {
  js_start: function(d) { return 'phone JS started (watch ' + d.platform + ', firmware ' + d.firmware + ')'; },
  request: function(d) { return 'weather request' + (d.number ? ' #' + d.number : '') + ' received from the watch'; },
  update: function(d) { return 'weather update started (' + d.reason + ')'; },
  update_skipped: function(d) { return 'weather update not started (' + d.reason + '): one is already running'; },
  location_ok: function(d) {
    return 'location OK (accuracy ' + d.accuracy + ' m' + (typeof d.ageSec === 'number' ? ', fix ' + d.ageSec + ' s old' : '') + ')';
  },
  location_error: function(d) {
    return 'location failed: ' + (LOCATION_ERRORS[d.code] || ('code ' + d.code)) + (d.message ? ' (' + d.message + ')' : '');
  },
  location_saved: function(d) {
    return 'using the saved location' + (d.ageMin !== null ? ' (' + d.ageMin + ' min old)' : '');
  },
  location_none: function() { return 'no saved location to fall back on'; },
  fetch_ok: function(d) { return 'weather fetched (' + d.ms + ' ms)'; },
  fetch_http_error: function(d) { return 'weather service error: HTTP ' + d.status + ' (' + d.ms + ' ms)'; },
  fetch_network_error: function(d) {
    return 'network error after ' + d.ms + ' ms (no connection, or the phone app blocked the request)';
  },
  fetch_timeout: function() { return 'weather request timed out'; },
  fetch_bad_response: function(d) { return 'weather service sent an unreadable reply (' + d.message + ')'; },
  sending: function(d) { return 'sending ' + d.what + ' to the watch (#' + d.id + ')'; },
  delivered: function(d) { return d.what + ' delivered to the watch' + (d.id ? ' (#' + d.id + ')' : ''); },
  send_retry: function(d) { return d.what + ' not delivered, retrying (' + d.left + ' left)' + (d.id ? ' (#' + d.id + ')' : ''); },
  send_failed: function(d) { return d.what + ' not delivered, gave up' + (d.id ? ' (#' + d.id + ')' : ''); },
  received: function(d) { return 'message from the watch: ' + d.keys; },
  settings_opened: function() { return 'diagnostics report opened'; },
  watch_log: function(d) { return 'watch log received (' + d.added + ' new events)'; },
  watch_log_timeout: function() { return 'watch log not received in time (nothing from the watch)'; },
  cleared: function() { return 'log cleared'; }
};

var load = function(key) {
  try {
    var value = JSON.parse(localStorage.getItem(key));
    return Array.isArray(value) ? value : [];
  } catch (e) {
    return [];
  }
};

var save = function(key, events, max) {
  var cutoff = Date.now() - MAX_AGE_MS;
  events = events.filter(function(e) { return e.t >= cutoff; });
  if (events.length > max) events = events.slice(events.length - max);
  try {
    localStorage.setItem(key, JSON.stringify(events));
  } catch (e) {}
};

var log = function(name, data) {
  if (!ENABLED) return;
  var events = load(PHONE_KEY);
  events.push({ t: Date.now(), e: name, d: data || {} });
  save(PHONE_KEY, events, MAX_PHONE_EVENTS);
};

// What a message to the watch was, for the log.
var describe = function(dict) {
  if ('AppKeyWeatherTemperature' in dict) return 'weather';
  if ('AppKeyWeatherFailed' in dict) return 'failure report';
  if ('AppKeyJsReady' in dict) return 'ready message';
  if ('AppKeyConfig' in dict) return 'settings';
  if ('AppKeyDiagRequest' in dict) return 'log request';
  return 'message';
};

var sendCounter = 0;

// Every message to the watch is logged with a number, and so is its outcome:
// a send that never hears back either way shows up as one with no outcome.
var sending = function(dict) {
  if (!ENABLED) return 0;
  sendCounter++;
  log('sending', { what: describe(dict), id: sendCounter });
  return sendCounter;
};

var delivered = function(dict, id) {
  log('delivered', { what: describe(dict), id: id });
};

var notDelivered = function(dict, retriesLeft, id) {
  log(retriesLeft > 0 ? 'send_retry' : 'send_failed', { what: describe(dict), left: retriesLeft, id: id });
};

// Every message from the watch, whatever it holds, so messages that arrive
// but aren't recognised still show up.
var received = function(dict) {
  if (!ENABLED) return;
  var keys = Object.keys(dict || {});
  log('received', { keys: keys.length ? keys.join(', ') : '(empty)' });
};

var locationSaved = function() {
  if (!ENABLED) return;
  try { localStorage.setItem(LOCATION_TIME_KEY, String(Date.now())); } catch (e) {}
};

var savedLocationAgeMin = function() {
  var t = Number(localStorage.getItem(LOCATION_TIME_KEY));
  return t ? Math.round((Date.now() - t) / 60000) : null;
};

var u16 = function(b, i) { return b[i] | (b[i + 1] << 8); };
var u32 = function(b, i) { return (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0; };

// The watch sends its stored ring (DiagRing in src/c/diag_ring.h): a 6-byte
// header (version, reserved, head, count) then fixed-size events, all
// little-endian: time u32, code u8, detail u8, value u16, and from version 2
// a u16 count of identical events folded in. Returns them oldest first.
var decodeRing = function(bytes) {
  if (!bytes || bytes.length < 6) return [];
  var size = { 1: 8, 2: 10 }[bytes[0]];
  if (!size) return [];
  var capacity = Math.floor((bytes.length - 6) / size);
  var head = u16(bytes, 2), count = u16(bytes, 4);
  if (head >= capacity || count > capacity) return [];
  var events = [];
  for (var i = 0; i < count; i++) {
    var at = 6 + ((head - count + i + capacity) % capacity) * size;
    events.push({ t: u32(bytes, at) * 1000, c: bytes[at + 4], d: bytes[at + 5], v: u16(bytes, at + 6),
                  r: size >= 10 ? u16(bytes, at + 8) : 0 });
  }
  return events;
};

var pendingWatchLog = null;

// Merge the watch's log into the phone's copy, which keeps it once the watch's
// ring has moved on. watchNowSec is the watch's clock when it sent the log.
var mergeWatchLog = function(bytes, watchNowSec) {
  if (!ENABLED) return;
  if (watchNowSec) {
    try { localStorage.setItem(CLOCK_KEY, String(Date.now() - watchNowSec * 1000)); } catch (e) {}
  }
  var stored = load(WATCH_KEY);
  var seen = {};
  var index = {};
  stored.forEach(function(e, i) { index[[e.t, e.c, e.d, e.v].join()] = i; });
  var added = 0;
  decodeRing(bytes).forEach(function(e) {
    var key = [e.t, e.c, e.d, e.v].join();
    if (index[key] === undefined) {
      index[key] = stored.length;
      stored.push(e);
      added++;
    } else {
      // The same event, its repeat count may have grown since.
      stored[index[key]].r = Math.max(stored[index[key]].r || 0, e.r || 0);
    }
  });
  stored.sort(function(a, b) { return a.t - b.t; });
  save(WATCH_KEY, stored, MAX_WATCH_EVENTS);
  log('watch_log', { added: added });
  if (pendingWatchLog) {
    var callback = pendingWatchLog;
    pendingWatchLog = null;
    callback();
  }
};

// Ask the watch for its log; then (on the reply, or after a few seconds
// without one) call done.
var fetchWatchLog = function(sendMessage, done) {
  var waiting = done || function() {};
  pendingWatchLog = waiting;
  sendMessage({ 'AppKeyDiagRequest': 1 });
  setTimeout(function() {
    if (pendingWatchLog === waiting) {
      pendingWatchLog = null;
      log('watch_log_timeout');
      waiting();
    }
  }, WATCH_LOG_WAIT_MS);
};

var clear = function() {
  try {
    localStorage.removeItem(PHONE_KEY);
    localStorage.removeItem(WATCH_KEY);
  } catch (e) {}
  log('cleared');
};

var pad = function(n) { return (n < 10 ? '0' : '') + n; };
var stamp = function(ms) {
  var d = new Date(ms);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' +
    pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
};
var ago = function(ms) {
  if (ms === null) return 'never (in this log)';
  var min = Math.round((Date.now() - ms) / 60000);
  return stamp(ms) + ' (' + (min < 120 ? min + ' min' : Math.round(min / 60) + ' h') + ' ago)';
};

// Both logs as one timeline, oldest first, watch times moved onto the phone's
// clock.
var timeline = function() {
  var offset = Number(localStorage.getItem(CLOCK_KEY)) || 0;
  var lines = [];
  load(PHONE_KEY).forEach(function(e) {
    var text = PHONE_EVENTS[e.e] ? PHONE_EVENTS[e.e](e.d || {}) : e.e;
    lines.push({ t: e.t, who: 'phone', text: text, kind: e.e, data: e.d || {} });
  });
  load(WATCH_KEY).forEach(function(e) {
    var text = WATCH_EVENTS[e.c] ? WATCH_EVENTS[e.c](e.d, e.v) : 'event ' + e.c + ' (' + e.d + ', ' + e.v + ')';
    if (e.r) text += ' (' + (e.r + 1) + ' times)';
    lines.push({ t: e.t + offset, who: 'watch', text: text, code: e.c, d: e.d, v: e.v, r: e.r || 0 });
  });
  lines.sort(function(a, b) { return a.t - b.t; });
  return { lines: lines, offset: offset };
};

var summary = function(lines, offset) {
  var since = Date.now() - 24 * 60 * 60 * 1000;
  var recent = lines.filter(function(l) { return l.t >= since; });
  var lastOf = function(test) {
    for (var i = lines.length - 1; i >= 0; i--) if (test(lines[i])) return lines[i].t;
    return null;
  };
  var count = function(test) {
    return recent.filter(test).reduce(function(n, l) { return n + 1 + (l.r || 0); }, 0);
  };
  var tally = function(test, label) {
    var by = {};
    recent.filter(test).forEach(function(l) { var k = label(l); by[k] = (by[k] || 0) + 1; });
    return Object.keys(by).map(function(k) { return by[k] + ' x ' + k; });
  };
  var watch = function(code) { return function(l) { return l.who === 'watch' && l.code === code; }; };
  var phone = function(kind) { return function(l) { return l.who === 'phone' && l.kind === kind; }; };

  // Requests the watch sent (numbered) that the phone never logged receiving.
  var received = {};
  recent.filter(phone('request')).forEach(function(l) { received[l.data.number] = true; });
  var lost = recent.filter(watch(5)).filter(function(l) { return !received[l.v]; }).length;

  // Lookups the phone started that a JS restart cut off before they finished.
  var interrupted = 0, open = false;
  lines.filter(function(l) { return l.who === 'phone'; }).forEach(function(l) {
    if (l.kind === 'update') open = true;
    else if (/^(fetch_|location_none)/.test(l.kind)) open = false;
    else if (l.kind === 'js_start' && open) { interrupted++; open = false; }
  });
  // Sends to the watch with no outcome at all (older than a minute).
  var outcome = {};
  lines.filter(function(l) { return l.who === 'phone' && l.data && l.data.id && l.kind !== 'sending'; })
       .forEach(function(l) { outcome[l.data.id] = true; });
  var unanswered = recent.filter(phone('sending')).filter(function(l) {
    return !outcome[l.data.id] && l.t < Date.now() - 60000;
  }).length;
  var lastWatchLog = lastOf(phone('watch_log'));

  var out = [
    'Last weather shown on the watch: ' + ago(lastOf(watch(10))),
    '  (as of the watch log last received: ' + ago(lastWatchLog) + ')',
    'Last weather fetched by the phone: ' + ago(lastOf(phone('fetch_ok'))),
    'Last weather delivered to the watch: ' + ago(lastOf(function(l) {
      return l.who === 'phone' && l.kind === 'delivered' && l.data.what === 'weather';
    })),
    '',
    'Last 24 hours:',
    '  watch: ' + count(watch(5)) + ' requests sent, ' + count(watch(8)) + ' delivered, ' +
      count(watch(10)) + ' weather received, ' + count(watch(3)) + ' Bluetooth disconnects, ' +
      count(watch(1)) + ' watchface starts',
    '  phone: ' + count(phone('request')) + ' requests received, ' + count(phone('fetch_ok')) +
      ' fetched, ' + count(phone('js_start')) + ' JS starts',
    '  requests sent by the watch but never logged by the phone: ' + lost,
    '  weather lookups cut off by a phone JS restart: ' + interrupted,
    '  messages to the watch with no answer either way: ' + unanswered,
    '  messages received from the watch: ' + count(phone('received'))
  ];
  var reasons = tally(phone('update'), function(l) { return l.data.reason; });
  out.push('  weather updates started, by reason:' + (reasons.length ? '' : ' none'));
  reasons.forEach(function(r) { out.push('    ' + r); });
  var failures = [].concat(
    tally(watch(9), function(l) { return 'watch request not delivered: ' + result(l.v); }),
    tally(function(l) { return l.who === 'watch' && (l.code === 6 || l.code === 7); },
          function(l) { return 'watch request not sent: ' + result(l.v); }),
    tally(phone('location_error'), function(l) { return l.text; }),
    tally(phone('location_saved'), function() { return 'saved location used'; }),
    tally(phone('fetch_http_error'), function(l) { return 'weather service error: HTTP ' + l.data.status; }),
    tally(phone('fetch_network_error'), function() { return 'network error'; }),
    tally(phone('fetch_timeout'), function() { return 'weather request timed out'; }),
    tally(phone('fetch_bad_response'), function() { return 'unreadable weather reply'; }),
    tally(phone('send_failed'), function(l) { return l.text; })
  );
  out.push('  problems:' + (failures.length ? '' : ' none'));
  failures.forEach(function(f) { out.push('    ' + f); });
  // offset = phone clock - watch clock.
  if (Math.abs(offset) > 5000) {
    out.push('', 'Note: the watch clock is ' + Math.round(Math.abs(offset) / 1000) + ' s ' +
      (offset > 0 ? 'behind' : 'ahead of') + ' the phone; watch times are adjusted to the phone\'s.');
  }
  return out;
};

var reportText = function(header) {
  var t = timeline();
  var text = header.concat([''], summary(t.lines, t.offset), ['', 'Timeline (oldest first):']);
  t.lines.forEach(function(l) { text.push(stamp(l.t) + '  ' + (l.who === 'watch' ? 'W' : 'P') + '  ' + l.text); });
  return text.join('\n');
};

var escapeHtml = function(s) {
  return String(s).replace(/[&<>"']/g, function(c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
};

// A self-contained page (a data: URL), so nothing here depends on, or changes,
// the public settings page. settingsUrl opens the normal settings.
var reportPage = function(settingsUrl, header) {
  var text = reportText(header);
  var t = timeline();
  var rows = t.lines.slice().reverse().slice(0, 150).map(function(l) {
    return '<tr class="' + l.who + '"><td>' + escapeHtml(stamp(l.t).slice(5)) + '</td><td>' +
      (l.who === 'watch' ? 'W' : 'P') + '</td><td>' + escapeHtml(l.text) + '</td></tr>';
  }).join('');
  var close = 'pebblejs://close#';
  var clearUrl = close + encodeURIComponent(JSON.stringify({ diag_action: 'clear' }));
  var html = '<!DOCTYPE html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>Weather diagnostics</title><style>' +
    'body{font-family:sans-serif;margin:12px;font-size:14px}h1{font-size:18px}' +
    'pre{white-space:pre-wrap;background:#f2f2f2;padding:8px;font-size:12px}' +
    'table{border-collapse:collapse;width:100%;font-size:12px}td{padding:3px 4px;vertical-align:top;border-bottom:1px solid #ddd}' +
    'tr.watch td:nth-child(2){color:#06c}tr.phone td:nth-child(2){color:#c60}' +
    'textarea{width:100%;height:120px;font-size:11px}' +
    'a.b{display:inline-block;margin:4px 6px 4px 0;padding:8px 12px;background:#ff4700;color:#fff;text-decoration:none;border-radius:4px}' +
    'a.b.alt{background:#777}</style></head><body>' +
    '<h1>Weather diagnostics</h1>' +
    '<p><a class="b" href="#" id="copy">Copy report</a><a class="b alt" href="' + escapeHtml(settingsUrl) + '">Watchface settings</a>' +
    '<a class="b alt" href="' + escapeHtml(close) + '">Close</a></p>' +
    '<pre>' + escapeHtml(summary(t.lines, t.offset).join('\n')) + '</pre>' +
    '<h2 style="font-size:15px">Newest first (W = watch, P = phone)</h2><table>' + rows + '</table>' +
    '<h2 style="font-size:15px">Full report</h2><textarea id="report" readonly>' + escapeHtml(text) + '</textarea>' +
    '<p><a class="b alt" href="' + escapeHtml(clearUrl) + '" onclick="return confirm(\'Clear the phone and watch logs?\')">Clear log</a></p>' +
    '<script>document.getElementById("copy").onclick=function(){var r=document.getElementById("report");' +
    'var done=function(){document.getElementById("copy").textContent="Copied";};' +
    'if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(r.value).then(done,function(){r.select();document.execCommand("copy");done();});}' +
    'else{r.select();document.execCommand("copy");done();}return false;};</script>' +
    '</body></html>';
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
};

module.exports = {
  enabled: ENABLED,
  log: log,
  sending: sending,
  delivered: delivered,
  notDelivered: notDelivered,
  received: received,
  locationSaved: locationSaved,
  savedLocationAgeMin: savedLocationAgeMin,
  mergeWatchLog: mergeWatchLog,
  fetchWatchLog: fetchWatchLog,
  clear: clear,
  reportText: reportText,
  reportPage: reportPage,
  decodeRing: decodeRing
};
