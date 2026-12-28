//! The picture of the Remote buttons screen (#rb in home.css): the taught buttons as
//! cards beside a drawing of the remote. It covers Home in the design's own colours.
use crate::{
    catalog::Card,
    easier,
    home::Home,
    navigation::Position,
    remote::{Mode, hdmi, press_name},
    render::{Draw, Line, Painter, Style},
    scene::{Place, Scene, alpha, contrast, line_icon, mix, solid, wrap},
};
use sdl2::{pixels::Color, rect::Rect};

const LEFT: i32 = 170;
const WIDTH: u32 = 760;
const TEXT: u32 = 660;
const CARD: i32 = 104;
const STEP: i32 = CARD + 14;
const BADGE: i32 = 128;

/// One paragraph: its lines, style, height of a line and distance to what follows.
struct Block {
    lines: Vec<String>,
    style: Style,
    height: i32,
    after: i32,
    quiet: bool,
}
struct Layout {
    badge: Option<Rect>,
    blocks: Vec<(i32, Block)>,
    cards: Vec<(usize, Rect)>,
}
fn layout(s: &Scene, p: &Painter, home: &Home) -> Layout {
    let t = |key| home.words.t(key);
    let r = &home.remote;
    let block = |text: &str, style: Style, line: f64, after: i32, quiet: bool| Block {
        lines: wrap(p, text, style, if quiet { TEXT } else { WIDTH }, 4),
        style,
        height: (f64::from(style.size) * line).round() as i32,
        after,
        quiet,
    };
    let title = |text: &str| block(text, s.style(700, 56., -0.02), 1.08, 16, false);
    let body = |text: &str| block(text, s.style(400, 26., 0.), 1.4, 34, true);
    let mut blocks = vec![];
    match r.mode {
        Mode::List => {
            let small = t("Customise").to_uppercase();
            blocks.push(block(&small, s.style(600, 17., 0.2), 1.3, 14, true));
            blocks.push(title(t("Remote buttons")));
            blocks.push(body(t(if r.blind {
                "The remote cannot be read on this TV"
            } else {
                "Give a button of the remote to an app or an input. It works everywhere, not only here."
            })));
        }
        Mode::Try => {
            let of = &r.tryout;
            let small = t(match &of.last {
                Some(_) => "This press leads to",
                None => "Try the buttons",
            });
            blocks.push(block(
                &small.to_uppercase(),
                s.style(600, 17., 0.2),
                1.3,
                14,
                true,
            ));
            let (what, rule) = match &of.last {
                Some(l) => {
                    let what = if l.taken {
                        t("Calm uses this button itself").into()
                    } else if l.own {
                        t("The button’s own function").into()
                    } else {
                        home.target_name(&l.id)
                    };
                    let number = r.buttons.iter().position(|b| b.0 == l.code);
                    let number = number.map_or(String::new(), |n| format!(" {}", n + 1));
                    let place = if l.place.is_empty() {
                        t("Everywhere").into()
                    } else {
                        home.place_name(&l.place)
                    };
                    let press = t(press_name(l.press));
                    let rule = t("Rule");
                    (
                        what,
                        format!("{}{number} · {press} · {rule}: {place}", t("Button")),
                    )
                }
                None if of.blind => (
                    t("Choose a button").into(),
                    t("The remote cannot be read on this TV").into(),
                ),
                None if of.ready => (
                    t("Press a button").into(),
                    t("With the remote, or choose one here.").into(),
                ),
                None => (t("One moment…").into(), String::from(" ")),
            };
            blocks.push(title(&what));
            blocks.push(body(&rule));
            let note = |key, after| block(t(key), s.style(400, 21., 0.), 1.4, after, true);
            blocks.push(note(
                "Nothing opens. This only predicts what is set: it cannot check the other device, or whether an app will open.",
                12,
            ));
            blocks.push(note(
                "Back ends the test, and so does a minute without a press.",
                34,
            ));
        }
        mode => {
            let name = home.target_name(&r.app);
            let teach = mode == Mode::Teach;
            blocks.push(title(t(if teach { "Press the button" } else { "Done" })));
            let what = t(if teach {
                "It will open"
            } else {
                "The button now opens"
            });
            blocks.push(body(&format!("{what} {name}.")));
            if teach {
                blocks.last_mut().unwrap().after = 16;
                let note = "The first time, LG still does its own thing: then come back to Home.";
                blocks.push(block(t(note), s.style(400, 21., 0.), 1.4, 34, true));
            }
        }
    }
    let window = r.window();
    let big = match r.mode {
        Mode::List | Mode::Try => 0,
        _ => BADGE + 34,
    };
    let text: i32 = blocks
        .iter()
        .map(|b| b.height * b.lines.len() as i32 + b.after)
        .sum();
    let height = big + text + (window.len() as i32 * STEP - 14).max(0);
    let mut y = (1080 - height) / 2;
    let badge = (big > 0).then(|| Rect::new(LEFT, y, BADGE as u32, BADGE as u32));
    y += big;
    let blocks = blocks
        .into_iter()
        .map(|b| {
            let top = y;
            y += b.height * b.lines.len() as i32 + b.after;
            (top, b)
        })
        .collect();
    let cards = window
        .enumerate()
        .map(|(n, i)| (i, Rect::new(LEFT, y + n as i32 * STEP, WIDTH, CARD as u32)))
        .collect();
    Layout {
        badge,
        blocks,
        cards,
    }
}
/// The card under the pointer.
pub fn hit(s: &Scene, p: &Painter, home: &Home, x: i32, y: i32) -> Option<Position> {
    let cards = layout(s, p, home).cards;
    let row = cards.into_iter().find(|c| c.1.contains_point((x, y)))?.0;
    Some(Position { row, col: 0 })
}

