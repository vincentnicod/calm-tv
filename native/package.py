"""Build and re-open a local ARM lab IPK. Never installs or contacts a device."""
import gzip
import hashlib
import io
import json
import os
import re
import subprocess
import tarfile
from pathlib import Path

from notices import notices

ROOT = Path(__file__).resolve().parent
TARGET = ROOT / "target"
APP = "com.calmtv.calm.native"
SONAME = "libSDL2-2.0.so.0"
LIB = TARGET / "sdl/lib" / SONAME
ELF = TARGET / "armv7-unknown-linux-gnueabi/release/calm-home"
PREFIX = "./usr/palm/applications/" + APP + "/"
MANIFEST = (ROOT / "appinfo.json").read_bytes()
VERSION = json.loads(MANIFEST)["version"]
# The commit, given by candidate.sh. Without one the package says that nobody knows where it is from.
BUILD = os.environ.get("CALMTV_BUILD", "").strip()
if BUILD and not re.fullmatch("[0-9a-f]{7,40}", BUILD):
    raise SystemExit("CALMTV_BUILD must be a commit hash")


def check(condition, message):
    if not condition:
        raise ValueError(message)


def ipk(app, version, arch, description, files):
    """One package: the app's own files under its folder, and nothing that runs at installation."""
    prefix = "./usr/palm/applications/" + app + "/"
    files = {prefix + name: content for name, content in files.items()}
    files["./usr/palm/packages/" + app + "/packageinfo.json"] = json.dumps(dict(id=app, app=app, version=version)).encode()
    control = (f"Package: {app}\nVersion: {version}\nArchitecture: {arch}\nSection: misc\n"
               f"Installed-Size: {sum(map(len, files.values())) // 1024 + 1}\n"
               f"Maintainer: Calm TV\nDescription: {description}\nwebOS-Package-Format-Version: 2\n")
    result = bytearray(b"!<arch>\n")
    for name, data in [("debian-binary", b"2.0\n"), ("control.tar.gz", archive({"./control": control.encode()})),
                       ("data.tar.gz", archive(files))]:
        result.extend(f"{name:16}{0:<12}{0:<6}{0:<6}{'100644':8}{len(data):<10}`\n".encode())
        result.extend(data)
        if len(data) % 2:
            result.extend(b"\n")
    return result


def archive(files):
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w", format=tarfile.GNU_FORMAT) as tar:
        for name, content in sorted(files.items()):
            item = tarfile.TarInfo(name)
            item.mode = 0o755 if name == PREFIX + "calm-home" else 0o644
            item.mtime = 1761000000
            item.size = len(content)
            tar.addfile(item, io.BytesIO(content))
    return gzip.compress(buf.getvalue(), mtime=0)


def protocols():
    """What Home speaks, and that the service of the same sources speaks it too."""
    ours = re.search(r"const PROTOCOLS: \(u64, u64\) = \((\d+), (\d+)\);", (ROOT / "src/link.rs").read_text())
    theirs = re.search(r"const PROTOCOLS = \{ from: (\d+), to: (\d+) \};", (ROOT.parent / "helper/native.js").read_text())
    (first, last), (oldest, newest) = (map(int, m.groups()) for m in (ours, theirs))
    check(max(first, oldest) <= min(last, newest), "Home and the service of these sources do not speak the same protocol")
    return {"from": first, "to": last}


def build():
    binary, sdl = ELF.read_bytes(), LIB.read_bytes()
    check(hashlib.sha256(sdl).hexdigest() == "f564f7da624cec47168300d017f3ec822f41b5096f0ce1c96873eecd8614d446",
          "Wrong SDL runtime")
    check(b"SDL Wayland video driver" in sdl, "Missing Wayland backend")
    files = {
        "appinfo.json": MANIFEST,
        "calm-home": binary,
        "lib/" + SONAME: sdl,
        "SDL-LICENSE.txt": (TARGET / "sdl/share/licenses/SDL2/LICENSE.txt").read_bytes(),
        "LICENSE": (ROOT.parent / "LICENSE").read_bytes(),
        "THIRD-PARTY.txt": notices().encode()
    }
    for name in ("icon.png", "largeIcon.png", "font-manrope-OFL.txt", "font-geist-OFL.txt", "font-instrument-serif-OFL.txt",
                 "font-instrument-sans-OFL.txt", "font-hanken-OFL.txt", "font-sora-OFL.txt"):
        files[name] = (ROOT.parent / "app" / name).read_bytes()
    # what it was built with (helper/matched.js)
    helper = (ROOT.parent / "helper/helper.js").read_text()
    service = re.search(r"const VERSION = '(\d+\.\d+\.\d+)'", helper).group(1)
    live = json.loads((TARGET / "live/appinfo.json").read_bytes())["version"]
    files["parts.json"] = json.dumps({"schema": 1, "build": BUILD, "service": service, "live": live,
                                      "protocols": protocols()}).encode()
    return ipk(APP, VERSION, "arm", "Local native lab", files)


