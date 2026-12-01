'use strict';

const GEO_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const CACHE_TTL_MS = 30 * 60 * 1000;
const KEY_UNIT = 'ie.unit';
const KEY_RECENT = 'ie.recent';
const MAX_RECENT = 5;

// Weather code lookup.
const WEATHER_GROUPS = [
  { codes: [0], text: 'صاف', icon: '☀️' },
  { codes: [1, 2], text: 'کمی ابری', icon: '⛅' },
  { codes: [3], text: 'ابری', icon: '☁️' },
  { codes: [45, 48], text: 'مه', icon: '🌫️' },
  { codes: [51, 53, 55, 56, 57], text: 'نم‌نم باران', icon: '🌦️' },
  { codes: [61, 63, 65, 66, 67], text: 'باران', icon: '🌧️' },
  { codes: [71, 73, 75, 77], text: 'برف', icon: '❄️' },
  { codes: [80, 81, 82], text: 'رگبار باران', icon: '🌧️' },
  { codes: [85, 86], text: 'رگبار برف', icon: '🌨️' },
  { codes: [95, 96, 99], text: 'رعد و برق', icon: '⛈️' },
];


// Get weather description.
function describeWeather(code) {
  const g = WEATHER_GROUPS.find((x) => x.codes.includes(code));
  return g ? { text: g.text, icon: g.icon } : { text: 'نامشخص', icon: '❓' };
}

// Build the city search URL.
function buildGeoUrl(city) {
  return `${GEO_URL}?name=${encodeURIComponent(city)}&count=5&language=fa`;
}

// Build the forecast URL.
function buildForecastUrl(lat, lon) {
  return `${FORECAST_URL}?latitude=${lat}&longitude=${lon}` +
    '&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day' +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
    '&timezone=auto&forecast_days=7';
}

// Build a cache key from coordinates.
function cacheKey(lat, lon) {
  return `ie.weather:${Number(lat)},${Number(lon)}`;
}

// Check cache freshness.
function isFresh(entry, now = Date.now()) {
  return !!entry && !!entry.data && Number.isFinite(entry.savedAt) && now >= entry.savedAt && now - entry.savedAt < CACHE_TTL_MS;
}

// Calculate data age in minutes.
function ageMinutes(entry, now = Date.now()) {
  return Math.max(0, Math.floor((now - entry.savedAt) / 60000));
}

// Extract search results.
function parseGeoResults(data) {
  return data && Array.isArray(data.results) ? data.results : [];
}

// Convert temperature.
function toFahrenheit(c) {
  return c * 9 / 5 + 32;
}

// Format temperature for display.
function formatTemp(c, unit) {
  if (!Number.isFinite(c)) return '—';
  const v = unit === 'F' ? toFahrenheit(c) : c;
  const r = Math.round(v * 10) / 10;
  return `${r.toLocaleString('fa-IR')}°${unit === 'F' ? 'F' : 'C'}`;
}

// Build daily forecast entries.
function buildDailyList(daily) {
  return daily.time.map((date, i) => ({
    date,
    code: daily.weather_code[i],
    max: daily.temperature_2m_max[i],
    min: daily.temperature_2m_min[i],
    rain: daily.precipitation_probability_max[i],
  }));
}

// Format the weekday name.
function dayLabel(dateStr, index) {
  if (index === 0) return 'امروز';
  return new Date(dateStr).toLocaleDateString('fa-IR', { weekday: 'long', timeZone: 'UTC' });
}

// Isolate numeric text direction.
function ltr(text) {
  return `\u2066${text}\u2069`;
}

// Format the location name.
function placeLabel(p) {
  return [p.name, p.admin1, p.country].filter(Boolean).join('، ');
}


// Read stored data.
function storeGet(key) {
  try { return JSON.parse(globalThis.localStorage.getItem(key)); } catch (e) { return null; }
}

// Save data to storage.
function storeSet(key, value) {
  try { globalThis.localStorage.setItem(key, JSON.stringify(value)); } catch (e) {  }
}


