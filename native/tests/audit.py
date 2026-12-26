"""Would audit.py see it? Takes good packages, breaks one thing in each, and wants the right complaint. The good ones must pass before.
   python3 tests/audit.py [folder with the three packages, default target/candidate]
   python3 tests/audit.py --manager      only the manager, of the present sources, and audit.py --manager in a copy of them. Needs no packages"""
import array
import atexit
import contextlib
import io
import json
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import audit  # noqa: E402

NATIVE, LIVE, MANAGER = audit.NATIVE, audit.LIVE, audit.MANAGER
HOME, TV = f"usr/palm/applications/{NATIVE}/", f"usr/palm/applications/{LIVE}/"
MANAGE, SERVICE = f"usr/palm/applications/{MANAGER}/", f"usr/palm/services/{MANAGER}.service/"
alone = sys.argv[1:] == ["--manager"]
folder = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "target/candidate")
tmp = Path(tempfile.mkdtemp())
atexit.register(shutil.rmtree, tmp)
packages = {MANAGER: audit.fresh(tmp / "dist")} if alone else {
    a: next(iter(folder.glob(a + "_*.ipk")), None) for a in (NATIVE, LIVE, MANAGER)}
if None in packages.values():
    print("NOT RUN: the three packages are not in", folder)
    sys.exit(3)


def read(path):
    """{name: (mode, content)} of both archives. "->" in front of a content makes a link."""
    parts, out = audit.archive(path), {}
    for name in ("control.tar.gz", "data.tar.gz"):
        with tarfile.open(fileobj=io.BytesIO(parts[name])) as tar:
            out[name] = {m.name[2:]: (m.mode, tar.extractfile(m).read()) for m in tar if m.isfile()}
    return out["control.tar.gz"], out["data.tar.gz"]


def write(app, control, data):
    whole = bytearray(b"!<arch>\n")
    for part, files in (("debian-binary", None), ("control.tar.gz", control), ("data.tar.gz", data)):
        buf = io.BytesIO(b"2.0\n")
        if files is not None:
            buf = io.BytesIO()
            with tarfile.open(fileobj=buf, mode="w:gz", compresslevel=1) as tar:
                for name, (mode, content) in sorted(files.items()):
                    item = tarfile.TarInfo("./" + name)
                    item.mode, item.size = mode, len(content)
                    if content.startswith(b"->"):
                        item.type, item.linkname, item.size = tarfile.SYMTYPE, content[2:].decode(), 0
                    tar.addfile(item, io.BytesIO(content))
        body = buf.getvalue()
        whole += f"{part:16}{0:<12}{0:<6}{0:<6}{'100644':8}{len(body):<10}`\n".encode() + body + b"\n" * (len(body) % 2)
    path = tmp / (app + "_test.ipk")
    path.write_bytes(whole)
    return path


def look(*paths):
    """What audit.py says about these packages, and how many complaints."""
    audit.failed, out = 0, io.StringIO()
    with contextlib.redirect_stdout(out):
        said = dict(filter(None, (audit.package(p) for p in paths)))
        if len(said) == 3:
            audit.together(said)
    return out.getvalue(), audit.failed


good = {app: read(path) for app, path in packages.items()}
bad = 0


def ok(fine, name, more=""):
    global bad
    print(("ok   " if fine else "FAIL ") + name + ("" if fine else "\n" + more))
    bad += not fine


def refuse(app, name, complaint, change, all_three=False):
    """One change to one package. The complaint is a regular expression for the FAIL line and the reasons under it."""
    if app not in packages:
        return
    control, data = dict(good[app][0]), dict(good[app][1])
    change(control, data)
    path = write(app, control, data)
    text, count = look(*([path if a == app else p for a, p in packages.items()] if all_three else [path]))
    complaints = "\n".join(re.findall(r"^FAIL .*(?:\n     .*)*", text, re.M))
    ok(count > 0 and re.search(complaint, complaints), f"{app.rsplit('.', 1)[1]}: {name}", complaints or "it passed")


def put(name, content, mode=0o644):
    return lambda c, d: d.__setitem__(name, (mode, content))


def drop(name):
    return lambda c, d: d.__delitem__(name)


def mode(name, value):
    return lambda c, d: d.__setitem__(name, (value, d[name][1]))


