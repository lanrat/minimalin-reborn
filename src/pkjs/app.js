// DEBUG, APP_VERSION and DIAGNOSTICS are set in build_config.js (generated at
// build time). Diagnostics are only on in `make diag` builds; elsewhere every
// diag.* call below does nothing.
var diag = require('./diagnostics.js');

function debug() {
  if (!window.DEBUG) return;
  var args = Array.prototype.slice.call(arguments).map(function(arg) {
    return (typeof arg === 'object' && arg !== null) ? JSON.stringify(arg) : arg;
  });
  console.log.apply(console, args);
}

var Config = function(name){
  var load = function(){
    try {
      var config = localStorage.getItem(name);
      if(config !== null){
        return JSON.parse(config);
      }
    }catch(e){}
    return {};
  };
  var store = function(data){
    try{
      localStorage.setItem(name, JSON.stringify(data));
    }catch(e){}
  };
  return {
    load: load,
    store: store
  }
};

// Send an AppMessage, retrying a few times when the watch NACKs it (busy, or
// mid-launch). A dropped weather reply or ready message otherwise just vanished.
var SEND_RETRIES = 3;
var SEND_RETRY_DELAY = 2000;
var send = function(dict, retriesLeft, onDelivered) {
  if (retriesLeft === undefined) retriesLeft = SEND_RETRIES;
  var diagId = diag.sending(dict);
  Pebble.sendAppMessage(dict, function() {
    diag.delivered(dict, diagId);
    if (onDelivered) onDelivered();
  }, function(e) {
    diag.notDelivered(dict, retriesLeft, diagId);
    if (retriesLeft > 0) {
      debug('sendAppMessage NACK, retrying:', dict);
      setTimeout(function() { send(dict, retriesLeft - 1, onDelivered); }, SEND_RETRY_DELAY);
    } else {
      debug('sendAppMessage failed, giving up:', dict);
    }
  });
};

