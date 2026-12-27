//! The apps' own icons: the colours of their tiles, how much of the tile they fill and
//! the one-colour logo of some docks. The rules and numbers are Classic's (colour.js,
//! and makeMono in calm.js); tests/icons.rs compares both on the same pixels.
use image::{ImageBuffer, Rgba, RgbaImage, imageops};
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::{
        Arc, OnceLock,
        atomic::{AtomicU64, Ordering},
    },
};

pub type Rgb = [u8; 3];
/// Longest side kept. The files of the display cache hold no more.
pub const SIDE: u32 = 192;
/// The square a logo is looked for in.
const MONO: u32 = 160;

fn round(v: f64) -> u8 {
    (v + 0.5).floor() as u8
}
pub fn hsl(h: f64, s: f64, l: f64) -> Rgb {
    let a = s * l.min(1. - l);
    [0., 8., 4.].map(|n| {
        let k = (n + h / 30.) % 12.;
        round(255. * (l - a * (k - 3.).min(9. - k).clamp(-1., 1.)))
    })
}
fn to_hsl(rgb: [f64; 3]) -> [f64; 3] {
    let [r, g, b] = rgb.map(|v| v / 255.);
    let (max, min) = (r.max(g).max(b), r.min(g).min(b));
    let (l, d) = ((max + min) / 2., max - min);
    if d == 0. {
        return [0., 0., l];
    }
    let h = if max == r {
        (g - b) / d + if g < b { 6. } else { 0. }
    } else if max == g {
        (b - r) / d + 2.
    } else {
        (r - g) / d + 4.
    };
    [h * 60., d / (1. - (2. * l - 1.).abs()), l]
}
pub fn hue(id: &str) -> f64 {
    id.encode_utf16()
        .fold(0_u32, |h, c| (h * 31 + u32::from(c)) % 360) as f64
}

