//! Home drawn from a theme description. Follows helper/themeschema.js (resolve)
//! and app/src/css/home.css, so shipped and downloaded themes share one path.
use crate::{
    catalog::{Card, Catalog},
    clock::{Clock, Phase},
    easier::{self, Easier},
    help,
    home::Button,
    icons::{self, Icons, Kind},
    inputs,
    menu::Page,
    motion::{Frame, Track},
    navigation::Position,
    pictures::Picture,
    render::{Draw, Line, Painter, Style, WHITE, face, ratio, rounded},
    schema::{Rgb, Spec, luminance},
    weather,
    words::Words,
};
use sdl2::{
    pixels::Color,
    rect::{Point, Rect},
};
use std::sync::Arc;
mod places;

const CHEVRON: &[u8] = include_bytes!("../art/chevron.png");
const LIVE: Rgb = [239, 79, 95];
pub(crate) fn brume(phase: Phase) -> (&'static [u8], &'static [u8]) {
    macro_rules! scene {
        ($part:literal) => {
            (
                include_bytes!(concat!("../../app/scene-brume", $part, ".jpg")),
                include_bytes!(concat!("../../app/scene-brume", $part, "-glass.jpg")),
            )
        };
    }
    match phase {
        Phase::Dawn => scene!("-aube"),
        Phase::Day => scene!("-jour"),
        Phase::Dusk => scene!(""),
        Phase::Night => scene!("-nuit"),
    }
}
fn icon(name: &str) -> Option<&'static [u8]> {
    Some(match name {
        "youtube" => include_bytes!("../art/youtube.png"),
        "live" => include_bytes!("../art/live.png"),
        "hdmi" => include_bytes!("../art/hdmi.png"),
        "iptv" => include_bytes!("../art/iptv.png"),
        "spotify" => include_bytes!("../art/spotify.png"),
        "tv" => include_bytes!("../art/tv.png"),
        "sport" => include_bytes!("../art/sport.png"),
        "film" => include_bytes!("../art/film.png"),
        "music" => include_bytes!("../art/music.png"),
        _ => return None,
    })
}

