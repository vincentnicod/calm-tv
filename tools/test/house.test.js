// The "At home" panel (helper/house.js) against a made-up Home Assistant: what can be chosen, what is read, what is sent, and that
// neither the address nor the token nor a name of the house leaves the service or gets into its log.
const { ok, call, req, run, serve, memoryConfig } = require('./lib');
const { create, clean, shown } = req('house'),
  answers = req('answers'),
  made = require('./ha');

run(async () => {
  const said = [];
  for (const k of ['log', 'error']) {
    const was = console[k];
    console[k] = function (m) {
      if (/^(ok {3}|FAIL)/.test(m)) return was.apply(console, arguments);
      said.push(String(m));
    };
  }
  const ha = made.create(),
    { url, server } = await serve(ha.handle),
    config = memoryConfig({});
  answers.init(() => config.get().voice || {});
  const opened = [],
    h = create({ config, feature: n => (n === 'quick' ? { open: async p => (opened.push(p), { returnValue: true }) } : null) });
  const get = async () => (await call(h, '/api/house')).j;
  const post = async b => (await call(h, '/api/house', 'POST', b)).j;
  const add = (id, name) => h.edit({ do: 'add', id, name }, 'phone');

  // ---- off until somebody connects it and chooses something
  ok((await get()).state === 'off' && (await h.offers()).ha === 'none' && !h.available(), 'not connected: it is off');
  ok((await add('light.lamp')).ok && (await get()).state === 'off' && !ha.reads, 'and asks nobody, whatever is chosen');
  await h.edit({ do: 'drop', id: 'light.lamp' }, 'phone');
  config.update('test', c => void (c.voice = { ha: { url, token: made.TOKEN } }));
  ok((await get()).state === 'empty' && !ha.reads && !h.available(), 'connected, nothing chosen: still nothing is asked');

  // ---- what can be chosen
  const offered = await h.offers();
  ok(
    offered.ha === 'ok' &&
      !offered.things.some(x => /^(lock|alarm|cover\.(garage|gate|unknown)|person|camera)/.test(x.id)) &&
      offered.things.length === 12,
    'locks, alarms, garage doors, gates, covers without a type, people and cameras are not offered'
  );
  ok(JSON.stringify(offered).search(/secret|private/) < 0, 'and nothing but the name, the id and the kind goes to the phone');
  for (const id of [
    'lock.front',
    'alarm_control_panel.home',
    'cover.garage',
    'cover.gate',
    'cover.unknown',
    'cover.nobody',
    'light.x/../../config',
    'light.',
    '__proto__',
    7,
  ])
    ok((await add(id)).error === 'house-kind', 'refused: ' + id);
  ok(clean([{ id: 'lock.front' }, { id: 'light.a' }, { id: 'light.a' }, null, 'x']).length === 1, 'also when it is in the file already');
  const all = ['light.lamp', 'light.hall', 'switch.coffee', 'climate.living', 'scene.film', 'script.blinds', 'sensor.outside'];
  for (const id of all) await add(id, 'Name of ' + id);
  await add('binary_sensor.door', 'A\u202e\nname ' + 'x'.repeat(200));
  ok(h.list().length === 8 && (await add('light.more')).error === 'house', 'eight at most');
  ok((await add('light.lamp')).ok && h.list().length === 8, 'twice is once');
  ok(/^A name x+$/.test(h.list()[7].name) && h.list()[7].name.length === 60, 'a name is one short line');
  await h.edit({ do: 'up', id: 'light.hall' }, 'phone');
  ok(h.list()[0].id === 'light.hall' && (await h.edit({ do: 'up', id: 'light.hall' }, 'phone')).ok, 'the order can be changed');
  await h.edit({ do: 'up', id: 'light.lamp' }, 'phone');
  ok((await h.edit({ do: 'drop', id: 'light.nobody' }, 'phone')).error === 'gone' && h.available(), 'what is not there cannot be removed');

  // ---- what the panel gets
  let r = await get();
  const of = id => r.things.find(x => x.id === id);
  ok(r.state === 'ok' && r.things.length === 8 && r.things.every(x => x.live), 'everything is read');
  ok(of('light.lamp').on && of('light.lamp').value === 50 && of('light.lamp').name === 'Floor lamp', 'a light: on, half bright');
  ok(of('light.hall').on === false && of('light.hall').value === undefined, 'one that cannot be dimmed says so');
  ok(of('climate.living').value === 21 && of('climate.living').now === 20.4 && of('climate.living').step === 0.5, 'the heating');
  ok(of('sensor.outside').text === '4.5 °C' && of('binary_sensor.door').on && of('binary_sensor.door').says === 'open', 'the sensors');
  ok(!new RegExp(made.TOKEN + '|' + url.slice(7)).test(JSON.stringify(r)), 'neither the address nor the token is in the answer');
  const range = shown({ id: 'climate.x', name: 'X' }, { state: 'heat_cool', attributes: { temperature: null, target_temp_low: 18 } });
  const read = (state, attributes, id) => shown({ id: id || 'sensor.x', name: 'X' }, { state, attributes: attributes || {} });
  ok(
    ['21.4333333333333', '0.12345', '3.14159', '1200', '1.50', '-4.05', 'heat_pump_on', 'Bad_Name', '1e5'].map(s => read(s).text).join() ===
      '21.4,0.123,3.14,1200,1.5,-4.05,heat pump on,Bad_Name,1e5',
    'a reading as a person would write it'
  );
  const when = read('2026-12-28T17:40:00+00:00', { device_class: 'timestamp' });
  ok(when.when === 'time' && when.text === '2026-12-28T17:40:00+00:00', 'a moment is left to the panel');
  ok(!read('soon', { device_class: 'timestamp' }).when, 'one that is no moment is a text');
  ok(
    ['moisture', 'motion', 'battery', 'connectivity', 'lock', 'problem', 'constructor', undefined]
      .map(c => read('on', { device_class: c }, 'binary_sensor.x').says)
      .join() === 'wet,seen,low,linked,unlocked,problem,,',
    'what a sign means'
  );
  ok(read('unknown').live === false && read('unknown', {}, 'climate.x').live === false, 'nothing to say about a reading nobody has');
  ok(range.live && range.value === undefined, 'a heating with a range from here to there is only shown');
  ok(!shown({ id: 'light.x', name: 'X' }, { state: 'unavailable' }).live, 'a lamp without power is not available');
  const reads = ha.reads;
  await Promise.all([get(), get(), get()]);
  ok(ha.reads === reads + 8, 'three questions at once ask Home Assistant once');

  // ---- what is sent
  const sent = async b => {
    ha.heard = [];
    const x = await post(b);
    return [x.ok ? 'ok' : x.error, ha.heard];
  };
  const is = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const lamp = { entity_id: 'light.lamp' };
  ok(is(await sent({ id: 'light.lamp', on: false }), ['ok', [['light.turn_off', lamp]]]), 'off');
  ok(is(await sent({ id: 'switch.coffee', on: true }), ['ok', [['switch.turn_on', { entity_id: 'switch.coffee' }]]]), 'on');
  ok(
    is(await sent({ id: 'light.lamp', value: 30 }), ['ok', [['light.turn_on', { entity_id: 'light.lamp', brightness_pct: 30 }]]]),
    'brightness'
  );
  ok(
    is(await sent({ id: 'climate.living', value: 22.5 }), [
      'ok',
      [['climate.set_temperature', { entity_id: 'climate.living', temperature: 22.5 }]],
    ]),
    'the temperature'
  );
  r = await get();
  ok(of('light.lamp').value === 30 && of('climate.living').value === 22.5, 'and both are read back');
  for (const [b, why] of [
    [{ id: 'climate.living', value: 60 }, 'hotter than the heating allows'],
    [{ id: 'climate.living', value: '22' }, 'a temperature that is no number'],
    [{ id: 'light.lamp', value: 0 }, 'a brightness of nothing'],
    [{ id: 'light.lamp', value: 101 }, 'a brightness above all'],
    [{ id: 'light.lamp', on: 'yes' }, 'neither on nor off'],
    [{ id: 'light.lamp' }, 'nothing asked for'],
    [{ id: 'script.blinds', run: true }, 'a script without the second OK'],
    [{ id: 'scene.film', run: 1 }, 'a scene that nobody asked for'],
    [{ id: 'script.blinds', on: true }, 'a script as if it were a lamp'],
    [{ id: 'sensor.outside', on: true }, 'a sensor'],
    [{ id: 'binary_sensor.door', on: false }, 'closing a door sensor'],
  ])
    ok(is(await sent(b), ['bad request', []]), 'nothing is sent: ' + why);
  ok(is(await sent({ id: 'scene.film', run: true }), ['ok', [['scene.turn_on', { entity_id: 'scene.film' }]]]), 'a scene');
  for (const id of ['lock.front', 'light.other', '', null, { toString: 1 }])
    ok(is(await sent({ id, on: true }), ['gone', []]), 'what was not chosen cannot be reached: ' + JSON.stringify(id));

  ok(
    is(await sent({ id: 'script.blinds', run: true, sure: true }), ['ok', [['script.turn_on', { entity_id: 'script.blinds' }]]]),
    'a script'
  );

  // ---- blinds and speakers. What is sent depends on what they are at that moment
  await h.edit({ do: 'drop', id: 'binary_sensor.door' }, 'phone');
  await h.edit({ do: 'drop', id: 'sensor.outside' }, 'phone');
  await h.edit({ do: 'drop', id: 'script.blinds' }, 'phone');
  await h.edit({ do: 'drop', id: 'switch.coffee' }, 'phone');
  for (const id of ['cover.shutter', 'cover.awning', 'media_player.kitchen', 'media_player.radio']) await add(id, id);
  r = await get();
  ok(of('cover.shutter').on && of('cover.shutter').value === 60 && of('cover.awning').value === undefined, 'how far a blind is open');
  ok(of('media_player.kitchen').on && of('media_player.kitchen').value === 33 && of('media_player.radio').off, 'what a speaker does');
  ok(!/private/.test(JSON.stringify(r)), 'but not what it plays');
  const one = async (b, service, data) =>
    ok(is(await sent(b), ['ok', [[service, Object.assign({ entity_id: b.id }, data)]]]), service + ' ' + JSON.stringify(data || ''));
  await one({ id: 'cover.shutter', value: 40 }, 'cover.set_cover_position', { position: 40 });
  await one({ id: 'cover.shutter', on: false }, 'cover.close_cover');
  await one({ id: 'cover.awning', on: true }, 'cover.open_cover');
  await one({ id: 'cover.awning', stop: true }, 'cover.stop_cover');
  await one({ id: 'media_player.kitchen', value: 20 }, 'media_player.volume_set', { volume_level: 0.2 });
  await one({ id: 'media_player.kitchen', on: false }, 'media_player.media_pause');
  await one({ id: 'media_player.kitchen', on: true }, 'media_player.media_play');
  await one({ id: 'media_player.radio', on: true }, 'media_player.turn_on');
  await one({ id: 'media_player.radio', on: true }, 'media_player.media_play');
  await one({ id: 'media_player.radio', on: false }, 'media_player.media_stop');
  for (const [b, why] of [
    [{ id: 'cover.awning', value: 50 }, 'half an awning that has no positions'],
    [{ id: 'cover.shutter', value: 40.5 }, 'half a percent'],
    [{ id: 'media_player.kitchen', value: 101 }, 'louder than all'],
    [{ id: 'media_player.radio', value: 10 }, 'the volume of one that has none'],
    [{ id: 'media_player.kitchen', stop: true }, 'the stop of a blind for a speaker'],
  ])
    ok(is(await sent(b), ['bad request', []]), 'nothing is sent: ' + why);
  // things that never say how they are, and a heating between two temperatures
  Object.assign(ha.states, JSON.parse(JSON.stringify(made.ODD)));
  const had = JSON.stringify(h.list());
  config.update(
    'test',
    c => void (c.house = ['cover.radio', 'switch.radio', 'climate.off', 'climate.range'].map(id => ({ id, name: id })))
  );
  r = await get();
  ok(of('cover.radio').live && of('cover.radio').unsure && of('cover.radio').halts, 'a blind that never answers can be moved');
  ok(of('switch.radio').unsure && of('switch.radio').on === undefined, 'and nobody claims that a socket is off');
  await one({ id: 'cover.radio', on: true }, 'cover.open_cover');
  ha.states['cover.radio'].state = 'unknown';
  await one({ id: 'cover.radio', stop: true }, 'cover.stop_cover');
  await one({ id: 'switch.radio', on: false }, 'switch.turn_off');
  ok(of('climate.off').on === false && of('climate.off').value === undefined, 'a heating that is off has nothing to set');
  ok(of('climate.range').value === 19 && of('climate.range').span === 5 && of('climate.range').max === 25, 'between two temperatures');
  await one({ id: 'climate.range', value: 19.5 }, 'climate.set_temperature', { target_temp_low: 19.5, target_temp_high: 24.5 });
  ok(is(await sent({ id: 'climate.range', value: 26 }), ['bad request', []]), 'the upper one stays within what the heating allows');
  // the names are known before Home Assistant answers
  ha.how = 'silent';
  const reads2 = ha.reads,
    asked = Date.now(),
    names = (await call(h, '/api/house?names=1')).j;
  ok(names.wait && names.things.length === 4 && !names.things[0].live && Date.now() - asked < 500, 'the names come at once');
  ok(ha.reads === reads2, 'and ask nobody');
  ha.how = 'ok';
  config.update('test', c => void (c.house = JSON.parse(had)));
  // a question on its way is about what was chosen then
  const slow = get();
  await h.edit({ do: 'up', id: 'cover.awning' }, 'phone');
  ok(
    (await get()).things.map(x => x.id).join() ===
      h
        .list()
        .map(x => x.id)
        .join() && (await slow).state === 'ok',
    'a newer choice is asked anew'
  );
  config.update('test', c => void (c.house = JSON.parse(had)));
  // chosen as a blind, and now it is the garage door; the settings say one was chosen that never could be
  ha.states['cover.shutter'].attributes.device_class = 'garage';
  config.update('test', c => void c.house.splice(0, 1, { id: 'cover.garage', name: 'Sneaked in' }));
  r = await get();
  for (const id of ['cover.shutter', 'cover.garage']) {
    ok(!of(id).live && of(id).on === undefined, id + ': a garage door is not shown');
    for (const b of [{ on: true }, { value: 50 }, { stop: true }])
      ok(is(await sent(Object.assign({ id }, b)), ['bad request', []]), id + ': nor moved with ' + JSON.stringify(b));
  }
  await h.edit({ do: 'drop', id: 'cover.garage' }, 'phone');
  await h.edit({ do: 'drop', id: 'cover.shutter' }, 'phone');
  await h.edit({ do: 'drop', id: 'cover.awning' }, 'phone');
  await add('light.lamp', 'Lamp');
  ha.how = 'silent';
  ok(
    (await add('cover.awning')).error === 'house-away' && h.list().length === 6 && h.available(),
    'without an answer nobody knows that it is a blind'
  );
  ha.how = 'ok';

  // ---- Home Assistant is not itself
  delete ha.states['light.hall'];
  r = await get();
  ok(r.state === 'ok' && !of('light.hall').live && of('light.lamp').live, 'one thing that is gone does not take the others with it');
  ha.how = 'broken';
  ok((await get()).state === 'away' && (await post({ id: 'light.lamp', on: true })).error === 'failed', 'it fails');
  ha.how = 'ok';
  ha.token = 'another';
  ok((await get()).state === 'refused' && (await h.offers()).ha === 'refused', 'the token is no longer accepted');
  ok((await post({ id: 'light.lamp', on: true })).error === 'refused', 'which a change says too');
  ha.token = made.TOKEN;
  ha.how = 'silent';
  const from = Date.now();
  ok((await get()).state === 'away' && Date.now() - from < 6000, 'it never answers: said after a few seconds');
  ha.how = 'ok';
  // a large home: more than the megabyte that the other answers may have
  ha.many = Array.from({ length: 4000 }, (_, i) => ({
    entity_id: 'sensor.n' + i,
    state: '1',
    attributes: { friendly_name: 'Number ' + i, more: 'x'.repeat(400) },
  }));
  ok((await h.offers()).things.length === 3000 && (await answers.haScenes()).length === 2, 'a home with thousands of things is read');

  ok((await post({ open: true })).ok && opened.join() === 'house', 'the manager can open the panel');
  server.close();
  ok((await get()).state === 'away', 'it is switched off');
  ok(
    said.length > 5 && !/lamp|Living|made-up-token|127\.0\.0\.1|another/.test(said.join('\n')),
    'the log has kinds only: no name, address or token'
  );
});
