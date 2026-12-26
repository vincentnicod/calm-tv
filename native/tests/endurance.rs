//! Home for days on a clock of its own: thousands of returns, a film that lasts all
//! night, a TV with two thousand apps and a service that comes and goes.
use calm_home::{
    dashboard::Do,
    home::{Command, Effect, Home},
    profile::Snapshot,
    simulator::Simulator,
    startup::Display,
    store::Store,
    words::Words,
};
use sdl2::{
    event::{Event, WindowEvent},
    keyboard::{Keycode, Mod},
};
use serde_json::json;
use std::{collections::BTreeMap, time::Instant};

const HOUR: u64 = 3_600_000;

struct Tv {
    home: Home,
    sim: Simulator,
    snapshot: Snapshot,
    now: u64,
    /// The service answers.
    up: bool,
    /// Apps may be started.
    starts: bool,
    /// How often each request was made.
    seen: BTreeMap<String, usize>,
    /// Times the program woke up by itself.
    woke: usize,
    /// Of those, how often something changed on the screen.
    drew: usize,
}
impl Tv {
    fn new(edit: impl Fn(&mut Snapshot)) -> Self {
        let sim = Simulator::default();
        let mut snapshot = sim.snapshot().unwrap();
        snapshot.config.theme = json!({"id": "classic"});
        edit(&mut snapshot);
        let mut home = Home::new(Display::default(), Store::open(None), Words::new("en-GB"));
        home.load(0, false);
        let mut tv = Self {
            home,
            sim,
            snapshot,
            now: 1,
            up: true,
            starts: false,
            seen: BTreeMap::new(),
            woke: 0,
            drew: 0,
        };
        tv.settle();
        tv.seen.clear();
        tv
    }
    fn settle(&mut self) {
        loop {
            let effects = self.home.take_effects();
            if effects.is_empty() {
                return;
            }
            for effect in effects {
                match effect {
                    Effect::Load(seq) => {
                        *self.seen.entry("load".into()).or_default() += 1;
                        let reply = self.up.then_some(&self.snapshot);
                        self.home.receive(seq, self.now, reply);
                    }
                    Effect::Call { token, call } => {
                        *self.seen.entry(call.path.clone()).or_default() += 1;
                        if self.up && self.sim.waits(&call) {
                            continue;
                        }
                        let reply = self.sim.call(&call).filter(|_| self.up);
                        self.home.answer(token, reply.as_ref(), self.now);
                    }
                    Effect::Launch(_) | Effect::Action(_) if !self.starts => {
                        panic!("nothing was started")
                    }
                    _ => (),
                }
            }
        }
    }
    /// The program's own loop until this time: it sleeps for as long as it may.
    fn until(&mut self, end: u64) {
        let mut at_once = 0;
        while self.now < end {
            let sleep = u64::from(self.home.wait_ms(self.now));
            // What is due is done by the next tick. Due again and again: a busy loop.
            at_once = if sleep == 0 { at_once + 1 } else { 0 };
            assert!(at_once < 4, "four waits of 0 at {}", self.now);
            let sleep = sleep.max(1);
            self.now = end.min(self.now + sleep);
            self.woke += 1;
            assert!(self.woke < 2_000_000, "it never sleeps");
            self.drew += usize::from(self.home.tick(self.now));
            self.settle();
        }
    }
    fn front(&mut self, on: bool) {
        let win_event = if on {
            WindowEvent::FocusGained
        } else {
            WindowEvent::FocusLost
        };
        let (timestamp, window_id) = (0, 0);
        let event = Event::Window {
            timestamp,
            window_id,
            win_event,
        };
        self.home.event(&event, self.now, None, None);
        self.settle();
    }
    fn key(&mut self, code: Keycode) {
        self.hold(code, &[true, false]);
    }
    /// A key goes down, up or both.
    fn hold(&mut self, code: Keycode, parts: &[bool]) {
        for &down in parts {
            let (timestamp, window_id, keycode, scancode) = (0, 0, Some(code), None);
            let (keymod, repeat) = (Mod::NOMOD, false);
            let event = if down {
                Event::KeyDown {
                    timestamp,
                    window_id,
                    keycode,
                    scancode,
                    keymod,
                    repeat,
                }
            } else {
                Event::KeyUp {
                    timestamp,
                    window_id,
                    keycode,
                    scancode,
                    keymod,
                    repeat,
                }
            };
            self.home.event(&event, self.now, None, None);
            self.now += 60;
            self.home.tick(self.now);
        }
        self.settle();
    }
    fn count(&self) -> usize {
        self.seen.values().sum()
    }
}

