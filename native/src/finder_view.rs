//! The picture of Find, as app/src/css/find.css. It is opaque and the same in every design.
use crate::{
    easier::{self, Easier},
    finder::{Finder, RESULTS},
    navigation::Position,
    render::{Draw, Line, Painter, Style, face},
    scene::{line_icon, wrap},
    words::Words,
};
use sdl2::{pixels::Color, rect::Rect};

const INK: Color = Color::RGB(250, 251, 254);
const QUIET: Color = Color::RGB(190, 205, 222);
const WARM: Color = Color::RGB(255, 209, 165);
const FOCUS: Color = Color::RGB(252, 250, 247);
/// The ring of the clearer focus.
const WARM_RING: [u8; 3] = [255, 209, 165];
const NIGHT: Color = Color::RGB(16, 25, 37);
const LEFT: i32 = 109;
const BOARD: i32 = 1085;
const LIST: i32 = 1920 - 109 - 525;

fn style(size: u16, tracking: f32) -> Style {
    Style {
        face: face("manrope", 600),
        size,
        tracking,
    }
}
fn key(row: usize, col: usize, count: usize) -> Rect {
    let (left, width) = if row == 3 {
        let width = BOARD as f32 * 0.7;
        (LEFT as f32 + (BOARD as f32 - width) / 2., width)
    } else {
        (LEFT as f32, BOARD as f32)
    };
    let step = (width + 11.) / count as f32;
    let x = (left + step * col as f32).round() as i32;
    let end = (left + step * (col + 1) as f32 - 11.).round() as i32;
    Rect::new(x, 327 + 100 * row as i32, (end - x) as u32, 88)
}
fn result(i: usize) -> Rect {
    Rect::new(LIST, 337 + 121 * i as i32, 525, 108)
}
fn at(r: Rect, align: f32) -> Line {
    Line {
        x: r.x,
        y: r.y,
        width: r.width(),
        height: r.height(),
        align,
    }
}
/// What the pointer is over.
pub fn hit(f: &Finder, words: &Words, x: i32, y: i32) -> Option<Position> {
    for row in 0..RESULTS {
        let count = f.keys(row, words).len();
        let col = (0..count).find(|&col| key(row, col, count).contains_point((x, y)));
        if let Some(col) = col {
            return Some(Position { row, col });
        }
    }
    let col = (0..f.window().len()).find(|&i| result(i).contains_point((x, y)))?;
    Some(Position { row: RESULTS, col })
}

