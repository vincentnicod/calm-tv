//! Home driven by remote events on a synthetic clock. Effects are only collected.
use calm_home::{
    dashboard::{Do, Widget},
    home::{Command, Effect, Home},
    navigation::Position,
    simulator::Simulator,
    startup::Display,
    store::Store,
    words::Words,
};
use sdl2::{
    event::{Event, WindowEvent},
    keyboard::{Keycode, Mod},
};
use serde_json::{Value, json};

struct Remote {
    home: Home,
    now: u64,
}
fn press(code: Keycode, down: bool) -> Event {
    let (timestamp, window_id, keycode, scancode, keymod, repeat) =
        (0, 0, Some(code), None, Mod::NOMOD, false);
    if down {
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
    }
}
impl Remote {
    fn new() -> Self {
        Self::with(|_| ())
    }
    fn with(edit: impl Fn(&mut calm_home::profile::Snapshot)) -> Self {
        let mut snapshot = Simulator::default().snapshot().unwrap();
        snapshot.config.theme = serde_json::json!({"id": "classic"});
        edit(&mut snapshot);
        let mut home = Home::new(Display::default(), Store::open(None), Words::new("en-GB"));
        let seq = home.startup.refresh(0, false).unwrap();
        assert!(home.receive(seq, 1, Some(&snapshot)));
        Self { home, now: 1000 }
    }
    /// All but the first look at the inputs and the VPN, and notes to itself.
    fn effects(&mut self) -> Vec<Effect> {
        let mut all = self.home.take_effects();
        all.retain(|e| match e {
            Effect::Call { call, .. } => !matches!(call.path.as_str(), "/api/inputs" | "/api/vpn"),
            Effect::Remember(_) => false,
            _ => true,
        });
        all
    }
    fn key(&mut self, code: Keycode) -> &mut Self {
        self.hold(code, 40)
    }
    fn hold(&mut self, code: Keycode, ms: u64) -> &mut Self {
        self.home.event(&press(code, true), self.now, None, None);
        self.now += ms;
        self.home.tick(self.now);
        self.home.event(&press(code, false), self.now, None, None);
        self.now += 100;
        self
    }
    fn keys(&mut self, text: &str) -> &mut Self {
        for word in text.split_whitespace() {
            match word {
                "ok" => {
                    self.key(Keycode::Return);
                }
                "hold" => {
                    self.hold(Keycode::Return, 700);
                }
                "back" => {
                    self.key(Keycode::Backspace);
                }
                "wait" => {
                    self.now += 400;
                    self.home.tick(self.now);
                }
                name => {
                    self.key(Keycode::from_name(name).unwrap());
                }
            }
        }
        self
    }
    fn title(&self) -> &str {
        self.home.menu.page().map_or("", |p| p.title.as_str())
    }
    fn row(&self) -> &str {
        self.home.menu.focused().map_or("", |i| i.label.as_str())
    }
    /// Move to the row with this label.
    fn find(&mut self, label: &str) -> &mut Self {
        let page = self.home.menu.page().expect("a menu");
        let index = page
            .items
            .iter()
            .position(|i| i.label == label)
            .unwrap_or_else(|| panic!("no row {label} in {:?}", page.items));
        while self.home.menu.page().unwrap().index < index {
            self.key(Keycode::Down);
        }
        while self.home.menu.page().unwrap().index > index {
            self.key(Keycode::Up);
        }
        self
    }
    fn customise(&mut self) -> &mut Self {
        self.keys("Up");
        while self.home.nav.focus.col + 1 < self.home.bar().len() {
            self.key(Keycode::Right);
        }
        self.keys("ok");
        assert_eq!(self.title(), "Customise");
        self
    }
}

#[test]
fn the_first_inventory_puts_the_focus_on_the_dock() {
    let r = Remote::new();
    assert_eq!(r.home.nav.focus, Position { row: 1, col: 0 });
    // Also after a design, own buttons or anything else that is there before the apps.
    let snapshot = Simulator::default().snapshot().unwrap();
    for theme in ["classic", "lin", "aurore", "verre"] {
        let mut home = Home::new(Display::default(), Store::open(None), Words::new("en-GB"));
        for _ in 0..2 {
            home.adopt_theme(&serde_json::json!({"id": theme}));
            assert_eq!(home.nav.focus.row, 0, "nowhere else to go");
        }
        let seq = home.startup.refresh(0, false).unwrap();
        home.receive(seq, 1, Some(&snapshot));
        assert_eq!(home.nav.focus, Position { row: 1, col: 0 }, "{theme}");
    }
}
#[test]
fn a_design_is_tried_kept_and_reverted() {
    let mut r = Remote::new();
    r.customise().keys("ok");
    assert_eq!((r.title(), r.row()), ("Style", "Paysage"));
    r.find("Lin");
    // Passing quickly over other designs never loads them.
    assert_eq!(r.home.choice().id, "classic");
    r.keys("wait");
    assert_eq!(r.home.choice().id, "lin");
    assert!(r.effects().is_empty(), "a preview is not a setting");
    r.keys("back");
    assert_eq!(
        (r.title(), r.home.choice().id.as_str()),
        ("Customise", "classic")
    );
    r.keys("ok").find("Lin").keys("wait ok");
    assert_eq!((r.title(), r.home.choice().id.as_str()), ("", "lin"));
    assert_eq!(r.home.catalog().dock.len(), 4);
    let effects = r.effects();
    assert!(
        matches!(&effects[..], [Effect::Save(c)] if c.theme["id"] == "lin" && c.theme["prev"]["id"] == "classic"),
        "{effects:?}"
    );
    // The last row goes back to the design before this one.
    r.keys("ok ok").find("Paysage");
    let last = r.home.menu.page().unwrap().items.len() - 1;
    while r.home.menu.page().unwrap().index < last {
        r.key(Keycode::Down);
    }
    r.keys("ok");
    assert_eq!(r.home.choice().id, "classic");
    assert_eq!(r.home.catalog().dock.len(), 5);
}
#[test]
fn choosing_the_same_design_saves_nothing() {
    let mut r = Remote::new();
    r.customise().keys("ok ok");
    assert_eq!(r.title(), "");
    assert!(r.effects().is_empty());
}
#[test]
fn leaving_or_pressing_home_drops_a_preview() {
    for by_key in [true, false] {
        let mut r = Remote::new();
        r.customise().keys("ok").find("Aurore").keys("wait");
        assert_eq!(r.home.choice().id, "aurore");
        if by_key {
            r.key(Keycode::Home);
        } else {
            let window = |win_event| Event::Window {
                timestamp: 0,
                window_id: 0,
                win_event,
            };
            r.home
                .event(&window(WindowEvent::FocusLost), r.now, None, None);
            r.home
                .event(&window(WindowEvent::FocusGained), r.now + 5, None, None);
        }
        assert_eq!((r.title(), r.home.choice().id.as_str()), ("", "classic"));
    }
}
fn easier(r: &Remote) -> [bool; 3] {
    let e = r.home.easier();
    [e.contrast, e.focus, e.text]
}
#[test]
fn easier_to_see_is_tried_kept_cancelled_and_reset() {
    let mut r = Remote::new();
    let before = serde_json::to_value(r.home.profile()).unwrap();
    r.customise().find("Easier to see").keys("ok");
    assert_eq!((r.title(), r.row()), ("Easier to see", "Normal contrast"));
    // One app in focus and others beside it, whatever button opened the list
    assert_eq!(r.home.shown_focus(), Position { row: 1, col: 0 });
    r.find("Larger text");
    assert_eq!(easier(&r), [false; 3], "passing over a row changes nothing");
    r.keys("wait");
    assert_eq!(easier(&r), [false, false, true]);
    r.find("Clearer selection").keys("wait");
    assert_eq!(easier(&r), [false, true, false], "one is tried at a time");
    r.keys("back");
    assert_eq!((r.title(), easier(&r)), ("Customise", [false; 3]));
    assert_eq!(r.home.shown_focus(), r.home.nav.focus);
    assert!(r.effects().is_empty(), "a preview is not a setting");
    same(
        &serde_json::to_value(r.home.profile()).unwrap(),
        &before,
        "cancelled",
    );

    r.keys("ok").find("Stronger contrast").keys("ok");
    r.find("Larger text").keys("ok");
    assert_eq!(r.title(), "Easier to see", "open for the next choice");
    assert_eq!(easier(&r), [true, false, true]);
    let kept = json!({"contrast": "strong", "text": "large"});
    assert_eq!(r.home.profile().config.extra["easier"], kept);
    assert_eq!(r.home.choice().id, "classic");
    assert_eq!(r.home.profile().config.theme, before["config"]["theme"]);
    // What is on is ticked and named in the list before it
    r.find("Normal contrast").keys("wait");
    assert_eq!(easier(&r), [false, false, true]);
    r.keys("back");
    assert_eq!(easier(&r), [true, false, true]);
    assert_eq!(r.home.menu.focused().unwrap().detail, "Contrast · Text");
    // Another design keeps them
    r.home.run(Command::SetStyle("lin".into()), r.now);
    r.key(Keycode::Home);
    assert_eq!(
        (r.home.choice().id.as_str(), easier(&r)),
        ("lin", [true, false, true])
    );

    r.customise().find("Easier to see").keys("ok");
    r.find("Set all back to normal").keys("wait");
    assert_eq!(easier(&r), [false; 3]);
    r.keys("ok back");
    assert_eq!(easier(&r), [false; 3]);
    assert!(!r.home.profile().config.extra.contains_key("easier"));
}
#[test]
fn leaving_drops_what_is_tried_to_see_easier() {
    let mut r = Remote::new();
    r.customise().find("Easier to see").keys("ok");
    r.find("Stronger contrast").keys("wait");
    assert_eq!(easier(&r), [true, false, false]);
    r.key(Keycode::Home);
    assert_eq!((r.title(), easier(&r)), ("", [false; 3]));
}
#[test]
fn a_damaged_or_newer_choice_reads_as_normal() {
    for (value, wanted) in [
        (Value::Null, [false; 3]),
        (json!("strong"), [false; 3]),
        (json!(["strong"]), [false; 3]),
        (
            json!({"contrast": true, "focus": 1, "text": {}}),
            [false; 3],
        ),
        (
            json!({"contrast": "extreme", "text": "large"}),
            [false, false, true],
        ),
    ] {
        let mut r = Remote::with(|s| {
            s.config.extra.insert("easier".into(), value.clone());
        });
        assert_eq!(easier(&r), wanted, "{value}");
        // It can be used, and mended, from there
        r.customise().find("Easier to see").keys("ok");
        r.find("Clearer selection").keys("ok");
        assert_eq!(easier(&r), [false, true, wanted[2]], "{value}");
    }
}
#[test]
fn a_held_ok_neither_repeats_nor_falls_through_a_menu() {
    let mut r = Remote::new();
    r.keys("Up").key(Keycode::Left);
    while r.home.nav.focus.col + 1 < r.home.bar().len() {
        r.key(Keycode::Right);
    }
    let down = press(Keycode::Return, true);
    r.home.event(&down, r.now, None, None);
    r.home
        .event(&press(Keycode::Return, false), r.now + 30, None, None);
    assert_eq!(r.title(), "Customise");
    // The TV can repeat OK without marking it. Only the first press counts.
    r.now += 100;
    for i in 0..20 {
        r.home.event(&down, r.now + i * 90, None, None);
    }
    assert_eq!(r.title(), "Style");
    assert_eq!(r.home.menu.depth(), 2);
}