def live():
    """Live TV, built from Classic's page by live/build.mjs."""
    files = {f.name: f.read_bytes() for f in sorted((TARGET / "live").iterdir())}
    check(set(files) == {"appinfo.json", "icon.png", "index.html", "largeIcon.png", "qrcode.js"}, "Unexpected Live TV files")
    files["LICENSE"] = (ROOT.parent / "LICENSE").read_bytes()
    if BUILD:  # two candidates can have the same version
        files["BUILD"] = (BUILD + "\n").encode()
    info = json.loads(files["appinfo.json"])
    check(info["id"] == "com.calmtv.live" and info["type"] == "web" and info["visible"] is False
          and "appCategory" not in info, "Wrong Live TV identity")
    return info, ipk(info["id"], info["version"], "all", "Live TV for Calm", files)


def verify(path):
    def ar(*args):
        return subprocess.check_output(["ar", *args])
    check(ar("t", path).splitlines() == [b"debian-binary", b"control.tar.gz", b"data.tar.gz"], "Unexpected IPK structure")
    with tarfile.open(fileobj=io.BytesIO(ar("p", path, "control.tar.gz"))) as tar:
        check(tar.getnames() == ["./control"], "Unexpected control scripts")
        check(b"Architecture: arm\n" in tar.extractfile("./control").read(), "Wrong package arch")
    with tarfile.open(fileobj=io.BytesIO(ar("p", path, "data.tar.gz"))) as tar:
        info = json.load(tar.extractfile(PREFIX + "appinfo.json"))
        check(info["id"] == APP and info["appCategory"] == ["home"] and info["type"] == "native", "Wrong Home identity")
        check(info.get("handlesRelaunch") and info.get("nativeLifeCycleInterfaceVersion") == 2
              and info.get("defaultWindowType") != "overlay", "Lifecycle mismatch")
        parts = json.load(tar.extractfile(PREFIX + "parts.json"))
        check(set(parts) == {"schema", "build", "service", "live", "protocols"}, "Missing matched versions")
        check(parts["build"] == BUILD and parts["protocols"] == protocols(), "Wrong build or protocols")
        main = PREFIX + info["main"]
        check(tar.getmember(main).mode == 0o755, "Main not executable")
        for name, original in [(main, ELF), (PREFIX + "lib/" + SONAME, LIB)]:
            check(tar.extractfile(name).read() == original.read_bytes(), "Payload mismatch")
            tool = TARGET / "sdk/arm-webos-linux-gnueabi_sdk-buildroot/bin/arm-webos-linux-gnueabi-readelf"
            report = subprocess.check_output([tool, "-hd", original], text=True)
            for marker in ("ELF32", "ARM", "soft-float ABI"):
                check(marker in report, "Missing " + marker)
            if original == ELF:
                check("[" + SONAME + "]" in report and "[$ORIGIN/lib]" in report, "Runtime path mismatch")


if __name__ == "__main__":
    subprocess.check_call(["node", ROOT / "live/build.mjs"])
    out = TARGET / f"{APP}_{VERSION}_arm.ipk"
    out.write_bytes(build())
    verify(out)
    print("Verified local lab package", out.name, hashlib.sha256(out.read_bytes()).hexdigest())
    info, data = live()
    out = TARGET / f"{info['id']}_{info['version']}_all.ipk"
    out.write_bytes(data)
    print("Local Live TV package", out.name, hashlib.sha256(data).hexdigest())
