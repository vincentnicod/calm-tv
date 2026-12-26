//! The weather over a landscape: clouds, rain, snow, fog and storms, as in Classic
//! (weatherScene in calm.js, #wx in home.css). The pictures are made once, small, and
//! only move afterwards.
use crate::render::{Draw, Painter};
use image::{Rgba, RgbaImage};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Sky {
    Partly,
    Cloudy,
    Fog,
    Drizzle,
    Rain,
    Snow,
    Storm,
}
impl Sky {
    pub fn read(code: u8) -> Option<Self> {
        Some(match code {
            2 => Self::Partly,
            3 => Self::Cloudy,
            45 | 48 => Self::Fog,
            51..=57 => Self::Drizzle,
            61..=67 | 80..=82 => Self::Rain,
            71..=77 | 85 | 86 => Self::Snow,
            95.. => Self::Storm,
            _ => return None,
        })
    }
    /// Milliseconds between two pictures. Clouds move five pixels in a second.
    pub fn pace(self) -> u64 {
        match self {
            Self::Drizzle | Self::Rain | Self::Storm => 16,
            Self::Snow => 33,
            _ => 100,
        }
    }
    fn veil(self) -> f32 {
        match self {
            Self::Partly => 0.12,
            Self::Rain => 0.42,
            Self::Storm => 0.52,
            _ => 0.34,
        }
    }
    /// How solid the falling part is, and how long one round of it takes.
    fn fall(self) -> Option<(f32, u64)> {
        match self {
            Self::Drizzle => Some((0.7, 900)),
            Self::Rain => Some((1., 620)),
            Self::Storm => Some((1., 450)),
            Self::Snow => Some((1., 11_000)),
            _ => None,
        }
    }
}