def add(name, more):
    return lambda c, d: d.__setitem__(name, (d[name][0], d[name][1] + more))


def edit(name, **keys):
    """Changes keys of a JSON file."""
    def change(c, d):
        info = json.loads(d[name][1])
        info.update(keys)
        d[name] = (d[name][0], json.dumps(info).encode())
    return change


text, count = look(*packages.values())
if count and alone:
    print("FAIL the manager as it is\n" + text)
    sys.exit(1)
if count:
    print("NOT RUN: these packages do not pass audit.py themselves, so breaking them shows nothing. Are they older than packages.json?")
    print("\n".join(re.findall(r"^FAIL .*(?:\n     .*)*", text, re.M)))
    sys.exit(3)
print("ok   the manager as it is" if alone else "ok   the three packages as they are")
text, count = look(*(write(a + ".copy", *good[a]) for a in packages))
ok(count == 0, "and packed again without a change", text)

# files, modes and what runs at installation
refuse(NATIVE, "a file nobody expects", r"not expected: \S+/extra\.txt", put(HOME + "extra.txt", b"x"))
refuse(MANAGER, "one more module in the service", r"not expected: \S+/helper/extra\.js", put(SERVICE + "helper/extra.js", b"x"))
refuse(LIVE, "a file outside its own folder", r"not expected: usr/palm/services/", put("usr/palm/services/com.cleanyourtv.live.service/a.js", b"x"))
refuse(NATIVE, "a missing library", r"missing: \S+/lib/libSDL2", drop(HOME + "lib/libSDL2-2.0.so.0"))
refuse(MANAGER, "a missing boot script", r"missing: \S+/scripts/10-cleanyourtv-home\*", drop(SERVICE + "scripts/10-cleanyourtv-home"))
refuse(NATIVE, "a program that may not be run", r"missing: \S+/calm-home\*", mode(HOME + "calm-home", 0o644))
refuse(MANAGER, "a module that may be run", r"not expected: \S+/helper/removal\.js\*", mode(SERVICE + "helper/removal.js", 0o755))
refuse(MANAGER, "an uninstaller that may not be run", r"missing: \S+/scripts/uninstall\.sh\*", mode(SERVICE + "scripts/uninstall.sh", 0o644))
refuse(MANAGER, "without the module the uninstaller asks", r"missing: \S+/helper/removal\.js", drop(SERVICE + "helper/removal.js"))
refuse(MANAGER, "a page that may be run", r"not expected: \S+/index\.html\*", mode(MANAGE + "index.html", 0o755))
refuse(NATIVE, "a program everybody may change", r"nobody but root may write", mode(HOME + "calm-home", 0o777))
refuse(LIVE, "a link", r"plain files only", put(TV + "link", b"->/etc/passwd"))
refuse(LIVE, "a script at installation", r"nothing runs at installation", lambda c, d: c.__setitem__("postinst", (0o755, b"#!/bin/sh\n")))
refuse(LIVE, "a leftover of development", r"no leftovers of development", put(TV + "index.html.map", b"{}"))

# who it is
refuse(LIVE, "Live TV as a Home", r"appCategory: \['home'\]", edit(TV + "appinfo.json", appCategory=["home"]))
refuse(NATIVE, "another app's name", r"id: 'com\.webos\.app\.home'", edit(HOME + "appinfo.json", id="com.webos.app.home"))
refuse(MANAGER, "an app that asks for a permission", r"asks for no permission\n +\S+: requiredPermissions",
       edit(MANAGE + "appinfo.json", requiredPermissions=["all"]))
refuse(LIVE, "a package this project does not make", r"a package this project makes",
       lambda c, d: c.__setitem__("control", (0o644, c["control"][1].replace(LIVE.encode(), b"com.example.live"))))
refuse(NATIVE, "for another processor", r"Architecture: 'all'",
       lambda c, d: c.__setitem__("control", (0o644, c["control"][1].replace(b"Architecture: arm", b"Architecture: all"))))

# licences
refuse(NATIVE, "without the notices of its libraries", r"THIRD-PARTY\.txt for calm-home", drop(HOME + "THIRD-PARTY.txt"))
refuse(MANAGER, "with an empty licence", r"LICENSE-inputhookpp-GPL-3\.0\.txt for libinputhookpp\.so",
       put(SERVICE + "licenses/LICENSE-inputhookpp-GPL-3.0.txt", b""))