var Weather = function(pebble){
  var BASE_URL = 'https://api.open-meteo.com/v1/forecast';
  // A coarse fix is plenty for weather and comes back much faster, especially
  // with the phone app in the background. 5s used to be the timeout, which a
  // cold fix often missed, and a miss meant no weather at all.
  var LOCATION_OPTS = {
    'enableHighAccuracy': false,
    'timeout': 30000,
    'maximumAge': 30 * 60 * 1000
  };
  var REQUEST_TIMEOUT = 20000;
  // The last position that worked, used when a fresh one can't be had (no
  // background location permission, no fix indoors). Weather for where you
  // last were beats a blank.
  var LAST_LOCATION_KEY = 'last_location';

  // The phone keeps the watch's weather up to date itself, rather than only
  // answering the watch's requests. PebbleOS can leave a watch app's outgoing
  // messages stuck "busy" until the app restarts, after which no request
  // arrives while messages from the phone still get through
  // (coredevices/PebbleOS#3446). And on Android the Pebble app drops the
  // connection and restarts this JS several times an hour, killing lookups
  // part-way (coredevices/mobileapp#570). So the phone updates when its JS
  // starts, on a timer while it runs, and after settings change, whenever the
  // last reading it delivered is older than the refresh interval. Requests from
  // the watch still start an update straight away. When the watch's requests
  // work, the timer finds the weather fresh and does nothing.
  var LAST_DELIVERED_KEY = 'weather_last_delivered';
  var LAST_ATTEMPT_KEY = 'weather_last_attempt';
  // Set while a lookup is under way and cleared once it ends (delivered,
  // failed or timed out). Still set when a new JS starts means the phone app
  // restarted the JS mid-lookup, which it does on most Bluetooth reconnects,
  // often seconds after a timer has started a lookup.
  var OPEN_ATTEMPT_KEY = 'weather_attempt_open';
  var CHECK_INTERVAL = 60 * 1000;
  // Updates the phone starts itself are at least this far apart, so a failing
  // lookup doesn't hit the weather service every minute.
  var RETRY_MIN = 5 * 60 * 1000;
  // A lookup that never finishes (e.g. a location fix that never answers)
  // stops blocking new ones after this long.
  var LOOKUP_TIMEOUT = 90 * 1000;
  var inFlight = null;

  var storedTime = function(key) {
    return Number(localStorage.getItem(key)) || 0;
  };

  var closeAttempt = function() {
    try { localStorage.removeItem(OPEN_ATTEMPT_KEY); } catch (e) {}
  };

  var finish = function() {
    if (inFlight) {
      clearTimeout(inFlight);
      inFlight = null;
    }
  };

  var sendFailed = function() {
    send({ 'AppKeyWeatherFailed': 1 });
    closeAttempt();
    finish();
  };

  // Map WMO weather code + is_day to icon charCode for custom font
  var wmoToIcon = function(code, isDay) {
    var char;
    if (code <= 1) char = 'a';                    // Clear / mainly clear
    else if (code === 2) char = 'b';              // Partly cloudy
    else if (code === 3) char = 'd';              // Overcast
    else if (code >= 45 && code <= 48) char = 'i'; // Fog
    else if (code >= 51 && code <= 57) char = 'e'; // Drizzle
    else if (code >= 61 && code <= 67) char = 'f'; // Rain
    else if (code >= 71 && code <= 77) char = 'h'; // Snow
    else if (code >= 80 && code <= 82) char = 'e'; // Rain showers
    else if (code >= 85 && code <= 86) char = 'h'; // Snow showers
    else if (code >= 95) char = 'g';               // Thunderstorm
    else char = 'b';                               // Fallback
    if (!isDay) char = char.toUpperCase();
    return char.charCodeAt(0);
  };

  var parseWeather = function(responseText) {
    var response = JSON.parse(responseText);
    var temperature = Math.round(response.current.temperature_2m);
    var icon = wmoToIcon(response.current.weather_code, response.current.is_day);
    if (isNaN(temperature)) throw new Error('no current temperature');
    var data = {
      'AppKeyWeatherIcon': icon,
      'AppKeyWeatherTemperature': temperature
    };
    var daily = response.daily;
    if (daily && daily.temperature_2m_max && daily.temperature_2m_max.length &&
        daily.temperature_2m_min && daily.temperature_2m_min.length) {
      // Sent as a pair; the watch only shows the range when it has both.
      data['AppKeyWeatherHigh'] = Math.round(daily.temperature_2m_max[0]);
      data['AppKeyWeatherLow'] = Math.round(daily.temperature_2m_min[0]);
    }
    return data;
  };

  var fetchWeather = function(latitude, longitude) {
    var req = new XMLHttpRequest();
    // timezone=auto so the daily high/low cover the local day, not a UTC one.
    var url = BASE_URL + '?latitude=' + latitude + '&longitude=' + longitude +
      '&current=temperature_2m,weather_code,is_day' +
      '&daily=temperature_2m_max,temperature_2m_min&forecast_days=1&timezone=auto';
    debug('fetchWeather requesting:', url);
    var started = Date.now();
    req.open('GET', url, true);
    req.timeout = REQUEST_TIMEOUT;
    req.onload = function () {
      debug('fetchWeather onload, readyState:', req.readyState, 'status:', req.status);
      if (req.readyState !== 4) return;
      if (req.status !== 200) {
        // 429 here is Open-Meteo's rate limit (per IP, so shared with everyone
        // behind the same carrier NAT).
        debug('fetchWeather error, status:', req.status, 'response:', req.responseText);
        diag.log('fetch_http_error', { status: req.status, ms: Date.now() - started });
        sendFailed();
        return;
      }
      var data;
      try {
        data = parseWeather(req.responseText);
      } catch (e) {
        debug('fetchWeather bad response:', e.message, req.responseText);
        diag.log('fetch_bad_response', { message: String(e.message).slice(0, 80) });
        sendFailed();
        return;
      }
      debug('fetchWeather success, sending:', data);
      diag.log('fetch_ok', { ms: Date.now() - started });
      send(data, undefined, function() {
        try { localStorage.setItem(LAST_DELIVERED_KEY, String(Date.now())); } catch (e) {}
        closeAttempt();
      });
      finish();
    };
    req.onerror = function() {
      debug('fetchWeather network error:', req.status, req.statusText);
      diag.log('fetch_network_error', { ms: Date.now() - started });
      sendFailed();
    };
    req.ontimeout = function() {
      debug('fetchWeather timed out');
      diag.log('fetch_timeout');
      sendFailed();
    };
    req.send(null);
  };

  var locationSuccess = function(pos) {
    debug('locationSuccess:', pos.coords.latitude, pos.coords.longitude);
    diag.log('location_ok', {
      accuracy: Math.round(pos.coords.accuracy),
      ageSec: pos.timestamp ? Math.round((Date.now() - pos.timestamp) / 1000) : null
    });
    diag.locationSaved();
    try {
      localStorage.setItem(LAST_LOCATION_KEY, JSON.stringify({
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude
      }));
    } catch (e) {}
    fetchWeather(pos.coords.latitude, pos.coords.longitude);
  };

  var locationError = function(err) {
    debug('locationError:', err.code, err.message);
    diag.log('location_error', { code: err.code, message: String(err.message || '').slice(0, 80) });
    var last = null;
    try {
      last = JSON.parse(localStorage.getItem(LAST_LOCATION_KEY));
    } catch (e) {}
    if (last && typeof last.latitude === 'number' && typeof last.longitude === 'number') {
      debug('Using last known location:', last.latitude, last.longitude);
      diag.log('location_saved', { ageMin: diag.savedLocationAgeMin() });
      fetchWeather(last.latitude, last.longitude);
    } else {
      diag.log('location_none');
      sendFailed();
    }
  };

  // One lookup at a time: location, fetch, send.
  var update = function(reason) {
    if (inFlight) {
      diag.log('update_skipped', { reason: reason });
      debug('Weather update skipped (' + reason + '): one is already running');
      return;
    }
    debug('Weather update:', reason);
    inFlight = setTimeout(function() { inFlight = null; closeAttempt(); }, LOOKUP_TIMEOUT);
    try {
      localStorage.setItem(LAST_ATTEMPT_KEY, String(Date.now()));
      localStorage.setItem(OPEN_ATTEMPT_KEY, '1');
    } catch (e) {}
    diag.log('update', { reason: reason });
    window.navigator.geolocation.getCurrentPosition(locationSuccess, locationError, LOCATION_OPTS);
  };

  // An update the phone starts itself: only when weather is on, the last
  // delivered reading is due for a refresh, and the last try wasn't recent,
  // unless that try was cut off by a JS restart before it ended.
  var updateIfDue = function(reason) {
    var config = Config('config').load();
    if (config.weather_enabled === false) return;
    var refresh = (Number(config.refresh_rate) || 20) * 60 * 1000;
    var now = Date.now();
    if (now - storedTime(LAST_DELIVERED_KEY) < refresh - 30 * 1000) return;
    var cutOff = !inFlight && localStorage.getItem(OPEN_ATTEMPT_KEY) !== null;
    if (!cutOff && now - storedTime(LAST_ATTEMPT_KEY) < RETRY_MIN) return;
    update(cutOff ? reason + ', last lookup cut off' : reason);
  };

  pebble.addEventListener('appmessage', function (e) {
    var dict = e.payload;
    debug('appmessage:', dict);
    diag.received(dict);
    if(diag.enabled && dict['AppKeyDiagLog'] !== undefined) {
      diag.mergeWatchLog(dict['AppKeyDiagLog'], dict['AppKeyDiagRequest']);
    }
    if(dict['AppKeyWeatherRequest']) {
      // Diagnostics builds number their requests; others always send 1.
      diag.log('request', { number: dict['AppKeyWeatherRequest'] });
      update('watch request');
    }
  });

  return { update: update, updateIfDue: updateIfDue, checkInterval: CHECK_INTERVAL };
}(Pebble);


