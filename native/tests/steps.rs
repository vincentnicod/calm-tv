//! The same steps through Classic's own menus (tests/steps.mjs) and the native Home,
//! with the same synthetic inventory and service replies. Everything a person would
//! see or cause is compared: menus, messages, settings, dock, toolbar and requests.
use calm_home::{
    clock::Local,
    finder::RESULTS,
    home::{Command, Effect, Home},
    profile::Snapshot,
    remote::Mode,
    startup::Display,
    store::Store,
    words::Words,
};
use sdl2::keyboard::{Keycode, Mod};
use serde_json::{Map, Value, json};
use std::{
    io::Write,
    process::{Command as Process, Stdio},
};

const KEYS: [&str; 11] = [
    "dock", "hidden", "sort", "clock", "topbar", "tiles", "hdmi", "idle", "night", "weather",
    "place",
];

/// 22 December 2026, 19:42 in Lausanne, as in tests/steps.mjs.
const TODAY: Local = Local {
    epoch: 1_797_964_920,
    offset: 3600,
    weekday: 2,
    date: 22,
    month: 11,
};

struct Play<'a> {
    home: Home,
    now: u64,
    replies: Map<String, Value>,
    scene: &'a Value,
    snapshot: Snapshot,
    calls: Vec<Value>,
    /// The message that was already there, when steps follow each other quickly.
    said: Option<String>,
}
impl<'a> Play<'a> {
    fn new(scene: &'a Value) -> Self {
        let mut snapshot: Snapshot = serde_json::from_value(scene["snapshot"].clone()).unwrap();
        snapshot.config.theme = json!({"id": "classic"});
        let words = Words::new(scene["locale"].as_str().unwrap_or("en-GB"));
        let mut home = Home::new(Display::default(), Store::open(None), words);
        let seq = home.startup.refresh(0, false).unwrap();
        home.local = Some(TODAY);
        assert!(home.receive(seq, 1, Some(&snapshot)));
        let mut play = Self {
            home,
            now: 1000,
            replies: scene["replies"].as_object().cloned().unwrap_or_default(),
            scene,
            snapshot,
            calls: vec![],
            said: None,
        };
        // Classic reads the VPN before its replies are there.
        let vpn = play.replies.remove("/api/vpn");
        play.settle();
        play.replies.extend(vpn.map(|v| ("/api/vpn".into(), v)));
        play.calls.clear();
        play
    }
    fn settle(&mut self) {
        loop {
            let effects = self.home.take_effects();
            if effects.is_empty() {
                break;
            }
            for effect in effects {
                match effect {
                    Effect::Load(seq) => {
                        self.home.receive(seq, self.now, Some(&self.snapshot));
                    }
                    Effect::Save(_)
                    | Effect::Remember(_)
                    | Effect::Settle(_)
                    | Effect::Cancel(_)
                    | Effect::Renew
                    | Effect::Greet => (),
                    Effect::Launch(to) => self.calls.push(json!(["launch", launched(&to)])),
                    Effect::Action(name) => self.calls.push(json!([name])),
                    Effect::Call { token, call } => {
                        let only_native = call.path == "/api/presses"; // unknown to this service
                        if !only_native {
                            self.calls.push(match &call.body {
                                Some(b) if call.path == "/api/launch" => started(b),
                                Some(b) => json!([call.path, b]),
                                None => json!([call.path]),
                            });
                        }
                        let reply = match self.replies.get_mut(&call.path) {
                            Some(Value::Array(list)) if list.len() > 1 => Some(list.remove(0)),
                            Some(Value::Array(list)) => list.first().cloned(),
                            _ => None,
                        };
                        let live =
                            matches!(&call.body, Some(b) if b["id"] == calm_home::catalog::LIVE_ID);
                        let reply = if live {
                            Some(json!({"returnValue": true}))
                        } else {
                            reply.filter(|r| !r.is_null())
                        };
                        self.home.answer(token, reply.as_ref(), self.now);
                    }
                }
            }
        }
    }
    fn row(&mut self, label: &str) {
        let page = self.home.menu.page_mut().expect("a menu");
        page.index = page
            .items
            .iter()
            .position(|i| i.label == label)
            .unwrap_or_else(|| panic!("no row {label} in {:?}", page.items));
    }
    fn step(&mut self, step: &str, value: &Value) {
        let pace = self.scene["pace"].as_u64();
        self.now += pace.unwrap_or(5000);
        self.home.tick(self.now);
        self.settle();
        self.calls.clear();
        self.said = self
            .home
            .toast()
            .filter(|_| pace.is_some())
            .map(str::to_owned);
        let text = value.as_str().unwrap_or("");
        match step {
            "hold" => self.home.run(Command::Options(text.into()), self.now),
            "back" => self.home.back(),
            "remote" => {
                let (key, mods) = press(text);
                self.key(key, mods);
            }
            "wait" | "poll" => {
                self.now += value.as_u64().unwrap_or(700);
                self.home.tick(self.now);
            }
            "read vpn" => self.home.look_at_vpn(self.now),
            "zero" => {
                let pad = value == 96;
                self.key(if pad { Keycode::Kp0 } else { Keycode::Num0 }, Mod::NOMOD);
            }
            "interval" => {
                self.now += 2500;
                self.home.tick(self.now);
            }
            "running" => self.key(Keycode::AcBack, Mod::NOMOD),
            "leave" => {
                self.focus(false);
                self.now += 1000;
                self.focus(true);
            }
            "relaunch" => {
                // It can reach Home before or after the window is in front.
                let early = value["inputs"] == true;
                self.focus(!early);
                self.home.relaunched(value, self.now);
                self.focus(true);
            }
            "button" => {
                let command = self.home.bar()[value.as_u64().unwrap() as usize]
                    .command
                    .clone();
                self.home.run(command, self.now);
            }
            "button options" => {
                assert!(self.home.button_menu(value.as_u64().unwrap() as usize));
            }
            "type" => {
                if self.home.find.is_none() {
                    self.home.show_find("", false, false, self.now);
                }
                let (key, mods) = press(text);
                self.key(key, mods);
            }
            "wheel" => {
                let down = value.as_f64().unwrap() > 0.;
                if let Some(find) = &mut self.home.find {
                    find.wheel(down, self.now);
                }
            }
            "phone" => self.home.phone_event(value, self.now),
            "find from switch" => self.home.show_find("", false, true, self.now),
            "apps" => {
                self.snapshot.apps = serde_json::from_value(value.clone()).unwrap();
                let seq = self.home.startup.refresh(self.now, false).unwrap();
                self.home.receive(seq, self.now, Some(&self.snapshot));
            }
            "open" => self.home.run(Command::Open(text.into()), self.now),
            "hold row" => {
                self.row(text);
                let hold = self.home.menu.focused().unwrap().hold.clone();
                self.home.run(hold.unwrap(), self.now);
            }
            "action" => self.home.run(Command::Action(text.into()), self.now),
            "pick" => {
                let w = self.home.words;
                self.row(text);
                self.home.pick(self.now);
                // Classic does it at once. Here a question comes first (tests/home.rs).
                if text == w.t("Reset customisation") {
                    self.row(w.t("Yes, reset"));
                    self.home.pick(self.now);
                }
            }
            _ => panic!("unknown step {step}"),
        }
        self.settle();
    }
    fn state(&mut self, step: &str, value: &Value) -> Value {
        let config = serde_json::to_value(self.home.config()).unwrap();
        let config: Map<String, Value> = KEYS
            .iter()
            .filter_map(|k| Some((k.to_string(), config.get(*k)?.clone())))
            .collect();
        let page = self.home.menu.page();
        let rows = page.map_or(vec![], |p| {
            p.items
                .iter()
                .map(|i| json!([i.label, i.detail, i.dim, i.icon.unwrap_or("")]))
                .collect()
        });
        let bar = self.home.bar();
        json!({
            "step": format!("{step} {}", value.as_str().map_or(value.to_string(), str::to_owned)),
            "title": page.map(|p| &p.title),
            "index": page.map(|p| p.index),
            "rows": rows,
            "find": self.find(),
            "port": self.home.memory.last_port,
            "layout": self.home.memory.find_layout,
            "inputs": self
                .snapshot_apps()
                .iter()
                .filter_map(|a| Some(json!([a.id, a.title, a.input?, a.off])))
                .collect::<Vec<_>>(),
            "depth": self.home.menu.depth(),
            "vpn": self.home.vpn_text(),
            "toast": self.home.toast().filter(|t| self.said.as_deref() != Some(t)),
            "remote": self.remote(),
            "calls": std::mem::take(&mut self.calls),
            "config": config,
            "dock": self.home.catalog().dock.iter().map(|c| json!([c.id, c.label])).collect::<Vec<_>>(),
            "bar": bar[..bar.len() - 1].iter().map(|b| json!([b.label, b.icon])).collect::<Vec<_>>(),
        })
    }
    fn focus(&mut self, on: bool) {
        use sdl2::event::{Event, WindowEvent};
        let win_event = if on {
            WindowEvent::FocusGained
        } else {
            WindowEvent::FocusLost
        };
        let (timestamp, window_id) = (0, 1);
        let event = Event::Window {
            timestamp,
            window_id,
            win_event,
        };
        self.home.event(&event, self.now, None, None);
    }
    fn key(&mut self, keycode: Keycode, keymod: Mod) {
        let (timestamp, window_id, scancode, repeat) = (0, 0, None, false);
        let keycode = Some(keycode);
        let down = sdl2::event::Event::KeyDown {
            timestamp,
            window_id,
            keycode,
            scancode,
            keymod,
            repeat,
        };
        let up = sdl2::event::Event::KeyUp {
            timestamp,
            window_id,
            keycode,
            scancode,
            keymod,
            repeat,
        };
        self.home.event(&down, self.now, None, None);
        self.home.event(&up, self.now + 40, None, None);
    }
    fn snapshot_apps(&self) -> &[calm_home::profile::App] {
        &self.home.snapshot().apps
    }
    fn remote(&self) -> Value {
        let r = &self.home.remote;
        if !r.on {
            return Value::Null;
        }
        let name = |id: &str| self.home.target_name(id);
        let list = r.mode == Mode::List;
        json!({
            "mode": match r.mode { Mode::List => "list", Mode::Teach => "teach", Mode::Done => "done", Mode::Try => "try" },
            "index": r.index,
            "buttons": r.buttons.iter().map(|(code, app)| json!([code, name(app)])).collect::<Vec<_>>(),
            "app": if list { String::new() } else { name(&r.app) },
            "blind": r.blind,
        })
    }
    /// What Find shows, as findState in tests/steps.mjs.
    fn find(&self) -> Value {
        let Some(f) = &self.home.find else {
            return Value::Null;
        };
        let w = &self.home.words;
        let (window, total) = (f.window(), f.found().len());
        let text = |on: bool, t: String| if on { t } else { String::new() };
        let place = f.focus();
        let port = |n| format!("HDMI {n}");
        json!({
            "query": f.query,
            "keys": (0..RESULTS).map(|r| f.keys(r, w)).collect::<Vec<_>>(),
            "focus": [place.row, place.col],
            "heading": w.t(if f.query.is_empty() { "Suggestions" } else { "Matches" }),
            "count": text(total > window.len(), format!("{}–{} / {total}", window.start + 1, window.end)),
            "results": f.found()[window]
                .iter()
                .map(|e| json!([e.label, e.input.map_or(String::new(), port)]))
                .collect::<Vec<_>>(),
            "empty": text(total == 0, w.t("No matches. Try a shorter name.").into()),
        })
    }
    fn all(&mut self) -> Vec<Value> {
        let steps = self.scene["steps"].as_array().unwrap();
        steps
            .iter()
            .map(|s| {
                let step = s[0].as_str().unwrap();
                self.step(step, &s[1]);
                self.state(step, &s[1])
            })
            .collect()
    }
}
fn press(name: &str) -> (Keycode, Mod) {
    let key = match name {
        "OK" => Keycode::Return,
        "Back" => Keycode::AcBack,
        name if name.chars().count() == 1 => {
            let c = name.chars().next().unwrap();
            let low = c.to_lowercase().next().unwrap();
            let shift = if c == low { Mod::NOMOD } else { Mod::LSHIFTMOD };
            return (Keycode::from_i32(low as i32).unwrap(), shift);
        }
        name => Keycode::from_name(name).unwrap(),
    };
    (key, Mod::NOMOD)
}
/// A start through the service, written as Classic's launch(id, params).
fn started(body: &Value) -> Value {
    match body.get("params") {
        // Classic shows Live TV on its own page.
        Some(p) if body["id"] == calm_home::catalog::LIVE_ID => {
            json!([if p["guide"] == true { "guide" } else { "live" }])
        }
        _ if body["fromFind"] == true => json!(["found", body["id"]]),
        Some(params) => json!(["launch", body["id"], params]),
        None => json!(["launch", body["id"]]),
    }
}
fn launched(to: &calm_home::simulator::Destination) -> String {
    use calm_home::simulator::Destination::{App, Hdmi};
    match to {
        App(id) => id.clone(),
        Hdmi(n) => format!("com.webos.app.hdmi{n}"),
    }
}
/// Parts that differ on purpose or only in how an absent value is written.
fn plain(mut state: Value) -> Value {
    let config = state["config"].as_object_mut().unwrap();
    for key in ["dock", "hidden", "tiles"] {
        let empty = config.get(key).is_some_and(|v| {
            v.as_array().is_some_and(Vec::is_empty) || v.as_object().is_some_and(Map::is_empty)
        });
        if empty {
            config.remove(key);
        }
    }
    state
}
fn compare(scenes: Value) {
    let mut node = Process::new("node")
        .arg("tests/steps.mjs")
        .env("TZ", "Europe/Zurich")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let input = serde_json::to_vec(&scenes).unwrap();
    node.stdin.take().unwrap().write_all(&input).unwrap();
    let output = node.wait_with_output().unwrap();
    assert!(output.status.success());
    let classic: Vec<Vec<Value>> = serde_json::from_slice(&output.stdout).unwrap();
    let scenes = scenes.as_array().unwrap();
    assert_eq!(classic.len(), scenes.len());
    for (scene, classic) in scenes.iter().zip(classic) {
        let native = Play::new(scene).all();
        for (n, c) in native.into_iter().zip(classic) {
            let (n, c) = (plain(n), plain(c));
            let w = Words::new(scene["locale"].as_str().unwrap());
            let customise = w.t("Customise");
            // The two rows that are always there and that Classic does not have.
            let own = [w.t("Easier to see"), w.t("Status and copies")];
            for key in c.as_object().unwrap().keys() {
                if key == "rows" && c["title"] == customise {
                    // Rows of tasks that are still open are missing, never different.
                    let all = c["rows"].as_array().unwrap();
                    let mut rest = all.iter();
                    let (ours, rows): (Vec<_>, Vec<_>) = n["rows"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .partition(|r| own.iter().any(|o| r[0] == *o));
                    assert_eq!(ours.len(), own.len(), "{}: {own:?}", scene["name"]);
                    for row in rows {
                        assert!(
                            rest.any(|r| r == row),
                            "{}: {row} in {all:?}",
                            scene["name"]
                        );
                    }
                    continue;
                }
                if key == "index" && c["title"] == customise {
                    continue;
                }
                assert_eq!(
                    n[key], c[key],
                    "{}: {key} after {} (native, then Classic)",
                    scene["name"], c["step"]
                );
            }
        }
    }
}
fn home() -> Value {
    serde_json::from_str(include_str!("../fixtures/home.json")).unwrap()
}

#[test]
fn app_options_match_classic() {
    let mut plain = home();
    for id in [0, 5, 6] {
        plain["apps"][id]["removable"] = true.into();
    }
    plain["apps"][6]["title"] =
        "News with a name that is much longer than the forty characters kept".into();
    let mut short = home();
    short["config"]["dock"] = json!(["example.cable", "gone", "example.stream"]);
    let mut fresh = home();
    fresh["config"] = json!({});
    let mut scenes = vec![];
    for locale in ["en-GB", "fr-CH", "de-CH", "nl-NL", "es-ES"] {
        let w = Words::new(locale);
        let t = |k: &str| w.t(k).to_owned();
        let mut add = |name: &str, snapshot: &Value, replies: Value, steps: Value| {
            scenes.push(
                json!({"name": format!("{name} {locale}"), "locale": locale, "places": 5,
                "snapshot": snapshot, "replies": replies, "steps": steps}),
            );
        };
        add(
            "dock",
            &plain,
            json!({}),
            json!([
                ["hold", "example.cable"],
                ["pick", t("Move left in dock")],
                ["hold", "example.cable"],
                ["pick", t("Move right in dock")],
                ["hold", "example.stream"],
                ["pick", t("Remove from dock")],
                ["hold", "example.news"],
                ["pick", t("Add to dock")],
                ["hold", "example.music"],
                ["pick", t("Add to dock...")],
                ["back", ""],
                ["pick", t("Add to dock...")],
                ["pick", "YouTube"],
                ["hold", "example.music"],
                ["pick", t("Open")]
            ]),
        );
        add(
            "short dock",
            &short,
            json!({}),
            json!([
                ["hold", "example.cable"],
                ["back", ""],
                ["hold", "example.news"],
                ["pick", t("Add to dock")]
            ]),
        );
        add(
            "automatic dock",
            &fresh,
            json!({}),
            json!([
                ["hold", "youtube.leanback.v4"],
                ["pick", t("Hide app")],
                ["hold", "example.music"],
                ["back", ""]
            ]),
        );
        add(
            "looks",
            &plain,
            json!({}),
            json!([
                ["hold", "example.news"],
                ["pick", t("Icon and name...")],
                ["pick", t("Films")],
                ["hold", "example.news"],
                ["pick", t("Icon and name...")],
                ["pick", t("The app’s own icon")],
                ["hold", "youtube.leanback.v4"],
                ["pick", t("Icon and name...")],
                ["pick", t("The app’s own icon")]
            ]),
        );
        add(
            "uninstall",
            &plain,
            json!({"/api/uninstall": [{"error": "refused"}, null, {"returnValue": true}]}),
            json!([
                ["hold", "example.music"],
                ["pick", t("Uninstall...")],
                ["pick", t("Cancel")],
                ["hold", "example.music"],
                ["pick", t("Uninstall...")],
                ["pick", t("Yes, uninstall")],
                ["hold", "example.music"],
                ["pick", t("Uninstall...")],
                ["pick", t("Yes, uninstall")],
                ["hold", "example.cable"],
                ["pick", t("Uninstall...")],
                ["pick", t("Yes, uninstall")],
                ["hold", "example.music"]
            ]),
        );
    }
    compare(scenes.into());
}

#[test]
fn toolbar_and_customise_match_classic() {
    let sky = json!({"/api/weather?city=lausanne": [{"city": "lausanne", "temp": 4, "code": 61}],
        "/api/weather?city=zurich": [null], "/api/launch": [{"returnValue": true}],
        "/api/power/off": [null, {"error": "refused"}]});
    let mut own = home();
    own["config"]["topbar"] = json!([
        {"label": "Films", "icon": "film", "app": "example.news", "params": {"page": 2}},
        {"label": "Switch", "icon": "switch", "action": "switch"},
        {"label": "Live TV", "icon": "tv", "action": "live"},
        {"label": "LG Home", "icon": "restore", "action": "lghome"},
        {"label": "Power off", "icon": "power", "action": "poweroff"},
        {"label": "Later", "icon": "later", "action": "a future action"}
    ]);
    let mut bare = own.clone();
    bare["switchAvailable"] = false.into();
    bare["config"]["options"]["liveTv"] = false.into();
    let mut scenes = vec![];
    for locale in ["en-GB", "fr-CH", "de-CH", "nl-NL", "es-ES"] {
        let w = Words::new(locale);
        let t = |k: &str| w.t(k).to_owned();
        let mut add = |name: &str, snapshot: &Value, steps: Value| {
            scenes.push(
                json!({"name": format!("{name} {locale}"), "locale": locale, "places": 5,
                "snapshot": snapshot, "replies": sky, "steps": steps}),
            );
        };
        add(
            "own buttons",
            &own,
            json!([
                ["button", 0],
                ["button options", 3],
                ["back", ""],
                ["button", 3],
                ["pick", "LG Home"],
                ["button", 3],
                ["pick", "Luma"],
                ["button", 3],
                ["pick", "Home Chooser"],
                ["button", 2],
                ["button", 4],
                ["pick", t("Cancel")],
                ["button", 4],
                ["pick", t("Yes, power off")],
                ["button", 4],
                ["pick", t("Yes, power off")],
                ["button options", 0],
                ["pick", t("Remove this button")],
                ["button options", 1]
            ]),
        );
        add(
            "few buttons",
            &bare,
            json!([
                ["button", 0],
                ["button options", 1],
                ["pick", t("Remove this button")]
            ]),
        );
        add(
            "editing buttons",
            &home(),
            json!([
                ["button", 5],
                ["pick", t("Top buttons")],
                ["pick", t("Find")],
                ["button", 4],
                ["pick", t("Top buttons")],
                ["pick", t("Add a button...")],
                ["pick", "LG Home"],
                ["button", 5],
                ["pick", t("Top buttons")],
                ["pick", t("Add a button...")],
                ["pick", t("An app...")],
                ["pick", "Spotify Music"],
                ["button", 5],
                ["button", 6],
                ["pick", t("Top buttons")],
                ["pick", t("Add a button...")],
                ["pick", t("Find")]
            ]),
        );
        add(
            "rows",
            &home(),
            json!([
                ["button", 5],
                ["pick", t("Idle screen")],
                ["pick", t("Idle screen")],
                ["pick", t("Idle screen")],
                ["pick", t("Night mode")],
                ["pick", t("Night mode")],
                ["pick", t("Weather")],
                ["pick", t("Lausanne")],
                ["button", 5],
                ["pick", t("Weather")],
                ["pick", t("Weather")],
                ["pick", t("City")],
                ["pick", t("Zurich")],
                ["button", 5],
                ["pick", t("City")],
                ["pick", t("None (fixed hours)")],
                ["button", 5],
                ["pick", t("Clock")],
                ["button", 5],
                ["pick", t("Clock")],
                ["button", 5],
                ["pick", t("Clock")],
                ["button", 5],
                ["pick", "Dock"],
                ["pick", t("App order")],
                ["button", 5],
                ["pick", t("App order")],
                ["button", 5],
                ["pick", t("Hidden apps")],
                ["pick", "Hidden"],
                ["button", 5],
                ["pick", t("Hidden apps")],
                ["pick", t("Reset customisation")]
            ]),
        );
    }
    compare(scenes.into());
}

/// The parts of a sequence are picked by a small fixed generator, so a failure repeats.
fn random_steps(seed: u64, count: usize) -> Vec<Value> {
    const KEYS: [&str; 34] = [
        "Left",
        "Right",
        "Up",
        "Down",
        "Left",
        "Right",
        "Up",
        "Down",
        "Right",
        "Down",
        "Right",
        "Down",
        "OK",
        "OK",
        "OK",
        "Backspace",
        "Delete",
        "Back",
        "Escape",
        "a",
        "e",
        "E",
        "é",
        "ü",
        "n",
        "s",
        "t",
        " ",
        "1",
        "3",
        "h",
        "d",
        "m",
        "i",
    ];
    let mut state = seed;
    let mut next = |n: usize| {
        state = state
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (state >> 33) as usize % n
    };
    (0..count)
        .map(|_| match next(12) {
            0 => json!(["wheel", if next(3) == 0 { -100 } else { 100 }]),
            _ => json!(["type", KEYS[next(KEYS.len())]]),
        })
        .collect()
}
#[test]
fn find_matches_classic_key_by_key() {
    let mut many = home();
    let apps = many["apps"].as_array_mut().unwrap();
    for (id, title) in [
        ("x.tele", "Télé-Zürich"),
        ("x.zattoo", "Zattoo"),
        ("x.arte", "ARTE"),
        ("x.see", "Seen & heard"),
        ("x.nz", "Ñandú"),
        ("x.anime", "Anime 13"),
        ("org.webosbrew.hbchannel", "Homebrew Channel"),
    ] {
        apps.push(json!({"id": id, "title": title}));
    }
    // An input pinned to Home is in both lists.
    apps.push(json!({"id": "com.webos.app.hdmi1", "title": "Console", "input": 1, "off": false}));
    let fewer = json!([many["apps"][0], many["apps"][8], many["apps"][9]]);
    let inputs = json!({"/api/inputs": [{"devices": [
        {"appId": "com.webos.app.hdmi1", "port": 1, "label": "Set-top /Box", "hdmiPlugIn": true},
        {"appId": "com.webos.app.hdmi2", "port": 2, "label": "HDMI2", "hdmiPlugIn": true},
        {"appId": "com.webos.app.hdmi3", "port": 3, "label": "PS4", "hdmiPlugIn": false},
        {"appId": "bad id", "port": 4, "label": "Bad"}
    ]}], "/api/switch/open": [{"returnValue": true}, null], "/api/launch": [{"returnValue": true}]});
    let mut scenes = vec![];
    for (i, locale) in ["en-GB", "fr-CH", "de-CH", "nl-NL", "es-ES"]
        .iter()
        .enumerate()
    {
        for round in 0..4 {
            scenes.push(
                json!({"name": format!("random {round} {locale}"), "locale": locale,
                "places": 5, "snapshot": many, "replies": inputs,
                "steps": random_steps((i * 10 + round) as u64 + 1, 220)}),
            );
        }
        scenes.push(
            json!({"name": format!("find {locale}"), "locale": locale, "places": 5,
                "snapshot": many, "replies": inputs, "steps": [
                ["button", 1],
                ["type", "z"],
                ["type", "Down"],
                ["apps", fewer],
                ["type", "OK"],
                ["type", "OK"],
                ["phone", {"action": "find", "query": "set top", "first": false}],
                ["phone", {"action": "ok"}],
                ["phone", {"action": "find", "query": "zat", "first": true}],
                ["phone", {"action": "find", "query": "nothing like it", "first": true}],
                ["phone", {"action": "left"}],
                ["phone", {"action": "down"}],
                ["phone", {"action": "ok"}],
                ["phone", {"action": "back"}],
                ["find from switch", ""],
                ["type", "Back"],
                ["find from switch", ""],
                ["type", "Back"],
                ["find from switch", ""],
                ["phone", {"action": "find", "query": "x"}],
                ["phone", {"action": "back"}],
                ["button", 1],
                ["type", "Back"]
            ]}),
        );
    }
    compare(scenes.into());
}

#[test]
fn inputs_match_classic() {
    let device = |port: u16, label: &str, on: bool, picture: bool, active: bool| {
        json!({"appId": format!("com.webos.app.hdmi{port}"), "port": port, "label": label,
            "hdmiPlugIn": on, "hdmiSignalExist": picture, "activate": active})
    };
    let console = device(1, "Console", false, false, false);
    let decoder = device(2, "UPC Boîtier décodeur /Box Internet", true, false, false);
    let plain = device(3, "HDMI3", true, false, false);
    let player = device(4, "Player", true, true, true);
    let mut own = home();
    own["config"]["dock"] = json!(["__hdmi", "youtube.leanback.v4", "example.cable"]);
    own["config"]["tiles"] = json!({});
    own["config"]["pinnedInputs"] =
        json!([{"id": "com.webos.app.hdmi4", "label": "Old", "port": 4}]);
    let apps = own["apps"].as_array_mut().unwrap();
    apps.retain(|a| a["input"].is_null());
    apps.push(json!({"id": "com.webos.app.hdmi4", "title": "Player", "input": 4, "off": false}));
    let mut scenes = vec![];
    for locale in ["en-GB", "fr-CH", "de-CH", "nl-NL", "es-ES"] {
        let w = Words::new(locale);
        let t = |k: &str| w.t(k).to_owned();
        let always = |n: u16| format!("{} HDMI {n}", w.t("Always"));
        let mut add = |name: &str, devices: Value, steps: Value| {
            let replies = json!({"/api/inputs": devices, "/api/launch": [{"returnValue": true}]});
            scenes.push(
                json!({"name": format!("{name} {locale}"), "locale": locale, "places": 5,
                "snapshot": own, "replies": replies, "steps": steps}),
            );
        };
        let all = json!([{"devices": [console, decoder, plain, player]}]);
        add(
            "card",
            all.clone(),
            json!([
                ["open", "__hdmi"],
                ["open", "__hdmi"],
                ["hold", "__hdmi"],
                ["pick", always(3)],
                ["open", "__hdmi"],
                ["hold", "__hdmi"],
                ["pick", always(1)],
                ["open", "__hdmi"],
                ["hold", "__hdmi"],
                ["pick", t("Automatic (the device that is on)")],
                ["hold", "__hdmi"],
                ["pick", t("Name...")],
                ["pick", t("Set-top box")],
                ["hold", "__hdmi"],
                ["pick", t("Name...")],
                ["pick", t("The device's own name")],
                ["hold", "__hdmi"],
                ["pick", t("All inputs...")],
                ["pick", "Console"],
                ["hold", "__hdmi"],
                ["pick", t("Remove from dock")],
                ["hold", "__hdmi"],
                ["pick", t("Hide app")]
            ]),
        );
        add(
            "choice",
            json!([{"devices": [decoder, plain]}]),
            json!([
                ["open", "__hdmi"],
                ["pick", "HDMI 3"],
                ["open", "__hdmi"],
                ["button", 2],
                ["hold row", "HDMI 3"],
                ["pick", t("Open")]
            ]),
        );
        add(
            "no answer",
            json!([null, null, null, {"devices": []}, {"devices": []}, {"devices": []}, {"devices": [console]}]),
            json!([
                ["open", "__hdmi"],
                ["button", 2],
                ["open", "__hdmi"],
                ["button", 2],
                ["hold", "__hdmi"],
                ["pick", t("All inputs...")],
                ["open", "__hdmi"]
            ]),
        );
        add(
            "pins",
            all,
            json!([
                ["open", "com.webos.app.hdmi4"],
                ["button", 2],
                ["hold row", "UPC Boîtier décodeur /Box Internet"],
                ["pick", t("Add to Home")],
                ["hold", "com.webos.app.hdmi2"],
                ["pick", t("Add to dock")],
                ["hold", "com.webos.app.hdmi2"],
                ["pick", t("Remove from Home")],
                ["hold", "com.webos.app.hdmi4"],
                ["pick", t("Remove from Home")],
                ["button", 5],
                ["pick", t("Inputs on Home")],
                ["pick", "HDMI 3"],
                ["button", 5],
                ["pick", t("Inputs on Home")],
                ["pick", "HDMI 3"],
                ["button", 5],
                ["pick", t("Inputs on Home")],
                ["pick", "Console"],
                ["hold", "com.webos.app.hdmi1"],
                ["pick", t("Icon and name...")],
                ["pick", t("Films")]
            ]),
        );
    }
    compare(scenes.into());
}

#[test]
fn running_apps_and_starts_with_a_request_match_classic() {
    let open = json!({"apps": [
        {"id": "example.news", "title": "News"},
        {"id": "example.music", "title": "Spotify"},
        {"id": "youtube.leanback.v4", "title": "YouTube"}
    ]});
    let one = json!({"apps": [{"id": "example.news", "title": "News"}]});
    let done = json!({"returnValue": true, "closed": []});
    let mut no_live = home();
    no_live["config"]["options"] = json!({"liveTv": false});
    let devices: Value = serde_json::from_str(include_str!("../fixtures/inputs.json")).unwrap();
    let mut scenes = vec![];
    for locale in ["en-GB", "fr-CH", "de-CH", "nl-NL", "es-ES"] {
        let w = Words::new(locale);
        let t = |k: &str| w.t(k).to_owned();
        let mut add = |name: &str, snapshot: &Value, replies: Value, steps: Value| {
            scenes.push(
                json!({"name": format!("{name} {locale}"), "locale": locale, "places": 5,
                "snapshot": snapshot, "replies": replies, "steps": steps}),
            );
        };
        add(
            "running",
            &home(),
            json!({"/api/running": [open, open, one, {"apps": []},
                {"apps": [], "error": "the app manager did not answer"}, null],
                "/api/running/close": [done, {"returnValue": false, "closed": []}, done, null, done]}),
            json!([
                ["running", ""],
                ["pick", "Spotify"],
                ["pick", "YouTube"],
                ["pick", "News"],
                ["back", ""],
                ["running", ""],
                ["pick", t("Close all")],
                ["pick", t("No apps are running")],
                ["back", ""],
                ["running", ""],
                ["pick", "News"],
                ["leave", ""],
                ["running", ""],
                ["back", ""],
                ["running", ""],
                ["running", ""]
            ]),
        );
        for (name, snapshot) in [
            ("started for", &home()),
            ("started without Live TV", &no_live),
        ] {
            add(
                name,
                snapshot,
                json!({"/api/inputs": [devices], "/api/running": [one],
                    "/api/switch/open": [done]}),
                json!([
                    ["relaunch", {"calmFind": true, "calmFromSwitch": true}],
                    ["type", "Back"],
                    ["relaunch", {"calmFind": true}],
                    ["type", "Back"],
                    ["running", ""],
                    ["relaunch", {"calmFind": true}],
                    ["type", "n"],
                    ["relaunch", {"inputs": true}],
                    ["relaunch", {"live": true}],
                    ["relaunch", {"live": true, "guide": true}],
                    ["back", ""],
                    ["type", "n"],
                    ["leave", ""],
                    ["relaunch", {}]
                ]),
            );
        }
    }
    compare(scenes.into());
}

#[test]
fn quick_settings_and_remote_buttons_match_classic() {
    let devices: Value = serde_json::from_str(include_str!("../fixtures/inputs.json")).unwrap();
    let given = json!([
        {"code": "600", "app": "example.news"},
        {"code": "601", "app": "com.webos.app.hdmi2"},
        {"code": "602", "app": "__quick"},
        {"code": "603", "app": "gone.away"},
        {"code": "604", "app": "com.webos.app.hdmi4"}
    ]);
    let state = |buttons: &Value, learning: Value| json!({"buttons": buttons, "learning": learning, "attached": true});
    let all = state(&given, Value::Null);
    let none = state(&json!([]), Value::Null);
    let one = json!([{"code": "700", "app": "example.music"}]);
    let learning = |name: &str| json!({"app": "example.music", "state": name, "code": ""});
    let waiting = state(&json!([]), learning("waiting"));
    let mut hidden = home();
    hidden["switchAvailable"] = true.into();
    hidden["config"]["hidden"] = json!(["example.news"]);
    let mut scenes = vec![];
    for locale in ["en-GB", "fr-CH", "de-CH", "nl-NL", "es-ES"] {
        let w = Words::new(locale);
        let t = |k: &str| w.t(k).to_owned();
        let mut add = |name: &str, snapshot: &Value, replies: Value, steps: Value| {
            scenes.push(
                json!({"name": format!("{name} {locale}"), "locale": locale, "places": 5, "pace": 100,
                "snapshot": snapshot, "replies": replies, "steps": steps}),
            );
        };
        let open = |rest: Value| {
            let mut steps = vec![json!(["button", 5]), json!(["pick", t("Remote buttons")])];
            steps.extend(rest.as_array().unwrap().iter().cloned());
            Value::from(steps)
        };
        add(
            "quick",
            &home(),
            json!({"/api/quick": [{"ok": true}, {"error": "refused"}]}),
            json!([["action", "quick"], ["action", "quick"]]),
        );
        add(
            "buttons",
            &home(),
            json!({"/api/inputs": [devices], "/api/remap": [all, {"error": "bad request"}, none, all, all, all, null]}),
            open(json!([
                ["remote", "Down"],
                ["remote", "OK"],
                ["pick", t("Open another app...")],
                ["pick", "News"],
                ["pick", t("Quick settings")],
                ["remote", "Down"],
                ["remote", "Up"],
                ["remote", "OK"],
                ["pick", t("Give it back to LG")],
                ["remote", "Down"],
                ["remote", "Down"],
                ["remote", "Down"],
                ["remote", "Down"],
                ["remote", "Down"],
                ["remote", "Down"],
                ["remote", "OK"],
                ["back", ""],
                ["remote", "Back"],
                ["button", 5],
                ["pick", t("Remote buttons")]
            ])),
        );
        add(
            "teach",
            &hidden,
            json!({"/api/inputs": [devices], "/api/remap": [none, waiting, waiting, null,
                state(&one, learning("saved")), waiting, all, waiting, state(&given, learning("taken")),
                waiting, state(&given, learning("timeout")), waiting, state(&given, learning("unsupported"))]}),
            open(json!([
                ["remote", "OK"],
                ["pick", "Spotify"],
                ["poll", 700],
                ["poll", 700],
                ["poll", 700],
                ["remote", "OK"],
                ["wait", 2600],
                ["remote", "Down"],
                ["remote", "OK"],
                ["pick", "HDMI 4"],
                ["remote", "OK"],
                ["remote", "OK"],
                ["pick", t("Quick settings")],
                ["poll", 700],
                ["remote", "Up"],
                ["remote", "Down"]
            ])),
        );
        for (name, answers) in [
            (
                "no remote",
                json!([state(&json!([]), Value::Null), {"error": "unsupported"}]),
            ),
            ("full", json!([none, {"error": "full"}])),
            ("bad", json!([none, {"error": "bad app id"}])),
            ("silent", json!([{"buttons": [], "attached": false}, null])),
        ] {
            add(
                name,
                &home(),
                json!({"/api/remap": answers}),
                open(json!([
                    ["remote", "OK"],
                    ["pick", t("Switch")],
                    ["remote", "Back"]
                ])),
            );
        }
    }
    compare(scenes.into());
}

#[test]
fn the_vpn_matches_classic() {
    let servers = json!([
        {"id": "tv-ch-12", "name": "TV-CH-12", "cc": "CH"},
        {"id": "plain", "name": "Plain", "cc": ""}
    ]);
    let vpn = |state: &str, more: Value| {
        let on = !matches!(state, "off" | "none");
        let mut v = json!({"on": on, "kill": false, "server": "tv-ch-12", "servers": servers,
            "pauseFor": [], "state": state, "blocked": false, "error": "", "paused": "", "pairing": null});
        for (key, value) in more.as_object().unwrap() {
            v[key] = value.clone();
        }
        v
    };
    let off = vpn("off", json!({}));
    let connected = vpn("connected", json!({}));
    let waiting = vpn("waiting", json!({}));
    let plain = vpn("connected", json!({"server": "plain", "kill": true}));
    let none = vpn("none", json!({"servers": [], "server": ""}));
    let paused = vpn(
        "paused",
        json!({"paused": "example.news", "pauseFor": ["example.news", "gone.away"]}),
    );
    let broken = vpn("error", json!({"error": "it broke"}));
    let blocked = vpn(
        "error",
        json!({"error": "it broke", "blocked": true, "kill": true}),
    );
    let unknown = vpn("error", json!({}));
    let one = vpn("connected", json!({"servers": [servers[0]]}));
    let refused = json!({"error": "add a server first"});
    let pair = json!({"url": "http://192.0.2.10:8770", "code": "123456", "seconds": 600});
    let paused_for = json!({"returnValue": true, "pauseFor": ["example.news"]});
    let mut snapshot = home();
    snapshot["config"]["topbar"] = json!([{"label": "VPN", "icon": "shield", "action": "vpn"}]);
    let mut scenes = vec![];
    for locale in ["en-GB", "fr-CH", "de-CH", "nl-NL", "es-ES"] {
        let w = Words::new(locale);
        let t = |k: &str| w.t(k).to_owned();
        let mut add = |name: &str, replies: Value, steps: Value| {
            scenes.push(
                json!({"name": format!("{name} {locale}"), "locale": locale, "places": 5, "pace": 100,
                "snapshot": snapshot, "replies": replies, "steps": steps}),
            );
        };
        let states = [
            &off, &connected, &waiting, &plain, &none, &paused, &broken, &blocked, &unknown,
        ];
        // Every state after the date, in Customise and in the VPN's own menu.
        for state in states.into_iter().filter(|s| **s != none) {
            add(
                state["state"].as_str().unwrap(),
                json!({"/api/vpn": [state]}),
                json!([
                    ["read vpn", ""],
                    ["button", 1],
                    ["pick", "VPN"],
                    ["pick", t("Server")],
                    ["back", ""],
                    ["pick", t("Pause for apps")],
                    ["back", ""],
                    ["back", ""],
                    ["hold", "example.news"],
                    ["back", ""],
                    ["hold", "__live"],
                    ["back", ""],
                    ["hold", "example.music"]
                ]),
            );
        }
        add(
            "changes",
            json!({"/api/vpn": [off, waiting, connected, connected, plain, broken, refused, broken, null]}),
            json!([
                ["button", 1],
                ["pick", "VPN"],
                ["pick", t("Turn on")],
                ["wait", 3000],
                ["pick", t("Block the internet if the VPN drops")],
                ["pick", t("Server")],
                ["pick", "Plain"],
                ["pick", t("Block the internet if the VPN drops")],
                ["pick", t("Turn off")],
                ["wait", 4000],
                ["pick", t("Turn off")]
            ]),
        );
        add(
            "left before it connects",
            json!({"/api/vpn": [off, waiting, connected]}),
            json!([
                ["button", 1],
                ["pick", "VPN"],
                ["pick", t("Turn on")],
                ["back", ""],
                ["back", ""],
                ["wait", 3000]
            ]),
        );
        add(
            "remove",
            json!({"/api/vpn": [connected], "/api/vpn/remove": [one, refused, none, null]}),
            json!([
                ["button", 1],
                ["pick", "VPN"],
                ["pick", t("Remove a server...")],
                ["pick", "Plain"],
                ["pick", t("Cancel")],
                ["pick", "Plain"],
                ["pick", t("Yes, remove")],
                ["pick", t("Remove a server...")],
                ["pick", "TV-CH-12"],
                ["pick", t("Yes, remove")],
                ["pick", t("Yes, remove")]
            ]),
        );
        add(
            "add the first",
            json!({"/api/vpn": [none, none, none, one], "/api/vpn/pair": [pair],
                "/api/vpn/pair/stop": [{"returnValue": true}]}),
            json!([
                ["button", 0],
                ["interval", ""],
                ["interval", ""],
                ["back", ""],
                ["interval", ""]
            ]),
        );
        add(
            "add another",
            json!({"/api/vpn": [one, connected], "/api/vpn/pair": [pair, null],
                "/api/vpn/pair/stop": [{"returnValue": true}]}),
            json!([
                ["button", 1],
                ["pick", "VPN"],
                ["pick", t("Add a server...")],
                ["interval", ""],
                ["interval", ""],
                ["pick", t("Add a server...")]
            ]),
        );
        add(
            "done",
            json!({"/api/vpn": [one], "/api/vpn/pair": [pair],
                "/api/vpn/pair/stop": [{"returnValue": true}]}),
            json!([
                ["button", 1],
                ["pick", "VPN"],
                ["pick", t("Add a server...")],
                ["pick", t("Done")],
                ["interval", ""]
            ]),
        );
        add(
            "the button",
            json!({"/api/vpn": [off, waiting, connected, connected, off, off, broken, off, refused, null]}),
            json!([
                ["button", 0],
                ["wait", 3000],
                ["button", 0],
                ["button", 0],
                ["button", 0],
                ["button", 0]
            ]),
        );
        add(
            "apps",
            json!({"/api/vpn": [connected], "/api/vpn/pause-for": [paused_for, {"returnValue": true, "pauseFor": []}, {"error": "bad app id"}, null]}),
            json!([
                ["read vpn", ""],
                ["hold", "example.news"],
                ["pick", t("Pause the VPN while open")],
                ["hold", "example.news"],
                ["pick", t("Pause the VPN while open")],
                ["hold", "example.news"],
                ["pick", t("Pause the VPN while open")],
                ["wait", 4000],
                ["hold", "example.news"],
                ["pick", t("Pause the VPN while open")]
            ]),
        );
        add(
            "lost",
            json!({"/api/vpn": [connected, null, {}]}),
            json!([
                ["read vpn", ""],
                ["read vpn", ""],
                ["read vpn", ""],
                ["read vpn", ""]
            ]),
        );
        add(
            "unreadable",
            json!({"/api/vpn": [null]}),
            json!([
                ["button", 0],
                ["button", 1],
                ["wait", 4000],
                ["pick", "VPN"]
            ]),
        );
    }
    compare(scenes.into());
}

#[test]
fn the_system_panel_matches_classic() {
    let full = json!({
        "mem": {"total": 2030392, "used": 1582332, "available": 448060},
        "swap": {"total": 614396, "used": 359172},
        "cpu": {"use": 23, "cores": 4}, "load": [1.21, 0.98, 0.8], "uptime": 7319,
        "temp": 61, "wifi": {"signal": -52, "quality": 83},
        "net": {"iface": "wlan0", "down": 2210, "up": 35},
        "storage": {"free": 1405000, "total": 2900000}, "flash": 10,
        "panel": {"hours": 3120, "refreshIn": 880, "refreshEvery": 2000, "failures": 2},
        "top": [
            {"name": "YouTube", "kb": 1301200, "cpu": 8.4, "count": 2},
            {"name": "surface-manager", "kb": 54020, "cpu": 0, "count": 1}
        ]
    });
    // An older TV without swap, wireless network, OLED counters or load.
    let mut plain = full.clone();
    for key in ["temp", "wifi", "storage", "panel"] {
        plain.as_object_mut().unwrap().remove(key);
    }
    plain["swap"] = json!({"total": 0, "used": 0});
    plain["load"] = json!([]);
    plain["uptime"] = 185.into();
    plain["net"] = json!({"iface": "eth0", "down": 0, "up": 1024});
    let mut other = plain.clone();
    other["wifi"] = full["wifi"].clone();
    other["storage"] = full["storage"].clone();
    for key in ["net", "flash"] {
        other.as_object_mut().unwrap().remove(key);
    }
    other["panel"] = json!({"hours": 12, "failures": 0});
    other["top"] = json!([]);
    other["load"] = json!([1, 0.5, 0.25]);
    let no_hours = {
        let mut v = plain.clone();
        v["panel"] = json!({"shortCount": 4});
        v
    };
    let mut scenes = vec![];
    for locale in ["en-GB", "fr-CH", "de-CH", "nl-NL", "es-ES"] {
        let mut add = |name: &str, pace: u64, replies: Value, steps: Value| {
            scenes.push(
                json!({"name": format!("{name} {locale}"), "locale": locale, "places": 5,
                "pace": pace, "snapshot": home(), "replies": replies, "steps": steps}),
            );
        };
        add(
            "readings",
            100,
            json!({"/api/system": [full, plain, other, no_hours, {"error": "x"}, full, null]}),
            json!([
                ["zero", 48],
                ["zero", 96],
                ["zero", 48],
                ["wait", 2000],
                ["wait", 2000],
                ["wait", 1000],
                ["wait", 1000],
                ["wait", 2000],
                ["wait", 2000],
                ["wait", 2000],
                ["wait", 2000],
                ["wait", 2000]
            ]),
        );
        add(
            "closed",
            100,
            json!({"/api/system": [full]}),
            json!([
                ["zero", 48],
                ["zero", 48],
                ["zero", 48],
                ["back", ""],
                ["wait", 2000],
                ["wait", 2000],
                ["zero", 48],
                ["zero", 48],
                ["zero", 48],
                ["wait", 2000]
            ]),
        );
        add(
            "too slow",
            800,
            json!({"/api/system": [full]}),
            json!([["zero", 48], ["zero", 48], ["zero", 48], ["zero", 48]]),
        );
    }
    compare(scenes.into());
}
