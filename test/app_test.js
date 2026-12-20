// Host-side tests for the PebbleKit JS weather path: drives src/pkjs/app.js
// with fake Pebble, geolocation, XHR and localStorage. Run by `make test`.
// Usage: node test/app_test.js src/pkjs/app.js
var fs = require('fs'), vm = require('vm'), assert = require('assert'), path = require('path');
var src = fs.readFileSync(process.argv[2], 'utf8');
var srcDir = path.dirname(process.argv[2]);
function eq(a, b) { assert.strictEqual(JSON.stringify(a), JSON.stringify(b)); }
function run(opts) {
  var sent = [], listeners = {}, xhrs = [], timers = [], intervals = [], opened = [], store = Object.assign({}, opts.store || {});
  var ctx = {
    console: console, JSON: JSON, Math: Math, isNaN: isNaN, Error: Error, Object: Object, Array: Array,
    Date: opts.Date || Date, Number: Number, String: String, encodeURIComponent: encodeURIComponent,
    setTimeout: function(fn) { timers.push(fn); return timers.length; },
    clearTimeout: function() {},
    setInterval: function(fn) { intervals.push(fn); return intervals.length; },
    localStorage: { getItem: function(k) { return k in store ? store[k] : null; }, setItem: function(k, v) { store[k] = String(v); },
                    removeItem: function(k) { delete store[k]; } },
    Pebble: {
      addEventListener: function(n, f) { (listeners[n] = listeners[n] || []).push(f); },
      sendAppMessage: function(d, ok, fail) { sent.push(d); (opts.nack && opts.nack(d, sent) ? fail : ok)({}); },
      getActiveWatchInfo: function() { return { platform: 'basalt' }; },
      openURL: function(u) { opened.push(u); }
    },
    XMLHttpRequest: function() { var x = this; xhrs.push(x); x.open = function(m, u) { x.url = u; }; x.send = function() { opts.respond(x); }; }
  };
  ctx.window = ctx; if (opts.version) ctx.APP_VERSION = opts.version; if (opts.diagnostics) ctx.DIAGNOSTICS = true;
  ctx.window.navigator = { geolocation: { getCurrentPosition: function(ok, err, o) { ctx.locOpts = o; opts.geo(ok, err); } } };
  vm.createContext(ctx);
  // The phone app's require(): a sibling file run in the same context.
  ctx.require = function(name) {
    var module = { exports: {} };
    var code = fs.readFileSync(path.join(srcDir, name), 'utf8');
    vm.runInContext('(function (module, exports) {' + code + '\n})', ctx)(module, module.exports);
    return module.exports;
  };
  vm.runInContext(src, ctx);
  listeners.appmessage.forEach(function(f) { f({ payload: opts.payload || { AppKeyWeatherRequest: 1 } }); });
  if (!opts.noDrain) while (timers.length) timers.shift()();
  return { sent: sent, xhrs: xhrs, store: store, ctx: ctx, listeners: listeners, opened: opened,
           drain: function() { while (timers.length) timers.shift()(); },
           tick: function() { intervals.forEach(function(f) { f(); }); } };
}
var OK = function(x) { x.readyState = 4; x.status = 200; x.responseText = JSON.stringify({ current: { temperature_2m: 20.6, weather_code: 61, is_day: 0 }, daily: { temperature_2m_max: [24.4], temperature_2m_min: [10.5] } }); x.onload(); };
var here = function(ok) { ok({ coords: { latitude: 1.5, longitude: 2.5 } }); };
var nowhere = function(ok, err) { err({ code: 3, message: 'timeout' }); };

var r = run({ geo: here, respond: OK });
eq(r.sent, [{ AppKeyWeatherIcon: 70, AppKeyWeatherTemperature: 21, AppKeyWeatherHigh: 24, AppKeyWeatherLow: 11 }]);
eq(JSON.parse(r.store.last_location), { latitude: 1.5, longitude: 2.5 });
assert.strictEqual(r.ctx.locOpts.timeout, 30000); assert.strictEqual(r.ctx.locOpts.enableHighAccuracy, false);
console.log('ok: fresh location fetches, caches the position');