const WIDGETS: &str = "/api/native/widgets?kinds=forecast,channel";
/// Home with an open dashboard whose widgets need the service.
fn dashboard(idle: &str) -> Tv {
    let mut tv = Tv::new(|s| {
        let widgets = json!([{"kind": "clock"}, {"kind": "forecast"}, {"kind": "channel"}]);
        let board = json!({"on": true, "widgets": widgets});
        s.config.extra.insert("dashboard".into(), board);
        s.config.extra.insert("idle".into(), idle.into());
    });
    tv.sim.widgets = serde_json::from_str(include_str!("../fixtures/widgets.json")).unwrap();
    tv.home.has_board = true;
    tv.key(Keycode::Right);
    tv.home.run(Command::Board(Do::Open), tv.now);
    tv.settle();
    assert_eq!(tv.seen.get(WIDGETS), Some(&1));
    tv
}
impl Tv {
    fn asked_widgets(&mut self) -> usize {
        self.seen.remove(WIDGETS).unwrap_or(0)
    }
}
#[test]
fn a_dashboard_under_a_menu_sleeps() {
    for idle in ["3", "10", "off"] {
        let mut tv = dashboard(idle);
        tv.home.run(Command::Board(Do::List), tv.now);
        tv.settle();
        let depth = tv.home.menu.depth();
        assert_eq!(depth, 1);
        tv.seen.clear();
        (tv.woke, tv.drew) = (0, 0);
        tv.until(tv.now + 610_000);
        println!(
            "610 s under a menu, idle {idle}: woke {}, drew {}, {:?}",
            tv.woke, tv.drew, tv.seen
        );
        assert_eq!(tv.drew, 0, "nothing changed");
        assert!(tv.home.board.is_some() && tv.home.menu.depth() == depth);
        assert_eq!(tv.asked_widgets(), 0, "nobody sees them");
        assert!(tv.woke <= 320, "woke {} times", tv.woke);
        // Closed: what is overdue is asked once, and the next arrow counts.
        tv.key(Keycode::Backspace);
        assert_eq!((tv.home.menu.depth(), tv.asked_widgets()), (0, 1));
        let focus = |tv: &Tv| tv.home.board.as_ref().expect("still open").focus;
        let before = focus(&tv);
        tv.key(Keycode::Right);
        assert_ne!(focus(&tv), before);
        tv.until(tv.now + 400);
        assert_eq!(tv.asked_widgets(), 0, "not twice");
        // Nobody there: for the idle screen it goes, by its own time.
        tv.until(tv.now + 11 * 60_000);
        assert_eq!(tv.home.board.is_some(), idle == "off", "idle {idle}");
    }
}
#[test]
fn a_dashboard_left_with_a_menu_open_asks_for_nothing() {
    let mut tv = dashboard("off");
    tv.home.run(Command::Board(Do::List), tv.now);
    tv.until(tv.now + 60_000);
    tv.front(false);
    tv.seen.clear();
    (tv.woke, tv.drew) = (0, 0);
    tv.until(tv.now + 12 * HOUR);
    println!(
        "12 hours behind an app, dashboard and menu were open: woke {}, drew {}, {:?}",
        tv.woke, tv.drew, tv.seen
    );
    assert_eq!(tv.count(), 0, "{:?}", tv.seen);
    assert!(tv.woke <= 12 * 60 + 5);
    // Quick returns, and a service that has gone.
    for up in [true, false] {
        tv.up = up;
        tv.seen.clear();
        for _ in 0..50 {
            tv.front(true);
            tv.until(tv.now + 20);
            tv.front(false);
        }
        assert_eq!(tv.asked_widgets(), 0, "Home comes back without the page");
    }
    tv.front(true);
    tv.home.run(Command::Board(Do::Open), tv.now);
    tv.settle();
    tv.seen.clear();
    (tv.woke, tv.drew) = (0, 0);
    tv.until(tv.now + HOUR);
    println!(
        "an hour on the dashboard without the service: woke {}, drew {}, {:?}",
        tv.woke, tv.drew, tv.seen
    );
    // Every 15 seconds while the page is open, within the limit for Home without it.
    assert!(tv.count() < 400, "{:?}", tv.seen);
}
/// Keys pressed and let go in any order, menus that open by themselves, other apps in
/// front, a service that comes and goes: Home always gets back to sleep.
#[test]
fn nothing_keeps_home_awake() {
    use Keycode as K;
    for seed in 0..60_u64 {
        let mut random = seed * 0x9e37_79b9 + 1;
        let mut next = |n: u64| {
            random ^= random << 13;
            random ^= random >> 7;
            random ^= random << 17;
            random % n
        };
        let mut tv = dashboard(["3", "10", "off"][seed as usize % 3]);
        tv.starts = true;
        for _ in 0..300 {
            let keys = [K::Up, K::Down, K::Left, K::Right, K::Return, K::Return];
            let key = keys[next(6) as usize];
            match next(20) {
                0 => tv.front(false),
                1 | 2 => tv.front(true),
                3 => tv.up = !tv.up,
                4 => tv.home.run(Command::Board(Do::Open), tv.now),
                5 => tv.home.run(Command::Board(Do::List), tv.now),
                6 => tv.home.run(Command::Customise, tv.now),
                7 => tv.home.show_find("a", false, false, tv.now),
                8 => tv.key(K::Backspace),
                9 => tv.key(K::AcHome),
                10 => tv.hold(K::Return, &[true]),
                11 => tv.hold(K::Return, &[false]),
                _ => tv.key(key),
            }
            tv.settle();
            let pause = [5, 300, 1000, 20_000, 200_000, 700_000][next(6) as usize];
            tv.until(tv.now + pause); // stops at four waits of 0
        }
    }
}
#[test]
fn a_thousand_quick_returns_ask_for_little_and_lose_nothing() {
    let mut tv = Tv::new(|_| ());
    tv.key(Keycode::Right);
    tv.key(Keycode::Right);
    let focus = tv.home.nav.focus;
    let kept = tv.home.profile();
    for i in 0..1000 {
        tv.front(false);
        tv.until(tv.now + i % 40);
        tv.front(true);
        tv.until(tv.now + i % 7);
        assert_eq!(tv.home.nav.focus, focus, "return {i}");
    }
    // At most the few reads of a return, and none piles up behind another.
    println!(
        "1000 returns: woke {}, drew {}, {:?}",
        tv.woke, tv.drew, tv.seen
    );
    assert!(tv.count() <= 6000, "{:?}", tv.seen);
    tv.seen.clear();
    tv.until(tv.now + 60_000);
    println!("the minute after: {:?}", tv.seen);
    assert!(tv.count() <= 12, "{:?}", tv.seen);
    assert_eq!(tv.home.profile().config.dock, kept.config.dock);
    tv.key(Keycode::Left);
    assert_eq!(tv.home.nav.focus.col, focus.col - 1, "it still listens");
}
#[test]
fn a_whole_night_behind_a_film_costs_nothing() {
    let mut tv = Tv::new(|s| {
        s.config.extra.insert("weather".into(), "lausanne".into());
    });
    tv.front(false);
    tv.seen.clear();
    (tv.woke, tv.drew) = (0, 0);
    tv.until(tv.now + 12 * HOUR);
    println!(
        "12 hours behind an app: woke {}, drew {}, {:?}",
        tv.woke, tv.drew, tv.seen
    );
    assert_eq!(tv.count(), 0, "{:?}", tv.seen);
    assert!(tv.woke <= 12 * 60 + 5, "woke {} times", tv.woke);
    tv.front(true);
    assert!(tv.seen.contains_key("load"), "what is new is read again");
    assert!(tv.home.startup.ready);
}
#[test]
fn a_day_on_home_stays_quiet() {
    let mut tv = Tv::new(|s| {
        s.config.extra.insert("weather".into(), "lausanne".into());
    });
    tv.until(tv.now + 24 * HOUR);
    println!(
        "a day on Home: woke {}, drew {}, {:?}",
        tv.woke, tv.drew, tv.seen
    );
    // The weather every ten minutes is the most there is.
    assert!(tv.count() < 24 * 20, "{:?}", tv.seen);
}
#[test]
fn a_service_that_comes_and_goes() {
    let mut tv = Tv::new(|_| ());
    tv.key(Keycode::Right);
    let focus = tv.home.nav.focus;
    let dock = tv.home.catalog().dock.len();
    for round in 0..200 {
        tv.up = round % 2 == 1;
        tv.front(false);
        tv.until(tv.now + 5_000);
        tv.front(true);
        tv.until(tv.now + 90_000);
        assert_eq!(tv.home.catalog().dock.len(), dock, "round {round}");
        assert_eq!(tv.home.nav.focus, focus, "round {round}");
        assert_eq!(tv.home.startup.ready, tv.up, "round {round}");
    }
    println!("200 rounds: {:?}", tv.seen);
    // Away for good: one try a minute, not a storm.
    tv.up = false;
    tv.front(false);
    tv.front(true);
    tv.until(tv.now + 10 * 60_000);
    tv.seen.clear();
    (tv.woke, tv.drew) = (0, 0);
    tv.until(tv.now + HOUR);
    println!(
        "an hour without it: woke {}, drew {}, {:?}",
        tv.woke, tv.drew, tv.seen
    );
    assert!(tv.seen["load"] <= 61, "{:?}", tv.seen);
    assert!(tv.count() < 400, "{:?}", tv.seen);
}
#[test]
fn a_tv_with_very_many_apps() {
    let started = Instant::now();
    let mut tv = Tv::new(|s| {
        for i in 0..5000 {
            let app = json!({"id": format!("example.app{i}"), "title": format!("App {i} é")});
            s.apps.push(serde_json::from_value(app).unwrap());
        }
    });
    let read = started.elapsed();
    let grid = tv.home.catalog().grid.len();
    assert!(grid > 5000, "{grid}");
    let started = Instant::now();
    for _ in 0..600 {
        tv.key(Keycode::Down);
    }
    let down = started.elapsed() / 600;
    let last = tv.home.nav.focus;
    assert!(last.row > 10, "{last:?}");
    tv.key(Keycode::AcHome);
    assert_eq!(tv.home.nav.focus.row, 1);
    // Find goes through all of them for every letter.
    tv.home.show_find("", false, false, tv.now);
    let started = Instant::now();
    for _ in 0..5 {
        tv.key(Keycode::A);
        tv.key(Keycode::P);
        tv.key(Keycode::Backspace);
    }
    let letter = started.elapsed() / 15;
    println!("5000 apps: read in {read:?}, {grid} shown, a key {down:?}, a letter {letter:?}");
    // Generous: this is a debug build on a busy desktop.
    assert!(read.as_millis() < 3000 && down.as_millis() < 30 && letter.as_millis() < 300);
}
