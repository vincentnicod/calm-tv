"""Compare Classic and OpenGL screenshots at 1080p, for the named designs or all.

Editorial needs a Mac: Classic takes its digits from Georgia there."""
import sys
import numpy as np
from compare import root, load, bounds

regions = {
    "verre": {
        "bar": (80, 45, 540, 132, 130),
        "time": (1640, 50, 1850, 134, 145),
        "tiles": (90, 716, 1830, 934, 207),
        "caption": (80, 937, 1000, 998, 145),
    },
    "editorial": {
        "bar": (540, 60, 1840, 164, 108),
        "time": (84, 170, 850, 402, 135),
        "date": (84, 402, 500, 450, 128),
        "names": (80, 735, 1430, 886, 58),
        "line": (80, 886, 970, 904, 105),
        "hint": (780, 946, 1140, 1030, 110),
    },
}

# Designs drawn from the theme schema. "dark" regions have dark text on a light ground.
schema = {
    "lin": {
        "time": (90, 84, 400, 206, 110, "dark"),
        "date": (90, 212, 400, 250, 170, "dark"),
        "bar": (690, 100, 1840, 150, 170, "dark"),
        "names": (90, 815, 1500, 852, 170, "dark"),
        "hint": (860, 960, 1060, 1024, 170, "dark"),
    },
    "aurore": {
        "time": (600, 240, 1300, 450, 150, "light"),
        "date": (700, 470, 1200, 512, 110, "light"),
        "bar": (1400, 50, 1850, 130, 130, "light"),
        "dock": (300, 845, 1610, 975, 140, "light"),
        "name": (300, 976, 900, 1010, 140, "light"),
    },
    # The system face: Helvetica Neue in Classic on a Mac, Arial or its metric twin here.
    "calm": {
        "time": (90, 70, 420, 170, 140, "light"),
        "date": (90, 178, 420, 212, 110, "light"),
        "bar": (1400, 60, 1850, 130, 130, "light"),
        "names": (110, 760, 1800, 812, 120, "light"),
        "hint": (860, 960, 1060, 1024, 110, "light"),
    },
    "original": {
        "time": (90, 54, 380, 130, 140, "light"),
        "bar": (380, 54, 1840, 130, 150, "light"),
        "name": (90, 168, 900, 262, 160, "light"),
        "dock": (70, 330, 1840, 600, 150, "light"),
        "grid": (90, 640, 790, 810, 150, "light"),
    },
}


def verify_schema(theme):
    for state in ["home", "right", "grid"]:
        frames = [load(root / f"{kind}-{theme}" / (state + ".png")) for kind in ("classic", "native")]
        difference = np.abs(frames[0] - frames[1]).mean(2)
        far = (difference > 60).mean() * 100
        print(f"{theme} {state} frame RGB {difference.mean():.2f} far pixels {far:.2f}%")
        assert difference.mean() < 2.5 and far < 1.2, "frame"
        for name, (x, y, r, b, cut, tone) in schema[theme].items():
            if state == "grid" and name in ("names", "hint", "dock") + (("name",) if theme == "aurore" else ()):
                continue
            m, n = [(f[y:b, x:r].mean(2) > cut) == (tone == "light") for f in frames]
            delta = bounds(n) - bounds(m)
            ratio = n.sum() / m.sum()
            print(f"  {name} shift {delta} area {ratio:.2f}")
            assert abs(delta).max() <= 6 and 0.75 < ratio < 1.35, name


def verify(theme):
    for state in ["home", "right"]:
        frames = [load(root / f"{kind}-{theme}" / (state + ".png")) for kind in ("classic", "native")]
        for name, (x,y,r,b,cut) in regions[theme].items():
            a,c=[f[y:b,x:r] for f in frames]
            m,n=[f.mean(2)>cut for f in (a,c)]
            delta=bounds(n)-bounds(m)
            ratio=n.sum()/m.sum()
            error=np.abs(a-c).mean()
            print(f"{theme} {state} {name} RGB {error:.2f} shift {delta} area {ratio:.2f}")
            assert error<14 and abs(delta).max()<=15 and 0.60<ratio<1.4, name
        for frame in frames:
            if theme=="verre":
                assert (frame[941:978, 160:460].max()>200)==(state=="home")
            else:
                assert (frame[893, 144:270].mean()>100)==(state=="home")
    grid=load(root / f"native-{theme}" / "grid.png")
    assert (grid[440:,245:462].mean(2)>225).sum()>900, "missing grid focus"

if __name__ == "__main__":
    for theme in sys.argv[1:] or [*regions, *schema]:
        (verify_schema if theme in schema else verify)(theme)