/// Focus a card and hold OK on it.
fn options(r: &mut Remote, id: &str) {
    let c = r.home.catalog();
    let at = match c.dock.iter().position(|c| c.id == id) {
        Some(col) => Position { row: 1, col },
        None => {
            let i = c.grid.iter().position(|c| c.id == id).expect("a card");
            let n = r.home.design().int("grid.cols") as usize;
            Position {
                row: 2 + i / n,
                col: i % n,
            }
        }
    };
    r.home.nav.focus = at;
    r.keys("hold");
    assert_eq!(r.home.menu.depth(), 1, "options of {id}");
}
fn labels(r: &Remote) -> Vec<&str> {
    let page = r.home.menu.page().expect("a menu");
    page.items.iter().map(|i| i.label.as_str()).collect()
}
fn dock(r: &Remote) -> Vec<&str> {
    let dock = &r.home.catalog().dock;
    dock.iter().map(|c| c.id.as_str()).collect()
}
/// The one request made since the last look.
fn asked(r: &mut Remote) -> (u64, calm_home::service::Call) {
    let calls: Vec<_> = r
        .effects()
        .into_iter()
        .filter_map(|e| match e {
            Effect::Call { token, call } => Some((token, call)),
            _ => None,
        })
        .collect();
    assert_eq!(calls.len(), 1, "{calls:?}");
    calls.into_iter().next().unwrap()
}