var updateTimer = null;

Pebble.addEventListener('ready', function (e) {
  debug('JS ready');
  send({ 'AppKeyJsReady': 1 });
  Weather.updateIfDue('phone JS start');
  if (!updateTimer) {
    updateTimer = setInterval(function() { Weather.updateIfDue('timer'); }, Weather.checkInterval);
  }
  if (diag.enabled) {
    var watch = Pebble.getActiveWatchInfo ? Pebble.getActiveWatchInfo() : {};
    var fw = watch.firmware || {};
    diag.log('js_start', {
      platform: watch.platform || '?',
      firmware: [fw.major, fw.minor, fw.patch].join('.') + (fw.suffix ? '-' + fw.suffix : '')
    });
    // Collect the watch's log now too, so the phone has a copy even if the
    // watch's ring moves on before the report is opened. After a pause, so it
    // doesn't race the ready message.
    setTimeout(function() { diag.fetchWatchLog(send); }, 2000);
  }
});


// The settings this version understands: settings page key -> message key.
// The settings page is told these keys and shows only those options, so it can
// add settings without offering them to watches that would ignore them.
var SETTINGS = {
  minute_hand_color: 'AppKeyMinuteHandColor',
  hour_hand_color: 'AppKeyHourHandColor',
  background_color: 'AppKeyBackgroundColor',
  time_color: 'AppKeyTimeColor',
  info_color: 'AppKeyInfoColor',
  date_displayed: 'AppKeyDateDisplayed',
  health_enabled: 'AppKeyHealthEnabled',
  weather_enabled: 'AppKeyWeatherEnabled',
  bluetooth_icon: 'AppKeyBluetoothIcon',
  battery_displayed_at: 'AppKeyBatteryDisplayedAt',
  temperature_unit: 'AppKeyTemperatureUnit',
  refresh_rate: 'AppKeyRefreshRate',
  rainbow_mode: 'AppKeyRainbowMode',
  vibrate_on_the_hour: 'AppKeyVibrateOnTheHour',
  military_time: 'AppKeyMilitaryTime',
  quiet_time_visible: 'AppKeyQuietTimeVisible',
  extra_detail: 'AppKeyExtraDetail',
  distance_unit: 'AppKeyDistanceUnit'
};

