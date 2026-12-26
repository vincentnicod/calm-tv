//! 1920×1080 logical coordinates. SDL maps this canvas to GL on Mac and GLES2 on webOS.
use crate::{
    fallback::{Extra, Fallback, Mapped},
    script,
};
use fontdue::{Font, FontSettings};
use image::{Rgba, RgbaImage};
use sdl2::{
    pixels::{Color, PixelFormatEnum},
    rect::{Point, Rect},
    render::{BlendMode, ClippingRect, Texture, TextureCreator, WindowCanvas},
    video::WindowContext,
};
use std::{
    cell::OnceCell,
    collections::HashMap,
    time::{Duration, Instant},
};
pub type Draw<T = ()> = Result<T, String>;
pub fn safe_area() -> Rect {
    Rect::new(64, 36, 1792, 1008)
}
pub const WHITE: Color = Color::RGB(255, 255, 255);
/// What is kept at most, in bytes and in pieces. A full grid of small tiles over a picture
/// of the whole screen has a hundred icons and names at once: 17 to 20 MB. With less, each
/// picture would push out what the next one needs.
const LIMIT: usize = 24 * 1024 * 1024;
const PIECES: usize = 512;

struct AtlasEntry<'a> {
    texture: Texture<'a>,
    bytes: usize,
    used: u64,
}
pub struct Painter<'a> {
    pub canvas: WindowCanvas,
    creator: &'a TextureCreator<WindowContext>,
    textures: HashMap<String, AtlasEntry<'a>>,
    bytes: usize,
    /// How many textures were made so far. A picture drawn again makes none.
    pub made: usize,
    tick: u64,
    /// What was used since then is on the screen.
    screen: u64,
    fonts: Faces,
    zoom: Option<Zoom>,
    opacity: f32,
    /// Making pictures for later (`ahead`): until when, and how many there were before.
    ahead: Option<(Instant, usize)>,
    /// Every text drawn, with its contrast. Only for `--tour`.
    pub texts: Option<Vec<Seen>>,
    /// What is being drawn, for the same report.
    pub part: &'static str,
    private_frame: bool,
}
/// A text and how it stands out from what was behind it.
pub struct Seen {
    pub text: String,
    pub size: u16,
    pub bold: bool,
    pub color: Color,
    /// The worst letter-wide piece of its box, by the WCAG formula (`legible`). Not rounded.
    pub contrast: f64,
    /// What is behind it at the worst of these.
    pub back: [u8; 3],
    /// Its box on the screen, what it belongs to and how far that is faded.
    pub place: Rect,
    pub part: &'static str,
    pub opacity: f32,
    /// Less than two thirds of its width are there: past an edge, or ending in “…”.
    pub cut: bool,
    /// It ends in “…”, however little is missing.
    pub short: bool,
    /// The first and last line of the screen that its letters reach, which can be outside its box.
    pub ink: (i32, i32),
}
/// The size a shape is kept in: its own, up to that of the screen. A theme may ask for more,
/// which is then stretched.
fn kept(r: Rect) -> (u32, u32) {
    (r.width().min(1920), r.height().min(1080))
}
/// CSS transform of a focused element, applied to everything drawn in it.
#[derive(Clone, Copy)]
struct Zoom {
    center: Point,
    scale: f32,
    dy: f32,
}
/// Weights shipped for each family, with their index in `packaged`.
pub const FAMILIES: [(&str, &[(u16, usize)]); 8] = [
    ("default", &[(300, 20), (400, 16), (700, 17)]),
    ("serif", &[(400, 7)]),
    ("mono", &[(400, 16), (700, 17)]),
    ("manrope", &[(200, 0), (400, 4), (500, 1), (600, 2)]),
    ("geist", &[(400, 5), (500, 3), (600, 6)]),
    ("instrument", &[(500, 9)]),
    ("hanken", &[(300, 10), (400, 18), (500, 11), (600, 12)]),
    ("sora", &[(100, 13), (400, 19), (500, 14), (600, 15)]),
];
/// CSS weight matching: heavy text looks for heavier faces first, light for lighter.
pub fn face(family: &str, weight: u16) -> usize {
    let list = FAMILIES
        .iter()
        .find(|f| f.0 == family)
        .map_or(FAMILIES[0].1, |f| f.1);
    let above = list.iter().find(|f| f.0 >= weight);
    let below = list.iter().rev().find(|f| f.0 <= weight);
    let (first, second) = if weight > 500 {
        (above, below)
    } else {
        // 400 and 500 try each other before a lighter face
        let middle = list
            .iter()
            .find(|f| weight >= 400 && (weight..=500).contains(&f.0));
        (middle.or(below), above)
    };
    first.or(second).unwrap_or(&list[0]).1
}