#[test]
fn an_app_in_the_open_grid_starts() {
    let mut r = Remote::new();
    r.keys("Down ok");
    let id = r.home.catalog().grid[0].id.clone();
    assert_eq!(
        r.effects(),
        [Effect::Launch(calm_home::simulator::Destination::App(id))]
    );
}
#[test]
fn holding_ok_moves_and_replaces_dock_apps() {
    let mut r = Remote::new();
    let first = [
        "youtube.leanback.v4",
        "example.cable",
        "example.box",
        "__live",
        "example.stream",
    ];
    assert_eq!(dock(&r), first);
    options(&mut r, "youtube.leanback.v4");
    assert_eq!(
        labels(&r),
        [
            "Open",
            "Move right in dock",
            "Remove from dock",
            "Icon and name...",
            "Hide app"
        ]
    );
    r.find("Move right in dock").keys("ok");
    assert_eq!(dock(&r)[..2], ["example.cable", "youtube.leanback.v4"]);
    assert_eq!(
        r.home.nav.focus,
        Position { row: 1, col: 1 },
        "the focus follows"
    );
    options(&mut r, "youtube.leanback.v4");
    r.find("Move left in dock").keys("ok");
    assert_eq!(dock(&r), first);
    // A full dock asks which app to give up, a free place does not.
    options(&mut r, "example.news");
    r.find("Add to dock...").keys("ok");
    assert_eq!(r.title(), "Replace which app?");
    r.find("Stream TV").keys("ok");
    assert_eq!(dock(&r)[1], "example.news");
    options(&mut r, "example.news");
    r.find("Remove from dock").keys("ok");
    assert_eq!(dock(&r).len(), 4);
    options(&mut r, "example.music");
    r.find("Add to dock").keys("ok");
    assert_eq!(dock(&r)[4], "example.music");
    let saves = r.effects();
    assert!(saves.len() == 5 && saves.iter().all(|e| matches!(e, Effect::Save(_))));
}
#[test]
fn icons_names_and_hidden_apps() {
    let mut r = Remote::new();
    options(&mut r, "example.news");
    r.find("Icon and name...").keys("ok");
    assert_eq!(r.title(), "Icon and name");
    r.find("Films").keys("ok");
    let card = r.home.catalog().find("example.news").unwrap();
    assert_eq!(
        (card.label.as_str(), card.glyph.as_str()),
        ("Films", "film")
    );
    options(&mut r, "example.news");
    r.find("Icon and name...").keys("ok ok");
    let card = r.home.catalog().find("example.news").unwrap();
    assert_eq!((card.label.as_str(), card.glyph.as_str()), ("News", ""));
    options(&mut r, "__live");
    assert!(!labels(&r).contains(&"Icon and name..."));
    r.find("Hide app").keys("ok");
    options(&mut r, "youtube.leanback.v4");
    r.find("Hide app").keys("ok");
    assert_eq!(dock(&r).len(), 3);
    r.customise().find("Hidden apps").keys("ok");
    assert_eq!(labels(&r), ["Hidden", "Live TV", "YouTube"]);
    r.find("YouTube").keys("ok");
    assert!(r.home.catalog().find("youtube.leanback.v4").is_some());
    assert!(r.home.catalog().find("__live").is_none());
}
#[test]
fn uninstalling_is_confirmed_and_protected() {
    let removable = |id: &'static str| {
        Remote::with(move |s| {
            let app = s.apps.iter_mut().find(|a| a.id == "example.news").unwrap();
            app.removable = Some(true);
            app.id = id.into();
        })
    };
    // Ours, the Homebrew Channel and an app the TV keeps never get the row.
    for id in ["org.webosbrew.hbchannel", "com.calmtv.manager"] {
        let mut r = removable(id);
        options(&mut r, id);
        assert!(!labels(&r).contains(&"Uninstall..."), "{id}");
    }
    let mut r = removable("example.news");
    options(&mut r, "example.music");
    assert!(!labels(&r).contains(&"Uninstall..."));
    r.keys("back");
    options(&mut r, "example.news");
    r.find("Uninstall...").keys("ok");
    assert_eq!((r.title(), r.row()), ("Uninstall this app?", "Cancel"));
    // A second OK cancels.
    r.keys("ok");
    assert_eq!(r.title(), "");
    assert!(r.effects().is_empty());
    for (reply, gone, text) in [
        (
            Some(serde_json::json!({"error": "refused"})),
            false,
            "Could not uninstall News",
        ),
        (None, false, "Could not uninstall News"),
        (
            Some(serde_json::json!({"returnValue": true})),
            true,
            "Uninstalled: News",
        ),
    ] {
        options(&mut r, "example.news");
        r.find("Uninstall...")
            .keys("ok")
            .find("Yes, uninstall")
            .keys("ok");
        assert_eq!(r.home.toast(), Some("Uninstalling... News"));
        let (token, call) = asked(&mut r);
        assert_eq!(call, calm_home::service::Call::uninstall("example.news"));
        let now = r.now;
        assert!(r.home.answer(token, reply.as_ref(), now));
        assert!(
            !r.home.answer(token, reply.as_ref(), now),
            "a token counts once"
        );
        assert_eq!(r.home.toast(), Some(text));
        assert_eq!(r.home.catalog().find("example.news").is_none(), gone);
    }
}
#[test]
fn a_request_without_an_answer_ends() {
    let mut r = Remote::with(|s| s.apps[6].removable = Some(true));
    options(&mut r, "example.news");
    r.find("Uninstall...")
        .keys("ok")
        .find("Yes, uninstall")
        .keys("ok");
    let (token, _) = asked(&mut r);
    r.now += 25_000;
    let now = r.now;
    assert!(r.home.tick(now));
    assert_eq!(r.home.toast(), Some("Could not uninstall News"));
    assert!(!r.home.answer(token, None, now), "too late");
}
#[test]
fn a_new_inventory_keeps_settings_changed_here() {
    let mut r = Remote::new();
    options(&mut r, "example.cable");
    r.find("Remove from dock").keys("ok");
    let mut fresh = Simulator::default().snapshot().unwrap();
    fresh.config.options["liveTv"] = false.into();
    let seq = r.home.startup.refresh(r.now, false).unwrap();
    let now = r.now + 5;
    assert!(r.home.receive(seq, now, Some(&fresh)));
    assert_eq!(
        dock(&r),
        ["youtube.leanback.v4", "example.box", "example.stream"],
        "the dock is ours, Live TV is the service's option"
    );
}
#[test]
fn order_and_reset() {
    let mut r = Remote::with(|s| {
        s.config.extra.insert("future".into(), 7.into());
        s.config.extra.insert("clock".into(), "12".into());
    });
    r.customise().find("App order").keys("ok");
    assert_eq!(r.home.config().sort.as_deref(), Some("alpha"));
    r.customise().find("App order");
    assert_eq!(r.home.menu.focused().unwrap().detail, "A to Z");
    // A second OK is on Cancel.
    let before = r.home.config().clone();
    r.find("Reset customisation").keys("ok");
    assert_eq!(r.home.menu.page().unwrap().title, "Reset customisation?");
    r.keys("ok");
    assert_eq!((r.home.config(), r.home.menu.depth()), (&before, 0));
    r.customise().find("Reset customisation").keys("ok");
    r.find("Yes, reset").keys("ok");
    let c = r.home.config();
    assert!(c.dock.is_empty() && c.hidden.is_empty() && c.tiles.is_empty());
    assert!(c.sort.is_none() && !c.extra.contains_key("clock"));
    assert_eq!(
        (c.extra["future"].as_i64(), c.theme["id"].as_str()),
        (Some(7), Some("classic"))
    );
    assert!(r.home.catalog().find("example.hidden").is_some());
}
#[test]
fn options_wait_for_the_service() {
    let seen = Remote::new();
    let mut r = Remote {
        home: Home::new(
            Display {
                catalog: seen.home.catalog().clone(),
                ..Display::default()
            },
            Store::open(None),
            Words::new("en-GB"),
        ),
        now: 1000,
    };
    r.keys("hold");
    assert_eq!(r.home.menu.depth(), 0);
    assert_eq!(r.home.toast(), Some("Helper not reachable, retrying..."));
}
#[test]
fn number_and_colour_keys_open_dock_apps() {
    use calm_home::simulator::Destination::{App, Hdmi};
    let mut r = Remote::new();
    r.key(Keycode::Num2);
    assert_eq!(r.effects(), [Effect::Launch(App("example.cable".into()))]);
    assert_eq!(r.home.nav.focus, Position { row: 1, col: 1 });
    // Yellow is the third.
    r.key(Keycode::F3);
    assert_eq!(r.effects(), [Effect::Launch(Hdmi(3))]);
    for key in [Keycode::Num9, Keycode::Kp6, Keycode::F5] {
        r.key(key);
        assert!(r.effects().is_empty());
    }
    // A held key starts one app, and none starts behind a menu.
    let mut again = press(Keycode::Num1, true);
    if let Event::KeyDown { repeat, .. } = &mut again {
        *repeat = true;
    }
    r.home.event(&again, r.now, None, None);
    r.customise().key(Keycode::Num1);
    assert_eq!(r.title(), "Customise");
    assert!(r.effects().is_empty());
}
#[test]
fn visits_to_another_home_never_change_the_chosen_one() {
    let mut r = Remote::new();
    let mut sim = Simulator::default();
    for home in ["LG Home", "Luma", "Home Chooser"] {
        r.customise().find("Home").keys("ok").find(home).keys("ok");
        let (token, call) = asked(&mut r);
        assert_eq!(
            call.path, "/api/launch",
            "never the takeover of /api/lg-home"
        );
        let reply = sim.call(&call);
        let now = r.now;
        r.home.answer(token, reply.as_ref(), now);
        assert_eq!(r.home.toast(), None);
        assert_eq!(sim.chosen_home(), "com.calmtv.calm.native");
    }
    assert_eq!(sim.launches().len(), 3);
    // An app that cannot start says so once and is not tried again.
    r.customise()
        .find("Home")
        .keys("ok")
        .find("Luma")
        .keys("ok");
    let (token, _) = asked(&mut r);
    let now = r.now;
    r.home
        .answer(token, Some(&serde_json::json!({"returnValue":false})), now);
    assert_eq!(r.home.toast(), Some("Could not open Luma"));
    assert!(r.effects().is_empty());
}
#[test]
fn another_home_can_be_reached_without_the_service() {
    use calm_home::simulator::Destination::App;
    let mut home = Home::new(Display::default(), Store::open(None), Words::new("en-GB"));
    home.adopt_theme(&serde_json::json!({"id": "classic"}));
    let mut r = Remote { home, now: 1000 };
    r.home.nav.focus = Position {
        row: 0,
        col: r.home.bar().len() - 1,
    };
    r.keys("ok");
    assert_eq!((r.title(), r.row()), ("Home", "LG Home"));
    r.keys("ok");
    assert_eq!(
        r.effects(),
        [Effect::Launch(App("com.webos.app.home".into()))]
    );
}
#[test]
fn holding_ok_on_a_button_removes_it() {
    let mut r = Remote::new();
    r.keys("Up hold");
    assert_eq!((r.title(), r.row()), ("Switch", "Remove this button"));
    r.keys("ok");
    assert_eq!(r.home.bar()[0].label, "Find");
    // Customise always stays.
    r.home.nav.focus.col = r.home.bar().len() - 1;
    r.keys("hold");
    assert_eq!(r.title(), "");
}
#[test]
fn weather_is_asked_for_every_ten_minutes_and_dropped_with_the_city() {
    let mut r = Remote::with(|s| {
        s.config.extra.insert("weather".into(), "rome".into());
    });
    let (token, call) = asked(&mut r);
    assert_eq!(call.path, "/api/weather?city=rome");
    let sky = serde_json::json!({"city": "rome", "temp": -3, "code": 73});
    let now = r.now;
    r.home.answer(token, Some(&sky), now);
    assert_eq!(r.home.weather.as_ref().unwrap().temp, -3);
    let mut requests = 0;
    for _ in 0..180 {
        r.now += 10_000;
        let now = r.now;
        r.home.tick(now);
        for e in r.effects() {
            if let Effect::Call { token, .. } = e {
                requests += 1;
                r.home.answer(token, None, now);
            }
        }
    }
    assert_eq!(requests, 3, "half an hour offline");
    assert!(r.home.weather.is_some(), "the last reading stays");
    r.customise().find("Weather").keys("ok");
    assert!(r.home.weather.is_none());
}

/// The waiting phone request, and everything else that was asked.
fn requests(r: &mut Remote) -> (Vec<u64>, Vec<String>) {
    let (mut phone, mut other) = (vec![], vec![]);
    for e in r.effects() {
        match e {
            Effect::Call { token, call } if call.path == "/api/phone/wait" => phone.push(token),
            Effect::Call { call, .. } => {
                other.push(format!("{} {}", call.path, call.body.unwrap_or_default()));
            }
            Effect::Cancel(token) => other.push(format!("cancel {token}")),
            _ => (),
        }
    }
    (phone, other)
}
#[test]
fn a_paired_phone_moves_home_and_types_in_find() {
    use serde_json::json;
    let mut r = Remote::with(|s| s.phone_remote = true);
    let (phone, _) = requests(&mut r);
    let mut token = phone[0];
    // Every answer leads to the next request.
    let mut send = |r: &mut Remote, event: serde_json::Value| {
        r.now += 200;
        assert!(r.home.answer(token, Some(&event), r.now));
        let (phone, other) = requests(r);
        assert_eq!(phone.len(), 1, "after {event}");
        token = phone[0];
        other
    };
    let found = |id: &str| vec![format!("/api/launch {{\"fromFind\":true,\"id\":\"{id}\"}}")];
    assert!(send(&mut r, json!({})).is_empty());
    send(&mut r, json!({"action": "right"}));
    assert_eq!(r.home.nav.focus, Position { row: 1, col: 1 });
    assert_eq!(r.home.touched, r.now);
    assert_eq!(
        send(&mut r, json!({"action": "ok"})),
        found("example.cable")
    );
    // Live TV and settings are out of its reach, Find is not.
    send(&mut r, json!({"action": "right"}));
    send(&mut r, json!({"action": "right"}));
    assert!(send(&mut r, json!({"action": "ok"})).is_empty());
    send(&mut r, json!({"action": "up"}));
    r.home.nav.focus = Position { row: 0, col: 5 };
    assert!(send(&mut r, json!({"action": "ok"})).is_empty());
    assert_eq!(r.home.menu.depth(), 0);
    r.home.nav.focus = Position { row: 0, col: 1 };
    send(&mut r, json!({"action": "ok"}));
    assert!(r.home.find.is_some());
    send(
        &mut r,
        json!({"action": "find", "query": "news", "first": false}),
    );
    assert_eq!(r.home.find.as_ref().unwrap().found()[0].id, "example.news");
    assert_eq!(send(&mut r, json!({"action": "ok"})), found("example.news"));
    assert!(r.home.find.is_none());
    // A favourite must still be at that place of the dock.
    let favourite = |id: &str| json!({"action": "favourite", "index": 1, "id": id});
    assert_eq!(
        send(&mut r, favourite("youtube.leanback.v4")),
        found("youtube.leanback.v4")
    );
    assert!(send(&mut r, favourite("example.cable")).is_empty());
    // Not while a menu is open, or OK is down.
    r.home.nav.focus = Position { row: 1, col: 0 };
    r.keys("hold");
    send(&mut r, json!({"action": "find", "query": "x"}));
    assert!(r.home.find.is_none());
    r.keys("back");
    r.home
        .event(&press(Keycode::Return, true), r.now, None, None);
    send(&mut r, json!({"action": "right"}));
    assert_eq!(r.home.nav.focus.col, 0);
    r.home
        .event(&press(Keycode::Return, false), r.now, None, None);
    requests(&mut r);

    // No answer: one new request after a pause.
    r.now += 31_000;
    r.home.tick(r.now);
    let (phone, other) = requests(&mut r);
    assert!(phone.is_empty() && other.contains(&format!("cancel {token}")));
    r.now += 2_500;
    r.home.tick(r.now);
    let (phone, _) = requests(&mut r);
    assert_eq!(phone.len(), 1);
    // Leaving Home closes the request and the search. A late key does nothing.
    r.home.show_find("news", false, false, r.now);
    r.home.event(
        &Event::AppWillEnterBackground { timestamp: 0 },
        r.now,
        None,
        None,
    );
    assert!(r.home.find.is_none());
    assert_eq!(requests(&mut r).1, [format!("cancel {}", phone[0])]);
    let late = json!({"action": "find", "query": "news", "first": true});
    assert!(!r.home.answer(phone[0], Some(&late), r.now));
    assert!(r.effects().is_empty());

    // The end of the pairing stops it until the service says otherwise.
    let mut r = Remote::with(|s| s.phone_remote = true);
    let (phone, _) = requests(&mut r);
    r.home.answer(phone[0], Some(&json!({"off": true})), r.now);
    r.now += 60_000;
    r.home.tick(r.now);
    assert!(requests(&mut r).0.is_empty());
}

