"""What is the same as in Classic's page, checked in four separate ways, each with its own result:

repeat      two starts of the native Home with the same keys give the same picture (says nothing about Classic).
            Letters that no packaged font has stay with the first system font that was opened for them, so
            Japanese and Chinese names can look a little different when another view was drawn first
likeness    the native picture and Classic's: same time, apps, language, 1920 x 1080 and fonts of this computer
readable    every text of the native picture reaches WCAG AA (the rules of tools/contrast.mjs)
interaction the same keys move the focus to the same place in both

Run in native/ after `cargo build`, with CHROME as for tools/render-calm.mjs. About a minute and a half:
python3 tools/parity.py [target/release/calm-home] [design-locale-fixture ...]
Without a path it tries the debug build.
The results are in target/parity/report.json. What differs is there as a picture too: Classic, native and the difference, framed."""
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from pathlib import Path
import json
import os
import platform
import subprocess
import sys
import numpy as np
from PIL import Image, ImageDraw
from compare import root, load, program
from designs import LOWER, NAME, WIDER

native = root.parent
out = root / "parity"
BUILT_IN = ["classic", "verre", "editorial", "lin", "aurore", "calm", "original"]
LANGUAGES = ["en-GB", "en-US", "fr-FR", "de-DE", "nl-NL", "es-ES"]
# The same keys in both, one after the other from Home
STATES = {"home": "", "right": "Right", "grid": "Right,Down", "bar": "Right,Down,Up,Up"}
STEPS = [("home", "right"), ("right", "grid"), ("grid", "bar")]
CASES = [(d, "fr-FR", "home") for d in BUILT_IN]
CASES += [(d, locale, "home") for d in ("classic", "lin") for locale in LANGUAGES if locale != "fr-FR"]
CASES += [(d, "de-DE", f) for d in ("classic", "lin") for f in ("long", "scripts")]
# The most a pixel may differ on average (of 255), and the share of pixels in % that may be clearly different.
# Each a little over what the design measures: one limit for all would miss a wrong focus in a calm design.
LIMITS = {"classic": (1.8, 1.0), "verre": (0.9, 0.3), "editorial": (2.8, 2.0), "lin": (2.5, 1.4), "aurore": (1.8, 0.75),
          "calm": (1.4, 0.7), "original": (2.0, 1.05)}


def box(mask):
    y, x = mask.nonzero()
    return [int(v) for v in (x.min(), y.min(), x.max() + 1, y.max() + 1)] if len(y) else None


def frame(file, design):
    image = load(file)
    if design in LOWER:
        image[NAME] = 0
    return image


