// What the widgets of the dashboard may ask (widgets.js has the rules for all of them). A fixed list: no address, script or template can be
// added from the settings, a theme or a device. Each source is
//   {key(): what it is set to, or null while it is not; load(key): a promise of a small plain object;
//    every: how long an answer is fresh, keep: how long it may still be shown, daily: the most requests in a day, private: never on disk}
const fetch = require('./fetch'),
  { CITIES } = require('./weather');
const MINUTE = 60000,
  HOUR = 60 * MINUTE;

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const whole = v => (typeof v === 'number' && isFinite(v) ? Math.round(v) : null);

function create(ctx) {
  const get = ctx.read || fetch.read;
  // the native Home's settings
  const settings = () => {
    const p = ctx.feature('native') && ctx.feature('native').profile();
    return (p && p.config) || {};
  };
  return {
    // the days ahead for the weather's city, from Open-Meteo like weather.js: only that city's coordinates are sent
    forecast: {
      every: HOUR,
      keep: 24 * HOUR,
      daily: 60,
      key: () => (own(CITIES, settings().weather) ? settings().weather : null),
      async load(city) {
        const url =
          'https://api.open-meteo.com/v1/forecast?latitude=' +
          CITIES[city][0] +
          '&longitude=' +
          CITIES[city][1] +
          '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=7&timezone=auto';
        const r = await get(url, {
          headers: { 'User-Agent': 'cleanyourtv' },
          maxBytes: 64 * 1024,
          totalMs: 10000,
          idleMs: 8000,
          redirects: 2,
        });
        const d = JSON.parse(r.body.toString('utf8')).daily || {},
          at = (list, i) => whole((Array.isArray(list) ? list : [])[i]);
        const days = (Array.isArray(d.time) ? d.time : []).slice(0, 7).map((t, i) => ({
          day: Math.round(Date.parse(t + 'T00:00:00Z') / (24 * HOUR)), // days since 1970
          code: at(d.weather_code, i),
          max: at(d.temperature_2m_max, i),
          min: at(d.temperature_2m_min, i),
          rain: at(d.precipitation_probability_max, i),
        }));
        const good = days.filter(x => x.day > 0 && x.code !== null && x.max !== null && x.min !== null);
        if (!good.length) throw new Error('no forecast in the answer');
        return { city, days: good };
      },
    },
    // the favourites of Live TV, now and next. From the service's memory: no request goes out
    channel: {
      every: MINUTE / 2,
      keep: 30 * MINUTE,
      daily: 5000,
      private: true,
      key() {
        const live = ctx.feature('live');
        // another provider is another thing to show: nothing of the one before stays
        return live && live.favourites && ctx.config.options().liveTv !== false && live.favourites(0) ? 'live' + live.provider() : null;
      },
      load: async () => ({ channels: ctx.feature('live').favourites(8) }),
    },
    // the coming days of a calendar whose address was entered on a paired device
    calendar: {
      every: 15 * MINUTE,
      keep: 24 * HOUR,
      daily: 150,
      private: true,
      key: () => ctx.feature('native').calendar.key(),
      load: () => ctx.feature('native').calendar.load(),
    },
    // how the TV is connected; no address (network.js)
    network: {
      every: MINUTE / 2,
      keep: 5 * MINUTE,
      daily: 5000,
      private: true,
      key: () => (ctx.feature('network') ? 'network' : null),
      async load() {
        const r = await ctx.feature('network').connection();
        if (r.link === 'unknown') throw new Error('no answer');
        return r;
      },
    },
    health: {
      every: MINUTE / 4,
      keep: 5 * MINUTE,
      daily: 6000,
      private: true,
      key: () => (ctx.feature('system') ? 'system' : null),
      load: () => ctx.feature('system').health(),
    },
  };
}

module.exports = { create };