// Fetch matching cities.
async function searchCities(city) {
  const res = await fetch(buildGeoUrl(city));
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return parseGeoResults(await res.json());
}

// Fetch weather and check the cache.
async function getForecast(place, now = Date.now()) {
  const key = cacheKey(place.latitude, place.longitude);
  const cached = storeGet(key);
  if (isFresh(cached, now)) {
    return { data: cached.data, source: 'cache', ageMin: ageMinutes(cached, now) };
  }
  try {
    const res = await fetch(buildForecastUrl(place.latitude, place.longitude));
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    storeSet(key, { savedAt: Date.now(), data });
    return { data, source: 'network', ageMin: 0 };
  } catch (err) {
    if (cached) return { data: cached.data, source: 'stale', ageMin: ageMinutes(cached, now) };
    throw err;
  }
}


const state = { place: null, result: null, unit: 'C', busy: false };
// Get a page element.
const $ = (id) => document.getElementById(id);

// Display a status message.
function showMessage(text, isError = false) {
  const el = $('message');
  el.textContent = text;
  el.classList.toggle('error', isError);
  el.hidden = !text;
}

// Set button availability.
function setBusy(busy) {
  state.busy = busy;
  $('search-btn').disabled = busy;
  $('search-btn').textContent = busy ? 'در حال دریافت…' : 'جستجو';
  $('search-form').setAttribute('aria-busy', String(busy));
  document.querySelectorAll('#recent button, #results button').forEach((b) => { b.disabled = busy; });
}

// Render search results.
function renderResults(list) {
  const ul = $('results');
  ul.replaceChildren();
  list.forEach((p) => {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = placeLabel(p);
    btn.disabled = state.busy;
    btn.addEventListener('click', () => loadWeather(p));
    li.appendChild(btn);
    ul.appendChild(li);
  });
  ul.hidden = list.length === 0;
}

// Save recent cities.
function addRecent(place) {
  const key = cacheKey(place.latitude, place.longitude);
  const list = (storeGet(KEY_RECENT) || []).filter((p) => cacheKey(p.latitude, p.longitude) !== key);
  list.unshift({ name: place.name, admin1: place.admin1, country: place.country,
    latitude: place.latitude, longitude: place.longitude });
  storeSet(KEY_RECENT, list.slice(0, MAX_RECENT));
  renderRecent();
}

// Render recent cities.
function renderRecent() {
  const box = $('recent');
  const list = storeGet(KEY_RECENT) || [];
  box.replaceChildren();
  list.forEach((p) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = p.name;
    b.setAttribute('aria-label', placeLabel(p));
    b.disabled = state.busy;
    b.title = placeLabel(p);
    b.addEventListener('click', () => loadWeather(p));
    box.appendChild(b);
  });
  box.hidden = list.length === 0;
}

