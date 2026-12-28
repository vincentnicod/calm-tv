//! The native Home against Classic's own service code (tests/service.mjs) on a made-up
//! TV. Every request Home sends goes through the real handler, and the real reply back.
use calm_home::{
    home::{Command, Effect, Home},
    lifecycle::Decision,
    profile::Snapshot,
    remote::Mode,
    startup::Display,
    store::Store,
    words::Words,
};
use sdl2::{
    event::{Event, WindowEvent},
    keyboard::{Keycode, Mod},
};
use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Write},
    process::{Child, ChildStdin, ChildStdout, Command as Process, Stdio},
};

const PICKER: &str = "com.calmtv.picker";
const NATIVE: &str = "com.calmtv.calm.native";

struct Tv {
    process: Child,
    input: ChildStdin,
    output: BufReader<ChildStdout>,
    home: Home,
    now: u64,
}
impl Drop for Tv {
    fn drop(&mut self) {
        // It removes its files when there is nothing more to read.
        let _ = writeln!(self.input, "{}", json!({"end": true}));
        std::thread::sleep(std::time::Duration::from_millis(60));
        let _ = self.process.kill();
        let _ = self.process.wait();
    }
}
impl Tv {
    fn new(settings: Value) -> Self {
        let mut process = Process::new("node")
            .args(["tests/service.mjs", &settings.to_string()])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let input = process.stdin.take().unwrap();
        let output = BufReader::new(process.stdout.take().unwrap());
        let home = Home::new(Display::default(), Store::open(None), Words::new("en-GB"));
        let mut tv = Self {
            process,
            input,
            output,
            home,
            now: 1000,
        };
        let app = |id: &str, title: &str| json!({"id": id, "title": title, "removable": true});
        let devices: Value = serde_json::from_str(include_str!("../fixtures/inputs.json")).unwrap();
        tv.send(json!({"tv": {"devices": devices["devices"], "apps": [
            app("example.news", "News"),
            app("example.music", "Music"),
            app("example.films", "Films"),
            app("example.games", "Games"),
            app("example.hidden", "Hidden")
        ]}}));
        tv.refresh();
        tv.settle();
        tv.made();
        tv
    }
    fn send(&mut self, command: Value) -> Value {
        writeln!(self.input, "{command}").unwrap();
        let mut line = String::new();
        self.output.read_line(&mut line).unwrap();
        serde_json::from_str(&line).expect("a reply of the service")
    }
    /// What the TV was told to do since the last time.
    fn made(&mut self) -> Vec<(String, Value)> {
        serde_json::from_value(self.send(json!({"luna": true}))).unwrap()
    }
    fn refresh(&mut self) {
        let seq = self.home.startup.refresh(self.now, false).unwrap();
        assert!(self.load(seq));
    }
    fn load(&mut self, seq: u64) -> bool {
        let reply = self.send(json!({"call": "/api/apps"}));
        let snapshot = Snapshot::decode(reply.to_string().as_bytes()).unwrap();
        self.home.receive(seq, self.now, Some(&snapshot))
    }
    /// Answer every request of Home. Starts that need no service are given back.
    fn settle(&mut self) -> Vec<Effect> {
        let mut rest = vec![];
        loop {
            let effects = self.home.take_effects();
            if effects.is_empty() {
                return rest;
            }
            for effect in effects {
                if let Effect::Load(seq) = effect {
                    self.load(seq);
                    continue;
                }
                let Effect::Call { token, call } = effect else {
                    rest.push(effect);
                    continue;
                };
                let mut command = json!({"call": call.path});
                if let Some(body) = call.body {
                    command["body"] = body;
                }
                let reply = self.send(command);
                self.home.answer(token, Some(&reply), self.now);
            }
        }
    }
    fn front(&mut self, id: &str) {
        self.send(json!({ "front": id }));
    }
    fn event(&mut self, event: Event) -> Decision {
        self.home.event(&event, self.now, None, None)
    }
    fn half(&mut self, code: Keycode, down: bool) -> Decision {
        let (timestamp, window_id, keycode, scancode, keymod, repeat) =
            (0, 0, Some(code), None, Mod::NOMOD, false);
        self.now += 40;
        self.event(if down {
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
        })
    }
    fn key(&mut self, code: Keycode) -> Vec<Effect> {
        self.half(code, true);
        self.half(code, false);
        self.settle()
    }
    fn focus(&mut self, on: bool) {
        self.now += 1000;
        self.event(Event::Window {
            timestamp: 0,
            window_id: 0,
            win_event: if on {
                WindowEvent::FocusGained
            } else {
                WindowEvent::FocusLost
            },
        });
    }
    fn rows(&self) -> Vec<&str> {
        let page = self.home.menu.page();
        page.map_or(vec![], |p| {
            p.items.iter().map(|i| i.label.as_str()).collect()
        })
    }
    /// What Switch would offer, as the overlay reads it.
    fn recent(&mut self) -> Vec<String> {
        let reply = self.send(json!({"call": "/api/switch"}));
        let items = reply["items"].as_array().unwrap();
        let id = |i: &Value| {
            i["id"]
                .as_str()
                .unwrap()
                .trim_start_matches("example.")
                .into()
        };
        items.iter().map(id).collect()
    }
}
fn names(made: &[(String, Value)]) -> Vec<String> {
    let line = |(name, p): &(String, Value)| {
        let id = p["id"].as_str().or(p["appId"].as_str()).unwrap_or("");
        format!("{name} {id}")
    };
    made.iter().map(line).collect()
}

