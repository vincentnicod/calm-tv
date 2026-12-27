"""Is a folder a whole candidate? Read only, and the same for every candidate, old or new:

python3 verify.py FOLDER [--build COMMIT]   exactly the files its SHA256SUMS names, unchanged; one package of each of the three parts; FILES,
                                            COMMIT, the builds the packages name and trial.sh belong together. With --build all three have
                                            to name that commit (the candidate from before the review does not: only its service did)
python3 verify.py --pair A B                two builds have the same three packages, byte for byte

What is in the packages is for audit.py, and whether they work for the rehearsals."""
import contextlib
import hashlib
import io
import json
import re
import subprocess
import sys
from pathlib import Path

sys.dont_write_bytecode = True
import audit  # noqa: E402

PARTS = [audit.NATIVE, audit.LIVE, audit.MANAGER]
failed = 0


def said(name, problems):
    global failed
    print(("FAIL " if problems else "ok   ") + name + "".join("\n     " + p for p in problems))
    failed += bool(problems)


def three(names):
    """What is wrong with a set of package files, by name: one of each part and no other."""
    ipk = sorted(n for n in names if n.endswith(".ipk"))
    problems = [f"{part}: {len(found)} packages" for part in PARTS
                for found in [[n for n in ipk if n.startswith(part + "_")]] if len(found) != 1]
    return problems + ["not expected: " + n for n in ipk if n.split("_")[0] not in PARTS]


def pair(a, b):
    sets = [{f.name: f.read_bytes() for f in Path(folder).glob("*.ipk")} for folder in (a, b)]
    said("each build has the three packages", [f"{side}: {p}" for side, s in zip(("first", "second"), sets) for p in three(s)])
    said("both builds are the same, byte for byte", ["only in one: " + n for n in sorted(set(sets[0]) ^ set(sets[1]))]
         + ["different: " + n for n in sorted(set(sets[0]) & set(sets[1])) if sets[0][n] != sets[1][n]])


def named(files):
    """The builds a package says it is from."""
    says = {data.decode().strip() for name, (_, data) in files.items() if name.endswith("/BUILD")}
    says |= {json.loads(data).get("build", "") for name, (_, data) in files.items() if name.endswith("/parts.json")}
    return says - {""}


def whole(folder, build):
    there = sorted(folder.iterdir())
    lines = (folder / "SHA256SUMS").read_text().splitlines()
    sums = [re.fullmatch(r"([0-9a-f]{64})  ([\w.-]+)", line) for line in lines]
    manifest = {m[2]: m[1] for m in sums if m}
    names = {f.name for f in there} - {"SHA256SUMS"}
    said(f"its manifest names each of its {len(names)} files once, and no other",
         [f"no line of a manifest: {line!r}" for line, m in zip(lines, sums) if not m]
         + ["named twice"] * (len(manifest) != len(lines) and all(sums))
         + ["missing: " + n for n in sorted(set(manifest) - names)] + ["not named: " + n for n in sorted(names - set(manifest))]
         + ["no plain file: " + f.name for f in there if f.is_symlink() or not f.is_file()])
    said("every file is as its checksum says", ["changed: " + n for n in sorted(names & set(manifest))
                                                 if hashlib.sha256((folder / n).read_bytes()).hexdigest() != manifest[n]])
    said("three packages, the trial's script, FILES and COMMIT", three(names)
         + ["missing: " + n for n in ("trial.sh", "FILES", "COMMIT") if n not in names]
         + ["not expected: " + n for n in sorted(names) if not n.endswith(".ipk") and n not in ("trial.sh", "FILES", "COMMIT")])
    if failed:
        return
    commit = (folder / "COMMIT").read_text()
    said("it is of one commit: " + commit.strip(), [] if re.fullmatch(r"[0-9a-f]{12}\n", commit) else ["COMMIT names none"])
    commit = commit.strip()
    if build:
        said("the one that was asked for", [] if build == commit else [f"asked for {build}"])
    ipk, problems = sorted(folder.glob("*.ipk")), []
    for path in ipk:
        control, files, _ = audit.members(path)
        app = re.search(rb"^Package: (\S+)$", control["./control"], re.M)[1].decode()
        problems += [f"{path.name} is {app}"] * (not path.name.startswith(app + "_"))
        says = named(files)
        problems += [f"{app} is of build {b}" for b in sorted(says - {commit})] + [f"{app} names no build"] * (not says and bool(build))
    said("so are the packages", problems)
    text = io.StringIO()
    with contextlib.redirect_stdout(text):
        audit.files(ipk)
    said("FILES has every file of the packages", [] if text.getvalue() == (folder / "FILES").read_text() else ["it is of other packages"])
    script = subprocess.run(["git", "show", commit + ":native/trial/trial.sh"], cwd=audit.ROOT, capture_output=True)
    if script.returncode and not build:
        print("n/a  the script of that commit: git does not know it here")
    else:
        same = not script.returncode and script.stdout == (folder / "trial.sh").read_bytes()
        said("trial.sh is the script of that commit", [] if same else ["it is another one, or git does not know the commit"])


if __name__ == "__main__":
    args = sys.argv[1:]
    try:
        if len(args) == 3 and args[0] == "--pair":
            pair(*args[1:])
        elif len(args) == 1 or len(args) == 3 and args[1] == "--build" and args[2]:
            whole(Path(args[0]), args[2] if len(args) == 3 else None)
        else:
            sys.exit(__doc__)
    except Exception as e:  # half a package, an unreadable file: whatever it is, this is no candidate
        said("it can be read", [f"{type(e).__name__}: {e}"])
    sys.exit(1 if failed else 0)
