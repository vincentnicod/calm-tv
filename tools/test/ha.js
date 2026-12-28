// A made-up Home Assistant for the tests: the few answers of its REST API that the service uses, over real HTTP on this computer.
'use strict';
const TOKEN = 'made-up-token';
const HOUSE = () => ({
  'light.lamp': {
    state: 'on',
    attributes: { friendly_name: 'Floor lamp', brightness: 128, supported_color_modes: ['color_temp'] },
  },
  'light.hall': { state: 'off', attributes: { friendly_name: 'Hall', supported_color_modes: ['onoff'] } },
  'switch.coffee': { state: 'off', attributes: { friendly_name: 'Coffee' } },
  'climate.living': {
    state: 'heat',
    attributes: {
      friendly_name: 'Living room',
      current_temperature: 20.4,
      temperature: 21,
      min_temp: 7,
      max_temp: 30,
      target_temp_step: 0.5,
    },
  },
  'scene.film': { state: 'unknown', attributes: { friendly_name: 'Film night' } },
  'script.blinds': { state: 'off', attributes: { friendly_name: 'Blinds' } },
  'sensor.outside': { state: '4.5', attributes: { friendly_name: 'Outside', unit_of_measurement: '°C' } },
  'binary_sensor.door': { state: 'on', attributes: { friendly_name: 'Front door', device_class: 'door' } },
  'lock.front': { state: 'locked', attributes: { friendly_name: 'Front lock' } },
  'alarm_control_panel.home': { state: 'armed_away', attributes: { friendly_name: 'Alarm' } },
  'cover.garage': { state: 'closed', attributes: { friendly_name: 'Garage', device_class: 'garage', supported_features: 11 } },
  'cover.gate': { state: 'closed', attributes: { friendly_name: 'Garden gate', device_class: 'gate', supported_features: 11 } },
  'cover.unknown': { state: 'closed', attributes: { friendly_name: 'Something that opens', supported_features: 15 } },
  'cover.shutter': {
    state: 'open',
    attributes: { friendly_name: 'Bedroom shutter', device_class: 'shutter', supported_features: 15, current_position: 60 },
  },
  'cover.awning': { state: 'closed', attributes: { friendly_name: 'Awning', device_class: 'awning', supported_features: 11 } },
  'media_player.kitchen': {
    state: 'playing',
    attributes: { friendly_name: 'Kitchen speaker', supported_features: 16384 | 4 | 1, volume_level: 0.33, media_title: 'A private song' },
  },
  'media_player.radio': { state: 'off', attributes: { friendly_name: 'Radio', supported_features: 128 | 16384 | 4096 } },
  'person.someone': { state: 'home', attributes: { friendly_name: 'Someone' } },
  'camera.door': { state: 'idle', attributes: { friendly_name: 'Door camera', access_token: 'secret-of-the-camera' } },
});
// what real homes have and the ones above do not: things that never say how they are, readings with many digits, a heating between two values
const ODD = {
  'cover.radio': {
    state: 'unknown',
    attributes: { friendly_name: 'Radio blind', device_class: 'blind', supported_features: 11, assumed_state: true },
  },
  'switch.radio': { state: 'unknown', attributes: { friendly_name: 'Radio socket', assumed_state: true } },
  'climate.off': {
    state: 'off',
    attributes: { friendly_name: 'Heating', current_temperature: 17, temperature: 20, min_temp: 7, max_temp: 30 },
  },
  'climate.range': {
    state: 'heat_cool',
    attributes: { friendly_name: 'Range', temperature: null, target_temp_low: 19, target_temp_high: 24, min_temp: 7, max_temp: 30 },
  },
  'sensor.long': { state: '21.4333333333333', attributes: { friendly_name: 'Bath', unit_of_measurement: '°C' } },
  'sensor.washing': { state: '2026-12-28T17:40:00+00:00', attributes: { friendly_name: 'Washing ends', device_class: 'timestamp' } },
  'binary_sensor.leak': { state: 'on', attributes: { friendly_name: 'Kitchen leak', device_class: 'moisture' } },
  'binary_sensor.garden': { state: 'off', attributes: { friendly_name: 'Garden', device_class: 'motion' } },
};
/** heard: the changes that arrived. ha.how: 'ok', 'deaf' (says yes, does nothing), 'broken', 'silent' (never answers) */
function create() {
  const ha = { states: HOUSE(), heard: [], reads: 0, how: 'ok', token: TOKEN };
  const send = (res, code, o) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(o));
  };
  const whole = id => Object.assign({ entity_id: id }, ha.states[id]);
  ha.handle = (req, res) => {
    let text = '';
    req.on('data', c => (text += c));
    req.on('end', () => {
      if (ha.how === 'silent') return;
      if (req.headers.authorization !== 'Bearer ' + ha.token) return send(res, 401, { message: '401: Unauthorized' });
      if (ha.how === 'broken') return send(res, 500, { message: 'made up' });
      if (req.method === 'GET') {
        ha.reads++;
        if (req.url === '/api/config') return send(res, 200, { location_name: 'Made-up home', version: '2026.12' });
        if (req.url === '/api/states')
          return send(
            res,
            200,
            Object.keys(ha.states)
              .map(whole)
              .concat(ha.many || [])
          );
        const id = req.url.replace('/api/states/', '');
        return ha.states[id] ? send(res, 200, whole(id)) : send(res, 404, { message: 'Entity not found.' });
      }
      const at = req.url.split('/'),
        b = JSON.parse(text),
        s = ha.states[b.entity_id];
      ha.heard.push([at[3] + '.' + at[4], b]);
      if (ha.how !== 'deaf' && s && at[3] !== 'scene' && at[3] !== 'script') {
        if (at[4] === 'turn_off') s.state = 'off';
        if (at[4] === 'turn_on') s.state = 'on';
        if (b.brightness_pct) s.attributes.brightness = Math.round((b.brightness_pct * 255) / 100);
        if (/^(open|close)_cover$/.test(at[4])) {
          const opens = at[4] === 'open_cover';
          s.state = ha.slow ? (opens ? 'opening' : 'closing') : opens ? 'open' : 'closed';
        }
        if (at[4] === 'stop_cover') s.state = 'open';
        if (at[4] === 'set_cover_position') {
          s.attributes.current_position = b.position;
          s.state = b.position ? 'open' : 'closed';
        }
        if (at[4] === 'media_play') s.state = 'playing';
        if (at[4] === 'media_pause') s.state = 'paused';
        if (at[4] === 'media_stop') s.state = 'idle';
        if (at[4] === 'volume_set') s.attributes.volume_level = b.volume_level;
        if (at[3] === 'media_player' && at[4] === 'turn_on') s.state = 'idle';
        if (at[4] === 'set_temperature') Object.assign(s.attributes, b);
      }
      send(res, 200, []);
    });
  };
  return ha;
}
module.exports = { create, TOKEN, ODD };