/// How the picture sits in its tile.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// Its edges have one colour, which the tile takes.
    Full,
    /// A square picture with an empty margin, or one that no plain colour matches.
    Pad,
    /// Gaps show through.
    Logo,
}
#[derive(Debug, Clone, PartialEq)]
pub struct Look {
    pub kind: Kind,
    /// The visible part: left, top, right and bottom, as parts of the picture.
    pub frame: Option<[f64; 4]>,
    pub edge: Option<Rgb>,
    pub top: Option<Rgb>,
    pub bottom: Option<Rgb>,
}
/// Averages of the pixels it is given.
#[derive(Default)]
struct Mean([f64; 3], f64);
impl Mean {
    fn add(&mut self, p: &[u8]) {
        for (sum, v) in self.0.iter_mut().zip(p) {
            *sum += f64::from(*v);
        }
        self.1 += 1.;
    }
    fn get(&self) -> Option<Rgb> {
        (self.1 > 0.).then(|| self.0.map(|v| round(v / self.1)))
    }
}
fn far(a: Rgb, b: Rgb) -> f64 {
    a.iter().zip(b).map(|(a, b)| f64::from(a.abs_diff(b))).sum()
}
/// `d` holds 64 by 64 pixels.
pub fn analyse(d: &[u8]) -> Look {
    const N: usize = 64;
    let at = |x: usize, y: usize| &d[(y * N + x) * 4..][..4];
    let (mut x0, mut y0, mut x1, mut y1) = (N, N, 0, 0);
    for y in 0..N {
        for x in 0..N {
            if at(x, y)[3] > 128 {
                (x0, x1) = (x0.min(x), x1.max(x));
                (y0, y1) = (y0.min(y), y1.max(y));
            }
        }
    }
    if x0 == N {
        return Look {
            kind: Kind::Logo,
            frame: None,
            edge: None,
            top: None,
            bottom: None,
        };
    }
    let mean = |x0: usize, x1: usize, y0: usize, y1: usize, skip: &dyn Fn(usize, usize) -> bool| {
        let mut m = Mean::default();
        for y in y0..=y1 {
            for x in x0..=x1 {
                if at(x, y)[3] >= 230 && !skip(x, y) {
                    m.add(at(x, y));
                }
            }
        }
        m
    };
    let strip = |a, b| mean(x0, x1, a, b, &|_, _| false).get();
    let (w, h) = (x1 - x0 + 1, y1 - y0 + 1);
    let solid = mean(x0, x1, y0, y1, &|_, _| false).1 / (w * h) as f64;
    let margin = x0.max(y0).max(N - 1 - x1).max(N - 1 - y1) as f64 / N as f64;
    let ratio = w as f64 / h as f64;
    let mut kind = if solid < 0.85 || !(0.8..=1.25).contains(&ratio) {
        Kind::Logo
    } else if margin < 0.03 {
        Kind::Full
    } else {
        Kind::Pad
    };
    let mut edge = None;
    if kind == Kind::Full {
        // Not one flat colour at the edges: the picture itself has to fill the tile.
        let inside = |x: usize, y: usize| (1..N - 1).contains(&x) && (1..N - 1).contains(&y);
        let m = mean(0, N - 1, 0, N - 1, &inside);
        if m.1 > 0. {
            let average = m.0.map(|v| v / m.1);
            let mut spread = 0.;
            for y in 0..N {
                for x in (0..N).filter(|&x| !inside(x, y) && at(x, y)[3] >= 230) {
                    for (v, a) in at(x, y).iter().zip(average) {
                        spread += (f64::from(*v) - a).abs();
                    }
                }
            }
            let (top, bottom) = (strip(0, 1), strip(N - 2, N - 1));
            let slope = top.zip(bottom).map_or(0., |(a, b)| far(a, b));
            if spread / m.1 / 3. > 14. || slope > 40. {
                // Its first and last rows, over the full width.
                let row = |a, b| mean(0, N - 1, a, b, &|_, _| false).get();
                return Look {
                    kind: Kind::Pad,
                    frame: Some([0., 0., 1., 1.]),
                    edge: m.get(),
                    top: row(0, 1),
                    bottom: row(N - 2, N - 1),
                };
            }
        }
    }
    if kind == Kind::Pad {
        let inside = |x: usize, y: usize| y - y0 > 1 && y1 - y > 1 && x - x0 > 1 && x1 - x > 1;
        edge = mean(x0, x1, y0, y1, &inside).get();
        if edge.is_none() {
            kind = Kind::Logo;
        }
    }
    let part = |v: usize| v as f64 / N as f64;
    Look {
        kind,
        frame: Some([part(x0), part(y0), part(x1 + 1), part(y1 + 1)]),
        edge,
        // A picture one pixel high has no row above its last one.
        top: strip(y0, (y0 + 1).min(N - 1)),
        bottom: strip(y1.saturating_sub(1), y1),
    }
}
/// The light an icon gives and the colour of its tile. `d` holds 16 by 16 pixels.
pub fn colours(d: &[u8], look: &Look, id: &str) -> (Rgb, Rgb) {
    const N: usize = 16;
    let (mut vivid, mut weight) = ([0.; 3], 0.);
    let (mut rim, mut ring) = (Mean::default(), 0.);
    for (i, p) in d.chunks_exact(4).take(N * N).enumerate() {
        let (x, y, a) = (i % N, i / N, f64::from(p[3]) / 255.);
        if x == 0 || y == 0 || x == N - 1 || y == N - 1 {
            ring += 1.;
            if a > 0.8 {
                rim.add(&p[..3]);
            }
        }
        if a < 0.4 {
            continue;
        }
        let rgb = [p[0], p[1], p[2]].map(f64::from);
        let s = to_hsl(rgb)[1];
        let w = a * (0.15 + s * s);
        for (sum, v) in vivid.iter_mut().zip(rgb) {
            *sum += v * w;
        }
        weight += w;
    }
    let mut edge = rim.get().filter(|_| rim.1 > ring * 0.5);
    let mut glow = None;
    if weight > 0.5 {
        let [h, s, l] = to_hsl(vivid.map(|v| v / weight));
        if s > 0.22 {
            glow = Some(hsl(h, s.clamp(0.5, 0.8), l.clamp(0.36, 0.52)));
        }
    }
    if look.kind == Kind::Pad && look.edge.is_some() {
        edge = look.edge;
    }
    let glow = glow
        .or(edge.filter(|e| to_hsl(e.map(f64::from))[1] > 0.3))
        .unwrap_or_else(|| hsl(hue(id), 0.42, 0.42));
    let flat = edge.unwrap_or_else(|| hsl(to_hsl(glow.map(f64::from))[0], 0.4, 0.2));
    (glow, flat)
}
fn distance(p: &[u8], c: [f64; 3]) -> f64 {
    let part = |i: usize| (f64::from(p[i]) - c[i]).powi(2);
    (part(0) + part(1) + part(2)).sqrt()
}
/// The logo alone, white on nothing, or None when the picture is not a logo. `d` holds
/// 160 by 160 pixels.
pub fn logo(d: &[u8]) -> Option<RgbaImage> {
    const S: usize = MONO as usize;
    let at = |x: usize, y: usize| &d[(y * S + x) * 4..][..4];
    let bounds = |seen: &dyn Fn(usize, usize) -> bool| {
        let mut b: Option<[usize; 4]> = None;
        for y in 0..S {
            for x in (0..S).filter(|&x| seen(x, y)) {
                let [x0, y0, x1, y1] = b.unwrap_or([x, y, x, y]);
                b = Some([x0.min(x), y0.min(y), x1.max(x), y1.max(y)]);
            }
        }
        b
    };
    let [x0, y0, x1, y1] = bounds(&|x, y| at(x, y)[3] > 200)?;
    // Corners count twice, as in Classic.
    let mut ring: Vec<&[u8]> = vec![];
    for x in x0..=x1 {
        ring.extend([at(x, y0), at(x, y1)]);
    }
    for y in y0..=y1 {
        ring.extend([at(x0, y), at(x1, y)]);
    }
    let whole = ring.len() as f64;
    ring.retain(|p| p[3] > 200);
    let opaque = ring.len() as f64;
    let plain = opaque > whole * 0.8;
    let mut ground = [0.; 3];
    if plain {
        for p in &ring {
            for (sum, v) in ground.iter_mut().zip(*p) {
                *sum += f64::from(*v);
            }
        }
        ground = ground.map(|v| v / opaque);
        let spread: f64 = ring.iter().map(|p| distance(p, ground)).sum();
        if spread / opaque > 40. {
            return None;
        }
    }
    let mask: Vec<f64> = d
        .chunks_exact(4)
        .map(|p| {
            let a = f64::from(p[3]) / 255.;
            if plain {
                a * ((distance(p, ground) - 34.) / 60.).clamp(0., 1.)
            } else {
                a
            }
        })
        .collect();
    let covered = mask.iter().filter(|v| **v > 0.5).count() as f64;
    let area = if plain {
        (x1 - x0 + 1) * (y1 - y0 + 1)
    } else {
        S * S
    } as f64;
    if covered < area * 0.01 || covered > area * 0.55 {
        return None;
    }
    let [x0, y0, x1, y1] = bounds(&|x, y| mask[y * S + x] > 0.5)?;
    let (x0, y0) = (x0.saturating_sub(2), y0.saturating_sub(2));
    let (x1, y1) = ((x1 + 2).min(S - 1), (y1 + 2).min(S - 1));
    Some(RgbaImage::from_fn(
        (x1 - x0 + 1) as u32,
        (y1 - y0 + 1) as u32,
        |x, y| {
            let a = mask[(y0 + y as usize) * S + x0 + x as usize];
            Rgba([255, 255, 255, round(a * 255.)])
        },
    ))
}

