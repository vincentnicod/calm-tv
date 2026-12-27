//! The person's own pictures: whose turn it is, and how dark they are made.
use calm_home::{
    clock::Local,
    pictures::{self, Picture},
    profile::Config,
    schema::luminance,
};
use image::{Rgb, RgbImage};
use serde_json::{Value, json};

const A: &str = "00000000000000aa";
const B: &str = "00000000000000bb";
fn config(pictures: Value) -> Config {
    serde_json::from_value(json!({ "pictures": pictures })).unwrap()
}
fn at(epoch: i64, offset: i32) -> Local {
    Local {
        epoch,
        offset,
        ..Local::sample()
    }
}
fn jpeg(paint: impl Fn(u32, u32) -> [u8; 3]) -> Vec<u8> {
    let mut out = std::io::Cursor::new(vec![]);
    let picture = RgbImage::from_fn(1920, 1080, |x, y| Rgb(paint(x, y)));
    picture
        .write_to(&mut out, image::ImageFormat::Jpeg)
        .unwrap();
    out.into_inner()
}

#[test]
fn each_day_or_hour_has_its_picture() {
    let show = json!([A, B]);
    let turn = |every: &str, now| {
        let c = config(json!({"show": show, "every": every}));
        pictures::current(&c, now, &[]).unwrap()
    };
    let day = 86_400;
    assert_ne!(turn("day", at(0, 0)), turn("day", at(day, 0)));
    assert_eq!(turn("day", at(0, 0)), turn("day", at(day - 1, 0)));
    assert_eq!(turn("day", at(0, 0)), turn("day", at(2 * day, 0)));
    // Midnight is the TV's own.
    assert_eq!(turn("day", at(day - 7200, 7200)), turn("day", at(day, 0)));
    assert_ne!(turn("hour", at(0, 0)), turn("hour", at(3600, 0)));
    assert_eq!(turn("off", at(0, 0)), turn("off", at(5 * day, 0)));
}
#[test]
fn a_picture_that_is_gone_is_passed_over() {
    let c = config(json!({"show": [A, B], "every": "off"}));
    let now = at(0, 0);
    assert_eq!(pictures::current(&c, now, &[A.into()]).unwrap(), B);
    let both = [A.into(), B.into()];
    assert_eq!(pictures::current(&c, now, &both), None);
    for bad in [
        json!(null),
        json!({}),
        json!({"show": []}),
        json!({"show": ["../x", 5]}),
        json!({"show": [A], "on": false}),
        json!([A]),
    ] {
        assert_eq!(pictures::current(&config(bad), now, &[]), None);
    }
}
#[test]
fn text_stays_readable_on_every_picture() {
    let (white, night) = ([242, 243, 245], [8, 9, 11]);
    let scenes = [
        jpeg(|_, _| [250, 250, 250]),
        jpeg(|_, _| [20, 24, 30]),
        jpeg(|x, _| [(x / 9) as u8, 160, 200]),
        jpeg(|_, y| {
            if y < 300 {
                [255, 250, 235]
            } else {
                [30, 60, 30]
            }
        }),
    ];
    for (i, bytes) in scenes.into_iter().enumerate() {
        let p = Picture::decode(A, bytes).unwrap();
        let full = p.full().unwrap();
        assert_eq!(full.dimensions(), pictures::SIZE);
        if i == 0 {
            assert!(
                p.full().is_some(),
                "it is read again after it was given away"
            );
        }
        let mut before = -1.;
        for goal in [3., 4.5, 7.] {
            let dim = p.dim(white, night, goal);
            assert!(dim >= before && dim <= 0.85, "{i}: {dim}");
            before = dim;
            let mut poor = 0;
            for y in 0..18 {
                for x in 0..32 {
                    let c = full.get_pixel(x * 60 + 30, y * 60 + 30).0;
                    let mix =
                        |k: usize| (f64::from(c[k]) * (1. - dim) + f64::from(night[k]) * dim) as u8;
                    let ground = luminance([mix(0), mix(1), mix(2)]);
                    let ratio = (luminance(white) + 0.05) / (ground + 0.05);
                    poor += usize::from(ratio < goal * 0.95);
                }
            }
            assert!(poor <= 12, "{i} at {goal}: {poor} areas are too bright");
        }
    }
    let dark = Picture::decode(A, jpeg(|_, _| [20, 24, 30])).unwrap();
    assert_eq!(dark.dim(white, night, 4.5), 0., "a dark one stays as it is");
    // A light design with dark text: the picture gets lighter instead.
    let bright = Picture::decode(A, jpeg(|_, _| [120, 120, 120])).unwrap();
    assert!(bright.dim([40, 36, 30], [244, 239, 230], 4.5) > 0.);
}
#[test]
fn only_a_jpeg_of_a_sane_size_is_read() {
    for bad in [
        vec![],
        b"GIF89a".to_vec(),
        vec![0xff; 5000],
        vec![0; 3_000_000],
    ] {
        assert!(Picture::decode(A, bad).is_none());
    }
    let mut large = std::io::Cursor::new(vec![]);
    RgbImage::new(4000, 2250)
        .write_to(&mut large, image::ImageFormat::Jpeg)
        .unwrap();
    assert!(Picture::decode(A, large.into_inner()).is_none());
}