#[test]
fn find_closes_for_the_idle_screen() {
    let mut r = Remote::new();
    r.keys("Up Right ok");
    assert!(r.home.find.is_some());
    let opened = r.now;
    r.home.touched = opened;
    r.home.tick(opened + 170_000);
    assert!(r.home.find.is_some());
    assert!(r.home.wait_ms(opened + 179_500) <= 500);
    r.home.tick(opened + 180_000);
    assert!(r.home.find.is_none(), "nothing bright stays on the panel");
}
#[test]
fn find_with_the_pointer_the_home_key_and_a_held_ok() {
    let mut r = Remote::new();
    r.keys("Up Right ok");
    let at = |row, col| Some(Position { row, col });
    let motion = Event::MouseMotion {
        timestamp: 0,
        window_id: 0,
        which: 0,
        mousestate: sdl2::mouse::MouseState::from_sdl_state(0),
        x: 0,
        y: 0,
        xrel: 0,
        yrel: 0,
    };
    let click = Event::MouseButtonDown {
        timestamp: 0,
        window_id: 0,
        which: 0,
        mouse_btn: sdl2::mouse::MouseButton::Left,
        clicks: 1,
        x: 0,
        y: 0,
    };
    let focus = |r: &Remote| r.home.find.as_ref().unwrap().focus();
    r.keys("Right");
    assert_eq!(focus(&r), Position { row: 1, col: 1 });
    r.home.event(&motion, r.now, at(2, 3), None);
    assert_eq!(focus(&r), Position { row: 1, col: 1 }, "just after a key");
    r.now += 500;
    r.home.event(&motion, r.now, at(2, 3), None);
    assert_eq!(focus(&r), Position { row: 2, col: 3 });
    r.home.event(&motion, r.now, at(5, 40), None);
    assert_eq!(focus(&r), Position { row: 2, col: 3 });
    r.home.event(&click, r.now, at(3, 5), None);
    assert_eq!(r.home.find.as_ref().unwrap().query, "N");
    // A remote repeats a held OK, often without marking it.
    for _ in 0..20 {
        r.now += 50;
        r.home
            .event(&press(Keycode::Return, true), r.now, None, None);
    }
    assert_eq!(r.home.find.as_ref().unwrap().query, "NN");
    r.home
        .event(&press(Keycode::Return, false), r.now, None, None);
    r.key(Keycode::AcHome);
    assert!(r.home.find.is_none());
    // Digits type instead of opening the dock's apps, and Backspace deletes.
    r.effects();
    r.keys("Up Right");
    r.home.nav.focus = Position { row: 0, col: 1 };
    r.keys("ok 1 2 Backspace");
    assert_eq!(r.home.find.as_ref().unwrap().query, "1");
    assert!(r.effects().is_empty());
    r.key(Keycode::AcBack);
    assert!(r.home.find.is_none());
    assert_eq!(r.home.nav.focus, Position { row: 0, col: 1 });
}

/// The last request for the inputs, answered.
fn inputs(r: &mut Remote, reply: Option<serde_json::Value>) {
    let asked = r
        .home
        .take_effects()
        .into_iter()
        .rev()
        .find_map(|e| match e {
            Effect::Call { token, call } if call.path == "/api/inputs" => Some(token),
            _ => None,
        });
    r.home.answer(asked.unwrap(), reply.as_ref(), r.now);
}
#[test]
fn a_row_opens_on_release_and_shows_its_options_when_held() {
    let devices = Simulator::default().inputs;
    let mut r = Remote::new();
    r.keys("Up Right Right ok");
    inputs(&mut r, Some(devices));
    assert_eq!((r.title(), r.row()), ("Inputs", "Film player /Disc"));
    r.keys("hold");
    assert_eq!((r.title(), r.row()), ("Film player /Disc", "Open"));
    r.keys("back");
    assert_eq!(r.title(), "Inputs");
    // Nothing moves under a pressed OK, and leaving Home forgets it.
    r.home
        .event(&press(Keycode::Return, true), r.now, None, None);
    r.key(Keycode::Down);
    assert_eq!(r.row(), "Film player /Disc");
    r.home.event(
        &Event::AppWillEnterBackground { timestamp: 0 },
        r.now,
        None,
        None,
    );
    r.now += 700;
    r.home.tick(r.now);
    r.home.event(
        &Event::AppDidEnterForeground { timestamp: 0 },
        r.now,
        None,
        None,
    );
    r.home
        .event(&press(Keycode::Return, false), r.now, None, None);
    assert_eq!(r.title(), "Inputs");
    r.effects();
    r.keys("Down ok");
    let start = r.effects();
    assert!(
        matches!(&start[..], [Effect::Call { call, .. }]
            if call.body.as_ref().unwrap()["id"] == "com.webos.app.hdmi3"),
        "{start:?}"
    );
    assert_eq!(r.home.memory.last_port, 3);
    assert_eq!(r.home.menu.depth(), 0);
}
#[test]
fn a_late_or_second_reading_of_the_inputs_opens_nothing() {
    let devices = Simulator::default().inputs;
    let press_card = |r: &mut Remote| {
        let open = calm_home::home::Command::Open("__hdmi".into());
        r.home.run(open, r.now);
        r.home.take_effects().into_iter().find_map(|e| match e {
            Effect::Call { token, call } if call.path == "/api/inputs" => Some(token),
            _ => None,
        })
    };
    let mut r = Remote::new();
    r.home.take_effects();
    let first = press_card(&mut r).unwrap();
    r.now += 1000;
    assert_eq!(press_card(&mut r), None, "one press, one reading");
    r.now += 5000;
    let second = press_card(&mut r).unwrap();
    assert!(!r.home.answer(first, Some(&devices), r.now));
    // Suspension cancels the pending read. A queued reply must not replace
    // the last confirmed list or reopen a card on the next foreground.
    let previous = r.home.memory.inputs.clone();
    r.home.event(
        &Event::AppWillEnterBackground { timestamp: 0 },
        r.now,
        None,
        None,
    );
    let effects = r.home.take_effects();
    assert!(
        effects
            .iter()
            .any(|e| matches!(e, Effect::Cancel(token) if *token == second))
    );
    assert!(!r.home.answer(second, Some(&devices), r.now));
    assert!(r.effects().is_empty() && r.home.menu.depth() == 0);
    assert_eq!(r.home.memory.inputs, previous);
}
#[test]
fn pins_follow_the_tv_and_survive_the_service() {
    use calm_home::home::Command;
    use serde_json::json;
    let mut devices = Simulator::default().inputs;
    let mut r = Remote::new();
    inputs(&mut r, Some(devices.clone()));
    let pin = |r: &mut Remote, port: u16, on| {
        let id = format!("com.webos.app.hdmi{port}");
        r.home.run(Command::Pin(id, "x".into(), on), r.now);
    };
    pin(&mut r, 2, true);
    pin(&mut r, 9, true);
    let shown = |r: &Remote| {
        let card = r.home.catalog().find("com.webos.app.hdmi2").cloned();
        card.map(|c| (c.label, c.input, c.off))
    };
    let film = |off| Some(("Film player /Disc".to_owned(), Some(2), off));
    assert_eq!(shown(&r), film(false));
    let list = r.home.config().extra["pinnedInputs"].as_array().unwrap();
    assert_eq!(list.len(), 2, "with the one the service had: {list:?}");
    // The service does not know this pin. Its next inventory leaves it alone.
    devices["devices"][1]["hdmiPlugIn"] = json!(false);
    let seq = r.home.startup.refresh(r.now, false).unwrap();
    let mut next = Simulator::default().snapshot().unwrap();
    next.apps.retain(|a| a.input.is_none());
    r.now += 3000;
    assert!(r.home.receive(seq, r.now, Some(&next)));
    assert_eq!(shown(&r), film(false));
    inputs(&mut r, Some(devices));
    assert_eq!(shown(&r), film(true));
    pin(&mut r, 2, false);
    assert_eq!(shown(&r), None);
}

