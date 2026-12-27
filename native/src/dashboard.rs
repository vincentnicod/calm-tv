//! An optional page of widgets. Off by default. When it is on, a button above the dock
//! opens it, and Back or Home leaves it. Home itself and all of its keys stay as they are.
use crate::{
    home::{Command, Home},
    menu::{Item, Page},
    profile::Config,
    zones::{USUAL, ZONES, Zone, zone_of},
};
use sdl2::{
    event::Event,
    keyboard::Keycode,
    mouse::{MouseButton, MouseWheelDirection},
};
use serde_json::{Value, json};

pub const COLS: i32 = 4;
pub const ROWS: i32 = 3;
const MOST_CLOCKS: usize = 9;
/// How long OK is held for the options, as on Home.
const HOLD_MS: u64 = 650;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Kind {
    Clock,
    Weather,
    Sun,
    Forecast,
    World,
    Channel,
    Calendar,
    Network,
    Vpn,
    Health,
}
type Size = (i32, i32);
impl Kind {
    pub const ALL: [Self; 10] = [
        Self::Clock,
        Self::Weather,
        Self::Sun,
        Self::Forecast,
        Self::World,
        Self::Channel,
        Self::Calendar,
        Self::Network,
        Self::Vpn,
        Self::Health,
    ];
    /// As it is kept in the settings.
    pub fn id(self) -> &'static str {
        match self {
            Self::Clock => "clock",
            Self::Weather => "weather",
            Self::Sun => "sun",
            Self::Forecast => "forecast",
            Self::World => "world",
            Self::Channel => "channel",
            Self::Calendar => "calendar",
            Self::Network => "network",
            Self::Vpn => "vpn",
            Self::Health => "health",
        }
    }
    /// A key of `Words`.
    pub fn name(self) -> &'static str {
        match self {
            Self::Clock => "Clock",
            Self::Weather => "Weather",
            Self::Sun => "Sunrise and sunset",
            Self::Forecast => "Forecast",
            Self::World => "World clocks",
            Self::Channel => "Favourite channels",
            Self::Calendar => "Calendar",
            Self::Network => "Network",
            Self::Vpn => "VPN",
            Self::Health => "TV health",
        }
    }
    /// The first one is used for a new widget.
    fn sizes(self) -> &'static [Size] {
        match self {
            Self::Clock => &[(2, 1), (1, 1)],
            Self::Weather | Self::Sun => &[(1, 1), (2, 1)],
            Self::Forecast => &[(2, 1), (2, 2), (1, 1)],
            Self::World => &[(1, 1), (2, 1), (1, 2)],
            Self::Channel => &[(2, 2), (2, 1)],
            Self::Network | Self::Vpn => &[(1, 1), (2, 1)],
            Self::Calendar => &[(2, 1), (2, 2), (1, 2)],
            Self::Health => &[(1, 2), (1, 1), (2, 1)],
        }
    }
    /// The service has to get what it shows.
    pub fn fed(self) -> bool {
        !matches!(
            self,
            Self::Clock | Self::Weather | Self::Sun | Self::World | Self::Vpn
        )
    }
    pub(crate) fn read(id: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|k| k.id() == id)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Widget {
    pub kind: Kind,
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}
impl Widget {
    fn new(kind: Kind, x: i32, y: i32, (w, h): Size) -> Self {
        Self { kind, x, y, w, h }
    }
    fn fits(&self) -> bool {
        self.x >= 0 && self.y >= 0 && self.x + self.w <= COLS && self.y + self.h <= ROWS
    }
    fn meets(&self, o: &Self) -> bool {
        self.x < o.x + o.w && o.x < self.x + self.w && self.y < o.y + o.h && o.y < self.y + self.h
    }
    fn free(&self, among: &[Self]) -> bool {
        self.fits() && !among.iter().any(|o| self.meets(o))
    }
    /// The first free place from the top left, in this size or a smaller one of its kind.
    fn elsewhere(&self, among: &[Self]) -> Option<Self> {
        let mut sizes = vec![(self.w, self.h)];
        let area = |s: &Size| s.0 * s.1;
        let mut less = self.kind.sizes().to_vec();
        less.retain(|s| area(s) < self.w * self.h);
        less.sort_by_key(|s| -area(s));
        sizes.extend(less);
        sizes.into_iter().find_map(|size| {
            (0..COLS * ROWS)
                .map(|i| Self::new(self.kind, i % COLS, i / COLS, size))
                .find(|w| w.free(among))
        })
    }
}

