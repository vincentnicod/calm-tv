#!/usr/bin/env python3
"""Build the release files into dist/:
  com.calmtv.manager_<version>_all.ipk (+ .sha256)   the package: manager app, picker app, notify app, service
  launcher-<version>.tgz (+ .sha256)                      the launcher alone, installed by the manager app
Run from anywhere: python3 ipk/build.py"""
import gzip, hashlib, io, json, os, re, shutil, sys, tarfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.environ.get('CALMTV_DIST') or os.path.join(ROOT, 'dist')   # CALMTV_DIST: the tests build elsewhere
P = lambda *a: os.path.join(ROOT, *a)
PKG = 'com.calmtv.manager'
SERVICE = PKG + '.service'

version = re.search(r"const VERSION = '([^']+)'", open(P('helper', 'helper.js')).read()).group(1)
fe = json.load(open(P('app', 'version.json')))['version']
if not re.search(r"VERSION\s*=\s*'%s'" % re.escape(fe), open(P('app', 'index.html')).read()):
    sys.exit('app/version.json (%s) and VERSION in app/index.html do not match' % fe)

# A test build (made by .github/workflows/test-build.yml from a branch) carries the commit it was made from in a BUILD file, in the
# package and in the launcher, so the manager can tell two builds with the same version number apart.
BUILD = os.environ.get('CALMTV_BUILD', '').strip()
if BUILD and not re.fullmatch(r'[0-9a-f]{7,40}', BUILD):
    sys.exit('CALMTV_BUILD must be a commit hash')

def add(files, arc, data, mode=0o644):
    files.append((arc, data, mode))

def add_dir(files, arc_root, src, mode_for=None, skip=(), skip_dirs=()):
    for root, dirs, names in os.walk(src):
        dirs[:] = [d for d in dirs if d not in skip_dirs]   # e.g. app/src: the launcher's sources, built into app/index.html
        for n in sorted(names):
            if n in skip or n.startswith('.'):
                continue
            p = os.path.join(root, n)
            rel = os.path.relpath(p, src)
            mode = 0o755 if (n.endswith('.sh') or n in ('ezinject', '10-calmtv-home', '15-calmtv-debloat')) else 0o644
            body = open(p, 'rb').read()
            add(files, arc_root + '/' + rel, body, mode)

def tgz(files, prefix=''):
    b = io.BytesIO()
    with tarfile.open(fileobj=b, mode='w', format=tarfile.GNU_FORMAT) as t:
        for arc, data, mode in sorted(files):
            ti = tarfile.TarInfo(prefix + arc); ti.size = len(data); ti.mode = mode; ti.uid = ti.gid = 0; ti.mtime = 1761000000   # a zero timestamp makes some TVs refuse the package
            t.addfile(ti, io.BytesIO(data))
    return gzip.compress(b.getvalue(), mtime=1761000000)   # no time of day: the same files give the same package

def ar(parts):
    blob = b'!<arch>\n'
    for n, d in parts:
        blob += ('%-16s%-12d%-6d%-6d%-8s%-10d`\n' % (n + '/', 0, 0, 0, '100644', len(d))).encode() + d + (b'\n' if len(d) % 2 else b'')
    return blob

def write(name, data):
    path = os.path.join(DIST, name)
    open(path, 'wb').write(data)
    open(path + '.sha256', 'w').write('%s  %s\n' % (hashlib.sha256(data).hexdigest(), name))
    print('%-52s %8d bytes' % (name, len(data)))

shutil.rmtree(DIST, ignore_errors=True); os.makedirs(DIST)

# ---- the launcher alone ----
fl = []
add_dir(fl, 'app', P('app'), skip_dirs=('src',))
QR = open(P('third-party', 'qrcode-generator', 'qrcode.js'), 'rb').read()   # QR codes: sharing the log (manager), setting up Live TV (launcher)
add(fl, 'app/qrcode.js', QR)
if BUILD: add(fl, 'app/BUILD', (BUILD + '\n').encode())
write('launcher-%s.tgz' % fe, tgz(fl))

# ---- the package ----
data = []
for app_id, src in (('com.calmtv.manager', 'manager/app'), ('com.calmtv.picker', 'picker/app'), ('com.calmtv.notify', 'notify/app')):
    d = '/usr/palm/applications/' + app_id
    for root, _, names in os.walk(P(src)):
        for n in sorted(names):
            p = os.path.join(root, n); rel = os.path.relpath(p, P(src)); body = open(p, 'rb').read()
            if n == 'appinfo.json' and app_id == PKG:   # the package version is the service version
                o = json.loads(body); o['version'] = version; body = json.dumps(o).encode()
            add(data, '.' + d + '/' + rel, body)