#[test]
fn a_late_list_of_running_apps_opens_nothing() {
    let list = serde_json::json!({"apps": [{"id": "example.news", "title": "News"}]});
    let mut r = Remote::new();
    r.effects();
    r.keys("back back");
    let (token, call) = asked(&mut r);
    assert_eq!((call.path.as_str(), call.body), ("/api/running", None));
    // The options of an app were opened while waiting.
    r.keys("hold");
    let title = r.title().to_owned();
    r.home.answer(token, Some(&list), r.now);
    assert_eq!((r.home.menu.depth(), r.title()), (1, title.as_str()));
    r.keys("back back");
    let (token, _) = asked(&mut r);
    r.home.event(
        &Event::AppWillEnterBackground { timestamp: 0 },
        r.now,
        None,
        None,
    );
    r.home.answer(token, Some(&list), r.now);
    assert_eq!(r.home.menu.depth(), 0);
}
#[test]
fn back_closes_an_open_grid_only_where_it_covers_the_dock() {
    for (design, folds) in [("classic", true), ("calm", true), ("original", false)] {
        let mut r = Remote::with(|s| s.config.theme = serde_json::json!({"id": design}));
        r.effects();
        r.keys("Down back");
        let grid = r.home.nav.focus.row >= 2;
        assert_eq!((grid, r.effects().is_empty()), (!folds, folds), "{design}");
    }
}

/// A pressed tile and an app on its way are shown (`.press` and `.launching` in Classic).
#[test]
fn pressing_and_opening_show_on_the_tile() {
    let mut r = Remote::new();
    r.now += 2000;
    let place = r.home.nav.focus;
    let decision = r
        .home
        .event(&press(Keycode::Return, true), r.now, None, None);
    assert_eq!(decision, calm_home::lifecycle::Decision::Redraw);
    assert_eq!(r.home.nav.held(), Some(place));
    r.home
        .event(&press(Keycode::Return, false), r.now + 50, None, None);
    assert_eq!(r.home.nav.held(), None);
    let (id, until) = r.home.opening.clone().expect("the app being opened");
    assert_eq!(id, r.home.catalog().dock[place.col].id);
    assert!(!r.home.tick(until - 1));
    assert!(r.home.tick(until) && r.home.opening.is_none());
}

#[test]
fn a_pointer_that_was_turned_off_can_be_turned_on_with_the_arrows() {
    let row = "Pointer on Home";
    let mut r = Remote::new();
    r.home.run(Command::Customise, r.now);
    assert!(r.home.pointer() && !labels(&r).contains(&row));
    let mut r = Remote::with(|s| {
        s.config.extra.insert("pointer".into(), "off".into());
    });
    assert!(!r.home.pointer());
    r.home.run(Command::Customise, r.now);
    let at = labels(&r).iter().position(|l| *l == row).unwrap();
    r.home.menu.select(at);
    r.key(Keycode::Return);
    assert!(r.home.pointer() && !labels(&r).contains(&row));
}

/// So many different buttons: custom names, icons and parameters, and the third one, Live TV, is hidden.
fn buttons(many: usize) -> Vec<Value> {
    let app = |n: usize| {
        json!({"label": format!("My app {n}"), "icon": "film", "app": format!("example.own{n}"),
            "params": {"list": n, "deep": {"a": [n]}}, "later": n})
    };
    let mut all: Vec<Value> = (0..many).map(app).collect();
    if many > 2 {
        all[2] = json!({"label": "Live TV", "icon": "tv", "action": "live"});
    }
    all
}
fn with_bar(bar: &[Value]) -> Remote {
    let mut r = Remote::with(|s| {
        s.config.topbar = Some(bar.to_vec());
        s.config.options["liveTv"] = false.into();
    });
    r.home.has_board = true;
    assert!(!r.home.config().live_on());
    r
}
fn saved(r: &Remote) -> Vec<Value> {
    r.home.config().topbar.clone().unwrap()
}
#[test]
fn a_full_bar_loses_no_button_that_nobody_chose() {
    let full = buttons(12);
    let mut r = with_bar(&full);
    let before = r.home.config().clone();
    let shown = r.home.bar().len();
    assert_eq!(shown, 12, "eleven of the twelve, and Customise");
    let turn_on = |r: &mut Remote| {
        r.customise().find("Dashboard").keys("ok");
        assert_eq!(labels(r), ["Dashboard"]);
        r.keys("ok");
        assert_eq!(r.title(), "The top bar is full");
    };
    // Asked twice, left with Back and with the first row: nothing is written.
    for leave in ["back back back", "ok"] {
        turn_on(&mut r);
        assert_eq!(r.row(), "Keep all buttons");
        let page = r.home.menu.page().unwrap();
        assert_eq!(page.items.len(), 13);
        assert_eq!(page.items[3].detail, "Hidden now, OK to replace");
        r.keys(leave);
        assert!(r.home.menu.page().is_none());
        assert_eq!(*r.home.config(), before);
        assert!(!r.home.pending());
        r.keys("Down");
    }
    // One is chosen: it goes, the new one takes its place, all others stay as they were.
    turn_on(&mut r);
    r.find("My app 5").keys("ok");
    let mut then = full.clone();
    then[5] = json!({"label": "Dashboard", "icon": "grid", "action": "dashboard"});
    assert_eq!(saved(&r), then);
    assert_eq!(labels(&r), ["Dashboard", "Open"]);
    r.keys("back Down");
    // Once more, as from a paired device or an old list: still one button in its place.
    r.home.run(Command::Board(Do::Turn(true)), r.now);
    assert_eq!(saved(&r), then);
    r.home.menu.close();
    // The arrows still get to every button and to Customise at the end.
    r.keys("Up");
    let bar = r.home.bar();
    assert_eq!(bar.len(), 12);
    while r.home.nav.focus.col > 0 {
        r.keys("Left");
    }
    for col in 1..bar.len() {
        r.keys("Right");
        assert_eq!(r.home.nav.focus.col, col);
    }
    r.keys("ok");
    assert_eq!(r.title(), "Customise");
    r.keys("back Down");
    // Off: only its own button goes.
    r.home.run(Command::Board(Do::Turn(false)), r.now);
    then.remove(5);
    assert_eq!(saved(&r), then);
}
#[test]
fn a_bar_has_room_for_twelve() {
    let live = json!({"label": "Power off", "icon": "power", "action": "poweroff"});
    for many in [0, 11, 12] {
        let mut r = with_bar(&buttons(many));
        r.home.run(Command::AddButton(live.clone()), r.now);
        let mut then = buttons(many);
        if many < 12 {
            then.push(live.clone());
            assert_eq!(saved(&r), then);
            r.home.run(Command::Board(Do::Turn(true)), r.now);
            if many == 11 {
                assert_eq!(r.title(), "The top bar is full");
                assert_eq!(saved(&r), then);
            } else {
                assert_eq!(saved(&r).len(), 2);
            }
            continue;
        }
        // The thirteenth asks which one it replaces. A hidden one can be chosen as well.
        assert_eq!(
            (r.title(), saved(&r)),
            ("The top bar is full", then.clone())
        );
        r.find("Live TV").keys("ok");
        then[2] = live.clone();
        assert_eq!(saved(&r), then);
        assert!(r.home.menu.page().is_none());
        // The bar changed on a paired device while the question was open: nothing is replaced.
        r.home.run(Command::AddButton(live.clone()), r.now);
        r.find("My app 7");
        r.home.run(Command::DropButton(then[7].clone()), r.now);
        then.remove(7);
        r.keys("ok");
        assert_eq!(saved(&r), then);
        assert_eq!(r.home.toast(), Some("The top buttons have changed"));
        // One removed by hand makes room.
        r.home.run(Command::AddButton(live.clone()), r.now);
        then.push(live.clone());
        assert_eq!(saved(&r), then);
    }
}

#[test]
fn a_held_ok_ends_when_something_opens_over_it() {
    let ok = |r: &mut Remote, down| {
        r.home
            .event(&press(Keycode::Return, down), r.now, None, None)
    };
    // Held on a tile, and on a widget of the dashboard.
    for board in [false, true] {
        let mut r = if board { dashboard() } else { Remote::new() };
        ok(&mut r, true);
        r.now += 100;
        r.home.run(Command::Homes, r.now); // opened by something else
        r.home.take_effects();
        let title = r.title().to_owned();
        for _ in 0..20 {
            r.now += 100;
            r.home.tick(r.now);
            assert!(r.home.wait_ms(r.now) > 0, "dashboard {board}, at {}", r.now);
        }
        ok(&mut r, false);
        assert_eq!((r.title(), r.home.menu.depth()), (title.as_str(), 1));
        r.keys("back wait wait");
        assert_eq!(r.home.menu.depth(), 0, "it opens nothing afterwards");
    }
}

#[test]
fn a_held_widget_that_goes_does_not_pass_the_press_on() {
    let ok = |r: &mut Remote, down| {
        r.home
            .event(&press(Keycode::Return, down), r.now, None, None)
    };
    for change in [false, true] {
        let mut r = dashboard();
        let mut saved = serde_json::to_value(r.home.profile()).unwrap();
        ok(&mut r, true);
        r.now += 100;
        if change {
            // A paired device takes away the widgets while OK is held on the first one.
            saved["config"]["dashboard"]["widgets"] =
                json!([{"kind": "world", "x": 0, "y": 0, "w": 1, "h": 1}]);
        }
        let saved = saved.to_string();
        r.home
            .adopt(calm_home::profile::Profile::decode(saved.as_bytes()).unwrap());
        assert!(r.home.board.is_some());
        r.now += 100;
        ok(&mut r, false);
        assert_eq!(r.home.menu.depth(), usize::from(!change));
    }
}