/// Every widget at a place of its own. `first` keeps the place it has, the others keep
/// theirs if they can and else move to a free one. False when one has no room at all.
fn arrange(list: &[Widget], first: Option<usize>) -> (Vec<Widget>, bool) {
    let mut placed: Vec<(usize, Widget)> = vec![];
    let mut all: Vec<Widget> = vec![];
    let order = first.into_iter().chain(0..list.len());
    let mut homeless = vec![];
    for i in order {
        if placed.iter().any(|p| p.0 == i) {
        } else if list[i].free(&all) {
            placed.push((i, list[i]));
            all.push(list[i]);
        } else {
            homeless.push(i);
        }
    }
    let mut complete = true;
    for i in homeless {
        if let Some(w) = list[i].elsewhere(&all) {
            placed.push((i, w));
            all.push(w);
        } else {
            complete = false;
        }
    }
    placed.sort_by_key(|p| p.0);
    (placed.into_iter().map(|p| p.1).collect(), complete)
}
/// The widgets to show. What a newer version or a mistake wrote is left out here and
/// stays in the settings.
pub fn read(config: &Config) -> Vec<Widget> {
    let Some(saved) = config
        .extra
        .get("dashboard")
        .and_then(|d| d["widgets"].as_array())
    else {
        return vec![
            Widget::new(Kind::Clock, 0, 0, (2, 1)),
            Widget::new(Kind::Weather, 2, 0, (1, 1)),
            Widget::new(Kind::Sun, 3, 0, (1, 1)),
        ];
    };
    let mut list: Vec<Widget> = vec![];
    for v in saved {
        let Some(kind) = v["kind"].as_str().and_then(Kind::read) else {
            continue;
        };
        if list.iter().any(|w| w.kind == kind) {
            continue;
        }
        let n = |key: &str| v[key].as_i64().map_or(-1, |n| n.clamp(-1, 99) as i32);
        let size = (n("w"), n("h"));
        let size = if kind.sizes().contains(&size) {
            size
        } else {
            kind.sizes()[0]
        };
        list.push(Widget::new(kind, n("x"), n("y"), size));
    }
    arrange(&list, None).0
}
/// The cities of the world clocks.
pub fn clocks(config: &Config) -> Vec<&'static Zone> {
    let saved = config
        .extra
        .get("dashboard")
        .and_then(|d| d["clocks"].as_array());
    let Some(saved) = saved else {
        return USUAL.iter().filter_map(|id| zone_of(id)).collect();
    };
    let ids = saved.iter().filter_map(|v| v.as_str());
    ids.filter_map(zone_of).take(MOST_CLOCKS).collect()
}
/// The settings of the page, to change them.
fn dashboard(c: &mut Config) -> &mut Value {
    let kept = c.extra.entry("dashboard".into()).or_insert(json!({}));
    if !kept.is_object() {
        *kept = json!({});
    }
    kept
}
pub fn on(config: &Config) -> bool {
    config
        .extra
        .get("dashboard")
        .is_some_and(|d| d["on"] == true)
}