#[derive(Clone, Copy)]
pub struct Style {
    pub face: usize,
    pub size: u16,
    pub tracking: f32,
}
impl Style {
    pub fn new(face: usize, size: u16) -> Self {
        Self {
            face,
            size,
            tracking: 0.,
        }
    }
}
fn font(bytes: &'static [u8]) -> Draw<Font> {
    Font::from_bytes(bytes, FontSettings::default()).map_err(str::to_owned)
}
fn serif() -> Draw<Font> {
    // Classic falls back to the OS for the Latin characters absent in its font.
    // Only read the local system face. It is never packaged or redistributed.
    #[cfg(target_os = "macos")]
    if std::env::var_os("CALM_EMBEDDED_FONTS").is_none()
        && let Ok(bytes) = std::fs::read("/System/Library/Fonts/Supplemental/Georgia.ttf")
        && let Ok(face) = Font::from_bytes(bytes, FontSettings::default())
    {
        return Ok(face);
    }
    font(include_bytes!("../art/instrument-serif-400.ttf"))
}
/// A typeface, read completely or, when it is a large one of the TV, only where it is used.
enum Typeface {
    Whole(Box<Font>),
    Mapped(Mapped),
}
impl Typeface {
    fn has(&self, c: char) -> bool {
        match self {
            Self::Whole(f) => f.has_glyph(c),
            Self::Mapped(f) => f.has(c),
        }
    }
    fn advance(&self, c: char, size: f32) -> f32 {
        match self {
            Self::Whole(f) => f.metrics(c, size).advance_width,
            Self::Mapped(f) => f.advance(c, size),
        }
    }
    fn kern(&self, left: char, c: char, size: f32) -> f32 {
        match self {
            Self::Whole(f) => f.horizontal_kern(left, c, size).unwrap_or(0.),
            Self::Mapped(f) => f.kern(left, c, size),
        }
    }
    /// The right edge of its ink.
    fn right(&self, c: char, size: f32) -> f32 {
        match self {
            Self::Whole(f) => {
                let m = f.metrics(c, size);
                m.xmin as f32 + m.width as f32
            }
            Self::Mapped(f) => f.right(c, size),
        }
    }
    /// Coverage, width, left edge and the top above the baseline.
    fn mask(&self, c: char, size: f32) -> Mask {
        match self {
            Self::Whole(f) => {
                let (m, mask) = f.rasterize(c, size);
                (mask, m.width, m.xmin, m.ymin + m.height as i32)
            }
            Self::Mapped(f) => mask(f.draw(c, size)),
        }
    }
    /// How far a line reaches above and below its baseline, and the height of a line.
    fn line(&self, size: f32) -> Option<(f32, f32, f32)> {
        match self {
            Self::Whole(f) => f
                .horizontal_line_metrics(size)
                .map(|m| (m.ascent, m.descent, m.new_line_size)),
            Self::Mapped(f) => Some(f.line(size)),
        }
    }
}
type Mask = (Vec<u8>, usize, i32, i32);
fn mask(drawn: Option<(image::GrayImage, i32, i32)>) -> Mask {
    drawn.map_or_else(
        || (vec![], 1, 0, 0),
        |(image, left, top)| {
            let width = image.width() as usize;
            (image.into_raw(), width, left, top)
        },
    )
}
/// The interface face of the TV in this weight, by its exact name: the folder has slanted and
/// condensed ones and other scripts beside it.
fn of_the_tv(folder: &std::path::Path, weight: &str) -> Option<Mapped> {
    Mapped::open(&folder.join(format!("LG_Smart_UI-{weight}.ttf")))
}
/// The interface face of the platform. Read at run time, never packaged.
fn system(weight: &str) -> Draw<Typeface> {
    let bold = weight == "Bold";
    let read = |path: &std::path::Path| {
        Font::from_bytes(std::fs::read(path).ok()?, FontSettings::default()).ok()
    };
    if std::env::var_os("CALM_EMBEDDED_FONTS").is_none() {
        if let Some(f) = of_the_tv("/usr/share/fonts".as_ref(), weight) {
            return Ok(Typeface::Mapped(f));
        }
        // Neither desktop has a light cut of these faces.
        let mac = if bold { "Arial Bold" } else { "Arial" };
        let weight = if bold { "Bold" } else { "Regular" };
        for path in [
            format!("/System/Library/Fonts/Supplemental/{mac}.ttf"),
            format!("/usr/share/fonts/truetype/liberation/LiberationSans-{weight}.ttf"),
        ] {
            if let Some(f) = read(path.as_ref()) {
                return Ok(Typeface::Whole(f.into()));
            }
        }
    }
    font(if bold {
        include_bytes!("../art/geist-600.ttf")
    } else {
        include_bytes!("../art/geist-400.ttf")
    })
    .map(|f| Typeface::Whole(f.into()))
}
const FACES: usize = 21;
/// The packaged file of a face of `FAMILIES`, None for one of the platform.
fn packaged(index: usize) -> Option<&'static [u8]> {
    Some(match index {
        0 => include_bytes!("../art/manrope-200.ttf"),
        1 => include_bytes!("../art/manrope-500.ttf"),
        2 => include_bytes!("../art/manrope-600.ttf"),
        3 => include_bytes!("../art/geist-500.ttf"),
        4 => include_bytes!("../art/manrope-400.ttf"),
        5 => include_bytes!("../art/geist-400.ttf"),
        6 => include_bytes!("../art/geist-600.ttf"),
        8 => include_bytes!("../art/instrument-serif-italic-400.ttf"),
        9 => include_bytes!("../art/instrument-sans-500.ttf"),
        10 => include_bytes!("../art/hanken-300.ttf"),
        11 => include_bytes!("../art/hanken-500.ttf"),
        12 => include_bytes!("../art/hanken-600.ttf"),
        13 => include_bytes!("../art/sora-100.ttf"),
        14 => include_bytes!("../art/sora-500.ttf"),
        15 => include_bytes!("../art/sora-600.ttf"),
        18 => include_bytes!("../art/hanken-400.ttf"),
        19 => include_bytes!("../art/sora-400.ttf"),
        _ => return None,
    })
}
fn load(index: usize) -> Draw<Typeface> {
    let whole = match index {
        7 => serif(),
        16 => return system("Regular"),
        17 => return system("Bold"),
        20 => return system("Light"),
        _ => font(packaged(index).ok_or("Unknown face")?),
    };
    whole.map(|f| Typeface::Whole(f.into()))
}
/// The faces of the designs, and the platform's fonts for characters they lack.
/// Each is read when it is first drawn: that takes long on a TV, and a design
/// needs only a few.
struct Faces {
    list: [OnceCell<Typeface>; FACES],
    system: Fallback,
}
impl Faces {
    fn new() -> Self {
        Self {
            list: [const { OnceCell::new() }; FACES],
            system: Fallback::system(),
        }
    }
    /// Whether a face has this character, without reading all of it.
    fn covers(&self, index: usize, c: char) -> bool {
        match (self.list[index].get(), packaged(index)) {
            (None, Some(bytes)) => ttf_parser::Face::parse(bytes, 0)
                .is_ok_and(|f| f.glyph_index(c).is_some_and(|g| g.0 != 0)),
            _ => self[index].has(c),
        }
    }
}
impl std::ops::Index<usize> for Faces {
    type Output = Typeface;
    fn index(&self, index: usize) -> &Typeface {
        // They are part of the program, and a test reads every one of them.
        self.list[index].get_or_init(|| load(index).expect("a packaged typeface"))
    }
}
#[derive(Clone, Copy)]
enum Glyph<'a> {
    Own(&'a Typeface, char),
    System(&'a Fallback, Extra),
}
impl Glyph<'_> {
    fn advance(self, size: f32) -> f32 {
        match self {
            Self::Own(f, c) => f.advance(c, size),
            Self::System(_, e) => e.advance * size,
        }
    }
    fn mask(self, size: f32) -> Mask {
        match self {
            Self::Own(f, c) => f.mask(c, size),
            Self::System(system, e) => mask(system.draw(e, size)),
        }
    }
    /// The right edge of its ink.
    fn right(self, size: f32) -> f32 {
        match self {
            Self::Own(f, c) => f.right(c, size),
            Self::System(_, e) => e.advance * size,
        }
    }
}
/// None for a sign no face has: leaving it out reads better than a question mark.
/// An unknown letter does show one.
fn glyph(fonts: &Faces, face: usize, c: char) -> Option<Glyph<'_>> {
    if face < FACES && fonts[face].has(c) {
        return Some(Glyph::Own(&fonts[face], c));
    }
    // Another serif for the serif faces, else the platform's own regular or bold.
    let near = match face {
        7 | 8 => 7,
        1..=3 | 6 | 12 | 14 | 15 | 17 => 17,
        _ => 16,
    };
    let mut all = std::iter::once(near).chain(0..FACES);
    if let Some(i) = all.find(|&i| fonts.covers(i, c)) {
        return Some(Glyph::Own(&fonts[i], c));
    }
    if let Some(e) = fonts.system.find(c) {
        return Some(Glyph::System(&fonts.system, e));
    }
    c.is_alphanumeric().then(|| Glyph::Own(&fonts[1], '?'))
}
fn spacing(last: Option<Glyph>, next: Glyph, style: Style) -> f32 {
    match (last, next) {
        (None, _) => 0.,
        (Some(Glyph::Own(_, l)), Glyph::Own(f, c)) => {
            f.kern(l, c, style.size as f32) + style.tracking
        }
        // Joined letters and wide scripts are never spread or tightened.
        _ => 0.,
    }
}
/// The glyphs of a line from left to right.
fn line<'a>(fonts: &'a Faces, text: &str, face: usize) -> Vec<Glyph<'a>> {
    let mut out: Vec<Glyph> = vec![];
    let mut skipped = false;
    let mut add = |c: char| match glyph(fonts, face, c) {
        // A sign that is left out takes its space along.
        Some(_) if skipped && c == ' ' => skipped = false,
        Some(g) => {
            skipped = false;
            out.push(g);
        }
        None => skipped = true,
    };
    match script::visual(text) {
        Some(order) => order.into_iter().for_each(&mut add),
        None => text.chars().take(512).for_each(&mut add),
    }
    out
}
fn label(fonts: &Faces, text: &str, style: Style, width: u32, gamma: f32) -> RgbaImage {
    let size = style.size.clamp(1, 256) as f32;
    let max = width.clamp(1, 1920);
    let mut run: Vec<(Glyph, f32)> = Vec::new();
    let mut x = 0.;
    let mut last = None;
    for g in line(fonts, text, style.face) {
        let start = x + spacing(last, g, style);
        let advance = g.advance(size);
        if start + advance > max as f32 {
            if let Some(dots) = glyph(fonts, style.face, '…') {
                let w = dots.advance(size);
                while x + w > max as f32 && !run.is_empty() {
                    x = run.pop().unwrap().1;
                }
                run.push((dots, x));
                x += w;
            }
            break;
        }
        run.push((g, start));
        x = start + advance;
        last = Some(g);
    }
    // Compensate for the lighter edge coverage of unhinted glyphs on dark backgrounds.
    // Italics can extend beyond the advance width of the last letter.
    let right = run
        .last()
        .map_or(x, |(g, start)| (start + g.right(size)).max(x));
    let mut bitmap = RgbaImage::new(
        (right.ceil() as u32).clamp(1, max),
        (size * 1.5).ceil() as u32,
    );
    for (g, offset) in run {
        let (mask, across, left, top) = g.mask(size);
        let x = offset.round() as i32 + left;
        let y = (size * 1.10).round() as i32 - top;
        for (i, &alpha) in mask.iter().enumerate() {
            if alpha == 0 {
                continue;
            }
            let (u, v) = (
                (x + (i % across) as i32) as u32,
                (y + (i / across) as i32) as u32,
            );
            if let Some(p) = bitmap.get_pixel_mut_checked(u, v) {
                *p = Rgba([
                    255,
                    255,
                    255,
                    p[3].max(((alpha as f32 / 255.).powf(gamma) * 255.).round() as u8),
                ]);
            }
        }
    }
    bitmap
}

