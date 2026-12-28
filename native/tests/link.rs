//! The native Home, its files and the service's real HTTP server together
//! (tests/server.mjs), and what happens when that service is old, away or broken.
use calm_home::{
    client::{Client, Key, Platform},
    clock::{Clock, Local},
    dashboard::{Do, Kind},
    dashboard_view,
    home::{Command, Home},
    keep::Keep,
    link::Link,
    masks,
    motion::Motion,
    profile::Profile,
    render::Painter,
    scene::Scene,
    service::Call,
    startup::Display,
    store::Store,
    words::Words,
};
use sdl2::event::{Event, WindowEvent};
use serde_json::{Value, json};
use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::{SocketAddr, TcpListener},
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::{Child, Command as Process, Stdio},
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
    time::{Duration, Instant},
};

const STOCK: &str = "com.webos.app.home";

/// A folder of one test, removed afterwards.
struct Folder(PathBuf);
impl Folder {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("calm-link-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
    fn read(&self, name: &str) -> String {
        fs::read_to_string(self.0.join(name)).unwrap_or_default()
    }
    fn json(&self, name: &str) -> Value {
        serde_json::from_str(&self.read(name)).unwrap_or(Value::Null)
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
struct Server {
    process: Child,
    port: u16,
}
impl Server {
    fn start(folder: &Folder, port: u16, old: bool) -> Self {
        let mut run = Process::new("node");
        run.arg(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/server.mjs"))
            .arg(&folder.0)
            .arg(port.to_string())
            .args(old.then_some("old"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped());
        let mut process = run.spawn().unwrap();
        let mut line = String::new();
        BufReader::new(process.stdout.take().unwrap())
            .read_line(&mut line)
            .unwrap();
        let port = line.trim().parse().unwrap();
        Self { process, port }
    }
}
impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.process.kill();
        let _ = self.process.wait();
    }
}
fn local(port: u16) -> SocketAddr {
    ([127, 0, 0, 1], port).into()
}
/// A port nothing listens on.
fn closed() -> u16 {
    let probe = TcpListener::bind(local(0)).unwrap();
    probe.local_addr().unwrap().port()
}
/// Home as main.rs starts it, on real time.
struct Tv {
    home: Home,
    link: Link,
    started: Instant,
    ahead: u64,
}
impl Tv {
    fn new(port: u16, data: PathBuf, platform: Platform) -> Self {
        let client = Client::new(local(port), platform, || ());
        let mut link = Link::new(client, Keep::open([data]));
        let mut home = Home::new(link.display(), Store::open(None), Words::new("en-GB"));
        link.restore(&mut home);
        home.load(0, false);
        Self {
            home,
            link,
            started: Instant::now(),
            ahead: 0,
        }
    }
    fn now(&self) -> u64 {
        self.started.elapsed().as_millis() as u64 + self.ahead
    }
    fn turn(&mut self) {
        let now = self.now();
        self.home.tick(now);
        self.link.settle(&mut self.home, now);
        // A Home that another app hides draws nothing.
        if !self.home.nav.hidden && self.home.drawn(now) {
            self.link.settle(&mut self.home, now);
        }
    }
    fn until(&mut self, what: &str, good: impl Fn(&Home) -> bool) {
        let end = Instant::now() + Duration::from_secs(8);
        while !good(&self.home) {
            assert!(Instant::now() < end, "never: {what}");
            self.turn();
            std::thread::sleep(Duration::from_millis(3));
        }
    }
    /// Wait for a file to have this content: on a busy computer that takes longer than a rest.
    fn saved(&mut self, folder: &Folder, file: &str, good: impl Fn(&Value) -> bool) -> Value {
        let read = || {
            let text = fs::read(folder.0.join(file)).ok()?;
            serde_json::from_slice(&text).ok().filter(&good)
        };
        self.until(file, |_| read().is_some());
        self.rest();
        folder.json(file)
    }
    /// Let everything on its way arrive, except the request that stays open. On a busy
    /// computer an app or a change can take longer than the pause. Others may be held
    /// back by the test itself.
    fn rest(&mut self) {
        let begin = Instant::now();
        let under_way = |link: &Link, keys: &[Key]| keys.iter().any(|k| link.client.busy(*k));
        for turn in 0.. {
            let time = begin.elapsed();
            let own = time < Duration::from_secs(8)
                && (under_way(&self.link, &[Key::Start]) || self.link.saving());
            let other = time < Duration::from_secs(1)
                && under_way(&self.link, &[Key::Hello, Key::Profile, Key::Picture]);
            if turn >= 60 && !own && !other {
                break;
            }
            self.turn();
            std::thread::sleep(Duration::from_millis(3));
        }
    }
    fn front(&mut self, on: bool) {
        let win_event = if on {
            WindowEvent::FocusGained
        } else {
            WindowEvent::FocusLost
        };
        let event = Event::Window {
            timestamp: 0,
            window_id: 0,
            win_event,
        };
        let now = self.now();
        self.home.event(&event, now, None, None);
        self.turn();
    }
    fn press(&mut self, key: sdl2::keyboard::Keycode) {
        let now = self.now();
        let (keymod, keycode) = (sdl2::keyboard::Mod::empty(), Some(key));
        let down = Event::KeyDown {
            timestamp: 0,
            window_id: 0,
            keycode,
            scancode: None,
            keymod,
            repeat: false,
        };
        let up = Event::KeyUp {
            timestamp: 0,
            window_id: 0,
            keycode,
            scancode: None,
            keymod,
            repeat: false,
        };
        self.home.event(&down, now, None, None);
        self.home.event(&up, now, None, None);
        self.turn();
    }
    /// Down until its long press counts, then up.
    fn hold(&mut self, key: sdl2::keyboard::Keycode) {
        let event = |down: bool| {
            let (timestamp, window_id, keycode, scancode) = (0, 0, Some(key), None);
            let (keymod, repeat) = (sdl2::keyboard::Mod::empty(), false);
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
        };
        let now = self.now();
        self.home.event(&event(true), now, None, None);
        self.ahead += 900;
        self.turn();
        let now = self.now();
        self.home.event(&event(false), now, None, None);
        self.turn();
    }
    fn dock(&self) -> Vec<String> {
        let dock = &self.home.catalog().dock;
        dock.iter().map(|c| c.id.clone()).collect()
    }
    fn run(&mut self, command: Command) {
        let now = self.now();
        self.home.run(command, now);
        self.turn();
    }
}
fn ask(client: &mut Client, call: Call) -> Option<Value> {
    client.send(Key::Ask(1), call);
    wait(client).body
}
fn wait(client: &mut Client) -> calm_home::client::Reply {
    let end = Instant::now() + Duration::from_secs(8);
    loop {
        if let Some(reply) = client.reply() {
            return reply;
        }
        assert!(Instant::now() < end, "no reply");
        std::thread::sleep(Duration::from_millis(2));
    }
}

#[test]
fn home_and_the_real_service_keep_their_settings_apart() {
    let folder = Folder::new("apart");
    let server = Server::start(&folder, 0, false);
    let data = folder.0.join("own");
    let classic = folder.read("calmtv/config.json");
    let mut tv = Tv::new(server.port, data.clone(), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    assert_eq!(tv.dock()[..2], ["example.film", "example.news"]);
    assert_eq!(tv.home.choice().id, "calm", "Classic's design comes first");
    tv.until("the TV's language", |h| h.words.language == "de");
    let seen = tv.saved(&folder, "own/profile.json", |_| true);
    assert_eq!(seen["config"]["theme"]["id"], "calm");
    assert!(
        seen["own"].is_null(),
        "the design is still Classic's: {seen}"
    );
    let first = seen["revision"].as_u64().unwrap_or(0);
    assert!(!folder.read("own/profile.json").contains("secret"));

    tv.run(Command::SetStyle("lin".into()));
    for file in ["own/profile.json", "calmtv/native/profile.json"] {
        let kept = tv.saved(&folder, file, |k| k["revision"] == first + 1);
        assert_eq!(kept["config"]["theme"]["id"], "lin", "{file}");
        assert_eq!(kept["own"], true);
        assert_eq!(kept["revision"], first + 1);
        let mode = fs::metadata(folder.0.join(file)).unwrap().permissions();
        assert_eq!(mode.mode() & 0o077, 0, "{file}");
    }
    assert_eq!(folder.read("calmtv/config.json"), classic);

    tv.run(Command::Open("example.news".into()));
    tv.rest();
    assert_eq!(folder.read("started"), "example.news\n");
    tv.run(Command::Open("example.broken".into()));
    tv.until("why it did not open", |h| h.toast().is_some());
    assert!(
        tv.home.toast().unwrap().contains("Broken"),
        "{:?}",
        tv.home.toast()
    );
    drop(tv);

    // The next start, before the service has said anything
    let tv = Tv::new(closed(), data.clone(), Platform::default());
    assert_eq!(tv.dock()[..2], ["example.film", "example.news"]);
    assert_eq!(
        (tv.home.choice().id.as_str(), tv.home.words.language),
        ("lin", "de")
    );
    drop(tv);
    // An update of the package took the files with it
    let mut tv = Tv::new(server.port, folder.0.join("new"), Platform::default());
    tv.until("the kept design", |h| h.choice().id == "lin");
    let taken = tv.saved(&folder, "new/profile.json", |k| {
        k["config"]["theme"]["id"] == "lin"
    });
    let taken = taken["revision"].as_u64().unwrap();
    assert!(taken > first);
    tv.run(Command::SetStyle("verre".into()));
    tv.saved(&folder, "calmtv/native/profile.json", |k| {
        k["revision"] == taken + 1
    });
    drop(tv);
    // The files that stayed are older: the service's copy counts
    let mut tv = Tv::new(server.port, data.clone(), Platform::default());
    assert_eq!(tv.home.choice().id, "lin");
    tv.until("the later design", |h| h.choice().id == "verre");
    drop(tv);
    // A damaged file: the one before it
    fs::write(data.join("profile.json"), "{\"schemaVersion\":1,").unwrap();
    let tv = Tv::new(closed(), data, Platform::default());
    assert_eq!(tv.home.choice().id, "lin");
    assert_eq!(folder.read("calmtv/config.json"), classic);
}

/// Requests that begin like one of these wait at the service.
fn hold(folder: &Folder, what: &str) {
    fs::write(folder.0.join("hold.new"), what).unwrap();
    fs::rename(folder.0.join("hold.new"), folder.0.join("hold")).unwrap();
}
fn asked(folder: &Folder, what: &str) -> usize {
    let list = folder.read("requests");
    list.lines().filter(|l| l.starts_with(what)).count()
}
/// The service keeps the settings of a Home whose own folder is gone.
fn seed(folder: &Folder, profile: Value) {
    fs::create_dir_all(folder.0.join("calmtv/native")).unwrap();
    let file = folder.0.join("calmtv/native/profile.json");
    fs::write(file, profile.to_string()).unwrap();
}
const WRITE: &str = "POST /api/native/profile";

#[test]
fn a_fresh_folder_takes_the_kept_settings_in_any_order() {
    // What waits, and what has to arrive first
    for (round, (held, first)) in [
        ("GET /api/native/profile", "inputs"),
        ("GET /api/inputs", "profile"),
        ("GET /api/native/profile\nGET /api/inputs", "nothing"),
        ("GET /api/native\n", "inputs"),
        ("", "nothing"),
    ]
    .into_iter()
    .enumerate()
    {
        let folder = Folder::new(&format!("fresh{round}"));
        let kept = json!({"schemaVersion": 1, "revision": 1, "own": true,
            "config": {"dock": ["example.music"], "hidden": [], "theme": {"id": "lin"}}});
        seed(&folder, kept.clone());
        hold(&folder, held);
        let server = Server::start(&folder, 0, false);
        let classic = folder.read("calmtv/config.json");
        let mut tv = Tv::new(server.port, folder.0.join("own"), Platform::default());
        tv.until("the apps", |h| h.startup.ready);
        if first == "inputs" {
            tv.until("the inputs", |h| !h.memory.inputs.is_empty());
        }
        if first == "profile" {
            tv.until("the kept design", |h| h.choice().id == "lin");
        }
        tv.rest();
        hold(&folder, "");
        tv.until(&format!("the kept design and the inputs, {held}"), |h| {
            h.choice().id == "lin" && !h.memory.inputs.is_empty()
        });
        tv.saved(&folder, "own/profile.json", |k| {
            k["config"]["theme"]["id"] == "lin"
        });
        tv.rest();
        assert_eq!(folder.json("calmtv/native/profile.json"), kept, "{held}");
        assert_eq!(asked(&folder, WRITE), 0, "{held}");
        assert_eq!(tv.dock()[0], "example.music");
        assert_eq!(folder.read("calmtv/config.json"), classic);
    }
}

/// From an empty folder to a change on each side and a restart, with the answers of the
/// service in either order. `cargo test --test link whole -- --nocapture` prints the figures.
#[test]
fn the_whole_way_of_the_settings_in_both_orders() {
    for (order, held) in [
        ("settings last", "GET /api/native/profile"),
        ("inputs last", "GET /api/inputs"),
    ] {
        let folder = Folder::new("whole");
        seed(
            &folder,
            json!({"schemaVersion": 1, "revision": 1, "own": true,
                "config": {"dock": ["example.music"], "hidden": [], "theme": {"id": "lin"}}}),
        );
        let data = folder.0.join("own");
        hold(&folder, held);
        let server = Server::start(&folder, 0, false);
        let port = server.port;
        let classic = folder.read("calmtv/config.json");
        let mut tv = Tv::new(port, data.clone(), Platform::default());
        tv.until("the apps", |h| h.startup.ready);
        tv.rest();
        hold(&folder, "");
        tv.until("both", |h| {
            h.choice().id == "lin" && !h.memory.inputs.is_empty()
        });
        tv.rest();
        let first = asked(&folder, WRITE);
        assert_eq!(
            (first, folder.json(KEPT)["revision"].as_u64()),
            (0, Some(1))
        );

        tv.run(Command::SetStyle("verre".into()));
        tv.saved(&folder, KEPT, |k| k["revision"] == 2);
        phone_sets(&server, "clock", json!("12"));
        tv.front(false);
        tv.front(true);
        tv.until("the phone's clock", |h| {
            h.config().extra.get("clock") == Some(&json!("12"))
        });
        tv.rest();
        drop((tv, server));

        // The next start with a service that answers nothing at all: what was kept here is
        // on the screen before the first answer, and starting waits for none.
        hold(&folder, "GET \nPOST ");
        let server = Server::start(&folder, port, false);
        let begin = Instant::now();
        let mut tv = Tv::new(port, data, Platform::default());
        assert_eq!(tv.home.choice().id, "verre");
        assert_eq!(tv.dock()[0], "example.music");
        tv.turn();
        let shown = begin.elapsed();
        assert!(shown < Duration::from_millis(500), "{shown:?}");
        tv.rest();
        assert_eq!(tv.home.choice().id, "verre");
        hold(&folder, "");
        tv.until("the apps", |h| h.startup.ready);
        tv.rest();

        let end = folder.json(KEPT);
        let writes = asked(&folder, WRITE);
        println!(
            "{order}: revision 1 to {}, {writes} write, design {}, first frame ready after {} ms",
            end["revision"],
            end["config"]["theme"]["id"],
            shown.as_millis()
        );
        assert_eq!((writes, end["revision"].as_u64()), (1, Some(3)));
        assert_eq!(end["config"]["theme"]["id"], "verre");
        assert_eq!(end["config"]["clock"], "12");
        assert_eq!(end["config"]["dock"][0], "example.music");
        assert_eq!(folder.read("calmtv/config.json"), classic, "{order}");
        drop(server);
    }
}

#[test]
fn what_home_sees_by_itself_is_no_change_of_the_settings() {
    let folder = Folder::new("seen");
    let server = Server::start(&folder, 0, false);
    let own = "own/profile.json";
    let mut tv = Tv::new(server.port, folder.0.join("own"), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    tv.until("the inputs", |h| !h.memory.inputs.is_empty());
    let seen = tv.saved(&folder, own, |k| k["memory"]["locale"] == "de-DE");
    // Classic's settings, only shown: nothing is claimed, here or at the service.
    assert!(
        seen["own"].is_null() && seen["revision"].is_null(),
        "{seen}"
    );
    assert!(!folder.0.join("calmtv/native").exists());
    tv.run(Command::SetStyle("lin".into()));
    let kept = tv.saved(&folder, "calmtv/native/profile.json", |k| k["own"] == true);
    assert_eq!(kept["revision"], 1);
    let dock = kept["config"]["dock"].clone();
    drop(tv);
    let written = folder.read("calmtv/native/profile.json");
    for name in ["Console", "Box"] {
        fs::write(folder.0.join("label"), name).unwrap();
        let mut tv = Tv::new(server.port, folder.0.join("own"), Platform::default());
        tv.until("the new name", |h| {
            h.memory.inputs.iter().any(|i| i.label == name)
        });
        tv.run(Command::Open("com.webos.app.hdmi1".into()));
        let mine = tv.saved(&folder, own, |k| k["memory"]["inputs"][0]["label"] == name);
        assert_eq!(mine["config"]["dock"], dock);
        assert_eq!(mine["revision"], 1, "{name}");
        assert_eq!(folder.read("calmtv/native/profile.json"), written);
    }
    assert_eq!(asked(&folder, WRITE), 1);
    // The keyboard of Find is a choice, and goes along with what was seen.
    let mut tv = Tv::new(server.port, folder.0.join("own"), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    tv.rest();
    let now = tv.now();
    tv.home.show_find("", false, false, now);
    use sdl2::keyboard::Keycode;
    for key in [Keycode::Down; 3]
        .into_iter()
        .chain([Keycode::Left; 9])
        .chain([Keycode::Return])
    {
        tv.press(key);
    }
    let kept = tv.saved(&folder, "calmtv/native/profile.json", |k| {
        k["memory"]["findLayout"] == "QWERTY"
    });
    assert_eq!(kept["revision"], 1, "no setting changed");
    assert_eq!(kept["memory"]["inputs"][0]["label"], "Box");
    assert_eq!(kept["config"]["dock"], dock);
}

/// What a paired device does with one setting, from what the service keeps now.
fn phone_sets(server: &Server, key: &str, value: Value) -> Value {
    let base = &device(server, json!({"op": "state"}))["config"];
    let mut wish = base.clone();
    wish[key] = value;
    let r = device(server, json!({"op": "save", "base": base, "config": wish}));
    assert_eq!(r["ok"], true, "{r}");
    r
}
const KEPT: &str = "calmtv/native/profile.json";
const SPARE: &str = "calmtv/native/profile.json.previous";

#[test]
fn both_sides_edit_and_nothing_is_lost() {
    let folder = Folder::new("both");
    let mut server = Server::start(&folder, 0, false);
    let port = server.port;
    let data = folder.0.join("own");
    let classic = folder.read("calmtv/config.json");
    let mut tv = Tv::new(port, data.clone(), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    tv.run(Command::SetStyle("lin".into()));
    tv.saved(&folder, KEPT, |k| k["revision"] == 1);
    drop(tv);

    // Home cannot reach the service and changes the order. A phone changes the clock.
    let offline = |id: &str| {
        let mut tv = Tv::new(closed(), data.clone(), Platform::default());
        tv.home.run(Command::SetStyle(id.into()), 0);
        tv.rest();
    };
    offline("verre");
    phone_sets(&server, "clock", json!("12"));
    drop(server);
    server = Server::start(&folder, port, false);
    let mut tv = Tv::new(port, data.clone(), Platform::default());
    tv.until("the phone's clock", |h| {
        h.config().extra.get("clock") == Some(&json!("12"))
    });
    assert_eq!(tv.home.choice().id, "verre");
    let kept = tv.saved(&folder, KEPT, |k| k["config"]["theme"]["id"] == "verre");
    assert_eq!(kept["revision"], 3, "one for each change");
    assert_eq!(kept["config"]["clock"], "12");
    assert!(tv.home.clash().is_none() && !tv.home.pending());
    drop(tv);

    // The same setting on both sides, both ways to decide it
    for (mine, id) in [(true, "aurore"), (false, "calm")] {
        offline(id);
        let r = phone_sets(&server, "theme", json!({"id": "original"}));
        let there = r["revision"].as_u64().unwrap();
        drop(server);
        server = Server::start(&folder, port, false);
        let mut tv = Tv::new(port, data.clone(), Platform::default());
        tv.until("the question", |h| {
            h.clash().is_some() && h.menu.depth() == 1
        });
        tv.rest();
        let on_disk = |file: &str| folder.json(file)["config"]["theme"]["id"].clone();
        let both = || (on_disk("own/profile.json"), on_disk(KEPT));
        assert_eq!(both(), (json!(id), json!("original")), "both are there");
        assert_eq!(tv.home.menu.focused().unwrap().label, "Abbrechen");
        // Not now, and everything is started again: still both, and asked again
        tv.press(sdl2::keyboard::Keycode::Return);
        assert_eq!(tv.home.menu.depth(), 0);
        tv.rest();
        assert_eq!(tv.home.menu.depth(), 0, "once is enough");
        drop((tv, server));
        server = Server::start(&folder, port, false);
        let mut tv = Tv::new(port, data.clone(), Platform::default());
        assert_eq!(tv.home.choice().id, id);
        tv.until("the question again", |h| h.menu.depth() == 1);
        assert_eq!(both(), (json!(id), json!("original")));
        let before = asked(&folder, WRITE);
        tv.run(Command::Settle(mine));
        let end = if mine { id } else { "original" };
        tv.until("an answer", |h| h.clash().is_none() && h.choice().id == end);
        tv.rest();
        assert_eq!(both(), (json!(end), json!(end)));
        assert_eq!(folder.json(KEPT)["revision"], there + u64::from(mine));
        assert_eq!(asked(&folder, WRITE), before + 1, "written once");
        assert!(!tv.home.pending());
        assert_eq!(folder.json(KEPT)["config"]["clock"], "12");
    }
    assert_eq!(folder.read("calmtv/config.json"), classic);
}

#[test]
fn an_answer_that_never_arrived_is_not_forgotten() {
    // Without another change on the phone it counts. With one, it was about something else.
    for again in [false, true] {
        let folder = Folder::new("unheard");
        let mut server = Server::start(&folder, 0, false);
        let port = server.port;
        let mut tv = Tv::new(port, folder.0.join("own"), Platform::default());
        tv.until("the apps", |h| h.startup.ready);
        tv.run(Command::SetStyle("lin".into()));
        tv.saved(&folder, KEPT, |k| k["revision"] == 1);
        tv.front(false);
        // Both change the design while they do not hear each other.
        phone_sets(&server, "theme", json!({"id": "original"}));
        drop(server);
        tv.home.run(Command::SetStyle("verre".into()), 0);
        tv.rest();
        server = Server::start(&folder, port, false);
        tv.front(true);
        tv.until("the question", |h| h.menu.depth() == 1);
        let first = tv.home.clash().unwrap().revision;
        drop(server);
        tv.run(Command::Settle(true));
        tv.home.menu.close();
        tv.rest();
        server = Server::start(&folder, port, false);
        if again {
            phone_sets(&server, "theme", json!({"id": "aurore"}));
        }
        tv.front(false);
        tv.front(true);
        let there = || folder.json(KEPT)["config"]["theme"]["id"].clone();
        if again {
            tv.until("another question", |h| {
                h.menu.depth() == 1 && h.clash().is_some_and(|c| c.revision > first)
            });
            tv.rest();
            assert_eq!(there(), "aurore", "nobody has chosen between these two");
            assert_eq!(tv.home.choice().id, "verre");
        } else {
            tv.until("the end of it", |h| h.clash().is_none() && !h.pending());
            assert_eq!((there(), tv.home.menu.depth()), (json!("verre"), 0));
        }
        drop(server);
    }
}

#[test]
fn after_damage_the_later_settings_count() {
    let folder = Folder::new("damage");
    let mut server = Server::start(&folder, 0, false);
    let port = server.port;
    let data = folder.0.join("own");
    let mut tv = Tv::new(port, data.clone(), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    for (id, revision) in [("lin", 1), ("verre", 2)] {
        tv.run(Command::SetStyle(id.into()));
        tv.saved(&folder, KEPT, |k| k["revision"] == revision);
        tv.until("that it is kept", |h| !h.pending());
    }
    tv.rest();
    drop(tv);
    let damage = || fs::write(folder.0.join(KEPT), "{\"schemaVersion\":1,\"rev").unwrap();
    // The service lost the last ones, which Home still has.
    damage();
    drop(server);
    server = Server::start(&folder, port, false);
    let mut tv = Tv::new(port, data.clone(), Platform::default());
    let kept = tv.saved(&folder, KEPT, |k| k["config"]["theme"]["id"] == "verre");
    assert_eq!(kept["revision"], 2);
    assert_eq!(tv.home.choice().id, "verre");
    drop(tv);
    // It lost the last ones of a phone, and still has others of it. Home has seen neither.
    phone_sets(&server, "clock", json!("12"));
    phone_sets(&server, "sort", json!("alpha"));
    damage();
    drop(server);
    let _server = Server::start(&folder, port, false);
    let mut tv = Tv::new(port, data, Platform::default());
    tv.until("the phone's clock", |h| {
        h.config().extra.get("clock") == Some(&json!("12"))
    });
    tv.rest();
    assert_eq!(asked(&folder, WRITE), 3, "Home has nothing to say about it");
}

/// On a TV Home runs as a user of its own and cannot write beside its program.
#[test]
fn without_a_folder_home_asks_for_one_and_then_keeps_everything_there() {
    let folder = Folder::new("folderless");
    let app = folder.0.join("app");
    fs::create_dir(&app).unwrap();
    let lock = |mode| fs::set_permissions(&app, fs::Permissions::from_mode(mode)).unwrap();
    lock(0o555);
    let says = |text: &str| fs::write(folder.0.join("hello"), text).unwrap();
    let asks = || {
        let list = folder.read("requests");
        let all = list.lines().filter(|l| l.starts_with("GET /api/native"));
        all.filter(|l| l.ends_with("/api/native?folder=1")).count()
    };
    says(r#"{"folder": false}"#);
    let server = Server::start(&folder, 0, false);
    let mut tv = Tv::new(server.port, app.join("data"), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    tv.run(Command::SetStyle("lin".into()));
    tv.saved(&folder, KEPT, |k| k["config"]["theme"]["id"] == "lin");
    assert_eq!(asks(), 1, "it says that it has none");
    assert!(!app.join("data").exists(), "and nobody made it");

    // the service makes it: from here on without a new start
    lock(0o755);
    says(r#"{"folder": true}"#);
    tv.front(false);
    tv.front(true);
    tv.saved(&folder, "app/data/profile.json", |k| {
        k["config"]["theme"]["id"] == "lin"
    });
    tv.until("the picture of the next start", |_| {
        Display::load(&app.join("data")).is_ok_and(|d| !d.catalog.dock.is_empty())
    });
    let before = asks();
    tv.front(false);
    tv.front(true);
    tv.rest();
    assert_eq!(asks(), before, "with a folder it does not ask again");
    drop(tv);
    drop(server);

    let tv = Tv::new(closed(), app.join("data"), Platform::default());
    assert_eq!(
        tv.home.choice().id,
        "lin",
        "the next start has the settings"
    );
    assert!(!tv.home.catalog().dock.is_empty(), "and its dock");
}

#[test]
fn only_what_the_service_can_do_is_offered() {
    let folder = Folder::new("able");
    let server = Server::start(&folder, 0, false);
    let mut tv = Tv::new(server.port, folder.0.join("own"), Platform::default());
    let says = |text: &str| fs::write(folder.0.join("hello"), text).unwrap();
    // Away and back: Home asks for the apps again, and what the service can do.
    let look = |tv: &mut Tv| {
        let hellos = || {
            let list = folder.read("requests");
            list.lines().filter(|l| *l == "GET /api/native").count()
        };
        let before = hellos();
        tv.front(false);
        tv.front(true);
        tv.until("the question", |_| hellos() > before);
        tv.rest();
    };
    let design = |file: &str| folder.json(file)["config"]["theme"]["id"].clone();
    tv.until("the apps", |h| h.startup.ready);
    tv.until("the named actions", |h| h.has_actions == Some(true));
    tv.run(Command::SetStyle("lin".into()));
    tv.saved(&folder, KEPT, |k| k["config"]["theme"]["id"] == "lin");
    let mut opened = 0;
    for (hello, style) in [
        // Replaced by one of another protocol, by one from before the range, and by one
        // that does not know the question. Nothing paused: Home never saw it gone.
        (r#"{"protocols": {"from": 3, "to": 4}}"#, "verre"),
        (r#"{"protocols": null, "protocol": 1}"#, "aurore"),
        ("none", "verre"),
    ] {
        assert!(
            tv.home.has_actions == Some(true),
            "the right one before {hello}"
        );
        says(hello);
        look(&mut tv);
        assert!(
            tv.home.has_actions == Some(false) && !tv.home.has_board,
            "{hello}"
        );
        // Settings are kept here, and nothing of ours is sent to it.
        let before = design(KEPT);
        let (writes, waits) = (
            asked(&folder, WRITE),
            asked(&folder, "GET /api/native/wait"),
        );
        tv.run(Command::SetStyle(style.into()));
        tv.saved(&folder, "own/profile.json", |k| {
            k["config"]["theme"]["id"] == style
        });
        assert_eq!(design(KEPT), before, "{hello}");
        assert_eq!(asked(&folder, WRITE), writes, "{hello}");
        assert_eq!(asked(&folder, "GET /api/native/wait"), waits, "{hello}");
        assert!(tv.home.toast().is_none(), "{hello}");
        // A saved button for the actions says so and asks nothing.
        let lists = asked(&folder, "GET /api/native/actions");
        tv.run(Command::Action("actions".into()));
        let none = tv.home.words.t("Actions are not available");
        assert_eq!(tv.home.toast(), Some(none), "{hello}");
        // It is off the screen again before the next case.
        tv.ahead += 5000;
        tv.until("the end of it", |h| h.toast().is_none());
        assert_eq!(tv.home.menu.depth(), 0, "{hello}");
        assert_eq!(asked(&folder, "GET /api/native/actions"), lists, "{hello}");
        // Apps open as ever, once.
        tv.run(Command::Open("example.film".into()));
        opened += 1;
        tv.until("the app", |_| {
            folder.read("started").lines().count() >= opened
        });
        tv.rest();
        assert_eq!(folder.read("started").lines().count(), opened, "{hello}");
        // The right one is back: what was changed meanwhile reaches it.
        fs::remove_file(folder.0.join("hello")).unwrap();
        look(&mut tv);
        tv.saved(&folder, KEPT, |k| k["config"]["theme"]["id"] == style);
    }
    // One part of it is missing
    says(r#"{"can": ["settings"]}"#);
    look(&mut tv);
    assert!(tv.home.has_actions == Some(false) && !tv.home.has_board);
    fs::remove_file(folder.0.join("hello")).unwrap();
    look(&mut tv);
    assert!(tv.home.has_actions == Some(true));
}

#[test]
fn what_there_is_does_not_hang_on_the_settings() {
    let folder = Folder::new("offers");
    let mut server = Server::start(&folder, 0, false);
    let port = server.port;
    let guest = |there: bool| {
        // As if the news of it had been missed: only the file changes.
        let file = folder.0.join("calmtv/native/guest.json");
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        if there {
            let wifi = json!({"name": "Visitors", "password": "made-up pass", "security": "wpa", "hidden": false});
            fs::write(file, wifi.to_string()).unwrap();
        } else {
            fs::remove_file(file).unwrap();
        }
    };
    // Nobody has settings of its own yet: no profile, revision 0.
    guest(true);
    let mut tv = Tv::new(port, folder.0.join("own"), Platform::default());
    tv.until("the guest Wi-Fi", |h| h.has_guest);
    tv.rest();
    assert_eq!((tv.home.has_actions, tv.home.copies), (Some(true), 0));
    assert!(!folder.0.join(KEPT).exists());
    assert_eq!(asked(&folder, WRITE), 0);

    // Both sides have the same settings, and they stay as they are.
    tv.run(Command::SetStyle("lin".into()));
    let kept = tv.saved(&folder, KEPT, |k| k["revision"] == 1);
    tv.until("that it is kept", |h| !h.pending());
    let writes = asked(&folder, WRITE);
    let again = |tv: &mut Tv| {
        tv.front(false);
        tv.front(true);
    };
    for there in [false, true, false] {
        guest(there);
        again(&mut tv);
        tv.until("the news without a revision", |h| h.has_guest == there);
    }
    // A copy of earlier settings that somebody put there
    let mut wish = device(&server, json!({"op": "state"}))["config"].clone();
    let base = wish.clone();
    wish["sort"] = json!("alpha");
    let saved = device(&server, json!({"op": "save", "config": wish, "base": base}));
    assert_eq!(saved["ok"], true, "{saved}");
    tv.until("the copy of before", |h| h.copies == 1);
    let revision = folder.json(KEPT)["revision"].clone();
    tv.rest();
    fs::remove_dir_all(folder.0.join("calmtv/native/copies")).unwrap();
    again(&mut tv);
    tv.until("that the last copy is gone", |h| h.copies == 0);

    // The next start with the same settings on both sides
    guest(true);
    drop((tv, server));
    server = Server::start(&folder, port, false);
    let mut tv = Tv::new(port, folder.0.join("own"), Platform::default());
    tv.until("the guest Wi-Fi after a start", |h| h.has_guest);
    tv.rest();
    assert_eq!(tv.home.has_actions, Some(true));
    assert_eq!(
        folder.json(KEPT)["revision"],
        revision,
        "nothing was written for it"
    );
    assert_eq!(asked(&folder, WRITE), writes);
    assert_eq!(
        kept["config"]["theme"],
        folder.json(KEPT)["config"]["theme"]
    );
    drop(server);
}

#[test]
fn an_open_list_follows_what_the_service_offers() {
    use sdl2::keyboard::Keycode;
    let folder = Folder::new("follow");
    let server = Server::start(&folder, 0, false);
    let mut tv = Tv::new(server.port, folder.0.join("own"), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    tv.until("the named actions", |h| h.has_actions == Some(true));
    tv.rest();
    let wifi = json!({"name": "Visitors", "password": "made-up pass", "security": "wpa"});
    let set = |guest: Value| device(&server, json!({"op": "guest", "guest": guest}));
    let focus = |h: &Home| h.menu.focused().and_then(|i| i.command.clone());
    let there = |h: &Home, command: &Command| {
        let page = h.menu.page().unwrap();
        page.items
            .iter()
            .any(|i| i.command.as_ref() == Some(command))
    };
    let go = |tv: &mut Tv, command: Command| {
        let page = tv.home.menu.page().unwrap();
        let rows = &page.items;
        let to = rows
            .iter()
            .position(|i| i.command.as_ref() == Some(&command));
        let (from, to) = (page.index, to.expect("the row"));
        let key = if to < from {
            Keycode::Up
        } else {
            Keycode::Down
        };
        for _ in 0..to.abs_diff(from) {
            tv.press(key);
        }
        assert_eq!(focus(&tv.home), Some(command));
    };
    // The last row stays the last row, one further down.
    tv.run(Command::Customise);
    go(&mut tv, Command::AskReset);
    let at = |h: &Home| h.menu.page().unwrap().index;
    let before = at(&tv.home);
    set(wifi.clone());
    tv.until("the row of the guest Wi-Fi", |h| there(h, &Command::Guest));
    assert_eq!(
        (focus(&tv.home), at(&tv.home)),
        (Some(Command::AskReset), before + 1)
    );
    // The row in focus goes: the one above is next, never Reset customisation.
    tv.press(Keycode::Up);
    assert_eq!(focus(&tv.home), Some(Command::Guest));
    set(Value::Null);
    tv.until("no such row", |h| !there(h, &Command::Guest));
    assert_eq!(at(&tv.home), before - 1);
    assert_ne!(focus(&tv.home), Some(Command::AskReset));
    // It changes under another list, and is right on the way back.
    go(&mut tv, Command::Buttons);
    tv.press(Keycode::Return);
    assert_eq!(tv.home.menu.depth(), 2);
    set(wifi);
    tv.until("the news", |h| h.has_guest);
    tv.press(Keycode::AcBack);
    assert!(there(&tv.home, &Command::Guest));
    assert_eq!(focus(&tv.home), Some(Command::Buttons));

    // The list of buttons to add, while the service loses its actions and gets them back
    tv.run(Command::Buttons);
    tv.run(Command::NewButton);
    let actions = |h: &Home| {
        let page = h.menu.page().unwrap();
        page.items
            .iter()
            .any(|i| matches!(&i.command, Some(Command::AddButton(b)) if b["action"] == "actions"))
    };
    assert!(actions(&tv.home));
    go(&mut tv, Command::ButtonApp);
    // An answer from before the change is held back until after it. It must not count.
    fs::write(folder.0.join("hold"), "GET /api/native\n").unwrap();
    let hello = |f: &Folder| {
        let list = f.read("requests");
        list.lines().filter(|l| *l == "GET /api/native").count()
    };
    let asked_before = hello(&folder);
    tv.home.load(tv.now(), false);
    tv.until("the first question", |_| hello(&folder) > asked_before);
    fs::write(folder.0.join("hello"), r#"{"can": ["settings"]}"#).unwrap();
    tv.home.load(tv.now(), false);
    tv.until("the second question", |_| hello(&folder) > asked_before + 1);
    fs::remove_file(folder.0.join("hold")).unwrap();
    tv.until("the actions are gone", |h| !actions(h));
    tv.rest();
    assert!(!actions(&tv.home) && !tv.home.has_guest && tv.home.copies == 0);
    assert_eq!(focus(&tv.home), Some(Command::ButtonApp));
    fs::remove_file(folder.0.join("hello")).unwrap();
    tv.home.load(tv.now(), false);
    tv.until("the actions are back", actions);
    assert_eq!(focus(&tv.home), Some(Command::ButtonApp));
}

#[test]
fn a_button_for_the_house_is_offered_once_something_was_chosen() {
    let folder = Folder::new("house");
    fs::write(folder.0.join("panels"), "").unwrap();
    let server = Server::start(&folder, 0, false);
    let mut tv = Tv::new(server.port, folder.0.join("own"), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    tv.until("the greeting", |h| h.has_actions.is_some());
    tv.rest();
    let offered = |h: &Home| {
        let page = h.menu.page().unwrap();
        page.items
            .iter()
            .any(|i| matches!(&i.command, Some(Command::AddButton(b)) if b["action"] == "house"))
    };
    let lamp = |what: &str| {
        device(
            &server,
            json!({"op": "house", "do": what, "id": "light.lamp"}),
        )
    };
    tv.run(Command::Buttons);
    tv.run(Command::NewButton);
    assert!(!offered(&tv.home), "Home Assistant is not connected");
    // Chosen, and still not connected: there is nothing to open yet.
    assert_eq!(lamp("add")["ok"], true);
    tv.rest();
    assert!(!offered(&tv.home));
    lamp("drop");
    fs::write(folder.0.join("connected"), "").unwrap();
    lamp("add");
    tv.until("the row in the open list", offered);
    choose(&mut tv, "At home");
    let bar = tv.home.bar();
    let button = bar.iter().find(|b| b.icon == "house").expect("the button");
    assert_eq!(button.label, "Zuhause");
    let press = button.command.clone();
    // One press opens the panel over Home, once.
    let started = || folder.read("started");
    tv.run(press.clone());
    tv.until("the panel", |_| started().contains("picker"));
    tv.rest();
    assert_eq!(started().lines().count(), 1);
    assert!(tv.home.toast().is_none());
    // It is offered once, and a service from before the panel leads to a word, not to nothing.
    tv.run(Command::Buttons);
    tv.run(Command::NewButton);
    assert!(!offered(&tv.home));
    fs::write(folder.0.join("drop"), "POST /api/house").unwrap();
    tv.run(press);
    let none = tv.home.words.t("At home is not available");
    tv.until("the word", |h| h.toast() == Some(none));
}

/// The labels of the open list, in German like this made-up TV.
fn rows(h: &Home) -> Vec<String> {
    let page = h.menu.page().expect("an open list");
    page.items.iter().map(|i| i.label.clone()).collect()
}
/// Go to a row of the open list with the arrows, and press OK.
fn choose(tv: &mut Tv, label: &str) {
    use sdl2::keyboard::Keycode;
    let label = tv.home.words.t(label).to_owned();
    let all = rows(&tv.home);
    let to = all.iter().position(|r| *r == label);
    let to = to.unwrap_or_else(|| panic!("no {label} in {all:?}"));
    for _ in 0..20 {
        let at = tv.home.menu.page().unwrap().index;
        match at.cmp(&to) {
            std::cmp::Ordering::Less => tv.press(Keycode::Down),
            std::cmp::Ordering::Greater => tv.press(Keycode::Up),
            std::cmp::Ordering::Equal => return tv.press(Keycode::Return),
        }
    }
    panic!("never at {label}");
}
/// From Home to Customise with the keys of the remote.
fn customise_with_keys(tv: &mut Tv) {
    use sdl2::keyboard::Keycode;
    tv.press(Keycode::Up);
    for _ in 1..tv.home.bar().len() {
        tv.press(Keycode::Right);
    }
    tv.press(Keycode::Return);
    let title = tv.home.menu.page().map(|p| p.title.clone());
    assert_eq!(title.as_deref(), Some(tv.home.words.t("Customise")));
}
#[test]
fn every_feature_is_found_with_the_keys_and_goes_again() {
    use sdl2::keyboard::Keycode;
    let folder = Folder::new("found");
    let mut server = Server::start(&folder, 0, false);
    let port = server.port;
    // Nothing is switched on by the test: what there is comes from the service.
    let start = |folder: &Folder| {
        let mut tv = Tv::new(port, folder.0.join("own"), Platform::default());
        assert!(!tv.home.has_board && !tv.home.has_guest && tv.home.has_actions.is_none());
        tv.until("the apps", |h| h.startup.ready);
        tv.until("what the service can do", |h| h.has_actions.is_some());
        tv.rest();
        tv
    };
    let back = |tv: &mut Tv| {
        while tv.home.menu.page().is_some() {
            tv.press(Keycode::AcBack);
        }
        // Down to the dock again
        tv.press(Keycode::Down);
    };
    let expected = |tv: &Tv, more: &[&str]| -> Vec<String> {
        let always = [
            "Style",
            "Remote buttons",
            "Home",
            "Inputs on Home",
            "VPN",
            "Idle screen",
            "Night mode",
            "City",
            "Easier to see",
            "Weather",
            "Dock",
            "Top buttons",
            "Hidden apps",
            "App order",
            "Clock",
            "Status and copies",
        ];
        let all = always.iter().chain(more).chain(&["Reset customisation"]);
        all.map(|l| tv.home.words.t(l).to_owned()).collect()
    };
    let mut tv = start(&folder);
    customise_with_keys(&mut tv);
    assert_eq!(rows(&tv.home), expected(&tv, &["Dashboard"]));
    // The dashboard is off, so it has no button yet. The actions can have one.
    let name = |tv: &Tv, label: &str| tv.home.words.t(label).to_owned();
    choose(&mut tv, "Top buttons");
    choose(&mut tv, "Add a button...");
    let (board, actions) = (name(&tv, "Dashboard"), name(&tv, "Actions"));
    assert!(rows(&tv.home).contains(&actions) && !rows(&tv.home).contains(&board));
    choose(&mut tv, "Actions");
    let bar = |h: &Home| h.bar().into_iter().map(|b| b.label).collect::<Vec<_>>();
    assert!(bar(&tv.home).contains(&actions));
    back(&mut tv);
    customise_with_keys(&mut tv);
    choose(&mut tv, "Dashboard");
    choose(&mut tv, "Dashboard");
    assert!(bar(&tv.home).contains(&board));
    back(&mut tv);
    tv.until("that it is kept", |h| !h.pending());

    // A paired device sets up the Wi-Fi for guests and changes a setting.
    let wifi = json!({"name": "Visitors", "password": "made-up pass", "security": "wpa"});
    device(&server, json!({"op": "guest", "guest": wifi}));
    let base = device(&server, json!({"op": "state"}))["config"].clone();
    let mut wish = base.clone();
    wish["sort"] = json!("alpha");
    let saved = device(&server, json!({"op": "save", "config": wish, "base": base}));
    assert_eq!(saved["ok"], true, "{saved}");
    tv.until("both", |h| h.has_guest && h.copies > 0);
    tv.rest();
    let every = ["Dashboard", "Guest Wi-Fi", "Earlier settings"];
    customise_with_keys(&mut tv);
    let mut after_edit = expected(&tv, &every);
    after_edit.push(name(&tv, "Settings saved"));
    tv.until("the local save", |h| shows_save(h, "Settings saved"));
    assert_eq!(rows(&tv.home), after_edit);
    // Each of them opens.
    choose(&mut tv, "Earlier settings");
    let title = name(&tv, "Earlier settings");
    tv.until("the earlier settings", |h| {
        h.menu.page().is_some_and(|p| p.title == title)
    });
    tv.press(Keycode::AcBack);
    choose(&mut tv, "Guest Wi-Fi");
    tv.until("the code", |h| h.guest.is_some());
    tv.press(Keycode::AcBack);
    drop((tv, server));

    // The same after a restart, then without the Wi-Fi and the last copy.
    server = Server::start(&folder, port, false);
    let mut tv = start(&folder);
    customise_with_keys(&mut tv);
    assert_eq!(rows(&tv.home), expected(&tv, &every));
    drop((tv, server));
    fs::remove_file(folder.0.join("calmtv/native/guest.json")).unwrap();
    fs::remove_dir_all(folder.0.join("calmtv/native/copies")).unwrap();
    server = Server::start(&folder, port, false);
    let mut tv = start(&folder);
    customise_with_keys(&mut tv);
    assert_eq!(rows(&tv.home), expected(&tv, &["Dashboard"]));
    // What was chosen is still there, each once, so neither is offered again.
    let has = |label: &String| bar(&tv.home).iter().filter(|b| *b == label).count();
    assert_eq!((has(&board), has(&actions)), (1, 1));
    choose(&mut tv, "Top buttons");
    choose(&mut tv, "Add a button...");
    assert!(!rows(&tv.home).contains(&actions) && !rows(&tv.home).contains(&board));
    drop(server);
}

#[test]
fn a_full_bar_is_the_same_after_all_that_can_happen_to_it() {
    let folder = Folder::new("bar");
    // Twelve different buttons, one of an app that is not on this TV and Live TV, which is off.
    let mut bar: Vec<Value> = (0..12)
        .map(|n| json!({"label": format!("Own {n}"), "icon": "film", "app": "example.film", "params": {"list": n}}))
        .collect();
    bar[2] = json!({"label": "Live TV", "icon": "tv", "action": "live"});
    bar[7] = json!({"label": "Gone", "icon": "music", "app": "example.removed"});
    let kept = folder.0.join(KEPT);
    fs::create_dir_all(kept.parent().unwrap()).unwrap();
    let profile =
        json!({"schemaVersion": 1, "revision": 5, "own": true, "config": {"topbar": bar}});
    fs::write(&kept, profile.to_string()).unwrap();
    // The service decides whether there is Live TV.
    let options = json!({"options": {"liveTv": false}});
    fs::write(folder.0.join("calmtv/config.json"), options.to_string()).unwrap();
    let mut server = Server::start(&folder, 0, false);
    let port = server.port;
    let start = || {
        let mut tv = Tv::new(port, folder.0.join("own"), Platform::default());
        tv.until("the buttons", |h| h.config().topbar.is_some());
        tv.until("what the service can do", |h| h.has_board);
        tv.rest();
        tv
    };
    let same = |tv: &Tv, bar: &Vec<Value>, when: &str| {
        assert_eq!(
            tv.home.config().topbar.as_ref(),
            Some(bar),
            "{when}, on Home"
        );
        assert_eq!(
            folder.json(KEPT)["config"]["topbar"],
            json!(bar),
            "{when}, kept"
        );
    };
    let mut tv = start();
    same(&tv, &bar, "at first");
    let hidden = tv.home.bar().iter().all(|b| b.label != "Live TV");
    assert!(hidden && tv.home.bar().len() == 12, "eleven and Customise");
    let turn = |tv: &mut Tv, on: bool| tv.run(Command::Board(calm_home::dashboard::Do::Turn(on)));
    let full = tv.home.words.t("The top bar is full");
    let revision = folder.json(KEPT)["revision"].clone();
    turn(&mut tv, true);
    assert_eq!(tv.home.menu.page().map(|p| p.title.as_str()), Some(full));
    tv.press(sdl2::keyboard::Keycode::Return); // keep them
    tv.rest();
    assert_eq!(
        folder.json(KEPT)["revision"],
        revision,
        "nothing was written"
    );
    same(&tv, &bar, "after no");
    // The service goes and comes back, then both start again.
    drop(server);
    tv.front(false);
    tv.front(true);
    tv.rest();
    server = Server::start(&folder, port, false);
    tv.front(false);
    tv.front(true);
    tv.until("the service again", |h| h.has_board && h.startup.ready);
    tv.rest();
    same(&tv, &bar, "after a pause of the service");
    // One is chosen, and all of it survives the same.
    turn(&mut tv, true);
    let gone = |h: &Home| h.menu.focused().is_some_and(|i| i.label == "Own 9");
    for _ in 0..12 {
        if !gone(&tv.home) {
            tv.press(sdl2::keyboard::Keycode::Down);
        }
    }
    assert!(gone(&tv.home));
    tv.press(sdl2::keyboard::Keycode::Return);
    bar[9] = json!({"label": "Dashboard", "icon": "grid", "action": "dashboard"});
    let with = json!(bar);
    tv.saved(&folder, KEPT, |k| k["config"]["topbar"] == with);
    assert_eq!(folder.json(KEPT)["config"]["dashboard"]["on"], true);
    same(&tv, &bar, "after yes");
    drop((tv, server));
    server = Server::start(&folder, port, false);
    let mut tv = start();
    same(&tv, &bar, "after a restart");
    turn(&mut tv, true);
    tv.rest();
    same(&tv, &bar, "turned on twice");
    turn(&mut tv, false);
    bar.remove(9);
    let without = json!(bar);
    tv.saved(&folder, KEPT, |k| k["config"]["topbar"] == without);
    same(&tv, &bar, "turned off");
    drop(server);
}

/// The settings of a newer version, as its service keeps them.
fn later_settings() -> Value {
    json!({
        "schemaVersion": 1, "revision": 7, "own": true, "laterEnvelope": {"a": [1, {"b": 2.5}]},
        "config": {
            "dock": ["example.film"], "hidden": [], "sort": "alpha", "clock": "24",
            "tiles": {"example.film": {"label": "Cinema", "icon": "film", "later": 42}},
            "topbar": [{"label": "Own", "icon": "film", "app": "example.film", "later": [1]}],
            "dashboard": {"on": false, "later": 5, "widgets": [
                {"kind": "clock", "x": 0, "y": 0, "w": 2, "h": 1, "later": 2},
                {"kind": "future", "x": 1, "later": 3}]},
            "laterSetting": {"deep": [{"x": null}, "ä"]},
        },
        "memory": {"laterMemory": {"b": 2}},
    })
}
#[test]
fn later_settings_survive_edits_restarts_and_damage() {
    let folder = Folder::new("later");
    let mut wanted = later_settings();
    fs::create_dir_all(folder.0.join("calmtv/native")).unwrap();
    fs::write(folder.0.join(KEPT), wanted.to_string()).unwrap();
    let mut server = Server::start(&folder, 0, false);
    let port = server.port;
    let start = || {
        let mut tv = Tv::new(port, folder.0.join("own"), Platform::default());
        tv.until("the settings", |h| {
            h.config().extra.contains_key("laterSetting")
        });
        tv.rest();
        tv
    };
    // The same on Home, in its own file and in the service's, and what Home remembers.
    let check = |tv: &mut Tv, wanted: &Value, when: &str| {
        tv.until(when, |h| {
            !h.pending() && json!(h.revision()) == wanted["revision"]
        });
        tv.rest();
        let here = serde_json::to_value(tv.home.profile()).unwrap();
        for (one, place) in [
            (here, "on Home"),
            (folder.json("own/profile.json"), "in its file"),
            (folder.json(KEPT), "at the service"),
        ] {
            for part in ["config", "revision", "laterEnvelope"] {
                assert_eq!(one[part], wanted[part], "{when}, {place}");
            }
            let later = &one["memory"]["laterMemory"];
            assert_eq!(*later, wanted["memory"]["laterMemory"], "{when}, {place}");
        }
    };
    let mut tv = start();
    check(&mut tv, &wanted, "taken over");
    // Changed on the TV
    tv.run(Command::Step(calm_home::customise::Setting::Clock));
    wanted["config"]["clock"] = tv.home.config().extra["clock"].clone();
    wanted["revision"] = 8.into();
    check(&mut tv, &wanted, "after a change here");
    // On a paired device: another order, another name, one more button and widget
    let base = device(&server, json!({"op": "state"}))["config"].clone();
    assert!(
        !base.to_string().contains("ater"),
        "a device is not told: {base}"
    );
    let mut wish = base.clone();
    wish["sort"] = "usage".into();
    wish["tiles"]["example.film"]["label"] = "Films".into();
    let find = json!({"label": "Find", "icon": "search", "action": "find"});
    wish["topbar"]
        .as_array_mut()
        .unwrap()
        .insert(0, find.clone());
    wish["dashboard"]["widgets"]
        .as_array_mut()
        .unwrap()
        .push(json!({"kind": "sun"}));
    let saved = device(&server, json!({"op": "save", "base": base, "config": wish}));
    assert_eq!(saved["ok"], true, "{saved}");
    let config = &mut wanted["config"];
    config["sort"] = "usage".into();
    config["tiles"]["example.film"]["label"] = "Films".into();
    config["topbar"].as_array_mut().unwrap().insert(0, find);
    config["dashboard"]["widgets"]
        .as_array_mut()
        .unwrap()
        .push(json!({"kind": "sun"}));
    wanted["revision"] = 9.into();
    check(&mut tv, &wanted, "after a change on a device");
    drop((tv, server));
    server = Server::start(&folder, port, false);
    let mut tv = start();
    check(&mut tv, &wanted, "after a restart");
    // Home's own file cannot be read any more, then the service's: the other side has it.
    for file in ["own/profile.json", KEPT] {
        drop((tv, server));
        fs::write(folder.0.join(file), "{\"schemaVersion\": 1, \"conf").unwrap();
        server = Server::start(&folder, port, false);
        tv = start();
        tv.run(Command::Step(calm_home::customise::Setting::Clock));
        wanted["config"]["clock"] = tv.home.config().extra["clock"].clone();
        tv.until("both agree", |h| !h.pending());
        tv.rest();
        wanted["revision"] = folder.json(KEPT)["revision"].clone();
        check(&mut tv, &wanted, file);
    }
    // A schema that nobody here can read is refused, and what is kept stays.
    let kept = folder.read(KEPT);
    let before = folder.read(SPARE);
    let mut other = wanted.clone();
    other["schemaVersion"] = 2.into();
    let mut client = Client::new(local(port), Platform::default(), || ());
    let call = Call::post("/api/native/profile", json!({"profile": other}));
    let reply = ask(&mut client, call);
    assert!(reply.is_none_or(|r| r["returnValue"] != true));
    assert_eq!(folder.read(KEPT), kept);
    assert_eq!(folder.read(SPARE), before);
    // Such files are there after going back to this version: the last readable copy counts
    // on both sides, and the next change does not write over it.
    drop((tv, server));
    for file in ["own/profile.json", KEPT] {
        fs::write(folder.0.join(file), other.to_string()).unwrap();
    }
    server = Server::start(&folder, port, false);
    let mut tv = start();
    tv.run(Command::SetStyle("verre".into()));
    tv.until("that it is kept", |h| !h.pending());
    tv.rest();
    assert_eq!(
        folder.json(KEPT)["config"]["laterSetting"],
        wanted["config"]["laterSetting"]
    );
    // The copy beside it was never written over with what nobody can read.
    for file in ["own/profile.json", "own/profile.previous.json", KEPT, SPARE] {
        let one = folder.json(file);
        assert_eq!(one["schemaVersion"], 1, "{file}");
        assert_eq!(one["laterEnvelope"], wanted["laterEnvelope"], "{file}");
        assert_eq!(
            one["config"]["laterSetting"], wanted["config"]["laterSetting"],
            "{file}"
        );
    }
    drop((tv, server));
}

/// The service carries out the next request like this one, and its answer gets lost.
fn lose(folder: &Folder, what: &str) {
    fs::write(folder.0.join("drop.new"), what).unwrap();
    fs::rename(folder.0.join("drop.new"), folder.0.join("drop")).unwrap();
}

#[test]
fn a_lost_answer_writes_nothing_twice_and_hides_nothing() {
    let folder = Folder::new("lost");
    let mut server = Server::start(&folder, 0, false);
    let port = server.port;
    let data = folder.0.join("own");
    let clock = |h: &Home| h.config().extra.get("clock").cloned();
    let mut tv = Tv::new(port, data.clone(), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    tv.rest();

    // Kept by the service, but Home does not hear it. It looks again by itself.
    lose(&folder, WRITE);
    tv.run(Command::SetStyle("lin".into()));
    tv.saved(&folder, KEPT, |k| k["revision"] == 1);
    let written = folder.read(KEPT);
    tv.until("that it has arrived", |h| !h.pending());
    tv.rest();
    assert_eq!(folder.read(KEPT), written);
    assert_eq!(asked(&folder, WRITE), 1, "no second try was needed");

    // Lost again, and Home is switched off before it can look
    lose(&folder, WRITE);
    tv.run(Command::SetStyle("verre".into()));
    let there = || folder.json(KEPT)["config"]["theme"]["id"].clone();
    while there() != "verre" {
        std::thread::sleep(Duration::from_millis(3));
    }
    drop((tv, server));
    let written = folder.read(KEPT);
    let mine = folder.json("own/profile.json");
    assert_eq!(mine["config"]["theme"]["id"], "verre");
    assert_eq!(
        mine["base"]["config"]["theme"]["id"], "lin",
        "still pending"
    );
    server = Server::start(&folder, port, false);
    let mut tv = Tv::new(port, data.clone(), Platform::default());
    assert!(tv.home.pending());
    tv.until("that it has arrived", |h| !h.pending());
    tv.rest();
    assert_eq!(folder.read(KEPT), written);
    assert_eq!(asked(&folder, WRITE), 2);

    // Lost, then a phone changes something Home has not seen, then Home changes more
    lose(&folder, WRITE);
    tv.run(Command::SetStyle("aurore".into()));
    while there() != "aurore" {
        std::thread::sleep(Duration::from_millis(3));
    }
    phone_sets(&server, "clock", json!("12"));
    drop(server);
    tv.home.run(Command::Order, 0);
    tv.rest();
    server = Server::start(&folder, port, false);
    tv.front(false);
    tv.front(true);
    tv.until("everything", |h| {
        clock(h) == Some(json!("12")) && !h.pending()
    });
    let kept = tv.saved(&folder, KEPT, |k| k["config"]["sort"] == "alpha");
    assert_eq!(kept["config"]["theme"]["id"], "aurore");
    assert_eq!(kept["config"]["clock"], "12");
    assert_eq!(kept["revision"], 5, "design, design, design, clock, order");
    assert!(tv.home.clash().is_none());
    assert_eq!(folder.json("own/profile.json")["base"]["revision"], 5);
    let writes = asked(&folder, WRITE);

    // Restarts on both sides and returns to Home: nothing is left to do
    for _ in 0..2 {
        drop(tv);
        drop(server);
        server = Server::start(&folder, port, false);
        tv = Tv::new(port, data.clone(), Platform::default());
        tv.until("the apps", |h| h.startup.ready);
        tv.front(false);
        tv.front(true);
        tv.rest();
    }
    assert_eq!(asked(&folder, WRITE), writes);
    assert_eq!(folder.json(KEPT)["revision"], 5);
}

#[test]
fn a_start_with_a_request_reaches_home() {
    let folder = Folder::new("request");
    let server = Server::start(&folder, 0, false);
    let mut tv = Tv::new(server.port, folder.0.join("own"), Platform::default());
    let mut other = Client::new(local(server.port), Platform::default(), || ());
    let mut start = |params: Value| {
        let reply = ask(&mut other, Call::launch(STOCK, params)).unwrap();
        assert_eq!(reply["returnValue"], true, "{reply}");
    };
    tv.until("the apps", |h| h.startup.ready);
    tv.rest();
    start(json!({"inputs": true}));
    tv.until("the inputs", |h| h.menu.depth() == 1);
    start(json!({"calmFind": true}));
    tv.until("Find", |h| h.find.is_some());
    // Away: the request waits at the service until Home is back in front
    tv.front(false);
    tv.rest();
    start(json!({"inputs": true}));
    tv.rest();
    assert_eq!(tv.home.menu.depth(), 0);
    tv.front(true);
    tv.until("the inputs after the return", |h| h.menu.depth() == 1);
    // The service was restarted
    let port = server.port;
    drop(server);
    let _server = Server::start(&folder, port, false);
    tv.home.menu.close();
    tv.front(false);
    tv.front(true);
    tv.rest();
    start(json!({"calmFind": true}));
    tv.until("Find after a new start of the service", |h| {
        h.find.is_some()
    });
}

#[test]
fn an_older_service_still_works() {
    let folder = Folder::new("older");
    let server = Server::start(&folder, 0, true);
    let mut tv = Tv::new(server.port, folder.0.join("own"), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    tv.run(Command::SetStyle("lin".into()));
    tv.saved(&folder, "own/profile.json", |k| {
        k["config"]["theme"]["id"] == "lin"
    });
    assert!(!folder.0.join("calmtv/native").exists());
    tv.run(Command::Open("example.film".into()));
    tv.rest();
    assert_eq!(folder.read("started"), "example.film\n");
    // A setting it has never heard of stays in Home, also after a new start.
    tv.run(Command::Easier(Some((0, true))));
    tv.saved(&folder, "own/profile.json", |k| {
        k["config"]["easier"]["contrast"] == "strong"
    });
    drop(tv);
    let mut tv = Tv::new(server.port, folder.0.join("own"), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    tv.rest();
    assert!(tv.home.easier().contrast);
}
#[test]
fn what_is_easier_to_see_survives_a_restart_and_comes_from_a_phone() {
    let folder = Folder::new("easier");
    let server = Server::start(&folder, 0, false);
    let mut tv = Tv::new(server.port, folder.0.join("own"), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    tv.run(Command::Easier(Some((2, true))));
    tv.saved(&folder, KEPT, |k| k["config"]["easier"]["text"] == "large");
    drop(tv);
    let mut tv = Tv::new(server.port, folder.0.join("own"), Platform::default());
    assert!(tv.home.easier().text, "before the service answers");
    tv.until("the apps", |h| h.startup.ready);
    tv.rest();
    assert!(tv.home.easier().text);
    phone_sets(&server, "easier", json!({"focus": "clear"}));
    tv.until("the phone's choice", |h| {
        let now = h.easier();
        now.focus && !now.text
    });
}

fn icon(folder: &Folder, name: &str, colour: [u8; 3]) {
    let picture = image::RgbaImage::from_pixel(130, 130, {
        let [r, g, b] = colour;
        image::Rgba([r, g, b, 255])
    });
    let _ = fs::create_dir(folder.0.join("icons"));
    let file = folder.0.join("icons").join(name.to_owned() + ".png");
    picture.save(file).unwrap();
}
#[test]
fn icons_arrive_after_the_first_picture_and_stay_for_the_next_start() {
    let folder = Folder::new("icons");
    for (i, name) in ["film", "music", "a", "b", "c", "d", "e"]
        .iter()
        .enumerate()
    {
        icon(&folder, name, [200, 20 * i as u8, 40]);
    }
    fs::write(folder.0.join("icons/broken.png"), "no picture").unwrap();
    let server = Server::start(&folder, 0, false);
    let data = folder.0.join("own");
    let mut tv = Tv::new(server.port, data.clone(), Platform::default());
    let has = |h: &Home, id: &str| h.icons.get(id).is_some();
    assert!(!has(&tv.home, "example.film"));
    tv.until("all icons", |h| {
        let ids = ["film", "music", "a", "b", "c", "d", "e"];
        ids.iter().all(|n| has(h, &format!("example.{n}")))
    });
    tv.rest();
    // One that is not there and one that is no picture show their name instead.
    for id in ["example.news", "example.broken"] {
        assert!(!has(&tv.home, id) && !tv.home.icons.waiting(id), "{id}");
    }
    assert_eq!(
        tv.home.icons.get("example.film").unwrap().flat,
        [200, 0, 40]
    );
    // It appears later: asked for again with the next list of apps
    icon(&folder, "news", [1, 2, 3]);
    tv.front(false);
    tv.front(true);
    tv.until("the late icon", |h| has(h, "example.news"));
    tv.rest();
    // One that failed three times is left alone until the icons are read again.
    let path = "GET /icon/example.broken";
    for _ in 0..4 {
        tv.front(false);
        tv.front(true);
        tv.rest();
    }
    assert_eq!(asked(&folder, path), 3);
    icon(&folder, "broken", [9, 9, 9]);
    tv.ahead += 7 * 3_600_000;
    tv.front(false);
    tv.front(true);
    tv.until("the mended icon", |h| has(h, "example.broken"));
    tv.rest();
    drop((tv, server));
    let tv = Tv::new(closed(), data, Platform::default());
    assert_eq!(tv.home.icons.get("example.news").unwrap().flat, [1, 2, 3]);
    assert!(!has(&tv.home, "example.music"), "only the dock is kept");
}

#[test]
fn a_mixed_phone_edit_recovers_after_a_power_cut_and_a_conflict() {
    let folder = Folder::new("mixed-retry");
    fs::write(folder.0.join("mixed"), "").unwrap();
    let mut server = Server::start(&folder, 0, false);
    let port = server.port;
    let start = || {
        let mut tv = Tv::new(port, folder.0.join("own"), Platform::default());
        tv.until("ready", |h| h.startup.ready);
        tv.rest();
        tv
    };
    let mut tv = start();
    tv.run(Command::SetStyle("lin".into()));
    tv.saved(&folder, KEPT, |p| p["config"]["theme"]["id"] == "lin");
    let state = |s: &Server| device(s, json!({"op":"state"}))["config"].clone();
    let base = state(&server);
    let binding = folder.read("bindings");
    let mut wish = base.clone();
    wish["theme"] = json!({"id":"verre","accent":""});
    wish["liveTv"] = false.into();
    wish["buttons"] = json!({"435":"example.news"});
    wish["presses"] = json!({"435":{"long":"example.music"}});
    let mut change = json!({"op":"save","base":base,"config":wish});
    // The service exits after writing Live TV and the first binding but before
    // publishing the profile. A connection close is not a successful response.
    fs::write(folder.0.join("cut-power"), "").unwrap();
    let mut socket = editor_request(&server, change.clone());
    socket
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    let mut bytes = Vec::new();
    let _ = socket.read_to_end(&mut bytes);
    assert!(
        bytes.is_empty(),
        "unexpected reply of {} bytes",
        bytes.len()
    );
    let deadline = Instant::now() + Duration::from_secs(8);
    loop {
        if let Some(status) = server.process.try_wait().unwrap() {
            assert_eq!(status.code(), Some(86));
            break;
        }
        assert!(Instant::now() < deadline, "mock service did not exit");
        std::thread::sleep(Duration::from_millis(10));
    }
    drop((server, tv));
    fs::remove_file(folder.0.join("cut-power")).unwrap();
    server = Server::start(&folder, port, false);
    let partial = state(&server);
    assert_eq!(partial["liveTv"], false);
    assert_eq!(partial["buttons"]["435"], "example.news");
    assert_eq!(partial["theme"], base["theme"]);
    let copies = device(&server, json!({"op":"copies"}));
    let back = device(&server, json!({"op":"back","id":copies[0]["id"]}));
    assert_eq!(back["ok"], true, "{back}");
    assert_eq!(state(&server), base);
    assert_eq!(folder.read("bindings"), binding);
    let mut tv = start();
    tv.run(Command::SetStyle("aurore".into()));
    tv.run(Command::Customise);
    tv.until("both stored the TV edit", |h| {
        shows_save(h, "Settings saved")
    });
    let refused = device(&server, change.clone());
    assert_eq!(refused["conflicts"], json!(["theme"]), "{refused}");
    assert_eq!(folder.read("bindings"), binding);
    assert_eq!(state(&server)["liveTv"], true);
    assert_eq!(folder.json(KEPT)["config"]["theme"]["id"], "aurore");
    change["prefer"] = json!({"theme":"mine"});
    let retry = device(&server, change);
    assert_eq!(retry["ok"], true, "{retry}");
    tv.until("both stored the retry", |h| {
        h.choice().id == "verre" && shows_save(h, "Settings saved")
    });
    let saved = folder.json(KEPT);
    let local = folder.json("own/profile.json");
    assert_eq!(saved["config"], local["config"]);
    assert_eq!(saved["revision"], local["revision"]);
    let after = state(&server);
    for key in ["liveTv", "buttons", "presses"] {
        assert_eq!(after[key], wish[key]);
        assert!(saved["config"].get(key).is_none());
    }
    assert_eq!(
        folder.json("calmtv/config.json")["options"]["debloat"],
        false
    );
    assert!(
        folder
            .read("bindings")
            .contains("presskey.sh 435 example.news")
    );
}

/// What a paired device does, straight to the service.
fn editor_request(server: &Server, body: Value) -> std::net::TcpStream {
    let body = body.to_string();
    let mut s = std::net::TcpStream::connect(local(server.port)).unwrap();
    let head = "POST /test/editor HTTP/1.0\r\nContent-Type: application/json";
    write!(s, "{head}\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
    s
}
fn device(server: &Server, body: Value) -> Value {
    let mut s = editor_request(server, body);
    let mut text = String::new();
    s.read_to_string(&mut text).unwrap();
    serde_json::from_str(text.split_once("\r\n\r\n").unwrap().1).unwrap()
}
#[test]
fn a_named_action_has_a_button_of_its_own() {
    use sdl2::keyboard::Keycode;
    let folder = Folder::new("action-button");
    let server = Server::start(&folder, 0, false);
    let set = |name: &str, ask: bool| {
        let action = json!({"id": "abcdefabcdef", "name": name, "ask": ask, "steps": [
            {"do": "ha", "id": "scene.evening", "name": "Lamps"}, {"do": "sleep", "value": "30"}]});
        assert_eq!(
            device(&server, json!({"op": "action", "action": action}))["ok"],
            true
        );
    };
    let did = || folder.read("did").replace('\n', ",");
    let mut tv = Tv::new(server.port, folder.0.join("own"), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    tv.until("the greeting", |h| h.has_actions.is_some());
    tv.rest();
    tv.run(Command::Buttons);
    tv.run(Command::NewButton);
    let row = |h: &Home| rows(h).iter().any(|r| r == "Evening");
    assert!(!row(&tv.home), "there is none yet");
    set("Evening", false);
    tv.until("the row in the open list", row);
    choose(&mut tv, "Evening");
    tv.rest();
    tv.run(Command::Buttons);
    tv.run(Command::NewButton);
    assert!(!row(&tv.home), "it is offered once");
    tv.home.menu.close();
    let button = |h: &Home| {
        let bar = h.bar();
        let one = bar.iter().find(|b| b.icon == "check");
        one.map(|b| (b.label.clone(), b.command.clone()))
    };
    let (label, press) = button(&tv.home).expect("the button");
    assert_eq!(label, "Evening");

    // One that runs at once does.
    tv.run(press.clone());
    let steps = "scene.evening,sleep 30,";
    tv.until("the steps", |_| did() == steps);
    tv.rest();
    assert_eq!((did().as_str(), tv.home.menu.depth()), (steps, 0));

    // Renamed, and now it asks: the button follows, and Cancel comes first.
    set("Night", true);
    tv.until("the new name", |h| {
        button(h).is_some_and(|b| b.0 == "Night")
    });
    tv.run(press.clone());
    tv.until("the question", |h| h.menu.depth() == 1);
    assert_eq!(rows(&tv.home).len(), 4);
    tv.press(Keycode::Return);
    tv.rest();
    assert_eq!((did().as_str(), tv.home.menu.depth()), (steps, 0));
    tv.run(press.clone());
    tv.until("the question", |h| h.menu.depth() == 1);
    tv.press(Keycode::Down);
    tv.press(Keycode::Return);
    tv.until("the steps again", |_| did() == steps.repeat(2));

    // A button of the remote names it too.
    assert_eq!(tv.home.target_name("__act.abcdefabcdef"), "Night");

    // Removed: the button is hidden, and one that is still pressed does nothing.
    device(&server, json!({"op": "action", "drop": "abcdefabcdef"}));
    tv.until("no button", |h| button(h).is_none());
    tv.run(press);
    tv.rest();
    assert_eq!(did(), steps.repeat(2));
    let gone = tv.home.words.t("Removed action");
    assert_eq!(tv.home.target_name("__act.abcdefabcdef"), gone);
}

#[test]
fn a_yes_counts_for_the_steps_that_were_on_the_screen() {
    use sdl2::keyboard::Keycode;
    let folder = Folder::new("consent");
    let mut server = Server::start(&folder, 0, false);
    let port = server.port;
    let edit = |server: &Server, app: &str| {
        let action = json!({"id": "abcdefabcdef", "name": "Evening", "ask": true, "steps": [
            {"do": "app", "id": app, "name": app}, {"do": "ha", "id": "scene.evening", "name": "Lamps"},
            {"do": "sleep", "value": "30"}]});
        let r = device(server, json!({"op": "action", "action": action}));
        assert_eq!(r["ok"], true, "{r}");
    };
    let did = || folder.read("did").replace('\n', ",");
    let step = |tv: &Tv| {
        tv.home
            .menu
            .page()
            .and_then(|p| Some(p.items.get(2)?.detail.clone()))
    };
    edit(&server, "example.film");
    let mut tv = Tv::new(port, folder.0.join("own"), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    tv.run(Command::Action("actions".into()));
    let listed = |h: &Home| h.menu.focused().is_some_and(|i| i.label == "Evening");
    tv.until("the list", listed);
    tv.press(Keycode::Return);
    assert_eq!(step(&tv).as_deref(), Some("example.film"));

    // The phone changes it while the steps are on the screen, and the service restarts.
    edit(&server, "example.news");
    drop(server);
    server = Server::start(&folder, port, false);
    tv.press(Keycode::Down);
    tv.press(Keycode::Return);
    tv.until("the question again", |h| h.menu.depth() == 1);
    tv.rest();
    assert_eq!(did(), "", "a yes to the old steps carries out nothing");
    assert_eq!(step(&tv).as_deref(), Some("example.news"));
    // OK once more is Cancel
    tv.press(Keycode::Return);
    tv.rest();
    assert_eq!((did(), tv.home.menu.depth()), (String::new(), 0));

    // Removed and made again as it was: the list on the screen is of the one before
    tv.run(Command::Action("actions".into()));
    tv.until("the list", listed);
    tv.press(Keycode::Return);
    device(&server, json!({"op": "action", "drop": "abcdefabcdef"}));
    edit(&server, "example.news");
    tv.press(Keycode::Down);
    tv.press(Keycode::Return);
    tv.until("the question again", |h| {
        h.menu.focused().is_some_and(|i| i.label != "Evening") && h.menu.depth() == 1
    });
    tv.rest();
    assert_eq!(did(), "");
    // Now yes. Pressed twice, it is still once, in its order.
    tv.press(Keycode::Down);
    tv.press(Keycode::Return);
    let steps = "app example.news,scene.evening,sleep 30,";
    tv.until("the steps", |_| did() == steps);
    tv.rest();
    assert_eq!(did(), steps);
}

#[test]
fn a_paired_device_shows_a_preview_and_saves() {
    let folder = Folder::new("editor");
    let server = Server::start(&folder, 0, false);
    let mut tv = Tv::new(server.port, folder.0.join("own"), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    tv.rest();
    // Home holds a request open while it is in front. On a busy computer it can come late.
    let there = |_: &Home| device(&server, json!({"op": "state"}))["front"] == true;
    tv.until("Home in front", there);
    let state = device(&server, json!({"op": "state"}));
    let base = &state["config"];
    let dock = |h: &Home| h.config().dock.clone();
    let real = dock(&tv.home);

    let before = folder.json("calmtv/native/profile.json");

    // A preview is drawn, and neither the files nor the service keep it.
    let mut wish = base.clone();
    wish["dock"] = json!(["example.music"]);
    wish["theme"] = json!({"id": "lin"});
    let shown = device(&server, json!({"op": "preview", "config": wish}));
    assert_eq!(shown["ok"], true);
    tv.until("the preview", |h| h.trying());
    assert_eq!(dock(&tv.home), ["example.music"]);
    assert_eq!(tv.home.choice().id, "lin");
    assert!(tv.home.toast().unwrap().starts_with("Vorschau"));
    tv.rest();
    assert_eq!(tv.home.profile().config.dock, real);
    assert!(folder.json("calmtv/native/profile.json") == before);

    // The first button ends it and does nothing else.
    let ok = Event::KeyDown {
        timestamp: 0,
        window_id: 0,
        keycode: Some(sdl2::keyboard::Keycode::Return),
        scancode: None,
        keymod: sdl2::keyboard::Mod::empty(),
        repeat: false,
    };
    let now = tv.now();
    tv.home.event(&ok, now, None, None);
    assert!(!tv.home.trying() && tv.home.opening.is_none());
    assert_eq!(
        (dock(&tv.home), tv.home.choice().id),
        (real.clone(), "calm".into())
    );

    // So does the device, two minutes, and another app in front.
    let show = |tv: &mut Tv| {
        tv.rest();
        device(&server, json!({"op": "preview", "config": wish}));
        tv.until("the preview", |h| h.trying());
    };
    show(&mut tv);
    device(&server, json!({"op": "cancel"}));
    tv.until("the end", |h| !h.trying());
    show(&mut tv);
    tv.ahead += 121_000;
    tv.until("the time is over", |h| !h.trying());
    show(&mut tv);
    tv.front(false);
    assert!(!tv.home.trying() && dock(&tv.home) == real);
    tv.front(true);

    // Saved: Home takes it over at once and goes on from there.
    show(&mut tv);
    let saved = device(&server, json!({"op": "save", "base": base, "config": wish}));
    assert_eq!(saved["ok"], true);
    tv.until("the new settings", |h| {
        h.config().dock == ["example.music"] && !h.trying()
    });
    let revision = tv.home.revision();
    assert_eq!(saved["revision"], revision);
    tv.run(Command::SetStyle("aurore".into()));
    let kept = &tv.saved(&folder, "calmtv/native/profile.json", |k| {
        k["revision"] == revision + 1
    });
    assert_eq!(kept["revision"], revision + 1);
    assert_eq!(kept["config"]["dock"], json!(["example.music"]));
    assert_eq!(kept["config"]["theme"]["id"], "aurore");

    // Both in the same moment: neither change is lost.
    let base = &device(&server, json!({"op": "state"}))["config"];
    let mut wish = base.clone();
    wish["sort"] = json!("alpha");
    device(&server, json!({"op": "save", "base": base, "config": wish}));
    tv.home.run(Command::SetStyle("verre".into()), 0);
    tv.until("both changes", |h| {
        h.config().sort.as_deref() == Some("alpha") && h.choice().id == "verre"
    });
    let newest = tv.home.revision();
    let kept = &tv.saved(&folder, "calmtv/native/profile.json", |k| {
        k["revision"] == newest
    });
    assert_eq!(kept["revision"], tv.home.revision());
    assert_eq!(kept["config"]["theme"]["id"], "verre");
    // The TV kept the settings from before the device changed them, and goes back.
    assert_eq!(tv.home.copies, 1);
    tv.run(Command::Customise);
    let rows = |h: &Home| -> Vec<String> {
        let page = h.menu.page().unwrap();
        page.items.iter().map(|i| i.label.clone()).collect()
    };
    let label = "Frühere Einstellungen";
    assert!(rows(&tv.home).contains(&label.into()));
    tv.run(Command::Copies);
    tv.until("the list", |h| {
        h.menu.page().is_some_and(|p| p.title == label)
    });
    assert_eq!(rows(&tv.home).len(), 1);
    let command = |h: &Home, row: usize| {
        let page = h.menu.page().unwrap();
        page.items[row].command.clone().unwrap()
    };
    tv.run(command(&tv.home, 0));
    assert_eq!(rows(&tv.home)[..2], ["Abbrechen", "Ja, zurück"]);
    tv.run(command(&tv.home, 1));
    tv.until("the earlier settings", |h| h.config().dock == real);
    assert_eq!(tv.home.toast(), Some("Frühere Einstellungen sind zurück"));
    assert_eq!(tv.home.choice().id, "calm");
    tv.until("the copy of what was there", |h| h.copies == 2);
    tv.run(Command::SetStyle("verre".into()));
    tv.rest();
    let mut wish = device(&server, json!({"op": "state"}))["config"].clone();
    let base = wish.clone();
    wish["sort"] = json!("alpha");
    device(&server, json!({"op": "save", "base": base, "config": wish}));
    tv.until("the order", |h| h.config().sort.as_deref() == Some("alpha"));
    // The device shows what the TV has.
    let state = device(&server, json!({"op": "state"}));
    assert_eq!(
        (&state["config"]["sort"], &state["config"]["theme"]["id"]),
        (&json!("alpha"), &json!("verre"))
    );
}

#[test]
fn own_pictures_come_from_the_service_and_are_there_before_it() {
    let folder = Folder::new("pictures");
    let server = Server::start(&folder, 0, false);
    let gallery = folder.0.join("calmtv/native/pictures");
    std::fs::create_dir_all(&gallery).unwrap();
    let app = Path::new(env!("CARGO_MANIFEST_DIR")).join("../app");
    let (one, two) = ("00000000000000aa", "00000000000000bb");
    for (id, scene) in [(one, "lin"), (two, "ardoise")] {
        let from = app.join(format!("scene-{scene}.jpg"));
        std::fs::copy(from, gallery.join(format!("{id}.jpg"))).unwrap();
    }
    let own = folder.0.join("own");
    let mut tv = Tv::new(server.port, own.clone(), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    tv.rest();
    assert!(tv.home.picture.is_none());

    let show = |list: Value| {
        let base = device(&server, json!({"op": "state"}))["config"].clone();
        let mut wish = base.clone();
        wish["pictures"] = json!({"show": list, "every": "off"});
        device(&server, json!({"op": "save", "base": base, "config": wish}));
    };
    let id = |h: &Home| h.picture.as_ref().map(|p| p.id.clone());
    show(json!([one]));
    tv.until("the picture", |h| id(h).as_deref() == Some(one));
    assert!(own.join(format!("picture-{one}.jpg")).exists());
    // A selected file exists, but a read fails (directory), then the data is
    // corrupt. Neither should displace the old image or poison the rotation.
    let next = gallery.join(format!("{two}.jpg"));
    let original = fs::read(&next).unwrap();
    fs::remove_file(&next).unwrap();
    fs::create_dir(&next).unwrap();
    show(json!([two, one]));
    tv.until("new selection", |h| {
        h.wanted_picture().as_deref() == Some(two)
    });
    tv.rest();
    let verify = |tv: &Tv| {
        assert!(tv.home.lost_pictures.is_empty());
        assert_eq!(id(&tv.home).as_deref(), Some(one));
        assert!(own.join(format!("picture-{one}.jpg")).exists());
        assert!(!own.join(format!("picture-{two}.jpg")).exists());
    };
    verify(&tv);
    fs::remove_dir(&next).unwrap();
    fs::write(&next, b"not a JPEG").unwrap();
    tv.ahead += 3100;
    tv.rest();
    verify(&tv);
    fs::write(next, original).unwrap();
    tv.ahead += 3100;
    tv.until("the other one", |h| id(h).as_deref() == Some(two));
    assert!(!own.join(format!("picture-{one}.jpg")).exists());

    // Removed behind our back: the next one, then none. Nothing is asked for ever.
    std::fs::remove_file(gallery.join(format!("{one}.jpg"))).unwrap();
    std::fs::remove_file(own.join(format!("picture-{two}.jpg"))).unwrap();
    tv.home.picture = None;
    let mut config = tv.home.profile();
    let set = json!({"show": [one, two], "every": "off"});
    config.config.extra.insert("pictures".into(), set);
    tv.home.adopt(config);
    tv.until("the one that is left", |h| id(h).as_deref() == Some(two));
    assert_eq!(tv.home.lost_pictures, [one]);

    // Off and on at the TV.
    tv.run(Command::Customise);
    tv.run(Command::Step(calm_home::customise::Setting::Pictures));
    tv.rest();
    assert!(tv.home.picture.is_none());
    tv.run(Command::Step(calm_home::customise::Setting::Pictures));
    tv.until("on again", |h| id(h).as_deref() == Some(two));
    tv.rest();
    drop(tv);
    drop(server);

    // The next start: before the service is there.
    let mut tv = Tv::new(1, own, Platform::default());
    tv.until("the kept picture", |h| id(h).as_deref() == Some(two));
}

/// What nobody dismissed: Home crashed, or the service could not write the dismissal down.
/// The service's note says that no guest screen is left.
fn ended(marker: &str) -> bool {
    marker.contains(r#""views":[]"#)
}

#[test]
fn a_guest_screen_that_is_gone_does_not_block_the_preview_for_ever() {
    use sdl2::keyboard::Keycode;
    let folder = Folder::new("guest-crash");
    let server = Server::start(&folder, 0, false);
    let new_home = || Tv::new(server.port, folder.0.join("own"), Platform::default());
    let marker = || folder.read("calmtv/native/guest-view");
    let mut tv = new_home();
    tv.until("apps", |h| h.startup.ready);
    // News of the network closes the page. The greeting must not tell of it before that.
    tv.until("the greeting", |h| h.has_actions.is_some());
    let wifi = json!({"name":"Test visitors","password":"dummy-secret","security":"wpa"});
    device(&server, json!({"op":"guest","guest":wifi}));
    tv.until("configured", |h| h.has_guest);
    tv.run(Command::Guest);
    tv.until("guest screen", |h| h.guest.is_some());
    // Reading the apps again says which are protected. The one on the screen stays so.
    let shown = marker();
    tv.home.load(tv.now(), false);
    tv.rest();
    assert!(tv.home.guest.is_some());
    assert_eq!(marker(), shown);
    drop(tv);
    assert_eq!(device(&server, json!({"op":"secret"})), true);
    let mut tv = new_home();
    tv.until("the next Home ends it", |_| ended(&marker()));
    assert!(tv.home.guest.is_none() && tv.home.toast().is_none());
    // The disk takes nothing at the moment of the dismissal.
    tv.until("configured", |h| h.has_guest);
    tv.run(Command::Guest);
    tv.until("guest screen", |h| h.guest.is_some());
    let in_the_way = folder.0.join("calmtv/native/guest-view.tmp");
    fs::create_dir(&in_the_way).unwrap();
    tv.press(Keycode::AcBack);
    assert!(tv.home.guest.is_none());
    tv.rest();
    assert!(!ended(&marker()));
    fs::remove_dir(&in_the_way).unwrap();
    tv.ahead += 21_000;
    tv.until("asked again", |_| ended(&marker()));
    assert!(!marker().contains("dummy-secret"));

    // The service is away for longer than that: Home goes on asking until it answers.
    tv.run(Command::Guest);
    tv.until("guest screen", |h| h.guest.is_some());
    let port = server.port;
    drop(server);
    tv.press(Keycode::AcBack);
    tv.rest();
    for _ in 0..3 {
        tv.ahead += 21_000;
        tv.rest();
    }
    let server = Server::start(&folder, port, false);
    assert!(!ended(&marker()));
    tv.ahead += 21_000;
    tv.until("asked until it answers", |_| ended(&marker()));

    // It lost its list while the code is on the screen: that can be the one it calls unknown.
    tv.run(Command::Guest);
    tv.until("guest screen", |h| h.guest.is_some());
    drop(server);
    fs::write(folder.0.join("calmtv/native/guest-view"), "").unwrap();
    let _server = Server::start(&folder, port, false);
    tv.home.load(tv.now(), false);
    tv.until("the service again", |h| h.startup.ready);
    tv.rest();
    assert!(tv.home.guest.is_some());
    assert!(!ended(&marker()));
    tv.press(Keycode::AcBack);
    // An answer that comes while the dismissal is on its way counts for nothing, and Home
    // asks once more, as long after it as the first time.
    for _ in 0..2 {
        tv.rest();
        tv.ahead += 21_000;
    }
    tv.until("and it ends with the code", |_| ended(&marker()));
}

#[test]
fn a_restarted_service_holds_preview_until_home_confirms_a_removed_network() {
    let folder = Folder::new("guest-restart");
    let server = Server::start(&folder, 0, false);
    let port = server.port;
    let mut tv = Tv::new(port, folder.0.join("own"), Platform::default());
    tv.until("apps", |h| h.startup.ready);
    // News of the network closes the page. The greeting must not tell of it before that.
    tv.until("the greeting", |h| h.has_actions.is_some());
    device(
        &server,
        json!({"op":"guest","guest":{"name":"Test visitors","password":"dummy-secret","security":"wpa"}}),
    );
    tv.until("configured", |h| h.has_guest);
    tv.run(Command::Guest);
    tv.until("guest screen", |h| h.guest.is_some());
    drop(server);
    // Removal while the helper was down emits no event. The next greeting
    // must still acknowledge that the old screen has gone.
    fs::remove_file(folder.0.join("calmtv/native/guest.json")).unwrap();
    let server = Server::start(&folder, port, false);
    assert_eq!(device(&server, json!({"op":"secret"})), true);
    tv.home.load(tv.now(), false);
    tv.until("Home dismissed the old view", |h| {
        !h.has_guest && h.guest.is_none()
    });
    tv.until("matching release after restart", |_| {
        ended(&folder.read("calmtv/native/guest-view"))
    });
    assert!(
        !folder
            .read("calmtv/native/guest-view")
            .contains("dummy-secret")
    );
}

#[test]
fn the_guest_wifi_is_shown_only_when_asked_and_kept_nowhere_else() {
    let folder = Folder::new("guest");
    let server = Server::start(&folder, 0, false);
    let own = folder.0.join("own");
    let mut tv = Tv::new(server.port, own.clone(), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    tv.rest();
    let row = |tv: &mut Tv| {
        tv.run(Command::Customise);
        let page = tv.home.menu.page().unwrap();
        let there = page.items.iter().any(|i| i.command == Some(Command::Guest));
        tv.home.menu.close();
        there
    };
    assert!(!row(&mut tv), "nothing about it before somebody set it up");
    let secret = || device(&server, json!({"op": "secret"})) == true;
    let set = |guest: Value| device(&server, json!({"op": "guest", "guest": guest}));
    let wifi = json!({"name": "Visitors", "password": "made-up  pass;1", "security": "wpa"});
    assert_eq!(set(wifi.clone())["guest"]["name"], "Visitors");
    tv.until("the news", |h| h.has_guest);
    assert!(row(&mut tv) && !secret());

    let press = |tv: &mut Tv, code| {
        let e = Event::KeyDown {
            timestamp: 0,
            window_id: 0,
            keycode: Some(code),
            scancode: None,
            keymod: sdl2::keyboard::Mod::empty(),
            repeat: false,
        };
        let up = Event::KeyUp {
            timestamp: 0,
            window_id: 0,
            keycode: Some(code),
            scancode: None,
            keymod: sdl2::keyboard::Mod::empty(),
            repeat: false,
        };
        for e in [e, up] {
            let now = tv.now();
            tv.home.event(&e, now, None, None);
        }
        tv.ahead += 500;
    };
    use sdl2::keyboard::Keycode;
    let show = |tv: &mut Tv| {
        tv.run(Command::Guest);
        tv.until("the code", |h| h.guest.is_some());
    };
    // However it closes, the service hears it: nothing waits for a dismissal any more.
    let marker = || folder.read("calmtv/native/guest-view");
    let ended = |tv: &mut Tv, how: &str| {
        assert!(tv.home.guest.is_none(), "{how}");
        tv.until(how, |_| ended(&marker()));
    };
    let password = |tv: &Tv| {
        let guest = tv.home.guest.as_ref().unwrap();
        guest.password().unwrap().to_owned()
    };
    show(&mut tv);
    // Now a paired device may not look at the screen.
    assert!(secret());
    assert_eq!(password(&tv), "••••••••");
    assert!(!format!("{:?}", tv.home.guest).contains("made-up"));
    press(&mut tv, Keycode::Return);
    assert_eq!(password(&tv), "made-up  pass;1");
    press(&mut tv, Keycode::Return);
    assert_eq!(password(&tv), "••••••••");
    press(&mut tv, Keycode::AcBack);
    assert!(tv.home.guest.is_none() && tv.home.opening.is_none());
    ended(&mut tv, "Back");

    // Two minutes, another app and a change end it too.
    show(&mut tv);
    tv.ahead += 121_000;
    tv.until("the end", |h| h.guest.is_none());
    ended(&mut tv, "two minutes");
    show(&mut tv);
    press(&mut tv, Keycode::Down);
    ended(&mut tv, "another key");
    show(&mut tv);
    // Under an app that covers only a part, the last picture of Home can still be seen.
    let view = marker();
    tv.front(false);
    tv.rest();
    assert!(tv.home.guest.is_none() && secret());
    tv.home.load(tv.now(), false);
    tv.rest();
    assert_eq!(marker(), view, "nothing else ends it either");
    tv.front(true);
    ended(&mut tv, "another app in front, and Home drawn again");
    show(&mut tv);
    press(&mut tv, Keycode::Return);
    assert_eq!(password(&tv), "made-up  pass;1");
    set(json!({"name":"New visitors","password":"other dummy pass","security":"wpa"}));
    tv.until("replacing the network closes the old code", |h| {
        h.guest.is_none() && h.has_guest
    });
    show(&mut tv);
    assert_eq!(password(&tv), "••••••••");
    assert_eq!(tv.home.guest.as_ref().unwrap().name, "New visitors");
    set(Value::Null);
    tv.until("it is gone", |h| h.guest.is_none() && !h.has_guest);
    tv.run(Command::Guest);
    tv.until("nothing to show", |h| h.toast().is_some());
    assert!(tv.home.guest.is_none());

    // The password was in one file of the service only.
    set(wifi);
    tv.until("the news", |h| h.has_guest);
    show(&mut tv);
    press(&mut tv, Keycode::Home);
    tv.run(Command::SetStyle("lin".into()));
    tv.rest();
    // All is written, and nobody writes while the files are read.
    drop((tv, server));
    let mut with: Vec<PathBuf> = vec![];
    let mut dirs = vec![folder.0.clone()];
    while let Some(dir) = dirs.pop() {
        for f in fs::read_dir(dir).unwrap().flatten().map(|f| f.path()) {
            if f.is_dir() {
                dirs.push(f);
            } else if String::from_utf8_lossy(&fs::read(&f).unwrap()).contains("made-up  pass") {
                with.push(f);
            }
        }
    }
    assert_eq!(with, [folder.0.join("calmtv/native/guest.json")]);
    let mode = fs::metadata(&with[0]).unwrap().permissions().mode();
    assert_eq!(mode & 0o077, 0);
}

fn shows_save(h: &Home, message: &str) -> bool {
    h.menu
        .page()
        .and_then(|p| p.items.last())
        .is_some_and(|item| item.command.is_none() && item.label == h.words.t(message))
}

#[test]
fn save_feedback_tracks_replies_without_losing_focus() {
    let folder = Folder::new("save_feedback");
    let server = Server::start(&folder, 0, false);
    let mut tv = Tv::new(server.port, folder.0.join("own"), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    tv.rest();
    hold(&folder, WRITE);
    tv.run(Command::SetStyle("lin".into()));
    tv.run(Command::Customise);
    let focus = tv.home.menu.focused().unwrap().command.clone();
    tv.until("local copy", |h| shows_save(h, "Saved in Home only"));
    assert_eq!(
        folder.json("own/profile.json")["config"]["theme"]["id"],
        "lin"
    );
    assert_ne!(folder.json(KEPT)["config"]["theme"]["id"], "lin");
    hold(&folder, "");
    tv.until("both copies", |h| shows_save(h, "Settings saved"));
    assert_eq!(folder.json(KEPT)["config"]["theme"]["id"], "lin");
    assert_eq!(focus, tv.home.menu.focused().unwrap().command);
}

#[test]
fn save_feedback_waits_for_the_current_edit_and_recovers_after_a_refusal() {
    let folder = Folder::new("save_feedback_failed");
    fs::write(folder.0.join("own"), "unwritable").unwrap();
    let server = Server::start(&folder, 0, false);
    let mut tv = Tv::new(server.port, folder.0.join("own"), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    tv.rest();
    hold(&folder, WRITE);
    tv.run(Command::SetStyle("lin".into()));
    tv.until("first write", |_| asked(&folder, WRITE) > 0);
    tv.run(Command::SetStyle("verre".into()));
    tv.run(Command::Customise);
    assert!(shows_save(&tv.home, "Saving settings…"));
    let status = rows(&tv.home).len() - 1;
    tv.home.menu.select(status);
    hold(&folder, "");
    tv.until("latest confirmed", |h| {
        shows_save(h, "Saved by service only")
    });
    assert_eq!(folder.json(KEPT)["config"]["theme"]["id"], "verre");
    // Refuse the next write even if the tests run with elevated privileges.
    let blocked = folder.0.join("calmtv/native/profile.json.tmp");
    fs::create_dir(&blocked).unwrap();
    tv.run(Command::SetStyle("lin".into()));
    tv.run(Command::Customise);
    tv.until("save refused", |h| shows_save(h, "Could not save settings"));
    assert_eq!(
        tv.home.toast(),
        Some(tv.home.words.t("Could not save settings"))
    );
    assert_eq!(folder.json(KEPT)["config"]["theme"]["id"], "verre");
    fs::remove_dir(blocked).unwrap();
    tv.home.load(tv.now(), false);
    tv.until("the service catches up", |h| {
        shows_save(h, "Saved by service only")
    });
    assert_eq!(folder.json(KEPT)["config"]["theme"]["id"], "lin");
    assert_ne!(
        tv.home.toast(),
        Some(tv.home.words.t("Could not save settings"))
    );
}

#[test]
fn settings_that_nobody_keeps_are_announced() {
    let folder = Folder::new("nowhere");
    fs::write(folder.0.join("own"), "a file, not a folder").unwrap();
    let server = Server::start(&folder, 0, false);
    let mut tv = Tv::new(server.port, folder.0.join("own"), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    tv.rest();
    // The service still keeps them
    tv.run(Command::SetStyle("lin".into()));
    tv.rest();
    assert!(tv.home.toast().is_none());
    let theirs = folder.0.join("calmtv/native");
    fs::set_permissions(&theirs, fs::Permissions::from_mode(0o500)).unwrap();
    tv.run(Command::SetStyle("calm".into()));
    tv.until("the message", |h| h.toast().is_some());
    assert_eq!(
        tv.home.toast(),
        Some(tv.home.words.t("Could not save settings"))
    );
    // Said once. A full disk stays full, so it is asked rarely, and the message stays quiet.
    let path = "POST /api/native/profile";
    let before = asked(&folder, path);
    tv.home.tick(tv.now() + 5000);
    assert!(tv.home.toast().is_none());
    for step in [1, 10, 50, 59, 60] {
        tv.ahead += step * 1000;
        for _ in 0..40 {
            tv.turn();
            assert!(tv.home.toast().is_none(), "said again");
            std::thread::sleep(Duration::from_millis(2));
        }
        tv.rest();
    }
    let tries = asked(&folder, path) - before;
    assert!((1..=2).contains(&tries), "{tries} tries in three minutes");
    // There is room again: the next change is not made to wait.
    fs::set_permissions(&theirs, fs::Permissions::from_mode(0o700)).unwrap();
    assert_eq!(tv.home.choice().id, "calm", "it stays for now");
    tv.run(Command::SetStyle("verre".into()));
    tv.saved(&folder, KEPT, |p| p["config"]["theme"]["id"] == "verre");
    assert!(tv.home.toast().is_none());
}
#[test]
fn a_lost_greeting_is_repeated() {
    let folder = Folder::new("greeting");
    let server = Server::start(&folder, 0, false);
    lose(&folder, "GET /api/native");
    let mut tv = Tv::new(server.port, folder.0.join("own"), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    let greeted = || {
        let list = folder.read("requests");
        list.lines().filter(|l| *l == "GET /api/native").count()
    };
    tv.until("the greeting", |_| greeted() == 1);
    tv.rest();
    assert!(!tv.home.has_board);
    tv.ahead += 3000;
    tv.until("what the service can do", |h| h.has_board);
    assert_eq!(greeted(), 2);
}

fn program(folder: &Folder, name: &str, text: &str) -> PathBuf {
    let file = folder.0.join(name);
    let calls = folder.0.join("calls");
    let text = format!("#!/bin/sh\necho \"$*\" >> '{}'\n{text}\n", calls.display());
    // Written by another process: one of ours that starts at this moment, for another test,
    // would hold the open file, and the system does not run a file that is being written.
    let mut write = Process::new("sh");
    write.args(["-c", r#"printf %s "$2" > "$1" && chmod 755 "$1""#, "sh"]);
    assert!(write.arg(&file).arg(text).status().unwrap().success());
    file
}
#[test]
fn a_launch_is_never_repeated_and_the_feedback_matches_the_receipt() {
    let folder = Folder::new("launch-once");
    let server = Server::start(&folder, 0, false);
    let fallback = program(&folder, "fallback", r#"echo '{"returnValue":true}'"#);
    let mut tv = Tv::new(
        server.port,
        folder.0.join("own"),
        Platform {
            programs: vec![fallback],
        },
    );
    tv.until("apps", |h| h.startup.ready);
    tv.rest();
    let path = "POST /api/launch";
    tv.run(Command::Open("example.broken".into()));
    tv.rest();
    assert_eq!(asked(&folder, path), 1);
    assert_eq!(folder.read("started"), "");
    assert_eq!(
        tv.home.toast(),
        Some(tv.home.words.about("Could not open", "Broken").as_str())
    );
    assert!(tv.home.opening.is_none());

    fs::write(folder.0.join("drop"), path).unwrap();
    tv.run(Command::Open("example.film".into()));
    tv.rest();
    assert_eq!(asked(&folder, path), 2);
    assert_eq!(folder.read("started"), "example.film\n");
    assert_eq!(
        tv.home.toast(),
        Some(format!("{} Film", tv.home.words.t("Could not confirm launch of")).as_str())
    );
    assert!(tv.home.opening.is_none());

    tv.ahead += 4100;
    tv.run(Command::Open("example.news".into()));
    tv.rest();
    assert_eq!(asked(&folder, path), 3);
    assert_eq!(folder.read("started"), "example.film\nexample.news\n");
    assert!(tv.home.toast().is_none());
    assert!(!folder.read("calls").contains("/launch "));
}

#[test]
fn the_first_platform_program_that_starts_is_the_only_one_asked_to_launch() {
    for (name, answer, expected) in [
        ("silent", "exit 1", Value::Null),
        ("refused", r#"echo '{"returnValue":false}'"#, json!(false)),
        ("confirmed", r#"echo '{"returnValue":true}'"#, json!(true)),
    ] {
        let folder = Folder::new(name);
        let first = program(&folder, "public", answer);
        let next = program(&folder, "private", r#"echo '{"returnValue":true}'"#);
        let mut client = Client::new(
            local(closed()),
            Platform {
                programs: vec![folder.0.join("absent"), first, next],
            },
            || (),
        );
        client.start("example.film".into());
        let reply = wait(&mut client);
        assert_eq!(reply.body.unwrap()["returnValue"], expected);
        assert_eq!(folder.read("calls").matches("/launch ").count(), 1);
    }
}

#[test]
fn without_the_service_the_apps_still_open() {
    let folder = Folder::new("away");
    let data = folder.0.join("own");
    let server = Server::start(&folder, 0, false);
    let port = server.port;
    let mut tv = Tv::new(port, data.clone(), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    tv.rest();
    drop((tv, server));

    // Read-only inventory can try both programs. Only one may launch.
    let public = program(
        &folder,
        "public",
        r#"case "$*" in
        *"/launch "*) echo '{"returnValue":true}' ;;
        *) echo '{"returnValue":false}' ;;
        esac"#,
    );
    let list =
        r#"echo '{"returnValue":true,"launchPoints":[{"id":"example.film","title":"Film"}]}'"#;
    let works = program(&folder, "private", list);
    let platform = Platform {
        programs: vec!["/nowhere/luna".into(), public, works],
    };
    let mut tv = Tv::new(port, data, platform);
    assert_eq!(tv.dock()[..2], ["example.film", "example.news"]);
    // Started for the first time, a program can take a while.
    let count = |what: &str| folder.read("calls").matches(what).count();
    tv.until("LG's own list", |_| count("listLaunchPoints") >= 2);
    tv.rest();
    assert!(!tv.home.startup.ready);
    fs::remove_file(folder.0.join("calls")).unwrap();
    tv.run(Command::Open("example.film".into()));
    tv.until("the app opened by LG", |_| count("/launch ") >= 1);
    tv.rest();
    let calls = folder.read("calls");
    let launches: Vec<_> = calls.lines().filter(|l| l.contains("/launch ")).collect();
    assert_eq!(launches.len(), 1, "{calls}");
    assert!(launches[0].ends_with(r#"applicationManager/launch {"id":"example.film"}"#));
    // Kept from last time, but LG no longer lists it
    tv.run(Command::Open("example.news".into()));
    tv.rest();
    assert!(!folder.read("calls").contains("example.news"));
    assert!(tv.home.toast().is_some());
    // The service starts at last
    let _server = Server::start(&folder, port, false);
    tv.until("the service", |h| h.startup.ready);
    tv.rest();
    fs::remove_file(folder.0.join("calls")).unwrap();
    tv.run(Command::Open("example.news".into()));
    tv.rest();
    assert_eq!(folder.read("started"), "example.news\n");
    assert_eq!(folder.read("calls"), "", "never both ways");
}

/// After a long silence another Home is opened by LG alone: a request would wait at the
/// service, and could open it a second time much later.
#[test]
fn a_silent_service_does_not_hold_the_way_out() {
    let folder = Folder::new("way-out");
    let lg = program(
        &folder,
        "lg",
        r#"case "$*" in
        *luma*) echo '{"returnValue":false}' ;;
        *) echo '{"returnValue":true}' ;;
        esac"#,
    );
    let (port, _) = strange(None);
    let platform = Platform { programs: vec![lg] };
    let mut tv = Tv::new(port, folder.0.join("own"), platform);
    tv.rest();
    assert!(tv.home.help().is_none());
    tv.ahead += 100_000;
    tv.until("the words", |h| h.help().is_some());
    tv.rest();
    let calls = |id: &str| {
        let line = format!(r#"applicationManager/launch {{"id":"{id}"}}"#);
        folder.read("calls").matches(&line).count()
    };
    tv.run(Command::Start(STOCK.into(), Value::Null));
    tv.until("LG Home", |_| calls(STOCK) == 1);
    tv.rest();
    assert_eq!(tv.home.toast(), None);
    tv.run(Command::Start("com.ecklf.luma".into(), Value::Null));
    tv.until("no Luma", |h| h.toast() == Some("Could not open Luma"));
    assert_eq!((calls(STOCK), calls("com.ecklf.luma")), (1, 1));
    // A TV without LG's command says so too.
    tv.ahead += 5000;
    fs::remove_file(folder.0.join("lg")).unwrap();
    tv.home.tick(tv.now());
    tv.run(Command::Start(STOCK.into(), Value::Null));
    tv.until("no LG Home", |h| {
        h.toast() == Some("Could not open LG Home")
    });
}

/// Something that answers every connection with these bytes, or keeps it open.
fn strange(reply: Option<Vec<u8>>) -> (u16, Arc<AtomicUsize>) {
    let listener = TcpListener::bind(local(0)).unwrap();
    let port = listener.local_addr().unwrap().port();
    let count = Arc::new(AtomicUsize::new(0));
    let seen = count.clone();
    std::thread::spawn(move || {
        let mut open = vec![];
        for socket in listener.incoming() {
            let mut socket = socket.unwrap();
            seen.fetch_add(1, Ordering::SeqCst);
            let mut request = [0; 4096];
            let _ = socket.read(&mut request);
            match &reply {
                Some(bytes) => drop(socket.write_all(bytes)),
                None => open.push(socket),
            }
        }
    });
    (port, count)
}
#[test]
fn a_picture_error_cannot_become_a_cached_photo() {
    let folder = Folder::new("retry-photo");
    let id = "00000000000000aa";
    let jpg = fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("../app/scene-lin.jpg")).unwrap();
    for status in [404, 429, 503, 200] {
        let mut response = format!("HTTP/1.0 {status} Test\r\n\r\n").into_bytes();
        if status == 200 {
            response.extend(b"invalid");
        } else {
            response.extend(&jpg);
        }
        let (port, _) = strange(Some(response));
        let mut c = Client::new(local(port), Platform::default(), || ());
        c.picture(id.into(), vec![], Some(folder.0.clone()));
        let result = wait(&mut c);
        assert_eq!(result.status, Some(status));
        assert!(result.picture.is_none());
        assert!(!folder.0.join(format!("picture-{id}.jpg")).exists());
    }
    let mut c = Client::new(local(closed()), Platform::default(), || ());
    c.picture(id.into(), vec![], None);
    let offline = wait(&mut c);
    assert!(!offline.reached && offline.status.is_none());
}
#[test]
fn strange_replies_do_no_harm() {
    let folder = Folder::new("strange");
    let mut huge = b"HTTP/1.0 200 OK\r\n\r\n\"".to_vec();
    huge.resize(5 * 1024 * 1024, b'x');
    let replies: [&[u8]; 6] = [
        b"",
        b"SSH-2.0-x\r\n",
        b"HTTP/1.1 200 OK\r\nContent-",
        b"HTTP/1.0 200 OK\r\n\r\n{\"apps\":[{\"id\":",
        b"HTTP/1.0 500 Oops\r\n\r\n<html>",
        &huge,
    ];
    for reply in replies {
        let works = program(&folder, "luna", "echo '{\"returnValue\":true}'");
        let _ = fs::remove_file(folder.0.join("calls"));
        let (port, count) = strange(Some(reply.to_vec()));
        let platform = Platform {
            programs: vec![works],
        };
        let mut client = Client::new(local(port), platform, || ());
        assert_eq!(ask(&mut client, Call::get("/api/apps")), None);
        // It was asked, so the app may be opening: not a second time another way
        client.start("example.film".into());
        assert_eq!(wait(&mut client).key, Key::Start);
        assert_eq!(count.load(Ordering::SeqCst), 2);
        assert_eq!(folder.read("calls"), "");
    }
}
#[test]
fn suspension_releases_inputs_and_long_polls_and_resume_reads_again() {
    let folder = Folder::new("suspend-poll");
    let server = Server::start(&folder, 0, false);
    let input = "GET /api/inputs";
    let poll = "GET /api/native/wait";
    hold(&folder, &format!("{input}\n{poll}"));
    let mut tv = Tv::new(server.port, folder.0.join("own"), Platform::default());
    tv.until("inputs and long poll outstanding", |_| {
        asked(&folder, input) > 0 && asked(&folder, poll) > 0
    });
    tv.front(false);
    tv.until("both sockets closed on suspension", |_| {
        let closed = folder.read("closed");
        closed.contains(input) && closed.contains(poll)
    });
    let loads = asked(&folder, "GET /api/apps");
    hold(&folder, "");
    tv.front(true);
    tv.until("fresh Home, inputs and long poll", |h| {
        h.startup.ready
            && !h.memory.inputs.is_empty()
            && asked(&folder, "GET /api/apps") > loads
            && asked(&folder, input) >= 2
            && asked(&folder, poll) >= 2
    });
}

#[test]
fn a_full_client_can_load_home_and_inputs_again_after_recovery() {
    let folder = Folder::new("full-client");
    let server = Server::start(&folder, 0, false);
    let mut client = Client::new(local(server.port), Platform::default(), || ());
    hold(&folder, "GET /api/inputs");
    for i in 0..12 {
        client.send(Key::Ask(i), Call::get("/api/inputs"));
    }
    client.load(1);
    let rejected = wait(&mut client);
    assert_eq!(rejected.key, Key::Load(1));
    assert!(!rejected.reached);
    hold(&folder, "");
    for _ in 0..12 {
        assert_eq!(wait(&mut client).status, Some(200));
    }
    client.load(2);
    client.send(Key::Ask(42), Call::get("/api/inputs"));
    let mut keys = vec![];
    for _ in 0..2 {
        let reply = wait(&mut client);
        assert!(reply.body.is_some() && reply.status == Some(200));
        keys.push(reply.key);
    }
    assert!(keys.contains(&Key::Load(2)) && keys.contains(&Key::Ask(42)));
}

#[test]
fn a_service_that_hangs_is_bounded_and_can_be_left() {
    let (port, _) = strange(None);
    let woken = Arc::new(AtomicUsize::new(0));
    let wake = woken.clone();
    let mut client = Client::new(local(port), Platform::default(), move || {
        wake.fetch_add(1, Ordering::SeqCst);
    });
    for i in 0..12 {
        client.send(Key::Ask(i), Call::get("/api/inputs"));
    }
    client.send(Key::Ask(99), Call::get("/api/inputs"));
    let reply = wait(&mut client);
    assert_eq!(
        (reply.key, reply.reached),
        (Key::Ask(99), false),
        "one too many"
    );
    assert_eq!(woken.load(Ordering::SeqCst), 1);
    let start = Instant::now();
    client.cancel(Key::Ask(3));
    assert!(!client.busy(Key::Ask(3)) && client.busy(Key::Ask(4)));
    std::thread::sleep(Duration::from_millis(50));
    assert!(client.reply().is_none(), "a cancelled request has no reply");
    // Only the latest question about the apps stays open
    client.load(1);
    client.cancel(Key::Ask(4));
    client.load(2);
    assert!(!client.busy(Key::Load(1)) && client.busy(Key::Load(2)));
    drop(client);
    assert!(start.elapsed() < Duration::from_secs(2));
}
#[test]
fn a_folder_that_cannot_be_used_is_passed_over() {
    let folder = Folder::new("folders");
    fs::write(folder.0.join("file"), "").unwrap();
    let bad = folder.0.join("file/own");
    let profile = Profile {
        revision: 7,
        ..Profile::default()
    };
    let keep = Keep::open([bad.clone(), folder.0.join("good")]);
    keep.save(profile.clone());
    keep.save_display(Display::default());
    drop(keep);
    let keep = Keep::open([bad.clone(), folder.0.join("good")]);
    assert_eq!(keep.profile(), Some(profile.clone()));
    let nowhere = Keep::open([bad]);
    nowhere.save(profile);
    assert!(nowhere.profile().is_none() && nowhere.display().is_none());
}

/// What has the focus: a row of the open menu, a button, an app of the dock or of the grid.
fn focused(h: &Home) -> String {
    if let Some(page) = h.menu.page() {
        return format!("{} > {}", page.title, page.items[page.index].label);
    }
    let at = h.nav.focus;
    match at.row {
        0 => format!("button {}", h.bar()[at.col].label),
        1 => h.catalog().dock[at.col].id.clone(),
        row => format!("grid {row}.{}", at.col),
    }
}
/// To this button with the arrows, from the dock.
fn button(tv: &mut Tv, label: &str) {
    use sdl2::keyboard::Keycode;
    let label = tv.home.words.t(label).to_owned();
    if tv.home.nav.focus.row == 1 {
        tv.press(Keycode::Up);
    }
    let all: Vec<_> = tv.home.bar().into_iter().map(|b| b.label).collect();
    let to = all.iter().position(|b| *b == label);
    let to = to.unwrap_or_else(|| panic!("no {label} in {all:?}"));
    while tv.home.nav.focus.col != to {
        let left = tv.home.nav.focus.col > to;
        tv.press(if left { Keycode::Left } else { Keycode::Right });
    }
    assert_eq!(focused(&tv.home), format!("button {label}"));
}
/// Every way in and out with the keys of the remote. The TV starts as after an ordinary
/// boot: what there is comes from the service, and the test runs no command by itself.
#[test]
fn every_way_in_leads_back_to_where_it_began() {
    use sdl2::keyboard::Keycode;
    let folder = Folder::new("ways");
    fs::write(folder.0.join("panels"), "").unwrap();
    let server = Server::start(&folder, 0, false);
    // Set up from a paired device, as a person does.
    let wifi = json!({"name": "Visitors", "password": "made-up pass", "security": "wpa"});
    device(&server, json!({"op": "guest", "guest": wifi}));
    let action = json!({"id": "abcdefabcdef", "name": "Film night", "ask": true,
        "steps": [{"do": "app", "id": "example.film", "name": "Film"}]});
    let made = device(&server, json!({"op": "action", "action": action}));
    assert_eq!(made["ok"], true, "{made}");
    let base = device(&server, json!({"op": "state"}))["config"].clone();
    let mut wish = base.clone();
    wish["sort"] = json!("alpha");
    device(&server, json!({"op": "save", "config": wish, "base": base}));
    let mut tv = Tv::new(server.port, folder.0.join("own"), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    tv.until("what there is", |h| {
        h.has_guest && h.has_board && h.copies > 0 && h.has_actions == Some(true)
    });
    tv.rest();
    let started = || {
        folder
            .read("started")
            .lines()
            .map(str::to_owned)
            .collect::<Vec<_>>()
    };
    let closed = |h: &Home| {
        h.menu.page().is_none() && h.find.is_none() && h.board.is_none() && h.guest.is_none()
    };

    // The buttons whose panel is a part of Home.
    for label in ["Find", "Inputs", "Customise"] {
        button(&mut tv, label);
        let before = focused(&tv.home);
        tv.press(Keycode::Return);
        tv.until(label, |h| !closed(h));
        tv.rest();
        assert_eq!(tv.home.find.is_some(), label == "Find");
        tv.press(Keycode::AcBack);
        assert!(closed(&tv.home), "{label} closes");
        assert_eq!(focused(&tv.home), before);
    }
    assert!(started().is_empty(), "nothing was started: {:?}", started());
    // The two that open over Home, and give the remote back.
    for (n, label) in ["Switch", "Quick settings"].into_iter().enumerate() {
        button(&mut tv, label);
        let before = focused(&tv.home);
        tv.press(Keycode::Return);
        tv.until(label, |_| started().len() == n + 1);
        assert_eq!(started()[n], "com.calmtv.picker", "{label}");
        tv.front(false);
        tv.press(Keycode::AcBack);
        tv.front(true);
        tv.rest();
        assert!(
            closed(&tv.home) && tv.home.toast().is_none(),
            "{:?}",
            tv.home.toast()
        );
        assert_eq!(focused(&tv.home), before);
        assert_eq!(started().len(), n + 1, "once");
    }
    // The options of an app in the dock: hold OK.
    tv.press(Keycode::Down);
    tv.press(Keycode::Left);
    let first = focused(&tv.home);
    tv.press(Keycode::Right);
    let second = focused(&tv.home);
    assert_ne!(first, second);
    tv.hold(Keycode::Return);
    assert!(tv.home.menu.page().is_some());
    tv.press(Keycode::AcBack);
    assert!(closed(&tv.home));
    assert_eq!(focused(&tv.home), second);
    // What Customise leads to.
    customise_with_keys(&mut tv);
    let place = |tv: &Tv, row: &str| {
        format!(
            "{} > {}",
            tv.home.words.t("Customise"),
            tv.home.words.t(row)
        )
    };
    choose(&mut tv, "Earlier settings");
    let title = tv.home.words.t("Earlier settings").to_owned();
    tv.until("the earlier settings", |h| {
        h.menu.page().is_some_and(|p| p.title == title)
    });
    tv.press(Keycode::AcBack);
    assert_eq!(focused(&tv.home), place(&tv, "Earlier settings"));
    // These two fill the screen in the place of the menu, so Back leads to Home, to the
    // button the menu was opened with.
    let customise = format!("button {}", tv.home.words.t("Customise"));
    choose(&mut tv, "Guest Wi-Fi");
    tv.until("the code", |h| h.guest.is_some());
    tv.press(Keycode::AcBack);
    assert!(closed(&tv.home));
    assert_eq!(focused(&tv.home), customise);
    tv.press(Keycode::Down);
    customise_with_keys(&mut tv);
    choose(&mut tv, "Dashboard");
    choose(&mut tv, "Dashboard");
    choose(&mut tv, "Open");
    assert!(tv.home.board.is_some());
    tv.rest();
    tv.press(Keycode::AcBack);
    assert!(closed(&tv.home));
    assert_eq!(focused(&tv.home), customise);
    // Actions get their button from Customise too. Back goes up one list at a time.
    tv.press(Keycode::Down);
    customise_with_keys(&mut tv);
    choose(&mut tv, "Top buttons");
    choose(&mut tv, "Add a button...");
    choose(&mut tv, "Actions");
    let mut steps = 0;
    while tv.home.menu.page().is_some() {
        tv.press(Keycode::AcBack);
        steps += 1;
        assert!(steps < 4, "Back always ends on Home");
    }
    assert_eq!(focused(&tv.home), customise);
    for label in ["Dashboard", "Actions"] {
        button(&mut tv, label);
        let before = focused(&tv.home);
        tv.press(Keycode::Return);
        tv.until(label, |h| !closed(h));
        tv.rest();
        if label == "Actions" {
            assert!(rows(&tv.home).contains(&"Film night".to_owned()));
        }
        tv.press(Keycode::AcBack);
        assert!(closed(&tv.home), "{label} closes");
        assert_eq!(focused(&tv.home), before);
    }
    // Looking at all of it started nothing and carried out nothing.
    assert_eq!(started().len(), 2, "{:?}", started());
    assert_eq!(
        folder.read("did"),
        "app com.calmtv.picker\napp com.calmtv.picker\n"
    );
}
/// What was chosen stays chosen while the service answers, and OK starts that, once:
/// without anything kept, with a kept dock, and with a service that comes later or again.
#[test]
fn the_focus_waits_for_the_service_and_ok_starts_what_it_shows() {
    use sdl2::keyboard::Keycode;
    let folder = Folder::new("focus");
    let data = folder.0.join("own");
    let started = || -> Vec<String> {
        let list = folder.read("started");
        list.lines().map(str::to_owned).collect()
    };
    let load = "GET /api/apps";
    let settings = |tv: &Tv| format!("button {}", tv.home.words.t("Settings"));
    // One OK, a second one by mistake, and back from the app.
    let ok = |tv: &mut Tv, id: &str| {
        let before = focused(&tv.home);
        let mut wanted = started();
        wanted.push(id.into());
        tv.press(Keycode::Return);
        tv.press(Keycode::Return);
        tv.until(id, |_| started().len() == wanted.len());
        tv.front(false);
        tv.front(true);
        tv.rest();
        assert_eq!(started(), wanted, "once");
        assert_eq!(focused(&tv.home), before);
    };

    // Fresh: the first answer comes long after the first picture.
    let server = Server::start(&folder, 0, false);
    let port = server.port;
    hold(&folder, load);
    let mut tv = Tv::new(port, data.clone(), Platform::default());
    tv.until("the request", |_| asked(&folder, load) > 0);
    button(&mut tv, "Settings");
    let end = Instant::now() + Duration::from_millis(1200);
    tv.until("a long wait", |_| Instant::now() > end);
    assert!(tv.dock().is_empty());
    hold(&folder, "");
    tv.until("the apps", |h| h.startup.ready);
    tv.rest();
    assert!(!tv.dock().is_empty());
    assert_eq!(focused(&tv.home), settings(&tv));
    assert_eq!(started(), [""; 0]);
    ok(&mut tv, "com.palm.app.settings");
    let dock = tv.dock();
    drop((tv, server));

    // With the dock of the last time, in another order by now.
    let mut config = folder.json("calmtv/config.json");
    let turned: Vec<_> = dock.iter().rev().collect();
    config["dock"] = json!(turned);
    fs::write(folder.0.join("calmtv/config.json"), config.to_string()).unwrap();
    let server = Server::start(&folder, port, false);
    hold(&folder, load);
    let mut tv = Tv::new(port, data, Platform::default());
    assert_eq!(tv.dock(), dock);
    let to = dock.iter().position(|id| id == "example.news").unwrap();
    for _ in 0..to {
        tv.press(Keycode::Right);
    }
    assert_eq!(focused(&tv.home), "example.news");
    hold(&folder, "");
    tv.until("the apps", |h| h.startup.ready);
    tv.rest();
    assert_ne!(tv.dock(), dock);
    assert_eq!(focused(&tv.home), "example.news");
    ok(&mut tv, "example.news");

    // The service goes away and comes back.
    drop(server);
    tv.front(false);
    tv.front(true);
    tv.until("no service", |h| !h.startup.ready);
    button(&mut tv, "Settings");
    let count = started().len();
    let server = Server::start(&folder, port, false);
    tv.until("the service again", |h| h.startup.ready);
    tv.rest();
    assert_eq!(focused(&tv.home), settings(&tv));
    assert_eq!(started().len(), count);
    ok(&mut tv, "com.palm.app.settings");
    drop((tv, server));

    // Nothing was kept and there is no service yet, with and without a choice.
    for chosen in [true, false] {
        let count = started().len();
        let data = folder.0.join(format!("empty-{chosen}"));
        let mut tv = Tv::new(port, data, Platform::default());
        if chosen {
            button(&mut tv, "Settings");
        }
        tv.rest();
        assert!(tv.dock().is_empty());
        let _server = Server::start(&folder, port, false);
        tv.until("the service at last", |h| h.startup.ready);
        tv.rest();
        assert_eq!(started().len(), count, "nothing starts by itself");
        if chosen {
            assert_eq!(focused(&tv.home), settings(&tv));
            ok(&mut tv, "com.palm.app.settings");
        } else {
            assert_eq!(focused(&tv.home), tv.dock()[0]);
        }
    }
}

/// Every file below this folder, with its contents.
fn files(dir: &Path) -> std::collections::BTreeMap<PathBuf, Vec<u8>> {
    let mut all = std::collections::BTreeMap::new();
    for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        match path.is_dir() {
            true => all.extend(files(&path)),
            false => drop(all.insert(path.clone(), fs::read(&path).unwrap())),
        }
    }
    all
}
/// What the page Status and copies says in this row.
fn says(h: &Home, label: &str) -> String {
    let page = h.menu.page().expect("an open page");
    let row = page.items.iter().find(|i| i.label == h.words.t(label));
    row.map_or(String::new(), |r| r.detail.clone())
}
#[test]
fn status_and_copies_only_reads() {
    use sdl2::keyboard::Keycode;
    let folder = Folder::new("status");
    let server = Server::start(&folder, 0, false);
    let save = |key: &str, value: Value| {
        let base = device(&server, json!({"op": "state"}))["config"].clone();
        let mut wish = base.clone();
        wish[key] = value;
        let saved = device(
            &server,
            json!({"op": "save", "restore": true, "config": wish, "base": base}),
        );
        assert_eq!(saved["ok"], true, "{saved}");
    };
    let copies = || {
        let mut all: Vec<_> = files(&folder.0.join("calmtv/native/copies"))
            .into_keys()
            .collect();
        all.reverse(); // the newest first
        all
    };
    save("sort", json!("alpha"));
    save("dock", json!(["example.news", "example.film"]));
    save("hidden", json!(["example.music"]));
    let start = || {
        let mut tv = Tv::new(server.port, folder.0.join("own"), Platform::default());
        tv.until("the apps", |h| h.startup.ready && h.copies == 3);
        tv.rest();
        tv
    };
    // Home writes beside the drawing. When it has ended, everything is on the disk. A start
    // keeps the settings once, so after the second the file before it is the same as well.
    drop(start());
    drop(start());
    let (calmtv, own) = (folder.0.join("calmtv"), folder.0.join("own"));
    let before = (files(&calmtv), files(&own));
    drop(start());
    let again = (files(&calmtv), files(&own));
    assert!(again == before, "a start without a look writes nothing new");
    let mut tv = start();
    // Nothing for this page before it is opened.
    assert_eq!(asked(&folder, "GET /api/native/copies"), 0);
    let writes = asked(&folder, "POST /api/");

    customise_with_keys(&mut tv);
    choose(&mut tv, "Status and copies");
    tv.until("the copies", |h| says(h, "Saved copies") == "3");
    let word = |tv: &Tv, key: &str| tv.home.words.t(key).to_owned();
    assert!(says(&tv.home, "Service").starts_with(&word(&tv, "Answering")));
    assert_eq!(says(&tv.home, "Your changes"), word(&tv, "All saved"));
    assert_eq!(says(&tv.home, "Last synced"), word(&tv, "just now"));
    assert_eq!(says(&tv.home, "Oldest copy"), word(&tv, "just now"));
    choose(&mut tv, "Compare a copy");
    // The newest copy is from before the last change, the oldest from before all three.
    let title = word(&tv, "What would change");
    let open = move |h: &Home| h.menu.page().is_some_and(|p| p.title == title);
    for (down, wanted) in [
        (0, vec!["Hidden apps"]),
        (2, vec!["Dock", "Hidden apps", "App order"]),
    ] {
        for _ in 0..down {
            tv.press(Keycode::Down);
        }
        tv.press(Keycode::Return);
        tv.until("the comparison", &open);
        let all = rows(&tv.home);
        let wanted: Vec<_> = wanted.iter().map(|k| word(&tv, k)).collect();
        assert_eq!(all[1..all.len() - 1], wanted);
        assert_eq!(all.last(), Some(&word(&tv, "Earlier settings")));
        for _ in &all[2..] {
            tv.press(Keycode::Down);
            tv.press(Keycode::Return);
        }
        tv.press(Keycode::AcBack);
        assert_eq!(tv.home.menu.page().unwrap().index, down);
    }
    // The oldest is damaged, and the one before it goes, while the list is open.
    let (damaged, gone) = (copies()[2].clone(), copies()[1].clone());
    let was = [&damaged, &gone].map(|f| fs::read(f).unwrap());
    let toast = |key: &str| {
        let text = word(&tv, key);
        move |h: &Home| h.toast() == Some(&text)
    };
    let (unreadable, missing) = (
        toast("This copy cannot be read"),
        toast("This copy is no longer there"),
    );
    fs::write(&damaged, &was[0][..20]).unwrap();
    tv.press(Keycode::Return);
    tv.until("that it is damaged", unreadable);
    let left = |n: usize| move |h: &Home| h.menu.page().is_some_and(|p| p.items.len() == n);
    tv.until("a list without it", left(2));
    fs::remove_file(&gone).unwrap();
    assert_eq!(
        tv.home.menu.page().unwrap().index,
        1,
        "on the copy above it"
    );
    tv.press(Keycode::Return);
    tv.until("that it is gone", missing);
    tv.until("a list without it", left(1));
    tv.press(Keycode::AcBack);
    tv.until("one left", |h| says(h, "Saved copies") == "1");
    assert_eq!(says(&tv.home, "Unreadable copies"), "1");
    fs::write(&damaged, &was[0]).unwrap();
    fs::write(&gone, &was[1]).unwrap();
    // Back to Customise and Home. No setting was written or put back by any of it.
    tv.press(Keycode::AcBack);
    let customise = word(&tv, "Customise");
    let status = word(&tv, "Status and copies");
    assert_eq!(focused(&tv.home), format!("{customise} > {status}"));
    tv.press(Keycode::AcBack);
    assert_eq!(focused(&tv.home), format!("button {customise}"));
    tv.rest();
    assert_eq!(asked(&folder, "POST /api/"), writes, "zero writes");
    drop(tv);
    for (dir, was) in [(&calmtv, &before.0), (&own, &before.1)] {
        let is = files(dir);
        let all = was.keys().chain(is.keys());
        let other: Vec<_> = all.filter(|f| was.get(*f) != is.get(*f)).collect();
        assert!(other.is_empty(), "written: {other:?}");
    }
    let mut tv = start();
    // From the comparison one row leads to where a copy is put back, on purpose.
    customise_with_keys(&mut tv);
    choose(&mut tv, "Status and copies");
    tv.until("the copies", |h| says(h, "Saved copies") == "3");
    choose(&mut tv, "Compare a copy");
    tv.press(Keycode::Return);
    tv.until("the comparison", &open);
    choose(&mut tv, "Earlier settings");
    let title = word(&tv, "Earlier settings");
    tv.until("the earlier settings", |h| {
        h.menu.page().is_some_and(|p| p.title == title)
    });
    tv.rest();
    // A double press ends on Cancel.
    tv.press(Keycode::Return);
    let title = word(&tv, "Go back to these settings?");
    assert_eq!(tv.home.menu.page().unwrap().title, title);
    tv.press(Keycode::Return);
    tv.rest();
    assert_eq!(asked(&folder, "POST /api/"), writes, "still none");
    assert!(!tv.home.config().hidden.is_empty());
    customise_with_keys(&mut tv);
    choose(&mut tv, "Earlier settings");
    let title = word(&tv, "Earlier settings");
    tv.until("the earlier settings again", |h| {
        h.menu.page().is_some_and(|p| p.title == title)
    });
    tv.press(Keycode::Return);
    choose(&mut tv, "Yes, go back");
    tv.until("the copy is back", |h| h.config().hidden.is_empty());
    assert_eq!(asked(&folder, "POST /api/native/copies"), 1);
}
#[test]
fn status_follows_a_save_that_stops_halfway() {
    let folder = Folder::new("halfway");
    let mut server = Server::start(&folder, 0, false);
    let port = server.port;
    let mut tv = Tv::new(port, folder.0.join("own"), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    tv.rest();
    tv.run(Command::SetStyle("lin".into()));
    tv.until("that it is kept", |h| !h.pending());
    let word = |key: &str| Words::new("de-DE").t(key).to_owned();
    // The change is on its way when the service goes.
    hold(&folder, WRITE);
    let before = asked(&folder, WRITE);
    tv.run(Command::SetStyle("verre".into()));
    tv.until("the request", |_| asked(&folder, WRITE) > before);
    customise_with_keys(&mut tv);
    choose(&mut tv, "Status and copies");
    let only = word("Saved in Home only");
    tv.until("only here", |h| says(h, "Your changes") == only);
    drop(server);
    hold(&folder, "");
    // It is asked again after ten seconds.
    tv.ahead += 10_000;
    let gone = word("Not answering");
    tv.until("no service", |h| says(h, "Service").starts_with(&gone));
    assert_eq!(says(&tv.home, "Your changes"), only);
    assert_ne!(
        says(&tv.home, "Last synced"),
        word("not since Home started")
    );
    // Home is started again meanwhile: it still knows, but not since when.
    drop(tv);
    let mut tv = Tv::new(port, folder.0.join("own"), Platform::default());
    tv.rest();
    tv.run(Command::Health(calm_home::health::Do::Open));
    let never = word("No answer since Home started");
    tv.until("no answer yet", |h| says(h, "Service") == never);
    assert_eq!(says(&tv.home, "Your changes"), only);
    assert_eq!(
        says(&tv.home, "Last synced"),
        word("not since Home started")
    );
    assert_eq!(says(&tv.home, "Saved copies"), word("unknown"));
    // The service is back: the change arrives, and the open page says so.
    server = Server::start(&folder, port, false);
    tv.ahead += 10_000;
    let saved = word("All saved");
    tv.until("all is saved", |h| {
        if h.menu.depth() == 0 {
            return false;
        }
        says(h, "Your changes") == saved
    });
    assert_eq!(says(&tv.home, "Last synced"), word("just now"));
    assert_eq!(folder.json(KEPT)["config"]["theme"]["id"], "verre");
    drop(server);
}
#[test]
fn an_older_service_says_less_about_the_copies() {
    let folder = Folder::new("status_old");
    let server = Server::start(&folder, 0, true);
    let mut tv = Tv::new(server.port, folder.0.join("own"), Platform::default());
    tv.until("the apps", |h| h.startup.ready);
    tv.rest();
    tv.run(Command::Health(calm_home::health::Do::Open));
    let answering = tv.home.words.t("Answering").to_owned();
    tv.until("its answer", |h| says(h, "Service") == answering);
    let unknown = tv.home.words.t("unknown").to_owned();
    assert_eq!(says(&tv.home, "Saved copies"), unknown);
    assert_eq!(asked(&folder, "POST /api/"), 0);
}

/// What is on the screen of the TV: the last frame that was presented.
#[derive(Clone, Debug, Default)]
struct Frame {
    /// The painter was told of nothing private in it. Only then it lists the texts.
    open: bool,
    texts: Vec<String>,
}
impl Frame {
    fn has(&self, text: &str) -> bool {
        self.texts.iter().any(|t| t.contains(text))
    }
    fn hides_all(&self) -> bool {
        self.open && !["marker"].iter().any(|m| self.has(m))
    }
    /// The widgets are there, with what may be seen of them.
    fn is_full(&self) -> bool {
        self.has("Kalender") && self.has("Jetzt")
    }
}
/// The TV with its screen, and with devices that look at it.
struct Seen<'a, 'b> {
    tv: Tv,
    painter: &'a mut Painter<'b>,
    folder: &'a Folder,
    /// It draws nothing for now.
    slow: bool,
    frame: Frame,
    /// What was on the screen while a picture of it was taken.
    shots: Vec<Frame>,
    /// How many turns that takes.
    long: usize,
    taking: usize,
}
impl<'a, 'b> Seen<'a, 'b> {
    /// The dashboard on this TV.
    fn open(tv: Tv, painter: &'a mut Painter<'b>, folder: &'a Folder) -> Self {
        let mut seen = Self {
            tv,
            painter,
            folder,
            slow: false,
            frame: Frame::default(),
            shots: vec![],
            long: 3,
            taking: 0,
        };
        seen.tv.run(Command::Board(Do::Open));
        seen
    }
    /// One round of the loop in main.rs.
    fn turn(&mut self) {
        let now = self.tv.now();
        self.tv.home.local = Some(Local::now());
        let changed = self.tv.home.tick(now) | self.tv.link.settle(&mut self.tv.home, now);
        if changed && !self.slow {
            self.draw(now);
        }
        // Meanwhile the TV takes its picture.
        if self.folder.0.join("capture").exists() {
            self.shots.push(self.frame.clone());
            self.taking += 1;
            if self.taking > self.long {
                self.taking = 0;
                fs::remove_file(self.folder.0.join("capture")).unwrap();
            }
        }
        std::thread::sleep(Duration::from_millis(3));
    }
    fn draw(&mut self, now: u64) {
        let (home, p) = (&self.tv.home, &mut *self.painter);
        let mut scene = Scene::new(home.design());
        let motion = Motion::on(scene.track(0), 1., home.nav.focus, true);
        let clock = Clock::read(Local::sample(), home.config(), None, 0, &home.words);
        p.texts = Some(vec![]);
        p.begin();
        let frame = motion.frame(now);
        scene.draw(p, home.catalog(), frame, &clock).unwrap();
        dashboard_view::draw(&scene, p, home, false).unwrap();
        masks::draw(&scene, p, home).unwrap();
        let texts = p.texts.take().unwrap();
        self.frame = Frame {
            open: p.can_inspect(),
            texts: texts.into_iter().map(|t| t.text).collect(),
        };
        if self.tv.home.drawn(now) {
            self.tv.link.settle(&mut self.tv.home, now);
        }
    }
    fn until(&mut self, what: &str, good: impl Fn(&Self) -> bool) {
        let end = Instant::now() + Duration::from_secs(20);
        while !good(self) {
            assert!(Instant::now() < end, "never: {what}, {:?}", self.frame);
            self.turn();
        }
    }
    /// One question of a device: "picture", or why there is none.
    fn look(&mut self, server: &Server, who: &str) -> String {
        let mut s = editor_request(server, json!({"op": "look", "id": who}));
        let answer = std::thread::spawn(move || {
            let mut text = String::new();
            s.read_to_string(&mut text).unwrap();
            text
        });
        while !answer.is_finished() {
            self.turn();
        }
        let text = answer.join().unwrap();
        let body: Value = serde_json::from_str(text.split_once("\r\n\r\n").unwrap().1).unwrap();
        let seen = body["image"] == true;
        if seen {
            "picture"
        } else {
            body["reason"].as_str().unwrap()
        }
        .into()
    }
    /// As the page of a device asks, until there is a picture.
    fn picture(&mut self, server: &Server, who: &str) {
        self.shots.clear();
        for _ in 0..6 {
            if self.look(server, who) == "picture" {
                let bad: Vec<_> = self.shots.iter().filter(|f| !f.hides_all()).collect();
                assert!(bad.is_empty(), "{bad:?}");
                let last = self.shots.last().unwrap();
                assert!(last.is_full(), "{last:?}");
                return;
            }
            let next = Instant::now() + Duration::from_millis(2100);
            while Instant::now() < next {
                self.turn();
            }
        }
        panic!("no picture for {who}, {:?}", self.frame);
    }
    fn shows_details(&self) -> bool {
        let calendar = self.tv.home.body(Kind::Calendar);
        let there = calendar.rows.iter().any(|r| r.left.contains("marker"));
        there && !self.frame.open && !self.tv.home.masked()
    }
}
/// A calendar with a marker in every private field.
fn details(folder: &Folder, title: &str) {
    let day = |offset: &str| {
        let out = Process::new("node")
            .args([
                "-p",
                &format!("new Date(Date.now()+{offset}*36e5).toISOString()"),
            ])
            .output()
            .unwrap();
        String::from_utf8(out.stdout).unwrap().trim().to_owned()
    };
    let stamp = |iso: &str| iso[..19].replace(['-', ':'], "") + "Z";
    let (start, end) = (day("-1"), day("1"));
    let calendar = format!(
        "BEGIN:VCALENDAR\r\nX-WR-CALNAME:marker-account\r\nBEGIN:VEVENT\r\nDTSTART:{}\r\nDTEND:{}\r\n\
         SUMMARY:{title}\r\nLOCATION:marker-place\r\nDESCRIPTION:marker-notes\r\n\
         ORGANIZER;CN=marker-person:mailto:marker@calendar.example\r\nEND:VEVENT\r\nEND:VCALENDAR",
        stamp(&start),
        stamp(&end)
    );
    let all = json!({"calendar": calendar});
    fs::write(folder.0.join("private"), all.to_string()).unwrap();
}
#[test]
fn a_device_never_sees_the_details_of_the_dashboard() {
    // Without a screen, and outside the main thread.
    assert!(sdl2::hint::set("SDL_VIDEODRIVER", "dummy"));
    let sdl = sdl2::init().unwrap();
    let window = sdl.video().unwrap().window("test", 1920, 1080);
    let canvas = { window }.hidden().build().unwrap().into_canvas();
    let canvas = canvas.software().build().unwrap();
    let creator = canvas.texture_creator();
    let mut painter = Painter::new(canvas, &creator).unwrap();

    let folder = Folder::new("masks");
    details(&folder, "marker-first");
    let mut server = Server::start(&folder, 0, false);
    let port = server.port;
    let start = || {
        let mut tv = Tv::new(port, folder.0.join("own"), Platform::default());
        tv.until("the dashboard is offered", |h| {
            h.startup.ready && h.has_board
        });
        tv
    };
    let mut tv = start();
    tv.run(Command::Board(Do::Turn(true)));
    for kind in [Kind::Weather, Kind::Sun] {
        tv.run(Command::Board(Do::Remove(kind)));
    }
    tv.run(Command::Board(Do::Add(Kind::Calendar)));
    let asked = |what: &str| folder.read("requests").matches(what).count();
    assert_eq!(
        asked("mask") + asked("guard"),
        0,
        "nothing of it while it is off"
    );
    tv.run(Command::Board(Do::Masks(true)));
    tv.saved(&folder, "calmtv/native/profile.json", |p| {
        p["config"]["maskPreview"] == "on"
    });
    device(
        &server,
        json!({"op": "refresh", "calendar": {"address": "https://calendar.example/x.ics", "titles": true}}),
    );

    // Nobody looks: the person at the TV sees everything.
    let mut seen = Seen::open(tv, &mut painter, &folder);
    seen.until("the details", |s| s.shows_details());

    // Home hears of it and does not get to draw.
    seen.slow = true;
    assert_eq!(seen.look(&server, "one"), "private");
    assert!(
        seen.shots.is_empty() && !seen.frame.open,
        "nothing was taken"
    );
    seen.slow = false;
    let now = seen.tv.now();
    seen.draw(now);
    seen.picture(&server, "one");
    assert!(seen.frame.has("Gerät"), "the TV says so");

    // New data while a slow picture is taken
    details(&folder, "marker-second");
    device(&server, json!({"op": "refresh"}));
    seen.long = 600;
    seen.picture(&server, "one");
    seen.long = 3;
    let calendar = seen.tv.home.body(Kind::Calendar);
    assert!(calendar.rows[0].hidden && calendar.rows[0].left.is_empty());
    let told = device(&server, json!({"op": "state"})).to_string();
    assert!(!told.contains("marker"));

    // The service starts again while somebody looks, then Home does.
    drop(server);
    seen.turn();
    server = Server::start(&folder, port, false);
    seen.picture(&server, "two");
    let Seen { tv, .. } = seen;
    drop(tv);
    let mut seen = Seen::open(start(), &mut painter, &folder);
    seen.picture(&server, "two");
    // And with the details on the screen when it ends
    seen.until("the details are back by themselves", |s| s.shows_details());
    let Seen { tv, .. } = seen;
    drop(tv);
    let mut seen = Seen::open(start(), &mut painter, &folder);
    seen.picture(&server, "one");
    drop(server);
}
