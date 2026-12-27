//! Motion is visual only. The navigator always accepts the next key immediately.
use crate::navigation::Position;
/// How far the page has scrolled when a row has the focus. Values in pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Track {
    /// The grid waits below. Opening it moves the dock up by `up`.
    Push {
        up: i32,
        first: i32,
        step: i32,
        tile: i32,
    },
    /// The grid is always visible under the dock, clipped in a `view` high box.
    Below {
        top: i32,
        view: i32,
        rows: i32,
        step: i32,
        tile: i32,
    },
    /// The grid opens over the page and scrolls by itself.
    Overlay { height: i32, step: i32, tile: i32 },
}
impl Track {
    pub fn offset(self, row: usize) -> i32 {
        if row < 2 {
            return 0;
        }
        let n = row as i32 - 2;
        match self {
            Self::Push {
                up,
                first,
                step,
                tile,
            } => up + (first + n * step + tile - 1020).max(0),
            Self::Below {
                top,
                view,
                rows,
                step,
                tile,
            } => (top + n * step - 50)
                .min(top + (rows - 1) * step + tile + 54 - view)
                .max(0),
            Self::Overlay { height, step, tile } => (n * step + tile + 24 - height).max(0),
        }
    }
    fn open(self, row: usize) -> f32 {
        f32::from(u8::from(row >= 2 && !matches!(self, Self::Below { .. })))
    }
}
#[derive(Clone, Copy, Debug)]
pub struct Frame {
    pub focus: Position,
    pub scroll: i32,
    pub amount: f32,
    /// 0 on Home, 1 while a grid that is not always visible is open.
    pub open: f32,
}
pub struct Motion {
    track: Track,
    speed: f64,
    from: i32,
    from_open: f32,
    target: Position,
    start: u64,
    last: Option<u64>,
    duration: u64,
    reduced: bool,
}
impl Motion {
    /// `speed` multiplies durations, as in a theme's effects.speed. Zero disables motion.
    pub fn on(track: Track, speed: f64, target: Position, reduced: bool) -> Self {
        Self {
            track,
            speed,
            from: track.offset(target.row),
            from_open: track.open(target.row),
            target,
            start: 0,
            last: None,
            duration: 0,
            reduced,
        }
    }
    /// Another number of tiles or rows, without a visible jump.
    pub fn retrack(&mut self, track: Track) {
        if track != self.track {
            self.track = track;
            self.from = track.offset(self.target.row);
            self.from_open = track.open(self.target.row);
            self.duration = 0;
        }
    }
    pub fn change(&mut self, focus: Position, now: u64) {
        if self.target == focus {
            return;
        }
        let current = self.frame(now);
        self.from = current.scroll;
        self.from_open = current.open;
        self.duration = if self.reduced || self.last.is_some_and(|t| now.saturating_sub(t) < 90) {
            0
        } else {
            let base = if self.from != self.track.offset(focus.row) {
                210.
            } else {
                130.
            };
            (base * self.speed).round() as u64
        };
        self.target = focus;
        self.start = now;
        self.last = Some(now);
    }
    pub fn moving(&self, now: u64, hidden: bool) -> bool {
        !hidden && now.saturating_sub(self.start) < self.duration
    }
    pub fn frame(&self, now: u64) -> Frame {
        let t = if self.duration == 0 {
            1.
        } else {
            (now.saturating_sub(self.start) as f32 / self.duration as f32).min(1.)
        };
        let amount = 1. - (1. - t).powi(3);
        Frame {
            focus: self.target,
            scroll: self.from
                + ((self.track.offset(self.target.row) - self.from) as f32 * amount).round() as i32,
            amount,
            open: self.from_open + (self.track.open(self.target.row) - self.from_open) * amount,
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    const PUSH: Track = Track::Push {
        up: 620,
        first: 444,
        step: 200,
        tile: 140,
    };
    #[test]
    fn every_track_keeps_the_focused_row_on_screen() {
        let below = Track::Below {
            top: 350,
            view: 780,
            rows: 12,
            step: 177,
            tile: 151,
        };
        let overlay = Track::Overlay {
            height: 510,
            step: 177,
            tile: 151,
        };
        assert_eq!((below.offset(1), overlay.offset(2)), (0, 0));
        for row in 2..14 {
            let y = 350 + (row as i32 - 2) * 177 - below.offset(row);
            assert!((0..=780 - 151).contains(&y), "{row} {y}");
            let y = (row as i32 - 2) * 177 - overlay.offset(row);
            assert!((0..=510 - 151).contains(&y), "{row} {y}");
        }
        let mut m = Motion::on(below, 0., Position { row: 1, col: 0 }, false);
        m.change(Position { row: 3, col: 0 }, 500);
        assert!(!m.moving(501, false));
        assert_eq!(m.frame(501).open, 0.);
    }
    #[test]
    fn hidden_idle_and_reduced_motion_never_request_extra_frames() {
        let start = Position { row: 1, col: 0 };
        let mut m = Motion::on(PUSH, 1., start, false);
        assert!(!m.moving(0, false));
        m.change(Position { row: 2, col: 0 }, 10);
        assert!(m.moving(20, false) && !m.moving(20, true));
        assert!((1..620).contains(&m.frame(90).scroll));
        assert_eq!(m.frame(220).scroll, 620);
        assert!(!m.moving(220, false));
        let mut still = Motion::on(PUSH, 1., start, true);
        still.change(Position { row: 2, col: 0 }, 1);
        assert_eq!(still.frame(1).scroll, 620);
        assert!(!still.moving(1, false));
    }
    #[test]
    fn rapid_input_skips_intermediate_motion() {
        let mut m = Motion::on(PUSH, 1., Position::default(), false);
        for row in 2..130 {
            m.change(Position { row, col: 0 }, row as u64 * 20);
        }
        assert!(!m.moving(2580, false));
        assert_eq!(m.frame(2580).scroll, PUSH.offset(129));
    }
}