pub(crate) fn rounded(width: u32, height: u32, radius: u32) -> RgbaImage {
    let r = radius as f32;
    RgbaImage::from_fn(width, height, |x, y| {
        let x = x as f32 + 0.5;
        let distance = (x - x.clamp(r, width as f32 - r)).hypot({
            let y = y as f32 + 0.5;
            y - y.clamp(r, height as f32 - r)
        });
        Rgba([
            255,
            255,
            255,
            ((r + 0.5 - distance).clamp(0., 1.) * 255.) as u8,
        ])
    })
}

impl<'a> Painter<'a> {
    pub fn new(mut canvas: WindowCanvas, creator: &'a TextureCreator<WindowContext>) -> Draw<Self> {
        canvas
            .set_logical_size(1920, 1080)
            .map_err(|e| e.to_string())?;
        canvas.set_blend_mode(BlendMode::Blend);
        Ok(Self {
            canvas,
            creator,
            textures: HashMap::new(),
            bytes: 0,
            made: 0,
            tick: 0,
            screen: 0,
            fonts: Faces::new(),
            zoom: None,
            opacity: 1.,
            ahead: None,
            texts: None,
            part: "",
            private_frame: false,
        })
    }
    pub fn begin(&mut self) {
        self.clear(Color::RGB(11, 13, 20));
    }
    pub fn clear(&mut self, color: Color) {
        self.covered();
        self.still();
        self.canvas.set_clip_rect(None);
        self.canvas.set_draw_color(color);
        self.canvas.clear();
        self.screen = self.tick;
        self.private_frame = false;
    }
    /// Keep readback disabled until the entire canvas has been cleared.
    pub(crate) fn mark_private(&mut self) {
        self.covered();
        self.still();
        self.private_frame = true;
    }
    pub fn can_inspect(&self) -> bool {
        !self.private_frame
    }
    /// Scale and move whatever is drawn next around a centre, until `still`.
    pub fn zoom(&mut self, center: Point, scale: f32, dy: f32, opacity: f32) {
        self.zoom = Some(Zoom { center, scale, dy });
        self.opacity = opacity.clamp(0., 1.);
    }
    pub fn still(&mut self) {
        self.zoom = None;
        self.opacity = 1.;
    }
    /// Another page covers what was drawn. Its texts are not there to be read.
    pub fn covered(&mut self) {
        if let Some(texts) = &mut self.texts {
            texts.clear();
        }
    }
    pub fn safe(&mut self) {
        self.canvas.set_clip_rect(safe_area());
    }
    /// Make what `draw` needs without drawing it, until the time is over but at least one
    /// picture. True when there is more to make. Never at the cost of what is on the screen.
    pub fn ahead(&mut self, time: Duration, draw: impl FnOnce(&mut Self) -> Draw) -> bool {
        let before = self.made;
        self.ahead = Some((Instant::now() + time, before));
        let stopped = draw(self).is_err();
        self.ahead = None;
        self.still();
        stopped && self.made > before
    }
    pub fn cached_bytes(&self) -> usize {
        self.bytes
    }
    fn upload(&self, img: &RgbaImage) -> Draw<Texture<'a>> {
        let (w, h) = img.dimensions();
        let mut texture = self
            .creator
            .create_texture_static(PixelFormatEnum::RGBA32, w, h)
            .map_err(|e| e.to_string())?;
        texture.set_blend_mode(BlendMode::Blend);
        texture
            .update(None, img, (w * 4) as usize)
            .map_err(|e| e.to_string())?;
        Ok(texture)
    }
    fn cache(
        &mut self,
        key: &str,
        make: impl FnOnce(&Faces) -> Draw<RgbaImage>,
    ) -> Draw<(u32, u32)> {
        self.tick += 1;
        if !self.textures.contains_key(key) {
            if let Some((until, before)) = self.ahead
                && self.made > before
                && Instant::now() >= until
            {
                return Err("Later".into());
            }
            let img = make(&self.fonts)?;
            let (w, h) = img.dimensions();
            let bytes = img.as_raw().len();
            if w == 0 || h == 0 || w > 1920 || h > 1080 || bytes > LIMIT {
                return Err("Texture too large".into());
            }
            while self.bytes + bytes > LIMIT || self.textures.len() >= PIECES {
                let oldest = self.textures.iter().min_by_key(|(_, e)| e.used).unwrap();
                if self.ahead.is_some() && oldest.1.used > self.screen {
                    return Err("No room".into());
                }
                let oldest = oldest.0.clone();
                self.bytes -= self.textures.remove(&oldest).unwrap().bytes;
            }
            let texture = self.upload(&img)?;
            self.made += 1;
            self.textures.insert(
                key.into(),
                AtlasEntry {
                    texture,
                    bytes,
                    used: self.tick,
                },
            );
            self.bytes += bytes;
        }
        let e = self.textures.get_mut(key).unwrap();
        e.used = self.tick;
        let q = e.texture.query();
        Ok((q.width, q.height))
    }
    fn paint(&mut self, key: &str, rect: Rect, tint: Color) -> Draw {
        if self.ahead.is_some() {
            return Ok(());
        }
        let t = &mut self.textures.get_mut(key).unwrap().texture;
        t.set_color_mod(tint.r, tint.g, tint.b);
        t.set_alpha_mod((tint.a as f32 * self.opacity).round() as u8);
        let Some(z) = self.zoom else {
            return self.canvas.copy(t, None, rect);
        };
        let (cx, cy) = (z.center.x as f32, z.center.y as f32);
        self.canvas.copy_f(
            t,
            None,
            sdl2::rect::FRect::new(
                cx + (rect.x as f32 - cx) * z.scale,
                cy + (rect.y as f32 - cy) * z.scale + z.dy,
                rect.width() as f32 * z.scale,
                rect.height() as f32 * z.scale,
            ),
        )
    }
    /// CSS box-shadow. Drawn once at quarter size, since it is only a blur.
    pub fn shadow(&mut self, r: Rect, radius: u32, dy: i32, blur: u32, color: Color) -> Draw {
        let pad = blur as i32 * 3 / 2;
        let (w, h) = (r.width() + 2 * pad as u32, r.height() + 2 * pad as u32);
        let key = format!("shadow/{}/{}/{radius}/{blur}", r.width(), r.height());
        let (rw, rh) = (r.width() as f32, r.height() as f32);
        self.cache(&key, |_| {
            // A rounded box blurred by sigma is close to the normal integral of
            // its signed distance.
            let sigma = (blur as f32 / 2.).max(1.);
            let rad = (radius as f32).min(rw.min(rh) / 2.);
            let (sw, sh) = (w.div_ceil(4), h.div_ceil(4));
            Ok(RgbaImage::from_fn(sw, sh, |x, y| {
                let px = ((x as f32 + 0.5) * w as f32 / sw as f32 - w as f32 / 2.).abs();
                let py = ((y as f32 + 0.5) * h as f32 / sh as f32 - h as f32 / 2.).abs();
                let (qx, qy) = (px - rw / 2. + rad, py - rh / 2. + rad);
                let d = qx.max(0.).hypot(qy.max(0.)) + qx.max(qy).min(0.) - rad;
                let t = 1. / (1. + (1.702 * d / sigma).exp());
                Rgba([255, 255, 255, (t * 255.).round() as u8])
            }))
        })?;
        self.paint(&key, Rect::new(r.x - pad, r.y - pad + dy, w, h), color)
    }
    /// Rounded box filled with a linear CSS gradient (0 degrees points up).
    pub fn gradient(&mut self, r: Rect, radius: u32, degrees: f32, stops: &[(f32, Color)]) -> Draw {
        let (w, h) = kept(r);
        let key = format!("gradient/{w}/{h}/{radius}/{degrees}/{stops:?}");
        // One as wide as the screen has no detail that a quarter of the size would lose.
        let part = if radius == 0 && w == 1920 { 4 } else { 1 };
        let (w, h) = (w.div_ceil(part), h.div_ceil(part));
        self.cache(&key, |_| {
            let (sin, cos) = degrees.to_radians().sin_cos();
            let length = (w as f32 * sin).abs() + (h as f32 * cos).abs();
            let mut img = rounded(w, h, radius.min(w.min(h) / 2));
            for (x, y, p) in img.enumerate_pixels_mut() {
                let (dx, dy) = (
                    x as f32 + 0.5 - w as f32 / 2.,
                    y as f32 + 0.5 - h as f32 / 2.,
                );
                let c = blend(stops, (dx * sin - dy * cos) / length + 0.5);
                *p = Rgba([
                    c.r,
                    c.g,
                    c.b,
                    (c.a as f32 * p[3] as f32 / 255.).round() as u8,
                ]);
            }
            Ok(img)
        })?;
        self.paint(&key, r, WHITE)
    }
    /// Outline just inside `r`, as an inset CSS ring.
    pub fn ring(&mut self, r: Rect, radius: u32, width: u32, color: Color) -> Draw {
        let (w, h) = kept(r);
        if width == 0 || w <= 2 * width || h <= 2 * width {
            return Ok(());
        }
        let radius = radius.min(w.min(h) / 2);
        let key = format!("ring/{w}/{h}/{radius}/{width}");
        self.cache(&key, |_| {
            let mut outer = rounded(w, h, radius);
            let inner = rounded(w - 2 * width, h - 2 * width, radius.saturating_sub(width));
            for (x, y, p) in inner.enumerate_pixels() {
                let o = outer.get_pixel_mut(x + width, y + width);
                o[3] = o[3].saturating_sub(p[3]);
            }
            Ok(outer)
        })?;
        self.paint(&key, r, color)
    }
    /// Classic's ambient light: an ellipse above the top edge.
    pub fn glow(&mut self, color: Color) -> Draw {
        self.cache("glow", |_| {
            Ok(RgbaImage::from_fn(480, 180, |x, y| {
                let dx = (x as f32 * 4. + 2. - 499.2) / 1400.;
                let dy = (y as f32 * 4. + 2. + 43.2) / 640.;
                let t = (1. - dx.hypot(dy) / 0.7).clamp(0., 1.);
                Rgba([255, 255, 255, (t * 255.).round() as u8])
            }))
        })?;
        self.paint("glow", Rect::new(0, 0, 1920, 720), color)
    }
    pub fn glass(
        &mut self,
        key: &str,
        region: Rect,
        dest: Rect,
        blur: &image::RgbImage,
        radius: u32,
        selected: bool,
    ) -> Draw {
        let (w, h) = (blur.width(), blur.height());
        self.cache(key, |_| {
            let radius = radius.min(region.width().min(region.height()) / 2);
            let mut tile = rounded(region.width(), region.height(), radius);
            for (x, y, mask) in tile.enumerate_pixels_mut() {
                // A tile that reaches past the picture goes on with its edge.
                let at = |from: i32, by: u32, end: u32| (from + by as i32).clamp(0, end as i32 - 1);
                let rgb = blur.get_pixel(at(region.x, x, w) as u32, at(region.y, y, h) as u32);
                let t = y as f32 / region.height() as f32;
                let mut white = 0.13 - 0.09 * t;
                if selected {
                    white += (1. - white) * 0.16;
                }
                let edge = x
                    .min(region.width() - x - 1)
                    .min(y.min(region.height() - y - 1));
                if edge == 0 {
                    white += (1. - white) * if y == 0 { 0.35 } else { 0.08 };
                }
                for c in 0..3 {
                    mask[c] = (rgb[c] as f32 * (1. - white) + 255. * white).round() as u8;
                }
            }
            Ok(tile)
        })?;
        self.paint(key, dest, WHITE)
    }
    /// A picture made once and drawn at any size between two pixels, without the zoom.
    pub fn slide(
        &mut self,
        key: &str,
        [x, y, w, h]: [f32; 4],
        opacity: f32,
        make: impl FnOnce() -> RgbaImage,
    ) -> Draw {
        self.cache(key, |_| Ok(make()))?;
        if self.ahead.is_some() {
            return Ok(());
        }
        let t = &mut self.textures.get_mut(key).unwrap().texture;
        t.set_color_mod(255, 255, 255);
        t.set_alpha_mod((255. * opacity).round() as u8);
        let to = sdl2::rect::FRect::new(x, y, w, h);
        self.canvas.copy_f(t, None, to)
    }
    /// A picture made once for its size.
    pub fn baked(
        &mut self,
        key: &str,
        rect: Rect,
        tint: Color,
        make: impl FnOnce() -> RgbaImage,
    ) -> Draw {
        self.cache(key, |_| Ok(make()))?;
        self.paint(key, rect, tint)
    }
    pub fn picture(&mut self, key: &str, bytes: &'static [u8], rect: Rect, color: Color) -> Draw {
        self.cache(key, |_| {
            image::load_from_memory(bytes)
                .map(|i| i.to_rgba8())
                .map_err(|e| e.to_string())
        })?;
        self.paint(key, rect, color)
    }
    /// A picture of the full size that is read elsewhere.
    pub fn scenery(&mut self, key: &str, make: impl FnOnce() -> Option<RgbaImage>) -> Draw {
        self.cache(key, |_| make().ok_or("Unreadable picture".into()))?;
        self.paint(key, Rect::new(0, 0, 1920, 1080), WHITE)
    }
    /// A picture from a downloaded theme, scaled to its place. Its size is not trusted.
    pub fn backdrop(&mut self, key: &str, bytes: &[u8], rect: Rect) -> Draw {
        self.cache(key, |_| {
            let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes))
                .with_guessed_format()
                .map_err(|e| e.to_string())?;
            let mut limits = image::Limits::default();
            limits.max_image_width = Some(8192);
            limits.max_image_height = Some(8192);
            limits.max_alloc = Some(96 * 1024 * 1024);
            reader.limits(limits);
            let picture = reader.decode().map_err(|e| e.to_string())?;
            Ok(picture
                .resize_exact(
                    rect.width(),
                    rect.height(),
                    image::imageops::FilterType::Triangle,
                )
                .to_rgba8())
        })?;
        self.paint(key, rect, WHITE)
    }
    pub fn pill(&mut self, r: Rect, color: Color) -> Draw {
        self.rounded(r, r.height() / 2, color)
    }
    pub fn rounded(&mut self, r: Rect, radius: u32, color: Color) -> Draw {
        let (w, h) = kept(r);
        let radius = radius.min(w.min(h) / 2);
        let key = format!("shape/{w}/{h}/{radius}");
        self.cache(&key, |_| Ok(rounded(w, h, radius)))?;
        self.paint(&key, r, color)
    }
    pub fn measure(&self, text: &str, style: Style) -> u32 {
        let mut width = 0.;
        let mut prev = None;
        for g in line(&self.fonts, text, style.face) {
            width += spacing(prev, g, style) + g.advance(style.size as f32);
            prev = Some(g);
        }
        width.round() as u32
    }
    fn see(&mut self, text: &str, style: Style, r: Rect, color: Color) -> Draw {
        if self.texts.is_none() || text.trim().is_empty() {
            return Ok(());
        }
        let whole = r;
        let screen = Rect::new(0, 0, 1920, 1080);
        // Only what the page's own edge leaves of it.
        let r = self.zoom.map_or(r, |z| {
            let (x, y) = (z.center.x as f32, z.center.y as f32);
            Rect::new(
                (x + (r.x as f32 - x) * z.scale) as i32,
                (y + (r.y as f32 - y) * z.scale + z.dy) as i32,
                (r.width() as f32 * z.scale) as u32,
                (r.height() as f32 * z.scale) as u32,
            )
        });
        let seen = match self.canvas.clip_rect() {
            ClippingRect::Some(clip) => r.intersection(clip),
            _ => Some(r),
        };
        let Some(seen) = seen.and_then(|s| s.intersection(screen)) else {
            return Ok(());
        };
        if seen.height() * 3 < r.height() * 2 {
            return Ok(());
        }
        let scale = self.zoom.map_or(1., |z| z.scale);
        let wide = self.measure(text, style);
        let cut = (seen.width() * 3) as f32 / 2. < wide as f32 * scale;
        let pixels = self.canvas.read_pixels(seen, PixelFormatEnum::RGBA32)?;
        let faded = f64::from(color.a) / 255. * f64::from(self.opacity);
        let letter = f32::from(style.size) / 2. * scale;
        let (contrast, back) = legible(&pixels, seen.width() as usize, color, faded, letter);
        let image = label(&self.fonts, text, style, r.width(), 1.);
        let drawn = |y: &u32| (0..image.width()).any(|x| image.get_pixel(x, *y)[3] > 40);
        let rows = || (0..image.height()).filter(drawn);
        let ink = (
            whole.y + rows().next().unwrap_or(0) as i32,
            whole.y + rows().next_back().unwrap_or(0) as i32,
        );
        let (text, size) = (text.to_owned(), style.size);
        let seen = Seen {
            text,
            size,
            bold: FAMILIES.iter().any(|f| f.1.contains(&(700, style.face))),
            color,
            contrast,
            back,
            place: seen,
            part: self.part,
            opacity: self.opacity,
            cut,
            short: whole.width() < wide,
            ink,
        };
        self.texts.as_mut().unwrap().push(seen);
        Ok(())
    }
    pub fn text(
        &mut self,
        text: &str,
        style: Style,
        area: Rect,
        align: f32,
        color: Color,
    ) -> Draw<u32> {
        // Dark text needs no compensation for thin edges.
        let dark = u32::from(color.r) + u32::from(color.g) + u32::from(color.b) < 270;
        let gamma = if dark { 1. } else { 0.68 };
        if self.private_frame {
            // The QR panel is drawn at full size. Drop the label texture as
            // soon as it is copied. Do not build a key or sample text contrast.
            let image = label(&self.fonts, text, style, area.width(), gamma);
            let (w, h) = image.dimensions();
            let mut texture = self.upload(&image)?;
            texture.set_color_mod(color.r, color.g, color.b);
            texture.set_alpha_mod(color.a);
            let x = area.x() + ((area.width() - w) as f32 * align) as i32;
            self.canvas.copy(
                &texture,
                None,
                Rect::new(x, area.center().y - h as i32 / 2, w, h),
            )?;
            return Ok(w);
        }
        let key = format!(
            "label/{dark}/{}/{}/{}/{}/{text}",
            style.face,
            style.size,
            style.tracking,
            area.width()
        );
        let (w, h) = self.cache(&key, |fonts| {
            Ok(label(fonts, text, style, area.width(), gamma))
        })?;
        let x = area.x() + ((area.width() - w) as f32 * align) as i32;
        self.see(
            text,
            style,
            Rect::new(x, area.center().y - h as i32 / 2, w, h),
            color,
        )?;
        self.paint(
            &key,
            Rect::new(x, area.center().y - h as i32 / 2, w, h),
            color,
        )?;
        Ok(w)
    }
}

