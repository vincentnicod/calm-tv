// Weather beside the launcher's clock (Customise > Weather): the temperature and the sky now, for a city chosen in the launcher, from
// Open-Meteo (open-meteo.com: no account, no key). Only that city's coordinates are sent, at most every 15 minutes; off until a city is
// chosen.   GET /api/weather?city=brussels  ->  {city, temp, code (WMO weather code), day}
const fetch = require('./fetch'),
  web = require('./web');

// the cities the launcher offers, [latitude, longitude]
const CITIES = {
  madrid: [40.4168, -3.7038],
  brussels: [50.8503, 4.3517],
  amsterdam: [52.3676, 4.9041],
  berlin: [52.52, 13.405],
  rome: [41.9028, 12.4964],
  vienna: [48.2082, 16.3738],
  prague: [50.0755, 14.4378],
  copenhagen: [55.6761, 12.5683],
  paris: [48.8566, 2.3522],
  lisbon: [38.7223, -9.1393],
};
const KEEP = 15 * 60 * 1000;

function create(ctx) {
  const cache = {},
    get = (ctx && ctx.read) || fetch.read;
  async function now(city) {
    const c = CITIES[city],
      hit = cache[city];
    if (hit && Date.now() - hit.at < KEEP) return hit.data;
    const url =
      'https://api.open-meteo.com/v1/forecast?latitude=' +
      c[0] +
      '&longitude=' +
      c[1] +
      '&current=temperature_2m,weather_code,is_day&timezone=auto';
    const r = await get(url, { headers: { 'User-Agent': 'calmtv' }, maxBytes: 64 * 1024, totalMs: 10000, idleMs: 8000, redirects: 2 });
    const cur = JSON.parse(r.body.toString('utf8')).current || {};
    if (typeof cur.temperature_2m !== 'number' || typeof cur.weather_code !== 'number') throw new Error('no current weather in the answer');
    const data = { temp: Math.round(cur.temperature_2m), code: cur.weather_code, day: cur.is_day !== 0 };
    cache[city] = { at: Date.now(), data };
    return data;
  }
  async function handle(req, res) {
    const city = (/[?&]city=([a-z]{1,20})(?:&|$)/.exec(req.url) || [])[1] || '';
    if (!Object.prototype.hasOwnProperty.call(CITIES, city)) return web.json(res, { error: 'unknown city' }, 400);
    try {
      web.json(res, Object.assign({ city }, await now(city)));
    } catch (e) {
      // the last answer, a while old, is better than nothing while the network is away
      const hit = cache[city];
      web.json(res, hit ? Object.assign({ city, stale: true }, hit.data) : { city, error: String((e && e.message) || e) });
    }
  }
  return { name: 'weather', paths: ['/api/weather'], handle };
}

module.exports = { create, CITIES };
