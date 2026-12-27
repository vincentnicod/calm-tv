"""Compare rendered UI regions against Classic, ignoring tiny JPEG decoder differences."""
from pathlib import Path
import subprocess
import sys
from PIL import Image
import numpy as np

root = Path(__file__).resolve().parents[1] / "target"
regions = {
    "toolbar": (500, 45, 1860, 125, 110),
    "time": (80, 690, 520, 842, 145),
    "date": (80, 843, 480, 889, 115),
    "dock": (72, 898, 1180, 1010, 140),
    "caption": (62, 1011, 620, 1060, 140),
}


def program():
    """The Home to try, and the other arguments. An argument with a / is its path in native/; the default is the debug build, for quick work.
    Says which one it is (tools/program.mjs)."""
    paths, rest = [[a for a in sys.argv[1:] if ("/" in a) == path] for path in (True, False)]
    app = (paths or ["target/debug/calm-home"])[0]
    if len(paths) > 1:
        sys.exit("one program at a time: " + " ".join(paths))
    if subprocess.run(["node", "tools/program.mjs", app, Path(sys.argv[0]).name], cwd=root.parent).returncode:
        sys.exit(1)
    return app, rest


def load(path):
    with Image.open(path) as image:
        assert image.size == (1920, 1080), path
        return np.asarray(image.convert("RGB"), dtype=np.int16)


def bounds(mask):
    y, x = mask.nonzero()
    assert len(y), "missing foreground"
    return np.array([x.min(), y.min(), x.max(), y.max()])


def compare(name):
    classic, native = [load(root / folder / name) for folder in ("classic", "native")]
    print(name)
    for area, (x, y, right, bottom, threshold) in regions.items():
        a, b = [frame[y:bottom, x:right] for frame in (classic, native)]
        first, second = [f.mean(2) > threshold for f in (a, b)]
        error = np.abs(a - b).mean()
        shift = bounds(second) - bounds(first)
        ratio = second.sum() / first.sum()
        print(f"{area:8} mean absolute RGB error {error:5.2f}   edge deltas {shift}   area ratio {ratio:.2f}")
        assert error < 15 and abs(shift).max() <= 6 and 0.70 < ratio < 1.30, area
    for index in range(5):
        x = 96 + index * 218
        for frame in [classic, native]:
            selected = frame[955:971, x+18:x+32].mean() > 180
            assert selected == (index == int(name == "right.png")), "focus mismatch"


if __name__ == "__main__":
    for frame in ("home.png", "right.png"):
        compare(frame)