Pebble.addEventListener('showConfiguration', function() {
  var URL = 'https://lanrat.github.io/minimalin-reborn/';
  var config = Config('config');
  var params = config.load();
  params.platform = Pebble.getActiveWatchInfo().platform;
  params.supported = Object.keys(SETTINGS);
  // Not used by the page yet; sent so it can be if ever needed.
  if (typeof window.APP_VERSION === 'string') {
    params.version = window.APP_VERSION;
  }
  var query = '?config=' + encodeURIComponent(JSON.stringify(params));
  if (diag.enabled) {
    // Diagnostics builds open the report, which links on to the settings.
    diag.log('settings_opened');
    diag.fetchWatchLog(send, function() {
      Pebble.openURL(diag.reportPage(URL + query, [
        'Minimalin Reborn ' + (window.APP_VERSION || '?') + ' diagnostics build',
        'Report made ' + new Date().toString()
      ]));
    });
    return;
  }
  Pebble.openURL(URL + query);
});

Pebble.addEventListener('webviewclosed', function(e) {
  if(e.response){
    var config = Config('config');
    var configData = JSON.parse(decodeURIComponent(e.response));
    if (diag.enabled && configData && configData.diag_action === 'clear') {
      diag.clear();
      send({ 'AppKeyDiagRequest': 2 });
      return;
    }
    config.store(configData);
    var dict = { AppKeyConfig: 1 };
    for(var key in SETTINGS){
      if (SETTINGS.hasOwnProperty(key)) {
        dict[SETTINGS[key]] = configData[key];
      }
    }
    dict['AppKeyConfig'] = 1;
    send(dict);
    // The watch asks for fresh weather after new settings, but in case its
    // request can't get through, start the update from here too.
    if (configData.weather_enabled !== false) Weather.update('settings changed');
  }
});
