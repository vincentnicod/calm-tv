//! Built-in and downloaded themes, and which one is chosen. The rules follow
//! helper/theme.js: a theme that cannot be used is left out, and an unknown
//! choice shows Paysage without forgetting what was saved.
//! Reads files only. Downloading stays with the service.
use crate::schema::{MAX_THEME, Spec, valid_id, wallpaper_name};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    io::Read,
    path::{Path, PathBuf},
};

pub const DEFAULT: &str = "classic";
const MAX_WALLPAPER: u64 = 1536 * 1024;
const MAX_THEMES: usize = 200;
macro_rules! shipped {
    ($($id:literal),*) => {
        [$(($id, include_bytes!(concat!("../../themes/", $id, "/theme.json")).as_slice())),*]
    };
}
/// In the order of Classic's Style menu.
const BUILTINS: [(&str, &[u8]); 7] = shipped!(
    "classic",
    "verre",
    "editorial",
    "lin",
    "aurore",
    "calm",
    "original"
);

fn hex(v: &Value) -> String {
    v.as_str()
        .filter(|v| {
            v.len() == 7 && v.starts_with('#') && v[1..].bytes().all(|b| b.is_ascii_hexdigit())
        })
        .map(str::to_ascii_lowercase)
        .unwrap_or_default()
}
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Choice {
    pub id: String,
    /// Empty for the theme's own accent.
    pub accent: String,
}
impl Choice {
    fn read(v: &Value) -> Self {
        Self {
            id: v["id"].as_str().unwrap_or("").into(),
            accent: hex(&v["accent"]),
        }
    }
    fn json(&self) -> Value {
        json!({"id": self.id, "accent": self.accent})
    }
}

