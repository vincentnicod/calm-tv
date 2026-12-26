// What Home may save: its own settings, each checked. Used for Classic's page (apps.js, POST /api/config) and for changes made from a paired
// device (editor.js).
// the drawn icons the launcher has (app/src/js/calm.js, GLYPHS); '' is the app's own icon
const GLYPHS = ['', 'youtube', 'iptv', 'spotify', 'tv', 'hdmi', 'film', 'music', 'sport'];
// the buttons above the dock; Home itself keeps as many (native/src/toolbar.rs)
const MOST_BUTTONS = 12;
const APP_ID = /^[\w.\-]{1,120}$/;

function clean(b) {
  const strs = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string').slice(0, 200) : undefined);
  const out = {};
  if (strs(b.dock)) out.dock = strs(b.dock).slice(0, 8);
  if (strs(b.hidden)) out.hidden = strs(b.hidden);
  if (b.sort === 'usage' || b.sort === 'alpha') out.sort = b.sort;
  if (['auto', '24', '12'].includes(b.clock)) out.clock = b.clock;
  if (Array.isArray(b.topbar))
    out.topbar = b.topbar
      .slice(0, MOST_BUTTONS)
      .filter(o => o && typeof o.label === 'string')
      .map(o => {
        const t = { label: o.label.slice(0, 40), icon: String(o.icon || 'grid').slice(0, 20) };
        if (typeof o.action === 'string') t.action = o.action;
        if (typeof o.app === 'string') t.app = o.app;
        if (o.params && typeof o.params === 'object') t.params = o.params;
        return t;
      });
  // how an app looks: {<app id>: {label, icon}}, a name and a drawn icon chosen in the launcher
  if (b.tiles && typeof b.tiles === 'object' && !Array.isArray(b.tiles)) {
    const tiles = {};
    for (const id of Object.keys(b.tiles).slice(0, 100)) {
      const v = b.tiles[id],
        o = {};
      if (!APP_ID.test(id) || !v || typeof v !== 'object') continue;
      if (typeof v.label === 'string' && v.label.trim()) o.label = v.label.trim().slice(0, 40);
      if (typeof v.icon === 'string' && GLYPHS.indexOf(v.icon) >= 0) o.icon = v.icon;
      if (Object.keys(o).length) tiles[id] = o;
    }
    out.tiles = tiles;
  }
  // the HDMI card: 'auto' (the device that is on) or always one port
  if (b.hdmi === 'auto' || /^[1-8]$/.test(String(b.hdmi))) out.hdmi = String(b.hdmi);
  // the idle screen after 3 or 10 minutes, or off; night mode on or off; the weather's city, or off; the city for the sun's times, or none
  if (['3', '10', 'off'].indexOf(b.idle) >= 0) out.idle = b.idle;
  if (b.night === 'on' || b.night === 'off') out.night = b.night;
  if (b.weather === 'off' || Object.prototype.hasOwnProperty.call(require('./weather').CITIES, b.weather)) out.weather = b.weather;
  if (b.place === 'none' || Object.prototype.hasOwnProperty.call(require('./weather').CITIES, b.place)) out.place = b.place;
  return out;
}

module.exports = { APP_ID, GLYPHS, MOST_BUTTONS, clean };