#[test]
fn back_lists_and_closes_only_the_apps_a_person_opened() {
    let mut tv = Tv::new(json!({}));
    let open = [
        "com.webos.app.home",
        PICKER,
        NATIVE,
        "com.webos.service.secret",
        "example.news",
        "example.music",
        "example.news",
        "example.films",
    ];
    tv.send(json!({"tv": {"running": open}}));
    tv.key(Keycode::AcBack);
    assert_eq!(tv.rows(), ["News", "Music", "Films", "Close all"]);
    tv.key(Keycode::Down);
    tv.key(Keycode::Return);
    assert_eq!(tv.rows(), ["News", "Films", "Close all"]);
    assert_eq!(
        names(&tv.made()),
        ["closeByAppId example.music", "removeRecent example.music"]
    );
    // An older TV has neither call and closes the plain way.
    tv.send(json!({"tv": {"missing": ["closeByAppId", "removeRecent"]}}));
    tv.key(Keycode::Down);
    tv.key(Keycode::Return);
    assert_eq!(tv.rows(), ["No apps are running"]);
    assert_eq!(tv.home.toast(), None);
    let closed = names(&tv.made());
    let plain: Vec<_> = closed.iter().filter(|c| c.starts_with("close ")).collect();
    assert_eq!(plain, ["close example.news", "close example.films"]);
    tv.key(Keycode::AcBack);
    assert_eq!(tv.home.menu.depth(), 0);
    // An app that closed by itself in the meantime.
    tv.send(json!({"tv": {"running": ["example.news"]}}));
    tv.key(Keycode::AcBack);
    tv.send(json!({"tv": {"running": []}}));
    tv.key(Keycode::Return);
    assert_eq!(tv.home.toast(), Some("Could not close"));
    assert_eq!(tv.rows(), ["No apps are running"]);
    assert!(tv.made().is_empty());
}
#[test]
fn switch_keeps_three_earlier_apps_and_drops_stale_ones() {
    let mut tv = Tv::new(json!({"hidden": ["example.hidden"]}));
    for app in ["news", "music", "hidden", "films", "games"] {
        tv.front(&format!("example.{app}"));
        // Home itself is never one of them.
        tv.front(NATIVE);
    }
    assert_eq!(tv.recent(), ["games", "films", "music"]);
    // Removed from Home: gone from Switch at once, and never started again.
    tv.home
        .run(Command::Uninstall("example.films".into()), tv.now);
    tv.settle();
    assert_eq!(tv.recent(), ["games", "music"]);
    let stale = json!({"call": "/api/launch", "body": {"id": "example.films", "fromSwitch": true}});
    assert_eq!(tv.send(stale)["returnValue"], false);
    // Removed elsewhere: the list may still be warm, but the choice is checked.
    let games = json!({"id": "example.music", "title": "Music"});
    tv.send(json!({"tv": {"apps": [games]}}));
    let stale = json!({"call": "/api/launch", "body": {"id": "example.games", "fromSwitch": true}});
    assert_eq!(tv.send(stale)["returnValue"], false);
    assert_eq!(names(&tv.made()), ["remove example.films"]);
    let good = json!({"call": "/api/launch", "body": {"id": "example.music", "fromSwitch": true}});
    assert_eq!(tv.send(good)["returnValue"], true);
}
#[test]
fn the_overlay_takes_the_remote_and_gives_it_back() {
    let mut tv = Tv::new(json!({"dock": ["example.news", "example.music", "example.films"]}));
    tv.send(json!({"tv": {"running": [PICKER]}}));
    tv.key(Keycode::Right);
    let place = tv.home.nav.focus;
    assert_eq!((place.row, place.col), (1, 1));
    let switch = Command::Action("switch".into());
    tv.home.run(switch.clone(), tv.now);
    tv.home.run(switch.clone(), tv.now);
    assert!(tv.settle().is_empty());
    let made = tv.made();
    assert_eq!(
        names(&made),
        [format!("launch {PICKER}")],
        "one press, one overlay"
    );
    assert_eq!(made[0].1["params"], json!({"panel": "switch"}));
    // OK is still down when the overlay takes over. Its release and all keys are not Home's.
    tv.half(Keycode::Return, true);
    tv.focus(false);
    for code in [
        Keycode::Return,
        Keycode::Right,
        Keycode::AcBack,
        Keycode::Num1,
    ] {
        assert_eq!(tv.half(code, true), Decision::Ignore);
        assert_eq!(tv.half(code, false), Decision::Ignore);
    }
    tv.now += 3000;
    tv.home.tick(tv.now);
    assert!(tv.settle().is_empty() && tv.made().is_empty());
    // Dismissed: the same place, nothing started, and the remote works at once.
    tv.focus(true);
    assert_eq!((tv.home.nav.focus, tv.home.menu.depth()), (place, 0));
    assert!(!tv.home.nav.hidden && tv.made().is_empty());
    tv.half(Keycode::Return, false);
    assert!(tv.settle().is_empty(), "the old press is over");
    tv.key(Keycode::Left);
    assert_ne!(tv.home.nav.focus, place);
    // Find from Switch, and Back to it. A cold overlay is told to close after use.
    tv.send(json!({"tv": {"running": []}}));
    let from_switch = json!({"calmFind": true, "calmFromSwitch": true});
    tv.focus(false);
    tv.home.relaunched(&from_switch, tv.now);
    assert!(tv.home.find.is_none());
    tv.focus(true);
    assert!(tv.home.find.is_some());
    tv.key(Keycode::AcBack);
    assert!(tv.home.find.is_none());
    let params = &tv.made()[0].1["params"];
    assert_eq!(
        params,
        &json!({"panel": "switch", "ondemand": true, "fromFind": true})
    );
    // Asked for but never shown: a later visit is an ordinary one.
    tv.focus(false);
    tv.home.relaunched(&from_switch, tv.now);
    tv.now += 60_000;
    tv.focus(true);
    assert!(tv.home.find.is_none());
    // The TV refuses the overlay.
    tv.send(json!({"tv": {"refuse": ["launch"]}}));
    tv.home.run(switch, tv.now);
    tv.settle();
    assert_eq!(tv.home.toast(), Some("Switch is unavailable"));
}

