//! A long random walk through Home whose every state, request and wait is written down.
//! The same walk twice gives the same text: nothing hangs on the order of a hash map or on
//! the real time. Before code is moved, and after:
//! `CALMTV_TRACE=before.txt cargo test --test traces`, then compare the two files.
use calm_home::{
    clock::{Clock, Local},
    dashboard::Do,
    home::{Command, Effect, Home},
    motion::Motion,
    navigation::Position,
    profile::Snapshot,
    render::Painter,
    scene::Scene,
    simulator::Simulator,
    startup::Display,
    store::Store,
    words::Words,
};
use sdl2::{
    event::{Event, WindowEvent},
    keyboard::{Keycode, Mod},
    mouse::{MouseButton, MouseState, MouseWheelDirection},
};
use serde_json::json;
use std::fmt::Write;

/// The designs whose Home is built differently: grid apart or folded, buttons as text,
/// icons or not at all.
const DESIGNS: [&str; 5] = ["classic", "original", "lin", "bloom", "editorial"];
const STEPS: usize = 4000;

/// Always the same numbers for one seed.
struct Dice(u64);
impl Dice {
    fn below(&mut self, n: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 20) as usize % n
    }
    fn of<T: Copy>(&mut self, list: &[T]) -> T {
        list[self.below(list.len())]
    }
}
/// A long text as a number.
fn short(text: &str) -> String {
    if text.len() < 300 {
        return text.into();
    }
    let add = |h: u64, b: u8| (h ^ u64::from(b)).wrapping_mul(0x100_0000_01b3);
    format!("#{:016x}", text.bytes().fold(0xcbf2_9ce4_8422_2325, add))
}
struct Walk {
    home: Home,
    sim: Simulator,
    snapshot: Snapshot,
    dice: Dice,
    now: u64,
    up: bool,
    trace: String,
}
impl Walk {
    fn new(design: &str, seed: u64) -> Self {
        let mut sim = Simulator::default();
        sim.widgets = serde_json::from_str(include_str!("../fixtures/widgets.json")).unwrap();
        let mut snapshot = sim.snapshot().unwrap();
        snapshot.config.theme = json!({ "id": design });
        let widgets = json!([{"kind": "clock"}, {"kind": "forecast"}, {"kind": "channel"}]);
        let board = json!({"on": true, "widgets": widgets});
        snapshot.config.extra.insert("dashboard".into(), board);
        let mut home = Home::new(
            Display::default(),
            Store::open(Some("../themes".into())),
            Words::new("fr-FR"),
        );
        home.has_board = true;
        home.load(0, false);
        let mut walk = Self {
            home,
            sim,
            snapshot,
            dice: Dice(seed),
            now: 1,
            up: true,
            trace: String::new(),
        };
        walk.settle();
        assert_eq!(walk.home.choice().id, design);
        walk
    }
    /// Answers what Home asks for, some of it not at all and some later.
    fn settle(&mut self) {
        for _ in 0..50 {
            let effects = self.home.take_effects();
            if effects.is_empty() {
                return;
            }
            for effect in effects {
                writeln!(self.trace, "  > {}", short(&format!("{effect:?}"))).unwrap();
                match effect {
                    Effect::Load(seq) => {
                        let reply = self.up.then_some(&self.snapshot);
                        self.home.receive(seq, self.now, reply);
                    }
                    Effect::Call { token, call } => {
                        if self.sim.waits(&call) {
                            continue;
                        }
                        let lost = !self.up || self.dice.below(12) == 0;
                        let reply = self.sim.call(&call).filter(|_| !lost);
                        self.now += self.dice.below(300) as u64;
                        self.home.answer(token, reply.as_ref(), self.now);
                    }
                    Effect::Launch(to) => {
                        let id = format!("{to:?}");
                        if self.dice.below(4) == 0 {
                            self.home.not_opened(&id, self.now);
                        }
                    }
                    _ => (),
                }
            }
        }
        panic!("Home asks without end: {}", self.last());
    }
    fn last(&self) -> &str {
        let from = self.trace.len().saturating_sub(4000);
        let from = (from..self.trace.len()).find(|&i| self.trace.is_char_boundary(i));
        &self.trace[from.unwrap_or(0)..]
    }
    fn send(&mut self, e: &Event, at: Option<Position>, row: Option<usize>) {
        self.home.event(e, self.now, at, row);
    }
    fn key(&mut self, code: Keycode, down: bool, repeat: bool) {
        let (timestamp, window_id, keycode) = (0, 0, Some(code));
        let (scancode, keymod) = (None, Mod::NOMOD);
        let e = if down {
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
        self.send(&e, None, None);
    }
    fn window(&mut self, win_event: WindowEvent) {
        let (timestamp, window_id) = (0, 0);
        let e = Event::Window {
            timestamp,
            window_id,
            win_event,
        };
        self.send(&e, None, None);
    }
    /// The pointer over something that is there: moved, pressed, or its wheel turned.
    fn pointer(&mut self) {
        let row = self.dice.below(4);
        let width = self.home.nav.width(row).max(1);
        let col = self.dice.below(width);
        let mut at = Some(Position { row, col });
        let mut line = None;
        if let Some(page) = self.home.menu.page() {
            at = None;
            line = page.window().nth(self.dice.below(9));
        }
        let (timestamp, window_id, which) = (0, 0, 0);
        let (x, y) = (self.dice.below(1920) as i32, self.dice.below(1080) as i32);
        let mousestate = MouseState::from_sdl_state(0);
        let (xrel, yrel) = (1, 1);
        let e = Event::MouseMotion {
            timestamp,
            window_id,
            which,
            mousestate,
            x,
            y,
            xrel,
            yrel,
        };
        self.send(&e, at, line);
        let (mouse_btn, clicks) = (MouseButton::Left, 1);
        match self.dice.below(4) {
            0 => {
                let e = Event::MouseButtonDown {
                    timestamp,
                    window_id,
                    which,
                    mouse_btn,
                    clicks,
                    x,
                    y,
                };
                self.send(&e, at, line);
                self.now += self.dice.of(&[40, 90, 900]);
                self.home.tick(self.now);
                let e = Event::MouseButtonUp {
                    timestamp,
                    window_id,
                    which,
                    mouse_btn,
                    clicks,
                    x,
                    y,
                };
                self.send(&e, at, line);
            }
            1 => {
                let y = self.dice.of(&[1, -1]);
                let e = Event::MouseWheel {
                    timestamp,
                    window_id,
                    which,
                    x: 0,
                    y,
                    direction: MouseWheelDirection::Normal,
                    precise_x: 0.,
                    precise_y: y as f32,
                    mouse_x: 0,
                    mouse_y: 0,
                };
                self.send(&e, at, line);
            }
            _ => (),
        }
    }
    fn step(&mut self) -> &'static str {
        match self.dice.below(100) {
            0..=54 => {
                let code = self.dice.of(&[
                    Keycode::Right,
                    Keycode::Right,
                    Keycode::Left,
                    Keycode::Down,
                    Keycode::Down,
                    Keycode::Up,
                    Keycode::Return,
                    Keycode::Return,
                    Keycode::Return,
                    Keycode::Backspace,
                ]);
                self.key(code, true, false);
                if self.dice.below(8) == 0 {
                    self.now += 700;
                    self.home.tick(self.now);
                    self.key(code, true, true);
                }
                self.now += self.dice.of(&[20, 60, 120]);
                self.key(code, false, false);
                "key"
            }
            55..=60 => {
                let code = self.dice.of(&[
                    Keycode::A,
                    Keycode::S,
                    Keycode::T,
                    Keycode::Num1,
                    Keycode::Num4,
                    Keycode::Escape,
                    Keycode::Space,
                ]);
                self.key(code, true, false);
                self.key(code, false, false);
                "letter"
            }
            61..=74 => {
                self.pointer();
                "pointer"
            }
            75..=88 => {
                // The program sleeps for as long as it may.
                let sleep = u64::from(self.home.wait_ms(self.now)).clamp(1, 60_000);
                self.now += sleep;
                self.home.tick(self.now);
                "sleep"
            }
            89..=90 => {
                self.window(WindowEvent::FocusLost);
                self.now += self.dice.of(&[100, 5_000, 4_000_000]);
                self.home.tick(self.now);
                self.window(WindowEvent::FocusGained);
                "return"
            }
            91..=92 => {
                self.up = !self.up;
                "service"
            }
            93..=94 => {
                // The manager or an update changes what there is.
                let n = self.snapshot.apps.len();
                let at = self.dice.below(n);
                self.snapshot.apps.swap(0, at);
                self.home.load(self.now, false);
                "apps"
            }
            95 => {
                self.home.run(Command::Board(Do::Open), self.now);
                "board"
            }
            96..=97 => {
                self.home.run(Command::Customise, self.now);
                "customise"
            }
            98 => {
                self.home.show_find("s", false, false, self.now);
                "find"
            }
            _ => {
                self.home.load(self.now, true);
                "resume"
            }
        }
    }
    fn note(&mut self, what: &str) {
        let home = &self.home;
        let page = home.menu.page();
        let menu = page.map(|p| (p.title.as_str(), p.index, p.items.len(), p.side));
        let find = home.find.as_ref().map(|f| (&f.query, f.focus()));
        let kept = short(&format!("{:?} {:?}", home.config(), home.memory));
        writeln!(
            self.trace,
            "{} {what} {:?} {} | {}{menu:?} | {find:?} | {} {:?} | {:?} | {kept} | {}",
            self.now,
            home.nav.focus,
            home.nav.hidden,
            home.menu.depth(),
            home.board.is_some(),
            home.opening,
            home.toast(),
            home.wait_ms(self.now),
        )
        .unwrap();
        // The focus is always on something, wherever the walk went.
        let p = home.nav.focus;
        let there = p.col < home.nav.width(p.row) || (p.row == 1 && home.nav.width(1) == 0);
        assert!(there, "the focus {p:?} is on nothing: {}", self.last());
        if let Some(page) = home.menu.page() {
            let at = page.index < page.items.len() || page.items.is_empty();
            assert!(at, "no row {}: {}", page.index, self.last());
        }
    }
}
fn walk(design: &str, seed: u64) -> String {
    let mut walk = Walk::new(design, seed);
    for _ in 0..STEPS {
        let what = walk.step();
        walk.settle();
        walk.note(what);
    }
    walk.trace
}
#[test]
fn the_same_walk_gives_the_same_trace() {
    let mut all = String::new();
    // Another walk each time, for a long search: CALMTV_WALK=1, 2, 3 …
    let first = std::env::var("CALMTV_WALK").map_or(0x9e37_79b9, |n| n.parse().unwrap());
    for (i, design) in DESIGNS.iter().enumerate() {
        let seed = first + i as u64;
        let (one, two) = (walk(design, seed), walk(design, seed));
        let differ = one.lines().zip(two.lines()).position(|(a, b)| a != b);
        let line = |t: &str| t.lines().nth(differ.unwrap_or(0)).map(String::from);
        assert!(
            one == two,
            "{design}, line {differ:?}:\n{:?}\n{:?}",
            line(&one),
            line(&two)
        );
        let panels = one.lines().filter(|l| l.contains("Some((")).count();
        let asked = one.lines().filter(|l| l.starts_with("  >")).count();
        println!("{design}: {STEPS} steps, {asked} requests, {panels} with a panel open");
        assert!(panels > STEPS / 10 && asked > STEPS / 10);
        writeln!(all, "== {design}\n{one}").unwrap();
    }
    if let Some(file) = std::env::var_os("CALMTV_TRACE") {
        std::fs::write(file, all).unwrap();
    }
}

