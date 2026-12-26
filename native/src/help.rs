//! A few words in the middle of an empty Home that has waited long for its apps
//! (startup.rs, `Trouble`), and what they point to: another Home, from Customise.
use crate::{
    home::Home,
    render::{Draw, Line, Painter},
    scene::{Scene, alpha, line_icon, solid},
    startup::Trouble,
};
use sdl2::rect::Rect;

impl Home {
    /// What is missing, what Home does about it, and the way out. None on any other Home.
    pub fn help(&self) -> Option<[String; 3]> {
        let w = &self.words;
        let title = match self.startup.trouble()? {
            Trouble::Away => "Waiting for your apps",
            Trouble::Empty => "No apps found yet",
        };
        let way = w.t("opens LG Home, Luma or Home Chooser.");
        Some([
            w.t(title).into(),
            w.t("Home keeps trying by itself.").into(),
            // Named as the button is.
            format!("{} {way}", w.t("Customise")),
        ])
    }
    /// True when the words have come or gone since the last time.
    pub(crate) fn help_tick(&mut self) -> bool {
        let trouble = self.startup.trouble();
        std::mem::replace(&mut self.trouble, trouble) != trouble
    }
}

/// On the ground of the messages at the bottom, so it can be read over every picture.
pub(crate) fn draw(s: &Scene, p: &mut Painter, [title, retry, way]: &[String; 3]) -> Draw {
    const SIDE: i32 = 38;
    const TOP: i32 = 28;
    const ICON: u32 = 24;
    const BESIDE: i32 = ICON as i32 + 12;
    p.still();
    p.part = "help";
    let (large, small) = (s.style(500, 30., 0.), s.style(500, 22., 0.));
    let height = p.line_height(small) as i32;
    let second = TOP + p.line_height(large) as i32 + 10;
    let third = second + height + 8;
    // One pixel more: a width is rounded, and a text that does not fit is shortened.
    let wide = |text, style, x| p.measure(text, style) as i32 + 1 + x;
    let width = wide(title, large, 0)
        .max(wide(retry, small, 0))
        .max(wide(way, small, BESIDE));
    let (w, h) = (width + 2 * SIDE, third + height + TOP);
    // A little below the middle, where a clock in the centre ends.
    let r = Rect::new(960 - w / 2, 660 - h / 2, w as u32, h as u32);
    let radius = (s.spec.int("surface.rowRadius") as u32).min(34);
    p.rounded(r, radius, solid(s.spec.color("colors.panel")))?;
    p.ring(r, radius, 1, alpha([255; 3], 0.12))?;
    let (ink, soft) = (solid(s.ink), s.soft(0.78));
    // The drawing of the button: some designs show nothing else of it.
    let (name, bytes) = line_icon("edit");
    let y = r.y + third + (height - ICON as i32) / 2;
    let at = Rect::new(r.x + SIDE, y, ICON, ICON);
    p.picture(&format!("line/{name}"), bytes, at, ink)?;
    for (text, style, x, y, color) in [
        (title, large, 0, TOP, ink),
        (retry, small, 0, second, soft),
        (way, small, BESIDE, third, ink),
    ] {
        let at = Line {
            x: r.x + SIDE + x,
            y: r.y + y,
            width: (width - x) as u32,
            height: p.line_height(style),
            align: 0.,
        };
        p.line(text, style, at, color)?;
    }
    Ok(())
}