/// Settings of a newer version: a field nobody here knows at every level.
fn from_later() -> Value {
    json!({
        "schemaVersion": 1, "revision": 7, "own": true,
        "laterEnvelope": {"a": [1, null, {"b": 2.5}]},
        "config": {
            "dock": ["demo.input"], "hidden": [], "sort": "alpha", "clock": "24",
            "tiles": {"demo.input": {"label": "Game", "icon": "film", "later": 42}},
            "topbar": [{"label": "Own", "icon": "film", "app": "example.own", "later": [1]}],
            "theme": {"id": "lin", "accent": "", "later": {"x": 1}},
            "pinnedInputs": [{"id": "com.webos.app.hdmi1", "label": "Player", "port": 1, "later": "p"}],
            "dashboard": {"on": true, "later": 5, "widgets": [
                {"kind": "clock", "x": 0, "y": 0, "w": 2, "h": 1, "later": 2},
                {"kind": "sun", "x": 3, "y": 0, "w": 1, "h": 1},
                {"kind": "future", "x": 1, "later": 3}]},
            "laterSetting": {"deep": [{"x": null}, "ä"]},
            "easier": {"contrast": "strong", "later": 9},
        },
        "memory": {"findLayout": "QWERTY", "lastPort": 2, "inputs": [], "laterMemory": {"b": 2}},
    })
}
/// Where two values differ, short enough to read.
fn differ(a: &Value, b: &Value, at: &str, out: &mut Vec<String>) {
    match (a, b) {
        (Value::Object(x), Value::Object(y)) => {
            let names: std::collections::BTreeSet<_> = x.keys().chain(y.keys()).collect();
            for k in names {
                match (x.get(k), y.get(k)) {
                    (Some(a), Some(b)) => differ(a, b, &format!("{at}/{k}"), out),
                    (a, b) => out.push(format!("{at}/{k}: {a:?} {b:?}")),
                }
            }
        }
        (Value::Array(x), Value::Array(y)) if x.len() == y.len() => {
            for (i, (a, b)) in x.iter().zip(y).enumerate() {
                differ(a, b, &format!("{at}/{i}"), out);
            }
        }
        _ if a == b => (),
        _ => out.push(format!("{at}: {a} {b}")),
    }
}
fn same(now: &Value, wanted: &Value, when: &str) {
    let mut out = vec![];
    differ(now, wanted, "", &mut out);
    assert!(out.is_empty(), "{when}, now and wanted: {out:#?}");
}
fn adopted(from: &Value) -> Remote {
    let mut r = Remote::new();
    r.home.has_board = true;
    let saved = calm_home::profile::Profile::decode(from.to_string().as_bytes()).unwrap();
    same(
        &serde_json::to_value(&saved).unwrap(),
        from,
        "read and written",
    );
    r.home.adopt(saved);
    r
}
#[test]
fn what_a_newer_version_kept_survives_every_change() {
    use calm_home::{customise::Setting, dashboard::Kind};
    let now = |r: &Remote| serde_json::to_value(r.home.profile()).unwrap();
    let mut from = from_later();
    let mut r = adopted(&from);
    same(&now(&r), &from, "taken over");
    // Each step changes what it says and nothing else. The link counts the revisions.
    let mut step = |command: Command, change: &dyn Fn(&mut Value)| {
        let what = format!("{command:?}");
        r.home.run(command, r.now);
        change(&mut from["config"]);
        same(&now(&r), &from, &what);
    };
    step(Command::Step(Setting::Clock), &|c| c["clock"] = "12".into());
    let look = Command::Look {
        id: "demo.input".into(),
        icon: "tv".into(),
        label: "Box".into(),
    };
    step(look, &|c| {
        c["tiles"]["demo.input"]["label"] = "Box".into();
        c["tiles"]["demo.input"]["icon"] = "tv".into();
    });
    step(Command::Board(Do::Remove(Kind::Sun)), &|c| {
        c["dashboard"]["widgets"].as_array_mut().unwrap().remove(1);
    });
    step(Command::Easier(Some((2, true))), &|c| {
        c["easier"]["text"] = "large".into();
    });
    step(Command::Easier(None), &|c| {
        c["easier"] = json!({"later": 9});
    });
    let more = json!({"label": "Find", "icon": "search", "action": "find"});
    step(Command::AddButton(more.clone()), &|c| {
        c["topbar"].as_array_mut().unwrap().push(more.clone());
    });
}
#[test]
fn a_moved_widget_keeps_what_belongs_to_a_newer_version() {
    use calm_home::dashboard::Kind;
    let mut r = adopted(&from_later());
    r.home.run(Command::Board(Do::Size(Kind::Clock)), r.now);
    let board = &r.home.config().extra["dashboard"];
    let clock = &board["widgets"][0];
    assert_ne!(
        (&clock["w"], &clock["h"]),
        (&json!(2), &json!(1)),
        "another size"
    );
    assert_eq!(
        (&clock["kind"], &clock["later"]),
        (&json!("clock"), &json!(2))
    );
    assert_eq!(board["later"], 5);
}

/// Home with the dashboard on, opened with its button.
fn dashboard() -> Remote {
    let mut r = Remote::new();
    r.home.has_board = true;
    r.home.run(Command::Board(Do::Turn(true)), r.now);
    r.home.menu.close();
    let last = r.home.bar().len() - 2;
    r.home.nav.focus = Position { row: 0, col: last };
    r.key(Keycode::Return);
    assert!(r.home.board.is_some());
    r
}
fn on_board(r: &Remote) -> String {
    let list = r.home.widgets();
    let text = |w: &Widget| format!("{} {} {} {} {}", w.kind.id(), w.x, w.y, w.w, w.h);
    list.iter().map(text).collect::<Vec<_>>().join(", ")
}
#[test]
fn home_is_the_same_until_the_dashboard_is_turned_on() {
    let mut r = Remote::new();
    let (bar, config) = (r.home.bar(), r.home.config().clone());
    r.home.run(Command::Customise, r.now);
    assert!(!labels(&r).contains(&"Dashboard"), "an older service");
    r.home.menu.close();
    r.home.has_board = true;
    r.home.run(Command::Customise, r.now);
    let at = labels(&r).iter().position(|l| *l == "Dashboard").unwrap();
    r.home.menu.select(at);
    r.key(Keycode::Return);
    assert_eq!(labels(&r), ["Dashboard"]);
    r.key(Keycode::Return);
    assert_eq!(labels(&r), ["Dashboard", "Open"]);
    assert_eq!(r.home.bar().len(), bar.len() + 1);
    r.home.menu.select(0);
    r.key(Keycode::Return);
    assert_eq!(r.home.bar(), bar);
    assert_eq!(r.home.config().topbar, config.topbar);
}
#[test]
fn the_dashboard_changes_no_key_of_home() {
    use Keycode as K;
    let keys = [
        K::Up,
        K::Up,
        K::Down,
        K::Down,
        K::Down,
        K::Left,
        K::Right,
        K::Up,
    ];
    let (mut plain, mut with) = (Remote::new(), dashboard());
    with.key(K::AcBack);
    assert!(with.home.board.is_none() && with.home.menu.depth() == 0);
    for r in [&mut plain, &mut with] {
        r.home.nav.focus = Position { row: 1, col: 0 };
    }
    for key in keys {
        plain.key(key);
        with.key(key);
        assert_eq!(plain.home.nav.focus, with.home.nav.focus, "{key:?}");
        assert!(with.home.board.is_none());
    }
}
#[test]
fn every_way_out_of_the_dashboard_ends_on_home() {
    let mut r = dashboard();
    let focus = r.home.nav.focus;
    r.key(Keycode::Down).key(Keycode::Right);
    assert_eq!(r.home.nav.focus, focus, "Home behind it does not move");
    r.key(Keycode::AcHome);
    assert!(r.home.board.is_none());
    let mut r = dashboard();
    for win_event in [WindowEvent::FocusLost, WindowEvent::FocusGained] {
        let (timestamp, window_id) = (0, 0);
        let event = Event::Window {
            timestamp,
            window_id,
            win_event,
        };
        r.home.event(&event, r.now, None, None);
    }
    assert!(r.home.board.is_none(), "after another app");
    let mut r = dashboard();
    r.home.tick(r.now + 170_000);
    assert!(r.home.board.is_some());
    r.home.tick(r.now + 180_000);
    assert!(r.home.board.is_none(), "for the idle screen");
}
#[test]
fn widgets_move_change_size_leave_and_come_back() {
    use Keycode as K;
    let mut r = dashboard();
    r.effects();
    assert_eq!(on_board(&r), "clock 0 0 2 1, weather 2 0 1 1, sun 3 0 1 1");
    r.hold(K::Return, 700);
    assert_eq!(labels(&r), ["Move", "Another size", "Remove"]);
    r.key(K::Return).key(K::Down).key(K::Right);
    assert_eq!(on_board(&r), "clock 1 1 2 1, weather 2 0 1 1, sun 3 0 1 1");
    r.key(K::AcBack);
    assert_eq!(on_board(&r), "clock 0 0 2 1, weather 2 0 1 1, sun 3 0 1 1");
    assert!(r.effects().is_empty(), "nothing was kept");
    r.hold(K::Return, 700);
    r.key(K::Return).key(K::Right).key(K::Return);
    assert_eq!(on_board(&r), "clock 1 0 2 1, weather 0 0 1 1, sun 3 0 1 1");
    assert!(matches!(r.effects()[..], [Effect::Save(_)]));
    r.hold(K::Return, 700);
    r.key(K::Down).key(K::Return).key(K::AcBack);
    assert_eq!(on_board(&r), "clock 1 0 1 1, weather 0 0 1 1, sun 3 0 1 1");
    r.hold(K::Return, 700);
    r.key(K::Down).key(K::Down).key(K::Return);
    assert_eq!(on_board(&r), "weather 0 0 1 1, sun 3 0 1 1");
    // The button below lists what there is.
    r.key(K::Down).key(K::Return);
    assert_eq!(labels(&r)[0], "Clock");
    r.home.menu.select(0);
    r.key(K::Return);
    assert_eq!(on_board(&r), "weather 0 0 1 1, sun 3 0 1 1, clock 1 0 2 1");
}
#[test]
fn a_widget_without_a_city_asks_for_one() {
    let mut r = dashboard();
    r.key(Keycode::Right).key(Keycode::Return);
    assert!(labels(&r).contains(&"Brussels"));
}