/// Scale without dark fringes: colours count by how solid they are.
pub fn scaled(from: &RgbaImage, w: u32, h: u32) -> RgbaImage {
    let (w, h) = (w.clamp(1, 1920), h.clamp(1, 1080));
    if from.dimensions() == (w, h) {
        return from.clone();
    }
    let solid = ImageBuffer::<Rgba<f32>, Vec<f32>>::from_fn(from.width(), from.height(), |x, y| {
        let [r, g, b, a] = from.get_pixel(x, y).0.map(|v| f32::from(v) / 255.);
        Rgba([r * a, g * a, b * a, a])
    });
    let small = imageops::resize(&solid, w, h, imageops::FilterType::Triangle);
    RgbaImage::from_fn(w, h, |x, y| {
        let [r, g, b, a] = small.get_pixel(x, y).0;
        // Of a hardly visible pixel the colour is not known, nor seen.
        let colour = |v: f32| (v / a.max(1e-4) * 255.).round().clamp(0., 255.) as u8;
        Rgba([colour(r), colour(g), colour(b), (a * 255.).round() as u8])
    })
}
/// The largest whole size with the proportions of `size` inside `room`.
pub fn contain(size: (u32, u32), room: (f64, f64)) -> (u32, u32) {
    let (w, h) = (f64::from(size.0), f64::from(size.1));
    let k = (room.0 / w).min(room.1 / h);
    let whole = |v: f64| (v * k).round().max(1.) as u32;
    (whole(w), whole(h))
}