/// What the pointer finds everywhere on Home and in a menu, in every design, and that each
/// name drawn belongs to what is found under it.
#[test]
fn the_pointer_finds_what_is_drawn() {
    // Without a screen, and outside the main thread.
    assert!(sdl2::hint::set("SDL_VIDEODRIVER", "dummy"));
    let sdl = sdl2::init().unwrap();
    let window = sdl.video().unwrap().window("test", 1920, 1080);
    let canvas = { window }.hidden().build().unwrap().into_canvas();
    let canvas = canvas.software().build().unwrap();
    let creator = canvas.texture_creator();
    let mut painter = Painter::new(canvas, &creator).unwrap();
    let mut designs: Vec<_> = std::fs::read_dir("../themes").unwrap().collect();
    designs.retain(|d| d.as_ref().unwrap().path().join("theme.json").exists());
    let names = designs.into_iter().map(|d| d.unwrap().file_name());
    let mut names: Vec<_> = names.map(|n| n.into_string().unwrap()).collect();
    names.sort();
    assert!(names.len() >= 15);
    let (mut all, mut named) = (String::new(), 0);
    for design in names {
        let mut walk = Walk::new(&design, 1);
        let home = &mut walk.home;
        let mut scene = Scene::new(home.design());
        scene.set_bar(&home.bar(), home.words);
        let grid = home.nav.width(2);
        for (row, col) in [(1, 0), (0, 2), (2, 0), (3, 0)] {
            if col >= home.nav.width(row) {
                continue;
            }
            let focus = Position { row, col };
            home.nav.focus = focus;
            let cards = home.catalog().grid.len();
            let mut motion = Motion::on(scene.track(cards), 1., focus, true);
            motion.change(focus, 1000);
            let frame = motion.frame(9000);
            painter.texts = Some(vec![]);
            painter.begin();
            let clock = Clock::read(Local::sample(), home.config(), None, 0, &home.words);
            scene
                .draw(&mut painter, home.catalog(), frame, &clock)
                .unwrap();
            let at = |x, y| scene.hit(&painter, home.catalog(), frame, x, y);
            for t in painter.texts.as_ref().unwrap() {
                let part = t.part.split(',').next().unwrap();
                let y = (t.ink.0 + t.ink.1) / 2;
                let found = at(t.place.center().x, y);
                let label = found.and_then(|p| match p.row {
                    0 => home.bar().get(p.col).map(|b| b.label.clone()),
                    1 => home.catalog().dock.get(p.col).map(|c| c.label.clone()),
                    r => {
                        let i = (r - 2) * scene.columns() + p.col;
                        home.catalog().grid.get(i).map(|c| c.label.clone())
                    }
                });
                // Names under a tile and dimmed rows are beside what they name.
                if let Some(label) = label.filter(|_| part == "bar") {
                    named += 1;
                    let same = label.to_uppercase() == t.text.to_uppercase();
                    assert!(same, "{design}: {:?} is drawn on {label:?}", t.text);
                }
            }
            let mut places = String::new();
            for y in (4..1080).step_by(8) {
                for x in (4..1920).step_by(8) {
                    write!(places, "{:?}", at(x, y).map(|p| (p.row, p.col))).unwrap();
                }
            }
            writeln!(all, "{design} {row} {col}: {}", short(&places)).unwrap();
        }
        assert!(grid > 0);
        home.run(Command::Customise, 9000);
        let page = home.menu.page().unwrap();
        painter.texts = Some(vec![]);
        scene.menu(&mut painter, page).unwrap();
        for t in painter.texts.as_ref().unwrap() {
            let y = (t.ink.0 + t.ink.1) / 2;
            let row = scene.menu_row(&painter, page, t.place.center().x, y);
            if let Some(item) = row.map(|i| &page.items[i]) {
                named += 1;
                let same = [&item.label, &item.detail].contains(&&t.text);
                assert!(same, "{design}: {:?} is drawn on {:?}", t.text, item.label);
            }
        }
        let rows: Vec<_> = (0..1080)
            .map(|y| scene.menu_row(&painter, page, 960, y))
            .collect();
        writeln!(all, "{design} menu: {}", short(&format!("{rows:?}"))).unwrap();
    }
    let mut different: Vec<_> = all.lines().filter_map(|l| l.split_once(": ")).collect();
    different.sort_by_key(|d| d.1);
    different.dedup_by_key(|d| d.1);
    println!(
        "{named} names, each on its own place; {} maps",
        different.len()
    );
    assert!(different.len() > 20, "the designs are the same");
    assert!(named > 200, "{named}");
    if let Some(file) = std::env::var_os("CALMTV_PLACES") {
        std::fs::write(file, all).unwrap();
    }
}