/// The same weather always draws the same picture.
struct Dice(u64);
impl Dice {
    fn roll(&mut self) -> f32 {
        self.0 = self.0 * 16807 % 2_147_483_647;
        (self.0 - 1) as f32 / 2_147_483_646.
    }
}
/// Lay a colour of strength `a` over a pixel.
fn over(p: &mut Rgba<u8>, colour: [u8; 3], a: f32) {
    let under = f32::from(p[3]) / 255.;
    let all = a + under * (1. - a);
    if all <= 0. {
        return;
    }
    for i in 0..3 {
        let mixed = f32::from(colour[i]) * a + f32::from(p[i]) * under * (1. - a);
        p[i] = (mixed / all).round() as u8;
    }
    p[3] = (all * 255.).round() as u8;
}
const SIDE: i32 = 256;
/// Rain or snow that repeats in both directions without a seam.
fn falling(sky: Sky) -> RgbaImage {
    let colour = if sky == Sky::Snow {
        [255; 3]
    } else {
        [214, 226, 255]
    };
    let mut img = RgbaImage::from_pixel(SIDE as u32, SIDE as u32, Rgba([255, 255, 255, 0]));
    let (seed, count) = match sky {
        Sky::Snow => (7, 34),
        Sky::Drizzle => (11, 26),
        Sky::Storm => (13, 70),
        _ => (13, 48),
    };
    let mut dice = Dice(seed);
    for _ in 0..count {
        let (x, y) = (dice.roll() * SIDE as f32, dice.roll() * SIDE as f32);
        let a = 0.16 + dice.roll() * 0.3;
        let size = dice.roll();
        let mut spot = |from: (f32, f32), to: (f32, f32), strength: &dyn Fn(f32, f32) -> f32| {
            for py in from.1.floor() as i32..=to.1.ceil() as i32 {
                for px in from.0.floor() as i32..=to.0.ceil() as i32 {
                    let a = strength(px as f32 + 0.5, py as f32 + 0.5);
                    if a > 0. {
                        let at = (px.rem_euclid(SIDE) as u32, py.rem_euclid(SIDE) as u32);
                        over(img.get_pixel_mut(at.0, at.1), colour, a);
                    }
                }
            }
        };
        if sky == Sky::Snow {
            let r = 0.8 + size * 1.6;
            spot((x - r, y - r), (x + r, y + r), &|px, py| {
                (a + 0.35) * (1. - (px - x).hypot(py - y) / r).max(0.)
            });
        } else {
            let (len, width) = if sky == Sky::Drizzle {
                (6. + size * 6., 0.6)
            } else {
                (10. + size * 16., 0.8)
            };
            let lean = -len * 0.12;
            spot(
                (x + lean - 1., y - 1.),
                (x + 1., y + len + 1.),
                &|px, py| {
                    // How much of the pixel the thin line covers
                    let along = (((px - x) * lean + (py - y) * len) / (lean * lean + len * len))
                        .clamp(0., 1.);
                    let far = (px - x - along * lean).hypot(py - y - along * len);
                    a * (width / 2. + 0.5 - far).clamp(0., width)
                },
            );
        }
    }
    img
}
/// Wide banks of soft puffs that repeat sideways, denser for a covered sky.
fn clouds(dense: bool) -> RgbaImage {
    const W: i32 = 960;
    const H: i32 = 270;
    const FLAT: f32 = 0.42;
    let mut sheet = vec![0_f32; (W * H) as usize];
    let mut dice = Dice(if dense { 5 } else { 3 });
    let (banks, puffs, spread) = if dense { (7, 16, 420.) } else { (4, 11, 300.) };
    let (size, base) = if dense { (80., 0.08) } else { (60., 0.13) };
    for _ in 0..banks {
        let bx = dice.roll() * W as f32;
        let by = (24. + dice.roll().powf(1.4) * (H - 70) as f32) / FLAT;
        for _ in 0..puffs {
            let x = bx + (dice.roll() - 0.5) * spread;
            let y = by + (dice.roll() - 0.5) * 70.;
            let r = 28. + dice.roll() * size;
            let a = base + dice.roll() * 0.1;
            let rows = ((y - r) * FLAT).floor().max(0.) as i32
                ..=((y + r) * FLAT).ceil().min((H - 1) as f32) as i32;
            for py in rows {
                for px in (x - r).floor() as i32..=(x + r).ceil() as i32 {
                    let d = (px as f32 + 0.5 - x).hypot((py as f32 + 0.5) / FLAT - y) / r;
                    if d >= 1. {
                        continue;
                    }
                    let strength = if d < 0.55 {
                        1. - 0.45 * d / 0.55
                    } else {
                        0.55 * (1. - d) / 0.45
                    };
                    let to = &mut sheet[(py * W + px.rem_euclid(W)) as usize];
                    *to += a * strength * (1. - *to);
                }
            }
        }
    }
    RgbaImage::from_fn(W as u32, H as u32, |x, y| {
        let a = sheet[(y as i32 * W + x as i32) as usize];
        Rgba([255, 255, 255, (a * 255.).round() as u8])
    })
}
fn veil(night: bool) -> RgbaImage {
    let stops: [(f32, [f32; 3]); 3] = if night {
        [
            (0., [14., 18., 28.]),
            (1., [8., 10., 16.]),
            (2., [8., 10., 16.]),
        ]
    } else {
        [
            (0., [96., 106., 120.]),
            (0.62, [58., 66., 78.]),
            (1., [30., 34., 42.]),
        ]
    };
    RgbaImage::from_fn(2, 540, |_, y| {
        let t = (y as f32 + 0.5) / 540.;
        let i = usize::from(t > stops[1].0);
        let ((a, from), (b, to)) = (stops[i], stops[i + 1]);
        let k = (t - a) / (b - a);
        let v = |i: usize| (from[i] + (to[i] - from[i]) * k).round() as u8;
        Rgba([v(0), v(1), v(2), 255])
    })
}
/// Lightning, twice in 17 seconds.
fn flash(now: u64) -> f32 {
    let at = (now % 17_000) as f32 / 170.;
    let marks = [(90., 0.), (90.6, 0.22), (91.2, 0.), (91.6, 0.12), (92., 0.)];
    let between = marks.windows(2).find(|w| (w[0].0..w[1].0).contains(&at));
    between.map_or(0., |w| {
        let ((a, from), (b, to)) = (w[0], w[1]);
        from + (to - from) * (at - a) / (b - a)
    })
}
/// `night`: dark where the city is. `now` moves it.
pub fn draw(p: &mut Painter, sky: Sky, night: bool, now: u64) -> Draw {
    let key = if night { "wx/night" } else { "wx/day" };
    p.slide(key, [0., 0., 1920., 1080.], sky.veil(), || veil(night))?;
    let round = |ms: u64| (now % ms) as f32 / ms as f32;
    let dim = |day: f32| if night { 0.35 } else { day };
    if sky == Sky::Fog {
        for i in 0..2 {
            let x = 1920. * (i as f32 - round(300_000));
            p.slide("wx/clouds", [x, 470., 1920., 360.], dim(0.9), || {
                clouds(true)
            })?;
        }
        return Ok(());
    }
    let (key, dense, day) = match sky {
        Sky::Partly => ("wx/banks", false, 0.8),
        _ => ("wx/clouds", true, 0.9),
    };
    for i in 0..2 {
        let x = 1920. * (i as f32 - round(420_000));
        p.slide(key, [x, 0., 1920., 540.], dim(day), || clouds(dense))?;
    }
    if let Some((strength, ms)) = sky.fall() {
        let t = round(ms);
        let strength = if night { 0.6 } else { strength };
        let x = if sky == Sky::Snow { -80. * t } else { 0. };
        let key = format!("wx/{sky:?}");
        for row in 0..4 {
            for col in 0..5 {
                let at = [
                    x + col as f32 * 512.,
                    (row as f32 - 1. + t) * 512.,
                    512.,
                    512.,
                ];
                if at[0] < 1920. && at[1] < 1080. {
                    p.slide(&key, at, strength, || falling(sky))?;
                }
            }
        }
    }
    let light = flash(now);
    if sky == Sky::Storm && light > 0. {
        let screen = [0., 0., 1920., 1080.];
        p.slide("wx/flash", screen, light, || {
            RgbaImage::from_pixel(1, 1, Rgba([220, 228, 255, 255]))
        })?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_code_has_classics_weather() {
        let kinds = |codes: &[u8]| codes.iter().map(|c| Sky::read(*c)).collect::<Vec<_>>();
        assert_eq!(kinds(&[0, 1, 50, 60, 70, 83, 90]), [None; 7]);
        assert_eq!(
            kinds(&[2, 3, 45, 48, 51, 61, 80, 71, 86, 95, 99]),
            [
                Sky::Partly,
                Sky::Cloudy,
                Sky::Fog,
                Sky::Fog,
                Sky::Drizzle,
                Sky::Rain,
                Sky::Rain,
                Sky::Snow,
                Sky::Snow,
                Sky::Storm,
                Sky::Storm
            ]
            .map(Some)
        );
    }
    #[test]
    fn pictures_repeat_without_a_seam() {
        for dense in [false, true] {
            let c = clouds(dense);
            let steps = (0..270).map(|y| c.get_pixel(0, y)[3].abs_diff(c.get_pixel(959, y)[3]));
            assert!(steps.max().unwrap() <= 8);
            assert!(c.pixels().any(|p| p[3] > 60));
        }
        for sky in [Sky::Drizzle, Sky::Rain, Sky::Snow, Sky::Storm] {
            let drops = falling(sky).pixels().filter(|p| p[3] > 20).count();
            assert!((60..8000).contains(&drops), "{sky:?} {drops}");
        }
    }
    #[test]
    fn lightning_is_short_and_weak() {
        let lit = (0..17_000).filter(|&t| flash(t) > 0.).count();
        assert!((250..400).contains(&lit), "{lit}");
        assert!((0..17_000).all(|t| flash(t) <= 0.221));
    }
}
