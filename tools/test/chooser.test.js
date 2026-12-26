const fs = require('fs'),
  path = require('path');
const { tmp, req, memoryConfig, call, ok, run } = require('./lib');
process.env.CYTV_CHOICE = path.join(tmp, 'choice');
process.env.CYTV_CALM_INFO = path.join(tmp, 'appinfo.json');
process.env.CYTV_CHOOSER_DEBLOAT = path.join(tmp, 'debloat');
const home = req('home'),
  paths = req('paths');

run(async () => {
  fs.writeFileSync(paths.DISABLE, '');
  ok(home.target() === home.STOCK, 'legacy TV has no standalone app');
  fs.writeFileSync(paths.CALM_INFO, '{}');
  fs.writeFileSync(paths.CHOICE, 'com.ecklf.luma\n');
  ok(home.target() === home.CALM && home.choice() === 'com.ecklf.luma', 'Calm actions still work while Luma is the default');
  const launches = [];
  const ctx = {
    config: memoryConfig({}),
    feature: () => null,
    noStartup: true,
    version: '1.10.0',
    luna: async (uri, p) => {
      if (uri.endsWith('listApps'))
        return {
          apps: [home.STOCK, home.CALM, 'org.webosbrew.homechooser', 'com.ecklf.luma', 'youtube'].map(id => ({
            id,
            title: id,
            removable: true,
          })),
        };
      if (uri.endsWith('launch')) launches.push(p);
      return { returnValue: true };
    },
  };
  const apps = req('apps').create(ctx);
  const list = (await call(apps, '/api/apps')).j.apps;
  ok(!list.some(a => home.isHome(a.id)) && list.some(a => a.id === 'com.ecklf.luma'), 'no recursive tile and Luma remains available');
  ok(!list.find(a => a.id === 'org.webosbrew.homechooser').removable, 'chooser is protected');
  for (const params of [{ calmFind: true, calmFromSwitch: true }, { inputs: true }, { live: true, guide: true }, {}]) {
    await call(apps, '/api/launch', 'POST', { id: home.STOCK, params });
    const last = launches.pop();
    ok(
      last.id === (Object.keys(params).length ? home.CALM : home.STOCK) && JSON.stringify(last.params) === JSON.stringify(params),
      'picker routing ' + JSON.stringify(params)
    );
  }
  const mgr = req('manager').create(ctx);
  const r = await call(mgr, '/api/manager/home', 'POST', { enabled: true });
  ok(r.code === 409 && fs.existsSync(paths.DISABLE), 'legacy takeover stays blocked while a launcher is selected');
  require('os').uptime = () => 90;
  const cmds = [];
  const debounce = req('debloat');
  paths.INITD = tmp;
  fs.writeFileSync(path.join(tmp, '15-cleanyourtv-debloat'), '');
  req('exec').sh = async cmd => {
    cmds.push(path.basename(cmd));
    return { ok: true };
  };
  await debounce.follow(home.CALM, ctx.config);
  ok(!cmds.length, 'a preview over Luma leaves LG services alone');
  fs.writeFileSync(paths.CHOICE, home.CALM);
  await debounce.follow(home.CALM, ctx.config);
  await debounce.follow(home.CALM, ctx.config);
  await call(apps, '/api/launch', 'POST', { id: home.STOCK });
  ok(cmds.join(',') === 'debloat-stop.sh,debloat-undo.sh', 'one activation and a clean LG Home visit');
  await debounce.follow(home.CALM, ctx.config);
  fs.writeFileSync(paths.CHOICE, 'com.ecklf.luma');
  await debounce.follow('com.ecklf.luma', ctx.config);
  ok(cmds.length === 4 && cmds[3] === 'debloat-undo.sh', 'switching to Luma restores LG services');
  fs.unlinkSync(paths.DISABLE);
  ok(home.target() === home.STOCK, 'legacy mount uses its original identity');

  // before the service is removed: a Home has to be left
  const dirs = ['own', 'lg'].map(d => path.join(tmp, d));
  const app = (dir, id, text) => {
    if (!fs.existsSync(path.join(dir, id))) fs.mkdirSync(path.join(dir, id));
    fs.writeFileSync(path.join(dir, id, 'appinfo.json'), text === undefined ? JSON.stringify({ id }) : text);
  };
  dirs.forEach(d => fs.mkdirSync(d));
  const at = path.join(tmp, 'chosen'),
    issue = chosen => {
      if (chosen !== undefined) fs.writeFileSync(at, chosen);
      return home.removalIssue(at, dirs[0], dirs[1]);
    };
  ok(/LG Home/.test(issue()), 'nothing is removed while LG’s Home cannot be found');
  app(dirs[1], home.STOCK, '{"id": "com.webos');
  ok(/LG Home/.test(issue()), 'or its description is damaged');
  app(dirs[1], home.STOCK);
  ok(issue() === null && issue('') === null && issue(home.STOCK + '\n') === null, 'LG’s Home is enough without another choice');
  ok(
    [home.CALM, home.NATIVE, 'com.ecklf.luma'].every(id => issue(id)),
    'a chosen Home that is not installed stops it'
  );
  for (const id of [home.CALM, home.NATIVE, 'com.ecklf.luma']) app(dirs[0], id);
  ok(
    [home.CALM, home.NATIVE, 'com.ecklf.luma'].every(id => issue(id) === null),
    'one that is installed does not'
  );
  for (const text of ['', '{', 'null', '[]', JSON.stringify({ id: home.CALM })]) {
    app(dirs[0], 'com.ecklf.luma', text);
    ok(!!issue('com.ecklf.luma'), 'a damaged or foreign description stops it: ' + (text || 'empty'));
  }
  app(dirs[0], 'com.cleanyourtv.picker');
  ok(!!issue('com.cleanyourtv.picker') && !!issue('../lg/' + home.STOCK), 'nor may an app that goes too be chosen, or a path');
  fs.unlinkSync(at);
  fs.mkdirSync(at);
  ok(!!issue(), 'a choice that cannot be read stops it');
});
