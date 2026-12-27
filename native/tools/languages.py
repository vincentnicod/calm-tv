"""Compare Classic and native Home in every language. Local pictures only.

Run in native/ after `cargo build`. CHROME names the browser, as for tools/render-calm.mjs.
python3 tools/languages.py [target/release/calm-home] [locale ...]     without a path it tries the debug build"""
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from compare import root, program
from designs import picture as rows

native = root.parent
LANGUAGES = ["en-GB", "en-US", "fr-FR", "de-DE", "nl-NL", "es-ES"]
STATES = {"home": "", "right": "Right", "grid": "Right,Down"}


def prefix():
    return [] if os.environ.get("DISPLAY") or sys.platform == "darwin" else [
        "xvfb-run", "-a", "-s", "-screen 0 1920x1080x24"]


def check(app, port, theme, locale, fixture):
    out = root / "languages" / f"{theme}-{locale}-{fixture}"
    subprocess.run(["node", "../tools/render-calm.mjs", "--native-reference", "--locale", locale, "--fixture", fixture,
                    "--theme", theme, "--out", str(out)], cwd=native, check=True, stdout=subprocess.DEVNULL,
                   env={**os.environ, "CALMTV_CHECK_PORT": str(port)})
    bad = 0
    for state, keys in STATES.items():
        picture = out / f"native-{state}.png"
        subprocess.run([*prefix(), app, "--theme", theme, "--locale", locale, "--fixture", fixture,
                        "--play", keys, "--shot", str(picture)], cwd=native, check=True)
        difference = np.abs(rows(out, state, theme) - rows(out, f"native-{state}", theme)).mean(2)
        far = (difference > 60).mean() * 100
        print(f"{theme} {locale} {fixture} {state}: RGB {difference.mean():.2f}, far pixels {far:.2f}%", flush=True)
        if difference.mean() >= 2.5 or far >= 1.5:
            bad += 1
            print(f"FAIL {theme} {locale} {fixture} {state}: the picture differs", flush=True)
    return bad


def one(app, job):
    # A port of its own: three browsers look at three pages at the same time.
    number, case = job
    return check(app, 18821 + number % 3, *case)


if __name__ == "__main__":
    app, only = program()
    cases = [c for locale in only or LANGUAGES for c in [("lin", locale, "home"), ("calm", locale, "long")]]
    # Classic picks Original's glow after the picture when names replace icons, so it has short names here.
    cases += [(theme, "de-DE", "long") for theme in ["classic", "verre", "aurore"]] + [("original", "de-DE", "home")]
    lanes = [[job for job in enumerate(cases) if job[0] % 3 == lane] for lane in range(3)]
    with ThreadPoolExecutor(3) as pool:
        bad = sum(pool.map(lambda lane: sum(one(app, job) for job in lane), lanes))
    print(f"{len(cases)} cases in {len(STATES)} views, {bad} differ")
    sys.exit(bad > 0)
