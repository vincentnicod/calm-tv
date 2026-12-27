//! The person's own pictures behind any design (helper/gallery.js keeps them). Which
//! one is shown now, how it is read, and how far it is darkened so that text on it
//! stays readable: measured on the picture, not guessed.
use crate::{
    clock::Local,
    profile::Config,
    schema::{Rgb, luminance},
};
use image::{RgbImage, RgbaImage};
use serde_json::Value;
use std::sync::Mutex;

pub const SIZE: (u32, u32) = (1920, 1080);
/// As the service takes them, with some room.
pub const MOST: usize = 2_000_000;
/// The picture is measured in this many areas, 60 pixels wide and high each.
const AREAS: (u32, u32) = (32, 18);

/// How strongly the designs draw their second text colour.
const FAINT: f64 = 0.62;

fn mix(from: Rgb, to: Rgb, part: f64) -> Rgb {
    let one = |c: usize| {
        let v = f64::from(from[c]) * (1. - part) + f64::from(to[c]) * part;
        v.round() as u8
    };
    [one(0), one(1), one(2)]
}
pub fn valid(id: &str) -> bool {
    id.len() == 16 && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}
fn setting(config: &Config) -> &Value {
    config.extra.get("pictures").unwrap_or(&Value::Null)
}
/// Some were chosen, shown or not.
pub fn chosen(config: &Config) -> bool {
    let show = setting(config)["show"].as_array();
    show.is_some_and(|s| !s.is_empty())
}
pub fn on(config: &Config) -> bool {
    chosen(config) && setting(config)["on"] != false
}
/// All that may be shown, in their order.
pub fn shown(config: &Config) -> Vec<String> {
    let show = setting(config)["show"].as_array().into_iter().flatten();
    let show = show.filter_map(Value::as_str).filter(|id| valid(id));
    show.map(str::to_owned).collect()
}
/// The picture of this day or hour. Those in `without` could not be read.
pub fn current(config: &Config, now: Local, without: &[String]) -> Option<String> {
    if !on(config) {
        return None;
    }
    let set = setting(config);
    let mut show = shown(config);
    show.retain(|id| !without.contains(id));
    let local = now.epoch + i64::from(now.offset);
    let turn = match set["every"].as_str() {
        Some("off") => 0,
        Some("hour") => local.div_euclid(3600),
        _ => local.div_euclid(86_400),
    };
    let i = turn.rem_euclid(show.len().max(1) as i64) as usize;
    (i < show.len()).then(|| show.swap_remove(i))
}
/// How much text has to differ from what is behind it, as WCAG counts it.
pub fn goal(config: &Config) -> f64 {
    match setting(config)["contrast"].as_str() {
        Some("soft") => 3.,
        Some("strong") => 7.,
        _ => 4.5,
    }
}

#[derive(Debug)]
pub struct Picture {
    pub id: String,
    /// To draw it again when the texture was given up.
    jpeg: Vec<u8>,
    full: Mutex<Option<RgbaImage>>,
    areas: RgbImage,
}
impl Picture {
    /// The size and the format of the file are not trusted.
    pub fn decode(id: &str, jpeg: Vec<u8>) -> Option<Self> {
        let full = read(&jpeg)?;
        let small = image::imageops::thumbnail(&full, AREAS.0, AREAS.1);
        Some(Self {
            id: id.into(),
            areas: image::DynamicImage::ImageRgba8(small).into_rgb8(),
            full: Mutex::new(Some(full)),
            jpeg,
        })
    }
    pub fn jpeg(&self) -> &[u8] {
        &self.jpeg
    }
    /// The whole picture. It is given away once and read again after that.
    pub fn full(&self) -> Option<RgbaImage> {
        let kept = self.full.lock().unwrap().take();
        kept.or_else(|| read(&self.jpeg))
    }
    /// How much of `night` lies over the picture, so that `ink` keeps its distance to
    /// all but the few most difficult areas.
    pub fn dim(&self, ink: Rgb, night: Rgb, goal: f64) -> f64 {
        let ratio = |a: Rgb, b: Rgb| {
            let (a, b) = (luminance(a), luminance(b));
            (a.max(b) + 0.05) / (a.min(b) + 0.05)
        };
        let clear = |dim: f64| {
            let bad = self.areas.pixels().filter(|p| {
                let ground = mix(p.0, night, dim);
                // Names and dates are drawn fainter: two thirds of the way are enough.
                let faint = mix(ground, ink, FAINT);
                ratio(ink, ground) < goal || ratio(faint, ground) < goal * 2. / 3.
            });
            bad.count() * 50 <= self.areas.len() / 3
        };
        let steps = (0..=17).map(|i| f64::from(i) * 0.05);
        steps.into_iter().find(|d| clear(*d)).unwrap_or(0.85)
    }
    /// What frosted glass shows of it, at full size and as dark as the picture.
    pub fn frosted(&self, night: Rgb, dim: f64) -> RgbImage {
        let soft = image::imageops::blur(&self.areas, 1.1);
        let (w, h) = SIZE;
        let mut out = image::imageops::resize(&soft, w, h, image::imageops::FilterType::Triangle);
        for p in out.pixels_mut() {
            p.0 = mix(p.0, night, dim);
        }
        out
    }
}
fn read(jpeg: &[u8]) -> Option<RgbaImage> {
    if jpeg.len() > MOST {
        return None;
    }
    let format = image::ImageFormat::Jpeg;
    let mut reader = image::ImageReader::with_format(std::io::Cursor::new(jpeg), format);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(SIZE.0);
    limits.max_image_height = Some(SIZE.1);
    limits.max_alloc = Some(32 * 1024 * 1024);
    reader.limits(limits);
    let picture = reader.decode().ok()?;
    let (w, h) = SIZE;
    let right = (picture.width(), picture.height()) == SIZE;
    let kind = image::imageops::FilterType::Triangle;
    let picture = if right {
        picture
    } else {
        picture.resize_exact(w, h, kind)
    };
    Some(picture.into_rgba8())
}
