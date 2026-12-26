//! Where the parts of Home are: buttons, dock and tiles. Painting and the pointer ask the
//! same functions, so what is under the pointer is what is seen there.
use super::Scene;
use crate::{
    catalog::Catalog,
    motion::Frame,
    navigation::Position,
    render::{Painter, Style},
};
use sdl2::rect::Rect;

/// How far something this wide has to move to be on the screen, with some room beside it.
fn into_view(x: i32, width: i32) -> i32 {
    const ROOM: i32 = 60;
    if x < 0 {
        ROOM - x
    } else if x + width > 1920 {
        1920 - ROOM - width - x
    } else {
        0
    }
}
impl Scene {
    /// The left edge of a box that is `width` wide.
    pub(super) fn left(&self, group: &str, width: i32) -> i32 {
        let x = self.spec.int(&format!("{group}.x"));
        match self.spec.text(&format!("{group}.align")) {
            "left" => x,
            "right" => 1920 - x - width,
            _ => 960 + x - width / 2,
        }
    }
    /// Only icons, and the name of the one in focus below it: as the design has it, or
    /// because the names would reach the clock.
    pub(super) fn hidden_labels(&self, p: &Painter) -> bool {
        let kind = self.spec.text("bar.style");
        match self.spec.text("bar.labels") {
            "auto" if kind == "round" => true,
            "hide" => true,
            _ if matches!(kind, "round" | "text" | "caps") => false,
            _ => {
                let clock = self.beside_bar(p);
                let style = self.style(500, 26., 0.);
                let size = (26. * self.spec.num("type.scale")).round() as u16;
                let style = Style { size, ..style };
                let names = |i| p.measure(&self.caption(i), style) as i32 + self.around();
                let all: i32 = (0..self.bar.len()).map(names).sum();
                let gaps = self.spec.int("bar.gap") * (self.bar.len() as i32 - 1);
                clock > 0 && all + gaps + clock + 12 > 1920 - 2 * self.spec.int("bar.x")
            }
        }
    }
    pub(super) fn button_style(&self, p: &Painter) -> Style {
        let (px, tracking) = if self.spec.text("bar.style") == "caps" {
            (16., 0.2)
        } else {
            (26., 0.)
        };
        let mut style = self.style(500, px, tracking);
        if self.easier.text && self.spec.text("bar.style") != "round" {
            // Larger only as far as the row still fits beside the clock.
            let usual = (px * self.spec.num("type.scale")).round();
            let gaps = self.spec.int("bar.gap") * (self.bar.len() as i32 - 1);
            let labels = |i| p.measure(&self.caption(i), style) as i32;
            let text: i32 = (0..self.bar.len()).map(labels).sum();
            let boxes: i32 = (0..self.bar.len()).map(|_| self.around()).sum();
            let room = 1920 - 2 * self.spec.int("bar.x") - self.beside_bar(p) - 40 - gaps - boxes;
            let fits = f64::from(style.size) * f64::from(room) / f64::from(text.max(1));
            style.size = fits.clamp(usual, f64::from(style.size)) as u16;
            style.tracking = (f64::from(style.size) * tracking) as f32;
        }
        style
    }
    /// The width of a button without its label.
    fn around(&self) -> i32 {
        match self.spec.text("bar.style") {
            "text" | "caps" => 48,
            // More than four pills use the narrower padding.
            "pill" if self.bar.len() > 4 => 44 + 36,
            _ => 44 + 54,
        }
    }
    /// What the clock takes of the line of the buttons.
    fn beside_bar(&self, p: &Painter) -> i32 {
        let spec = &self.spec;
        let word = spec.text("bar.style") == "caps" && spec.text("dock.style") == "word";
        if !spec.on("clock.show")
            || spec.text("clock.anchor") != spec.text("bar.anchor")
            || spec.text("clock.align") == "center"
            || word
        {
            return 0;
        }
        p.measure("00:00", self.clock_style()) as i32
    }
    pub(super) fn caption(&self, i: usize) -> String {
        if self.spec.text("bar.style") == "caps" {
            self.bar[i].0.to_uppercase()
        } else {
            self.bar[i].0.clone()
        }
    }
    /// The buttons above the dock. When there are more than the screen is wide, the row
    /// moves along as far as the one in focus needs to be seen. One that fits stays.
    pub(super) fn bar(&self, p: &Painter, focus: Position) -> Vec<Rect> {
        if !self.spec.on("bar.show") {
            return vec![];
        }
        let (h, gap) = (self.spec.int("bar.size"), self.spec.int("bar.gap"));
        let kind = self.spec.text("bar.style");
        let count = self.bar.len();
        let style = self.button_style(p);
        let bare = self.hidden_labels(p);
        let widths: Vec<_> = (0..count)
            .map(|i| {
                if kind == "round" {
                    return h;
                }
                if bare && !matches!(kind, "text" | "caps") {
                    return 30 + if kind == "pill" { 36 } else { 54 };
                }
                p.measure(&self.caption(i), style) as i32 + self.around()
            })
            .collect();
        let total = widths.iter().sum::<i32>() + gap * (count as i32 - 1);
        let y = self.spec.int("bar.y");
        let y = if self.spec.text("bar.anchor") == "top" {
            y + 6
        } else {
            1080 - y - 6 - h
        };
        let mut x = self.left("bar", total);
        if let Some(width) = widths.get(focus.col).filter(|_| focus.row == 0) {
            let at = x + widths[..focus.col].iter().sum::<i32>() + gap * focus.col as i32;
            x += into_view(at, *width);
        }
        widths
            .into_iter()
            .map(|w| {
                let r = Rect::new(x, y, w as u32, h as u32);
                x += w + gap;
                r
            })
            .collect()
    }
    pub(super) fn dock(&self, p: &Painter, catalog: &Catalog, frame: Frame) -> Vec<Rect> {
        let (gap, h) = (self.spec.int("dock.gap"), self.spec.int("dock.h"));
        let words = self.spec.text("dock.style") == "word";
        let widths: Vec<_> = catalog
            .dock
            .iter()
            .enumerate()
            .map(|(i, card)| {
                if words {
                    let style = self.word(frame.focus == Position { row: 1, col: i });
                    (p.measure(&card.label, style) as i32 + 8).min(760)
                } else {
                    self.spec.int("dock.w")
                }
            })
            .collect();
        let pad = Self::pad(&self.spec);
        let total = widths.iter().sum::<i32>() + gap * (widths.len() as i32 - 1).max(0) + 2 * pad;
        let mut x = self.left("dock", total) + pad;
        let h = if words {
            (f64::from(self.word(false).size) * 1.1) as i32
        } else {
            h
        };
        // It moves up with the grid, except where the grid lies over it.
        let y = self.dock_top + pad - if self.overlay { 0 } else { frame.scroll };
        widths
            .into_iter()
            .map(|w| {
                let r = Rect::new(x, y, w.max(1) as u32, h as u32);
                x += w + gap;
                r
            })
            .collect()
    }
    /// Grid tiles at least partly on screen, and where they are.
    pub(super) fn grid(&self, total: usize, scroll: i32) -> Vec<(usize, Rect)> {
        let cols = self.columns();
        let (gap, width) = (self.spec.num("grid.gapX"), self.spec.num("grid.width"));
        let h = self.spec.int("grid.tileH");
        let step = h + self.spec.int("grid.gapY");
        let w = (width - (cols - 1) as f64 * gap) / cols as f64;
        let centred = self.spec.text("grid.align") == "center";
        let top = self.grid_top - scroll;
        let first = ((self.view_top - top - h - 80).max(0) / step) as usize;
        let last = ((1080 - top).max(0) / step + 1) as usize;
        (first * cols..(last * cols).min(total))
            .map(|i| {
                let row = i / cols;
                let count = if centred {
                    (total - row * cols).min(cols)
                } else {
                    cols
                };
                let used = count as f64 * w + (count - 1) as f64 * gap;
                let x =
                    self.spec.num("grid.x") + (width - used) / 2. + (i % cols) as f64 * (w + gap);
                let y = top + row as i32 * step;
                (
                    i,
                    Rect::new(x.round() as i32, y, w.round() as u32, h as u32),
                )
            })
            .collect()
    }
    /// The grid is always there, or only while it is open.
    pub(super) fn shows_grid(&self, frame: Frame) -> bool {
        frame.open > 0. || !(self.push || self.overlay)
    }
    /// The place of this tile of the grid among all rows of Home.
    pub(super) fn cell(&self, i: usize) -> Position {
        let cols = self.columns();
        Position {
            row: 2 + i / cols,
            col: i % cols,
        }
    }
    /// What the pointer is over.
    pub fn hit(
        &self,
        p: &Painter,
        catalog: &Catalog,
        frame: Frame,
        x: i32,
        y: i32,
    ) -> Option<Position> {
        let at = |list: &[Rect]| list.iter().position(|r| r.contains_point((x, y)));
        if let Some(col) = at(&self.bar(p, frame.focus)) {
            return Some(Position { row: 0, col });
        }
        if y < self.view_top {
            return None;
        }
        if let Some(col) = at(&self.dock(p, catalog, frame)) {
            return Some(Position { row: 1, col });
        }
        if !self.shows_grid(frame) {
            return None;
        }
        self.grid(catalog.grid.len(), frame.scroll)
            .into_iter()
            .find(|(_, r)| r.contains_point((x, y)))
            .map(|(i, _)| self.cell(i))
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_button_moves_only_when_it_is_not_on_the_screen() {
        for (x, width, by) in [
            (0, 200, 0),
            (40, 100, 0),
            (1720, 200, 0),
            (-1, 200, 61),
            (-900, 150, 960),
            (1721, 200, -61),
            (2400, 100, -640),
        ] {
            assert_eq!(super::into_view(x, width), by, "{x} {width}");
        }
    }
}
