"""What is in the packages that would go to a TV? Read only, nothing is installed:
   python3 audit.py [PACKAGE.ipk ...]
   python3 audit.py --manager            the manager of the present sources, built for this in a folder that goes away. Takes seconds

Fails for private data, scripts that run at installation, anything that maps keys or takes over LG's Home, files nobody expects, wrong
permissions, versions that do not belong together and missing licences: packages.json says what each package holds. After a change that is
meant, python3 audit.py --accept PACKAGE.ipk ... writes its lists anew, to be read in git. Then the same words are looked for in everything git keeps."""
import functools
import hashlib
import io
import json
import os
import re
import struct
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
NATIVE, LIVE, MANAGER = "com.cleanyourtv.calm.native", "com.cleanyourtv.live", "com.cleanyourtv.manager"
failed = 0


def ok(good, name):
    global failed
    print(("ok   " if good else "FAIL ") + name)
    failed += not good


@functools.lru_cache(None)
def private():
    """Words that belong to this computer or its person. They are read here and never written anywhere."""
    words = {os.path.expanduser("~"), os.uname().nodename.split(".")[0]}
    for key in ("user.email",):
        words.add(subprocess.run(["git", "config", key], capture_output=True, text=True, cwd=ROOT).stdout.strip())
    return [w.encode() for w in words if len(w) > 5]


SECRETS = [
    (rb"-----BEGIN [A-Z ]*PRIVATE KEY-----\s*[A-Za-z0-9+/]{40}", "a private key"),
    (rb"sk-or-v1-[0-9a-f]{20}|ghp_[A-Za-z0-9]{30}|github_pat_[A-Za-z0-9_]{30}|eyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}", "an access key"),
    (rb"(?<![0-9.])(?:192\.168|172\.(?:1[6-9]|2[0-9]|3[01]))\.[0-9]{1,3}\.[0-9]{1,3}(?![0-9.]*/)", "an address of a home network"),
    (rb"(?<![A-Za-z0-9])/Users/(?!me/|you/|<)[a-z]+/|/home/(?!root)[a-z]+/\.cargo", "a folder of a person"),
]
# Made-up addresses of documentation, tests and placeholders
EXAMPLES = {b"192.168.1.1", b"192.168.1.10", b"192.168.1.20", b"192.168.1.50", b"192.168.1.100", b"192.168.0.1", b"192.168.0.0"}


@functools.lru_cache(None)
def private_in(data):
    small = data.lower()
    if any(word.lower() in small for word in private()):
        return "a word of this computer"
    return next((what for pattern, what in SECRETS for m in re.finditer(pattern, data) if m.group() not in EXAMPLES), "")


def look(name, data):
    what = private_in(data)
    return f"{name} has {what}" if what else ""


def archive(path):
    """The parts of a package. ar writes their names in two ways."""
    data, at, parts = Path(path).read_bytes(), 8, {}
    assert data[:8] == b"!<arch>\n", "not a package"
    while at < len(data):
        name, size = data[at:at + 16].decode().strip().rstrip("/"), int(data[at + 48:at + 58])
        parts[name] = data[at + 60:at + 60 + size]
        at += 60 + size + size % 2
    return parts


def members(path):
    parts = archive(path)
    with tarfile.open(fileobj=io.BytesIO(parts["control.tar.gz"])) as tar:
        control = {m.name: tar.extractfile(m).read() for m in tar if m.isfile()}
    with tarfile.open(fileobj=io.BytesIO(parts["data.tar.gz"])) as tar:
        return control, {m.name[2:]: (m, tar.extractfile(m).read()) for m in tar if m.isfile()}, [m for m in tar if not m.isfile()]


def bare(text):
    """An appinfo or a control file without what differs from one version to the next."""
    return {k: v for k, v in text.items() if k not in ("version", "Version", "Installed-Size")}


def described(path):
    """What packages.json has to say about this package: control fields, the manifest of each app, every file ("*" may be run)."""
    control, files, _ = members(path)
    fields = dict(line.split(": ", 1) for line in control["./control"].decode().splitlines())
    apps, folders = {}, {}
    for name, (m, data) in sorted(files.items()):
        folder, file = name.rsplit("/", 1)
        if file == "appinfo.json":
            apps[folder.rsplit("/", 1)[1]] = json.loads(data)
        # BUILD is in a candidate and in a test build, and not in a package built by hand
        folders.setdefault(folder, []).append(file + ("*" if m.mode == 0o755 else "" if m.mode == 0o644 else f" {m.mode:o}")
                                              + ("?" if file == "BUILD" else ""))
    return fields, apps, folders


