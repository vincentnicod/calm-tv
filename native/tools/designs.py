"""Home of every shipped design next to Classic's page, with the first and with the second app of the dock focused. Local pictures only.

Run in native/ after `cargo build`, with CHROME as for tools/render-calm.mjs. About a minute for all of them:
python3 tools/designs.py [target/release/calm-home] [design ...]     without a path it tries the debug build"""
from concurrent.futures import ThreadPoolExecutor
from functools import partial
import json
import os
import subprocess
import numpy as np
from compare import root, load, program

native = root.parent
index = json.loads((native / "../themes/index.json").read_text())
# Here the large name stands lower than in Classic, where it touches the date: its rows are left out.
LOWER = {"original", "still", "midnight", "oled", "warm", "large", "compact"}
NAME = slice(125, 330)
# Names in the row of Éditorial are a few pixels wider each, so the last one ends further right.
# Original's buttons are in Helvetica Neue in the browser and in the narrower Arial here.
WIDER = {"editorial": 24, "original": 18}


def picture(folder, file, name):
    image = load(folder / f"{file}.png")
    if name in LOWER:
        image[NAME] = 0
    return image


def moved(folder, name):
    """The box of what changes when the focus goes from the first to the second app."""
    change = np.abs(picture(folder, "home", name) - picture(folder, "right", name)).mean(2) > 40
    y, x = change.nonzero()
    low = y >= 330 if name in LOWER else y >= 0
    return np.array([x[low].min(), y[low].min(), x[low].max(), y[low].max()])


def draw(app, job):
    number, name = job
    out, ours = root / f"classic-{name}", root / f"ours-{name}"
    ours.mkdir(parents=True, exist_ok=True)
    env = {**os.environ, "CALMTV_CHECK_PORT": str(18801 + number)}
    subprocess.run(["node", "../tools/render-calm.mjs", "--native-reference", "--locale", "fr-FR", "--out", str(out),
                    "--theme", name], cwd=native, env=env, check=True, stdout=subprocess.DEVNULL)
    for file, keys in (("home", []), ("right", ["--play", "Right"])):
        subprocess.run([app, "--themes", "../themes", "--theme", name, *keys,
                        "--shot", str(ours / f"{file}.png")], cwd=native, check=True, stdout=subprocess.DEVNULL)
    result = []
    for file in ("home", "right"):
        difference = np.abs(picture(out, file, name) - picture(ours, file, name)).mean(2)
        result.append((difference.mean(), (difference > 60).mean() * 100))
    return name, result, moved(out, name), moved(ours, name)


if __name__ == "__main__":
    app, names = program()
    names = names or [t["id"] for t in index["themes"]]
    bad = []
    # Three browsers at once are enough for a Mac that does something else too.
    with ThreadPoolExecutor(3) as pool:
        for name, result, theirs, ours in pool.map(partial(draw, app), enumerate(names)):
            shift = np.abs(ours - theirs).max()
            text = ", ".join(f"{at} RGB {mean:.2f} far {far:.2f}%" for at, (mean, far) in zip(("first", "second"), result))
            print(f"{name:10} {text}, focus moves within {shift} px of Classic's  {theirs} {ours}")
            if any(mean >= 3.5 or far >= 2 for mean, far in result):
                bad.append(f"{name}: the picture differs")
            if shift > WIDER.get(name, 4):
                bad.append(f"{name}: the focus is somewhere else")
    assert not bad, bad