r = run({ geo: nowhere, respond: OK, store: { last_location: JSON.stringify({ latitude: 9, longitude: 8 }) } });
assert.ok(/latitude=9&longitude=8/.test(r.xhrs[0].url)); assert.strictEqual(r.sent[0].AppKeyWeatherTemperature, 21);
console.log('ok: location failure falls back to the cached position');

r = run({ geo: nowhere, respond: OK });
eq(r.sent, [{ AppKeyWeatherFailed: 1 }]); assert.strictEqual(r.xhrs.length, 0);
console.log('ok: no location and no cache reports failure (code 1)');

r = run({ geo: here, respond: function(x) { x.readyState = 4; x.status = 429; x.responseText = '{}'; x.onload(); } });
eq(r.sent, [{ AppKeyWeatherFailed: 1 }]);
console.log('ok: HTTP 429 reports failure');

r = run({ geo: here, respond: function(x) { x.readyState = 4; x.status = 200; x.responseText = '<html>'; x.onload(); } });
eq(r.sent, [{ AppKeyWeatherFailed: 1 }]);
console.log('ok: malformed JSON reports failure instead of throwing');

r = run({ geo: here, respond: function(x) { x.ontimeout(); } });
eq(r.sent, [{ AppKeyWeatherFailed: 1 }]); assert.strictEqual(r.xhrs[0].timeout, 20000);
console.log('ok: request timeout reports failure');

r = run({ geo: here, respond: OK, nack: function(d, sent) { return sent.length <= 2; } });
assert.strictEqual(r.sent.length, 3); eq(r.sent[0], r.sent[2]);
console.log('ok: NACKed weather reply is retried until delivered');

r = run({ geo: here, respond: OK, nack: function() { return true; } });
assert.strictEqual(r.sent.length, 4);
console.log('ok: retries stop after 3 attempts');

r = run({ geo: here, respond: OK, nack: function(d, sent) { return d.AppKeyJsReady && sent.length === 2; } });
var before = r.sent.length; r.listeners.ready.forEach(function(f) { f({}); });
assert.ok(r.sent.slice(before).some(function(d) { return d.AppKeyJsReady; }));
console.log('ok: ready message is sent through the retrying sender');

// The settings page is told what this version supports, and its version.
var SAVED = JSON.stringify({ selected_theme: 2, military_time: true });
r = run({ geo: here, respond: OK, version: '2.13.0', store: { config: SAVED } });
r.listeners.showConfiguration.forEach(function(f) { f(); });
var params = JSON.parse(decodeURIComponent(r.opened[0].split('?config=')[1]));
eq(params.supported, ['minute_hand_color', 'hour_hand_color', 'background_color', 'time_color', 'info_color',
  'date_displayed', 'health_enabled', 'weather_enabled', 'bluetooth_icon', 'battery_displayed_at',
  'temperature_unit', 'refresh_rate', 'rainbow_mode', 'vibrate_on_the_hour', 'military_time',
  'quiet_time_visible', 'extra_detail', 'distance_unit']);
assert.strictEqual(params.version, '2.13.0');
assert.strictEqual(params.platform, 'basalt');
assert.strictEqual(params.military_time, true);
assert.strictEqual(r.store.config, SAVED);
console.log('ok: settings page gets the saved config, platform, supported settings and version');

r = run({ geo: here, respond: OK });
r.listeners.showConfiguration.forEach(function(f) { f(); });
params = JSON.parse(decodeURIComponent(r.opened[0].split('?config=')[1]));
assert.ok(!('version' in params));
console.log('ok: no version is sent when the build did not set one');