fn widget_calls(r: &mut Remote) -> Vec<(u64, String)> {
    let calls = r.effects().into_iter().filter_map(|e| match e {
        Effect::Call { token, call } if call.path.starts_with("/api/native/widgets") => {
            Some((token, call.path))
        }
        _ => None,
    });
    calls.collect()
}
#[test]
fn data_is_asked_only_for_the_widgets_of_an_open_dashboard() {
    use calm_home::dashboard::Kind;
    let mut r = dashboard();
    assert!(widget_calls(&mut r).is_empty(), "no widget here needs any");
    r.home.run(Command::Board(Do::Add(Kind::Forecast)), r.now);
    r.now += 10;
    r.home.tick(r.now);
    let calls = widget_calls(&mut r);
    assert_eq!(calls[0].1, "/api/native/widgets?kinds=forecast");
    assert_eq!(calls.len(), 1);
    assert_eq!(r.home.body(Kind::Forecast).sub, "Loading...");
    // 22 December 2026, 19:42 in the sample.
    r.home.local = Some(calm_home::clock::Local::sample());
    let day =
        |day: i64, code: i32| serde_json::json!({"day": day, "code": code, "min": -1, "max": 4});
    let data = serde_json::json!({"days": [day(20808, 0), day(20809, 3), day(20810, 61)]});
    let mut reply = serde_json::json!({"again": 60000, "widgets": {
        "forecast": {"data": data, "at": 1_797_964_000_000_i64, "stale": false}, "other": 7}});
    assert!(r.home.answer(calls[0].0, Some(&reply), r.now));
    let body = r.home.body(Kind::Forecast);
    let rows: Vec<_> = body
        .rows
        .iter()
        .map(|x| (x.left.as_str(), x.right.as_str()))
        .collect();
    assert_eq!(
        rows,
        [
            ("Today", "Overcast · -1° / 4°"),
            ("Wednesday", "Rain · -1° / 4°")
        ]
    );
    assert!(!body.foot.contains("up to date"));
    r.home.tick(r.now + 59_000);
    assert!(widget_calls(&mut r).is_empty());
    r.now += 60_000;
    r.home.tick(r.now);
    let calls = widget_calls(&mut r);
    reply["widgets"]["forecast"]["stale"] = true.into();
    r.home.answer(calls[0].0, Some(&reply), r.now);
    assert!(r.home.body(Kind::Forecast).foot.ends_with("not up to date"));
    // Without the service the last data stays, and Home asks again later.
    r.now += 60_000;
    r.home.tick(r.now);
    let calls = widget_calls(&mut r);
    r.home.answer(calls[0].0, None, r.now);
    assert_eq!(r.home.body(Kind::Forecast).rows.len(), 2);
    r.home.tick(r.now + 14_000);
    assert!(widget_calls(&mut r).is_empty());
    r.key(Keycode::AcBack);
    for _ in 0..5 {
        r.now += 60_000;
        r.home.tick(r.now);
    }
    assert!(widget_calls(&mut r).is_empty(), "closed: nothing is asked");
}

#[test]
fn the_world_clocks_show_the_chosen_cities() {
    use calm_home::dashboard::Kind;
    let mut r = dashboard();
    r.home.local = Some(calm_home::clock::Local::sample());
    r.home.run(Command::Board(Do::Add(Kind::World)), r.now);
    let shown = |r: &Remote| {
        let rows = r.home.body(Kind::World).rows.into_iter();
        rows.map(|x| format!("{} {}", x.left, x.right))
            .collect::<Vec<_>>()
    };
    assert_eq!(
        shown(&r),
        ["New York 13:42", "London 18:42", "Tokyo Wednesday 03:42"]
    );
    r.key(Keycode::Return);
    let at = labels(&r).iter().position(|l| *l == "Delhi").unwrap();
    r.home.menu.select(at);
    r.key(Keycode::Return);
    assert_eq!(r.home.menu.page().unwrap().index, at);
    assert_eq!(shown(&r)[3], "Delhi Wednesday 00:12");
    r.key(Keycode::Return);
    assert_eq!(shown(&r).len(), 3);
    assert!(widget_calls(&mut r).is_empty());
}
#[test]
fn favourites_show_what_is_on_and_what_follows() {
    use calm_home::dashboard::Kind;
    let mut r = dashboard();
    let now = calm_home::clock::Local::sample();
    r.home.local = Some(now);
    r.home.run(Command::Board(Do::Add(Kind::Channel)), r.now);
    r.home.tick(r.now);
    let calls = widget_calls(&mut r);
    let t = now.epoch;
    let list = serde_json::json!([
        [t - 900, t, "Over"],
        [t - 60, t + 60, "On"],
        [t + 60, t + 90, "Later"]
    ]);
    let data = serde_json::json!({"channels": [{"name": "One", "list": list}, {"name": "Two", "list": []}]});
    let reply =
        serde_json::json!({"again": 1000, "widgets": {"channel": {"data": data, "at": t * 1000}}});
    r.home.answer(calls[0].0, Some(&reply), r.now);
    let rows = r.home.body(Kind::Channel).rows;
    let rows: Vec<_> = rows
        .iter()
        .map(|x| (x.left.as_str(), x.right.as_str()))
        .collect();
    assert_eq!(
        rows,
        [
            ("One", "On"),
            ("19:43", "Later"),
            ("Two", "No programme information")
        ]
    );
    r.key(Keycode::Return);
    let (_, call) = asked(&mut r);
    assert_eq!(call.path, "/api/launch");
}

#[test]
fn the_calendar_speaks_of_days_and_the_tv_of_itself() {
    use calm_home::dashboard::Kind;
    let mut r = dashboard();
    let now = calm_home::clock::Local::sample();
    r.home.local = Some(now);
    for kind in [Kind::Calendar, Kind::Network, Kind::Health] {
        r.home.run(Command::Board(Do::Add(kind)), r.now);
    }
    r.home.tick(r.now);
    let (token, _) = widget_calls(&mut r).pop().unwrap();
    let (t, today) = (now.epoch, 20_809 * 86_400);
    let event = |start: i64, end: i64, title: &str| serde_json::json!({"start": start, "end": end, "title": title});
    let mut whole = event(today, today + 86_400, "Whole");
    whole["day"] = true.into();
    whole["local"] = true.into();
    let mut floating = event(
        today + 86_400 + 9 * 3600,
        today + 86_400 + 9 * 3600,
        "Early",
    );
    floating["local"] = true.into();
    let events = [
        event(t - 60, t - 1, "Over"),
        whole,
        event(t - 60, t + 60, "On"),
        event(t + 3600, t + 7200, "Soon"),
        floating,
        event(t + 9 * 86_400, t + 9 * 86_400 + 60, ""),
    ];
    let reply = serde_json::json!({"again": 1000, "widgets": {
        "calendar": {"data": {"titles": true, "events": events}, "at": t * 1000},
        "network": {"data": {"link": "cable", "name": "", "online": false}, "at": t * 1000},
        "health": {"data": {"memory": 61, "uptime": 7260}, "at": t * 1000}}});
    r.home.answer(token, Some(&reply), r.now);
    let shown = |r: &Remote, kind| {
        let rows = r.home.body(kind).rows.into_iter();
        rows.map(|x| format!("{}: {}", x.left, x.right))
            .collect::<Vec<_>>()
    };
    // the clock of the computer that runs this, whichever zone it is in
    let clock = |epoch: i64| {
        let local = epoch + i64::from(calm_home::clock::Local::at(epoch).offset);
        format!("{:02}:{:02}", local / 3600 % 24, local / 60 % 60)
    };
    assert_eq!(
        shown(&r, Kind::Calendar),
        [
            "Whole: Today",
            "On: Now",
            &format!("Soon: {}", clock(t + 3600)),
            "Early: Wednesday 09:00",
            &format!("Busy: Thursday 31 December {}", clock(t + 9 * 86_400)),
        ]
    );
    assert_eq!(
        shown(&r, Kind::Network),
        ["Network: Cable", "Internet: Not connected"]
    );
    assert_eq!(
        shown(&r, Kind::Health),
        ["Memory used: 61 %", "Up for: 2 h 1 min"]
    );
    r.now += 1000;
    r.home.tick(r.now);
    let (token, _) = widget_calls(&mut r).pop().unwrap();
    let reply = serde_json::json!({"again": 1000, "widgets": {"calendar": {"missing": true},
        "network": {"data": {"link": "none"}, "at": 0}, "health": {"error": true}}});
    r.home.answer(token, Some(&reply), r.now);
    let sub = |r: &Remote, kind| r.home.body(kind).sub;
    assert_eq!(
        sub(&r, Kind::Calendar),
        "Enter its address on a paired device"
    );
    assert_eq!(sub(&r, Kind::Network), "Not connected");
    assert_eq!(sub(&r, Kind::Health), "No data right now");
}

