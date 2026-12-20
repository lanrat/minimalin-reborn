// Host-side tests for the PebbleKit JS weather path: drives src/pkjs/app.js
// with fake Pebble, geolocation, XHR and localStorage. Run by `make test`.
// Usage: node test/app_test.js src/pkjs/app.js
var fs = require('fs'), vm = require('vm'), assert = require('assert');
var src = fs.readFileSync(process.argv[2], 'utf8');
function eq(a, b) { assert.strictEqual(JSON.stringify(a), JSON.stringify(b)); }
function run(opts) {
  var sent = [], listeners = {}, xhrs = [], timers = [], intervals = [], opened = [], store = Object.assign({}, opts.store || {});
  var ctx = {
    console: console, JSON: JSON, Math: Math, isNaN: isNaN, Error: Error, Object: Object, Array: Array,
    Date: Date, Number: Number, String: String, encodeURIComponent: encodeURIComponent,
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
  ctx.window = ctx; if (opts.version) ctx.APP_VERSION = opts.version; ctx.window.navigator = { geolocation: { getCurrentPosition: function(ok, err, o) { ctx.locOpts = o; opts.geo(ok, err); } } };
  vm.runInNewContext(src, ctx);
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

// ---------------------------------------- phone-driven updates (stuck watch outbox)

var deliveredAt = function(store) { return Number(store.weather_last_delivered) || 0; };
var weatherSent = function(sent) { return sent.filter(function(d) { return 'AppKeyWeatherTemperature' in d; }).length; };
var FAIL503 = function(x) { x.readyState = 4; x.status = 503; x.responseText = ''; x.onload(); };

// The phone JS starting with nothing delivered yet: it updates on its own,
// with no request from the watch, and records the delivery.
r = run({ geo: here, respond: OK, payload: {} });
assert.strictEqual(r.xhrs.length, 0);
r.listeners.ready.forEach(function(f) { f({}); });
assert.strictEqual(weatherSent(r.sent), 1);
assert.ok(deliveredAt(r.store) > 0);
assert.strictEqual(r.store.weather_attempt_open, undefined);
console.log('ok: the phone sends weather when its JS starts, without a watch request');

// Fresh weather: neither another JS start nor the timer fetches again.
r.listeners.ready.forEach(function(f) { f({}); });
r.tick(); r.drain();
assert.strictEqual(r.xhrs.length, 1);
console.log('ok: no extra lookups while the delivered weather is fresh');

// Past the refresh interval (20 min default), the timer updates.
var now = Date.now();
r = run({ geo: here, respond: OK, payload: {},
          store: { weather_last_delivered: String(now - 21 * 60000), weather_last_attempt: String(now - 21 * 60000) } });
r.listeners.ready.forEach(function(f) { f({}); });     // JS start: due, updates
assert.strictEqual(r.xhrs.length, 1);
r.store.weather_last_delivered = String(Date.now() - 21 * 60000);
r.store.weather_last_attempt = String(Date.now() - 21 * 60000);
r.tick(); r.drain();
assert.strictEqual(r.xhrs.length, 2);
console.log('ok: the timer updates once the delivered weather is older than the refresh interval');

// The refresh interval comes from the settings (40 min here).
r = run({ geo: here, respond: OK, payload: {},
          store: { config: JSON.stringify({ refresh_rate: 40 }), weather_last_delivered: String(now - 30 * 60000) } });
r.listeners.ready.forEach(function(f) { f({}); });
r.tick(); r.drain();
assert.strictEqual(r.xhrs.length, 0);
console.log('ok: the refresh interval from the settings is respected');

// A failing lookup isn't retried by the phone more than every 5 minutes.
r = run({ geo: here, respond: FAIL503, payload: {} });
r.listeners.ready.forEach(function(f) { f({}); });
r.tick(); r.tick(); r.tick(); r.drain();
assert.strictEqual(r.xhrs.length, 1);
console.log('ok: failed lookups are not retried every minute');

// The phone app restarts the JS mid-lookup (as it does on Bluetooth
// reconnects): the new JS retries at once instead of waiting 5 minutes.
r = run({ geo: function() {}, respond: OK, payload: {}, noDrain: true });
r.listeners.ready.forEach(function(f) { f({}); });           // lookup starts, never ends
assert.strictEqual(r.store.weather_attempt_open, '1');
var r2 = run({ geo: here, respond: OK, payload: {}, store: r.store });
r2.listeners.ready.forEach(function(f) { f({}); });
assert.strictEqual(r2.xhrs.length, 1);
assert.strictEqual(weatherSent(r2.sent), 1);
assert.strictEqual(r2.store.weather_attempt_open, undefined);
// A lookup that ended in failure is not a cut-off: the 5-minute wait holds.
r = run({ geo: here, respond: FAIL503, payload: {} });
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
r = run({ geo: function(ok) { pending.push(ok); }, respond: OK, payload: { AppKeyWeatherRequest: 1 }, noDrain: true });
r.listeners.appmessage[0]({ payload: { AppKeyWeatherRequest: 1 } });
assert.strictEqual(pending.length, 1);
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