// What the page sends back is stored, and every supported setting is forwarded.
r = run({ geo: here, respond: OK });
var before = r.sent.length;
r.listeners.webviewclosed.forEach(function(f) { f({ response: encodeURIComponent(JSON.stringify({ military_time: true, refresh_rate: 40 })) }); });
var msg = r.sent[before];
assert.strictEqual(msg.AppKeyConfig, 1); assert.strictEqual(msg.AppKeyMilitaryTime, true); assert.strictEqual(msg.AppKeyRefreshRate, 40);
assert.ok('AppKeyDistanceUnit' in msg);
eq(JSON.parse(r.store.config), { military_time: true, refresh_rate: 40 });
console.log('ok: saved settings are stored and forwarded to the watch');

// ---------------------------------------------------------------- diagnostics

var diagKeys = function(store) { return Object.keys(store).filter(function(k) { return /^diag_/.test(k); }); };
var phoneLog = function(store) { return JSON.parse(store.diag_phone_log || '[]'); };
var events = function(store) { return phoneLog(store).map(function(e) { return e.e; }); };
// The weather steps only, without the per-message 'sending'/'received' entries.
var steps = function(store) { return events(store).filter(function(e) { return e !== 'sending' && e !== 'received'; }); };
var find = function(store, name) { return phoneLog(store).filter(function(e) { return e.e === name; }); };
var withAccuracy = function(ok) { ok({ coords: { latitude: 51.5, longitude: -0.12, accuracy: 35.4 }, timestamp: Date.now() - 4000 }); };

// Normal builds: nothing is logged, and a diag_action reply is just settings.
r = run({ geo: withAccuracy, respond: OK });
r.listeners.ready.forEach(function(f) { f({}); });
eq(diagKeys(r.store), []);
r.listeners.showConfiguration.forEach(function(f) { f(); });
assert.ok(/^https:\/\/lanrat\.github\.io\/minimalin-reborn\/\?config=/.test(r.opened[0]));
console.log('ok: without diagnostics nothing is logged and Settings opens the settings page');

// A successful update, step by step, and no coordinates stored anywhere.
r = run({ geo: withAccuracy, respond: OK, diagnostics: true, payload: { AppKeyWeatherRequest: 7 } });
eq(steps(r.store), ['request', 'update', 'location_ok', 'fetch_ok', 'delivered']);
eq(find(r.store, 'request')[0].d, { number: 7 });
eq(find(r.store, 'location_ok')[0].d, { accuracy: 35, ageSec: 4 });
eq(find(r.store, 'received')[0].d, { keys: 'AppKeyWeatherRequest' });
eq(find(r.store, 'sending')[0].d, { what: 'weather', id: 1 });
eq(find(r.store, 'delivered')[0].d, { what: 'weather', id: 1 });
assert.ok(!/51\.5|0\.12/.test(JSON.stringify(diagKeys(r.store).map(function(k) { return r.store[k]; }))));
console.log('ok: a successful update logs each step, without coordinates');

// Location failure with and without a saved location; service and delivery errors.
r = run({ geo: nowhere, respond: OK, diagnostics: true,
          store: { last_location: JSON.stringify({ latitude: 9, longitude: 8 }), diag_last_location_time: String(Date.now() - 90 * 60000) } });
eq(steps(r.store), ['request', 'update', 'location_error', 'location_saved', 'fetch_ok', 'delivered']);
eq(find(r.store, 'location_error')[0].d, { code: 3, message: 'timeout' });
eq(find(r.store, 'location_saved')[0].d, { ageMin: 90 });
r = run({ geo: nowhere, respond: OK, diagnostics: true });
eq(steps(r.store), ['request', 'update', 'location_error', 'location_none', 'delivered']);
r = run({ geo: here, respond: function(x) { x.readyState = 4; x.status = 429; x.responseText = '{}'; x.onload(); }, diagnostics: true });
eq(find(r.store, 'fetch_http_error')[0].d.status, 429);
r = run({ geo: here, respond: OK, diagnostics: true, nack: function() { return true; } });
eq(steps(r.store).slice(-4), ['send_retry', 'send_retry', 'send_retry', 'send_failed']);
console.log('ok: location, service and delivery failures are each logged');

