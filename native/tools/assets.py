"""Prepare embedded assets offline from Classic's licensed fonts and vector shapes."""
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
import json
import subprocess
import resvg_py

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT.parent / "app"
OUT = ROOT / "art"
OUT.mkdir(exist_ok=True)
# Regular Instrument Serif is kept whole in art/ because the Classic subset
# lacks digits. Source https://github.com/google/fonts/tree/main/ofl/instrumentserif
# InstrumentSerif-Regular.ttf, SHA256 498efd461f6ddfcb7a111bf9a565709d2085d48201d501ead960d93e84ffbb88
# See app/font-instrument-serif-OFL.txt. The italic face is built as usual.
for family, weight in [("manrope", 200), ("manrope", 500), ("manrope", 600), ("geist", 500), ("manrope", 400), ("geist",400), ("geist",600), ("instrument-serif-italic",400), ("instrument-sans",500), ("hanken",300), ("hanken",400), ("hanken",500), ("hanken",600), ("sora",100), ("sora",400), ("sora",500), ("sora",600)]:
    font = TTFont(APP / f"font-{family}.woff2", recalcTimestamp=False)
    if "fvar" in font:
        instantiateVariableFont(font, {"wght": weight}, inplace=True)
    if (family, weight) in (("manrope", 200), ("sora", 100)):
        # Bake the same tabular numerals requested by Classic's clock CSS.
        table = font["GSUB"].table
        feature = next(rec.Feature for rec in table.FeatureList.FeatureRecord if rec.FeatureTag == "tnum")
        mapping = table.LookupList.Lookup[feature.LookupListIndex[0]].SubTable[0].mapping
        for cmap in font["cmap"].tables:
            if cmap.isUnicode():
                for code, name in cmap.cmap.items():
                    cmap.cmap[code] = mapping.get(name, name)
    font.flavor = None
    font.save(OUT / f"{family}-{weight}.ttf")

# Only the repository's local GLYPHS object is read, with no service or browser.
script = """
const fs=require('node:fs'), vm=require('node:vm');
const source=fs.readFileSync(process.argv[1],'utf8');
const shapes=vm.runInNewContext(source.slice(source.indexOf('var GLYPHS ='),source.indexOf('var GLYPH_MENU'))+';GLYPHS');
console.log(JSON.stringify(shapes));
"""
icons = json.loads(subprocess.check_output(["node", "-e", script, APP / "src/js/calm.js"]))
for name, glyph in icons.items():
    assert name.isalpha()
    # Round caps and joins come from ".tile svg" in home.css.
    svg = '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 64 64" stroke-linecap="round" stroke-linejoin="round">' + glyph["svg"].replace("currentColor", "#fff") + "</svg>"
    (OUT / (name + ".png")).write_bytes(resvg_py.svg_to_bytes(svg_string=svg))

# The live tile uses the white foreground of Classic's own Live icon.
live = (APP / "src/js/live.js").read_text().split("<svg ", 1)[1].split("</svg>",1)[0]
svg = '<svg xmlns="http://www.w3.org/2000/svg" width="176" height="152" viewBox="21 32 88 76">' + live.split("/>",1)[1] + "</svg>"
(OUT / "live.png").write_bytes(resvg_py.svg_to_bytes(svg_string=svg))

script = """
const fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(process.argv[1],'utf8');
const ctx=vm.createContext({});
vm.runInContext(src,ctx);
console.log(JSON.stringify(Object.fromEntries(Object.keys(ctx.ICONS).map(k=>[k,ctx.svg(k)]))));
"""
buttons=json.loads(subprocess.check_output(["node","-e",script,APP / "src/js/core.js"]))
for key, svg in buttons.items():
    svg=svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" ').replace("currentColor","#fff")
    (OUT / ("bar-"+key+".png")).write_bytes(resvg_py.svg_to_bytes(svg_string=svg))

# "All apps" under the dock. Same path and stroke as #more in Classic.
svg='<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>'
(OUT / "chevron.png").write_bytes(resvg_py.svg_to_bytes(svg_string=svg))

# A tick for menu rows: the bundled typefaces have none.
(OUT / "bar-check.png").write_bytes(resvg_py.svg_to_bytes(svg_string=svg.replace("M6 9l6 6 6-6", "M5 13l4.5 4.5L19 7")))

# At home: the same drawing as in picker/app/index.html.
house='M4 11l8-7 8 7M6.5 9.5V20h11V9.5M10 20v-5.5h4V20'
(OUT / "bar-house.png").write_bytes(resvg_py.svg_to_bytes(svg_string=svg.replace("M6 9l6 6 6-6", house).replace('stroke-width="2"', 'stroke-width="1.8"')))

# The delete key of Find, as in find.js.
svg='<svg xmlns="http://www.w3.org/2000/svg" width="192" height="144" viewBox="0 0 32 24" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><path d="M2 12 10 3H30V21H10Z M15 8L23 16 M23 8L15 16"/></svg>'
(OUT / "bar-delete.png").write_bytes(resvg_py.svg_to_bytes(svg_string=svg))