def beside(case, state, a, b, far):
    """Classic, native and where they differ, with the rectangle that holds all of it."""
    area = box(far) or [0, 0, 1920, 1080]
    sheet = Image.new("RGB", (1920 * 3 + 40, 1080), "red")
    parts = [a, b, np.repeat((far * 255)[:, :, None], 3, 2)]
    for i, part in enumerate(parts):
        image = Image.fromarray(part.astype(np.uint8))
        ImageDraw.Draw(image).rectangle(area, outline="red", width=3)
        sheet.paste(image, (i * 1940, 0))
    file = out / f"{'-'.join(case)}-{state}-differs.png"
    sheet.resize((sheet.width // 3, 360)).save(file)
    return area, file.name


def draw(app, job):
    number, case = job
    design, locale, fixture = case
    folder = out / "-".join(case)
    folder.mkdir(parents=True, exist_ok=True)
    env = {**os.environ, "CALMTV_CHECK_PORT": str(18841 + number)}
    subprocess.run(["node", "../tools/render-calm.mjs", "--native-reference", "--locale", locale, "--fixture", fixture,
                    "--theme", design, "--out", str(folder)], cwd=native, env=env, check=True, stdout=subprocess.DEVNULL)
    views = [["--themes", "../themes", "--theme", design, "--locale", locale, "--fixture", fixture, "--play", keys, "--shot",
              str(folder / f"native-{state}.png")] for state, keys in STATES.items()]
    texts = []
    for i, turn in enumerate((views, views)):  # again in another program
        tour = folder / f"tour-{i}.txt"
        tour.write_text("\n".join(json.dumps([a.replace(".png", "~.png") if i else a for a in v]) for v in turn))
        run = subprocess.run([app, "--tour", str(tour)], cwd=native, check=True, capture_output=True, text=True)
        if not i:
            texts = [json.loads(line)["texts"] for line in run.stdout.splitlines()]
    result = {"repeat": [], "likeness": {}, "readable": [], "interaction": {}}
    theirs, ours = {}, {}
    for state, seen in zip(STATES, texts):
        a = theirs[state] = frame(folder / f"{state}.png", design)
        b = ours[state] = frame(folder / f"native-{state}.png", design)
        if (load(folder / f"native-{state}.png") != load(folder / f"native-{state}~.png")).any():
            result["repeat"].append(state)
        change = np.abs(a - b).mean(2)
        entry = {"mean": round(float(change.mean()), 2), "far": round(float((change > 60).mean() * 100), 2)}
        mean, share = LIMITS[design]
        if entry["mean"] >= mean or entry["far"] >= share:
            entry["area"], entry["picture"] = beside(case, state, a, b, change > 60)
        result["likeness"][state] = entry
        for t in seen:
            if t["ratio"] < (3 if t["size"] >= 24 or t["bold"] and t["size"] >= 19 else 4.5):
                result["readable"].append([state, t["text"], t["size"], t["ratio"]])
    for before, after in STEPS:
        boxes = [box(np.abs(p[after] - p[before]).mean(2) > 40) for p in (theirs, ours)]
        shift = max(abs(x - y) for x, y in zip(*boxes)) if all(boxes) else None
        entry = {"classic": boxes[0], "native": boxes[1], "shift": shift}
        if shift is None or shift > WIDER.get(design, 6):
            far = np.abs(theirs[after] - ours[after]).mean(2) > 60
            _, entry["picture"] = beside(case, after, theirs[after], ours[after], far)
        result["interaction"][f"{before} to {after}"] = entry
    return "-".join(case), result


if __name__ == "__main__":
    out.mkdir(parents=True, exist_ok=True)
    app, only = program()
    cases = [c for c in CASES if not only or "-".join(c) in only]
    bad = {"repeat": [], "likeness": [], "readable": [], "interaction": []}
    report = {"environment": {"program": app, "computer": platform.platform(), "clock": "2026-12-22 19:42", "size": "1920x1080",
                              "fonts": "of this computer, the same for both"}, "cases": {}}
    with ThreadPoolExecutor(3) as pool:
        for name, r in pool.map(partial(draw, app), enumerate(cases)):
            report["cases"][name] = r
            bad["repeat"] += [f"{name} {s}" for s in r["repeat"]]
            bad["likeness"] += [f"{name} {s} {e}" for s, e in r["likeness"].items() if "picture" in e]
            bad["readable"] += [f"{name} {t}" for t in r["readable"]]
            bad["interaction"] += [f"{name} {s} {e}" for s, e in r["interaction"].items() if "picture" in e]
            worst = max(r["likeness"].values(), key=lambda e: e["mean"])
            print(f"{name:20} worst picture {worst['mean']:.2f} / {worst['far']:.2f}%, focus within "
                  f"{max(e['shift'] if e['shift'] is not None else 9999 for e in r['interaction'].values())} px")
    # CALMTV_OUT: the folder of a run of accept.mjs. The pictures stay in target/parity
    (Path(os.environ.get("CALMTV_OUT") or out) / "report.json").write_text(json.dumps(report, indent=1, ensure_ascii=False))
    for kind, found in bad.items():
        print(f"{'FAIL' if found else 'ok  '} {kind}: {len(cases)} cases, {len(found)} differences")
        for line in found:
            print("     " + line)
    sys.exit(any(bad.values()))
