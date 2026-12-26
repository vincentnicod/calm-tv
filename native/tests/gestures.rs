//! One gesture is one action: the pointer, the wheel, a held and a doubled press, coming
//! back from an input or AirPlay, Home pressed again and again, and a TV with no apps. Every
//! event goes through Home as main.rs sends it, and what it causes is counted.
use calm_home::{
    clock::{Clock, Local},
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
use serde_json::{Value, json};

struct Tv {
    home: Home,
    now: u64,
}
const fn at(row: usize, col: usize) -> Position {
    Position { row, col }
}
impl Tv {
    fn with(snapshot: Option<&Snapshot>) -> Self {
        let mut home = Home::new(Display::default(), Store::open(None), Words::new("en-GB"));
        if let Some(seq) = home.startup.refresh(0, false) {
            home.receive(seq, 1, snapshot);
        }
        let mut tv = Self { home, now: 5000 };
        tv.home.take_effects();
        tv
    }
    fn new() -> Self {
        Self::with(Some(&Simulator::default().snapshot().unwrap()))
    }
    fn send(&mut self, e: &Event, hit: Option<Position>) {
        self.home.event(e, self.now, hit, None);
    }
    fn key(&mut self, code: Keycode, down: bool) {
        let (timestamp, window_id, keycode, scancode) = (0, 0, Some(code), None);
        let (keymod, repeat) = (Mod::NOMOD, false);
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
        self.send(&e, None);
    }
    fn tap(&mut self, code: Keycode) {
        self.key(code, true);
        self.now += 40;
        self.key(code, false);
        self.now += 60;
    }
    /// The pointer moves far enough to count, over this place.
    fn point(&mut self, x: i32, hit: Position) {
        let e = Event::MouseMotion {
            timestamp: 0,
            window_id: 0,
            which: 0,
            mousestate: MouseState::from_sdl_state(0),
            x,
            y: 900,
            xrel: 0,
            yrel: 0,
        };
        self.send(&e, Some(hit));
    }
    fn button(&mut self, down: bool, hit: Position) {
        let (timestamp, window_id, which, mouse_btn) = (0, 0, 0, MouseButton::Left);
        let (clicks, x, y) = (1, 500, 900);
        let e = if down {
            Event::MouseButtonDown {
                timestamp,
                window_id,
                which,
                mouse_btn,
                clicks,
                x,
                y,
            }
        } else {
            Event::MouseButtonUp {
                timestamp,
                window_id,
                which,
                mouse_btn,
                clicks,
                x,
                y,
            }
        };
        self.send(&e, Some(hit));
    }
    fn wheel(&mut self, y: i32) {
        let e = Event::MouseWheel {
            timestamp: 0,
            window_id: 0,
            which: 0,
            x: 0,
            y,
            direction: MouseWheelDirection::Normal,
            precise_x: 0.,
            precise_y: y as f32,
            mouse_x: 0,
            mouse_y: 0,
        };
        self.send(&e, None);
        self.now += 100;
    }
    fn front(&mut self, on: bool) {
        self.now += 1000;
        let win_event = if on {
            WindowEvent::FocusGained
        } else {
            WindowEvent::FocusLost
        };
        let e = Event::Window {
            timestamp: 0,
            window_id: 0,
            win_event,
        };
        self.send(&e, None);
        self.now += 1000;
        self.home.tick(self.now);
    }
    fn wait(&mut self, ms: u64) {
        self.now += ms;
        self.home.tick(self.now);
    }
    /// What was started since the last time, in any way there is.
    fn started(&mut self) -> Vec<String> {
        let effects = self.home.take_effects();
        effects
            .iter()
            .filter_map(|e| match e {
                Effect::Launch(to) => Some(format!("{to:?}")),
                Effect::Call { call, .. } => {
                    let reads = ["/api/inputs", "/api/vpn", "/api/running", "/api/weather"];
                    let read = call.body.is_none() || reads.contains(&call.path.as_str());
                    (!read).then(|| format!("{} {:?}", call.path, call.body))
                }
                Effect::Action(name) => Some(name.clone()),
                _ => None,
            })
            .collect()
    }
    fn focus(&self) -> Position {
        self.home.nav.focus
    }
}

#[test]
fn the_pointer_and_the_arrows_hand_over() {
    let mut tv = Tv::new();
    tv.point(100, at(1, 0));
    tv.point(400, at(1, 2));
    assert_eq!(tv.focus(), at(1, 2), "the pointer takes the focus");
    tv.tap(Keycode::Left);
    assert_eq!(tv.focus(), at(1, 1), "the arrows go on from there");
    // A remote that trembles in the hand does not take it back.
    tv.point(700, at(1, 3));
    assert_eq!(tv.focus(), at(1, 1));
    tv.now += 2000;
    tv.point(100, at(1, 3));
    tv.point(400, at(1, 3));
    assert_eq!(tv.focus(), at(1, 3), "after a while it may");
    assert_eq!(tv.started(), [""; 0]);
    // A click opens what is under it, once.
    tv.button(true, at(1, 2));
    tv.now += 50;
    tv.button(false, at(1, 2));
    assert_eq!(tv.started().len(), 1);
    // Let go somewhere else: nothing.
    let mut tv = Tv::new();
    tv.button(true, at(1, 2));
    tv.now += 50;
    tv.button(false, at(1, 0));
    assert_eq!(tv.started(), [""; 0]);
}
#[test]
fn a_notch_of_the_wheel_is_one_step() {
    let mut tv = Tv::new();
    for col in 1..4 {
        tv.wheel(-1);
        assert_eq!(tv.focus(), at(1, col));
    }
    tv.wheel(1);
    assert_eq!(tv.focus(), at(1, 2));
    // In a menu it goes up and down, and OK is still one press.
    tv.home.run(Command::Customise, tv.now);
    let first = tv.home.menu.page().unwrap().index;
    tv.wheel(-1);
    assert_eq!(tv.home.menu.page().unwrap().index, first + 1);
    tv.tap(Keycode::AcBack);
    assert_eq!((tv.home.menu.depth(), tv.focus()), (0, at(1, 2)));
    assert_eq!(tv.started(), [""; 0]);
}
#[test]
fn a_held_press_shows_the_options_and_opens_nothing() {
    for pointer in [false, true] {
        let mut tv = Tv::new();
        let place = at(1, 1);
        tv.home.nav.focus = place;
        let press = |tv: &mut Tv, down| match pointer {
            true => tv.button(down, place),
            false => tv.key(Keycode::Return, down),
        };
        press(&mut tv, true);
        for _ in 0..5 {
            tv.wait(200);
        }
        assert_eq!(tv.home.menu.depth(), 1, "while it is still down");
        let row = tv.home.menu.page().unwrap().index;
        press(&mut tv, false);
        tv.wait(500);
        assert_eq!(tv.home.menu.depth(), 1);
        assert_eq!(tv.home.menu.page().unwrap().index, row);
        assert_eq!(tv.started(), [""; 0], "pointer {pointer}");
        tv.tap(Keycode::AcBack);
        assert_eq!((tv.home.menu.depth(), tv.focus()), (0, place));
    }
}
#[test]
fn a_doubled_press_opens_an_app_once() {
    let mut tv = Tv::new();
    tv.tap(Keycode::Right);
    let presses = |tv: &mut Tv, n| {
        for _ in 0..n {
            tv.tap(Keycode::Return);
        }
        tv.started().len()
    };
    assert_eq!(presses(&mut tv, 3), 1);
    // Somebody who chose the wrong one gets the other at once.
    tv.tap(Keycode::Right);
    assert_eq!(presses(&mut tv, 2), 1);
    // The app was there and left again: the same one opens at once.
    tv.front(false);
    tv.front(true);
    tv.home.take_effects();
    assert_eq!(presses(&mut tv, 1), 1);
    // It could not be opened: another try is allowed, and so it is after some time.
    let id = tv.home.opening.clone().unwrap().0;
    tv.home.not_opened(&id, tv.now);
    assert_eq!(presses(&mut tv, 1), 1);
    tv.wait(4100);
    assert_eq!(presses(&mut tv, 1), 1);
    // A button of the toolbar, before the service has answered.
    let mut tv = Tv::new();
    for _ in 0..3 {
        tv.home.run(
            Command::Start("com.palm.app.settings".into(), serde_json::Value::Null),
            tv.now,
        );
    }
    assert_eq!(tv.started().len(), 1);
}
#[test]
fn an_input_and_airplay_give_the_place_back() {
    let snapshot = Simulator::default().snapshot().unwrap();
    // HDMI and Live TV are opened here. AirPlay comes over Home by itself.
    for (id, opened) in [
        ("example.box", true),
        ("__live", true),
        ("example.box", false),
    ] {
        let mut tv = Tv::with(Some(&snapshot));
        let dock = &tv.home.catalog().dock;
        let input = dock.iter().position(|c| c.id == id).unwrap();
        tv.home.nav.focus = at(1, input);
        if opened {
            tv.tap(Keycode::Return);
            assert_eq!(tv.started().len(), 1);
        }
        tv.front(false);
        // The keys belong to what is in front, and its picture may last for hours.
        for code in [
            Keycode::Return,
            Keycode::Right,
            Keycode::AcBack,
            Keycode::Num1,
        ] {
            tv.tap(code);
        }
        tv.wait(3 * 3_600_000);
        assert_eq!(tv.started(), [""; 0], "behind it");
        tv.front(true);
        tv.wait(3000);
        assert_eq!(tv.focus(), at(1, input));
        assert_eq!((tv.home.menu.depth(), tv.started()), (0, vec![]));
        assert!(tv.home.opening.is_none());
        tv.tap(Keycode::Right);
        assert_ne!(tv.focus(), at(1, input), "the remote works at once");
    }
}
#[test]
fn home_again_and_again_stays_on_the_dock() {
    let mut tv = Tv::new();
    tv.tap(Keycode::Right);
    tv.tap(Keycode::Down);
    assert!(tv.focus().row >= 2);
    for _ in 0..12 {
        tv.tap(Keycode::AcHome);
        assert_eq!((tv.focus().row, tv.home.menu.depth()), (1, 0));
    }
    tv.home.run(Command::Customise, tv.now);
    tv.tap(Keycode::AcHome);
    assert_eq!((tv.focus().row, tv.home.menu.depth()), (1, 0));
    // From another app: Home comes to the front, and the press is over with that.
    tv.front(false);
    tv.front(true);
    tv.tap(Keycode::AcHome);
    assert_eq!((tv.focus().row, tv.started()), (1, vec![]));
}
#[test]
fn a_tv_without_apps_or_service_can_be_left() {
    let empty = Snapshot::decode(
        br#"{"version":"1.10.0","apps":[],"config":{"options":{"liveTv":false}}}"#,
    );
    for (name, snapshot) in [("no apps", empty.as_ref().ok()), ("no service", None)] {
        let mut tv = Tv::with(snapshot);
        assert!(tv.home.catalog().dock.is_empty());
        assert_eq!(tv.focus().row, 0, "{name}: the buttons are there");
        let keys = [
            Keycode::Down,
            Keycode::Num1,
            Keycode::Num9,
            Keycode::Left,
            Keycode::Up,
        ];
        for code in keys {
            tv.tap(code);
        }
        assert_eq!(tv.started(), [""; 0], "{name}");
        // Customise is the last button. Until there are apps it leads to the other Homes,
        // and to what is known about the service.
        while tv.focus().col + 1 < tv.home.bar().len() {
            tv.tap(Keycode::Right);
        }
        tv.tap(Keycode::Return);
        let page = tv.home.menu.page().expect("a list");
        let labels: Vec<_> = page.items.iter().map(|i| i.label.as_str()).collect();
        let homes = ["LG Home", "Luma", "Home Chooser", "Status and copies"];
        assert_eq!(labels, homes, "{name}");
        assert_eq!(tv.started(), [""; 0], "{name}");
        tv.tap(Keycode::Return);
        let started = tv.started();
        assert_eq!(started.len(), 1, "{name}: {started:?}");
        assert!(
            started[0].contains("com.webos.app.home"),
            "{name}: {started:?}"
        );
    }
}

/// The TV from the simulator, with other settings.
fn tv_with(edit: impl Fn(&mut Snapshot)) -> Snapshot {
    let mut snapshot = Simulator::default().snapshot().unwrap();
    edit(&mut snapshot);
    snapshot
}
/// These buttons of the toolbar, by what they do.
fn bar(names: &[&str]) -> Option<Vec<Value>> {
    let button = |n: &&str| json!({"label": n, "icon": "grid", "action": n});
    Some(names.iter().map(button).collect())
}
impl Tv {
    /// Just started, with what was kept of the last time. The apps are still on their way.
    fn waiting(display: Display) -> Self {
        let mut home = Home::new(display, Store::open(None), Words::new("en-GB"));
        home.load(0, false);
        Self { home, now: 40 }
    }
    /// The answer of the service, or that there is none. By itself it opens nothing.
    fn answer(&mut self, snapshot: Option<&Snapshot>) {
        let effects = self.home.take_effects();
        let load = effects.iter().rev().find_map(|e| match e {
            Effect::Load(seq) => Some(*seq),
            _ => None,
        });
        let open = self.open();
        let good = self
            .home
            .receive(load.expect("a request"), self.now, snapshot);
        assert_eq!(good, snapshot.is_some_and(|s| !s.apps.is_empty()));
        assert!(self.home.opening.is_none());
        assert_eq!(self.open(), open);
        let effects = self.home.take_effects();
        let starts = |e: &&Effect| match e {
            Effect::Launch(_) | Effect::Action(_) => true,
            Effect::Call { call, .. } => call.body.is_some(),
            _ => false,
        };
        assert_eq!(effects.iter().find(starts), None);
    }
    /// The service is asked again, as after coming back or a lost connection.
    fn again(&mut self, snapshot: &Snapshot) {
        self.home.load(self.now, false);
        self.answer(Some(snapshot));
    }
    /// The menu and Find, as far as they are open.
    fn open(&self) -> (Option<String>, bool) {
        let title = self.home.menu.page().map(|p| p.title.clone());
        (title, self.home.find.is_some())
    }
    /// What OK would act on.
    fn on(&self) -> String {
        let at = self.focus();
        match at.row {
            0 => self.home.bar()[at.col].label.clone(),
            1 => self.home.catalog().dock[at.col].id.clone(),
            row => format!("grid {row}.{}", at.col),
        }
    }
    /// All that one press of OK causes.
    fn ok(&mut self) -> (Vec<String>, Option<String>, bool) {
        self.home.take_effects();
        self.tap(Keycode::Return);
        let (title, find) = self.open();
        let effects = self.home.take_effects();
        let asked = effects.iter().filter_map(|e| match e {
            Effect::Call { call, .. } => Some(format!("{} {:?}", call.path, call.body)),
            Effect::Launch(to) => Some(format!("{to:?}")),
            Effect::Action(name) => Some(name.clone()),
            _ => None,
        });
        (asked.collect(), title, find)
    }
}

#[test]
fn a_button_chosen_before_the_first_apps_is_still_the_one_ok_presses() {
    let snapshot = tv_with(|_| ());
    let count = Tv::new().home.bar().len();
    // Soon after the first picture, long after it, and when only a later try is answered.
    for (wait, failed) in [(20, 0), (3000, 0), (900, 1), (900, 5)] {
        for col in 0..count {
            let mut tv = Tv::waiting(Display::default());
            for _ in 0..failed {
                tv.answer(None);
                tv.wait(4000);
            }
            for _ in 0..col.max(1) {
                tv.tap(Keycode::Right);
            }
            if col == 0 {
                tv.tap(Keycode::Left); // the first one can be chosen too
            }
            let chosen = tv.on();
            tv.wait(wait);
            tv.answer(Some(&snapshot));
            assert_eq!((tv.focus(), tv.on()), (at(0, col), chosen));
            // As on a Home that had its apps all along, and a second OK repeats nothing.
            let mut usual = Tv::new();
            usual.home.nav.focus = at(0, col);
            let wanted = usual.ok();
            let made = tv.ok();
            assert_eq!(made, wanted, "button {col}");
            assert!(made.0.len() + usize::from(made.1.is_some()) + usize::from(made.2) == 1);
            tv.wait(300);
            assert_eq!(tv.started(), [""; 0]);
        }
    }
}
#[test]
fn whoever_chose_nothing_starts_on_the_dock() {
    let snapshot = tv_with(|_| ());
    for wait in [20, 3000] {
        // These keys lead nowhere while there are no apps.
        for keys in [&[][..], &[Keycode::Left, Keycode::Down, Keycode::Up]] {
            let mut tv = Tv::waiting(Display::default());
            for &code in keys {
                tv.tap(code);
            }
            tv.wait(wait);
            tv.answer(Some(&snapshot));
            assert_eq!(tv.focus(), at(1, 0));
        }
    }
    // A TV that has no apps at first, and an answer that never came.
    let mut tv = Tv::waiting(Display::default());
    tv.answer(Some(&tv_with(|s| s.apps.clear())));
    tv.wait(4000);
    tv.answer(None);
    tv.wait(4000);
    tv.answer(Some(&snapshot));
    assert_eq!(tv.focus(), at(1, 0));
}
#[test]
fn every_way_to_choose_a_button_counts_before_the_first_apps() {
    let snapshot = tv_with(|_| ());
    let point = |tv: &mut Tv, col| {
        tv.now += 2000;
        tv.point(100, at(0, col));
        tv.point(400, at(0, col));
    };
    let phone = |tv: &mut Tv, action: &str| {
        let now = tv.now;
        tv.home.phone_event(&json!({ "action": action }), now);
    };
    type Way<'a> = (&'a str, usize, &'a dyn Fn(&mut Tv));
    let ways: [Way; 6] = [
        ("pointer", 2, &|tv| point(tv, 2)),
        ("pointer on the first", 0, &|tv| point(tv, 0)),
        ("wheel", 1, &|tv| tv.wheel(-1)),
        ("phone", 1, &|tv| phone(tv, "right")),
        ("click", 5, &|tv| {
            tv.button(true, at(0, 5));
            tv.button(false, at(0, 5));
            assert!(tv.home.menu.depth() > 0);
            tv.tap(Keycode::AcBack);
        }),
        ("hidden", 1, &|tv| {
            tv.tap(Keycode::Right);
            tv.home.load(tv.now, false);
            // Another app comes to the front and the answer arrives behind it.
            let (timestamp, window_id, win_event) = (0, 0, WindowEvent::FocusLost);
            let e = Event::Window {
                timestamp,
                window_id,
                win_event,
            };
            tv.send(&e, None);
        }),
    ];
    for (name, col, way) in ways {
        let mut tv = Tv::waiting(Display::default());
        way(&mut tv);
        assert_eq!(tv.focus(), at(0, col), "{name}");
        tv.home.load(tv.now, false);
        tv.answer(Some(&snapshot));
        assert_eq!(tv.focus(), at(0, col), "{name}");
        tv.wait(700);
        assert_eq!(tv.started(), [""; 0], "{name}");
        if name == "hidden" {
            tv.front(true);
            tv.answer(Some(&snapshot));
            assert_eq!(tv.focus(), at(0, col), "back again");
            assert_eq!(tv.started(), [""; 0]);
        }
    }
}
#[test]
fn a_press_during_a_refresh_acts_once_or_not_at_all() {
    let all = ["switch", "find", "quick", "poweroff"];
    let settings = |names: &[&str]| tv_with(|s| s.config.topbar = bar(names));
    let first = Tv::with(Some(&settings(&all)));
    let shown = first.home.startup.display.clone();
    let press = |tv: &mut Tv, pointer, down, place| match pointer {
        true => tv.button(down, place),
        false => tv.key(Keycode::Return, down),
    };
    for pointer in [false, true] {
        // (the new toolbar, what has the focus then, what the release does)
        let cases: [(&[&str], &str, bool); 5] = [
            (&all, "Quick settings", true),
            (&["switch", "find", "quick"], "Quick settings", true),
            (&["quick", "find", "switch"], "Quick settings", false),
            (&["switch", "find", "poweroff"], "Power off", false),
            (&["find", "lghome", "poweroff"], "lghome", false),
        ];
        for (names, then, acts) in cases {
            let mut tv = Tv::with(Some(&settings(&all)));
            tv.home.nav.focus = at(0, 2);
            press(&mut tv, pointer, true, at(0, 2));
            tv.now += 60;
            tv.again(&settings(names));
            assert_eq!(tv.on(), then, "{names:?}");
            assert_eq!(tv.home.nav.holding(), acts, "{names:?}");
            let place = tv.focus();
            tv.now += 60;
            press(&mut tv, pointer, false, place);
            let made = tv.started();
            assert_eq!(made.len(), usize::from(acts), "{names:?}: {made:?}");
            assert!(made.iter().all(|m| m.starts_with("/api/quick")));
            // Held on: no options of what is there now either.
            tv.wait(1000);
            assert_eq!((tv.home.menu.depth(), tv.started()), (0, vec![]));
        }
        // An app of the dock that was kept, while the first answer arrives.
        let ids: Vec<_> = shown.catalog.dock.iter().map(|c| c.id.clone()).collect();
        for turned in [false, true] {
            let mut tv = Tv::waiting(shown.clone());
            press(&mut tv, pointer, true, at(1, 0));
            tv.now += 60;
            tv.answer(Some(&tv_with(|s| {
                s.config.dock = ids.clone();
                if turned {
                    s.config.dock.reverse();
                }
            })));
            assert_eq!(tv.on(), ids[0]);
            tv.now += 60;
            let place = tv.focus();
            press(&mut tv, pointer, false, place);
            assert_eq!(tv.started().len(), usize::from(!turned));
        }
    }
    // Held for its options: they are those of the button that is still there.
    let mut tv = Tv::with(Some(&settings(&all)));
    tv.home.nav.focus = at(0, 2);
    tv.key(Keycode::Return, true);
    tv.now += 300;
    tv.again(&settings(&all));
    tv.wait(400);
    assert_eq!(tv.open().0.as_deref(), Some("Quick settings"));
    // A preview from a paired device appears over what is held: that press is over.
    let mut tv = Tv::with(Some(&settings(&all)));
    tv.home.listen(true, tv.now);
    let effects = tv.home.take_effects();
    let token = effects.iter().find_map(|e| match e {
        Effect::Call { token, call } if call.path == "/api/native/wait" => Some(*token),
        _ => None,
    });
    tv.key(Keycode::Return, true);
    let config = serde_json::to_value(tv.home.config()).unwrap();
    let preview = json!({"preview": config, "keys": []});
    tv.home.answer(token.unwrap(), Some(&preview), tv.now);
    assert!(tv.home.trying());
    tv.now += 60;
    tv.key(Keycode::Return, false);
    assert_eq!(tv.started(), [""; 0]);
}
#[test]
fn the_app_in_focus_is_followed_from_what_was_shown() {
    let ids = |tv: &Tv| -> Vec<String> {
        let dock = &tv.home.catalog().dock;
        dock.iter().map(|c| c.id.clone()).collect()
    };
    let before = Tv::new();
    let old = ids(&before);
    let shown = before.home.startup.display.clone();
    let turned = tv_with(|s| s.config.dock = old.iter().rev().cloned().collect());
    // A start with a kept dock, and Home when the service answers again.
    for start in [true, false] {
        let mut tv = if start {
            Tv::waiting(shown.clone())
        } else {
            Tv::new()
        };
        tv.tap(Keycode::Right);
        let chosen = tv.on();
        assert_eq!(chosen, old[1]);
        if start {
            tv.answer(Some(&turned));
        } else {
            tv.again(&turned);
        }
        assert_ne!(ids(&tv), old);
        assert_eq!(tv.on(), chosen, "start {start}");
        let made = tv.ok();
        assert_eq!(made.0.len(), 1);
        let mut usual = Tv::with(Some(&turned));
        usual.home.nav.focus = tv.focus();
        assert_eq!(made, usual.ok());
    }
    // The first app has left the dock. Nobody chose it, so the grid stays closed.
    let less = tv_with(|s| s.config.dock = old[1..].to_vec());
    let mut tv = Tv::waiting(shown);
    tv.answer(Some(&less));
    assert_eq!((tv.focus(), tv.on()), (at(1, 0), old[1].clone()));
}
#[test]
fn the_same_button_twice_keeps_its_place() {
    let twice = tv_with(|s| s.config.topbar = bar(&["inputs", "find", "inputs", "lghome"]));
    let mut tv = Tv::with(Some(&twice));
    tv.home.nav.focus = at(0, 2);
    tv.again(&twice);
    assert_eq!(tv.focus(), at(0, 2));
}
#[test]
fn removing_a_button_removes_the_one_that_was_asked_about() {
    let settings = |names: &[&str]| tv_with(|s| s.config.topbar = bar(names));
    for (names, left) in [
        (&["find", "quick", "lghome"][..], &["find", "lghome"][..]),
        (&["find", "lghome"], &["find", "lghome"]),
    ] {
        let mut tv = Tv::with(Some(&settings(&["inputs", "find", "quick", "lghome"])));
        assert!(tv.home.button_menu(2));
        // Changed on a paired device while the question is on the screen.
        tv.again(&settings(names));
        tv.tap(Keycode::Return);
        assert_eq!(tv.home.config().topbar, bar(left));
        let gone = names.len() == left.len();
        assert_eq!(tv.home.toast().is_some(), gone);
    }
}
/// The picture itself: what is drawn as focused is what OK acts on.
#[test]
fn the_focus_is_drawn_where_it_is_after_the_first_apps() {
    // Without a screen, and outside the main thread.
    assert!(sdl2::hint::set("SDL_VIDEODRIVER", "dummy"));
    let sdl = sdl2::init().unwrap();
    let window = sdl.video().unwrap().window("test", 1920, 1080);
    let canvas = { window }.hidden().build().unwrap().into_canvas();
    let canvas = canvas.software().build().unwrap();
    let creator = canvas.texture_creator();
    let mut painter = Painter::new(canvas, &creator).unwrap();
    let snapshot = tv_with(|s| s.config.theme = json!({"id": "classic"}));
    for (right, part) in [(4, "bar, focus"), (0, "dock, focus")] {
        let mut tv = Tv::waiting(Display::default());
        tv.home.adopt_theme(&snapshot.config.theme);
        let mut scene = Scene::new(tv.home.design());
        let mut motion = Motion::on(scene.track(0), 1., tv.focus(), true);
        let mut drawn = |tv: &Tv, now| {
            scene.set_bar(&tv.home.bar(), tv.home.words);
            motion.change(tv.focus(), now);
            painter.texts = Some(vec![]);
            painter.begin();
            let clock = Clock::read(Local::sample(), tv.home.config(), None, 0, &tv.home.words);
            let frame = motion.frame(now);
            scene
                .draw(&mut painter, tv.home.catalog(), frame, &clock)
                .unwrap();
            let seen = painter.texts.take().unwrap();
            let focused = seen.into_iter().filter(|s| s.part.ends_with("focus"));
            focused.map(|s| (s.part, s.text)).collect::<Vec<_>>()
        };
        for _ in 0..right {
            tv.tap(Keycode::Right);
        }
        let label = tv.home.bar()[right].label.clone();
        assert_eq!(drawn(&tv, 1000), [("bar, focus", label.clone())]);
        tv.answer(Some(&snapshot));
        let label = match right {
            0 => tv.home.catalog().dock[0].label.clone(),
            _ => label,
        };
        assert_eq!(drawn(&tv, 2000), [(part, label)]);
    }
}