// Render weather information.
function renderWeather() {
  if (!state.result) return;
  const { data, source, ageMin } = state.result;
  const cur = data.current;
  const w = describeWeather(cur.weather_code);
  const u = state.unit;

  $('current').hidden = false;
  $('current').classList.toggle('night', cur.is_day === 0);
  $('cur-city').textContent = [state.place.name, state.place.country].filter(Boolean).join('، ');
  $('cur-icon').textContent = w.icon;
  $('cur-temp').textContent = ltr(formatTemp(cur.temperature_2m, u));
  $('cur-desc').textContent = w.text;
  $('cur-feels').textContent = ltr(formatTemp(cur.apparent_temperature, u));
  $('cur-hum').textContent = `${cur.relative_humidity_2m?.toLocaleString('fa-IR') ?? '—'}٪`;
  $('cur-wind').textContent = ltr(`${cur.wind_speed_10m?.toLocaleString('fa-IR') ?? '—'} ${data.current_units.wind_speed_10m}`);

  const note = $('cache-note');
  const when = ageMin < 1 ? 'کمتر از یک دقیقه' : `${ageMin.toLocaleString('fa-IR')} دقیقه`;
  note.hidden = source === 'network';
  if (source === 'cache') note.textContent = `این داده از حافظه‌ی موقت آمده و ${when} پیش گرفته شده است.`;
  if (source === 'stale') note.textContent = `داده‌ی قدیمی: ${when} پیش گرفته شده است.`;

  const box = $('forecast');
  box.replaceChildren();
  buildDailyList(data.daily).forEach((d, i) => {
    const dw = describeWeather(d.code);
    const card = document.createElement('article');
    card.className = 'day';
    const parts = [
      ['d-name', dayLabel(d.date, i)],
      ['d-icon', dw.icon],
      ['d-desc', dw.text],
      ['d-max', `بیشینه ${ltr(formatTemp(d.max, u))}`],
      ['d-min', `کمینه ${ltr(formatTemp(d.min, u))}`],
      ['d-rain', `بارش ${d.rain == null ? '—' : d.rain.toLocaleString('fa-IR') + '٪'}`],
    ];
    parts.forEach(([cls, text]) => {
      const s = document.createElement('span');
      s.className = cls;
      s.textContent = text;
      card.appendChild(s);
    });
    box.appendChild(card);
  });
  box.hidden = false;
  $('forecast-title').hidden = false;
}

// Load weather for a city.
async function loadWeather(place) {
  if (state.busy) return;
  setBusy(true);
  showMessage('');
  try {
    const result = await getForecast(place);
    state.place = place;
    state.result = result;
    renderResults([]);
    addRecent(place);
    renderWeather();
    if (result.source === 'stale') showMessage('اتصال به سرویس ممکن نشد؛ داده‌ی قدیمی نمایش داده می‌شود.', true);
  } catch (err) {
    showMessage('دریافت وضعیت هوا ممکن نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.', true);
  } finally {
    setBusy(false);
  }
}

// Handle search submission.
async function onSubmit(event) {
  event.preventDefault();
  if (state.busy) return;
  const city = $('city-input').value.trim();
  renderResults([]);
  if (!city) {
    showMessage('لطفاً نام یک شهر را وارد کنید.', true);
    return;
  }
  setBusy(true);
  showMessage('');
  try {
    const list = await searchCities(city);
    if (list.length === 0) {
      renderResults([]);
      showMessage('شهری با این نام پیدا نشد.', true);
      setBusy(false);
    } else if (list.length === 1) {
      setBusy(false);
      await loadWeather(list[0]);
    } else {
      renderResults(list);
      setBusy(false);
    }
  } catch (err) {
    showMessage('جستجوی شهر ممکن نشد. اتصال اینترنت را بررسی کنید.', true);
    setBusy(false);
  }
}

// Switch temperature units.
function onToggleUnit() {
  state.unit = state.unit === 'C' ? 'F' : 'C';
  storeSet(KEY_UNIT, state.unit);
  $('unit-btn').textContent = state.unit === 'C' ? '°F' : '°C';
  $('unit-btn').setAttribute('aria-label', state.unit === 'C' ? 'تغییر به فارنهایت' : 'تغییر به سلسیوس');
  renderWeather();
}

// Initialize the page.
function init() {
  state.unit = storeGet(KEY_UNIT) === 'F' ? 'F' : 'C';
  $('unit-btn').textContent = state.unit === 'C' ? '°F' : '°C';
  $('unit-btn').setAttribute('aria-label', state.unit === 'C' ? 'تغییر به فارنهایت' : 'تغییر به سلسیوس');
  $('search-form').addEventListener('submit', onSubmit);
  $('unit-btn').addEventListener('click', onToggleUnit);
  renderRecent();
}

if (typeof document !== 'undefined') init();

// Export functions for testing.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { describeWeather, buildGeoUrl, buildForecastUrl, cacheKey, isFresh, ageMinutes,
    parseGeoResults, toFahrenheit, formatTemp, buildDailyList, dayLabel, placeLabel,
    getForecast, searchCities, CACHE_TTL_MS };
}