/// Is this an image of the type its name says?
fn image_ok(name: &str, b: &[u8]) -> bool {
    b.len() >= 12
        && match name.rsplit('.').next() {
            Some("jpg") => b.starts_with(&[0xff, 0xd8]),
            Some("png") => &b[1..4] == b"PNG",
            Some("webp") => b.starts_with(b"RIFF") && &b[8..12] == b"WEBP",
            _ => false,
        }
}
fn bounded(path: &Path, max: u64) -> Option<Vec<u8>> {
    let mut bytes = vec![];
    // A directory, device or pipe under this name is not a theme file.
    if !std::fs::metadata(path).ok()?.is_file() {
        return None;
    }
    std::fs::File::open(path)
        .ok()?
        .take(max + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    (bytes.len() as u64 <= max).then_some(bytes)
}

pub struct Store {
    dir: Option<PathBuf>,
    themes: BTreeMap<String, Spec>,
}
impl Store {
    /// `dir` holds one folder per downloaded theme. None uses the built-in ones only.
    pub fn open(dir: Option<PathBuf>) -> Self {
        let mut store = Self {
            dir,
            themes: BUILTINS
                .iter()
                .filter_map(|(id, bytes)| Some((id.to_string(), Spec::parse(bytes, id)?)))
                .collect(),
        };
        store.reload();
        store
    }
    pub fn reload(&mut self) {
        self.themes.retain(|id, _| Self::builtin(id));
        let Some(dir) = self.dir.clone() else {
            return;
        };
        let mut raws = BTreeMap::new();
        for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            let id = entry.file_name().to_string_lossy().into_owned();
            if !valid_id(&id) || Self::builtin(&id) || raws.len() >= MAX_THEMES {
                continue;
            }
            let file = entry.path().join("theme.json");
            if let Some(raw) = bounded(&file, MAX_THEME as u64)
                .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
            {
                raws.insert(id, raw);
            }
        }
        for id in raws.keys() {
            self.build(id, &raws, &mut vec![]);
        }
    }
    /// A theme may extend another one, up to four levels and never itself.
    fn build(&mut self, id: &str, raws: &BTreeMap<String, Value>, stack: &mut Vec<String>) -> bool {
        if self.themes.contains_key(id) {
            return true;
        }
        let Some(raw) = raws.get(id) else {
            return false;
        };
        if stack.iter().any(|s| s == id) || stack.len() > 4 {
            return false;
        }
        let base = raw["extends"].as_str().filter(|v| valid_id(v));
        if let Some(base) = base {
            stack.push(id.into());
            let usable = self.build(base, raws, stack);
            stack.pop();
            if !usable {
                return false;
            }
        }
        let folder = self.dir.as_ref().map(|d| d.join(id));
        let wall = |name: &str| {
            folder
                .as_ref()
                .and_then(|f| bounded(&f.join(name), MAX_WALLPAPER))
                .is_some_and(|b| image_ok(name, &b))
        };
        let base = base.and_then(|b| self.themes.get(b));
        let Some(spec) = Spec::normalize(raw, id, base, wall) else {
            return false;
        };
        self.themes.insert(id.into(), spec);
        true
    }
    pub fn builtin(id: &str) -> bool {
        BUILTINS.iter().any(|b| b.0 == id)
    }
    pub fn get(&self, id: &str) -> Option<&Spec> {
        self.themes.get(id)
    }
    /// Built-in designs first, in their order, then the downloaded ones.
    pub fn list(&self) -> Vec<&Spec> {
        BUILTINS
            .iter()
            .filter_map(|(id, _)| self.themes.get(*id))
            .chain(self.themes.values().filter(|s| !Self::builtin(&s.id)))
            .collect()
    }
    /// The usable choice in a configuration, falling back to Paysage.
    pub fn current(&self, theme: &Value) -> Choice {
        let mut c = Choice::read(theme);
        if c.accent.is_empty() && theme["accent"].is_null() {
            // The service sends the resolved theme: its accent is a variable.
            let accent = hex(&theme["vars"]["--acc"]);
            let own = self.get(&c.id).map(|s| s.text("colors.accent").to_owned());
            if own.is_some_and(|own| own != accent) {
                c.accent = accent;
            }
        }
        if !self.themes.contains_key(&c.id) {
            c.id = DEFAULT.into();
        }
        c
    }
    pub fn previous(&self, theme: &Value) -> Option<Choice> {
        let c = Choice::read(&theme["prev"]);
        self.themes.contains_key(&c.id).then_some(c)
    }
    /// The design to draw, with the chosen accent. Always succeeds.
    pub fn design(&self, choice: &Choice) -> Spec {
        let mut spec = self
            .get(&choice.id)
            .unwrap_or(&self.themes[DEFAULT])
            .clone();
        if !choice.accent.is_empty() {
            spec.values
                .insert("colors.accent", choice.accent.clone().into());
        }
        spec
    }
    /// The new `theme` setting, or None for an unknown theme or a bad accent. Another
    /// theme brings its own accent.
    pub fn choose(&self, theme: &Value, id: &str, accent: Option<&str>) -> Option<Value> {
        self.get(id)?;
        let now = self.current(theme);
        let accent = match accent {
            Some("") => String::new(),
            Some(v) => Some(hex(&v.into())).filter(|v| !v.is_empty())?,
            None if id == now.id => now.accent.clone(),
            None => String::new(),
        };
        if id == now.id && accent == now.accent {
            return Some(theme.clone());
        }
        let mut next = Choice {
            id: id.into(),
            accent,
        }
        .json();
        next["prev"] = now.json();
        Some(next)
    }
    pub fn revert(&self, theme: &Value) -> Option<Value> {
        let mut back = self.previous(theme)?.json();
        back["prev"] = self.current(theme).json();
        Some(back)
    }
    /// The wallpaper's bytes, checked again when it is read.
    pub fn wallpaper(&self, spec: &Spec) -> Option<Vec<u8>> {
        let name = spec.text("effects.wallpaper");
        if !wallpaper_name(name) {
            return None;
        }
        let bytes = bounded(&self.dir.as_ref()?.join(&spec.id).join(name), MAX_WALLPAPER)?;
        image_ok(name, &bytes).then_some(bytes)
    }
}