#[test]
fn a_sensitive_action_shows_its_steps_and_a_preview_sends_nothing() {
    let mut r = Remote::new();
    r.home.run(Command::Action("actions".into()), r.now);
    let (token, call) = asked(&mut r);
    assert_eq!(
        (call.path.as_str(), call.body),
        ("/api/native/actions", None)
    );
    let list = serde_json::json!({"actions": [
        {"id": "a1", "version": "v1", "name": "Night", "ask": true, "steps": [
            {"do": "ha", "id": "script.lock", "name": "Lock"}, {"do": "sound", "value": "aiSoundPlus"}]},
        {"id": "a2", "version": "v2", "name": "Quiet", "ask": false, "steps": [{"do": "sleep", "value": "30"}]},
        {"id": "a4", "name": "Dark", "ask": false, "steps": [{"do": "screen"}]},
        {"id": "a3", "name": "Newer", "ask": false, "steps": [{"do": "unheard of"}]}]});
    r.home.answer(token, Some(&list), r.now);
    assert_eq!(
        labels(&r),
        ["Night", "Quiet", "Dark"],
        "one it cannot read is left out"
    );
    // OK asks, and a second OK is Cancel.
    r.key(Keycode::Return);
    let page = r.home.menu.page().unwrap();
    let rows: Vec<_> = page
        .items
        .iter()
        .map(|i| (i.label.as_str(), i.detail.as_str()))
        .collect();
    assert_eq!(
        rows,
        [
            ("Cancel", ""),
            ("Yes, run it", ""),
            ("1. Script", "Lock"),
            ("2. Sound", "ai sound plus")
        ]
    );
    r.key(Keycode::Return);
    assert!(no_calls(&mut r), "nothing was sent");
    // The preview of one that would run at once.
    r.home.run(
        Command::Act(calm_home::actions::Do::Show("a2".into())),
        r.now,
    );
    assert_eq!(labels(&r), ["Cancel", "Yes, run it", "1. Sleep timer"]);
    assert!(no_calls(&mut r), "a preview sends nothing");
    r.home.menu.close();
    r.home.run(
        Command::Act(calm_home::actions::Do::Press("a2".into())),
        r.now,
    );
    let (token, call) = asked(&mut r);
    assert_eq!(
        call.body,
        Some(serde_json::json!({"id": "a2", "confirmed": false, "version": "v2"}))
    );
    r.home.run(
        Command::Act(calm_home::actions::Do::Press("a2".into())),
        r.now,
    );
    assert!(no_calls(&mut r), "one at a time");
    let failed = serde_json::json!({"error": "step", "done": 0});
    r.home.answer(token, Some(&failed), r.now);

    // The screen off asks although its maker said no, also with a service that gives no version.
    let press = |r: &mut Remote, id: &str| {
        let press = calm_home::actions::Do::Press(id.into());
        r.home.run(Command::Act(press), r.now);
    };
    press(&mut r, "a4");
    assert_eq!(
        labels(&r),
        ["Cancel", "Yes, run it", "1. Screen off, sound on"]
    );
    r.key(Keycode::Escape);
    assert!(r.home.menu.depth() == 0 && no_calls(&mut r), "Back is a no");

    // The yes names what was on the screen. The service knows other steps by now:
    // these are shown, with Cancel in front again.
    press(&mut r, "a1");
    r.key(Keycode::Down);
    r.key(Keycode::Return);
    let (token, call) = asked(&mut r);
    assert_eq!(
        call.body,
        Some(serde_json::json!({"id": "a1", "confirmed": true, "version": "v1"}))
    );
    let changed = serde_json::json!({"error": "confirm", "action": {"id": "a1", "version": "v9",
        "name": "Night", "ask": true, "steps": [{"do": "ha", "id": "scene.after", "name": "After"}]}});
    r.home.answer(token, Some(&changed), r.now);
    assert_eq!(labels(&r), ["Cancel", "Yes, run it", "1. Scene"]);
    assert_eq!(r.home.menu.focused().unwrap().label, "Cancel");
    assert_eq!(r.home.menu.page().unwrap().items[2].detail, "After");
    assert!(no_calls(&mut r));
    r.key(Keycode::Down);
    r.key(Keycode::Return);
    let (token, call) = asked(&mut r);
    assert_eq!(call.body.unwrap()["version"], "v9");
    // Something else is open when the answer comes: it is not interrupted.
    r.home.run(Command::Customise, r.now);
    let before = labels(&r).len();
    r.home.answer(token, Some(&changed), r.now);
    assert_eq!(labels(&r).len(), before);
}
#[test]
fn an_action_goes_on_while_the_app_it_opened_is_in_front() {
    let mut r = Remote::new();
    r.home.run(Command::Action("actions".into()), r.now);
    let (token, _) = asked(&mut r);
    let list = serde_json::json!({"actions": [{"id": "a1", "version": "v1", "name": "Film", "ask": false,
        "steps": [{"do": "app", "id": "example.film", "name": "Film"}, {"do": "sleep", "value": "30"}]}]});
    r.home.answer(token, Some(&list), r.now);
    r.key(Keycode::Return);
    let (token, _) = asked(&mut r);
    let given_up = |r: &mut Remote| r.effects().contains(&Effect::Cancel(token));
    let away = Event::Window {
        timestamp: 0,
        window_id: 0,
        win_event: WindowEvent::FocusLost,
    };
    r.home.event(&away, r.now, None, None);
    assert!(!given_up(&mut r), "leaving Home does not stop it");
    // Six steps can take a minute. After that Home says so and closes the connection.
    r.now += 60_000;
    r.home.tick(r.now);
    assert!(!given_up(&mut r));
    r.now += 6_000;
    r.home.tick(r.now);
    assert!(given_up(&mut r));
}
fn no_calls(r: &mut Remote) -> bool {
    !r.effects().iter().any(|e| matches!(e, Effect::Call { .. }))
}
#[test]
fn the_focus_stays_on_its_button_when_the_others_change() {
    let all = buttons(5);
    let mut r = with_bar(&all);
    // As from a paired phone or the service, while somebody is on Home.
    let change = |r: &mut Remote, bar: &[Value]| {
        let mut profile = r.home.profile();
        profile.config.topbar = Some(bar.to_vec());
        r.home.adopt(profile);
    };
    let at = |r: &Remote| {
        let focus = r.home.nav.focus;
        assert_eq!(focus.row, 0);
        r.home.bar()[focus.col].label.clone()
    };
    let to = |r: &mut Remote| {
        let labels = r.home.bar().into_iter().map(|b| b.label);
        let col = labels.into_iter().position(|l| l == "My app 3").unwrap();
        while r.home.nav.focus.col != col {
            let left = r.home.nav.focus.col > col;
            r.keys(if left { "Left" } else { "Right" });
        }
    };
    r.keys("Up");
    to(&mut r);
    change(&mut r, &all[1..]);
    assert_eq!(at(&r), "My app 3", "one before it went");
    change(&mut r, &all);
    assert_eq!(at(&r), "My app 3", "and came back");
    let turned: Vec<_> = all.iter().rev().cloned().collect();
    change(&mut r, &turned);
    assert_eq!(at(&r), "My app 3");
    // Customise is found by itself too, whatever its place.
    r.keys("Right Right Right Right Right");
    let last = at(&r);
    change(&mut r, &all[..2]);
    assert_eq!(at(&r), last);
    // Its own button is gone: a place there is, and nothing opens by itself.
    r.keys("Left");
    change(&mut r, &all[..1]);
    assert!(r.home.nav.focus.col < r.home.bar().len());
    // OK is down while the buttons change: nothing else opens, whether the one it is
    // held on moved or went, on the toolbar and in the dock.
    let dock: Vec<_> = r.home.catalog().dock.iter().map(|c| c.id.clone()).collect();
    for (up, bar, dock) in [
        (true, &all[1..], &dock[..]),
        (true, &all[..3], &dock[..]),
        (false, &all[..], &dock[1..]),
    ] {
        change(&mut r, &all);
        r.keys("Home");
        if up {
            r.keys("Up");
            to(&mut r);
        } else {
            assert_eq!(
                r.home.nav.focus,
                calm_home::navigation::Position { row: 1, col: 0 }
            );
        }
        r.effects();
        r.now += 1000;
        r.home
            .event(&press(Keycode::Return, true), r.now, None, None);
        assert!(r.home.nav.holding());
        let mut profile = r.home.profile();
        profile.config.topbar = Some(bar.to_vec());
        profile.config.dock = dock.to_vec();
        r.home.adopt(profile);
        r.now += 100;
        r.home
            .event(&press(Keycode::Return, false), r.now, None, None);
        let made = r.effects();
        assert!(made.is_empty() && r.home.opening.is_none(), "{made:?}");
        assert!(r.home.menu.page().is_none() && !r.home.nav.holding());
    }
}