/// Line drawings of the toolbar and menus. Unknown names show a grid, as in Classic.
pub(crate) fn line_icon(name: &str) -> (&'static str, &'static [u8]) {
    macro_rules! table {
        ($($key:literal),*) => {
            match name {
                $($key => ($key, include_bytes!(concat!("../art/bar-", $key, ".png")).as_slice()),)*
                _ => ("grid", include_bytes!("../art/bar-grid.png")),
            }
        };
    }
    table!(
        "switch", "search", "inputs", "settings", "quick", "edit", "tv", "hdmi", "power", "shield",
        "restore", "check", "delete", "house"
    )
}
/// What a text belongs to, for the report of tools/matrix.mjs.
fn part(name: &'static str, selected: bool) -> &'static str {
    match (name, selected) {
        ("grid", true) => "grid, focus",
        ("dock", true) => "dock, focus",
        ("bar", true) => "bar, focus",
        ("menu", true) => "menu, focus",
        _ => name,
    }
}
pub(crate) fn solid(c: Rgb) -> Color {
    Color::RGB(c[0], c[1], c[2])
}
pub(crate) fn alpha(c: Rgb, a: f64) -> Color {
    Color::RGBA(c[0], c[1], c[2], (a.clamp(0., 1.) * 255.).round() as u8)
}
fn black(a: f64) -> Color {
    alpha([0; 3], a)
}
/// Text on a surface of this colour, as Classic's --acc-ink.
pub(crate) fn contrast(c: Rgb) -> Rgb {
    if luminance(c) > 0.35 {
        [11, 12, 16]
    } else {
        [255; 3]
    }
}
/// A tile's own colours: background gradient, and the light it gives when focused.
pub(crate) struct Paint {
    /// The plain colour behind the small icon of a card.
    pub flat: Rgb,
    degrees: f32,
    stops: Vec<(f32, Color)>,
    light: Rgb,
}
fn colours(card: &Card, icons: &Icons) -> Paint {
    let two = |degrees, a: Rgb, b: Rgb, flat, light| Paint {
        flat,
        degrees,
        stops: vec![(0., solid(a)), (1., solid(b))],
        light,
    };
    match card.glyph.as_str() {
        "youtube" => two(
            160.,
            [255, 42, 79],
            [232, 0, 43],
            [255, 0, 51],
            [255, 0, 51],
        ),
        "iptv" => Paint {
            flat: [84, 66, 230],
            degrees: 140.,
            stops: vec![
                (0., Color::RGB(75, 108, 255)),
                (0.6, Color::RGB(138, 77, 255)),
                (1., Color::RGB(184, 77, 255)),
            ],
            light: [118, 92, 255],
        },
        "spotify" => two(
            150.,
            [46, 225, 111],
            [19, 164, 74],
            [30, 215, 96],
            [30, 215, 96],
        ),
        "tv" => two(
            140.,
            [43, 149, 255],
            [10, 91, 224],
            [20, 120, 255],
            [30, 130, 255],
        ),
        "hdmi" => two(
            160.,
            [59, 64, 77],
            [28, 31, 38],
            [48, 52, 62],
            [96, 108, 132],
        ),
        "film" => two(
            150.,
            [239, 59, 87],
            [163, 23, 58],
            [214, 38, 64],
            [226, 48, 74],
        ),
        "music" => two(
            150.,
            [39, 207, 120],
            [13, 138, 90],
            [22, 170, 100],
            [31, 196, 110],
        ),
        "sport" => two(
            150.,
            [255, 162, 36],
            [240, 87, 27],
            [255, 132, 0],
            [255, 140, 20],
        ),
        _ if card.id == "__live" => two(0., LIVE, LIVE, LIVE, [230, 35, 57]),
        _ => {
            let (flat, light) = if let Some(art) = icons.get(&card.id) {
                (art.flat, art.light)
            } else if icons.waiting(&card.id) {
                ([20, 22, 27], [74, 84, 112])
            } else {
                let h = icons::hue(&card.id);
                (icons::hsl(h, 0.4, 0.2), icons::hsl(h, 0.42, 0.42))
            };
            two(0., flat, flat, flat, light)
        }
    }
}
fn mark(card: &Card) -> Option<(&str, &'static [u8])> {
    let key = if card.id == "__live" && card.glyph.is_empty() {
        "live"
    } else {
        card.glyph.as_str()
    };
    icon(key).map(|bytes| (key, bytes))
}

pub struct Scene {
    pub(crate) spec: Spec,
    pub easier: Easier,
    pub(crate) ink: Rgb,
    pub(crate) accent: Rgb,
    pub(crate) accent_ink: Rgb,
    focus: Rgb,
    push: bool,
    overlay: bool,
    dock_top: i32,
    grid_top: i32,
    view_top: i32,
    blur: Option<(Phase, image::RgbImage)>,
    wallpaper: Option<Vec<u8>>,
    own: Own,
    /// Label and icon of each toolbar button.
    bar: Vec<(String, String)>,
    words: Words,
    icons: Icons,
    /// Milliseconds, for what moves by itself. None keeps it still.
    pub now: Option<u64>,
    /// The tile OK is held on, and the app being opened.
    pub held: Option<Position>,
    pub opening: Option<String>,
    /// What is said while Home has been empty for long (help.rs).
    pub help: Option<[String; 3]>,
    /// How strong the labels without a pill of their own are.
    quiet: f64,
}
/// The person's own picture behind the design, how dark it is made and for what goal.
#[derive(Debug, Default)]
enum Own {
    #[default]
    None,
    /// On its way: the plain colour, rather than the design's picture for a moment.
    Waiting,
    Picture(Arc<Picture>, f64, f64),
}
/// The size of a tile while OK is held on it.
const PRESSED: f32 = 0.96;
/// How wide a list is.
const WIDE: u32 = 760;
/// Where an app's icon is drawn. Each place has its own rules in Classic's home.css.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Place {
    Grid,
    Dock,
    /// The small square of a card and of the Remote buttons.
    Badge,
    /// One colour on the dock's own ground.
    Logo {
        height: u32,
        dark: bool,
    },
}
impl Scene {
    pub fn new(spec: Spec) -> Self {
        Self::with(spec, Easier::default())
    }
    /// The design with the choices of "Easier to see".
    pub fn with(mut spec: Spec, easier: Easier) -> Self {
        easier.dress(&mut spec);
        let bottom = spec.text("dock.anchor") == "bottom";
        let overlay = spec.text("grid.mode") == "overlay";
        let push = !overlay && (bottom || spec.text("grid.mode") == "push");
        let pad = Self::pad(&spec);
        let height = spec.int("dock.h") + 2 * pad;
        let y = spec.auto("dock.y").unwrap_or(if bottom { 68 } else { 360 });
        let dock_top = if bottom { 1080 - y - height } else { y };
        let view_top = if overlay {
            0
        } else {
            spec.int("grid.clipTop").min(if push {
                dock_top.min(spec.int("grid.dockUp"))
            } else {
                dock_top
            })
        };
        // The names under the plain tiles of a dock end 52 px below them. The focused tile of the first row stays clear of them.
        let names = !spec.on("shelf.show") && spec.text("dock.style") == "tile";
        let grown = spec.num("grid.focusScale")
            * f64::from(
                spec.int("grid.tileH")
                    + 2 * (spec.int("tile.ringWidth") + spec.int("tile.ringOffset")),
            );
        let above = ((grown - f64::from(spec.int("grid.tileH"))) / 2.).ceil() as i32;
        let end = 54 + easier.size(28.).round() as i32 - 28;
        let room = if names { 60.max(end - pad + above) } else { 60 };
        let grid_top = spec.auto("grid.y").unwrap_or(if overlay {
            290
        } else {
            dock_top + height + room
        });
        let accent = spec.color("colors.accent");
        Self {
            ink: spec.color("colors.ink"),
            accent,
            accent_ink: contrast(accent),
            quiet: 0.62,
            focus: if spec.values["colors.focus"].is_null() {
                accent
            } else {
                spec.color("colors.focus")
            },
            push,
            overlay,
            dock_top,
            grid_top,
            view_top,
            blur: None,
            wallpaper: None,
            own: Own::None,
            bar: vec![],
            words: Words::default(),
            icons: Icons::default(),
            now: None,
            held: None,
            opening: None,
            help: None,
            easier,
            spec,
        }
    }
    pub fn with_wallpaper(mut self, bytes: Option<Vec<u8>>) -> Self {
        self.wallpaper = bytes;
        self
    }
    /// The person's own picture instead of the design's. `goal`: how readable text on it
    /// has to be. True when it is another one than before.
    pub fn set_own(&mut self, picture: Option<&Arc<Picture>>, wanted: bool, goal: f64) -> bool {
        let next = match picture {
            Some(p) => {
                let (ink, night) = (self.ink, self.spec.color("colors.night"));
                if let Own::Picture(old, _, g) = &self.own
                    && old.id == p.id
                    && *g == goal
                {
                    return false;
                }
                Own::Picture(p.clone(), p.dim(ink, night, goal), goal)
            }
            None if wanted => Own::Waiting,
            None => Own::None,
        };
        let same = matches!(
            (&next, &self.own),
            (Own::None, Own::None) | (Own::Waiting, Own::Waiting)
        );
        self.own = next;
        if !same {
            self.blur = None;
        }
        !same
    }
    pub fn dimmed(&self) -> Option<f64> {
        match &self.own {
            Own::Picture(_, dim, _) => Some(*dim),
            _ => None,
        }
    }
    pub fn set_bar(&mut self, bar: &[Button], words: Words) {
        self.bar = bar
            .iter()
            .map(|b| (b.label.clone(), b.icon.clone()))
            .collect();
        self.words = words;
    }
    pub fn id(&self) -> &str {
        &self.spec.id
    }
    fn pad(spec: &Spec) -> i32 {
        if spec.num("dock.panel") > 0. {
            spec.int("dock.panelPad")
        } else {
            0
        }
    }
    pub fn columns(&self) -> usize {
        self.spec.int("grid.cols") as usize
    }
    /// Where scrolled rows disappear, and the first row's distance from there.
    pub fn view_top(&self) -> i32 {
        self.view_top
    }
    pub fn grid_offset(&self) -> i32 {
        self.grid_top - self.view_top
    }
    pub fn speed(&self) -> f64 {
        self.spec.num("effects.speed")
    }
    pub fn track(&self, cards: usize) -> Track {
        let tile = self.spec.int("grid.tileH");
        let step = tile + self.spec.int("grid.gapY");
        if self.overlay {
            let height = self.spec.int("grid.overlayH");
            Track::Overlay { height, step, tile }
        } else if self.push {
            let up = (self.dock_top - self.spec.int("grid.dockUp")).max(0);
            let first = self.grid_top - up;
            Track::Push {
                up,
                first,
                step,
                tile,
            }
        } else {
            Track::Below {
                top: self.grid_top - self.view_top,
                view: 1080 - self.view_top,
                rows: cards.div_ceil(self.columns()) as i32,
                step,
                tile,
            }
        }
    }
    fn size(&self, px: f64) -> u16 {
        self.fixed(px * self.spec.num("type.scale"))
    }
    /// A size that no design changes.
    pub(crate) fn fixed(&self, px: f64) -> u16 {
        self.easier.size(px).round() as u16
    }
    /// The second colour of text.
    pub(crate) fn soft(&self, a: f64) -> Color {
        alpha(self.ink, self.easier.soft(a))
    }
    pub(crate) fn style(&self, weight: u16, px: f64, tracking: f64) -> Style {
        let size = self.size(px);
        Style {
            face: face(self.spec.text("type.font"), weight),
            size,
            tracking: (f64::from(size) * tracking) as f32,
        }
    }
    fn serif(&self) -> bool {
        self.spec.text("type.display") == "instrument-serif"
    }
    fn word(&self, selected: bool) -> Style {
        let mut style = self.style(400, 64., -0.01);
        if self.serif() {
            style.face = if selected { 8 } else { 7 };
        }
        style
    }
    fn backdrop(&mut self, p: &mut Painter, phase: Phase) -> Draw {
        let screen = Rect::new(0, 0, 1920, 1080);
        let phase = if self.spec.on("effects.timeOfDay") {
            phase
        } else {
            Phase::Dusk
        };
        let scene = self.spec.text("effects.scene");
        let picture: Option<&'static [u8]> = match scene {
            "lac" => Some(phase.lake().1),
            "brume" => Some(brume(phase).0),
            "ardoise" => Some(include_bytes!("../../app/scene-ardoise.jpg")),
            "lin" => Some(include_bytes!("../../app/scene-lin.jpg")),
            "aurore" => Some(include_bytes!("../../app/scene-aurore.jpg")),
            _ => None,
        };
        let shade = if self.easier.contrast {
            easier::shade(scene, phase)
        } else {
            0.
        };
        let own = match &self.own {
            Own::None => None,
            Own::Waiting => return Ok(()),
            Own::Picture(picture, dim, _) => Some((picture.clone(), *dim)),
        };
        if let Some((picture, dim)) = own {
            let night = self.spec.color("colors.night");
            if p.scenery(&format!("own/{}", picture.id), || picture.full())
                .is_ok()
            {
                p.canvas.set_draw_color(alpha(night, dim));
                p.canvas.fill_rect(None)?;
            }
            if self.blur.is_none() && self.spec.text("dock.style") == "glass" {
                self.blur = Some((phase, picture.frosted(night, dim)));
            }
            return Ok(());
        }
        if let Some(bytes) = &self.wallpaper {
            // An image that cannot be drawn leaves the plain background.
            if p.backdrop(&format!("wallpaper/{}", self.spec.id), bytes, screen)
                .is_ok()
            {
                let dim = self.spec.num("effects.wallpaperDim");
                p.canvas
                    .set_draw_color(alpha(self.spec.color("colors.night"), dim));
                p.canvas.fill_rect(None)?;
            }
        } else if let Some(bytes) = picture {
            // Paler over the ground colour, not under one more layer.
            let tint = alpha([255; 3], 1. - shade);
            p.picture(&format!("scene/{scene}/{phase:?}"), bytes, screen, tint)?;
        }
        if self.spec.text("dock.style") == "glass" && self.blur.as_ref().map(|b| b.0) != Some(phase)
        {
            let copy: Option<&'static [u8]> = match scene {
                "brume" => Some(brume(phase).1),
                "aurore" => Some(include_bytes!("../../app/scene-aurore-glass.jpg")),
                _ => None,
            };
            self.blur = match copy {
                Some(bytes) => {
                    let glass = image::load_from_memory(bytes).map_err(|e| e.to_string())?;
                    let mut glass = glass.into_rgb8();
                    if shade > 0. {
                        let night = self.spec.color("colors.night");
                        glass
                            .pixels_mut()
                            .for_each(|p| p.0 = mix(p.0, night, shade as f32));
                    }
                    Some((phase, glass))
                }
                None => None,
            };
        }
        Ok(())
    }
    /// Weather shows over the designs' own pictures only.
    fn landscape(&self) -> bool {
        let scene = self.spec.text("effects.scene");
        matches!(self.own, Own::None)
            && self.wallpaper.is_none()
            && !scene.is_empty()
            && scene != "none"
    }
    /// Milliseconds between two pictures of what moves by itself.
    pub fn pace(&self, clock: &Clock) -> Option<u64> {
        self.now?;
        clock.sky.filter(|_| self.landscape()).map(|s| s.0.pace())
    }
    pub fn draw(
        &mut self,
        p: &mut Painter,
        catalog: &Catalog,
        frame: Frame,
        clock: &Clock,
    ) -> Draw {
        let night = self.spec.color("colors.night");
        p.clear(solid(night));
        self.backdrop(p, clock.phase)?;
        self.quiet = 0.62;
        if let Some((sky, dark)) = clock.sky.filter(|_| self.landscape()) {
            // Small labels in front of clouds and rain are stronger than in Classic.
            self.quiet = 0.92;
            let night = self.spec.on("effects.timeOfDay") && clock.phase == Phase::Night;
            // The clouds of the night leave white text its contrast.
            let calm = self.easier.contrast && contrast(self.ink) != [255; 3];
            weather::draw(p, sky, night || dark || calm, self.now.unwrap_or(0))?;
            // Small capitals need a darker sky than bright clouds are.
            let small =
                self.spec.text("bar.style") == "caps" && self.spec.text("bar.anchor") == "top";
            if small && contrast(self.ink) != [255; 3] {
                let night = self.spec.color("colors.night");
                let shade =
                    [(0., 0.68), (0.6, 0.68), (1., 0.)].map(|(at, a)| (at, alpha(night, a)));
                p.gradient(Rect::new(0, 0, 1920, 260), 0, 180., &shade)?;
                // and the thin lines of a large clock below them a little
                let shade = [(0., 0.), (0.3, 0.2), (0.7, 0.2), (1., 0.)]
                    .map(|(at, a)| (at, alpha(night, a)));
                p.gradient(Rect::new(0, 100, 1920, 400), 0, 180., &shade)?;
            }
        }
        let idle = clock.drift.is_some();
        if !idle {
            let glow = self.spec.num("effects.glow");
            let light = if self.spec.text("effects.glowColor") == "accent" {
                self.accent
            } else {
                self.focused(catalog, frame.focus)
                    .map_or([74, 84, 112], |c| self.colours(c).light)
            };
            if glow > 0. {
                p.glow(alpha(light, 0.45 * glow))?;
            }
            self.view(p, catalog, frame)?;
            p.part = "title";
            self.shelf(p, catalog, frame.focus)?;
        }
        p.part = "clock";
        self.time(p, clock, frame)?;
        if !idle {
            self.buttons(p, frame)?;
            if self.push
                && self.spec.text("dock.anchor") == "top"
                && !catalog.grid.is_empty()
                && frame.open < 1.
            {
                p.part = "hint";
                self.hint(p, 1. - frame.open)?;
            }
            if let Some(text) = &self.help {
                help::draw(self, p, text)?;
            }
        }
        p.part = "";
        p.still();
        p.canvas.set_clip_rect(None);
        let veil = if idle {
            black(0.42)
        } else if clock.night {
            alpha([20, 12, 2], 0.24)
        } else {
            return Ok(());
        };
        p.canvas.set_draw_color(veil);
        p.canvas.fill_rect(None)
    }
    fn focused<'a>(&self, catalog: &'a Catalog, focus: Position) -> Option<&'a Card> {
        match focus.row {
            0 => None,
            1 => catalog.dock.get(focus.col),
            r => catalog.grid.get((r - 2) * self.columns() + focus.col),
        }
    }
    /// Everything that scrolls, clipped below the large name.
    fn view(&self, p: &mut Painter, catalog: &Catalog, frame: Frame) -> Draw {
        let top = self.view_top;
        p.canvas
            .set_clip_rect(Rect::new(0, top, 1920, (1080 - top) as u32));
        if frame.open > 0. {
            let dim = self.spec.num("grid.overlayDim") * f64::from(frame.open);
            p.canvas
                .set_draw_color(alpha(self.spec.color("colors.night"), dim));
            p.canvas.fill_rect(None)?;
        }
        if self.shows_grid(frame) {
            let opacity = if self.push || self.overlay {
                frame.open
            } else {
                1.
            };
            self.tiles(p, catalog, frame, opacity)?;
        }
        let dock = self.dock(p, catalog, frame);
        let panel = self.spec.num("dock.panel");
        if panel > 0.
            && let (Some(a), Some(b)) = (dock.first(), dock.last())
        {
            let pad = Self::pad(&self.spec);
            let r = Rect::new(
                a.x - pad,
                a.y - pad,
                (b.right() - a.x + 2 * pad) as u32,
                a.height() + 2 * pad as u32,
            );
            let radius = (self.spec.int("dock.radius") + pad) as u32;
            let radius = radius.min(r.width().min(r.height()) / 2);
            p.rounded(r, radius, alpha([255; 3], panel))?;
            p.ring(r, radius, 1, alpha([255; 3], panel * 1.4))?;
        }
        for selected in [false, true] {
            for (i, (card, &r)) in catalog.dock.iter().zip(&dock).enumerate() {
                if (frame.focus == Position { row: 1, col: i }) == selected {
                    p.part = part("dock", selected);
                    self.large(p, card, i, r, selected, frame.amount)?;
                }
            }
        }
        p.still();
        Ok(())
    }
    /// The rows of the grid on the screen.
    pub fn tiles(&self, p: &mut Painter, catalog: &Catalog, frame: Frame, opacity: f32) -> Draw {
        let cells = self.grid(catalog.grid.len(), frame.scroll);
        // The focused tile is drawn last, over its neighbours.
        for selected in [false, true] {
            for &(i, r) in &cells {
                if (frame.focus == self.cell(i)) == selected {
                    p.part = part("grid", selected);
                    self.small(p, &catalog.grid[i], r, selected, frame.amount, opacity)?;
                }
            }
        }
        p.still();
        Ok(())
    }
    pub fn set_icons(&mut self, icons: &Icons) {
        self.icons = icons.clone();
    }
    pub(crate) fn colours(&self, card: &Card) -> Paint {
        let mut paint = colours(card, &self.icons);
        if self.easier.contrast && mark(card).is_none() {
            // Its name stands on it.
            paint.flat = easier::apart(paint.flat, contrast(paint.flat), easier::GOAL);
            paint.stops.iter_mut().for_each(|s| s.1 = solid(paint.flat));
        }
        paint
    }
    /// The app's own icon in `r`, with the tile behind it in one picture: at half opacity
    /// nothing shines through twice. False when it has none and its name or a drawing is
    /// needed.
    pub(crate) fn artwork(
        &self,
        p: &mut Painter,
        card: &Card,
        r: Rect,
        round: u32,
        place: Place,
    ) -> Draw<bool> {
        if !card.glyph.is_empty() || card.id.starts_with("__") {
            return Ok(false);
        }
        let logo = matches!(place, Place::Logo { .. });
        let Some(art) = self.icons.get(&card.id) else {
            let waiting = self.icons.waiting(&card.id);
            if waiting && !logo {
                p.rounded(r, round, solid(self.colours(card).flat))?;
            }
            return Ok(waiting);
        };
        let (w, h) = (f64::from(r.width()), f64::from(r.height()));
        let own = art.picture.dimensions();
        // The size of the whole picture, and its corner when it is not in the middle.
        let (size, corner) = match (place, art.look.kind, art.look.frame) {
            (Place::Logo { height, dark }, ..) => {
                let Some(logo) = art.logo() else {
                    return Ok(false);
                };
                let (own_w, own_h) = logo.dimensions();
                let room = (
                    (w - 52.).min(f64::from(own_w)),
                    f64::from(height.min(own_h)),
                );
                let (w, h) = icons::contain((own_w, own_h), room);
                let tint = if dark { Color::RGB(20, 22, 28) } else { WHITE };
                let key = format!("logo/{}/{w}", art.serial);
                p.baked(&key, Rect::from_center(r.center(), w, h), tint, || {
                    let mut small = icons::scaled(logo, w, h);
                    small.pixels_mut().for_each(|p| p.0[..3].fill(255));
                    small
                })?;
                return Ok(true);
            }
            (Place::Grid, Kind::Pad, Some([x0, y0, x1, y1])) => {
                let (w, h) = (w / (x1 - x0), h / (y1 - y0));
                (
                    (w.round() as u32, h.round() as u32),
                    Some((-x0 * w, -y0 * h)),
                )
            }
            (Place::Dock, Kind::Pad, Some([_, y0, _, y1])) => {
                let h = 0.56 * h / (y1 - y0);
                let w = h * f64::from(own.0) / f64::from(own.1);
                ((w.round() as u32, h.round() as u32), None)
            }
            (Place::Grid, ..) => (icons::contain(own, (w * 0.64, h * 0.64)), None),
            (Place::Dock, ..) => (icons::contain(own, (w * 0.46, h * 0.56)), None),
            (Place::Badge, ..) => (icons::contain(own, (w, h)), None),
        };
        let (x, y) = corner.unwrap_or(((w - f64::from(size.0)) / 2., (h - f64::from(size.1)) / 2.));
        let key = format!("icon/{}/{place:?}/{}x{}", art.serial, r.width(), r.height());
        let (top, bottom) = match place {
            Place::Dock => art.slope().unwrap_or((art.flat, art.flat)),
            _ => (art.flat, art.flat),
        };
        p.baked(&key, r, WHITE, || {
            let picture = icons::scaled(&art.picture, size.0, size.1);
            let mut tile = rounded(r.width(), r.height(), round);
            for (tx, ty, to) in tile.enumerate_pixels_mut() {
                let (px, py) = (f64::from(tx) - x.round(), f64::from(ty) - y.round());
                let from = (px >= 0. && py >= 0.)
                    .then(|| picture.get_pixel_checked(px as u32, py as u32))
                    .flatten()
                    .map_or([0; 4], |p| p.0);
                let part = ((f64::from(ty) + 0.5) / h - 0.22) / 0.56;
                let ground = mix(top, bottom, part.clamp(0., 1.) as f32);
                let shown = f32::from(from[3]) / 255.;
                let [r, g, b] = mix(ground, [from[0], from[1], from[2]], shown);
                *to = image::Rgba([r, g, b, to[3]]);
            }
            tile
        })?;
        Ok(true)
    }
    pub(crate) fn picture(
        &self,
        p: &mut Painter,
        card: &Card,
        at: Point,
        size: u32,
        logo: bool,
        tint: Color,
    ) -> Draw<bool> {
        let Some((key, bytes)) = mark(card) else {
            return Ok(false);
        };
        // The Live drawing is cropped to its 88 × 76 outline. As an app icon it keeps its
        // place, a little below the middle.
        let (w, h, dy) = if key == "live" {
            (size * 88 / 76, size, if logo { 0 } else { size * 5 / 76 })
        } else {
            (size, size, 0)
        };
        let at = Point::new(at.x, at.y + dy as i32);
        p.picture(key, bytes, Rect::from_center(at, w, h), tint)?;
        Ok(true)
    }
    /// An input without a signal, or an app on its way, is a little paler.
    fn fade(&self, card: &Card) -> f32 {
        if self.opening.as_ref() == Some(&card.id) {
            0.82
        } else if card.off {
            self.off()
        } else {
            1.
        }
    }
    fn off(&self) -> f32 {
        if self.easier.contrast { 0.8 } else { 0.55 }
    }
    /// `gap`: the distance to the next tile, of which a grown one takes its part.
    fn focus_ring(&self, p: &mut Painter, r: Rect, radius: i32, gap: i32, scale: f64) -> Draw {
        if self.easier.focus {
            let room = easier::room(r.width(), gap, scale);
            return easier::mark(p, r, radius as u32, self.focus, room);
        }
        let (w, off) = (
            self.spec.int("tile.ringWidth"),
            self.spec.int("tile.ringOffset"),
        );
        let out = (w + off) as u32;
        p.ring(
            Rect::from_center(r.center(), r.width() + 2 * out, r.height() + 2 * out),
            radius as u32 + out,
            w as u32,
            solid(self.focus),
        )
    }
    fn finish(&self, p: &mut Painter, r: Rect, radius: u32, selected: bool) -> Draw {
        let gloss = self.spec.num("tile.gloss");
        if gloss > 0. {
            let light = |a| alpha([255; 3], a * gloss);
            let stops = [(0., light(0.2)), (0.46, light(0.))];
            p.gradient(r, radius, 180., &stops)?;
            let stops = [(0.46, black(0.)), (1., black(0.24 * gloss))];
            p.gradient(r, radius, 180., &stops)?;
        }
        let border = self.spec.num("tile.border");
        if border > 0. && !selected {
            p.ring(r, radius, 1, alpha([255; 3], border))?;
        }
        Ok(())
    }
    /// A tile in the grid of all apps.
    fn small(
        &self,
        p: &mut Painter,
        card: &Card,
        r: Rect,
        selected: bool,
        amount: f32,
        opacity: f32,
    ) -> Draw {
        let scale = if selected {
            1. + (self.spec.num("grid.focusScale") as f32 - 1.) * amount
        } else {
            1.
        };
        let scale = if self.held.is_some() && selected {
            PRESSED
        } else {
            scale
        };
        let fade = self.fade(card);
        p.zoom(r.center(), scale, 0., opacity * fade);
        let radius = self.spec.int("grid.radius");
        let round = (radius as u32).min(r.width().min(r.height()) / 2);
        if selected {
            // The name below a tile stands in its shadow. Dark ink needs a lighter one.
            let dark = contrast(self.ink) == [255; 3];
            p.shadow(r, round, 24, 36, black(if dark { 0.45 } else { 0.6 }))?;
            let (gap, grown) = (self.spec.int("grid.gapX"), self.spec.num("grid.focusScale"));
            self.focus_ring(p, r, radius, gap, grown)?;
        }
        let live = card.id == "__live" && card.glyph.is_empty();
        let size = if live {
            r.height() * 64 * 76 / 13000
        } else {
            76
        };
        if !self.artwork(p, card, r, round, Place::Grid)? {
            let paint = self.colours(card);
            p.gradient(r, round, paint.degrees, &paint.stops)?;
            if !self.picture(p, card, r.center(), size, false, WHITE)? {
                self.name_inside(p, card, r, 26., 12)?;
            }
        }
        self.finish(p, r, round, selected)?;
        if selected && !self.spec.on("shelf.show") {
            let mut style = self.style(500, 22., 0.);
            self.fit(p, &card.label, &mut style, 22., r.width() as i32 + 80);
            let at = Line {
                x: r.x - 40,
                y: r.bottom() + self.below(12),
                width: r.width() + 80,
                height: (f64::from(style.size) * 1.2) as u32,
                align: 0.5,
            };
            p.line(&card.label, style, at, solid(self.ink))?;
        }
        Ok(())
    }
    /// The app's name in place of a picture, on up to two lines.
    pub(crate) fn name_inside(
        &self,
        p: &mut Painter,
        card: &Card,
        r: Rect,
        px: f64,
        pad: u32,
    ) -> Draw {
        // It stands on the app's own colour, which is dark in light designs too.
        let ink = contrast(self.colours(card).flat);
        let mut style = self.style(600, px, 0.);
        let width = r.width().saturating_sub(2 * pad).max(1);
        let step = |s: Style| (f64::from(s.size) * 1.15) as i32;
        let wrapped = |s: Style| {
            let room = (r.height().saturating_sub(pad) as i32 / step(s)).clamp(1, 4) as usize;
            wrap(p, &card.label, s, width, room)
        };
        self.shrink(&mut style, px, |s| {
            wrapped(s).iter().all(|l| p.measure(l, s) < width)
        });
        let (h, lines) = (step(style), wrapped(style));
        let top = r.center().y - h * lines.len() as i32 / 2;
        for (i, line) in lines.iter().enumerate() {
            let at = Line {
                // A word may use half of the margins before it is shortened.
                x: r.center().x - (width + pad) as i32 / 2,
                y: top + i as i32 * h,
                width: width + pad,
                height: h as u32,
                align: 0.5,
            };
            p.line(line, style, at, alpha(ink, self.easier.soft(0.9)))?;
        }
        Ok(())
    }
    #[allow(clippy::too_many_arguments)]
    fn large(
        &self,
        p: &mut Painter,
        card: &Card,
        index: usize,
        r: Rect,
        selected: bool,
        amount: f32,
    ) -> Draw {
        let kind = self.spec.text("dock.style").to_owned();
        let held = selected && self.held.is_some();
        if kind == "word" {
            p.zoom(r.center(), if held { PRESSED } else { 1. }, 0., 1.);
            return self.word_tile(p, card, index, r, selected);
        }
        let (scale, dy) = if held {
            (PRESSED, 0.)
        } else if selected {
            (
                1. + (self.spec.num("dock.focusScale") as f32 - 1.) * amount,
                -self.spec.int("dock.lift") as f32 * amount,
            )
        } else {
            (1., 0.)
        };
        let mut opacity = self.fade(card);
        if kind == "card" && !selected {
            opacity = self.spec.num("dock.dim") as f32;
        }
        p.zoom(r.center(), scale, dy, opacity);
        let radius = self.spec.int("dock.radius");
        let round = (radius as u32).min(r.width().min(r.height()) / 2);
        let focus = self.spec.text("dock.focus").to_owned();
        let logo = matches!(kind.as_str(), "logo" | "glass" | "paper");
        let filled = selected && focus == "fill" && logo;
        if selected {
            match (kind.as_str(), focus.as_str()) {
                (_, "fill") => p.shadow(r, round, 18, 40, black(0.3))?,
                (_, "lift") => p.shadow(r, round, 34, 70, black(0.45))?,
                ("card", _) => p.shadow(r, round, 30, 60, black(0.6))?,
                _ => p.shadow(r, round, 24, 36, black(0.6))?,
            }
            if focus == "ring" || self.easier.focus {
                // A logo without a box leaves more room beside it.
                let gap = self.spec.int("dock.gap") + if kind == "logo" { 10 } else { 0 };
                self.focus_ring(p, r, radius, gap, self.spec.num("dock.focusScale"))?;
            }
        }
        let white = |a| alpha([255; 3], a);
        let mut art = false;
        match kind.as_str() {
            _ if filled => p.rounded(r, round, solid(self.accent))?,
            "logo" => (),
            "glass" => {
                let bright = selected && focus == "lift";
                if let Some((phase, blur)) = &self.blur {
                    let own = match &self.own {
                        Own::Picture(p, dim, _) => format!("{}/{dim}", p.id),
                        // The same glass is darker with more contrast.
                        _ if self.easier.contrast => "strong".into(),
                        _ => String::new(),
                    };
                    let key = format!("pane/{own}/{phase:?}/{index}/{bright}");
                    // The picture behind the glass stays where the resting dock is.
                    let at = Rect::new(
                        r.x,
                        self.dock_top + Self::pad(&self.spec),
                        r.width(),
                        r.height(),
                    );
                    p.glass(&key, at, r, blur, round, bright)?;
                } else {
                    let stops = [(0., white(0.17)), (1., white(0.09))];
                    p.gradient(r, round, 180., &stops)?;
                    p.ring(r, round, 1, white(0.08))?;
                }
            }
            "paper" => {
                if !selected {
                    p.shadow(r, round, 10, 30, alpha([60, 50, 40], 0.12))?;
                }
                p.rounded(r, round, solid(self.spec.color("colors.panel")))?;
            }
            "card" => {
                p.rounded(r, round, solid(self.spec.color("colors.panel")))?;
                p.gradient(r, round, 180., &[(0., white(0.035)), (0.6, white(0.))])?;
                if selected {
                    let light = self.colours(card).light;
                    let tint = [(0., 0.42), (0.5, 0.14), (1., 0.04)]
                        .map(|(at, a)| (at, alpha(light, a * f64::from(amount))));
                    p.gradient(r, round, 150., &tint)?;
                } else {
                    p.ring(r, round, 1, white(0.07))?;
                }
            }
            _ => {
                art = self.artwork(p, card, r, round, Place::Dock)?;
                if !art {
                    let paint = self.colours(card);
                    p.gradient(r, round, paint.degrees, &paint.stops)?;
                }
                if card.glyph == "hdmi" && !selected {
                    p.ring(r, round, 1, white(0.09))?;
                }
            }
        }
        let live = card.id == "__live" && card.glyph.is_empty();
        if logo {
            let ink = if filled { self.accent_ink } else { self.ink };
            let paper = kind == "paper";
            let size = match (live, paper) {
                (true, true) => 52,
                (true, false) => 40,
                (false, true) => 64,
                (false, false) => 50,
            };
            let place = Place::Logo {
                height: if paper { 52 } else { 40 },
                dark: contrast(ink) == [255; 3],
            };
            if !self.artwork(p, card, r, round, place)?
                && !self.picture(p, card, r.center(), size, true, solid(ink))?
            {
                let mut style = self.style(600, 27., -0.01);
                self.fit(p, &card.label, &mut style, 27., r.width() as i32 - 52);
                let height = p.line_height(style);
                let at = Line {
                    x: r.x + 26,
                    y: r.center().y - height as i32 / 2,
                    width: r.width().saturating_sub(52),
                    height,
                    align: 0.5,
                };
                p.line(&card.label, style, at, solid(ink))?;
            }
        } else if kind == "card" {
            let badge = Rect::new(r.x + 30, r.y + 30, 76, 76);
            p.shadow(badge, 20, 8, 18, black(0.35))?;
            let size = if live { 44 } else { 46 };
            if !self.artwork(p, card, badge, 20, Place::Badge)? {
                p.rounded(badge, 20, solid(self.colours(card).flat))?;
                if !self.picture(p, card, badge.center(), size, false, WHITE)? {
                    self.name_inside(p, card, badge, 18., 6)?;
                }
            }
        } else {
            let size = if live {
                r.height() * 56 * 76 / 13000
            } else {
                116
            };
            if !art && !self.picture(p, card, r.center(), size, false, WHITE)? {
                self.name_inside(p, card, r, 26., 12)?;
            }
        }
        if !logo && let Some(port) = card.input.filter(|_| card.id == inputs::CARD) {
            self.chip(p, r, &format!("HDMI {port}"), card.on, kind == "card")?;
        }
        self.finish(p, r, round, selected)?;
        self.under(p, card, r, &kind, selected)
    }
    /// The HDMI card's port, with a green dot while its device is on.
    fn chip(&self, p: &mut Painter, r: Rect, text: &str, on: bool, plain: bool) -> Draw {
        const PAPER: Rgb = [245, 246, 248];
        let font = |weight, size, tracking| Style {
            face: face(self.spec.text("type.font"), weight),
            size: self.fixed(size),
            tracking,
        };
        let (style, ink) = if plain {
            (font(500, 20., 0.4), self.soft(0.62))
        } else {
            (font(600, 22., 0.), alpha(PAPER, self.easier.soft(0.86)))
        };
        let width = p.measure(text, style);
        let line = if plain {
            Rect::new(r.right() - 30 - width as i32 - 22, r.y + 30, width + 22, 30)
        } else {
            let pill = Rect::new(r.x + 22, r.y + 20, 14 + 22 + width + 16, 40);
            p.pill(pill, alpha([255; 3], 0.1))?;
            Rect::new(pill.x + 14, pill.y, width + 22, 40)
        };
        let dot = Rect::new(line.x, line.center().y - 6, 12, 12);
        let light = if on {
            solid([61, 220, 132])
        } else {
            alpha(PAPER, 0.35)
        };
        p.pill(dot, light)?;
        let at = Line {
            x: line.x + 22,
            y: line.y,
            width: width + 2,
            height: line.height(),
            align: 0.,
        };
        p.line(text, style, at, ink)?;
        Ok(())
    }
    /// The distance of a name to the tile above it: outside of a clearer focus.
    fn below(&self, margin: i32) -> i32 {
        margin.max(if self.easier.focus { 18 } else { 0 })
    }
    /// The name under (or, for a card, inside) a dock tile.
    fn under(&self, p: &mut Painter, card: &Card, r: Rect, kind: &str, selected: bool) -> Draw {
        let ink = if selected {
            solid(self.ink)
        } else {
            self.soft(0.62)
        };
        if self.spec.on("shelf.show") {
            return Ok(());
        }
        if kind == "card" {
            let mut style = self.style(600, 32., -0.012);
            let width = r.width() - 64;
            self.shrink(&mut style, 32., |s| {
                let lines = wrap(p, &card.label, s, width, 2);
                lines.iter().all(|l| p.measure(l, s) < width)
            });
            let h = (f64::from(style.size) * 1.12) as i32;
            let lines = wrap(p, &card.label, style, width, 2);
            let top = r.bottom() - 28 - h * lines.len() as i32;
            for (i, line) in lines.iter().enumerate() {
                let at = Line {
                    x: r.x + 32,
                    y: top + i as i32 * h,
                    width: r.width() - 64,
                    height: h as u32,
                    align: 0.,
                };
                p.line(line, style, at, solid(self.ink))?;
            }
            return Ok(());
        }
        let centred = matches!(kind, "logo" | "glass");
        if centred && !selected {
            return Ok(());
        }
        let (px, margin) = match kind {
            "logo" | "glass" => (22., 12),
            "paper" => (24., 20),
            _ => (28., 18),
        };
        let mut style = self.style(500, px, 0.);
        let side = if centred { -60 } else { 4 };
        self.fit(p, &card.label, &mut style, px, r.width() as i32 - 2 * side);
        let at = Line {
            x: r.x + side,
            y: r.bottom() + self.below(margin),
            width: (r.width() as i32 - 2 * side) as u32,
            height: (f64::from(style.size) * 1.2).round() as u32,
            align: if centred { 0.5 } else { 0. },
        };
        p.line(&card.label, style, at, ink)?;
        Ok(())
    }
    fn word_tile(
        &self,
        p: &mut Painter,
        card: &Card,
        index: usize,
        r: Rect,
        selected: bool,
    ) -> Draw {
        p.zoom(r.center(), 1., 0., if card.off { self.off() } else { 1. });
        let number = Style {
            face: face(self.spec.text("type.font"), 500),
            size: self.fixed(15.),
            tracking: 2.1,
        };
        let at = Line {
            x: r.x + 2,
            y: r.y - 30 - i32::from(number.size - 15),
            width: 80,
            height: p.line_height(number),
            align: 0.,
        };
        // Both stand back from the focus, but less than in Classic, to stay readable.
        let shade = if selected { 0.85 } else { 0.55 };
        p.line(&(index + 1).to_string(), number, at, self.soft(shade))?;
        let at = Line {
            x: r.x,
            y: r.y,
            width: r.width() + 10,
            height: r.height(),
            align: 0.,
        };
        let rest = if self.easier.contrast { 0.7 } else { 0.42 };
        let shade = if selected { 1. } else { rest };
        p.line(&card.label, self.word(selected), at, alpha(self.ink, shade))?;
        if selected {
            let (y, height, shade) = if self.easier.focus {
                (20, 6, 1.)
            } else {
                (23, 1, 0.55)
            };
            p.rounded(
                Rect::new(r.x, r.bottom() + y, r.width(), height),
                0,
                alpha(self.ink, shade),
            )?;
        }
        Ok(())
    }
    fn shelf(&self, p: &mut Painter, catalog: &Catalog, focus: Position) -> Draw {
        p.canvas.set_clip_rect(None);
        if !self.spec.on("shelf.show") {
            return Ok(());
        }
        let name = match self.focused(catalog, focus) {
            Some(card) => &card.label,
            None => self.bar.get(focus.col).map_or("", |b| b.0.as_str()),
        };
        let style = self.style(700, 92. * self.spec.num("shelf.scale"), -0.028);
        let x = self.spec.int("shelf.x");
        let at = Line {
            x,
            y: self.shelf_top(p),
            width: (1920 - 2 * x).max(1) as u32,
            height: (f64::from(style.size) * 1.05).round() as u32,
            align: match self.spec.text("shelf.align") {
                "left" => 0.,
                "center" => 0.5,
                _ => 1.,
            },
        };
        p.line(name, style, at, solid(self.ink))?;
        Ok(())
    }
    fn beneath(&self) -> bool {
        let inline = self.spec.text("clock.layout") != "stack";
        inline && self.spec.text("bar.style") == "pill" && self.bar.len() > 4
    }
    fn clock_style(&self) -> Style {
        let spec = &self.spec;
        let mut style = self.style(
            spec.int("clock.weight") as u16,
            56. * spec.num("clock.scale"),
            spec.num("clock.tracking"),
        );
        if self.serif() {
            style.face = 7;
        }
        style
    }
    fn date_style(&self) -> Style {
        let caps = self.spec.text("clock.dateCase") == "caps";
        let px = 28. * self.spec.num("clock.dateScale");
        self.style(400, px, if caps { 0.24 } else { 0. })
    }
    /// The large name's top. A date under the time needs the line it stands on in Classic;
    /// an accent on a capital reaches above the name's own line.
    fn shelf_top(&self, p: &Painter) -> i32 {
        let y = self.spec.int("shelf.y");
        let here = self.spec.on("clock.show") && self.spec.on("clock.date");
        if !here || !self.beneath() || self.spec.text("clock.anchor") == "bottom" {
            return y;
        }
        let date = self.spec.int("clock.y") + 78 + p.line_height(self.date_style()) as i32;
        // A design with its large name far below keeps it there.
        y.max(date + 14)
    }
    fn time(&self, p: &mut Painter, clock: &Clock, frame: Frame) -> Draw {
        let spec = &self.spec;
        if !spec.on("clock.show") {
            return Ok(());
        }
        let bottom = spec.text("clock.anchor") == "bottom";
        let opacity = if bottom && clock.drift.is_none() {
            1. - frame.open
        } else {
            1.
        };
        if opacity <= 0. {
            return Ok(());
        }
        let (dx, dy) = clock.drift.unwrap_or_default();
        p.zoom(Point::new(0, 0), 1., 0., opacity);
        let style = self.clock_style();
        let caps = spec.text("clock.dateCase") == "caps";
        let small = self.date_style();
        let date = if caps {
            clock.date.to_uppercase()
        } else {
            clock.date.clone()
        };
        let show_date = spec.on("clock.date");
        // Letter spacing also follows the last letter in CSS.
        let time_w = p.measure(&clock.time, style) as i32 + style.tracking.round() as i32;
        let date_w = p.measure(&date, small) as i32 + small.tracking.round() as i32;
        let date_h = p.line_height(small) as i32;
        let size = i32::from(style.size);
        let y = spec.int("clock.y");
        let bar = spec.text("bar.style");
        let line = |x, y, w: i32, h: i32| Line {
            x: x + dx,
            y: y + dy,
            width: (w + 24) as u32,
            height: h.max(1) as u32,
            align: 0.,
        };
        if spec.text("clock.layout") == "stack" {
            let height = size + if show_date { 8 + date_h } else { 0 };
            let mut top = if bottom { 1080 - y - height } else { y };
            // A long row of capitals needs the space above a large serif clock.
            if !bottom && bar == "caps" && spec.text("dock.style") == "word" {
                top += 70;
            }
            let place = |w: i32, margin: i32| match spec.text("clock.align") {
                "left" => spec.int("clock.x") + margin,
                "right" => 1920 - spec.int("clock.x") - w,
                _ => 960 + spec.int("clock.x") - (w + margin) / 2 + margin,
            };
            let at = line(place(time_w, 0), top, time_w, size);
            p.line(&clock.time, style, at, solid(self.ink))?;
            if show_date {
                // Old-style figures reach below their line.
                let gap = if self.serif() { 24 } else { 8 };
                let at = line(place(date_w, 6), top + size + gap, date_w, date_h);
                p.line(&date, small, at, self.soft(0.78))?;
            }
            return Ok(());
        }
        // A wide row of pills leaves no room beside the time: the date goes under it.
        let beneath = self.beneath();
        let width = time_w
            + if show_date && !beneath {
                22 + date_w
            } else {
                0
            };
        let x = self.left("clock", width);
        let top = if bottom { 1080 - y - 76 } else { y };
        let at = line(x, top + 38 - size / 2, time_w, size);
        p.line(&clock.time, style, at, solid(self.ink))?;
        if show_date {
            let at = if beneath {
                line(x, top + 78, date_w, date_h)
            } else {
                line(x + time_w + 22, top + 45 - date_h / 2, date_w, date_h)
            };
            p.line(&date, small, at, self.soft(0.78))?;
        }
        Ok(())
    }
    fn buttons(&self, p: &mut Painter, frame: Frame) -> Draw {
        let kind = self.spec.text("bar.style").to_owned();
        let pill = self.spec.color("colors.pill");
        let style = self.button_style(p);
        let bare = self.hidden_labels(p) || kind == "round";
        for (i, r) in self.bar(p, frame.focus).into_iter().enumerate() {
            let selected = frame.focus == Position { row: 0, col: i };
            let zoom = if selected && !self.easier.focus {
                1. + 0.07 * frame.amount
            } else {
                1.
            };
            p.zoom(r.center(), zoom, 0., 1.);
            p.part = part("bar", selected);
            let radius = if kind == "round" {
                r.height() / 2
            } else {
                (self.spec.int("surface.pillRadius") as u32).min(r.height() / 2)
            };
            let plain = matches!(kind.as_str(), "text" | "caps");
            if selected {
                p.rounded(r, radius, solid(self.accent))?;
                if self.easier.focus {
                    // The text of the next one is well inside of its place.
                    let room = self.spec.int("bar.gap") + if plain { 12 } else { 0 };
                    easier::mark(p, r, radius, self.accent, room.min(10))?;
                }
            } else if !plain && kind != "flat" {
                p.rounded(r, radius, alpha(pill, self.spec.num("surface.pillAlpha")))?;
            }
            if !plain && kind != "flat" {
                p.ring(r, radius, 1, alpha(pill, self.spec.num("surface.pillRing")))?;
            }
            let ink = match (selected, plain) {
                (true, _) => solid(self.accent_ink),
                (_, true) => self.soft(self.quiet),
                _ => solid(self.ink),
            };
            let label = self.caption(i);
            let mut x = r.x + 24;
            if !plain {
                let pad = if kind == "pill" { 18 } else { 27 };
                let at = if bare {
                    r.center()
                } else {
                    x = r.x + pad + 44;
                    Point::new(r.x + pad + 15, r.center().y)
                };
                let (name, bytes) = line_icon(&self.bar[i].1);
                p.picture(
                    &format!("line/{name}"),
                    bytes,
                    Rect::from_center(at, 30, 30),
                    ink,
                )?;
            }
            let height = p.line_height(style);
            if plain || !bare {
                let at = Line {
                    x,
                    y: r.center().y - height as i32 / 2,
                    width: r.width() + 24,
                    height,
                    align: 0.,
                };
                p.line(&label, style, at, ink)?;
            } else if selected {
                let style = self.style(500, 22., 0.);
                let height = p.line_height(style);
                let mut middle = r.center().x;
                if self.easier.text {
                    let half = p.measure(&label, style) as i32 / 2 + 1;
                    middle = middle.min(1856 - half).max(64 + half);
                }
                let at = Line {
                    x: middle - 200,
                    y: r.bottom() + 14,
                    width: 400,
                    height,
                    align: 0.5,
                };
                p.line(&label, style, at, solid(self.ink))?;
            }
        }
        p.still();
        Ok(())
    }
    fn hint(&self, p: &mut Painter, opacity: f32) -> Draw {
        p.zoom(Point::new(0, 0), 1., 0., opacity);
        let caps = self.spec.text("bar.style") == "caps";
        let text = self.words.t("All apps");
        let (text, style) = if caps {
            (text.to_uppercase(), self.style(500, 15., 0.2))
        } else {
            (text.to_owned(), self.style(500, 22., 0.))
        };
        let height = p.line_height(style);
        let ink = self.soft(self.quiet);
        let at = Line {
            x: 460,
            y: 994 - height as i32,
            width: 1000,
            height,
            align: 0.5,
        };
        p.line(&text, style, at, ink)?;
        p.picture("chevron", CHEVRON, Rect::new(945, 996, 30, 30), ink)?;
        p.still();
        Ok(())
    }
}
/// Break a name on spaces into at most `limit` lines. What is left over stays on the
/// last line, which ends in an ellipsis when it is drawn. A line can be half a pixel wider than
/// `width`: draw it with one more, or it is cut.
pub(crate) fn wrap(p: &Painter, text: &str, style: Style, width: u32, limit: usize) -> Vec<String> {
    let mut lines: Vec<String> = vec![];
    // Not at a space that holds two words together, as before a French question mark.
    let gap = |c: char| c.is_whitespace() && c != '\u{a0}';
    for word in text.split(gap).filter(|w| !w.is_empty()) {
        let last = lines.len() >= limit;
        if let Some(line) = lines.last_mut() {
            let longer = format!("{line} {word}");
            if last || p.measure(&longer, style) <= width {
                *line = longer;
                continue;
            }
        }
        lines.push(word.into());
    }
    lines
}