def expected():
    return json.loads((ROOT / "packages.json").read_text())


def programs(files):
    """The checksum of every program and library that is not built here but taken as it is."""
    return {n.rsplit("/", 1)[1]: hashlib.sha256(d).hexdigest() for n, (_, d) in sorted(files.items())
            if d[:4] == b"\x7fELF" and not n.endswith("/calm-home")}


@functools.lru_cache(None)
def needs(data):
    """What a program is made for and asks of the TV: processor, the libraries it loads, where it looks first, the newest C library."""
    wide = data[4] == 2
    if data[5] != 1:
        return "not little-endian"
    kind, machine = struct.unpack_from("<HH", data, 16)
    flags = struct.unpack_from("<I", data, 48 if wide else 36)[0]
    start = struct.unpack_from("<Q" if wide else "<I", data, 32 if wide else 28)[0]
    size, count = struct.unpack_from("<HH", data, 54 if wide else 42)
    heads = []
    for i in range(count):
        at = start + i * size
        if wide:
            t, _, offset, address, _, length = struct.unpack_from("<IIQQQQ", data, at)
        else:
            t, offset, address, _, length = struct.unpack_from("<IIIII", data, at)
        heads.append((t, offset, address, length))
    says = [{(40, False): "ARM 32-bit", (183, True): "ARM 64-bit"}.get((machine, wide), f"processor {machine}")]
    if machine == 40:
        says += [f"EABI{flags >> 24}"] + ["soft-float"] * bool(flags & 0x200) + ["hard-float"] * bool(flags & 0x400)
    says.append({2: "program", 3: "library or program anywhere in memory"}.get(kind, f"kind {kind}"))
    says += [data[o:o + n].rstrip(b"\0").decode() for t, o, _, n in heads if t == 3]
    for t, offset, _, length in heads:
        if t != 2:
            continue
        step, form = (16, "<QQ") if wide else (8, "<II")
        entries = [struct.unpack_from(form, data, offset + i) for i in range(0, length, step)]
        table = next(v for k, v in entries if k == 5)
        strings = next(o + table - a for t2, o, a, n in heads if t2 == 1 and a <= table < a + n)
        def text(v):
            return data[strings + v:data.index(b"\0", strings + v)].decode()
        says.append("loads " + " ".join(sorted(text(v) for k, v in entries if k == 1)))
        says += ["looks first in " + text(v) for k, v in entries if k in (15, 29)]
        names = data[strings:strings + next(v for k, v in entries if k == 10)]
        newest = max((tuple(map(int, m.split(b"."))) for m in re.findall(rb"\0GLIBC_([0-9.]+)(?=\0)", names)), default=None)
        says += ["C library " + ".".join(map(str, newest))] if newest else []
    return ", ".join(says)