/// One line of text in a CSS line box, using the face's own ascent and descent.
pub struct Line {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub align: f32,
}
impl Painter<'_> {
    pub fn line(&mut self, text: &str, style: Style, at: Line, color: Color) -> Draw<u32> {
        let metrics = self.fonts[style.face].line(style.size as f32);
        // `text` puts the baseline 0.35 em below the middle of its area.
        let shift = metrics.map_or(0., |(up, down, _)| {
            (up + down) / 2. - 0.35 * style.size as f32
        });
        let area = Rect::new(
            at.x,
            at.y + shift.round() as i32,
            at.width.max(1),
            at.height,
        );
        self.text(text, style, area, at.align, color)
    }
    /// The natural height of a line, as `line-height: normal`.
    pub fn line_height(&self, style: Style) -> u32 {
        self.fonts[style.face]
            .line(style.size as f32)
            .map_or(style.size as u32, |m| m.2.round() as u32)
    }
}
/// How well a text of this colour stands out from the pixels behind it, and what is behind
/// it at its worst: the least of all pieces as wide as a letter, so that a bright patch
/// behind one letter or the end of a gradient counts.
///
/// It is a sample. One pixel in seven is read, another one in each row, and a tenth of each
/// piece may be worse: the edge of a tile or a single star. A spot smaller than that, what
/// is drawn over the text later, and the soft edges of thin letters are not seen.
fn legible(pixels: &[u8], width: usize, color: Color, opacity: f64, letter: f32) -> (f64, [u8; 3]) {
    let pieces = ((width as f32 / letter.max(1.)).round() as usize).clamp(1, width.max(1));
    let mut all = vec![Vec::new(); pieces];
    for (y, row) in pixels.chunks_exact(width.max(1) * 4).enumerate() {
        for (x, p) in row.chunks_exact(4).enumerate().skip(y * 3 % 7).step_by(7) {
            let mix = |c: u8, b: u8| f64::from(b) + (f64::from(c) - f64::from(b)) * opacity;
            let front = light([mix(color.r, p[0]), mix(color.g, p[1]), mix(color.b, p[2])]);
            let back = light([p[0], p[1], p[2]].map(f64::from));
            let ratio = (front.max(back) + 0.05) / (front.min(back) + 0.05);
            all[x * pieces / width].push((ratio, [p[0], p[1], p[2]]));
        }
    }
    let worst = all.iter_mut().filter_map(|piece| {
        piece.sort_by(|a, b| a.0.total_cmp(&b.0));
        piece.get(piece.len() / 10).copied()
    });
    worst.min_by(|a, b| a.0.total_cmp(&b.0)).unwrap_or_default()
}
/// The WCAG contrast of two colours, 1 to 21.
pub fn ratio(a: [u8; 3], b: [u8; 3]) -> f64 {
    let [a, b] = [a, b].map(|c| light(c.map(f64::from)));
    (a.max(b) + 0.05) / (a.min(b) + 0.05)
}
/// Relative luminance of an sRGB colour.
fn light(rgb: [f64; 3]) -> f64 {
    let [r, g, b] = rgb.map(|c| {
        let c = c / 255.;
        if c <= 0.04045 {
            c / 12.92
        } else {
            ((c + 0.055) / 1.055).powf(2.4)
        }
    });
    0.2126 * r + 0.7152 * g + 0.0722 * b
}
fn blend(stops: &[(f32, Color)], t: f32) -> Color {
    let next = stops.iter().position(|s| s.0 >= t).unwrap_or(stops.len());
    if next == 0 || next == stops.len() {
        return stops[next.min(stops.len() - 1)].1;
    }
    let ((a, from), (b, to)) = (stops[next - 1], stops[next]);
    let k = if b > a { (t - a) / (b - a) } else { 1. };
    let mix = |x: u8, y: u8| (x as f32 + (y as f32 - x as f32) * k).round() as u8;
    Color::RGBA(
        mix(from.r, to.r),
        mix(from.g, to.g),
        mix(from.b, to.b),
        mix(from.a, to.a),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    /// Isolate SDL's process-wide driver choice from the other Rust tests: true in a
    /// process of its own, which the first call starts for this one test.
    fn alone(test: &str) -> bool {
        if std::env::var("SDL_VIDEODRIVER").as_deref() == Ok("dummy") {
            return true;
        }
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .env("SDL_VIDEODRIVER", "dummy")
            .args(["--exact", &format!("render::tests::{test}")])
            .status()
            .unwrap();
        assert!(status.success());
        false
    }
    /// 300 x 30 pixels, each as grey as `shade` says.
    fn greys(shade: impl Fn(usize, usize) -> u8) -> Vec<u8> {
        let all = (0..30).flat_map(|y| (0..300).map(move |x| (x, y)));
        all.flat_map(|(x, y)| [shade(x, y), shade(x, y), shade(x, y), 255])
            .collect()
    }
    #[test]
    fn legible_is_exact_and_counts_every_letter() {
        let white = |pixels: &[u8], opacity, letter| {
            let (ratio, back) = legible(pixels, 300, Color::WHITE, opacity, letter);
            (ratio, back[0])
        };
        // One colour behind it: the same number as the formula, all its digits
        for shade in [0, 118, 119, 200] {
            let (found, back) = white(&greys(|_, _| shade), 1., 10.);
            assert!((found - ratio([255; 3], [shade; 3])).abs() < 1e-9);
            assert_eq!(back, shade);
        }
        // Half there: white at 0.5 on black is a middle grey
        let half = white(&greys(|_, _| 0), 0.5, 10.).0;
        assert!((half - (light([127.5; 3]) + 0.05) / 0.05).abs() < 1e-9);
        // A bright patch behind one letter of thirty. The whole box at once misses it.
        let patch = greys(|x, _| if (143..153).contains(&x) { 250 } else { 20 });
        assert!(white(&patch, 1., f32::MAX).0 > 15.);
        assert!(white(&patch, 1., 10.).0 < 1.1);
        // The bright end of a gradient, too
        let slope = greys(|x, _| (20 + x * 106 / 300) as u8);
        assert!(white(&slope, 1., f32::MAX).0 > 4.5);
        let (end, back) = white(&slope, 1., 10.);
        assert!(end < 4.5 && back > 118, "{end} on {back}");
        // What it does not see, as its description says: a spot, or a line one pixel high
        let spot = greys(|x, y| if x / 3 == 50 && y / 3 == 5 { 250 } else { 20 });
        assert!(white(&spot, 1., 10.).0 > 15.);
        let line = greys(|_, y| if y == 12 { 250 } else { 20 });
        assert!(white(&line, 1., 10.).0 > 15.);
    }
    #[test]
    fn small_faded_and_cut_texts_are_seen_as_they_are() {
        if !alone("small_faded_and_cut_texts_are_seen_as_they_are") {
            return;
        }
        let sdl = sdl2::init().unwrap();
        let video = sdl.video().unwrap();
        let window = video.window("test", 1920, 1080).hidden().build().unwrap();
        let canvas = window.into_canvas().software().build().unwrap();
        let creator = canvas.texture_creator();
        let mut painter = Painter::new(canvas, &creator).unwrap();
        painter.texts = Some(vec![]);
        let area = Rect::new(100, 100, 400, 40);
        // White on these two greys is 4.54 and 4.48: at every small size on its side of 4.5
        for size in [13, 15, 17, 19, 22] {
            for (grey, fine) in [(118, true), (119, false)] {
                painter.clear(Color::RGB(grey, grey, grey));
                let style = Style::new(4, size);
                painter
                    .text("Kleingedrucktes", style, area, 0., Color::WHITE)
                    .unwrap();
                let seen = painter.texts.as_mut().unwrap().pop().unwrap();
                assert_eq!(seen.contrast >= 4.5, fine, "{size} px: {}", seen.contrast);
                assert!(!seen.cut);
            }
        }
        // A bright patch behind the first letter of a small text, then the same text faded
        let style = Style::new(4, 15);
        painter.clear(Color::BLACK);
        painter.canvas.set_draw_color(Color::WHITE);
        painter
            .canvas
            .fill_rect(Rect::new(98, 100, 10, 40))
            .unwrap();
        painter
            .text("Kleingedrucktes", style, area, 0., Color::WHITE)
            .unwrap();
        let patched = painter.texts.as_mut().unwrap().pop().unwrap();
        assert!(
            patched.contrast < 1.1,
            "{} on {:?}",
            patched.contrast,
            patched.back
        );
        painter.clear(Color::BLACK);
        painter.zoom(area.center(), 1., 0., 0.4);
        painter
            .text("Kleingedrucktes", style, area, 0., Color::WHITE)
            .unwrap();
        let faded = painter.texts.as_mut().unwrap().pop().unwrap();
        assert!((faded.contrast - (light([102.; 3]) + 0.05) / 0.05).abs() < 0.01);
        // Past an edge or shortened it is there, but says so. Hidden by the edge it is
        // gone, while the text beside it stays.
        painter.clear(Color::BLACK);
        let mut names = |clip: Rect, area| {
            painter.canvas.set_clip_rect(clip);
            painter
                .text("Kleingedrucktes", style, area, 0., Color::WHITE)
                .unwrap();
            let beside = Rect::new(600, 300, 400, 40);
            painter.canvas.set_clip_rect(None);
            painter
                .text("Other", style, beside, 0., Color::WHITE)
                .unwrap();
            let all = painter.texts.replace(vec![]).unwrap();
            all.into_iter().map(|t| (t.text, t.cut)).collect::<Vec<_>>()
        };
        let (name, other) = (
            |cut| ("Kleingedrucktes".to_owned(), cut),
            ("Other".to_owned(), false),
        );
        let screen = Rect::new(0, 0, 1920, 1080);
        assert_eq!(names(screen, area), [name(false), other.clone()]);
        assert_eq!(
            names(Rect::new(0, 0, 140, 1080), area),
            [name(true), other.clone()]
        );
        assert_eq!(
            names(screen, Rect::new(100, 100, 40, 40)),
            [name(true), other.clone()]
        );
        assert_eq!(names(Rect::new(0, 0, 1920, 118), area), [other]);
    }
    #[test]
    fn private_guest_frames_leave_no_labels_or_diagnostic_text() {
        if !alone("private_guest_frames_leave_no_labels_or_diagnostic_text") {
            return;
        }
        use crate::{guest, home::Home, scene::Scene, store::Store, words::Words};
        let sdl = sdl2::init().unwrap();
        let video = sdl.video().unwrap();
        let canvas = video
            .window("test", 1920, 1080)
            .hidden()
            .build()
            .unwrap()
            .into_canvas()
            .software()
            .build()
            .unwrap();
        let creator = canvas.texture_creator();
        let mut painter = Painter::new(canvas, &creator).unwrap();
        painter.texts = Some(vec![]);
        let mut home = Home::new(Default::default(), Store::open(None), Words::new("en-GB"));
        let scene = Scene::new(home.design());
        let fake = serde_json::json!({"name":"dummy-network-987","password":"dummy-secret-654"});
        home.got_guest(Some(&fake), 0);
        for reveal in [false, true, false] {
            painter.begin();
            home.guest.as_mut().unwrap().revealed = reveal;
            guest::draw(&scene, &mut painter, &home).unwrap();
            assert!(!painter.can_inspect());
            assert!(painter.texts.as_ref().unwrap().is_empty());
            assert!(
                painter
                    .textures
                    .keys()
                    .all(|k| !k.contains("dummy-") && !k.starts_with("label/"))
            );
        }
        home.guest_changed(true);
        assert!(home.guest.is_none());
        assert!(!painter.can_inspect(), "previous pixels still private");
        painter.begin();
        assert!(painter.can_inspect());
        painter
            .text(
                "Public",
                scene.style(400, 24., 0.),
                Rect::new(100, 100, 300, 40),
                0.,
                Color::WHITE,
            )
            .unwrap();
        assert_eq!(painter.texts.unwrap()[0].text, "Public");
        assert!(painter.textures.keys().any(|k| k.ends_with("/Public")));
    }
    #[test]
    fn the_pointer_finds_the_rows_under_a_long_title() {
        if !alone("the_pointer_finds_the_rows_under_a_long_title") {
            return;
        }
        use crate::{home::Home, menu::*, scene::Scene, store::Store, words::Words};
        let sdl = sdl2::init().unwrap();
        let video = sdl.video().unwrap();
        let window = video.window("test", 1920, 1080).hidden().build().unwrap();
        let canvas = window.into_canvas().software().build().unwrap();
        let creator = canvas.texture_creator();
        let mut painter = Painter::new(canvas, &creator).unwrap();
        let home = Home::new(Default::default(), Store::open(None), Words::new("en-GB"));
        let scene = Scene::new(home.design());
        let mut first = vec![];
        for title in [
            "Short",
            "A title of so many words that they need a second line",
        ] {
            let items = ["One", "Two", "Three"].map(|n| Item::new(n, ()));
            let page = Page::new(title, items.into());
            painter.texts = Some(vec![]);
            scene.menu(&mut painter, &page).unwrap();
            let mut texts = painter.texts.take().unwrap();
            assert!(texts.iter().all(|t| !t.short), "{title}");
            let rows = texts.split_off(texts.len() - 3);
            let said: Vec<_> = texts.iter().map(|t| t.text.as_str()).collect();
            assert_eq!(said.join(" "), title);
            for (i, row) in rows.iter().enumerate() {
                let at = row.place.center();
                assert_eq!(scene.menu_row(&painter, &page, at.x, at.y), Some(i));
            }
            first.push((texts.len(), rows[0].place.y));
        }
        assert!(first[0].0 == 1 && first[1].0 == 2 && first[1].1 > first[0].1);
    }
    #[test]
    fn bundled_serif_covers_clock_and_labels() {
        let f = font(include_bytes!("../art/instrument-serif-400.ttf")).unwrap();
        assert!(
            "0123456789:Éditorial YouTube"
                .chars()
                .all(|c| f.has_glyph(c))
        );
    }
    #[test]
    fn clipped_unicode_and_fallback() {
        let fonts = Faces::new();
        let text = label(
            &fonts,
            "Été à Zürich • 123456789",
            Style::new(1, 32),
            110,
            0.68,
        );
        assert!(text.width() <= 110 && text.pixels().any(|p| p[3] > 0));
        // A letter nobody has is a question mark, a sign is left out with its space.
        let none = Faces {
            system: Fallback::new(vec![]),
            ..Faces::new()
        };
        let shown = |text: &str| -> String {
            line(&none, text, 0)
                .into_iter()
                .map(|g| match g {
                    Glyph::Own(_, c) => c,
                    Glyph::System(..) => 'x',
                })
                .collect()
        };
        assert_eq!(shown("東"), "?");
        assert_eq!(shown("Lausanne · ☀ 8:14"), "Lausanne · 8:14");
        assert_eq!(shown("été"), "été");
        assert!(matches!(glyph(&fonts, 88, 'é'), Some(Glyph::Own(_, 'é'))));
    }
    #[test]
    fn weights_follow_css_matching() {
        assert_eq!(face("hanken", 300), 10);
        assert_eq!(face("sora", 100), 13);
        assert_eq!(face("default", 300), 20);
        assert_eq!(face("default", 600), 17);
        assert_eq!(face("geist", 700), 6);
        assert_eq!(face("manrope", 450), 1);
        assert_eq!(face("hanken", 400), 18);
        assert_eq!(face("hanken", 700), 12);
        assert_eq!(face("missing", 400), 16);
        assert!(FAMILIES.iter().all(|f| f.1.iter().all(|w| w.1 < FACES)));
    }
    #[test]
    fn every_face_can_be_read_and_only_when_needed() {
        for i in 0..FACES {
            assert!(load(i).unwrap().has('0') || i == 8, "{i}");
        }
        let fonts = Faces::new();
        glyph(&fonts, 1, 'a');
        glyph(&fonts, 1, '東');
        let read = || fonts.list.iter().filter(|f| f.get().is_some()).count();
        // Its own, the platform's for a character it lacks, and no more packaged ones.
        assert!(read() <= 5, "{}", read());
        for i in 0..FACES {
            for c in ['é', 'ß', 'Ω', '→', '·', '東'] {
                let quick = fonts.covers(i, c);
                assert_eq!(quick, fonts[i].has(c), "{i} {c}");
            }
        }
    }
    #[test]
    fn a_large_face_of_the_tv_is_read_letter_by_letter_and_looks_the_same() {
        let dir = std::env::temp_dir().join(format!("calm-lg-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // The names of a C4. Only the exact one counts, whatever the folder gives first.
        for other in ["BoldOblique", "SemiBold", "RegularOblique"] {
            let odd = dir.join(format!("LG_Smart_UI-{other}.ttf"));
            std::fs::write(odd, include_bytes!("../art/sora-100.ttf")).unwrap();
        }
        let odd = dir.join("LG_Smart_UI_Condensed-Regular.ttf");
        std::fs::write(odd, include_bytes!("../art/sora-100.ttf")).unwrap();
        assert!(of_the_tv(&dir, "Regular").is_none());
        assert!(of_the_tv(&dir, "Bold").is_none());
        for (i, weight) in [(1, "Regular"), (12, "Bold"), (9, "Light")] {
            let file = dir.join(format!("LG_Smart_UI-{weight}.ttf"));
            std::fs::write(&file, packaged(i).unwrap()).unwrap();
            let mapped = Typeface::Mapped(of_the_tv(&dir, weight).unwrap());
            let whole = load(i).unwrap();
            for size in [24., 34., 150.] {
                let (a, b) = (mapped.line(size).unwrap(), whole.line(size).unwrap());
                for (a, b) in [(a.0, b.0), (a.1, b.1), (a.2, b.2)] {
                    assert!((a - b).abs() < 0.01, "{weight} {size}: {a} {b}");
                }
                for c in "Réglages AV To 08:14 gjQ@".chars().chain(['東']) {
                    assert_eq!(mapped.has(c), whole.has(c), "{c}");
                    let (a, b) = (mapped.advance(c, size), whole.advance(c, size));
                    assert!((a - b).abs() < 0.01, "{weight} {size} {c}: {a} {b}");
                    let (a, b) = (mapped.kern('T', c, size), whole.kern('T', c, size));
                    assert!((a - b).abs() < 0.01, "{weight} {size} T{c}: {a} {b}");
                    if !whole.has(c) {
                        continue;
                    }
                    let (a, b) = (mapped.right(c, size), whole.right(c, size));
                    assert!((a - b).abs() <= 1., "{weight} {size} {c}: {a} {b}");
                    // The same ink in the same place, pixel by pixel.
                    let ink = |(m, across, left, top): Mask| {
                        let at =
                            move |i: usize| (left + (i % across) as i32, top - (i / across) as i32);
                        let ink = m.into_iter().enumerate().filter(|p| p.1 > 0);
                        ink.map(|(i, v)| (at(i), i32::from(v)))
                            .collect::<std::collections::HashMap<_, _>>()
                    };
                    let (a, b) = (ink(mapped.mask(c, size)), ink(whole.mask(c, size)));
                    let of =
                        |m: &std::collections::HashMap<_, i32>, at| m.get(at).copied().unwrap_or(0);
                    let apart = a
                        .keys()
                        .chain(b.keys())
                        .map(|at| (of(&a, at) - of(&b, at)).abs());
                    let (worst, sum) = apart.fold((0, 0), |(w, s), d| (w.max(d), s + d));
                    let mean = sum / (a.len() + b.len()).max(1) as i32;
                    // Beyond 40 pixels fontdue simplifies its curves, so one pixel can differ there.
                    let limit = if size > 40. { 160 } else { 28 };
                    assert!(
                        worst <= limit && mean <= 6,
                        "{weight} {size} {c}: {worst} {mean}"
                    );
                }
            }
        }
        // A file that is cut off or no typeface is passed over.
        std::fs::write(dir.join("LG_Smart_UI-Light.ttf"), [7; 4096]).unwrap();
        assert!(of_the_tv(&dir, "Light").is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn gradients_interpolate_and_hold_their_ends() {
        let stops = [
            (0.25, Color::RGBA(0, 0, 0, 0)),
            (0.75, Color::RGBA(200, 100, 50, 255)),
        ];
        assert_eq!(blend(&stops, 0.), stops[0].1);
        assert_eq!(blend(&stops, 1.), stops[1].1);
        assert_eq!(blend(&stops, 0.5), Color::RGBA(100, 50, 25, 128));
    }
    #[test]
    fn rounded_mask_and_screen_bounds() {
        let p = rounded(210, 84, 42);
        assert_eq!(p.get_pixel(0, 0)[3], 0);
        assert_eq!(p.get_pixel(100, 40)[3], 255);
        assert_eq!(safe_area().center(), (960, 540).into());
    }
}
