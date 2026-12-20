document.addEventListener('keydown', function (e) {
  var k = e.keyCode;
  if (view === 'share' && shareMode === 'phone' && k === 13) {
    if (!e.repeat && phoneCode) approvePhone();
    else if (!phoneCode && !e.repeat) closeShare();
    e.preventDefault();
    return;
  }
  if (k === 38) next(-1);
  else if (k === 40) next(1);
  else if (k === 13) act();
  else if (k === 461 || k === 27 || k === 8 || k === 10009) {
    if (view === 'share') closeShare();
    else if (view === 'keys') closeKeys();
    else if (view !== 'main') pop();
    else {
      try {
        window.close();
      } catch (x) {}
    }
  }
  e.preventDefault();
});
document.addEventListener('click', function (e) {
  if (e.target.closest && e.target.closest('#shareclose')) {
    if (view === 'share' && shareMode === 'phone' && phoneCode) approvePhone();
    else closeShare();
    return;
  }
  var r = e.target.closest && e.target.closest('.row');
  if (r) {
    idx = +r.getAttribute('data-i');
    draw();
    act();
  }
});
document.addEventListener('mousemove', function (e) {
  var r = e.target.closest && e.target.closest('.row');
  if (r && +r.getAttribute('data-i') !== idx) {
    idx = +r.getAttribute('data-i');
    draw();
  }
});
document.addEventListener('wheel', function (e) {
  if (e.deltaY > 0) next(1);
  else if (e.deltaY < 0) next(-1);
}); /* the Magic Remote wheel */
document.addEventListener('webOSRelaunch', function () {
  if (view === 'share' && shareMode === 'phone') closeShare();
  view = 'main';
  idx = 0;
  idxStack = [];
  listY = 0;
  load();
});
banner('Reading status…', 'work');
load();