// The watch's ring: oldest first across the wrap, deduplicated when sent again.
var ringBytes = function(list, head, capacity) {
  var b = new Array(6 + 8 * capacity).fill(0);
  b[0] = 1; b[2] = head & 255; b[3] = head >> 8; b[4] = list.length & 255; b[5] = list.length >> 8;
  list.forEach(function(e, i) {
    var at = 6 + ((head - list.length + i + capacity) % capacity) * 8;
    [0, 1, 2, 3].forEach(function(k) { b[at + k] = (e.t >>> (8 * k)) & 255; });
    b[at + 4] = e.c; b[at + 5] = e.d || 0; b[at + 6] = (e.v || 0) & 255; b[at + 7] = (e.v || 0) >> 8;
  });
  return b;
};
var nowSec = Math.floor(Date.now() / 1000);
var watchEvents = [
  { t: nowSec - 600, c: 3 },               // Bluetooth disconnected
  { t: nowSec - 540, c: 5, v: 3 },         // request #3 sent
  { t: nowSec - 539, c: 9, d: 3, v: 8 },   // ...not delivered: NOT_CONNECTED
  { t: nowSec - 480, c: 2 },               // Bluetooth connected
  { t: nowSec - 470, c: 5, v: 4 },         // request #4 sent
  { t: nowSec - 469, c: 8, v: 4 },         // ...delivered
  { t: nowSec - 460, c: 10, d: 1 }         // weather received
];
var bytes = ringBytes(watchEvents, 2, 6 + 1);  // a 7-slot ring, wrapped
r = run({ geo: here, respond: OK, diagnostics: true, payload: { AppKeyWeatherRequest: 4 } });
var listener = r.listeners.appmessage[0];
listener({ payload: { AppKeyDiagLog: bytes, AppKeyDiagRequest: nowSec } });
listener({ payload: { AppKeyDiagLog: bytes, AppKeyDiagRequest: nowSec } });
var stored = JSON.parse(r.store.diag_watch_log);
eq(stored.map(function(e) { return e.c; }), [3, 5, 9, 2, 5, 8, 10]);
eq(find(r.store, 'watch_log').map(function(e) { return e.d.added; }), [7, 0]);
console.log('ok: the watch log decodes oldest first across the wrap and merges without duplicates');

// The report: Settings asks the watch for its log, then opens a data: page.
var sentBefore = r.sent.length;
r.listeners.showConfiguration.forEach(function(f) { f(); });
eq(r.sent[sentBefore], { AppKeyDiagRequest: 1 });
assert.strictEqual(r.opened.length, 0);  // waits for the watch's log
listener({ payload: { AppKeyDiagLog: bytes, AppKeyDiagRequest: nowSec } });
assert.strictEqual(r.opened.length, 1);
assert.ok(/^data:text\/html;charset=utf-8,/.test(r.opened[0]));
var html = decodeURIComponent(r.opened[0].slice('data:text/html;charset=utf-8,'.length));
assert.ok(html.indexOf('requests sent by the watch but never logged by the phone: 1') !== -1);
assert.ok(html.indexOf('NOT_CONNECTED: no Bluetooth link') !== -1);
assert.ok(html.indexOf('Bluetooth disconnected') !== -1);
assert.ok(html.indexOf('href="https://lanrat.github.io/minimalin-reborn/?config=') !== -1);
assert.ok(html.indexOf('pebblejs://close#' + encodeURIComponent(JSON.stringify({ diag_action: 'clear' }))) !== -1);
console.log('ok: Settings opens a report with the merged timeline, summary and a link to the settings');

