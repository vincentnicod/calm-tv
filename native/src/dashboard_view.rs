//! Draws the dashboard (dashboard.rs) in the colours and the typeface of the design.
use crate::{
    dashboard::{COLS, ROWS, Widget},
    easier,
    home::Home,
    masks::bar,
    render::{Draw, Line, Painter, Style},
    scene::{Scene, alpha, mix, solid, wrap},
    schema::Rgb,
    widgets::{Body, Row, Tone},
};
use sdl2::{pixels::Color, rect::Rect};

const LEFT: i32 = 120;
const TOP: i32 = 84;
const GAP: i32 = 24;
const WIDE: i32 = (1920 - 2 * LEFT - (COLS - 1) * GAP) / COLS;
const HIGH: i32 = 256;
const PAD: i32 = 30;

fn cell(w: &Widget) -> Rect {
    Rect::new(
        LEFT + w.x * (WIDE + GAP),
        TOP + w.y * (HIGH + GAP),
        (w.w * WIDE + (w.w - 1) * GAP) as u32,
        (w.h * HIGH + (w.h - 1) * GAP) as u32,
    )
}
/// The button below the widgets.
fn button(s: &Scene, p: &Painter, home: &Home) -> Rect {
    let width = p.measure(home.words.t("Widgets"), s.style(500, 26., 0.)) + 76;
    let top = TOP + ROWS * (HIGH + GAP) + 12;
    Rect::new(960 - width as i32 / 2, top, width, 68)
}
pub fn hit(s: &Scene, p: &Painter, home: &Home, x: i32, y: i32) -> Option<usize> {
    let list = home.widgets();
    if button(s, p, home).contains_point((x, y)) {
        return Some(list.len());
    }
    list.iter().position(|w| cell(w).contains_point((x, y)))
}
pub fn draw(s: &Scene, p: &mut Painter, home: &Home, night: bool) -> Draw {
    let Some(board) = &home.board else {
        return Ok(());
    };
    p.still();
    p.canvas.set_clip_rect(None);
    p.covered();
    p.canvas.set_draw_color(solid(s.spec.color("colors.night")));
    p.canvas.fill_rect(None)?;
    let ink = s.ink;
    let panel = mix(s.spec.color("colors.panel"), ink, 0.06);
    let radius = (s.spec.int("surface.rowRadius") as u32).min(42);
    let list = home.widgets();
    for (i, w) in list.iter().enumerate() {
        let r = cell(w);
        let focused = match board.moving {
            Some(m) => m.kind == w.kind,
            None => i == board.focus,
        };
        p.rounded(r, radius, solid(panel))?;
        p.ring(r, radius, 1, alpha([255; 3], 0.08))?;
        if focused {
            if s.easier.focus {
                easier::mark(p, r, radius, s.accent, -14)?;
            } else {
                p.ring(r, radius, 5, solid(s.accent))?;
            }
        }
        // With its details hidden there is nothing left to keep from a picture.
        if w.kind.private() && !(home.masked() && w.kind.has_details()) {
            p.mark_private();
        }
        body(s, p, &home.body(w.kind), r)?;
    }
    if let Some(text) = board
        .moving
        .map(|_| "Move it with the arrows. OK keeps the place, Back does not.")
    {
        let b = button(s, p, home);
        put(
            p,
            home.words.t(text),
            s.style(400, 26., 0.),
            (LEFT, b.y + 14, 1680, 0.5),
            s.soft(0.72),
        )?;
    } else {
        let r = button(s, p, home);
        let on = board.focus >= list.len();
        p.rounded(r, 34, solid(if on { s.accent } else { panel }))?;
        if on && s.easier.focus {
            easier::mark(p, r, 34, s.accent, 12)?;
        }
        let color = solid(if on { s.accent_ink } else { ink });
        let style = s.style(500, 26., 0.);
        let y = if s.easier.text {
            r.center().y - i32::from(style.size) * 7 / 10 - 1
        } else {
            r.y + 15
        };
        let at = (r.x + 10, y, r.width() as i32 - 20, 0.5);
        put(p, home.words.t("Widgets"), style, at, color)?;
    }
    if night {
        p.canvas.set_draw_color(alpha([20, 12, 2], 0.24));
        p.canvas.fill_rect(None)?;
    }
    Ok(())
}
/// From one row of a widget to the next.
const ROW: i32 = 44;
/// One line at (x, y, width, align). Returns its height.
fn put(
    p: &mut Painter,
    text: &str,
    style: Style,
    (x, y, width, align): (i32, i32, i32, f32),
    color: Color,
) -> Draw<i32> {
    let height = i32::from(style.size) * 14 / 10;
    let at = Line {
        x,
        y,
        width: width.max(1) as u32,
        height: height as u32,
        align,
    };
    p.line(text, style, at, color)?;
    Ok(height)
}
fn body(s: &Scene, p: &mut Painter, b: &Body, r: Rect) -> Draw {
    let (left, width) = (r.x + PAD, r.width() as i32 - 2 * PAD);
    let mut label = s.style(600, 19., 0.06);
    let mut small = s.style(400, 20., 0.);
    s.fit(p, &b.label, &mut label, 19., width);
    s.fit(p, &b.foot, &mut small, 20., width);
    if s.easier.text && !b.rows.is_empty() {
        // A larger label or foot must not cost a row.
        let count = |label: u16, foot: u16| {
            let foot = if b.foot.is_empty() {
                0
            } else {
                i32::from(foot) * 14 / 10 + 8
            };
            (r.height() as i32 - 2 * PAD + 10 - i32::from(label) * 14 / 10 - foot) / ROW
        };
        let usual = [usual(s, 19.), usual(s, 20.)];
        if !b.big.is_empty() || count(label.size, small.size) < count(usual[0], usual[1]) {
            [label.size, small.size] = usual;
        }
    }
    let mut y = r.y + PAD - 6;
    y += put(p, &b.label, label, (left, y, width, 0.), s.soft(0.62))? + 10;
    let mut bottom = r.bottom() - PAD + 6;
    if !b.foot.is_empty() {
        bottom -= i32::from(small.size) * 14 / 10;
        put(p, &b.foot, small, (left, bottom, width, 0.), s.soft(0.62))?;
        bottom -= 8;
    }
    // Next to each other in a wide, low widget.
    let beside = !b.big.is_empty() && !b.rows.is_empty() && r.width() > r.height() * 2;
    let first = if beside { width * 2 / 5 } else { width };
    let first = if b.line.len() > 1 && !beside {
        first - 130
    } else {
        first
    };
    if b.hidden || !b.big.is_empty() {
        let mut style = s.style(600, 76., -0.02);
        // What is said below it has its place first.
        let below = if b.sub.is_empty() || beside {
            0
        } else {
            i32::from(usual(s, 26.)) * 13 / 10
        };
        let most = (bottom - y - below + 8) * 10 / 14;
        while (p.measure(&b.big, style) as i32 > first || i32::from(style.size) > most)
            && style.size > 30
        {
            style.size -= 4;
        }
        let height = i32::from(style.size) * 14 / 10;
        if b.hidden {
            let middle = y + height / 2 - 27;
            bar(s, p, Rect::new(left, middle, 170.min(first as u32), 54))?;
        } else {
            put(p, &b.big, style, (left, y, first, 0.), tint(s, b.tone))?;
        }
        y += height - 8;
    }
    if b.line.len() > 1 {
        // Beside the number in a wide widget, else in the corner next to it.
        let wide = r.width() as i32 > WIDE;
        let used = left + if wide { width * 2 / 5 } else { width - 120 };
        let area = Rect::new(
            used,
            r.y + if wide { PAD + 34 } else { PAD + 40 },
            (left + width - used) as u32,
            if wide {
                (bottom - r.y - PAD - 40) as u32
            } else {
                70
            },
        );
        if b.hidden {
            bar(s, p, area)?;
        } else {
            chart(s, p, &b.line, area, tint(s, b.tone))?;
        }
    }
    if !b.sub.is_empty() {
        // Only the number has the chart beside it.
        let room = if beside { first } else { width };
        let (style, height, lines) = sub(s, p, &b.sub, room, bottom - y);
        for text in lines {
            put(p, &text, style, (left, y, room, 0.), s.soft(0.8))?;
            y += height;
        }
        y += 6;
    }
    if beside {
        let top = r.y + PAD + 30;
        rows(
            s,
            p,
            &b.rows,
            (left + first + 30, top, width - first - 30, bottom),
        )
    } else {
        rows(s, p, &b.rows, (left, y, width, bottom))
    }
}
/// A size as the design has it, without the larger text.
fn usual(s: &Scene, px: f64) -> u16 {
    (px * s.spec.num("type.scale")).round() as u16
}
/// The text of a widget. Larger only while all of it has its place.
fn sub(s: &Scene, p: &Painter, text: &str, room: i32, high: i32) -> (Style, i32, Vec<String>) {
    let mut style = s.style(400, 26., 0.);
    let usual = usual(s, 26.);
    loop {
        let height = i32::from(style.size) * 13 / 10;
        let most = (high / height).clamp(1, 4);
        let lines = wrap(p, text, style, room as u32 - 1, most as usize);
        let whole = lines.iter().all(|l| (p.measure(l, style) as i32) < room);
        if style.size <= usual || whole && lines.len() as i32 * height <= high {
            return (style, height, lines);
        }
        style.size -= 1;
    }
}
fn tint(s: &Scene, tone: Tone) -> Color {
    match tone {
        Tone::Plain => solid(s.ink),
        Tone::Quiet => s.soft(0.62),
        // Readable on a dark and on a light design.
        Tone::Up => solid(clear(s, mix([38, 166, 91], s.ink, 0.25))),
        Tone::Down => solid(clear(s, mix([224, 82, 74], s.ink, 0.25))),
    }
}
fn clear(s: &Scene, c: Rgb) -> Rgb {
    if !s.easier.contrast {
        return c;
    }
    let panel = mix(s.spec.color("colors.panel"), s.ink, 0.06);
    easier::apart(c, panel, easier::GOAL)
}
/// A line in percent with the level of the day before, which is always in the picture.
fn chart(s: &Scene, p: &mut Painter, points: &[f32], r: Rect, color: Color) -> Draw {
    let high = points.iter().copied().fold(0_f32, f32::max);
    let low = points.iter().copied().fold(0_f32, f32::min);
    // A quiet day must not look like a wild one.
    let span = (high - low).max(0.5);
    let middle = f32::midpoint(high, low);
    let y = |v: f32| r.center().y as f32 - (v - middle) / span * (r.height() as f32 - 4.);
    p.still();
    p.canvas.set_draw_color(alpha(s.ink, 0.25));
    p.canvas
        .fill_rect(Rect::new(r.x, y(0.) as i32, r.width(), 1))?;
    let step = r.width() as f32 / (points.len() - 1) as f32;
    let at = |x: f32| {
        let i = ((x / step) as usize).min(points.len() - 2);
        let part = (x / step - i as f32).clamp(0., 1.);
        y(points[i] + (points[i + 1] - points[i]) * part)
    };
    // One upright stroke for each column, with soft ends: smooth without a texture.
    for x in 0..r.width() as i32 {
        let (a, b) = (at(x as f32), at(x as f32 + 1.));
        let (top, bottom) = (a.min(b) - 1.5, a.max(b) + 1.5);
        let first = top.floor() as i32;
        for row in first..bottom.ceil() as i32 {
            let cover = (bottom.min(row as f32 + 1.) - top.max(row as f32)).clamp(0., 1.);
            let shade = (f32::from(color.a) * cover) as u8;
            p.canvas
                .set_draw_color(Color::RGBA(color.r, color.g, color.b, shade));
            p.canvas.fill_rect(Rect::new(r.x + x, row, 1, 1))?;
        }
    }
    Ok(())
}
/// As many rows as there is room for.
fn rows(s: &Scene, p: &mut Painter, list: &[Row], area: (i32, i32, i32, i32)) -> Draw {
    let (left, mut y, width, bottom) = area;
    let seen = ((bottom - y + 8) / ROW).max(0) as usize;
    let list = &list[..seen.min(list.len())];
    // All rows in one size, the one that the longest needs.
    let size = |words: &[&str]| {
        let mut style = s.style(500, 26., 0.);
        // Not higher than a row.
        style.size = style.size.min((ROW * 10 / 14) as u16);
        for (row, text) in list.iter().zip(words) {
            s.fit(p, text, &mut style, 26., width * 2 / 3 - 2);
            let right = p.measure(text, style) as i32;
            let taken = if row.line.len() > 1 && width > 500 {
                right.max(210) + 190
            } else {
                right + 22
            };
            s.fit(p, &row.left, &mut style, 26., width - taken);
        }
        style
    };
    let wide = |text: &str, style| p.measure(text, style) as i32;
    let less = |r: &Row| !r.less.is_empty();
    let tight = |right: &[&str], style| {
        let mut rows = list.iter().zip(right).filter(|(r, _)| less(r));
        rows.any(|(r, text)| wide(&r.left, style) + wide(text, style) + 22 > width)
    };
    let mut words: Vec<_> = list.iter().map(|r| r.right.as_str()).collect();
    let mut style = size(&words);
    if tight(&words, style) {
        // Fewer letters first, then smaller ones.
        for (word, r) in words.iter_mut().zip(list).filter(|(_, r)| less(r)) {
            *word = &r.less;
        }
        style = size(&words);
        while style.size > 22 && tight(&words, style) {
            style.size -= 1;
        }
    }
    for (row, text) in list.iter().zip(words) {
        // The right side may have what the left one leaves.
        let rest = width - p.measure(&row.left, style) as i32 - 22;
        let most = (width * 2 / 3).max(if row.line.len() > 1 { 0 } else { rest });
        let right = (p.measure(text, style) as i32 + 2).min(most);
        let color = match row.tone {
            Tone::Plain => s.soft(0.8),
            tone => tint(s, tone),
        };
        let mut room = width - right - 20;
        if row.line.len() > 1 && width > 500 {
            let area = Rect::new(left + width - right.max(210) - 170, y + 7, 140, 30);
            chart(s, p, &row.line, area, color)?;
            room = area.x - left - 20;
        }
        let at = (left, y + 3, room, 0.);
        if row.hidden {
            let width = 260.min(room.max(1) as u32);
            bar(s, p, Rect::new(left, y + 12, width, 18))?;
        }
        let ink = s.soft(if row.tone == Tone::Quiet { 0.62 } else { 1. });
        put(p, &row.left, style, at, ink)?;
        let at = (left + width - right, y + 3, right, 1.);
        put(p, text, style, at, color)?;
        y += ROW;
    }
    Ok(())
}
