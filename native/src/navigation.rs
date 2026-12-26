//! Logical remote control. SDL translates pointer coordinates to the logical canvas.
use sdl2::{
    event::{Event, WindowEvent},
    keyboard::Keycode,
    mouse::{MouseButton, MouseWheelDirection},
};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Position {
    pub row: usize,
    pub col: usize,
}
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Action {
    Activate(Position),
    Options(Position),
    Back,
    Redraw,
}
#[derive(Debug, Clone, Copy, PartialEq)]
enum Source {
    Pointer,
    Remote,
}
/// The place in a row of `to` items below or above place `col` of `from` items.
pub fn map_col(from: usize, to: usize, col: usize) -> usize {
    if from <= 1 {
        0
    } else {
        (col * (to - 1) + (from - 1) / 2) / (from - 1)
    }
}
#[derive(Default)]
pub struct Navigation {
    pub focus: Position,
    rows: Vec<usize>,
    last_motion: Option<(i32, i32)>,
    suppress_until: u64,
    recent: Option<(u64, bool, bool)>,
    held: Option<(u64, Source, Position)>,
    /// The person put the focus where it is, or pressed OK there.
    chosen: bool,
    pub hidden: bool,
}

impl Navigation {
    pub fn new(rows: Vec<usize>) -> Self {
        let row = if rows.get(1).is_some_and(|n| *n > 0) {
            1
        } else {
            0
        };
        Self {
            focus: Position { row, col: 0 },
            rows,
            ..Self::default()
        }
    }
    pub fn width(&self, row: usize) -> usize {
        self.rows.get(row).copied().unwrap_or(0)
    }
    pub fn chosen(&self) -> bool {
        self.chosen
    }
    /// Another layout. The focus keeps its place as far as that still exists.
    pub fn set_rows(&mut self, rows: Vec<usize>) {
        self.rows = rows;
        while self.focus.row > 0 && self.rows.get(self.focus.row).is_none_or(|&n| n == 0) {
            self.focus.row -= 1;
            // On the toolbar only because there is nothing else.
            self.chosen &= self.focus.row > 0;
        }
        let width = self.rows.get(self.focus.row).copied().unwrap_or(0);
        self.focus.col = self.focus.col.min(width.saturating_sub(1));
    }
    pub fn close_grid(&mut self) -> bool {
        if self.focus.row < 2 {
            return false;
        }
        self.focus = Position {
            row: 1,
            col: self.focus.col.min(self.rows[1].saturating_sub(1)),
        };
        true
    }
    pub fn home(&mut self) -> bool {
        if self.focus.row == 1 {
            return false;
        }
        if self.close_grid() {
            return true;
        }
        if self.rows.get(1).is_some_and(|&n| n > 0) {
            self.focus = Position { row: 1, col: 0 };
            return true;
        }
        false
    }
    pub fn resume(&mut self, now: u64) {
        self.held = None;
        self.recent = None;
        self.last_motion = None;
        self.hidden = false;
        self.suppress_until = now + 750;
    }
    pub fn held(&self) -> Option<Position> {
        self.held.map(|h| h.2)
    }
    pub fn holding(&self) -> bool {
        self.held.is_some()
    }
    /// Something opened over what is held.
    pub fn let_go(&mut self) {
        self.held = None;
    }
    pub fn suspend(&mut self) {
        self.hidden = true;
        self.held = None;
    }
    fn select(&mut self, p: Position) -> Option<Action> {
        if self.rows.get(p.row).is_none_or(|&n| p.col >= n) {
            return None;
        }
        self.chosen = true;
        if self.focus == p {
            return None;
        }
        self.focus = p;
        Some(Action::Redraw)
    }
    pub fn step(&mut self, k: Keycode, wheel: bool, now: u64) -> Option<Action> {
        if self.held.is_some() {
            return None;
        }
        let next = matches!(k, Keycode::Right | Keycode::Down);
        if self
            .recent
            .is_some_and(|(t, w, n)| w != wheel && n == next && now.saturating_sub(t) < 36)
        {
            self.recent = None;
            return None;
        }
        self.recent = Some((now, wheel, next));
        self.suppress_until = now + 1500;
        let Position { row, col } = self.focus;
        let width = *self.rows.get(row)?;
        let mut dest = self.focus;
        match k {
            Keycode::Left if col > 0 => dest.col -= 1,
            Keycode::Right if col + 1 < width => dest.col += 1,
            Keycode::Up | Keycode::Down => {
                let r = if next { row + 1 } else { row.checked_sub(1)? };
                let to = *self.rows.get(r)?;
                if to == 0 {
                    return None;
                }
                dest = Position {
                    row: r,
                    col: map_col(width, to, col),
                };
            }
            Keycode::Right if wheel && row >= 2 => {
                dest = Position {
                    row: row + 1,
                    col: 0,
                }
            }
            Keycode::Left if wheel && row > 2 => {
                dest = Position {
                    row: row - 1,
                    col: self.rows[row - 1].saturating_sub(1),
                }
            }
            _ => return None,
        }
        self.select(dest)
    }
    fn press(&mut self, source: Source, now: u64) {
        self.chosen = true;
        if self.held.is_none() {
            self.held = Some((now, source, self.focus));
        }
    }
    fn release(&mut self, source: Source, now: u64) -> Option<Action> {
        let (start, owner, p) = self.held?;
        if source != owner {
            return None;
        }
        self.held = None;
        if self.focus != p {
            return None;
        }
        Some(if now.saturating_sub(start) >= 650 {
            Action::Options(p)
        } else {
            Action::Activate(p)
        })
    }
    pub fn wait_ms(&self, now: u64) -> u32 {
        // Behind an app only an event has something to say.
        let rest = if self.hidden { 60_000 } else { 2000 };
        self.held.map_or(rest, |(start, _, _)| {
            (start + 650).saturating_sub(now).min(650) as u32
        })
    }
    pub fn tick(&mut self, now: u64) -> Option<Action> {
        if self.wait_ms(now) != 0 {
            return None;
        }
        let (_, _, p) = self.held.take()?;
        Some(Action::Options(p))
    }
    pub fn event(
        &mut self,
        e: &Event,
        now: u64,
        hit: impl Fn(i32, i32) -> Option<Position>,
    ) -> Option<Action> {
        match *e {
            _ if self.hidden => return None,
            Event::Window {
                win_event: WindowEvent::Exposed,
                ..
            } => return Some(Action::Redraw),
            Event::KeyDown {
                keycode: Some(k),
                repeat,
                ..
            } => {
                self.suppress_until = now + 1500;
                match k {
                    Keycode::Left | Keycode::Right | Keycode::Up | Keycode::Down => {
                        return self.step(k, false, now);
                    }
                    Keycode::Return | Keycode::KpEnter if !repeat => {
                        self.press(Source::Remote, now)
                    }
                    Keycode::Backspace | Keycode::AcBack if !repeat => {
                        self.held = None;
                        return Some(Action::Back);
                    }
                    _ => (),
                }
            }
            Event::KeyUp {
                keycode: Some(Keycode::Return | Keycode::KpEnter),
                ..
            } => return self.release(Source::Remote, now),
            Event::MouseWheel {
                x, y, direction, ..
            } => {
                let d = if y != 0 { y.signum() } else { -x.signum() };
                if d == 0 {
                    return None;
                }
                return self.step(
                    if (d > 0) != (direction == MouseWheelDirection::Flipped) {
                        Keycode::Left
                    } else {
                        Keycode::Right
                    },
                    true,
                    now,
                );
            }
            Event::MouseMotion { x, y, .. }
                if now >= self.suppress_until && self.held.is_none() =>
            {
                let Some((a, b)) = self.last_motion else {
                    self.last_motion = Some((x, y));
                    return None;
                };
                if a.abs_diff(x).saturating_add(b.abs_diff(y)) >= 24 {
                    self.last_motion = Some((x, y));
                    return self.select(hit(x, y)?);
                }
            }
            Event::MouseButtonDown {
                mouse_btn: MouseButton::Left,
                x,
                y,
                ..
            } if self.held.is_none() => {
                let action = self.select(hit(x, y)?);
                self.press(Source::Pointer, now);
                return action;
            }
            Event::MouseButtonUp {
                mouse_btn: MouseButton::Left,
                x,
                y,
                ..
            } => {
                if hit(x, y) == Some(self.focus) {
                    return self.release(Source::Pointer, now);
                }
                if matches!(self.held, Some((_, Source::Pointer, _))) {
                    self.held = None;
                }
            }
            _ => (),
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wheel_deduplicates_in_both_orders_but_allows_repeats() {
        let mut n = Navigation::new(vec![6, 5]);
        n.step(Keycode::Right, true, 0);
        assert_eq!(n.step(Keycode::Down, false, 35), None);
        n.step(Keycode::Right, false, 45);
        n.step(Keycode::Right, true, 61);
        assert_eq!(n.focus.col, 2);
        n.step(Keycode::Right, false, 100);
        n.step(Keycode::Right, false, 120);
        assert_eq!(n.focus.col, 4);
        n.step(Keycode::Up, false, 300);
        assert_eq!(n.focus, Position { row: 0, col: 5 });
    }
    #[test]
    fn hold_and_release_only_fire_once() {
        let mut n = Navigation::new(vec![6, 5]);
        n.press(Source::Remote, 30);
        n.press(Source::Remote, 400);
        assert_eq!(n.tick(679), None);
        assert_eq!(n.tick(680), Some(Action::Options(n.focus)));
        assert_eq!(n.release(Source::Remote, 750), None);
        n.press(Source::Pointer, 800);
        assert_eq!(n.release(Source::Remote, 810), None);
        assert_eq!(
            n.release(Source::Pointer, 850),
            Some(Action::Activate(n.focus))
        );
    }
    #[test]
    fn resume_keeps_focus_and_cancels_pending_actions() {
        let mut n = Navigation::new(vec![6, 5]);
        n.step(Keycode::Right, false, 0);
        n.press(Source::Remote, 10);
        n.suspend();
        n.resume(900);
        assert_eq!(n.tick(950), None);
        assert_eq!(n.focus, Position { row: 1, col: 1 });
        assert_eq!(n.release(Source::Remote, 960), None);
        let motion = |x| Event::MouseMotion {
            timestamp: 0,
            window_id: 0,
            which: 0,
            mousestate: sdl2::mouse::MouseState::from_sdl_state(0),
            x,
            y: 0,
            xrel: 0,
            yrel: 0,
        };
        let hit = |_, _| Some(Position { row: 1, col: 3 });
        for (now, x) in [(901, 200), (1700, 100), (1710, 105)] {
            assert_eq!(n.event(&motion(x), now, hit), None);
        }
        assert_eq!(n.event(&motion(140), 1720, hit), Some(Action::Redraw));
    }
}

#[test]
fn grid_navigation_handles_ragged_rows_and_back() {
    let mut n = Navigation::new(vec![6, 5, 10, 3]);
    n.step(Keycode::Down, false, 1);
    for t in 2..11 {
        n.step(Keycode::Right, false, t);
    }
    n.step(Keycode::Right, true, 100);
    assert_eq!(n.focus, Position { row: 3, col: 0 });
    n.step(Keycode::Left, true, 200);
    assert_eq!(n.focus, Position { row: 2, col: 9 });
    assert!(n.close_grid());
    assert_eq!(n.focus, Position { row: 1, col: 4 });
}
