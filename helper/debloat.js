// Switching the debloat on and off while the TV runs (the boot script 15-cleanyourtv-debloat applies it at every start). What it
// stops and blocks is in scripts/debloat-stop.sh; scripts/debloat-undo.sh reverses it.
const P = require('./paths'),
  exec = require('./exec');

// In chooser mode the mount-based boot hook intentionally stays off. Use the
// existing foreground poll instead. Only arm after actually seeing Calm. A
// deliberate LG Home visit must finish undoing our changes before it launches.
const fs = require('fs'),
  os = require('os'),
  home = require('./home');
const mark = process.env.CYTV_CHOOSER_DEBLOAT || '/tmp/cleanyourtv-chooser-debloat';
let armed = false,
  active = fs.existsSync(mark),
  pending = Promise.resolve();
function sync(on) {
  if (on === active) return pending;
  active = on;
  pending = pending
    .then(async () => {
      const cmd = on ? 'debloat-stop.sh' : 'debloat-undo.sh';
      const result = await exec.sh('sh ' + P.D + '/' + cmd, 60000);
      if (!result.ok) console.error(cmd + ' did not finish cleanly');
      if (on && !fs.existsSync(mark)) fs.mkdirSync(mark, 0o700);
      else if (!on && fs.existsSync(mark)) fs.rmdirSync(mark);
    })
    .catch(e => console.error('Chooser debloat: ' + e.message));
  return pending;
}
function visitStock() {
  armed = false;
  return sync(false);
}
function follow(id, config) {
  const mine = home.target();
  if (id === home.STOCK || mine === home.STOCK || home.choice() !== mine) return visitStock();
  if (id === mine) armed = true;
  return sync(
    armed &&
      os.uptime() >= 60 &&
      config.options().debloat &&
      !fs.existsSync(P.D + '/DISABLE-DEBLOAT') &&
      fs.existsSync(P.INITD + '/15-cleanyourtv-debloat')
  );
}
async function apply(on) {
  const link = P.INITD + '/15-cleanyourtv-debloat';
  if (home.standalone()) {
    await exec.sh(on ? 'ln -sf ' + P.D + '/15-cleanyourtv-debloat ' + link : 'rm -f ' + link);
    if (!on) await sync(false);
    return;
  }
  if (on) return exec.sh('ln -sf ' + P.D + '/15-cleanyourtv-debloat ' + link + '; sh ' + P.D + '/debloat-stop.sh', 60000);
  return exec.sh('rm -f ' + link + '; sh ' + P.D + '/debloat-undo.sh', 60000);
}

module.exports = { apply, follow, visitStock };