// Without a reply, the report still opens after the wait, noting it.
r = run({ geo: here, respond: OK, diagnostics: true });
r.listeners.showConfiguration.forEach(function(f) { f(); });
assert.strictEqual(r.opened.length, 0);
r.drain();
assert.strictEqual(r.opened.length, 1);
assert.ok(events(r.store).indexOf('watch_log_timeout') !== -1);
console.log('ok: with no reply from the watch the report still opens, noting the timeout');

// Text from outside (here a location error message) is escaped in the page.
r = run({ geo: function(ok, err) { err({ code: 2, message: '<img src=x onerror=alert(1)>' }); }, respond: OK, diagnostics: true });
r.listeners.showConfiguration.forEach(function(f) { f(); });
r.drain();
html = decodeURIComponent(r.opened[0].slice('data:text/html;charset=utf-8,'.length));
assert.ok(html.indexOf('<img src=x') === -1 && html.indexOf('&lt;img src=x') !== -1);
console.log('ok: logged text is escaped in the report page');

// Clear log: both logs go, the watch is told, and it isn't taken as settings.
r = run({ geo: here, respond: OK, diagnostics: true, store: { config: JSON.stringify({ military_time: true }) } });
listener = r.listeners.appmessage[0];
listener({ payload: { AppKeyDiagLog: bytes, AppKeyDiagRequest: nowSec } });
sentBefore = r.sent.length;
r.listeners.webviewclosed.forEach(function(f) { f({ response: encodeURIComponent(JSON.stringify({ diag_action: 'clear' })) }); });
eq(r.sent.slice(sentBefore), [{ AppKeyDiagRequest: 2 }]);
assert.ok(!('diag_watch_log' in r.store));
eq(steps(r.store)[0], 'cleared');
assert.strictEqual(find(r.store, 'watch_log').length, 0);
eq(JSON.parse(r.store.config), { military_time: true });
console.log('ok: Clear log empties both logs and leaves the settings alone');

// Version 2 of the watch's ring: 10-byte events with a repeat count.
var ringBytesV2 = function(list, head, capacity) {
  var b = new Array(6 + 10 * capacity).fill(0);
  b[0] = 2; b[2] = head & 255; b[3] = head >> 8; b[4] = list.length & 255; b[5] = list.length >> 8;
  list.forEach(function(e, i) {
    var at = 6 + ((head - list.length + i + capacity) % capacity) * 10;
    [0, 1, 2, 3].forEach(function(k) { b[at + k] = (e.t >>> (8 * k)) & 255; });
    b[at + 4] = e.c; b[at + 5] = e.d || 0; b[at + 6] = (e.v || 0) & 255; b[at + 7] = (e.v || 0) >> 8;
    b[at + 8] = (e.r || 0) & 255; b[at + 9] = (e.r || 0) >> 8;
  });
  return b;
};
r = run({ geo: here, respond: OK, diagnostics: true });
listener = r.listeners.appmessage[0];
listener({ payload: { AppKeyDiagLog: ringBytesV2([{ t: nowSec - 3600, c: 5, v: 9 }, { t: nowSec - 3599, c: 6, v: 64, r: 44 }], 0, 48), AppKeyDiagRequest: nowSec } });
// The same event again, now repeated more: one entry, updated count.
listener({ payload: { AppKeyDiagLog: ringBytesV2([{ t: nowSec - 3600, c: 5, v: 9 }, { t: nowSec - 3599, c: 6, v: 64, r: 59 }], 0, 48), AppKeyDiagRequest: nowSec } });
stored = JSON.parse(r.store.diag_watch_log);
eq(stored.map(function(e) { return [e.c, e.r]; }), [[5, 0], [6, 59]]);
r.listeners.showConfiguration.forEach(function(f) { f(); });
r.drain();
html = decodeURIComponent(r.opened[0].slice('data:text/html;charset=utf-8,'.length));
assert.ok(html.indexOf('outbox busy (BUSY) (60 times)') !== -1);
console.log('ok: version 2 watch logs decode with repeat counts, updated when sent again');

