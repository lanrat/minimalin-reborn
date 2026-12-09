// DEBUG and APP_VERSION are set in build_config.js (generated at build time)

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
var send = function(dict, retriesLeft) {
  if (retriesLeft === undefined) retriesLeft = SEND_RETRIES;
  Pebble.sendAppMessage(dict, function() {}, function(e) {
    if (retriesLeft > 0) {
      debug('sendAppMessage NACK, retrying:', dict);
      setTimeout(function() { send(dict, retriesLeft - 1); }, SEND_RETRY_DELAY);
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

  var sendFailed = function() {
    send({ 'AppKeyWeatherFailed': 1 });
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
    req.open('GET', url, true);
    req.timeout = REQUEST_TIMEOUT;
    req.onload = function () {
      debug('fetchWeather onload, readyState:', req.readyState, 'status:', req.status);
      if (req.readyState !== 4) return;
      if (req.status !== 200) {
        // 429 here is Open-Meteo's rate limit (per IP, so shared with everyone
        // behind the same carrier NAT).
        debug('fetchWeather error, status:', req.status, 'response:', req.responseText);
        sendFailed();
        return;
      }
      var data;
      try {
        data = parseWeather(req.responseText);
      } catch (e) {
        debug('fetchWeather bad response:', e.message, req.responseText);
        sendFailed();
        return;
      }
      debug('fetchWeather success, sending:', data);
      send(data);
    };
    req.onerror = function() {
      debug('fetchWeather network error:', req.status, req.statusText);
      sendFailed();
    };
    req.ontimeout = function() {
      debug('fetchWeather timed out');
      sendFailed();
    };
    req.send(null);
  };

  var locationSuccess = function(pos) {
    debug('locationSuccess:', pos.coords.latitude, pos.coords.longitude);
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
    var last = null;
    try {
      last = JSON.parse(localStorage.getItem(LAST_LOCATION_KEY));
    } catch (e) {}
    if (last && typeof last.latitude === 'number' && typeof last.longitude === 'number') {
      debug('Using last known location:', last.latitude, last.longitude);
      fetchWeather(last.latitude, last.longitude);
    } else {
      sendFailed();
    }
  };

  pebble.addEventListener('appmessage', function (e) {
    var dict = e.payload;
    debug('appmessage:', dict);
    if(dict['AppKeyWeatherRequest']) {
      debug('Weather request received, requesting geolocation...');
      window.navigator.geolocation.getCurrentPosition(locationSuccess, locationError, LOCATION_OPTS);
    }
  });
}(Pebble);


Pebble.addEventListener('ready', function (e) {
  debug('JS ready');
  send({ 'AppKeyJsReady': 1 });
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
  Pebble.openURL(URL + query);
});

Pebble.addEventListener('webviewclosed', function(e) {
  if(e.response){
    var config = Config('config');
    var configData = JSON.parse(decodeURIComponent(e.response));
    config.store(configData);
    var dict = { AppKeyConfig: 1 };
    for(var key in SETTINGS){
      if (SETTINGS.hasOwnProperty(key)) {
        dict[SETTINGS[key]] = configData[key];
      }
    }
    dict['AppKeyConfig'] = 1;
    send(dict);
  }
});