#[test]
fn the_buttons_are_tried_without_doing_anything() {
    let settings = json!({
        "dock": ["example.news", "example.music"],
        "remap": {"1037": "example.music", "1038": "example.news"},
        "presses": {"1037": {"double": "__network", "apps": {"hdmi": "__lg"}}},
    });
    let mut tv = Tv::new(settings);
    let buttons = |tv: &mut Tv| tv.send(json!({"call": "/api/presses"}))["buttons"].clone();
    let before = buttons(&mut tv);
    tv.home.run(Command::RemoteButtons, tv.now);
    tv.settle();
    let open = |tv: &mut Tv| {
        tv.send(json!({"later": 1300}));
        while tv.home.remote.index != 3 {
            tv.key(Keycode::Down);
        }
        tv.key(Keycode::Return);
        assert_eq!(tv.home.remote.mode, Mode::Try);
        // The service writes the binds in a moment of its own.
        std::thread::sleep(std::time::Duration::from_millis(30));
        for _ in 0..3 {
            tv.send(json!({"later": 1300}));
            tv.now += 800;
            tv.home.tick(tv.now);
            tv.settle();
        }
        assert!(tv.home.remote.tryout.ready);
    };
    open(&mut tv);
    let last = |tv: &Tv| {
        let l = tv.home.remote.tryout.last.clone().unwrap();
        (l.press, l.id, l.place, l.own)
    };
    // The remote's own button, as the hook reports it. Home hears of it when it asks again.
    tv.send(json!({"call": "/api/press", "body": {"code": "1038"}}));
    tv.now += 800;
    tv.home.tick(tv.now);
    tv.settle();
    assert_eq!(
        last(&tv),
        ("single", "example.news".into(), "".into(), false)
    );
    // Without the remote: the second card pretends that something is open, then the buttons.
    tv.key(Keycode::Down);
    tv.key(Keycode::Down);
    tv.key(Keycode::Return);
    assert_eq!(tv.rows(), ["Pressed once", "Pressed twice", "Held"]);
    tv.key(Keycode::Down);
    tv.key(Keycode::Return);
    assert_eq!(
        (last(&tv), tv.home.menu.depth()),
        (("double", "__network".into(), "".into(), false), 0)
    );
    tv.key(Keycode::Up);
    tv.key(Keycode::Return);
    assert_eq!(tv.rows(), ["Home", "Any HDMI device"]);
    tv.key(Keycode::Down);
    tv.key(Keycode::Return);
    assert_eq!(tv.home.remote.tryout.last, None);
    tv.key(Keycode::Down);
    tv.key(Keycode::Return);
    tv.key(Keycode::Return);
    assert_eq!(last(&tv), ("single", "".into(), "hdmi".into(), true));
    assert!(tv.made().is_empty(), "nothing is started");
    assert_eq!(buttons(&mut tv), before, "or saved");
    // Back, to the card it was opened with. The next press is a real one.
    let press = |tv: &mut Tv| {
        tv.send(json!({"call": "/api/press", "body": {"code": "1038"}}));
        tv.send(json!({"call": "/api/presses"}));
        tv.made().len()
    };
    assert_eq!(press(&mut tv), 0);
    tv.key(Keycode::AcBack);
    let r = &tv.home.remote;
    assert_eq!((r.on, r.mode, r.index), (true, Mode::List, 3));
    assert!(r.tryout.last.is_none());
    assert_eq!(press(&mut tv), 1);
    // Home is left, by a button that was not taught or by its own.
    open(&mut tv);
    tv.focus(false);
    tv.settle();
    assert_eq!((tv.home.remote.mode, press(&mut tv)), (Mode::List, 1));
    tv.focus(true);
    tv.settle();
    open(&mut tv);
    tv.key(Keycode::AcHome);
    assert_eq!((tv.home.remote.on, press(&mut tv)), (false, 1));
    tv.home.run(Command::RemoteButtons, tv.now);
    tv.settle();
    // The phone's page begins one.
    open(&mut tv);
    tv.send(json!({"call": "/api/presses", "body": {"try": true}}));
    tv.now += 800;
    tv.home.tick(tv.now);
    tv.settle();
    assert_eq!(tv.home.remote.mode, Mode::List);
    let said = "The buttons are being tried somewhere else";
    assert_eq!(tv.home.toast(), Some(said));
    // Left before the service has answered: what it began is ended as well.
    tv.home.run(Command::RemoteButtons, tv.now);
    tv.settle();
    for _ in 0..3 {
        tv.key(Keycode::Down);
    }
    tv.half(Keycode::Return, true);
    tv.half(Keycode::Return, false);
    tv.half(Keycode::AcBack, true);
    tv.half(Keycode::AcBack, false);
    tv.settle();
    assert_eq!((tv.home.remote.mode, press(&mut tv)), (Mode::List, 1));
    // An older service cannot, so there is no card for it.
    tv.home.run(Command::RemoteButtons, tv.now);
    for effect in tv.home.take_effects() {
        let Effect::Call { token, call } = effect else {
            continue;
        };
        let mut reply = tv.send(json!({"call": call.path}));
        reply.as_object_mut().unwrap().remove("tries");
        // Something was chosen for the panel of Home Assistant.
        reply["house"] = json!(true);
        tv.home.answer(token, Some(&reply), tv.now);
    }
    assert_eq!(tv.home.remote.buttons.len(), 2);
    assert!(!tv.home.remote.can_try());
    assert!(tv.home.remote.house && tv.home.target_name("__house") == "At home");
}

