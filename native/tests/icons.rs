//! App icons: the native colours, places and logos against Classic's own code
//! (tests/icons.mjs) on the same pixels, and how an icon travels from a file to a tile.
use calm_home::icons::{Art, Icons, Kind, SIDE, contain, scaled};
use image::{Rgba, RgbaImage};
use serde_json::{Value, json};
use std::{
    io::Write,
    process::{Command, Stdio},
};

/// Made-up icons, each of a kind that LG's or other stores have.
fn samples() -> Vec<(&'static str, RgbaImage)> {
    let disc = |x: u32, y: u32, cx: f64, cy: f64, r: f64| {
        (r + 0.5 - (f64::from(x) - cx).hypot(f64::from(y) - cy)).clamp(0., 1.)
    };
    let mix = |a: [u8; 3], b: [u8; 3], t: f64| {
        let v = |i: usize| (f64::from(a[i]) + (f64::from(b[i]) - f64::from(a[i])) * t) as u8;
        Rgba([v(0), v(1), v(2), 255])
    };
    let on = |n: u32, f: &dyn Fn(u32, u32) -> Rgba<u8>| RgbaImage::from_fn(n, n, f);
    let red = [200, 20, 40];
    let white = [250, 250, 250];
    let night = [12, 16, 30];
    let clear = Rgba([0, 0, 0, 0]);
    let mut noise = 7_u32;
    let mut grain = Vec::new();
    for _ in 0..130 * 130 * 3 {
        noise = noise.wrapping_mul(1_103_515_245).wrapping_add(12345);
        grain.push((noise >> 16) as u8);
    }
    vec![
        (
            "flat",
            on(130, &|x, y| mix(red, white, disc(x, y, 65., 65., 28.))),
        ),
        (
            "slope",
            on(130, &|x, y| {
                let ground = mix([255, 120, 0], [120, 0, 160], f64::from(y) / 129.);
                let ground = [ground[0], ground[1], ground[2]];
                mix(ground, white, disc(x, y, 65., 65., 30.))
            }),
        ),
        (
            "margin",
            on(130, &|x, y| {
                if (15..115).contains(&x) && (15..115).contains(&y) {
                    mix([20, 90, 200], white, disc(x, y, 65., 65., 22.))
                } else {
                    clear
                }
            }),
        ),
        (
            "margin slope",
            on(130, &|x, y| {
                if (12..118).contains(&x) && (12..118).contains(&y) {
                    mix([0, 200, 160], [0, 40, 60], f64::from(y - 12) / 105.)
                } else {
                    clear
                }
            }),
        ),
        (
            "shape",
            on(130, &|x, y| {
                let a = disc(x, y, 45., 65., 25.).max(disc(x, y, 90., 65., 18.));
                Rgba([255, 190, 0, (a * 255.) as u8])
            }),
        ),
        (
            "round",
            on(256, &|x, y| {
                let a = disc(x, y, 128., 128., 120.);
                let p = mix([90, 30, 150], white, disc(x, y, 128., 128., 50.));
                Rgba([p[0], p[1], p[2], (a * 255.) as u8])
            }),
        ),
        (
            "photo",
            RgbaImage::from_fn(130, 130, |x, y| {
                let i = ((y * 130 + x) * 3) as usize;
                Rgba([grain[i], grain[i + 1], grain[i + 2], 255])
            }),
        ),
        (
            "wide",
            RgbaImage::from_fn(300, 80, |x, y| {
                let bar = (20..60).contains(&y) && (x / 20) % 2 == 0;
                if bar {
                    Rgba([230, 230, 235, 255])
                } else {
                    clear
                }
            }),
        ),
        (
            "tall",
            RgbaImage::from_fn(50, 400, |x, y| mix(night, red, disc(x, y, 25., 200., 20.))),
        ),
        (
            "tiny",
            on(16, &|x, y| mix(white, night, disc(x, y, 8., 8., 4.))),
        ),
        (
            "huge",
            on(700, &|x, y| {
                mix(night, [0, 220, 90], disc(x, y, 350., 350., 150.))
            }),
        ),
        ("empty", on(80, &|_, _| clear)),
        ("blank", on(80, &|_, _| mix(white, white, 0.))),
        ("faint", on(80, &|_, _| Rgba([200, 200, 200, 90]))),
        ("line", RgbaImage::from_fn(130, 1, |_, _| mix(red, red, 0.))),
    ]
}
fn png(picture: &RgbaImage) -> Vec<u8> {
    let mut bytes = std::io::Cursor::new(vec![]);
    picture
        .write_to(&mut bytes, image::ImageFormat::Png)
        .unwrap();
    bytes.into_inner()
}

