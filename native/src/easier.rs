//! "Easier to see": stronger contrast, a clearer focus and larger text, for any design.
//! All are off until somebody chooses them. They work on the copy of the design that is
//! drawn: the chosen theme and its file stay as they are.
use crate::{
    clock::Phase,
    home::{Command, Home},
    menu::{Item, Page},
    navigation::Position,
    profile::Config,
    render::{Draw, Painter, ratio},
    scene::{contrast, mix, solid},
    schema::{Rgb, Spec},
};
use sdl2::rect::Rect;
use serde_json::Value;

/// The setting, and the list in Customise.
pub const KEY: &str = "easier";
/// How readable text has to be with the stronger contrast: small, and from 24 pixels.
pub const GOAL: f64 = 7.;
pub const GOAL_LARGE: f64 = 4.5;

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Easier {
    pub contrast: bool,
    pub focus: bool,
    pub text: bool,
}
/// One choice and whether it is on. None: all of them normal.
pub type Change = Option<(usize, bool)>;
/// Each choice: its name in the settings, the word that turns it on, and what it is
/// called in short, off and on.
const CHOICES: [(&str, &str, [&str; 3]); 3] = [
    (
        "contrast",
        "strong",
        ["Contrast", "Normal contrast", "Stronger contrast"],
    ),
    (
        "focus",
        "clear",
        ["Selection", "Normal selection", "Clearer selection"],
    ),
    ("text", "large", ["Text", "Normal text", "Larger text"]),
];
impl Easier {
    /// Anything that is not known here is normal.
    pub fn read(config: &Config) -> Self {
        let set = config.extra.get(KEY).unwrap_or(&Value::Null);
        let [contrast, focus, text] = CHOICES.map(|(name, on, _)| set[name] == on);
        Self {
            contrast,
            focus,
            text,
        }
    }
    fn each(&mut self) -> [&mut bool; 3] {
        [&mut self.contrast, &mut self.focus, &mut self.text]
    }
    fn with(mut self, change: Change) -> Self {
        let Some((i, on)) = change else {
            return Self::default();
        };
        *self.each()[i] = on;
        self
    }
    /// Only what is on is written. What a newer version keeps beside it stays.
    fn write(mut self, config: &mut Config) {
        let kept = config.extra.remove(KEY);
        let mut set = match kept {
            Some(Value::Object(set)) => set,
            _ => serde_json::Map::new(),
        };
        for ((name, word, _), on) in CHOICES.iter().zip(self.each()) {
            if *on {
                set.insert((*name).into(), (*word).into());
            } else {
                set.remove(*name);
            }
        }
        if !set.is_empty() {
            config.extra.insert(KEY.into(), set.into());
        }
    }
    /// The size of a text. What is large already does not grow: it would only push the
    /// rest aside.
    pub fn size(self, px: f64) -> f64 {
        if self.text {
            px.max((px * 1.18).min(60.))
        } else {
            px
        }
    }
    /// How strong a text that stands back is.
    pub fn soft(self, alpha: f64) -> f64 {
        if self.contrast {
            alpha.max(0.92)
        } else {
            alpha
        }
    }
    /// The design as it is drawn.
    pub fn dress(self, spec: &mut Spec) {
        let mut set = |key: &'static str, change: &dyn Fn(f64) -> f64| {
            let v = change(spec.num(key));
            spec.values.insert(key, v.into());
        };
        if self.contrast {
            set("surface.pillRing", &|v| v.max(0.34));
            set("surface.menuAlpha", &|v| v.max(0.96));
            set("effects.wallpaperDim", &|v| v.max(0.6));
            set("dock.dim", &|v| v.max(0.96));
        }
        if self.focus {
            // Together the room of `mark`, for the distance between dock and grid too.
            set("tile.ringWidth", &|_| 8.);
            set("tile.ringOffset", &|_| 6.);
        }
        if (self.focus || self.text) && !spec.on("shelf.show") {
            // The name under the tile in focus stays clear of the next row.
            let gap = spec.num("grid.gapY").max(64.);
            spec.values.insert("grid.gapY", gap.into());
        }
        if self.contrast {
            let [r, g, b] = accent(spec.color("colors.accent"), spec.color("colors.night"));
            let hex = format!("#{r:02x}{g:02x}{b:02x}");
            spec.values.insert("colors.accent", hex.into());
        }
    }
}

