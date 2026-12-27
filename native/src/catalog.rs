//! Transform a helper inventory into display data without modifying saved favourites.
use crate::{
    layout::Dock,
    profile::{App, Snapshot},
    words::Words,
};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

pub const NATIVE_ID: &str = "com.calmtv.calm.native";
/// Live TV, Classic's own player in an app of its own (live/).
pub const LIVE_ID: &str = "com.calmtv.live";
const PLAYER: &[&str] = &[
    "iptv",
    "smarters",
    "stbemu",
    "stb emu",
    "ott navigator",
    "ottnavigator",
    "ottplayer",
    "ott player",
    "televizo",
    "tivimate",
    "iboplayer",
    "ibo player",
    "stz",
];
const TV: &[&str] = &[
    "canal +",
    "canal+",
    "directv",
    "joyn",
    "kpn",
    "magenta tv",
    "magentatv",
    "meo go",
    "molotov",
    "movistar",
    "orange tv",
    "pickx",
    "sky go",
    "sling",
    "stream tv",
    "sunrise",
    "telenet",
    "telia",
    "virgin tv",
    "vodafone",
    "waipu",
    "xfinity",
    "yettel",
    "zattoo",
    "ziggo",
];
const GLYPHS: &[&str] = &[
    "youtube", "iptv", "spotify", "tv", "hdmi", "film", "music", "sport",
];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Card {
    pub id: String,
    pub label: String,
    pub glyph: String,
    pub input: Option<u16>,
    pub off: bool,
    /// The HDMI card's device is connected.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub on: bool,
}
#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
pub struct Catalog {
    pub dock: Vec<Card>,
    pub grid: Vec<Card>,
}

impl Catalog {
    pub fn find(&self, id: &str) -> Option<&Card> {
        self.dock.iter().chain(&self.grid).find(|c| c.id == id)
    }

    /// In English and with the number of places the service names.
    pub fn from_snapshot(s: &Snapshot) -> Self {
        Self::build(s, s.config.dock_limit(), &Words::default())
    }
    /// `limit` is the number of dock places of the design in use.
    pub fn build(s: &Snapshot, limit: usize, words: &Words) -> Self {
        let col = words.collator();
        let cfg = &s.config;
        let mut seen = HashSet::new();
        let mut apps: Vec<_> = s
            .apps
            .iter()
            .filter(|a| {
                !matches!(a.id.as_str(), "" | NATIVE_ID | "__live" | "__hdmi") && seen.insert(&a.id)
            })
            .collect();
        let hdmi_app = App {
            id: "__hdmi".into(),
            title: match &s.card {
                Some((name, ..)) => name.clone(),
                None => words.t("HDMI").into(),
            },
            ..App::default()
        };
        let live_app = App {
            id: "__live".into(),
            title: words.t("Live TV").into(),
            ..App::default()
        };
        apps.push(&hdmi_app);
        if cfg.live_on() {
            apps.push(&live_app);
        }
        let first = |terms: &[&str], exclude: Option<&str>| {
            apps.iter()
                .copied()
                .filter(|a| {
                    if a.id.starts_with('_')
                        || a.input.unwrap_or(0) > 0
                        || Some(a.id.as_str()) == exclude
                    {
                        return false;
                    }
                    let title = a.title.to_ascii_lowercase();
                    terms.iter().any(|term| title.contains(term))
                })
                .min_by(|a, b| col.compare(&a.title, &b.title))
                .map(|a| a.id.as_str())
        };
        let iptv = first(PLAYER, None);
        let television = first(TV, iptv);
        let available: Vec<_> = apps.iter().map(|a| a.id.as_str()).collect();
        let hidden: Vec<_> = cfg.hidden.iter().map(String::as_str).collect();
        let saved: Vec<_> = cfg.dock.iter().map(String::as_str).collect();
        let dock = Dock {
            available: &available,
            hidden: &hidden,
            saved: &saved,
            television,
            iptv,
        }
        .visible(limit);
        let card = |a: &App| {
            let id = a.id.as_str();
            let spotify = a
                .title
                .to_ascii_lowercase()
                .strip_prefix("spotify")
                .is_some_and(|tail| {
                    !tail.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_')
                });
            let (label, glyph) = if id == "__hdmi" || a.input.unwrap_or(0) > 0 {
                (a.title.as_str(), "hdmi")
            } else if id == "youtube.leanback.v4" {
                ("YouTube", if a.title == "YouTube" { "" } else { "youtube" })
            } else if Some(id) == iptv {
                ("IPTV", "iptv")
            } else if id.starts_with("spotify") || spotify {
                ("Spotify", "spotify")
            } else {
                (a.title.as_str(), "")
            };
            let custom = cfg.tiles.get(id);
            let label = custom
                .and_then(|t| t.label.as_deref())
                .filter(|v| !v.is_empty())
                .unwrap_or(label);
            let glyph = custom.and_then(|t| t.icon.as_deref()).unwrap_or(glyph);
            Card {
                id: id.into(),
                label: label.into(),
                glyph: if GLYPHS.contains(&glyph) {
                    glyph.into()
                } else {
                    String::new()
                },
                input: match (&s.card, id) {
                    (Some((_, port, _)), "__hdmi") => Some(*port),
                    _ => a.input,
                },
                off: a.off,
                on: id == "__hdmi" && s.card.as_ref().is_some_and(|c| c.2),
            }
        };
        let mut grid: Vec<_> = apps
            .iter()
            .filter(|a| !hidden.contains(&a.id.as_str()) && !dock.contains(&a.id.as_str()))
            .map(|a| card(a))
            .collect();
        let usage = |c: &Card| s.usage.get(&c.id).copied().unwrap_or_default();
        grid.sort_by(|a, b| {
            let difference = usage(b) - usage(a);
            if cfg.sort.as_deref() != Some("alpha") && difference.abs() > 1e-9 {
                difference.total_cmp(&0.)
            } else {
                col.compare(&a.label, &b.label)
            }
        });
        let dock = dock
            .into_iter()
            .filter_map(|id| apps.iter().find(|a| a.id == id).map(|a| card(a)))
            .collect();
        Self { dock, grid }
    }
}
