//! Classic's theme schema. Themes are data: every key has a type, a range and a
//! default, unknown keys are ignored and invalid ones keep the inherited value.
//! Ported from helper/themeschema.js, which stays the reference (tests/themes.rs).
use serde_json::Value;
use std::collections::BTreeMap;

pub const MAX_THEME: usize = 32 * 1024;

pub enum Kind {
    Color(&'static str),
    /// A colour or null for "the accent".
    Focus,
    Num(f64, f64, f64),
    Int(f64, f64, f64),
    Auto(f64, f64),
    Enum(&'static [&'static str], &'static str),
    Bool(bool),
    File,
}
use Kind::{Auto, Bool, Color, Enum, File, Focus, Int, Num};

const POS: &[&str] = &["left", "center", "right"];
const EDGE: &[&str] = &["top", "bottom"];
/// Every key a theme may set, with what it may be.
pub const SCHEMA: &[(&str, Kind)] = &[
    ("colors.night", Color("#07080b")),
    ("colors.panel", Color("#14161b")),
    ("colors.ink", Color("#f5f6f8")),
    ("colors.accent", Color("#f5f6f8")),
    ("colors.focus", Focus),
    ("colors.pill", Color("#ffffff")),
    ("surface.pillAlpha", Num(0., 0.6, 0.09)),
    ("surface.pillRing", Num(0., 0.8, 0.1)),
    ("surface.pillRadius", Int(0., 60., 32.)),
    ("surface.menuAlpha", Num(0.5, 1., 0.97)),
    ("surface.rowRadius", Int(0., 50., 30.)),
    (
        "type.font",
        Enum(
            &[
                "default",
                "serif",
                "mono",
                "manrope",
                "geist",
                "instrument",
                "hanken",
                "sora",
            ],
            "default",
        ),
    ),
    ("type.display", Enum(&["", "instrument-serif"], "")),
    ("type.scale", Num(0.8, 1.3, 1.)),
    ("clock.show", Bool(true)),
    ("clock.date", Bool(true)),
    ("clock.layout", Enum(&["inline", "stack"], "inline")),
    ("clock.anchor", Enum(EDGE, "top")),
    ("clock.align", Enum(POS, "left")),
    ("clock.x", Int(0., 900., 96.)),
    ("clock.y", Int(0., 900., 54.)),
    ("clock.scale", Num(0.6, 4.5, 1.)),
    ("clock.dateCase", Enum(&["normal", "caps"], "normal")),
    ("clock.dateScale", Num(0.6, 2., 1.)),
    ("clock.tracking", Num(-0.1, 0.1, -0.02)),
    ("clock.weight", Int(100., 800., 600.)),
    ("bar.show", Bool(true)),
    (
        "bar.style",
        Enum(&["pill", "round", "flat", "text", "caps"], "pill"),
    ),
    ("bar.labels", Enum(&["auto", "show", "hide"], "auto")),
    ("bar.anchor", Enum(EDGE, "top")),
    ("bar.align", Enum(POS, "right")),
    ("bar.x", Int(0., 900., 96.)),
    ("bar.y", Int(0., 900., 54.)),
    ("bar.size", Int(40., 100., 64.)),
    ("bar.gap", Int(4., 40., 16.)),
    ("shelf.show", Bool(true)),
    ("shelf.align", Enum(POS, "left")),
    ("shelf.x", Int(0., 900., 96.)),
    ("shelf.y", Int(0., 900., 150.)),
    ("shelf.scale", Num(0.4, 1.6, 1.)),
    ("dock.anchor", Enum(EDGE, "top")),
    ("dock.align", Enum(POS, "left")),
    ("dock.x", Int(0., 900., 96.)),
    ("dock.y", Auto(0., 1000.)),
    ("dock.count", Int(3., 8., 4.)),
    ("dock.w", Int(120., 500., 408.)),
    ("dock.h", Int(60., 300., 230.)),
    ("dock.gap", Int(8., 60., 32.)),
    ("dock.radius", Int(0., 80., 36.)),
    ("dock.panel", Num(0., 0.6, 0.)),
    ("dock.panelPad", Int(0., 60., 24.)),
    ("dock.lift", Int(0., 40., 10.)),
    ("dock.focusScale", Num(1., 1.3, 1.05)),
    (
        "dock.style",
        Enum(&["tile", "card", "logo", "glass", "paper", "word"], "tile"),
    ),
    ("dock.focus", Enum(&["ring", "fill", "lift"], "ring")),
    ("dock.dim", Num(0.3, 1., 1.)),
    ("grid.mode", Enum(&["below", "push", "overlay"], "below")),
    ("grid.dockUp", Int(0., 700., 220.)),
    ("grid.align", Enum(&["left", "center"], "left")),
    ("grid.cols", Int(4., 14., 10.)),
    ("grid.tileH", Int(80., 240., 151.)),
    ("grid.gapX", Int(6., 60., 24.)),
    ("grid.gapY", Int(6., 60., 26.)),
    ("grid.radius", Int(0., 100., 34.)),
    ("grid.x", Int(0., 900., 96.)),
    ("grid.width", Int(600., 1920., 1728.)),
    ("grid.y", Auto(0., 1000.)),
    ("grid.clipTop", Int(0., 600., 300.)),
    ("grid.focusScale", Num(1., 1.4, 1.12)),
    ("grid.overlayDim", Num(0., 1., 0.95)),
    ("grid.overlayH", Int(200., 900., 510.)),
    ("tile.gloss", Num(0., 1., 0.)),
    ("tile.border", Num(0., 0.6, 0.)),
    ("tile.ringWidth", Int(0., 10., 4.)),
    ("tile.ringOffset", Int(0., 14., 4.)),
    ("effects.glow", Num(0., 1., 1.)),
    ("effects.glowColor", Enum(&["app", "accent"], "app")),
    ("effects.speed", Num(0., 2., 1.)),
    ("effects.wallpaper", File),
    ("effects.wallpaperDim", Num(0., 0.9, 0.4)),
    (
        "effects.scene",
        Enum(&["", "lac", "brume", "ardoise", "lin", "aurore"], ""),
    ),
    ("effects.timeOfDay", Bool(false)),
];

pub type Rgb = [u8; 3];
fn hex(v: &str) -> Option<String> {
    let digits = v.strip_prefix('#')?;
    (digits.len() == 6 && digits.bytes().all(|b| b.is_ascii_hexdigit()))
        .then(|| v.to_ascii_lowercase())
}
pub fn rgb(v: &str) -> Rgb {
    let n = u32::from_str_radix(v.trim_start_matches('#'), 16).unwrap_or(0);
    [(n >> 16) as u8, (n >> 8) as u8, n as u8]
}
/// Relative luminance. Above 0.35 a surface takes dark text.
pub fn luminance(c: Rgb) -> f64 {
    let [r, g, b] = c.map(|v| {
        let v = f64::from(v) / 255.;
        if v <= 0.03928 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    });
    0.2126 * r + 0.7152 * g + 0.0722 * b
}
fn round(v: f64) -> f64 {
    (v + 0.5).floor() // JavaScript's Math.round
}

/// jpg, png or webp in the theme's own folder. Never a path.
pub fn wallpaper_name(v: &str) -> bool {
    v.rsplit_once('.').is_some_and(|(stem, ext)| {
        ["jpg", "png", "webp"].contains(&ext)
            && (1..=40).contains(&stem.len())
            && stem
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
    })
}
pub fn valid_id(v: &str) -> bool {
    (1..=30).contains(&v.len())
        && v.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

impl Kind {
    fn default(&self) -> Value {
        match *self {
            Color(v) | Enum(_, v) => v.into(),
            Num(_, _, v) | Int(_, _, v) => v.into(),
            Bool(v) => v.into(),
            File => "".into(),
            Focus | Auto(..) => Value::Null,
        }
    }
    /// The checked value, or None to keep the inherited one.
    fn check(&self, v: &Value) -> Option<Value> {
        let clamp = |lo: f64, hi: f64| v.as_f64().map(|n| n.clamp(lo, hi));
        match *self {
            Color(_) => hex(v.as_str()?).map(Value::from),
            Focus | Auto(..) if v.is_null() || v == "" => Some(Value::Null),
            Focus => hex(v.as_str()?).map(Value::from),
            Num(lo, hi, _) => clamp(lo, hi).map(Value::from),
            Int(lo, hi, _) | Auto(lo, hi) => clamp(lo, hi).map(|n| round(n).into()),
            Enum(list, _) => v.as_str().filter(|s| list.contains(s)).map(|_| v.clone()),
            Bool(_) => v.as_bool().map(Value::from),
            File => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Spec {
    pub id: String,
    pub name: String,
    pub author: String,
    pub description: String,
    pub values: BTreeMap<&'static str, Value>,
}
impl Spec {
    /// The open grid covers or moves the dock, so Back closes it first.
    pub fn grid_folds(&self) -> bool {
        self.text("grid.mode") != "below" || self.text("dock.anchor") == "bottom"
    }
    /// `wallpaper` confirms that a named file exists and is a valid image.
    pub fn normalize(
        raw: &Value,
        id: &str,
        base: Option<&Spec>,
        wallpaper: impl Fn(&str) -> bool,
    ) -> Option<Self> {
        if !(raw.is_object() || raw.is_array()) || !valid_id(id) {
            return None;
        }
        let mut values = base.map_or_else(
            || {
                SCHEMA
                    .iter()
                    .map(|(k, kind)| (*k, kind.default()))
                    .collect()
            },
            |b| b.values.clone(),
        );
        for (key, kind) in SCHEMA {
            let (group, name) = key.split_once('.')?;
            let Some(v) = raw.get(group).and_then(|g| g.get(name)) else {
                continue;
            };
            if let Some(v) = kind.check(v) {
                values.insert(key, v);
            } else if let (File, Some(file)) = (kind, v.as_str())
                && (file.is_empty() || (wallpaper_name(file) && wallpaper(file)))
            {
                values.insert(key, file.into());
            }
        }
        let text = |key: &str, fallback: &str, max| {
            raw[key]
                .as_str()
                .filter(|v| !v.is_empty())
                .unwrap_or(fallback)
                .chars()
                .take(max)
                .collect()
        };
        Some(Self {
            id: id.into(),
            name: text("name", id, 40),
            author: text("author", "", 60),
            description: text("description", "", 160),
            values,
        })
    }
    /// Never touches the network or a wallpaper file.
    pub fn parse(bytes: &[u8], id: &str) -> Option<Self> {
        if bytes.len() > MAX_THEME {
            return None;
        }
        Self::normalize(&serde_json::from_slice(bytes).ok()?, id, None, |_| false)
    }
    pub fn num(&self, key: &str) -> f64 {
        self.values[key].as_f64().unwrap_or_default()
    }
    pub fn int(&self, key: &str) -> i32 {
        self.num(key) as i32
    }
    pub fn auto(&self, key: &str) -> Option<i32> {
        self.values[key].as_f64().map(|n| n as i32)
    }
    pub fn text(&self, key: &str) -> &str {
        self.values[key].as_str().unwrap_or("")
    }
    pub fn on(&self, key: &str) -> bool {
        self.values[key] == true
    }
    pub fn color(&self, key: &str) -> Rgb {
        rgb(self.text(key))
    }
}
