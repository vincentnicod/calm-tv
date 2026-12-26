"""The licence texts of everything compiled into the native Home, for its package. Reads Cargo.lock's crates from disk only.

python3 notices.py prints what is in the package; package.py writes it as THIRD-PARTY.txt."""
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
TARGET = "armv7-unknown-linux-gnueabi"
REGISTRY = "registry+https://github.com/rust-lang/crates.io-index"
# Each expression of a crate must offer at least one of these for all of its parts. All allow use in an MIT project with a notice.
FINE = {"MIT", "Apache-2.0", "BSD-3-Clause", "BSD-2-Clause", "ISC", "Zlib", "0BSD", "Unicode-3.0", "Unlicense", "CC0-1.0"}
RUST = """Rust standard library, https://github.com/rust-lang/rust, MIT OR Apache-2.0
Copyright (c) The Rust Project Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
"""


def allowed(expression):
    """AND needs all its parts, OR one of them. Brackets hold an OR in the crates used here."""
    parts = re.split(r"\s+AND\s+(?![^(]*\))", expression)
    return all(any(x.strip("() ") in FINE for x in re.split(r"\s+OR\s+|/", part)) for part in parts)


def crates():
    """What the ARM build links, without build scripts and tests: [(package, folder)]."""
    out = subprocess.check_output(["cargo", "metadata", "--locked", "--offline", "--format-version", "1", "--filter-platform", TARGET],
                                  cwd=ROOT, stderr=subprocess.DEVNULL)
    data = json.loads(out)
    nodes = {n["id"]: n for n in data["resolve"]["nodes"]}
    packages = {p["id"]: p for p in data["packages"]}
    seen, todo = set(), [data["resolve"]["root"]]
    while todo:
        one = todo.pop()
        if one not in seen:
            seen.add(one)
            todo += [d["pkg"] for d in nodes[one]["deps"] if any(k["kind"] is None for k in d["dep_kinds"])]
    seen.discard(data["resolve"]["root"])
    lock = (ROOT / "Cargo.lock").read_text()
    result = []
    for p in sorted((packages[i] for i in seen), key=lambda p: (p["name"], p["version"])):
        name = f"{p['name']} {p['version']}"
        assert p["source"] == REGISTRY, f"{name} is not from crates.io"
        assert re.search(rf'name = "{re.escape(p["name"])}"\nversion = "{re.escape(p["version"])}"\nsource = "[^"]+"\nchecksum = "[0-9a-f]{{64}}"',
                         lock), f"{name} has no checksum"
        assert allowed(p["license"] or ""), f"{name}: {p['license']}"
        result.append((p, Path(p["manifest_path"]).parent))
    return result


def texts(folder):
    files = [f for f in sorted(folder.iterdir()) if f.is_file() and re.match(r"(?i)(un)?licen[cs]e|copying|notice|copyright", f.name)]
    files = [f for f in files if f.stat().st_size < 100_000]
    # The shortest that names its authors is enough where there is a choice. A NOTICE always comes along.
    mit = [f for f in files if re.search(r"(?i)mit", f.name)]
    chosen = (mit or files) if len(files) > 1 else files
    chosen += [f for f in files if re.match(r"(?i)notice|copyright", f.name) and f not in chosen]
    return [f.read_text(errors="replace").strip() for f in chosen]


def notices():
    out = ["Calm TV's native Home contains the following software. SDL and the typefaces have files of their own.", RUST]
    same = {}
    for package, folder in crates():
        found = texts(folder)
        title = f"{package['name']} {package['version']}, {package['repository'] or package['homepage'] or 'crates.io'}, {package['license']}"
        if not found:
            authors = ", ".join(re.sub(r"\s*<[^>]*>", "", a) for a in package["authors"]) or "its authors"
            found = [f"No licence file in the crate. Copyright {authors}. Licensed under {package['license']}."]
        same.setdefault("\n\n".join(found), []).append(title)
    for text, titles in same.items():
        out.append("\n".join(titles) + "\n\n" + text)
    return ("\n\n" + "-" * 100 + "\n\n").join(out) + "\n"


if __name__ == "__main__":
    text = notices()
    for package, folder in crates():
        print(f"{package['name']:24}{package['version']:12}{package['license']}" + ("" if texts(folder) else "   (no licence file)"))
    print(len(text), "characters", file=sys.stderr)
