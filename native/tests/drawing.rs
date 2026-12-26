//! A page that is drawn again makes nothing again: no picture is decoded and no text is set
//! a second time, in any design, with 140 apps too. On a TV that is what a key costs.
use calm_home::{
    clock::{Clock, Local},
    dashboard::Do,
    home::{Command, Effect, Home},
    icons::Art,
    navigation::Position,
    render::Painter,
    schema::{Kind, SCHEMA},
    simulator::Simulator,
    stage::Stage,
    startup::Display,
    store::Store,
    words::Words,
};
use image::{Rgba, RgbaImage};
use serde_json::{Value, json};
use std::path::PathBuf;

fn with_painter(f: impl FnOnce(&mut Painter)) {
    // Without a screen, and outside the main thread.
    assert!(sdl2::hint::set("SDL_VIDEODRIVER", "dummy"));
    let sdl = sdl2::init().unwrap();
    let window = sdl.video().unwrap().window("test", 1920, 1080);
    let canvas = { window }.hidden().build().unwrap().into_canvas();
    let canvas = canvas.software().build().unwrap();
    let creator = canvas.texture_creator();
    f(&mut Painter::new(canvas, &creator).unwrap());
}
fn store() -> Store {
    Store::open(Some(PathBuf::from("../themes")))
}
fn designs() -> Vec<String> {
    let store = store();
    let ids = store.list().into_iter().map(|s| s.id.clone());
    let ids: Vec<_> = ids.collect();
    assert!(ids.len() >= 15);
    ids
}
/// Home in this design with so many apps, each with an icon of its own.
fn home(design: &str, apps: usize, easier: Value) -> Home {
    let mut home = Home::new(Display::default(), store(), Words::new("de-CH"));
    let mut sim = Simulator::default();
    let mut snapshot = sim.snapshot().unwrap();
    let id = |i: usize| format!("example.app{i}");
    let list = (0..apps).map(|i| json!({"id": id(i), "title": format!("Beispiel {i}")}));
    snapshot.apps = serde_json::from_value(list.collect()).unwrap();
    snapshot.config.theme = json!({ "id": design });
    snapshot.config.dock = (0..8).map(id).collect();
    let widgets = json!([{"kind": "clock"}, {"kind": "forecast"}, {"kind": "channel"}]);
    let board = json!({"on": true, "widgets": widgets});
    snapshot.config.extra.insert("dashboard".into(), board);
    snapshot.config.extra.insert("easier".into(), easier);
    home.has_board = true;
    home.load(0, false);
    for _ in 0..9 {
        for effect in home.take_effects() {
            match effect {
                Effect::Load(seq) => _ = home.receive(seq, 1, Some(&snapshot)),
                Effect::Call { token, call } if !sim.waits(&call) => {
                    _ = home.answer(token, sim.call(&call).as_ref(), 1);
                }
                _ => (),
            }
        }
    }
    for i in 0..apps {
        let shade = |k: usize| (i * k % 256) as u8;
        let (ink, white) = (Rgba([shade(37), shade(91), shade(53), 255]), Rgba([255; 4]));
        let art = RgbaImage::from_fn(130, 130, |x, y| match (x + y) % 40 {
            0..=29 => ink,
            _ => white,
        });
        home.pictured_now(&id(i), Some(Art::new(&id(i), art)));
    }
    assert_eq!(home.choice().id, design);
    home
}
/// What the third picture of this page makes again. The first one makes everything, and in
/// the second the last movement ends.
fn again(p: &mut Painter, home: &Home) -> usize {
    let mut stage = Stage::new(home, false);
    let clock = Clock::read(Local::sample(), home.config(), None, 0, &home.words);
    let mut made = 0;
    for now in [5000, 9000, 9001] {
        made = p.made;
        p.begin();
        stage.sync(home);
        stage.draw(p, home, &clock, now).unwrap();
    }
    p.made - made
}
/// One test for both: SDL works in one thread only.
#[test]
fn a_page_drawn_again_makes_nothing() {
    with_painter(|p| {
        let mut bad = vec![];
        for design in designs() {
            for easier in [
                Value::Null,
                json!({"contrast": "strong", "focus": "clear", "text": "large"}),
            ] {
                for (page, row, col) in [
                    ("dock", 1, 0),
                    ("buttons", 0, 1),
                    ("menu", 1, 0),
                    ("find", 1, 0),
                    ("remote", 1, 0),
                    ("board", 1, 0),
                ] {
                    let mut home = home(&design, 20, easier.clone());
                    home.nav.focus = Position { row, col };
                    match page {
                        "menu" => home.run(Command::Customise, 2),
                        "find" => home.show_find("b", false, false, 2),
                        "remote" => home.run(Command::RemoteButtons, 2),
                        "board" => home.run(Command::Board(Do::Open), 2),
                        _ => (),
                    }
                    let covers = matches!(page, "find" | "remote" | "board");
                    assert_eq!(home.covered(), covers, "{page}");
                    match again(p, &home) {
                        0 => (),
                        n => bad.push(format!(
                            "{design} {page}, easier {}: {n}",
                            !easier.is_null()
                        )),
                    }
                }
            }
        }
        for design in designs() {
            for apps in [140] {
                let mut home = home(&design, apps, Value::Null);
                for row in [5, 8, 11] {
                    if home.nav.width(row) == 0 {
                        continue;
                    }
                    home.nav.focus = Position { row, col: 0 };
                    match again(p, &home) {
                        0 => (),
                        n => bad.push(format!(
                            "{design} {apps} apps, row {row}: {n}, {} bytes",
                            p.cached_bytes()
                        )),
                    }
                }
            }
        }
        assert!(bad.is_empty(), "{bad:#?}");
        the_next_rows_are_made_ahead(p);
        any_name_fits_on_a_button(p);
        any_theme_can_be_drawn(p);
        a_design_that_cannot_be_drawn_gives_way(p);
    });
}
fn draw(p: &mut Painter, home: &mut Home) -> Result<(), String> {
    let mut stage = Stage::new(home, false);
    let clock = Clock::read(Local::sample(), home.config(), None, 0, &home.words);
    p.begin();
    stage.show(p, home, &clock, 5000)
}
fn any_name_fits_on_a_button(p: &mut Painter) {
    for design in designs() {
        for easier in [Value::Null, json!({"text": "large"})] {
            for letters in [0, 1, 250] {
                let mut home = home(&design, 9, easier.clone());
                let name = "Wunderbar ".repeat(25)[..letters].to_owned();
                let button = json!({"label": name, "icon": "grid", "app": "example.app3"});
                home.run(Command::AddButton(button), 2);
                let names: Vec<_> = home.bar().into_iter().map(|b| b.label).collect();
                let kept = match letters {
                    0 => "example.app3",
                    n => name[..n.min(40)].trim(),
                };
                let col = names.iter().position(|n| n.trim() == kept).unwrap();
                for col in [0, col] {
                    home.nav.focus = Position { row: 0, col };
                    let drawn = draw(p, &mut home);
                    assert_eq!(drawn, Ok(()), "{design}, {letters} letters, {col}");
                }
            }
        }
    }
}
/// A folder of themes that is gone at the end.
struct Folder(PathBuf);
impl Folder {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("calm-{name}-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("made-up")).unwrap();
        Self(dir)
    }
    fn home(&self, theme: &Value) -> Home {
        std::fs::write(self.0.join("made-up/theme.json"), theme.to_string()).unwrap();
        let mut home = home("classic", 40, Value::Null);
        home.store = Store::open(Some(self.0.clone()));
        home.adopt_theme(&json!({"id": "made-up"}));
        assert_eq!(home.choice().id, "made-up");
        home
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        _ = std::fs::remove_dir_all(&self.0);
    }
}
/// Themes with any of the values that the schema allows, always the same ones.
fn any_theme_can_be_drawn(p: &mut Painter) {
    let mut seed = 0x9e37_79b9_7f4a_7c15_u64;
    let mut dice = |n: usize| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        (seed >> 20) as usize % n
    };
    let folder = Folder::new("themes");
    let mut themes = vec![
        json!({"name": "wide panel", "dock": {"panel": 0.6, "w": 500}}),
        json!({"name": "glass past the edge", "dock": {"style": "glass", "x": 541}, "effects": {"scene": "aurore"}}),
    ];
    for _ in 0..40 {
        let mut theme = json!({"name": "any"});
        for (key, kind) in SCHEMA {
            let (group, name) = key.split_once('.').unwrap();
            let value = match kind {
                _ if dice(3) > 0 => continue,
                Kind::Num(lo, hi, _) | Kind::Int(lo, hi, _) | Kind::Auto(lo, hi) => {
                    json!([*lo, *hi, (lo + hi) / 2.][dice(3)])
                }
                Kind::Bool(_) => json!(dice(2) == 0),
                Kind::Enum(list, _) => json!(list[dice(list.len())]),
                _ => continue,
            };
            theme[group][name] = value;
        }
        themes.push(theme);
    }
    for theme in themes {
        let mut home = folder.home(&theme);
        for (row, col) in [(1, 0), (0, 2), (2, 1)] {
            home.nav.focus = Position { row, col };
            assert_eq!(draw(p, &mut home), Ok(()), "{theme}");
            assert_eq!(home.choice().id, "made-up", "{theme}");
        }
    }
}
fn a_design_that_cannot_be_drawn_gives_way(p: &mut Painter) {
    // A wallpaper that was cut off on its way leaves the plain background.
    let folder = Folder::new("broken");
    std::fs::write(folder.0.join("made-up/wall.jpg"), [0xff, 0xd8].repeat(40)).unwrap();
    let theme = json!({"name": "cut off", "effects": {"wallpaper": "wall.jpg"}});
    let mut home = folder.home(&theme);
    assert_eq!(home.design().text("effects.wallpaper"), "wall.jpg");
    assert_eq!(draw(p, &mut home), Ok(()));
    assert_eq!(home.choice().id, "made-up");
    // Nothing that a theme may say is known to fail. If one does, Home goes on without it.
    assert!(home.give_up_design(7));
    assert_eq!(home.choice().id, "classic");
    assert_eq!(
        home.toast(),
        Some(home.words.t("This style cannot be shown"))
    );
    assert_eq!(home.config().theme["id"], "made-up", "it stays chosen");
    assert_eq!(draw(p, &mut home), Ok(()));
    assert!(!home.give_up_design(8), "there is no other");
}
/// The first opening of the grid stood still for nearly a second on a C4: every tile was made
/// for its first picture. They are made before, a few at a time, while nothing else happens.
fn the_next_rows_are_made_ahead(p: &mut Painter) {
    let mut bad = vec![];
    for design in designs() {
        let mut home = home(&design, 60, Value::Null);
        let mut stage = Stage::new(&home, false);
        let clock = Clock::read(Local::sample(), home.config(), None, 0, &home.words);
        let show = |p: &mut Painter, stage: &mut Stage, home: &Home, now| {
            let made = p.made;
            p.begin();
            stage.sync(home);
            stage.motion.change(home.shown_focus(), now);
            stage.draw(p, home, &clock, now).unwrap();
            p.made - made
        };
        let first = show(p, &mut stage, &home, 5000);
        assert!(first > 0);
        let rest = |p: &mut Painter, stage: &mut Stage, home: &Home| {
            let (mut steps, mut most) = (0, 0);
            loop {
                let made = p.made;
                let more = stage.ahead(p, home);
                (steps, most) = (steps + 1, most.max(p.made - made));
                assert!(steps < 200, "{design} never ends");
                if !more {
                    return (steps, most);
                }
            }
        };
        let (steps, _) = rest(p, &mut stage, &home);
        // Nothing is left of it, and nothing is done twice.
        let made = p.made;
        assert!(!stage.ahead(p, &home) && p.made == made, "{design}");
        assert_eq!(show(p, &mut stage, &home, 6000), 0, "{design} drew it");
        // Down, row by row, in the middle of each movement and at its end.
        let mut now = 9000;
        for row in (2..30)
            .take_while(|r| home.nav.width(*r) > 0)
            .collect::<Vec<_>>()
        {
            home.nav.focus = Position { row, col: 0 };
            let late: usize = [0, 60, 120, 400]
                .map(|ms| show(p, &mut stage, &home, now + ms))
                .iter()
                .sum();
            // The name of the focused app and its light may still be new, no tile.
            if late > 2 {
                bad.push(format!("{design} row {row}: {late} after {steps} steps"));
            }
            rest(p, &mut stage, &home);
            now += 1000;
        }
    }
    assert!(bad.is_empty(), "{bad:#?}");
    // It never takes the place of what is on the screen, however full it is.
    let home = home("classic", 60, Value::Null);
    let mut stage = Stage::new(&home, false);
    let labels = |p: &mut Painter| {
        p.begin();
        let made = p.made;
        for i in 0..500 {
            let style = calm_home::render::Style::new(0, 20);
            let area = sdl2::rect::Rect::new(0, 0, 200, 40);
            let white = sdl2::pixels::Color::WHITE;
            p.text(&format!("{i}"), style, area, 0., white).unwrap();
        }
        p.made - made
    };
    assert_eq!(labels(p), 500);
    while stage.ahead(p, &home) {}
    assert!(!stage.ahead(p, &home));
    assert_eq!(labels(p), 0);
}