/// An accent that text can be read on. It moves away from the ground of the design, so that
/// a ring of it stands out better too.
fn accent(c: Rgb, night: Rgb) -> Rgb {
    let far = contrast(night);
    let steps = (0..=20).map(|i| mix(c, far, i as f32 / 20.));
    let good = |c: &Rgb| ratio(*c, contrast(*c)) >= GOAL && ratio(*c, night) >= GOAL_LARGE;
    let mut steps = steps.filter(good);
    steps.next().unwrap_or(far)
}
/// `c`, moved away from `ground` until it is `goal` apart from it.
pub(crate) fn apart(c: Rgb, ground: Rgb, goal: f64) -> Rgb {
    let far = if ratio([255; 3], ground) > ratio([0; 3], ground) {
        [255; 3]
    } else {
        [0; 3]
    };
    let mut steps = (0..=20).map(|i| mix(c, far, i as f32 / 20.));
    steps.find(|c| ratio(*c, ground) >= goal).unwrap_or(far)
}
/// How far a design's own picture goes back into the ground colour, so that white text
/// can be read all over it. Measured on the pictures (see the test).
pub(crate) fn shade(scene: &str, phase: Phase) -> f64 {
    match (scene, phase) {
        ("lac", Phase::Dawn | Phase::Dusk) => 0.4,
        ("lac", Phase::Day) => 0.5,
        ("brume", Phase::Day) => 0.6,
        ("brume", Phase::Dawn | Phase::Dusk) => 0.55,
        _ => 0.,
    }
}

/// What `mark` may use beside a tile that grows by `scale`: up to the next one, which is
/// `gap` away. It never gets thinner than one can see.
pub(crate) fn room(width: u32, gap: i32, scale: f64) -> i32 {
    let grown = f64::from(width) * (scale - 1.) / 2.;
    let room = (f64::from(gap) - grown) / scale;
    (room as i32).clamp(9, 14)
}
/// The clearer focus: a ring as wide as there is room for, between two lines of the
/// opposite shade. It shows by its form and its brightness on any ground, not only by its
/// colour. `room` is what may be used outside of `r`; a negative one draws inside.
pub(crate) fn mark(p: &mut Painter, r: Rect, radius: u32, colour: Rgb, room: i32) -> Draw {
    let line = if room.abs() >= 12 { 3 } else { 2 };
    let width = (room.unsigned_abs()).saturating_sub(2 * line).max(3);
    let whole = width + 2 * line;
    let (all, round) = if room < 0 {
        (r, radius)
    } else {
        let size = (r.width() + 2 * whole, r.height() + 2 * whole);
        (
            Rect::from_center(r.center(), size.0, size.1),
            radius + whole,
        )
    };
    p.ring(all, round, whole, solid(contrast(colour)))?;
    let inner = Rect::from_center(r.center(), all.width() - 2 * line, all.height() - 2 * line);
    p.ring(inner, round.saturating_sub(line), width, solid(colour))
}