#[test]
fn colours_places_and_logos_match_classic() {
    let arts: Vec<_> = samples()
        .iter()
        .map(|(name, picture)| (*name, Art::decode(name, &png(picture)).expect(name)))
        .collect();
    let cases: Vec<Value> = arts
        .iter()
        .map(|(name, art)| {
            json!({
                "id": name,
                "16": scaled(&art.picture, 16, 16).as_raw(),
                "64": scaled(&art.picture, 64, 64).as_raw(),
                "160": art.square().as_raw(),
            })
        })
        .collect();
    let mut node = Command::new("node")
        .arg("tests/icons.mjs")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = node.stdin.take().unwrap();
    input
        .write_all(json!(cases).to_string().as_bytes())
        .unwrap();
    drop(input);
    let output = node.wait_with_output().unwrap();
    assert!(output.status.success());
    let classic: Vec<Value> = serde_json::from_slice(&output.stdout).unwrap();
    let mut kinds = vec![];
    let mut logos = 0;
    for ((name, art), theirs) in arts.iter().zip(&classic) {
        let kind = match art.look.kind {
            Kind::Full => "full",
            Kind::Pad => "pad",
            Kind::Logo => "logo",
        };
        let mut mine = json!({"c": art.light, "b": art.flat, "k": kind});
        if let Some(frame) = art.look.frame {
            let classic_box = &theirs["colour"]["box"];
            let numbers: Vec<f64> = serde_json::from_value(classic_box.clone()).unwrap();
            assert_eq!(numbers, frame, "{name}");
            mine["box"] = classic_box.clone();
        }
        if let (Some(top), Some(bottom)) = (art.look.top, art.look.bottom) {
            mine["gt"] = json!(top);
            mine["gb"] = json!(bottom);
        }
        assert_eq!(mine, theirs["colour"], "{name}");
        let logo = art.logo().map(|l| {
            let alpha: Vec<u8> = l.pixels().map(|p| p[3]).collect();
            json!({"w": l.width(), "h": l.height(), "alpha": alpha})
        });
        assert!(json!(logo) == theirs["logo"], "the logo of {name}");
        logos += usize::from(logo.is_some());
        kinds.push(kind);
    }
    for kind in ["full", "pad", "logo"] {
        assert!(kinds.contains(&kind), "{kinds:?}");
    }
    assert!((5..kinds.len()).contains(&logos), "{logos} logos");
}

#[test]
fn files_that_are_no_icon_are_refused_and_large_ones_shrink() {
    let picture = &samples()[0].1;
    let mut bytes = png(picture);
    assert!(Art::decode("a", &bytes).is_some());
    bytes.truncate(bytes.len() / 2);
    for bad in [&bytes[..], b"", b"<svg/>", b"\x89PNG\r\n\x1a\n"] {
        assert!(Art::decode("a", bad).is_none());
    }
    let wide = RgbaImage::new(4097, 1);
    assert!(Art::decode("a", &png(&wide)).is_none());
    let large = RgbaImage::from_pixel(800, 400, Rgba([9, 9, 9, 255]));
    let art = Art::decode("a", &png(&large)).unwrap();
    assert_eq!(art.picture.dimensions(), (SIDE, SIDE / 2));
    assert_eq!(contain((300, 80), (100., 100.)), (100, 27));
    // No dark edge where a colour meets nothing
    let half = RgbaImage::from_fn(100, 100, |x, _| {
        if x < 50 {
            Rgba([250, 200, 100, 255])
        } else {
            Rgba([0, 0, 0, 0])
        }
    });
    for p in scaled(&half, 33, 33).pixels().filter(|p| p[3] > 0) {
        assert!(p[0].abs_diff(250) < 2 && p[2].abs_diff(100) < 2, "{p:?}");
    }
}

#[test]
fn an_icon_that_did_not_change_keeps_its_picture() {
    let picture = &samples()[0].1;
    let mut icons = Icons::default();
    icons.wait("a");
    assert!(icons.waiting("a") && icons.get("a").is_none());
    icons.set("a", Some(Art::new("a", picture.clone())));
    let first = icons.get("a").unwrap().serial;
    icons.set("a", Some(Art::new("a", picture.clone())));
    icons.set("a", None);
    icons.wait("a");
    assert_eq!(icons.get("a").unwrap().serial, first);
    assert!(!icons.waiting("a"));
    icons.set("a", Some(Art::new("a", samples()[1].1.clone())));
    assert_ne!(icons.get("a").unwrap().serial, first);
    icons.retain(|id| id != "a");
    assert!(icons.get("a").is_none());
}

/// `ICONS=folder cargo test --test icons -- --ignored` writes them for tests/server.mjs.
#[test]
#[ignore = "writes files for a look at the real window"]
fn write_the_samples() {
    let folder = std::path::PathBuf::from(std::env::var("ICONS").unwrap());
    std::fs::create_dir_all(&folder).unwrap();
    for (name, picture) in samples() {
        let file = folder.join(name.replace(' ', "-") + ".png");
        std::fs::write(file, png(&picture)).unwrap();
    }
}