/// Where the parts of a list are, for the picture and for the pointer.
struct MenuLayout {
    panel: Rect,
    title: Vec<String>,
    style: Style,
    /// Below the title.
    top: i32,
    rows: Vec<(usize, Rect)>,
}

/// Overlays. They sit above everything else and use the design's own colours.
impl Scene {
    fn menu_layout<C>(&self, p: &Painter, page: &Page<C>) -> MenuLayout {
        let (lines, style) = self.menu_title(p, &page.title);
        let title = p.line_height(style) * lines.len() as u32;
        let window = page.window();
        let height = title + 14 + 12 + 22 + window.len() as u32 * 96 + 12 + 22;
        let x = if page.side {
            1920 - 96 - WIDE as i32
        } else {
            580
        };
        let panel = Rect::new(x, (1080 - height as i32) / 2, WIDE, height);
        let first = panel.y + (title + 14 + 12 + 22 + 12) as i32;
        let rows = window
            .enumerate()
            .map(|(n, i)| (i, Rect::new(x, first + n as i32 * 96, WIDE, 84)))
            .collect();
        MenuLayout {
            panel,
            title: lines,
            style,
            top: panel.y + title as i32,
            rows,
        }
    }
    /// A title that is too long for its line gets smaller first, then takes a second line.
    fn menu_title(&self, p: &Painter, text: &str) -> (Vec<String>, Style) {
        let mut style = Style {
            face: face(self.spec.text("type.font"), 700),
            size: self.fixed(46.),
            tracking: -0.92,
        };
        let spacing = style.tracking / f32::from(style.size);
        while p.measure(text, style) >= WIDE {
            if style.size <= self.fixed(38.) {
                return (wrap(p, text, style, WIDE - 1, 2), style);
            }
            style.size -= 1;
            style.tracking = spacing * f32::from(style.size);
        }
        (vec![text.to_owned()], style)
    }
    pub fn menu_row<C>(&self, p: &Painter, page: &Page<C>, x: i32, y: i32) -> Option<usize> {
        self.menu_layout(p, page)
            .rows
            .into_iter()
            .find(|(_, r)| r.contains_point((x, y)))
            .map(|r| r.0)
    }
    pub fn menu<C>(&self, p: &mut Painter, page: &Page<C>) -> Draw {
        p.still();
        p.canvas.set_clip_rect(None);
        let veil = alpha(
            self.spec.color("colors.night"),
            self.spec.num("surface.menuAlpha"),
        );
        let place = self.menu_layout(p, page);
        let panel = place.panel;
        if page.side {
            let back = Rect::new(panel.x - 40, panel.y - 40, 840, panel.height() + 80);
            p.rounded(back, 48, veil)?;
        } else {
            p.covered();
            p.canvas.set_draw_color(veil);
            p.canvas.fill_rect(None)?;
        }
        p.part = "menu";
        let height = p.line_height(place.style);
        for (n, text) in place.title.iter().enumerate() {
            let at = Line {
                x: panel.x,
                y: panel.y + n as i32 * height as i32,
                width: panel.width(),
                height,
                align: 0.,
            };
            p.line(text, place.style, at, solid(self.ink))?;
        }
        let window = page.window();
        for (shown, up, y) in [
            (window.start > 0, true, place.top + 26),
            (window.end < page.items.len(), false, panel.bottom() - 22),
        ] {
            if shown {
                let r = Rect::new(panel.center().x - 14, y - 3, 28, 28);
                p.canvas.set_draw_color(alpha(self.ink, 0.62));
                for i in 0..8 {
                    // A small filled triangle, pointing at the hidden rows.
                    let row = if up { r.y + 8 + i } else { r.y + 20 - i };
                    p.canvas
                        .draw_line((r.center().x - i, row), (r.center().x + i, row))?;
                }
            }
        }
        let base = mix(self.spec.color("colors.panel"), self.ink, 0.06);
        let radius = (self.spec.int("surface.rowRadius") as u32).min(42);
        // On a middling accent the small text needs all of its colour, or is bold as well.
        let accent = ratio(self.accent, self.accent_ink);
        for (i, r) in place.rows {
            let item = &page.items[i];
            let selected = i == page.index;
            let faint = if self.easier.contrast { 0.88 } else { 0.66 };
            let fade = if item.dim && !selected { faint } else { 1. };
            p.part = match fade < 1. {
                true => "menu, off",
                _ => part("menu", selected),
            };
            p.zoom(r.center(), 1., 0., fade);
            let ink = if selected { self.accent_ink } else { self.ink };
            p.rounded(r, radius, solid(if selected { self.accent } else { base }))?;
            p.ring(r, radius, 1, alpha([255; 3], 0.08))?;
            if selected && self.easier.focus {
                easier::mark(p, r, radius, self.accent, 10)?;
            }
            let (mut left, mut right) = (r.x + 34, r.right() - 34);
            if let Some(name) = item.icon {
                let (key, bytes) = line_icon(name);
                let at = Rect::new(left, r.center().y - 17, 34, 34);
                p.picture(&format!("line/{key}"), bytes, at, solid(ink))?;
                left += 56;
            }
            let mut detail = item.detail.as_str();
            if let Some(rest) = detail.strip_prefix('✓') {
                detail = rest.trim_start();
                let (key, bytes) = line_icon("check");
                let at = Rect::new(right - 26, r.center().y - 13, 26, 26);
                p.picture(&format!("line/{key}"), bytes, at, alpha(ink, 0.8))?;
                right -= 40;
            }
            let mut name = self.style(500, 30., 0.);
            let room = right - left;
            if !detail.is_empty() {
                let strong = selected && accent < 4.5;
                let mut style = self.style(if strong { 700 } else { 500 }, 22., 0.);
                style.size = self.fixed(22.);
                // The name comes first, an address in it must stay whole. The detail
                // takes the rest, on two lines when one is not enough.
                let whole = p.measure(detail, style) as i32 + 2;
                self.fit(p, &item.label, &mut name, 30., room - 24 - whole);
                let rest = room - 22 - p.measure(&item.label, name) as i32 - 2;
                let width = whole.min(rest.max(room * 3 / 10));
                let mut lines = vec![detail.to_owned()];
                if whole > width {
                    // The larger text is no reason to shorten what fits otherwise.
                    for size in (20..=self.fixed(20.)).rev() {
                        style.size = size;
                        lines = wrap(p, detail, style, width as u32 - 1, 2);
                        if lines.iter().all(|l| (p.measure(l, style) as i32) < width) {
                            break;
                        }
                    }
                }
                let pitch = 26.max(i32::from(style.size) * 13 / 10);
                let top = r.center().y - lines.len() as i32 * pitch / 2 - 3;
                for (n, text) in lines.iter().enumerate() {
                    let at = Line {
                        x: right - width,
                        y: top + n as i32 * pitch,
                        width: width as u32,
                        height: pitch as u32 + 6,
                        align: 1.,
                    };
                    // A row that stands back is faint already.
                    let full = fade < 1. || selected && accent < 9.;
                    let soft = if full { 1. } else { self.easier.soft(0.65) };
                    p.line(text, style, at, alpha(ink, soft))?;
                }
                right -= width + 22;
            } else if p.measure(&item.label, name) as i32 > room {
                name.size = 24;
                if self.easier.text {
                    name = self.style(500, 30., 0.);
                    self.fit(p, &item.label, &mut name, 24., room);
                    name.size = name.size.max(24);
                }
            }
            // A long name gets smaller first, then takes a second line.
            let room = (right - left).max(1) as u32;
            while name.size > self.fixed(24.) && p.measure(&item.label, name) >= room {
                name.size -= 1;
            }
            let mut lines = vec![item.label.clone()];
            if p.measure(&item.label, name) >= room {
                lines = wrap(p, &item.label, name, room - 1, 2);
            }
            let (count, pitch) = (lines.len() as i32, i32::from(name.size) * 13 / 10);
            for (n, text) in lines.iter().enumerate() {
                let at = Line {
                    x: left,
                    y: r.center().y - 24 - (count - 1) * pitch / 2 + n as i32 * pitch,
                    width: room,
                    height: 48,
                    align: 0.,
                };
                p.line(text, name, at, solid(ink))?;
            }
        }
        p.part = "";
        p.still();
        Ok(())
    }
    /// A larger text gives way to what stands beside it.
    pub fn fit(&self, p: &Painter, text: &str, style: &mut Style, px: f64, room: i32) {
        // One pixel more than it measures: that is rounded.
        self.shrink(style, px, |s| (p.measure(text, s) as i32) < room);
    }
    /// Make a larger text smaller until it fits, but not below its usual size `px`.
    fn shrink(&self, style: &mut Style, px: f64, fits: impl Fn(Style) -> bool) {
        if !self.easier.text {
            return;
        }
        let usual = (px * self.spec.num("type.scale")).round() as u16;
        let spacing = style.tracking / f32::from(style.size);
        while style.size > usual && !fits(*style) {
            style.size -= 1;
            style.tracking = spacing * f32::from(style.size);
        }
    }
    pub fn toast(&self, p: &mut Painter, text: &str) -> Draw {
        p.still();
        p.canvas.set_clip_rect(None);
        let mut style = self.style(400, 28., 0.);
        style.size = self.fixed(28.);
        let width = p.measure(text, style).min(1500) + 78;
        let r = Rect::new(960 - width as i32 / 2, 1080 - 64 - 68, width, 68);
        p.rounded(r, 34, solid(self.spec.color("colors.panel")))?;
        p.ring(r, 34, 1, alpha([255; 3], 0.12))?;
        let at = Line {
            x: r.x + 38,
            y: r.y + 14,
            width: width - 76,
            height: 40,
            align: 0.5,
        };
        p.line(text, style, at, solid(self.ink))?;
        Ok(())
    }
}
pub(crate) fn mix(a: Rgb, b: Rgb, t: f32) -> Rgb {
    std::array::from_fn(|i| {
        (f32::from(a[i]) + (f32::from(b[i]) - f32::from(a[i])) * t).round() as u8
    })
}