#[test]
fn a_button_is_taught_through_the_app_it_still_opens() {
    let mut tv = Tv::new(json!({"dock": ["example.news", "example.music"]}));
    tv.home.run(Command::RemoteButtons, tv.now);
    tv.settle();
    assert_eq!((tv.home.remote.on, tv.home.remote.mode), (true, Mode::List));
    tv.home.run(Command::Teach("example.music".into()), tv.now);
    tv.settle();
    assert_eq!(tv.home.remote.mode, Mode::Teach);
    // The button does LG's own thing once: another app comes, and Home comes back.
    tv.focus(false);
    tv.send(json!({"tv": {"pressed": 1037}}));
    std::thread::sleep(std::time::Duration::from_millis(500));
    tv.now += 5000;
    tv.home.tick(tv.now);
    assert!(tv.settle().is_empty() && tv.home.remote.mode == Mode::Teach);
    tv.focus(true);
    tv.key(Keycode::AcHome);
    tv.home.tick(tv.now);
    tv.settle();
    let r = &tv.home.remote;
    assert_eq!(
        (r.on, r.mode, r.app.as_str()),
        (true, Mode::Done, "example.music")
    );
    let taught = |code: &str, app: &str| vec![(code.to_owned(), app.to_owned())];
    assert_eq!(r.buttons, taught("1037", "example.music"));
    tv.now += 3000;
    tv.home.tick(tv.now);
    assert_eq!(tv.home.remote.mode, Mode::List);
    // Another app for it, then back to LG.
    tv.key(Keycode::Return);
    tv.key(Keycode::Return);
    let row = tv.rows().iter().position(|r| *r == "News").unwrap();
    tv.home.menu.select(row);
    tv.key(Keycode::Return);
    assert_eq!(tv.home.remote.buttons, taught("1037", "example.news"));
    assert_eq!(tv.home.toast(), Some("The button now opens News"));
    // Pressed twice and held, chosen in the button's own menu.
    tv.key(Keycode::Return);
    assert_eq!(
        tv.rows(),
        [
            "Open another app...",
            "Pressed twice",
            "Held",
            "Give it back to LG"
        ]
    );
    tv.key(Keycode::Down);
    tv.key(Keycode::Return);
    assert_eq!(tv.rows()[0], "Nothing");
    assert!(!tv.rows().contains(&"At home"), "nothing was chosen for it");
    let row = tv.rows().iter().position(|r| *r == "Network").unwrap();
    tv.home.menu.select(row);
    tv.key(Keycode::Return);
    assert_eq!(tv.home.toast(), Some("Pressed twice: Network"));
    let extra = tv.home.remote.extra("1037").unwrap();
    assert_eq!(
        (extra.double.as_str(), extra.long.as_str()),
        ("__network", "")
    );
    tv.home.run(Command::GiveBack("1037".into()), tv.now);
    tv.settle();
    assert!(tv.home.remote.buttons.is_empty() && tv.home.remote.undo);
    // The last card takes that back, with everything the button did.
    tv.key(Keycode::Down);
    tv.key(Keycode::Return);
    assert_eq!(tv.home.toast(), Some("The last change is undone"));
    assert_eq!(tv.home.remote.buttons, taught("1037", "example.news"));
    assert_eq!(tv.home.remote.extra("1037").unwrap().double, "__network");
    tv.home.run(Command::GiveBack("1037".into()), tv.now);
    tv.settle();
    // A button that must keep its own use, here volume up.
    tv.home.run(Command::Teach("example.news".into()), tv.now);
    tv.settle();
    tv.send(json!({"tv": {"pressed": 115}}));
    std::thread::sleep(std::time::Duration::from_millis(500));
    tv.now += 800;
    tv.home.tick(tv.now);
    tv.settle();
    assert!(tv.home.toast().unwrap().starts_with("This button is kept"));
    // Left while waiting: the service no longer takes the next press.
    tv.home.run(Command::Teach("example.news".into()), tv.now);
    tv.settle();
    tv.home.relaunched(&json!({"calmFind": true}), tv.now);
    tv.settle();
    assert!(!tv.home.remote.on && tv.home.find.is_some());
    assert_eq!(
        tv.send(json!({"call": "/api/remap"}))["learning"],
        Value::Null
    );
    tv.send(json!({"tv": {"blind": true}}));
    tv.home.run(Command::Teach("example.news".into()), tv.now);
    tv.settle();
    let text = "The remote cannot be read on this TV";
    assert_eq!(tv.home.toast(), Some(text));
}
#[test]
fn the_quick_panel_opens_over_home_and_warns_before_the_tv_sleeps() {
    let mut tv = Tv::new(json!({}));
    let quick = Command::Action("quick".into());
    tv.home.run(quick.clone(), tv.now);
    tv.home.run(quick.clone(), tv.now);
    tv.settle();
    let made = tv.made();
    assert_eq!(names(&made), [format!("launch {PICKER}")]);
    assert_eq!(
        made[0].1["params"],
        json!({"panel": "quick", "ondemand": true})
    );
    let mut post = |body| tv.send(json!({"call": "/api/quick", "body": body}));
    assert_eq!(
        post(json!({"picture": "cinema"}))["picture"]["value"],
        "cinema"
    );
    assert_eq!(post(json!({"sound": "movie"}))["sound"]["value"], "movie");
    assert!(post(json!({"picture": "secret"}))["error"].is_string());
    assert_eq!(post(json!({"sleep": "60"}))["sleep"]["value"], "60");
    assert_eq!(post(json!({"screen": "off"})), json!({"ok": true}));
    tv.send(json!({"later": 58 * 60_000}));
    tv.made();
    tv.send(json!({"later": 70_000}));
    let made = tv.made();
    assert_eq!(made[0].1["params"]["panel"], "sleep");
    let more = tv.send(json!({"call": "/api/quick", "body": {"sleep": "more"}}));
    assert_eq!(more["sleep"]["value"], "20");
    assert!(tv.home.take_effects().is_empty() && tv.home.toast().is_none());
    tv.send(json!({"tv": {"refuse": ["launch", "shutDown"]}}));
    tv.home.run(quick, tv.now);
    tv.settle();
    let text = "Quick settings are not available";
    assert_eq!(tv.home.toast(), Some(text));
    // The refusal of a power off is shown, and nothing is tried twice.
    tv.made();
    tv.home.run(Command::PowerOff, tv.now);
    tv.settle();
    assert_eq!(tv.home.toast(), Some("Could not power off"));
    assert_eq!(names(&tv.made()), ["shutDown "]);
}