// Messages from the watch the JS doesn't recognise are still logged.
r = run({ geo: here, respond: OK, diagnostics: true, payload: { 15: 1 } });
eq(find(r.store, 'received')[0].d, { keys: '15' });
assert.strictEqual(find(r.store, 'request').length, 0);
console.log('ok: every message from the watch is logged, recognised or not');

// A send that never hears back, a lookup cut off by a JS restart, and a
// watch that doesn't answer the log request after a restart.
r = run({ geo: function() {}, respond: OK, diagnostics: true, Date: (function() {
  var RealDate = Date, offset = 0;
  var Fake = function(a) { return a === undefined ? new RealDate(RealDate.now() + offset) : new RealDate(a); };
  Fake.now = function() { return RealDate.now() + offset; };
  Fake.advance = function(ms) { offset += ms; };
  global.__fakeDate = Fake;
  return Fake;
})() });
// geo never answers: the lookup is still open when the JS starts again.
r.ctx.Pebble.sendAppMessage = function(d) { r.sent.push(d); };  // no answer either way
r.listeners.ready.forEach(function(f) { f({}); });
r.drain();
global.__fakeDate.advance(5 * 60000);
r.listeners.showConfiguration.forEach(function(f) { f(); });
r.drain();
html = decodeURIComponent(r.opened[0].slice('data:text/html;charset=utf-8,'.length));
assert.ok(html.indexOf('weather lookups cut off by a phone JS restart: 1') !== -1);
assert.ok(/messages to the watch with no answer either way: [1-9]/.test(html));
assert.ok(find(r.store, 'watch_log_timeout').length >= 2);  // after JS start, and for the report
console.log('ok: the summary flags cut-off lookups, unanswered sends and a silent watch');

// ---------------------------------------- phone-driven updates (stuck watch outbox)

var deliveredAt = function(store) { return Number(store.weather_last_delivered) || 0; };

// The phone JS starting with nothing delivered yet: it updates on its own,
// with no request from the watch, and records the delivery.
r = run({ geo: here, respond: OK, diagnostics: true, payload: {} });
r.listeners.ready.forEach(function(f) { f({}); });
assert.ok(r.sent.some(function(d) { return d.AppKeyWeatherTemperature === 21; }));
assert.ok(deliveredAt(r.store) > 0);
eq(find(r.store, 'update').map(function(e) { return e.d.reason; }), ['phone JS start']);
console.log('ok: the phone sends weather when its JS starts, without a watch request');

// Fresh weather: neither another JS start nor the timer fetches again.
var xhrsBefore = r.xhrs.length;
r.listeners.ready.forEach(function(f) { f({}); });
r.tick(); r.drain();
assert.strictEqual(r.xhrs.length, xhrsBefore);
console.log('ok: no extra lookups while the delivered weather is fresh');

// Past the refresh interval (20 min default), the timer updates.
var now = Date.now();
r = run({ geo: here, respond: OK, diagnostics: true, payload: {},
          store: { weather_last_delivered: String(now - 21 * 60000), weather_last_attempt: String(now - 21 * 60000) } });
r.listeners.ready.forEach(function(f) { f({}); });     // JS start: due, updates
r.store.weather_last_delivered = String(Date.now() - 21 * 60000);
r.store.weather_last_attempt = String(Date.now() - 21 * 60000);
var before = r.xhrs.length;
r.tick(); r.drain();
assert.strictEqual(r.xhrs.length, before + 1);
eq(find(r.store, 'update').map(function(e) { return e.d.reason; }), ['phone JS start', 'timer']);
console.log('ok: the timer updates once the delivered weather is older than the refresh interval');

// The refresh interval comes from the settings (40 min here).
r = run({ geo: here, respond: OK, payload: {},
          store: { config: JSON.stringify({ refresh_rate: 40 }), weather_last_delivered: String(now - 30 * 60000) } });