impl Home {
    /// How Home is drawn: what is being tried in the list, or what is kept.
    pub fn easier(&self) -> Easier {
        let kept = Easier::read(self.config());
        match self.previewed() {
            Some(Command::Easier(change)) => kept.with(*change),
            _ => kept,
        }
    }
    /// What the picture shows in focus. The list hides the button it was opened with, so
    /// the first app of the dock shows what a choice does.
    pub fn shown_focus(&self) -> Position {
        let open = self.menu.page().is_some_and(|p| p.mark == KEY);
        if open && !self.catalog().dock.is_empty() {
            return Position { row: 1, col: 0 };
        }
        self.nav.focus
    }
    /// What is on, for the row in Customise.
    pub(crate) fn easier_item(&self) -> Item<Command> {
        let w = self.words;
        let mut now = Easier::read(self.config());
        let on = CHOICES.iter().zip(now.each()).filter(|c| *c.1);
        let on: Vec<_> = on.map(|(c, _)| w.t(c.2[0])).collect();
        let detail = if on.is_empty() {
            w.t("Disabled").to_owned()
        } else {
            on.join(" · ")
        };
        Item::new(w.t("Easier to see"), Command::EasierMenu)
            .detail(detail)
            .stay()
    }
    fn easier_items(&self) -> Vec<Item<Command>> {
        let w = self.words;
        let mut now = Easier::read(self.config());
        let mut rows = vec![];
        for (i, (_, _, names)) in CHOICES.iter().enumerate() {
            let is = *now.each()[i];
            for on in [false, true] {
                let row = Item::new(
                    w.t(names[1 + usize::from(on)]),
                    Command::Easier(Some((i, on))),
                );
                rows.push(row.tick(is == on).stay());
            }
        }
        let reset = Item::new(w.t("Set all back to normal"), Command::Easier(None));
        rows.push(reset.icon("restore").stay());
        rows
    }
    /// As the list of designs: moving through it shows a choice behind it, OK keeps it and
    /// Back returns to what was kept. It stays open, for more than one choice.
    pub(crate) fn easier_menu(&mut self) {
        let mut page = Page::new(self.words.t("Easier to see"), self.easier_items()).mark(KEY);
        page.index = usize::from(Easier::read(self.config()).contrast);
        page.side = true;
        self.menu.open(page);
    }
    pub(crate) fn set_easier(&mut self, change: Change) {
        self.end_preview();
        self.edit(|c| Easier::read(c).with(change).write(c));
        let items = self.easier_items();
        for page in self.menu.marked(KEY) {
            page.renew(items.clone());
        }
        self.refresh_customise();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{scene, store::Store};

    #[test]
    fn white_text_can_be_read_on_every_landscape() {
        for phase in [Phase::Dawn, Phase::Day, Phase::Dusk, Phase::Night] {
            for (name, bytes, night) in [
                ("lac", phase.lake().1, [11, 13, 20]),
                ("brume", scene::brume(phase).0, [10, 18, 34]),
            ] {
                // As in the matrix: what is behind a few letters, not one bright pixel.
                let kind = image::imageops::FilterType::Triangle;
                let picture = image::load_from_memory(bytes).unwrap();
                let picture = picture.resize_exact(64, 36, kind).into_rgb8();
                let far = shade(name, phase) as f32;
                for (_, y, p) in picture.enumerate_pixels() {
                    let part = f64::from(y) / 36.;
                    // Between the buttons and the clock is no text, only the light.
                    let goal = if (0.12..0.62).contains(&part) {
                        3.
                    } else {
                        GOAL
                    };
                    let have = ratio([255; 3], mix(p.0, night, far));
                    assert!(have >= goal, "{name} {phase:?} at {part:.2}: {have:.2}");
                }
            }
        }
    }
    #[test]
    fn a_ring_ends_before_the_next_tile_in_every_design() {
        let store = Store::open(Some("../themes".into()));
        let all = store.list();
        assert!(all.len() >= 15, "{}", all.len());
        for spec in all {
            let easier = Easier {
                contrast: true,
                focus: true,
                text: true,
            };
            let mut dressed = spec.clone();
            easier.dress(&mut dressed);
            let n = |key: &str| dressed.num(key);
            let cols = n("grid.cols");
            let tile = (n("grid.width") - (cols - 1.) * n("grid.gapX")) / cols;
            for (w, gap, scale) in [
                (n("dock.w"), n("dock.gap"), n("dock.focusScale")),
                (tile, n("grid.gapX"), n("grid.focusScale")),
            ] {
                let room = f64::from(room(w as u32, gap as i32, scale));
                let over = w * (scale - 1.) / 2. + room * scale - gap;
                // The names in the tiles keep further from their edges than that.
                assert!(over <= 4., "{} {w}: {over:.1} over the next", spec.id);
            }
            // Off is off, to the last value.
            let mut same = spec.clone();
            Easier::default().dress(&mut same);
            assert_eq!(&same, spec);
        }
    }
    #[test]
    fn sizes_grow_but_not_without_end() {
        let on = Easier {
            text: true,
            ..Easier::default()
        };
        assert_eq!(on.size(30.).round(), 35.);
        assert_eq!((on.size(56.), on.size(230.)), (60., 230.));
        assert_eq!(Easier::default().size(30.), 30.);
    }
}