#[test]
fn live_tv_opens_in_its_own_app_unless_it_is_switched_off() {
    let live = calm_home::catalog::LIVE_ID;
    for on in [true, false] {
        let mut tv = Tv::new(json!({
            "clock": "12",
            "options": {"liveTv": on}
        }));
        assert_eq!(tv.home.catalog().find("__live").is_some(), on);
        for (guide, params) in [
            (false, json!({"live": true})),
            (true, json!({"live": true, "guide": true})),
        ] {
            tv.home.relaunched(&params, tv.now);
            assert!(tv.settle().is_empty());
            let made = tv.made();
            if on {
                let params = json!({"live": true, "guide": guide, "clock": "12"});
                assert_eq!(
                    made,
                    [("launch".into(), json!({"id": live, "params": params}))]
                );
            } else {
                assert_eq!(made, []);
            }
        }
        tv.home.run(Command::Open("__live".into()), tv.now);
        tv.settle();
        assert_eq!(tv.made().len(), usize::from(on));
        // The app is missing: say so, and stay on Home.
        tv.send(json!({"tv": {"refuse": ["launch"]}}));
        tv.home.run(Command::Action("live".into()), tv.now);
        tv.settle();
        assert_eq!(tv.home.toast(), on.then_some("Could not open Live TV"));
    }
}