refuse(MANAGER, "with a typeface nobody licensed", r"nothing listed for font-other\.woff2", put(SERVICE + "payload/app/font-other.woff2", b"x"))

refuse(NATIVE, "with other notices than Cargo.lock's", r"THIRD-PARTY\.txt is another text", add(HOME + "THIRD-PARTY.txt", b"\n"))

# programs
def patch(name, old, new):
    def change(c, d):
        assert d[name][1].count(old) and len(old) == len(new)
        d[name] = (d[name][0], d[name][1].replace(old, new))
    return change


refuse(NATIVE, "a program for a PC", r"calm-home: 'processor 3", lambda c, d: d.__setitem__(
    HOME + "calm-home", (0o755, d[HOME + "calm-home"][1][:18] + b"\3\0" + d[HOME + "calm-home"][1][20:])))
refuse(NATIVE, "a program with the other calling convention", r"calm-home: 'ARM 32-bit, EABI5, hard-float", lambda c, d: d.__setitem__(
    HOME + "calm-home", (0o755, d[HOME + "calm-home"][1][:37] + b"\4" + d[HOME + "calm-home"][1][38:])))
def in_software(c, d):
    """Every multiplication of the floating point becomes one of whole numbers."""
    code = array.array("I", d[HOME + "calm-home"][1][:len(d[HOME + "calm-home"][1]) // 4 * 4])
    code = array.array("I", (0xE0000291 if w & 0x0FB00E50 == 0x0E200A00 else w for w in code))
    d[HOME + "calm-home"] = (0o755, code.tobytes() + d[HOME + "calm-home"][1][len(code) * 4:])


refuse(NATIVE, "a program that counts in software", r"calm-home counts in software", in_software)
refuse(NATIVE, "an SDL that does not tell of a relaunch", r"libSDL2-2\.0\.so\.0 says it differently",
       patch(HOME + "lib/libSDL2-2.0.so.0", b"lifecycleEvent(v2): ", b"lifecycle event v2: "))
refuse(NATIVE, "a program that takes the TV's own SDL", r"looks first in \$ORIGIN/lob", patch(HOME + "calm-home", b"$ORIGIN/lib\0", b"$ORIGIN/lob\0"))
refuse(NATIVE, "a program that wants another library", r"loads (?:\S+ )*libSDL3-2", patch(HOME + "calm-home", b"libSDL2-2.0.so.0\0", b"libSDL3-2.0.so.0\0"))
refuse(NATIVE, "another SDL", r"libSDL2-2\.0\.so\.0: '[0-9a-f]{64}', expected", add(HOME + "lib/libSDL2-2.0.so.0", b"x"))

# parts that belong together
refuse(LIVE, "another Live TV", r"Home wants Live TV \S+, here is 9\.9\.9", lambda c, d: (
    edit(TV + "appinfo.json", version="9.9.9")(c, d), edit(f"usr/palm/packages/{LIVE}/packageinfo.json", version="9.9.9")(c, d)), True)
refuse(NATIVE, "made for another service", r"Home wants the service 0\.0\.1", lambda c, d: edit(HOME + "parts.json", service="0.0.1")(c, d), True)
refuse(LIVE, "of another build", r"different builds: ", put(TV + "BUILD", b"0123456789ab\n"), True)
refuse(NATIVE, "that does not say its build", r"parts\.json does not say", put(HOME + "parts.json", b"{}"))
refuse(NATIVE, "two versions in one package", r"packageinfo\.json has another version", edit(f"usr/palm/packages/{NATIVE}/packageinfo.json", version="9.9.9"))
refuse(MANAGER, "a service of another version", r"the service is 0\.0\.1", lambda c, d: d.__setitem__(
    SERVICE + "helper/helper.js", (0o644, re.sub(rb"const VERSION = '[^']+'", b"const VERSION = '0.0.1'", d[SERVICE + "helper/helper.js"][1]))))

# keys, boot, Home
refuse(MANAGER, "a second owner of the key hook", r"start the key hook\n +not expected: helper/quick\.js",
       add(SERVICE + "helper/quick.js", b"\nexec.execFile(HOOK + '/x');\n"))
refuse(MANAGER, "a changed key hook", r"ezinject: '[0-9a-f]{64}', expected", add(SERVICE + "inputhook/ezinject", b"x"))
refuse(MANAGER, "one more file at boot", r"boot scripts\n +not expected: scripts/voicekey\.sh",
       add(SERVICE + "scripts/voicekey.sh", b"\nln -s x /var/lib/webosbrew/init.d/x\n"))
refuse(MANAGER, "that chooses a Home", r"could write which Home is chosen\n +not expected: scripts/after-sam\.sh",
       add(SERVICE + "scripts/after-sam.sh", b"\necho x > /var/lib/webosbrew/homechooser/home\n"))
refuse(MANAGER, "a reader of the chosen Home that begins to write it", r"could write which Home is chosen\n +not expected: helper/removal\.js",
       add(SERVICE + "helper/removal.js", b"\nconst choose = (id, choice = P.CHOICE) => fs.writeFileSync(choice, id);\n"))
refuse(MANAGER, "one more reader of the chosen Home", r"read which Home is chosen\n +not expected: helper/guest\.js",
       add(SERVICE + "helper/guest.js", b"\nfs.readFileSync(P.CHOICE);\n"))
refuse(NATIVE, "that maps keys", r"maps no keys: b'lginput2'", add(HOME + "calm-home", b"\0lginput2\0"))
refuse(LIVE, "that takes over Home", r"takes over nothing: b'stage-home'", add(TV + "index.html", b"<!-- stage-home -->"))

# private data: made up here, so that no file of the project has it
refuse(LIVE, "an address of a home network", r"index\.html has an address of a home network", add(TV + "index.html", b"http://192.168." + b"77.7:80"))
refuse(MANAGER, "an access key", r"quick\.js has an access key", add(SERVICE + "helper/quick.js", b"// sk-or-" + b"v1-" + b"0" * 24))
refuse(NATIVE, "a word of this computer", r"calm-home has a word of this computer", add(HOME + "calm-home", b"\0" + str(Path.home()).encode()))

# audit.py --manager in a copy of the sources: what git has and what is new, without dist/ and target/
if alone:
    top, copy = ROOT.parent, tmp / "copy"
    names = subprocess.check_output(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], cwd=top).decode().split("\0")
    for name in names:
        if (top / name).is_file():
            (copy / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy(top / name, copy / name)

    def kept():
        """Everything in the copy, with its content and its time."""
        return {str(f): (f.read_bytes(), f.stat().st_mtime_ns) for f in sorted(copy.rglob("*")) if f.is_file()}

    def now():
        """-> what audit.py --manager says, how it ended, and whether it left everything as it was"""
        before = kept()
        r = subprocess.run([sys.executable, "-B", "native/audit.py", "--manager"], cwd=copy, capture_output=True, text=True)
        return r.stdout + r.stderr, r.returncode, kept() == before

    text, code, same = now()
    ok(code == 0 and same and not (copy / "dist").exists(), "in a clean checkout it needs no dist/ and makes none", text)
    made = re.search(r"SHA-256 (\w+)", text)[1]
    # a package from before, in dist/ and as a candidate: one that the audit would refuse
    control, data = (dict(part) for part in good[MANAGER])
    put(SERVICE + "helper/old.js", b"x")(control, data)
    for place in ("dist", "native/target/candidates/0123456789ab"):
        (copy / place).mkdir(parents=True)
        shutil.copy(write(MANAGER, control, data), copy / place / (MANAGER + "_1.0.0_all.ipk"))
    text, code, same = now()
    ok(code == 0 and same and made in text, "an older package in dist/ and a candidate are not looked at and stay as they are", text)
    (copy / "helper/extra.js").write_text("// new\n")
    text, code, same = now()
    ok(code == 1 and same and "not expected: " + SERVICE + "helper/extra.js" in text and made not in text, "a new helper that nobody listed is refused", text)
    (copy / "helper/extra.js").unlink()
    (copy / "helper/removal.js").unlink()
    text, code, same = now()
    ok(code == 1 and same and "missing: " + SERVICE + "helper/removal.js" in text, "so is one that is gone", text)
    (copy / "app/version.json").write_text('{"version": "0.0.0"}')
    text, code, same = now()
    ok(code == 1 and same and "cannot be built" in text, "and sources that make no package", text)
print(f"{bad} of the audit's own checks failed" if bad else "the audit sees every broken package")
sys.exit(1 if bad else 0)
