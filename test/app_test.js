// Host-side tests for the PebbleKit JS weather path: drives src/pkjs/app.js
// with fake Pebble, geolocation, XHR and localStorage. Run by `make test`.
// Usage: node test/app_test.js src/pkjs/app.js
var fs = require('fs'), vm = require('vm'), assert = require('assert');
var src = fs.readFileSync(process.argv[2], 'utf8');
function eq(a, b) { assert.strictEqual(JSON.stringify(a), JSON.stringify(b)); }
function run(opts) {
  var sent = [], listeners = {}, xhrs = [], timers = [], opened = [], store = Object.assign({}, opts.store || {});
  var ctx = {
    console: console, JSON: JSON, Math: Math, isNaN: isNaN, Error: Error, Object: Object, Array: Array,
    setTimeout: function(fn) { timers.push(fn); },
    localStorage: { getItem: function(k) { return k in store ? store[k] : null; }, setItem: function(k, v) { store[k] = String(v); } },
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
  listeners.appmessage.forEach(function(f) { f({ payload: { AppKeyWeatherRequest: 1 } }); });
  while (timers.length) timers.shift()();
  return { sent: sent, xhrs: xhrs, store: store, ctx: ctx, listeners: listeners, opened: opened };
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