/// The mark of an app, an input or a panel. `None` is the plus of a new button.
fn badge(s: &Scene, p: &mut Painter, home: &Home, id: Option<&str>, r: Rect, ink: Color) -> Draw {
    let big = r.width() > 64;
    let round = if big { 34 } else { 18 };
    let size = if big { 80 } else { 40 };
    let inside = Rect::from_center(r.center(), size, size);
    let Some(id) = id else {
        p.ring(r, round, 2, ink)?;
        p.rounded(Rect::from_center(r.center(), 20, 3), 1, ink)?;
        return p.rounded(Rect::from_center(r.center(), 3, 20), 1, ink);
    };
    if let Some(name) = id.strip_prefix("__") {
        p.rounded(r, round, Color::RGB(44, 48, 56))?;
        let (key, bytes) = line_icon(match name {
            "network" => "settings",
            "screen" => "tv",
            _ if name.starts_with("act.") => "check",
            _ => name,
        });
        return p.picture(&format!("line/{key}"), bytes, inside, Color::WHITE);
    }
    let known = home.catalog().find(id).cloned();
    let card = known.unwrap_or_else(|| Card {
        id: id.into(),
        label: home.target_name(id),
        glyph: if hdmi(id).is_some() { "hdmi" } else { "" }.into(),
        input: None,
        off: false,
        on: false,
    });
    if card.glyph.is_empty() && home.icons.get(id).is_some() {
        s.artwork(p, &card, r, round, Place::Badge)?;
        return Ok(());
    }
    p.rounded(r, round, solid(s.colours(&card).flat))?;
    if s.picture(p, &card, r.center(), size, false, Color::WHITE)? {
        return Ok(());
    }
    s.name_inside(p, &card, r, if big { 24. } else { 14. }, 5)
}
/// The remote, with the row of app buttons marked.
fn drawing(p: &mut Painter, accent: Color, bright: bool) -> Draw {
    let k = 740. / 820.;
    let (left, top) = (1490. - 150. * k, 122.);
    let white = |a: f32| Color::RGBA(255, 255, 255, (a * 255.).round() as u8);
    let at = |x: f32, y: f32, w: f32, h: f32| {
        let side = |v: f32| (v * k).round() as u32;
        Rect::new(
            (left + x * k).round() as i32,
            (top + y * k).round() as i32,
            side(w),
            side(h),
        )
    };
    let disc = |x: f32, y: f32, r: f32| at(x - r, y - r, 2. * r, 2. * r);
    let body = at(40., 10., 220., 800.);
    let half = body.width() / 2;
    let stops = [(0., Color::RGB(59, 62, 71)), (1., Color::RGB(21, 23, 28))];
    p.gradient(body, half, 135., &stops)?;
    p.ring(body, half, 2, white(0.18))?;
    let r = disc(150., 80., 17.);
    p.ring(r, r.width() / 2, 3, white(0.5))?;
    p.rounded(at(148.5, 66., 3., 14.), 1, white(0.5))?;
    for y in [140., 180., 220., 260.] {
        for x in [105., 150., 195.] {
            p.pill(disc(x, y, 11.), white(0.14))?;
        }
    }
    let r = disc(150., 384., 77.);
    p.pill(r, Color::RGBA(0, 0, 0, 64))?;
    p.ring(r, r.width() / 2, 2, white(0.22))?;
    let r = disc(150., 384., 35.);
    p.pill(r, white(0.1))?;
    p.ring(r, r.width() / 2, 2, white(0.3))?;
    for x in [95., 150., 205.] {
        p.pill(disc(x, 496., 16.), white(0.12))?;
    }
    for x in [78., 186.] {
        let r = at(x, 536., 36., 96.);
        p.rounded(r, r.width() / 2, white(0.12))?;
    }
    for (x, y) in [(82., 664.), (158., 664.), (82., 710.), (158., 710.)] {
        p.rounded(at(x, y, 60., 34.), 9, white(0.2))?;
    }
    let mut hot = accent;
    hot.a = if bright { 217 } else { 77 };
    p.ring(at(68., 650., 164., 108.), 20, 3, hot)
}