add(data, './usr/palm/applications/com.calmtv.manager/qrcode.js', QR)
s = '.' + '/usr/palm/services/' + SERVICE
add(data, s + '/bootstrap.sh', open(P('scripts', 'bootstrap.sh'), 'rb').read(), 0o755)
add_dir(data, s + '/helper', P('helper'))
add_dir(data, s + '/scripts', P('scripts'), skip=('bootstrap.sh',))
add(data, s + '/scripts/uninstall.sh', open(P('uninstall.sh'), 'rb').read(), 0o755)
add(data, s + '/voice/calm-asr', open(P('voice', 'calm-asr'), 'rb').read(), 0o755)   # optional voice feature: downloads its engine on request
add(data, s + '/vpn/wireguard-go', open(P('third-party', 'wireguard-go', 'wireguard-go'), 'rb').read(), 0o755)   # the VPN's tunnel (MIT)
for n in ('LICENSE-wireguard-go-MIT.txt', 'LICENSE-go-BSD-3-Clause.txt'):   # Go's own library is compiled into it
    add(data, s + '/licenses/' + n, open(P('third-party', 'wireguard-go', n), 'rb').read())
add(data, s + '/inputhook/ezinject', open(P('third-party', 'inputhook', 'ezinject'), 'rb').read(), 0o755)
add(data, s + '/inputhook/libinputhookpp.so', open(P('third-party', 'inputhook', 'libinputhookpp.so'), 'rb').read())
for n in sorted(os.listdir(P('third-party', 'inputhook'))):
    if n.startswith('LICENSE') or n == 'SHA256SUMS':
        add(data, s + '/licenses/' + n, open(P('third-party', 'inputhook', n), 'rb').read())
add(data, s + '/licenses/THIRD-PARTY.md', open(P('THIRD-PARTY.md'), 'rb').read())
add(data, s + '/licenses/LICENSE', open(P('LICENSE'), 'rb').read())
add(data, s + '/compat.json', open(P('compat.json'), 'rb').read())
add(data, s + '/config.example.json', open(P('config.example.json'), 'rb').read())
add_dir(data, s + '/payload/app', P('app'), skip_dirs=('src',))
add(data, s + '/payload/app/qrcode.js', QR)
if BUILD:
    add(data, s + '/BUILD', (BUILD + '\n').encode())
    add(data, s + '/payload/app/BUILD', (BUILD + '\n').encode())
add(data, './usr/palm/packages/%s/packageinfo.json' % PKG, json.dumps({'id': PKG, 'version': version, 'app': PKG}).encode())

size = sum(len(d) for _, d, _ in data) // 1024 + 1
ctl = ('Package: %s\nVersion: %s\nSection: misc\nPriority: optional\nArchitecture: all\nInstalled-Size: %d\n'
       'Maintainer: N/A <nobody@example.com>\nDescription: Calm TV for LG webOS\nwebOS-Package-Format-Version: 2\nwebOS-Packager-Version: x.y.x\n' % (PKG, version, size)).encode()
write('%s_%s_all.ipk' % (PKG, version), ar([('debian-binary', b'2.0\n'), ('control.tar.gz', tgz([('control', ctl, 0o644)], './')), ('data.tar.gz', tgz(data))]))
print('service %s, launcher %s' % (version, fe))

# A second, independently removable web app. Never put the helper, private settings or a
# copy of LG Home in this package. The legacy frontend remains usable without Home Chooser.
if '--chooser' in sys.argv:
    appid = 'com.calmtv.calm'
    base = './usr/palm/applications/' + appid + '/'
    info = dict(id=appid, version=fe, type='web', main='index.html', title='Calm',
                vendor='Calm TV', icon='icon.png', largeIcon='largeIcon.png', resolution='1920x1080',
                appCategory=['home'], disableBackHistoryAPI=True, noSplashOnLaunch=True,
                bgColor='#101317', supportGIP=True)
    standalone = []
    for name, content, mode in fl:
        if name == 'app/index.html':
            marker = b'<html><head>'
            assert content.count(marker) == 1
            content = content.replace(marker, b'<html data-calm-home="standalone"><head>')
        add(standalone, base + name[4:], content, mode)
    add(standalone, base + 'appinfo.json', json.dumps(info).encode())
    add(standalone, './usr/palm/packages/' + appid + '/packageinfo.json',
        json.dumps(dict(id=appid, version=fe, app=appid)).encode())
    control = ('Package: %s\nVersion: %s\nSection: misc\nPriority: optional\nArchitecture: all\n'
               'Installed-Size: %d\nMaintainer: Calm TV\nDescription: Calm Home for Home Chooser\n'
               'webOS-Package-Format-Version: 2\nwebOS-Packager-Version: x.y.x\n' %
               (appid, fe, sum(len(d) for _, d, _ in standalone) // 1024 + 1)).encode()
    write('%s_%s_all.ipk' % (appid, fe), ar([('debian-binary', b'2.0\n'),
          ('control.tar.gz', tgz([('control', control, 0o644)], './')), ('data.tar.gz', tgz(standalone))]))