pub fn draw(p: &mut Painter, f: &Finder, words: &Words, easier: Easier) -> Draw {
    let style = |size: u16, tracking| style(easier.size(size.into()).round() as u16, tracking);
    p.clear(NIGHT);
    let all = Rect::new(0, 0, 1920, 1080);
    let to = Color::RGB(13, 27, 44);
    p.gradient(all, 0, 103., &[(0., NIGHT), (1., to)])?;
    let head = Rect::new(LEFT, 94, 1702, 90);
    p.line(words.t("Find"), style(69, -2.), at(head, 0.), INK)?;
    p.line(
        words.t("Apps and inputs"),
        style(28, 0.),
        at(head, 1.),
        QUIET,
    )?;
    let icon = |p: &mut Painter, name: &str, r: Rect, color| {
        let (key, bytes) = line_icon(name);
        p.picture(&format!("line/{key}"), bytes, r, color)
    };
    icon(p, "search", Rect::new(LEFT, 217, 59, 59), INK)?;
    // The end of a long text stays visible.
    let mut big = style(54, 0.);
    let left = LEFT + 81;
    let room = BOARD as u32 - 81 - 10;
    let mut text = f.query.as_str();
    if p.measure(text, big) > room {
        big = self::style(54, 0.);
    }
    while p.measure(text, big) > room {
        text = &text[text.chars().next().map_or(0, char::len_utf8)..];
    }
    let width = p.measure(text, big);
    // One size of texture for each text, so no ellipsis can appear.
    let line = Rect::new(left, 202, room + 40, 90);
    p.line(text, big, at(line, 0.), INK)?;
    p.canvas.set_draw_color(WARM);
    p.canvas
        .fill_rect(Rect::new(left + width as i32 + 7, 217, 3, 60))?;

    let focus = f.focus();
    for row in 0..RESULTS {
        let keys = f.keys(row, words);
        let look = style(if row == 4 { 27 } else { 36 }, 0.);
        for (col, caption) in keys.iter().enumerate() {
            let r = key(row, col, keys.len());
            let on = focus == Position { row, col };
            let ink = if on { NIGHT } else { INK };
            let back = if on {
                FOCUS
            } else {
                Color::RGBA(255, 255, 255, 20)
            };
            p.rounded(r, 15, back)?;
            if on && easier.focus {
                easier::mark(p, r, 15, WARM_RING, 9)?;
            }
            if caption.is_empty() {
                let c = r.center();
                icon(p, "delete", Rect::new(c.x - 24, c.y - 18, 48, 36), ink)?;
                continue;
            }
            // Two lines have no room for the larger text.
            let look = match wrap(p, caption, look, r.width(), 2).len() {
                1 => look,
                _ => self::style(if row == 4 { 27 } else { 36 }, 0.),
            };
            let lines = wrap(p, caption, look, r.width(), 2);
            let height = p.line_height(look);
            let top = r.center().y - (height * lines.len() as u32) as i32 / 2;
            for (i, text) in lines.iter().enumerate() {
                let y = top + (height as usize * i) as i32;
                p.line(
                    text,
                    look,
                    at(Rect::new(r.x, y, r.width(), height), 0.5),
                    ink,
                )?;
            }
        }
    }

    let heading = Rect::new(LIST, 280, 525, 57);
    let title = words.t(if f.query.is_empty() {
        "Suggestions"
    } else {
        "Matches"
    });
    p.line(&title.to_uppercase(), style(23, 3.), at(heading, 0.), WARM)?;
    let (window, total) = (f.window(), f.found().len());
    if total > window.len() {
        let text = format!("{}–{} / {total}", window.start + 1, window.end);
        p.line(&text, style(22, 0.), at(heading, 1.), QUIET)?;
    }
    if total == 0 {
        let look = style(28, 0.);
        let height = p.line_height(look);
        let text = words.t("No matches. Try a shorter name.");
        for (i, line) in wrap(p, text, look, 525, 4).iter().enumerate() {
            let y = 337 + (height as usize * i) as i32;
            p.line(line, look, at(Rect::new(LIST, y, 525, height), 0.), QUIET)?;
        }
    }
    for (i, entry) in f.found()[window].iter().enumerate() {
        let r = result(i);
        let on = focus
            == Position {
                row: RESULTS,
                col: i,
            };
        let ink = if on { NIGHT } else { INK };
        let back = if on {
            FOCUS
        } else {
            Color::RGBA(255, 255, 255, 18)
        };
        p.rounded(r, 17, back)?;
        if on && easier.focus {
            easier::mark(p, r, 17, WARM_RING, 10)?;
        }
        let name = if entry.input.is_some() {
            "hdmi"
        } else {
            "grid"
        };
        icon(p, name, Rect::new(r.x + 24, r.center().y - 17, 35, 35), ink)?;
        let look = style(32, 0.);
        let (x, width) = (r.x + 24 + 57, 525 - 48 - 57);
        let tall = p.line_height(look);
        let small = style(25, 0.);
        let low = p.line_height(small);
        let both = tall + if entry.input.is_some() { low } else { 0 };
        let y = r.center().y - both as i32 / 2;
        p.line(
            &entry.label,
            look,
            at(Rect::new(x, y, width, tall), 0.),
            ink,
        )?;
        if let Some(port) = entry.input {
            let color = if on { Color::RGB(53, 72, 91) } else { QUIET };
            let r = Rect::new(x, y + tall as i32, width, low);
            p.line(&format!("HDMI {port}"), small, at(r, 0.), color)?;
        }
    }
    Ok(())
}