pub fn draw(s: &Scene, p: &mut Painter, home: &Home) -> Draw {
    p.still();
    p.clear(solid(s.spec.color("colors.night")));
    let r = &home.remote;
    let place = layout(s, p, home);
    let ink = solid(s.ink);
    let quiet = s.soft(0.62);
    if let Some(at) = place.badge {
        if r.mode == Mode::Done {
            let around = Rect::new(at.x - 6, at.y - 6, at.width() + 12, at.height() + 12);
            p.rounded(around, 40, Color::RGB(61, 220, 132))?;
        }
        badge(s, p, home, Some(&r.app), at, ink)?;
    }
    for (top, b) in &place.blocks {
        for (i, text) in b.lines.iter().enumerate() {
            let at = Line {
                x: LEFT,
                y: top + b.height * i as i32,
                width: WIDTH,
                height: b.height as u32,
                align: 0.,
            };
            p.line(text, b.style, at, if b.quiet { quiet } else { ink })?;
        }
    }
    let base = mix(s.spec.color("colors.panel"), s.ink, 0.06);
    for (i, at) in place.cards {
        let on = i == r.index;
        let ink = if on { s.accent_ink } else { s.ink };
        p.rounded(at, 24, solid(if on { s.accent } else { base }))?;
        p.ring(at, 24, 1, alpha([255; 3], 0.06))?;
        if on && s.easier.focus {
            easier::mark(p, at, 24, s.accent, 11)?;
        }
        let mark = Rect::new(at.x + 28, at.y + 20, 64, 64);
        let mut x = at.x + 28;
        let (name, detail) = match (r.mode, r.buttons.get(i)) {
            (Mode::List, Some((code, app))) => {
                badge(s, p, home, Some(app), mark, solid(ink))?;
                let mut place = format!("{} {}", home.words.t("Button"), i + 1);
                if let Some(e) = r.extra(code) {
                    for (what, id) in [("Pressed twice", &e.double), ("Held", &e.long)] {
                        if !id.is_empty() {
                            place +=
                                &format!(" · {}: {}", home.words.t(what), home.target_name(id));
                        }
                    }
                }
                (home.target_name(app), place)
            }
            (Mode::List, None) if i == r.buttons.len() + 1 && r.can_try() => {
                badge(s, p, home, Some("__check"), mark, solid(ink))?;
                let about = home.words.t("Shows what they do, without doing it");
                (home.words.t("Try the buttons").into(), about.into())
            }
            (Mode::Try, _) => {
                let first = 1 + usize::from(!r.places.is_empty());
                match i.checked_sub(first).and_then(|n| r.buttons.get(n)) {
                    Some((_, app)) => {
                        badge(s, p, home, Some(app), mark, solid(ink))?;
                        let number = format!("{} {}", home.words.t("Button"), i + 1 - first);
                        (home.target_name(app), number)
                    }
                    None if i == 0 => {
                        badge(s, p, home, Some("__restore"), mark, solid(ink))?;
                        (home.words.t("Stop trying").into(), String::new())
                    }
                    None => {
                        badge(s, p, home, Some("__tv"), mark, solid(ink))?;
                        let what = home.words.t("As if this were open");
                        (home.place_name(&r.tryout.place), what.into())
                    }
                }
            }
            (Mode::List, None) if i > r.buttons.len() => {
                badge(s, p, home, Some("__restore"), mark, solid(ink))?;
                (home.words.t("Undo the last change").into(), String::new())
            }
            (Mode::List, None) => {
                badge(s, p, home, None, mark, alpha(ink, 0.8))?;
                (home.words.t("Teach a button...").into(), String::new())
            }
            _ => (home.words.t("Cancel").into(), String::new()),
        };
        if matches!(r.mode, Mode::List | Mode::Try) {
            x += 88;
        }
        let (mut big, small) = (s.style(600, 30., 0.), s.style(400, 20., 0.));
        let tall = p.line_height(big);
        let low = p.line_height(small) + 2;
        let room = (at.right() - 28 - x) as u32;
        // What is too long gets smaller, and what is said below it takes a second line.
        while big.size > s.fixed(24.) && p.measure(&name, big) >= room {
            big.size -= 1;
        }
        let details = if p.measure(&detail, small) < room {
            vec![detail]
        } else {
            wrap(p, &detail, small, room - 1, 2)
        };
        let details: Vec<_> = details.iter().filter(|d| !d.is_empty()).collect();
        let both = tall + low * details.len() as u32;
        let line = |y, height| Line {
            x,
            y,
            width: room,
            height,
            align: 0.,
        };
        let top = at.center().y - both as i32 / 2;
        p.line(&name, big, line(top, tall), solid(ink))?;
        for (n, text) in details.into_iter().enumerate() {
            let at = line(top + (tall + low * n as u32) as i32 + 2, low - 2);
            p.line(text, small, at, alpha(ink, s.easier.soft(0.65)))?;
        }
    }
    // The remote is dark in every design, so a dark accent would not show on it.
    let light = contrast(s.accent) != [255; 3];
    let hot = if light {
        s.accent
    } else {
        mix(s.accent, [255; 3], 0.7)
    };
    drawing(p, solid(hot), r.mode != Mode::Teach || r.beat)?;
    let style = s.style(400, 21., 0.);
    let height = (f64::from(style.size) * 1.4) as i32;
    let text = home
        .words
        .t("The app buttons (Netflix, Prime Video...) are the obvious ones to give");
    for (i, text) in wrap(p, text, style, 440, 3).iter().enumerate() {
        let at = Line {
            x: 1490 - 260,
            y: 122 + 740 + 28 + height * i as i32,
            width: 520,
            height: height as u32,
            align: 0.5,
        };
        p.line(text, style, at, quiet)?;
    }
    Ok(())
}