#[derive(Debug, Clone, PartialEq)]
pub enum Do {
    Open,
    /// The page in Customise.
    Menu,
    Turn(bool),
    /// Hide private details while a paired device sees the screen.
    Masks(bool),
    /// The list of widgets.
    List,
    Options(Kind),
    Add(Kind),
    Move(Kind),
    Size(Kind),
    Remove(Kind),
    /// The cities of the world clocks, and one more or less of them.
    Clocks,
    Zone(&'static str),
}
/// The page while it is open.
#[derive(Debug, Default)]
pub struct Board {
    /// A widget, or their number for the button below them.
    pub focus: usize,
    /// The widget being moved, at its new place, and the focus before.
    pub moving: Option<Widget>,
    held: Option<u64>,
    opened: u64,
    /// When to ask for the data of the widgets again. None while a reply is on its way.
    pub(crate) ask: Option<u64>,
}

impl Board {
    pub(crate) fn let_go(&mut self) {
        self.held = None;
    }
}
fn button() -> Value {
    json!({"label": "Dashboard", "icon": "grid", "action": "dashboard"})
}
pub(crate) fn turn(c: &mut Config, on: bool) {
    dashboard(c)["on"] = on.into();
}
impl Home {
    /// What is on the page now, with a widget on its way at its new place.
    pub fn widgets(&self) -> Vec<Widget> {
        let list = read(self.config());
        let moving = self.board.as_ref().and_then(|b| b.moving);
        match moving {
            Some(m) => moved(&list, m).unwrap_or(list),
            None => list,
        }
    }
    pub(crate) fn run_board(&mut self, what: Do, now: u64) {
        match what {
            Do::Open => {
                self.menu.close();
                self.board = Some(Board {
                    opened: now,
                    ask: Some(now),
                    ..Board::default()
                });
                self.ask_widgets(now);
                if read(self.config()).iter().any(|w| w.kind == Kind::Vpn) {
                    self.look_at_vpn(now);
                }
            }
            Do::Menu => {
                let on = on(self.config());
                let w = self.words;
                let state = w.t(if on { "Enabled" } else { "Disabled" });
                let mut rows = vec![
                    Item::new(w.t("Dashboard"), Command::Board(Do::Turn(!on)))
                        .detail(state)
                        .stay(),
                ];
                if on {
                    rows.push(Item::new(w.t("Open"), Command::Board(Do::Open)));
                    rows.extend(self.masks_rows());
                }
                self.show_page(Page::new(w.t("Dashboard"), rows).mark("dashboard"));
            }
            Do::Turn(on) => {
                if self.turn_board(on) {
                    self.run_board(Do::Menu, now);
                }
            }
            Do::Masks(on) => {
                self.turn_masks(on);
                self.run_board(Do::Menu, now);
            }
            Do::List => {
                // No polling while a menu covers the board. Discard private
                // labels now so their expiry never wakes a covered dashboard.
                self.invalidate_widgets();
                let w = self.words;
                let there = read(self.config());
                let rows = Kind::ALL.into_iter().map(|kind| {
                    let shown = there.iter().any(|x| x.kind == kind);
                    let what = if shown {
                        Do::Remove(kind)
                    } else {
                        Do::Add(kind)
                    };
                    Item::new(w.t(kind.name()), Command::Board(what))
                        .tick(shown)
                        .stay()
                });
                let page = Page::new(w.t("Widgets"), rows.collect()).mark("widgets");
                self.show_page(page);
            }
            Do::Options(kind) => {
                self.invalidate_widgets();
                let w = self.words;
                let mut rows = vec![Item::new(w.t("Move"), Command::Board(Do::Move(kind)))];
                if kind.sizes().len() > 1 {
                    rows.push(
                        Item::new(w.t("Another size"), Command::Board(Do::Size(kind))).stay(),
                    );
                }
                rows.push(Item::new(w.t("Remove"), Command::Board(Do::Remove(kind))));
                self.menu.open(Page::new(w.t(kind.name()), rows));
            }
            Do::Add(kind) => {
                let mut list = read(self.config());
                let new = Widget::new(kind, -1, -1, kind.sizes()[0]);
                match new.elsewhere(&list) {
                    Some(place) => {
                        list.push(place);
                        self.keep_widgets(&list);
                        self.focus_on(kind);
                        self.ask_widgets_soon(now);
                    }
                    None => self.say(self.words.t("There is no room for it"), now),
                }
                if self.menu.page().is_some_and(|p| p.mark == "widgets") {
                    self.run_board(Do::List, now);
                }
            }
            Do::Remove(kind) => {
                let mut list = read(self.config());
                list.retain(|w| w.kind != kind);
                self.keep_widgets(&list);
                if self.menu.page().is_some_and(|p| p.mark == "widgets") {
                    self.run_board(Do::List, now);
                }
            }
            Do::Move(kind) => {
                let at = read(self.config()).into_iter().find(|w| w.kind == kind);
                if let Some(board) = &mut self.board {
                    board.moving = at;
                }
            }
            Do::Size(kind) => self.next_size(kind, now),
            Do::Clocks => {
                let w = self.words;
                let chosen = clocks(self.config());
                let rows = ZONES.iter().map(|z| {
                    Item::new(w.t(z.name), Command::Board(Do::Zone(z.id)))
                        .tick(chosen.iter().any(|c| c.id == z.id))
                        .stay()
                });
                let page = Page::new(w.t("World clocks"), rows.collect()).mark("clocks");
                self.show_page(page);
            }
            Do::Zone(id) => {
                let mut ids: Vec<&str> = clocks(self.config()).iter().map(|z| z.id).collect();
                if ids.contains(&id) {
                    ids.retain(|i| *i != id);
                } else if ids.len() < MOST_CLOCKS {
                    ids.push(id);
                } else {
                    return self.say(self.words.t("There is no room for it"), now);
                }
                self.edit(|c| dashboard(c)["clocks"] = json!(ids));
                self.run_board(Do::Clocks, now);
            }
        }
    }
    /// Open a page, or show it again with the same row in focus.
    fn show_page(&mut self, mut page: Page<Command>) {
        match self.menu.page_mut().filter(|p| p.mark == page.mark) {
            Some(open) => {
                page.index = open.index.min(page.items.len() - 1);
                *open = page;
            }
            None => self.menu.open(page),
        }
    }
    /// False when the bar has no room for its button.
    fn turn_board(&mut self, on: bool) -> bool {
        // Its button is one of the saved ones, so it can be placed or removed like them.
        let mut bar = self.saved_bar();
        let mine = |b: &Value| b["action"] == "dashboard";
        if !on {
            bar.retain(|b| !mine(b));
        } else if !bar.iter().any(mine) {
            if bar.len() >= crate::toolbar::MOST {
                // Off until somebody chose the button that makes room for it.
                self.full_menu(&button());
                return false;
            }
            bar.push(button());
        }
        let usual = bar == crate::toolbar::default();
        self.edit(|c| {
            c.topbar = (on || !usual).then_some(bar);
            turn(c, on);
        });
        true
    }
    fn focus_on(&mut self, kind: Kind) {
        let at = read(self.config()).iter().position(|w| w.kind == kind);
        if let (Some(board), Some(at)) = (&mut self.board, at) {
            board.focus = at;
        }
    }
    fn keep_widgets(&mut self, list: &[Widget]) {
        self.edit(|c| {
            let kept = dashboard(c);
            let old = kept["widgets"].as_array().cloned().unwrap_or_default();
            let known = |v: &Value| v["kind"].as_str().is_some_and(|k| Kind::read(k).is_some());
            let mine = list.iter().map(|w| {
                let mut one = old.iter().find(|v| v["kind"] == w.kind.id()).cloned();
                let one = one.get_or_insert_with(|| json!({"kind": w.kind.id()}));
                for (key, n) in [("x", w.x), ("y", w.y), ("w", w.w), ("h", w.h)] {
                    one[key] = n.into();
                }
                one.take()
            });
            // One of a newer version waits there for its return.
            let other = old.iter().filter(|v| !known(v)).cloned();
            let all: Vec<Value> = mine.chain(other).collect();
            kept["widgets"] = all.into();
        });
    }
    fn next_size(&mut self, kind: Kind, now: u64) {
        let list = read(self.config());
        let Some(i) = list.iter().position(|w| w.kind == kind) else {
            return;
        };
        let sizes = kind.sizes();
        let at = sizes.iter().position(|s| *s == (list[i].w, list[i].h));
        let at = at.unwrap_or(0);
        for step in 1..sizes.len() {
            let mut next = list.clone();
            (next[i].w, next[i].h) = sizes[(at + step) % sizes.len()];
            // At the edge it grows to the other side.
            next[i].x = next[i].x.min(COLS - next[i].w);
            next[i].y = next[i].y.min(ROWS - next[i].h);
            if let (next, true) = arrange(&next, Some(i)) {
                return self.keep_widgets(&next);
            }
        }
        self.say(self.words.t("There is no room for it"), now);
    }
    /// Milliseconds after which the page closes for the idle screen.
    fn board_ends(&self) -> Option<u64> {
        let board = self.board.as_ref()?;
        Some(self.touched.max(board.opened) + self.idle_delay()?)
    }
    /// Nothing is due while a menu covers it: nobody sees new data, and the page stays for
    /// the way back. The one rule for waiting and for doing.
    pub(crate) fn board_due(&self) -> Option<u64> {
        if self.menu.depth() > 0 {
            return None;
        }
        let held = self.board.as_ref()?.held.map(|t| t + HOLD_MS);
        let ask = self.board.as_ref()?.ask;
        held.into_iter().chain(self.board_ends()).chain(ask).min()
    }
    pub(crate) fn board_tick(&mut self, now: u64) -> bool {
        if self.board_due().is_none_or(|t| now < t) {
            return false;
        }
        if self.board_ends().is_some_and(|t| now >= t) {
            return self.close_board();
        }
        if self
            .board
            .as_ref()
            .and_then(|b| b.ask)
            .is_some_and(|t| now >= t)
        {
            self.ask_widgets(now);
        }
        let Some(board) = &mut self.board else {
            return false;
        };
        if board.held.is_none_or(|t| now < t + HOLD_MS) {
            return false;
        }
        board.held = None;
        match self.focused_widget() {
            Some(w) => self.run_board(Do::Options(w.kind), now),
            None => self.run_board(Do::List, now),
        }
        true
    }
    pub(crate) fn close_board(&mut self) -> bool {
        let open = self.board.take().is_some();
        if open {
            self.invalidate_widgets();
            self.drop_guard();
        }
        open
    }
    fn focused_widget(&self) -> Option<Widget> {
        let focus = self.board.as_ref()?.focus;
        self.widgets().get(focus).copied()
    }
    pub(crate) fn board_event(
        &mut self,
        e: &Event,
        now: u64,
        at: Option<usize>,
        repeated: bool,
    ) -> bool {
        let list = self.widgets();
        let Some(board) = &mut self.board else {
            return false;
        };
        board.focus = board.focus.min(list.len());
        match *e {
            Event::KeyDown {
                keycode: Some(key),
                repeat,
                ..
            } => match key {
                Keycode::Up | Keycode::Down | Keycode::Left | Keycode::Right => {
                    self.board_step(key, &list)
                }
                Keycode::Return | Keycode::KpEnter if !repeat && !repeated => {
                    if let Some(m) = board.moving.take() {
                        if let Some(new) = moved(&read(self.config()), m) {
                            self.keep_widgets(&new);
                            self.focus_on(m.kind);
                        }
                        return true;
                    }
                    board.held = Some(now);
                    false
                }
                Keycode::Backspace | Keycode::AcBack | Keycode::Escape if !repeat => {
                    board.held = None;
                    if board.moving.take().is_none() {
                        self.close_board();
                    }
                    true
                }
                _ => false,
            },
            Event::KeyUp {
                keycode: Some(Keycode::Return | Keycode::KpEnter),
                ..
            }
            | Event::MouseButtonUp {
                mouse_btn: MouseButton::Left,
                ..
            } => {
                let picked = board.held.take().is_some();
                if picked {
                    self.press_widget(now);
                }
                picked
            }
            Event::MouseButtonDown {
                mouse_btn: MouseButton::Left,
                ..
            } if board.moving.is_none() => {
                if let Some(at) = at {
                    board.focus = at;
                    board.held = Some(now);
                }
                at.is_some()
            }
            Event::MouseMotion { .. } if board.held.is_none() && board.moving.is_none() => {
                let changed = at.is_some_and(|a| a != board.focus);
                board.focus = at.unwrap_or(board.focus);
                changed
            }
            Event::MouseWheel { y, direction, .. } if y != 0 && board.moving.is_none() => {
                let down = (y > 0) == (direction == MouseWheelDirection::Flipped);
                self.board_step(if down { Keycode::Down } else { Keycode::Up }, &list)
            }
            _ => false,
        }
    }
    fn board_step(&mut self, key: Keycode, list: &[Widget]) -> bool {
        let (dx, dy) = match key {
            Keycode::Up => (0, -1),
            Keycode::Down => (0, 1),
            Keycode::Left => (-1, 0),
            _ => (1, 0),
        };
        let saved = read(self.config());
        let Some(board) = self.board.as_mut().filter(|b| b.held.is_none()) else {
            return false;
        };
        if let Some(m) = &mut board.moving {
            // Over a place without room for the others, to the next one.
            for step in 1..COLS.max(ROWS) {
                let next = Widget {
                    x: m.x + dx * step,
                    y: m.y + dy * step,
                    ..*m
                };
                if !next.fits() {
                    return false;
                }
                if moved(&saved, next).is_some() {
                    *m = next;
                    return true;
                }
            }
            return false;
        }
        let next = neighbour(list, board.focus, (dx, dy));
        let changed = next != board.focus;
        board.focus = next;
        changed
    }
    /// OK on a widget opens what belongs to it.
    fn press_widget(&mut self, now: u64) {
        let Some(widget) = self.focused_widget() else {
            return self.run_board(Do::List, now);
        };
        match self.opens(widget.kind) {
            Some(command) => self.run(command, now),
            None => self.run_board(Do::Options(widget.kind), now),
        }
    }
}
/// The layout with this widget at its new place, if there is room for all.
fn moved(list: &[Widget], to: Widget) -> Option<Vec<Widget>> {
    let i = list.iter().position(|w| w.kind == to.kind)?;
    let mut next = list.to_vec();
    next[i] = to;
    let (next, complete) = arrange(&next, Some(i));
    (complete && next[i] == to).then_some(next)
}
/// The nearest widget in a direction, or the button below them. Stays when there is none.
fn neighbour(list: &[Widget], from: usize, (dx, dy): (i32, i32)) -> usize {
    let button = (0, ROWS, COLS, 1);
    let shape = |i: usize| {
        list.get(i)
            .map_or(button, |w: &Widget| (w.x, w.y, w.w, w.h))
    };
    let (x, y, w, h) = shape(from);
    // How far apart two stretches are, 0 when they share a part.
    let apart = |a: i32, n: i32, b: i32, m: i32| (b - (a + n)).max(a - (b + m)).max(-1) + 1;
    (0..=list.len())
        .filter(|&i| i != from)
        .filter_map(|i| {
            let (x2, y2, w2, h2) = shape(i);
            let ahead = match (dx, dy) {
                (1, _) => x2 - (x + w),
                (-1, _) => x - (x2 + w2),
                (_, 1) => y2 - (y + h),
                _ => y - (y2 + h2),
            };
            // The button is only above or below a widget.
            if ahead < 0 || dx != 0 && (i == list.len() || from == list.len()) {
                return None;
            }
            let (aside, off) = if dx != 0 {
                (apart(y, h, y2, h2), (y - y2).abs())
            } else {
                (apart(x, w, x2, w2), (x - x2).abs())
            };
            Some((ahead + 4 * aside, off, i))
        })
        .min()
        .map_or(from, |best| best.2)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn config(widgets: Value) -> Config {
        serde_json::from_value(json!({"dashboard": {"widgets": widgets}})).unwrap()
    }
    fn places(list: &[Widget]) -> Vec<(&str, i32, i32, i32, i32)> {
        list.iter()
            .map(|w| (w.kind.id(), w.x, w.y, w.w, w.h))
            .collect()
    }
    #[test]
    fn a_broken_layout_never_overlaps() {
        assert_eq!(read(&Config::default()).len(), 3);
        assert!(!on(&Config::default()) && read(&config(json!([]))).is_empty());
        let list = read(&config(json!([
            {"kind": "clock", "x": 3, "y": 0, "w": 2, "h": 1},
            {"kind": "clock", "x": 0, "y": 0, "w": 1, "h": 1},
            {"kind": "future", "x": 0, "y": 0},
            {"kind": "weather", "x": 0, "y": 0, "w": 9, "h": -4},
            {"kind": "sun", "x": 0, "y": 0, "w": 1, "h": 1},
            7,
        ])));
        assert_eq!(
            places(&list),
            [
                ("clock", 1, 0, 2, 1),
                ("weather", 0, 0, 1, 1),
                ("sun", 3, 0, 1, 1)
            ]
        );
    }
    #[test]
    fn a_moved_widget_pushes_the_others_only_while_it_is_there() {
        let list = read(&Config::default());
        let to = Widget {
            x: 2,
            y: 0,
            ..list[0]
        };
        let next = moved(&list, to).unwrap();
        assert_eq!(
            places(&next),
            [
                ("clock", 2, 0, 2, 1),
                ("weather", 0, 0, 1, 1),
                ("sun", 1, 0, 1, 1)
            ]
        );
        assert_eq!(moved(&list, list[0]).unwrap(), list);
        assert!(moved(&list, Widget { x: 3, ..list[0] }).is_none());
    }
    #[test]
    fn arrows_reach_every_widget_and_the_button() {
        let list = read(&config(json!([
            {"kind": "clock", "x": 0, "y": 0, "w": 2, "h": 1},
            {"kind": "weather", "x": 3, "y": 1, "w": 1, "h": 1},
            {"kind": "sun", "x": 0, "y": 2, "w": 1, "h": 1},
        ])));
        let go = |from, d| neighbour(&list, from, d);
        assert_eq!([go(0, (1, 0)), go(0, (0, 1)), go(0, (-1, 0))], [1, 2, 0]);
        assert_eq!([go(1, (0, 1)), go(2, (0, 1))], [3, 3]);
        assert_eq!([go(3, (0, -1)), go(3, (1, 0)), go(3, (0, 1))], [2, 3, 3]);
        assert_eq!([go(1, (-1, 0)), go(0, (0, -1))], [0, 0]);
        assert_eq!(neighbour(&[], 0, (0, -1)), 0);
    }
}