const FILE: &str = "[Interface]
PrivateKey = aGVsbG8gd29ybGQgaGVsbG8gd29ybGQgaGVsbG8gISE=
Address = 10.2.0.2/32
DNS = 10.2.0.1
[Peer]
PublicKey = c2VydmVyIHB1YmxpYyBrZXkgZm9yIHRoZSB0ZXN0cyE=
AllowedIPs = 0.0.0.0/0
Endpoint = 192.0.2.1:51820
";
#[test]
fn a_vpn_server_is_added_used_paused_and_removed() {
    let mut tv = Tv::new(json!({}));
    let state = |tv: &Tv| tv.home.vpn.now.as_ref().unwrap().state.clone();
    let rows = |tv: &Tv| {
        let page = tv.home.menu.page().unwrap();
        let text = page
            .items
            .iter()
            .map(|i| format!("{} {}", i.label, i.detail));
        text.collect::<Vec<_>>().join("|")
    };
    assert_eq!(state(&tv), "none");
    // No server yet: the button leads to the page for the phone.
    let button = Command::Action("vpn".into());
    tv.home.run(button.clone(), tv.now);
    tv.settle();
    let code = tv.home.menu.page().unwrap().items[1].label.clone();
    let phone =
        |code: &str, conf: &str| json!({"phone": {"code": code, "conf": conf, "name": "TV-NL-12"}});
    assert_eq!(tv.send(phone("nope", FILE)), 403);
    assert_eq!(tv.send(phone(&code, "not a file")), 400);
    let later = |tv: &mut Tv, ms: u64| {
        tv.now += ms;
        tv.home.tick(tv.now);
        tv.settle();
    };
    later(&mut tv, 2500);
    assert_eq!(tv.home.menu.page().unwrap().title, "Add a VPN server");
    assert_eq!(tv.send(phone(&code, FILE)), 200);
    later(&mut tv, 2500);
    assert_eq!(tv.home.toast(), Some("Server added"));
    assert!(rows(&tv).starts_with("Turn on Disabled|Server TV-NL-12|"));
    assert_eq!(tv.home.vpn_text(), "");
    // On, with the internet blocked when it drops.
    tv.made();
    tv.home.pick(tv.now);
    tv.settle();
    assert_eq!(
        (state(&tv), tv.home.vpn_text()),
        ("connected".into(), " · VPN NL".into())
    );
    assert!(rows(&tv).starts_with("Turn off Connected|"));
    tv.home.menu.select(2);
    tv.home.pick(tv.now);
    tv.settle();
    assert!(tv.home.vpn.now.as_ref().unwrap().kill);
    tv.home.menu.close();
    // An app that wants the TV's own address pauses it, the next one ends that.
    tv.home.run(Command::Options("example.news".into()), tv.now);
    let row = tv.home.menu.page().unwrap().items.len() - 1;
    tv.home.menu.select(row);
    tv.home.pick(tv.now);
    tv.settle();
    assert_eq!(tv.home.toast(), Some("News: Pause the VPN while open"));
    tv.front("example.news");
    tv.home.look_at_vpn(tv.now);
    tv.settle();
    assert_eq!(tv.home.vpn_text(), " · VPN paused");
    tv.front("example.music");
    later(&mut tv, 20_000);
    assert_eq!(state(&tv), "connected");
    // The server falls silent, comes back, then the tunnel cannot start.
    tv.send(json!({"tunnel": {"fresh": 600}}));
    later(&mut tv, 20_000);
    assert_eq!(
        (state(&tv), tv.home.vpn_text()),
        ("waiting".into(), " · VPN…".into())
    );
    tv.send(json!({"tunnel": {"fresh": 1, "fail": true}}));
    for _ in 0..2 {
        tv.home.run(button.clone(), tv.now);
        tv.settle();
    }
    assert_eq!(tv.home.toast(), Some("it broke"));
    assert_eq!(tv.home.vpn_text(), " · VPN not connected");
    tv.home.run(Command::Customise, tv.now);
    assert!(rows(&tv).contains("VPN Internet blocked: it broke"));
    tv.home.menu.close();
    // Pressed again it goes off, and works once the trouble is over.
    tv.send(json!({"tunnel": {"fail": false}}));
    for wanted in ["off", "connected"] {
        tv.home.run(button.clone(), tv.now);
        tv.settle();
        assert_eq!(state(&tv), wanted);
    }
    // Without its last server it is off for good.
    use calm_home::vpn::Do;
    tv.home.run(Command::Vpn(Do::Menu), tv.now);
    tv.settle();
    tv.home.run(Command::Vpn(Do::RemoveMenu), tv.now);
    tv.home.pick(tv.now);
    assert_eq!(rows(&tv), "Cancel |Yes, remove TV-NL-12");
    tv.home.menu.select(1);
    tv.home.pick(tv.now);
    tv.settle();
    assert_eq!((state(&tv), tv.home.menu.depth()), ("none".into(), 0));
    assert!(!tv.home.vpn.now.as_ref().unwrap().on);
}

/// Checks of parts of the service that Home does not call, written for Node.
fn checks(script: &str, least: usize) {
    let run = Process::new("node").arg(script).output().unwrap();
    let text = String::from_utf8(run.stdout).unwrap();
    assert!(run.status.success(), "{text}");
    assert!(text.lines().count() >= least, "{text}");
}
#[test]
fn voice_notifications_and_home_assistant_keep_their_secrets() {
    checks("tests/interfaces.mjs", 31);
}
#[test]
fn upkeep_works_and_the_old_takeover_stays_off() {
    checks("tests/upkeep.mjs", 18);
}
#[test]
fn the_service_knows_the_native_home_and_leaves_the_others_alone() {
    checks("tests/identity.mjs", 55);
}
#[test]
fn nothing_of_classic_is_missing_and_every_request_has_an_answer() {
    checks("tests/contract.mjs", 58);
}