r.listeners.ready.forEach(function(f) { f({}); });
r.tick(); r.drain();
assert.strictEqual(r.xhrs.length, 0);
console.log('ok: the refresh interval from the settings is respected');

// A failing lookup isn't retried by the phone more than every 5 minutes.
r = run({ geo: here, respond: function(x) { x.readyState = 4; x.status = 503; x.responseText = ''; x.onload(); }, payload: {} });
r.listeners.ready.forEach(function(f) { f({}); });
r.tick(); r.tick(); r.tick(); r.drain();
assert.strictEqual(r.xhrs.length, 1);
console.log('ok: failed lookups are not retried every minute');

// The phone app restarts the JS mid-lookup (as it does on Bluetooth
// reconnects): the new JS retries at once instead of waiting 5 minutes.
r = run({ geo: function() {}, respond: OK, diagnostics: true, payload: {}, noDrain: true });
r.listeners.ready.forEach(function(f) { f({}); });           // lookup starts, never ends
var r2 = run({ geo: here, respond: OK, diagnostics: true, payload: {}, store: r.store });
r2.listeners.ready.forEach(function(f) { f({}); });
assert.strictEqual(r2.xhrs.length, 1);
eq(find(r2.store, 'update').map(function(e) { return e.d.reason; }),
   ['phone JS start', 'phone JS start, last lookup cut off']);
assert.strictEqual(r2.store.weather_attempt_open, undefined);
assert.ok(deliveredAt(r2.store) > 0);
// A lookup that ended in failure is not a cut-off: the 5-minute wait holds.
r = run({ geo: here, respond: function(x) { x.readyState = 4; x.status = 503; x.responseText = ''; x.onload(); }, payload: {} });
r.listeners.ready.forEach(function(f) { f({}); });
r2 = run({ geo: here, respond: OK, payload: {}, store: r.store });
r2.listeners.ready.forEach(function(f) { f({}); });
assert.strictEqual(r2.xhrs.length, 0);
console.log('ok: a lookup cut off by a JS restart is retried when the JS starts again');

// Weather switched off: the phone never starts lookups on its own.
r = run({ geo: here, respond: OK, payload: {}, store: { config: JSON.stringify({ weather_enabled: false }) } });
r.listeners.ready.forEach(function(f) { f({}); });
r.tick(); r.drain();
assert.strictEqual(r.xhrs.length, 0);
console.log('ok: no lookups when weather is turned off');

// Two watch requests at once (as at startup): one lookup, the second skipped.
var pending = [];
r = run({ geo: function(ok) { pending.push(ok); }, respond: OK, diagnostics: true, payload: { AppKeyWeatherRequest: 1 }, noDrain: true });
r.listeners.appmessage[0]({ payload: { AppKeyWeatherRequest: 2 } });
assert.strictEqual(pending.length, 1);
eq(find(r.store, 'update_skipped').map(function(e) { return e.d.reason; }), ['watch request']);
pending[0]({ coords: { latitude: 1, longitude: 2 } });
assert.strictEqual(r.xhrs.length, 1);
console.log('ok: only one lookup runs at a time');

// New settings: the phone starts an update itself, in case the watch can't ask;
// not when the new settings turn weather off.
r = run({ geo: here, respond: OK, payload: {}, store: { weather_last_delivered: String(Date.now()) } });
r.listeners.webviewclosed.forEach(function(f) { f({ response: encodeURIComponent(JSON.stringify({ temperature_unit: 1, weather_enabled: true })) }); });
assert.strictEqual(r.xhrs.length, 1);
r = run({ geo: here, respond: OK, payload: {} });
r.listeners.webviewclosed.forEach(function(f) { f({ response: encodeURIComponent(JSON.stringify({ weather_enabled: false })) }); });
assert.strictEqual(r.xhrs.length, 0);
console.log('ok: changing settings starts an update from the phone');