/// One app's icon.
#[derive(Debug)]
pub struct Art {
    /// Differs for every picture, for the texture cache.
    pub serial: u64,
    pub picture: RgbaImage,
    pub look: Look,
    pub light: Rgb,
    pub flat: Rgb,
    logo: OnceLock<Option<RgbaImage>>,
}
impl Art {
    pub fn new(id: &str, picture: RgbaImage) -> Self {
        static SERIAL: AtomicU64 = AtomicU64::new(1);
        let look = analyse(scaled(&picture, 64, 64).as_raw());
        let (light, flat) = colours(scaled(&picture, 16, 16).as_raw(), &look, id);
        Self {
            serial: SERIAL.fetch_add(1, Ordering::Relaxed),
            picture,
            look,
            light,
            flat,
            logo: OnceLock::new(),
        }
    }
    /// The file of an app. Neither its size nor its format is trusted.
    pub fn decode(id: &str, bytes: &[u8]) -> Option<Self> {
        let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes))
            .with_guessed_format()
            .ok()?;
        let mut limits = image::Limits::default();
        limits.max_image_width = Some(4096);
        limits.max_image_height = Some(4096);
        limits.max_alloc = Some(48 * 1024 * 1024);
        reader.limits(limits);
        let picture = reader.decode().ok()?.to_rgba8();
        let (w, h) = picture.dimensions();
        if w == 0 || h == 0 {
            return None;
        }
        let side = f64::from(SIDE);
        let picture = if w.max(h) > SIDE {
            let (w, h) = contain((w, h), (side, side));
            scaled(&picture, w, h)
        } else {
            picture
        };
        Some(Self::new(id, picture))
    }
    /// The picture in the middle of a square, as large as it fits.
    pub fn square(&self) -> RgbaImage {
        let side = f64::from(MONO);
        let (w, h) = contain(self.picture.dimensions(), (side, side));
        let mut all = RgbaImage::new(MONO, MONO);
        let small = scaled(&self.picture, w, h);
        let (x, y) = ((MONO - w) / 2, (MONO - h) / 2);
        imageops::replace(&mut all, &small, i64::from(x), i64::from(y));
        all
    }
    pub fn logo(&self) -> Option<&RgbaImage> {
        self.logo
            .get_or_init(|| logo(self.square().as_raw()))
            .as_ref()
    }
    /// A picture whose top and bottom differ: the tile behind it takes both colours.
    pub fn slope(&self) -> Option<(Rgb, Rgb)> {
        let ends = self.look.top.zip(self.look.bottom);
        ends.filter(|(a, b)| self.look.kind == Kind::Pad && far(*a, *b) > 40.)
    }
}

/// Every icon that has arrived, shared with the drawing.
#[derive(Debug, Default, Clone)]
pub struct Icons(Arc<Set>);
#[derive(Debug, Default, Clone)]
struct Set {
    art: BTreeMap<String, Arc<Art>>,
    waiting: BTreeSet<String>,
}
impl Icons {
    pub fn get(&self, id: &str) -> Option<&Arc<Art>> {
        self.0.art.get(id)
    }
    /// Asked for and not here yet: its tile stays empty instead of showing a name first.
    pub fn waiting(&self, id: &str) -> bool {
        self.0.waiting.contains(id)
    }
    pub fn wait(&mut self, id: &str) {
        if self.get(id).is_none() && !self.waiting(id) {
            Arc::make_mut(&mut self.0).waiting.insert(id.into());
        }
    }
    /// None: it could not be read. An earlier picture stays.
    pub fn set(&mut self, id: &str, art: Option<Art>) {
        let set = Arc::make_mut(&mut self.0);
        set.waiting.remove(id);
        let known = |a: &Art| set.art.get(id).is_some_and(|k| k.picture == a.picture);
        if let Some(art) = art.filter(|a| !known(a)) {
            set.art.insert(id.into(), Arc::new(art));
        }
    }
    /// Forget the apps that are gone.
    pub fn retain(&mut self, keep: impl Fn(&str) -> bool) {
        if self.0.art.keys().any(|id| !keep(id)) {
            Arc::make_mut(&mut self.0).art.retain(|id, _| keep(id));
        }
    }
}