@functools.lru_cache(None)
def multiplies(data):
    """How often the code of a 32-bit ARM program multiplies with the processor's floating point (VMUL.F32). None: it counts in software,
    ten times slower on the C4."""
    offset, = struct.unpack_from("<I", data, 32)
    size, count, names = struct.unpack_from("<HHH", data, 46)
    heads = [struct.unpack_from("<6I", data, offset + i * size) for i in range(count)]
    text = heads[names][4] if names < len(heads) else 0
    code = [(at, length) for name, _, _, _, at, length in heads if data[text + name:text + name + 6] == b".text\0"]
    return sum(word & 0x0FB00E50 == 0x0E200A00 for at, length in code for word, in struct.iter_unpack("<I", data[at:at + length // 4 * 4]))


@functools.lru_cache(None)
def crate_notices():
    """The licence texts of the crates in Cargo.lock, which notices.py checks one by one (from crates.io, with a checksum, allowed)."""
    return subprocess.run([sys.executable, "-c", "import sys, notices; sys.stdout.buffer.write(notices.notices().encode())"],
                          cwd=ROOT, capture_output=True).stdout


def touching(files, words):
    """The scripts and pages with these words. Licences only tell about them."""
    return sorted(n.split(".service/")[-1] for n, (_, d) in files.items()
                  if d[:4] != b"\x7fELF" and "/licenses/" not in n and re.search(words.encode(), d))


def differs(got, wanted):
    """The first few differences between two dictionaries, in words."""
    return [f"{k}: {got.get(k, 'missing')!r}, expected {wanted.get(k, 'nothing')!r}" for k in sorted({*got, *wanted})
            if got.get(k) != wanted.get(k)][:8]


def said(name, problems):
    ok(not problems, name + "".join("\n     " + p for p in problems[:8]))


def inventory(path, app, files, wanted):
    """The package against its entry in packages.json. Every package has one: what is not listed there is a mistake."""
    fields, apps, folders = described(path)
    said("the package says what it should", differs(bare(fields), wanted["control"]))
    said("the apps in it: " + ", ".join(sorted(wanted["apps"])),
         [f"{a}: {d}" for a in sorted({*apps, *wanted["apps"]}) for d in differs(bare(apps.get(a, {})), wanted["apps"].get(a, {}))])
    got = {f"{d}/{f}" for d, names in folders.items() for f in names}
    want = {f"{d}/{f}" for d, names in wanted["files"].items() for f in names}
    said(f"its {len(got)} files and which of them may be run",
         ["not expected: " + f for f in sorted(got - want)] + ["missing: " + f for f in sorted(want - got) if not f.endswith("?")])
    asks = {"requiredPermissions", "privilegedJail", "trustLevel", "allowedPermissions"}
    said("asks for no permission", [f"{a}: {k}" for a, info in apps.items() for k in sorted(asks & set(info))])
    said("its programs are for the right processor and ask for nothing else than before",
         differs({n.rsplit("/", 1)[1]: needs(d) for n, (_, d) in files.items() if d[:4] == b"\x7fELF"}, wanted.get("needs", {})))
    if app == NATIVE:
        home, sdl = (files.get(f"usr/palm/applications/{app}/{n}", (0, b""))[1] for n in ("calm-home", "lib/libSDL2-2.0.so.0"))
        said("the program counts with the floating point of the processor",
             [] if home[:4] == b"\x7fELF" and home[4] == 1 and multiplies(home) > 100 else ["calm-home counts in software"])
        # Home comes back to the front when this SDL writes down that the TV asked for it (src/lifecycle.rs)
        said("its SDL tells of a relaunch", [] if b"lifecycleEvent(v2): %s\0" in sdl else ["libSDL2-2.0.so.0 says it differently"])
        lock = crate_notices()
        said("the notices are those of what Cargo.lock has and Home links",
             [] if lock and files.get(f"usr/palm/applications/{app}/THIRD-PARTY.txt", (0, b""))[1] == lock else ["THIRD-PARTY.txt is another text"])
    if wanted.get("programs"):
        said("its programs are the known ones: " + ", ".join(wanted["programs"]), differs(programs(files), wanted["programs"]))
    for what, (words, known) in wanted.get("only", {}).items():
        found = touching(files, words)
        said(f"{len(known) or 'no'} file{'s' * (len(known) != 1)} {what}",
             ["not expected: " + f for f in found if f not in known] + ["no longer: " + f for f in known if f not in found])
    # programs, libraries and typefaces of others bring their licence
    listed = {part for part, *_ in wanted["licences"]}
    bare_names = {n.rsplit("/", 1)[1]: d for n, (_, d) in files.items()}
    lost = [f"{f} for {part}" for part, f, words in wanted["licences"] if words.encode() not in bare_names.get(f, b"")]
    lost += [f"nothing listed for {n}" for n, d in bare_names.items() if n not in listed and (d[:4] == b"\x7fELF" or n.endswith(".woff2"))]
    said(f"{len(wanted['licences'])} licences are inside", lost)


def versions(app, files):
    """The version is written in several places of a package. -> what this package says about itself and the other two"""
    def info(name):
        return json.loads(files[name][1])["version"]
    own = info(f"usr/palm/applications/{app}/appinfo.json")
    problems = [] if info(f"usr/palm/packages/{app}/packageinfo.json") == own else ["packageinfo.json has another version"]
    here = {n: d for n, (_, d) in files.items()}
    says = {"version": own, "build": ""}
    build = next((d.decode().strip() for n, d in here.items() if n.endswith("/BUILD")), "")
    if app == MANAGER:
        base = f"usr/palm/services/{MANAGER}.service/"
        service = re.search(rb"const VERSION = '([^']+)'", here[base + "helper/helper.js"]).group(1).decode()
        page = json.loads(here[base + "payload/app/version.json"])["version"]
        if service != own:
            problems.append(f"the service is {service}, the package {own}")
        if not re.search(rb"VERSION\s*=\s*'" + re.escape(page.encode()) + b"'", here[base + "payload/app/index.html"]):
            problems.append(f"the launcher is not {page}")
        if len({d for n, d in here.items() if n.endswith("/BUILD")}) > 1:
            problems.append("two builds in one package")
    if app == NATIVE:
        parts = json.loads(here[f"usr/palm/applications/{app}/parts.json"])
        build, says["parts"] = parts.get("build", ""), parts
        if set(parts) != {"schema", "build", "service", "live", "protocols"}:
            problems.append("parts.json does not say what Home was built with")
    if build and not re.fullmatch("[0-9a-f]{7,40}", build):
        problems.append(f"the build {build!r} is no commit")
    says["build"] = build
    return problems, says


def together(all_say):
    """Three packages of one candidate belong to each other."""
    parts = all_say[NATIVE]["parts"]
    problems = [f"Home wants {what} {parts.get(key, '?')}, here is {all_say[app]['version']}"
                for key, app, what in (("service", MANAGER, "the service"), ("live", LIVE, "Live TV")) if parts.get(key) != all_say[app]["version"]]
    builds = {a: s["build"] or "none" for a, s in all_say.items()}
    if len(set(builds.values())) > 1:
        problems.append("different builds: " + ", ".join(f"{a} {b}" for a, b in sorted(builds.items())))
    print("\nAll three")
    said("they are of one build and expect each other's versions", problems)


def package(path):
    control, files, others = members(path)
    app = re.search(rb"^Package: (\S+)$", control["./control"], re.M).group(1).decode()
    print(f"\n{app}: {len(files)} files")
    ok(list(control) == ["./control"], "nothing runs at installation or removal")
    ok(not others, "plain files only, no links or devices")
    ok(all(not (m.mode & 0o7022) and m.uid == m.gid == 0 for m, _ in files.values()), "nobody but root may write them")
    ok(not [n for n in files if re.search(r"(^|/)\.|\.map$|\.test\.|/src/|~$", n)], "no leftovers of development")
    found = [t for t in (look(n, d) for n, (_, d) in files.items()) if t]
    ok(not found, "nothing private" + "".join("\n     " + f for f in found[:8]))
    wanted = expected().get(app)
    ok(wanted is not None, "a package this project makes")
    if not wanted:
        return None
    inventory(path, app, files, wanted)
    problems, says = versions(app, files)
    said("one version everywhere: " + says["version"] + (", build " + says["build"] if says["build"] else ", no build"), problems)
    if app == MANAGER:
        print("n/a  takes over nothing, maps no keys, changes no settings: this package is there for that")
        return app, says
    here = {n.split(app + "/", 1)[1]: d for n, (_, d) in files.items() if n.startswith("usr/palm/applications/")}
    # SDL can read gamepads from /dev/input. Home never starts that part of it, so its library is left out here.
    text = b"\n".join(d for n, d in here.items() if not n.startswith("lib/"))
    for words, what in [
        (rb"init\.d/|bind mount|\bmount -o|/proc/mounts|undo-home|stage-home", "takes over nothing"),
        (rb"lginput2|libinputhook|ezinject|/dev/input|/dev/uinput|inputhook", "maps no keys"),
        (rb"cleanyourtv/config\.json|/etc/hosts|setSystemSettings|applicationManager/(?:setting|remove)", "changes no settings of others"),
        (rb"homechooser/(?:set|write)|cytv-home-choice", "does not choose itself as Home"),
    ]:
        bad = re.search(words, text)
        ok(not bad, what + (f": {bad.group()!r}" if bad else ""))
    if app == NATIVE:
        source = "\n".join(f.read_text() for f in (ROOT / "src").rglob("*.rs"))
        ok(not re.search(r"\.(?:joystick|game_controller|haptic|sensor|audio)\(\)", source), "SDL opens the screen and nothing else")
    return app, says


def accept(paths):
    """Writes the lists of packages.json anew from packages. The licences and the words of "only" are written by hand and stay. Read the difference in git."""
    whole = expected() if (ROOT / "packages.json").exists() else {}
    for path in paths:
        fields, apps, folders = described(path)
        app, files = fields["Package"], members(path)[1]
        before = whole.get(app, {})
        whole[app] = {"control": bare(fields), "apps": {a: bare(i) for a, i in apps.items()}, "files": folders}
        for name, (_, data) in sorted(files.items()):
            if data[:4] == b"\x7fELF":
                whole[app].setdefault("needs", {})[name.rsplit("/", 1)[1]] = needs(data)
        if programs(files):   # Home itself is built here and changes with its sources
            whole[app]["programs"] = programs(files)
        if app == MANAGER:
            whole[app]["only"] = {what: [words, touching(files, words)] for what, (words, _) in before.get("only", {}).items()}
        whole[app]["licences"] = before.get("licences", [])
    (ROOT / "packages.json").write_text(json.dumps(whole, indent=1, ensure_ascii=False) + "\n")


def repository():
    print("\nEverything git keeps")
    names = subprocess.check_output(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], cwd=ROOT.parent).decode().split("\0")[:-1]
    found = []
    names = [n for n in names if not n.endswith(".DS_Store")]
    for name in names:
        f = ROOT.parent / name
        if f.is_file():
            data = f.read_bytes()
            hit = look(name, data)
            if hit and not name.startswith("tools/test/") and not name.startswith("native/tests/"):
                found.append(hit)
    ok(not found, f"{len(names)} files without private data" + "".join("\n     " + f for f in found[:12]))
    ok(not [n for n in names if n.startswith("native/target/") or n.endswith((".ipk", ".pem", ".key", ".log"))], "no built files, keys or logs")


def fresh(folder):
    """The manager package of these sources, made in this empty folder. dist/ and the candidates are neither read nor written."""
    said = subprocess.run([sys.executable, ROOT.parent / "ipk/build.py"], env={**os.environ, "CYTV_DIST": str(folder)}, capture_output=True, text=True)
    if said.returncode:
        sys.exit("FAIL the manager cannot be built: " + said.stderr.strip())
    return next(Path(folder).glob(MANAGER + "_*.ipk"))


def manager():
    """packages.json against the sources as they are now, before anything that takes long."""
    with tempfile.TemporaryDirectory() as folder:
        path = fresh(folder)
        commit = subprocess.run(["git", "describe", "--always", "--dirty", "--abbrev=12", "--exclude=*"], cwd=ROOT, capture_output=True, text=True)
        print(f"Made now from the sources of {commit.stdout.strip() or 'no commit'}: {path.name}, "
              f"SHA-256 {hashlib.sha256(path.read_bytes()).hexdigest()}")
        package(path)
    if failed:
        print("\npackages.json and the sources do not agree. Look at what is new, then correct only that entry (BUILD.md)")


def files(paths):
    """The checksum of every file a package puts on a TV, for trial.sh. Installers may write the two manifests anew."""
    for path in paths:
        for name, (_, data) in sorted(members(path)[1].items()):
            if not name.endswith(("/appinfo.json", "/packageinfo.json")):
                print(f"{hashlib.sha256(data).hexdigest()}  {name}")


if __name__ == "__main__":
    if sys.argv[1:2] == ["--files"]:
        files(sys.argv[2:])
        sys.exit(0)
    if sys.argv[1:2] == ["--accept"]:
        accept(sys.argv[2:])
        sys.exit(0)
    if sys.argv[1:] == ["--manager"]:
        manager()
        sys.exit(1 if failed else 0)
    said_all = dict(filter(None, (package(p) for p in sys.argv[1:])))
    if len(said_all) == 3:
        together(said_all)
    if (ROOT.parent / ".git").exists():   # not in the copy that candidate.sh builds a second time
        repository()
    sys.exit(1 if failed else 0)
