//! The window, the event loop and what is behind Home: the service of this TV, or on a
//! desktop a made-up one in memory (`--service 127.0.0.1:port` for a real one).
#[cfg(all(target_arch = "arm", target_os = "linux"))]
mod auxv;
use calm_home::{
    client::{ADDRESS, Client, Platform},
    clock::{Clock, Local},
    dashboard::Do,
    dashboard_view, easier, finder_view,
    home::Command,
    home::{Effect, Home},
    keep::Keep,
    lifecycle::{self, Decision},
    link::Link,
    navigation::Position,
    pictures::Picture,
    probe::{self, Probe},
    remote_view,
    render::Painter,
    simulator::{Activity, Simulator},
    stage::{Stage, moving},
    startup::Display,
    store::Store,
    times::Times,
    words::{self, Words},
};
use sdl2::{
    event::Event,
    keyboard::{Keycode, Mod},
    pixels::PixelFormatEnum,
};
use std::{
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::Arc,
};

const ARM: bool = cfg!(all(target_arch = "arm", target_os = "linux"));
/// Where a preview on a computer keeps its files. A program for the TV does not name that folder.
#[cfg(not(all(target_arch = "arm", target_os = "linux")))]
const FOLDER: &str = env!("CARGO_MANIFEST_DIR");
#[cfg(all(target_arch = "arm", target_os = "linux"))]
const FOLDER: &str = "";
fn target(name: &str) -> PathBuf {
    Path::new(FOLDER).join("target").join(name)
}

struct Options {
    began: Option<std::time::Instant>,
    /// How long the window of this computer took, for the probe.
    window: u64,
    list: Vec<String>,
}
impl Options {
    fn on(&self, name: &str) -> bool {
        self.list.iter().any(|a| a == name)
    }
    fn value(&self, name: &str) -> Option<&str> {
        let i = self.list.iter().position(|a| a == name)?;
        self.list.get(i + 1).map(String::as_str)
    }
}

/// Read the frame back before it is presented, and keep it if asked to.
fn inspect(p: &Painter, home: &Home, theme: &str, save: Option<&Path>) -> Result<(), String> {
    if !p.can_inspect() || home.guest.is_some() {
        return Err("Private screen. No diagnostic image saved.".into());
    }
    let (w, h) = p.canvas.output_size()?;
    let pixels = p.canvas.read_pixels(None, PixelFormatEnum::RGBA32)?;
    if let Some(path) = save {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        image::save_buffer(path, &pixels, w, h, image::ColorType::Rgba8)
            .map_err(|e| e.to_string())?;
    }
    let focus = home.nav.focus;
    // The probes sit beside the names of the standard fixture only.
    let standard = home.catalog().find("example.word").is_none();
    if standard
        && home.board.is_none()
        && theme == "classic"
        && focus.row == 1
        && home.menu.depth() == 0
    {
        // A larger name reaches further towards the edge.
        let side = if home.easier().text { 108 } else { 126 };
        for i in 0..home.catalog().dock.len() {
            let x = (side + i as u32 * 218) * w / 1920;
            let y = 960 * h / 1080;
            if (pixels[((y * w + x) * 4) as usize] > 220) != (i == focus.col) {
                return Err(format!("Readback mismatch on {i}"));
            }
        }
    }
    Ok(())
}
fn key(code: Keycode, down: bool) -> Event {
    let (timestamp, window_id, keycode) = (0, 0, Some(code));
    if down {
        Event::KeyDown {
            timestamp,
            window_id,
            keycode,
            scancode: None,
            keymod: Mod::NOMOD,
            repeat: false,
        }
    } else {
        Event::KeyUp {
            timestamp,
            window_id,
            keycode,
            scancode: None,
            keymod: Mod::NOMOD,
            repeat: false,
        }
    }
}
/// Where the TV's service keeps downloaded themes. Only read from here.
const THEMES: &str = "/media/developer/calmtv/themes";
/// The folders this Home may keep its files in, the best one first.
fn folders(options: &Options) -> Vec<PathBuf> {
    if !ARM {
        let dir = options.value("--data");
        return vec![dir.map_or_else(|| target("service-data"), PathBuf::from)];
    }
    let own = std::env::current_exe().ok();
    let own = own.and_then(|p| Some(p.parent()?.join("data")));
    let user = std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".calm-native"));
    own.into_iter().chain(user).collect()
}
/// The service to use, or None for the made-up one.
fn address(options: &Options) -> Result<Option<SocketAddr>, String> {
    match options.value("--service") {
        Some(text) => text
            .parse()
            .ok()
            .filter(|a: &SocketAddr| a.ip().is_loopback())
            .map(Some)
            .ok_or("--service needs an address of this computer, such as 127.0.0.1:8765".into()),
        None => Ok(ARM.then(|| ADDRESS.into())),
    }
}
enum Behind {
    Memory(Box<Simulator>),
    Service(Box<Link>),
}
impl Behind {
    fn settle(&mut self, home: &mut Home, now: u64) -> Result<bool, String> {
        match self {
            Self::Memory(sim) => settle(home, sim, now),
            Self::Service(link) => Ok(link.settle(home, now)),
        }
    }
    /// Give a real service the time to answer, for a picture.
    fn rest(&mut self, home: &mut Home, now: u64) -> Result<(), String> {
        let started = std::time::Instant::now();
        while matches!(self, Self::Service(_)) && started.elapsed().as_millis() < 400 {
            self.settle(home, now)?;
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        self.settle(home, now).map(|_| ())
    }
}
/// Carry out effects in memory. Nothing here can reach a device or a settings file.
fn settle(home: &mut Home, sim: &mut Simulator, now: u64) -> Result<bool, String> {
    let mut changed = false;
    // An answer can lead to another request.
    loop {
        let effects = home.take_effects();
        if effects.is_empty() {
            return Ok(changed);
        }
        for effect in effects {
            match effect {
                // The phone's request stays open until there is something to say.
                Effect::Call { call, .. } if sim.waits(&call) => (),
                Effect::Call { token, call } => {
                    let reply = sim.call(&call);
                    if reply.is_some() {
                        home.service_spoke(now);
                    }
                    changed |= home.answer(token, reply.as_ref(), now);
                    sim.transition(Activity::Home);
                }
                Effect::Launch(target) => {
                    sim.launch(target).map_err(|e| format!("{e:?}"))?;
                    sim.transition(Activity::Home);
                }
                Effect::Save(_) | Effect::Remember(_) | Effect::Cancel(_) => (),
                // The sample never changes.
                Effect::Load(seq) => {
                    let sample = sim.sample.take();
                    changed |= home.receive(seq, now, sample.as_ref());
                    sim.sample = sample;
                }
                other => eprintln!("Desktop effect {other:?}"),
            }
        }
    }
}
/// Keys on a clock of their own, so a scripted picture is the same every time.
fn play(home: &mut Home, behind: &mut Behind, script: &str) -> Result<(), String> {
    let mut now = 10_000;
    for word in script.split(',').filter(|w| !w.is_empty()) {
        let (code, hold) = match word {
            "wait" | "minute" => {
                now += if word == "wait" { 400 } else { 60_000 };
                home.tick(now);
                behind.rest(home, now)?;
                continue;
            }
            "ok" => (Keycode::Return, 40),
            "hold" => (Keycode::Return, 700),
            "back" => (Keycode::AcBack, 40),
            name => (
                Keycode::from_name(name).ok_or(format!("Unknown key {name}"))?,
                40,
            ),
        };
        home.event(&key(code, true), now, None, None);
        now += hold;
        home.tick(now);
        home.event(&key(code, false), now, None, None);
        now += 60;
        behind.rest(home, now)?;
    }
    Ok(())
}

fn main() -> Result<(), String> {
    let started = std::time::Instant::now();
    let options = Options {
        list: std::env::args().skip(1).collect(),
        began: Some(started),
        window: 0,
    };
    #[cfg(all(target_arch = "arm", target_os = "linux"))]
    lifecycle::configure()?;
    let sdl = sdl2::init()?;
    let video = sdl.video()?;
    lifecycle::listen(&sdl.event()?)?;
    let driver = if ARM { "opengles2" } else { "opengl" };
    let index = sdl2::render::drivers()
        .position(|d| d.name == driver)
        .ok_or("Required GL renderer missing")?;
    sdl2::hint::set("SDL_RENDER_SCALE_QUALITY", "linear");
    let full = ARM || options.on("--full") || options.on("--shot") || options.on("--tour");
    let (width, height) = if full { (1920, 1080) } else { (960, 540) };
    let window = video
        .window("Calm TV • local preview", width, height)
        .position_centered()
        .opengl()
        .build()
        .map_err(|e| e.to_string())?;
    let canvas = window
        .into_canvas()
        .index(index as u32)
        .accelerated()
        .build()
        .map_err(|e| e.to_string())?;
    let creator = canvas.texture_creator();
    let mut options = options;
    if !ARM && options.on("--probe") {
        // A Mac takes a third of a second to give a new window its first events. That has
        // nothing to do with Home: the clock starts later by as much, and says so.
        let waited = std::time::Instant::now();
        sdl.event_pump()?.pump_events();
        options.began = Some(started + waited.elapsed());
        options.window = waited.elapsed().as_millis() as u64;
    }
    let mut painter = Painter::new(canvas, &creator)?;
    if let Some(file) = options.value("--tour").filter(|_| !ARM) {
        return tour(&sdl, &mut painter, file);
    }
    run(&options, &sdl, &mut painter)
}
/// Many pictures in one go for tools/matrix.mjs: each line of the file has the
/// options of one. Says what each of them reads like, one JSON line a picture.
/// The ratios are not rounded: 4.499 is below 4.5.
fn tour(sdl: &sdl2::Sdl, painter: &mut Painter, file: &str) -> Result<(), String> {
    let lines = std::fs::read_to_string(file).map_err(|e| e.to_string())?;
    for line in lines.lines() {
        let list = serde_json::from_str(line).map_err(|e| e.to_string())?;
        painter.texts = Some(Vec::new());
        let started = std::time::Instant::now();
        run(
            &Options {
                list,
                began: None,
                window: 0,
            },
            sdl,
            painter,
        )
        .map_err(|e| format!("{line}: {e}"))?;
        let texts = painter.texts.take().unwrap_or_default();
        let texts: Vec<_> = texts
            .iter()
            .map(|t| {
                let (r, c) = (t.place, t.color);
                serde_json::json!({
                    "text": t.text, "size": t.size, "bold": t.bold, "part": t.part,
                    "ratio": t.contrast, "cut": t.cut, "short": t.short,
                    "box": [r.x, r.y, r.width(), r.height()],
                    "ink": [c.r, c.g, c.b, c.a], "back": t.back, "rows": [t.ink.0, t.ink.1],
                    "opacity": f64::from((t.opacity * 100.).round()) / 100.,
                })
            })
            .collect();
        let ms = started.elapsed().as_millis() as u64;
        println!(
            "{}",
            serde_json::json!({"ms": ms, "cache": painter.cached_bytes(), "texts": texts})
        );
    }
    Ok(())
}
fn run(options: &Options, sdl: &sdl2::Sdl, painter: &mut Painter) -> Result<(), String> {
    let smoke = options.on("--smoke");
    let service = address(options)?;
    let mut sim = Simulator::default();
    if options.on("--dashboard") || options.on("--watched") {
        let made_up = include_str!("../fixtures/widgets.json");
        sim.widgets = serde_json::from_str(made_up).map_err(|e| e.to_string())?;
    }
    if options.on("--presses") {
        sim.presses = Some(serde_json::json!({}));
    }
    match options.value("--fixture") {
        Some("long") => sim.reply = Some(include_bytes!("../fixtures/long.json").to_vec()),
        // The HDMI card first in the dock, and an input pinned to Home.
        Some("hdmi") => sim.reply = Some(include_bytes!("../fixtures/hdmi.json").to_vec()),
        Some("scripts") => sim.reply = Some(include_bytes!("../fixtures/scripts.json").to_vec()),
        // A TV that lists no app and no input.
        Some("bare") => {
            let none = r#"{"version":"1.10.0","apps":[],"config":{"options":{"liveTv":false}}}"#;
            sim.reply = Some(none.into());
        }
        Some("many") => {
            let apps: Vec<_> = (0..1500)
                .map(|i| serde_json::json!({"id": format!("example.app{i}"), "title": format!("App {i}")}))
                .collect();
            let many = serde_json::json!({"version": "1.10.0", "apps": apps, "config": {"dock": ["example.app0", "example.app1"]}});
            sim.reply = Some(many.to_string().into());
        }
        _ => (),
    }
    let offline = options.on("--offline");
    if offline {
        sim.copies = None;
    }
    sim.leaves = options.on("--leaves");
    let theme = match options.value("--theme") {
        // The name this preview used for Classic's default design.
        None | Some("paysage") => "classic",
        Some(id) => id,
    };
    let themes = options.value("--themes").or(ARM.then_some(THEMES));
    let store = Store::open(themes.map(PathBuf::from));
    if store.get(theme).is_none() {
        return Err(format!("Unknown theme {theme}"));
    }
    // The design then comes from the settings, not from here.
    let theme = if service.is_some() { "service" } else { theme };
    let mut sample = sim.snapshot().map_err(|_| "Fixture missing")?;
    sample.config.theme = serde_json::json!({"id": theme});
    if !ARM && options.on("--sample-weather") {
        let extra = &mut sample.config.extra;
        extra.insert("weather".into(), "brussels".into());
        // Partly cloudy, or the code given after it
        let code = options
            .value("--sample-weather")
            .and_then(|c| c.parse().ok());
        let code = code.unwrap_or(2_u8);
        sim.weather = Some(serde_json::json!({"temp": 12, "code": code, "stale": offline}));
    }
    let suffix = if theme == "classic" {
        String::new()
    } else {
        format!("-{theme}")
    };
    // A tour shows what it is given, not what an earlier picture left behind.
    let cache =
        (!ARM && painter.texts.is_none()).then(|| target(&format!("simulator-cache{suffix}")));
    let system = ARM.then(words::system).flatten();
    let locale = options.value("--locale").or(system.as_deref());
    let words = Words::new(locale.unwrap_or("fr-FR"));
    let (mut home, mut behind) = if let Some(address) = service {
        let events = sdl.event()?;
        // SAFETY: one event type for the whole run. It carries no pointers.
        let type_ = unsafe { events.register_event()? };
        let sender = events.event_sender();
        let wake = move || {
            let _ = sender.push_event(Event::User {
                timestamp: 0,
                window_id: 0,
                type_,
                code: 0,
                data1: std::ptr::null_mut(),
                data2: std::ptr::null_mut(),
            });
        };
        let platform = if ARM {
            Platform::tv()
        } else {
            Platform::default()
        };
        let client = Client::new(address, platform, wake);
        let mut link = Link::new(client, Keep::open(folders(options)));
        let mut home = Home::new(link.display(), store, words);
        link.restore(&mut home);
        home.load(0, false);
        (home, Behind::Service(Box::new(link)))
    } else {
        let display = cache.as_ref().and_then(|p| Display::load(p).ok());
        let mut home = Home::new(display.unwrap_or_default(), store, words);
        home.adopt_theme(&sample.config.theme);
        let request = home.startup.refresh(sim.now_ms(), false).unwrap();
        if home.receive(request, sim.now_ms(), (!offline).then_some(&sample))
            && let Some(dir) = &cache
        {
            home.startup.display.save(dir).map_err(|e| e.to_string())?;
        }
        if home.catalog().dock.is_empty() && painter.texts.is_none() {
            return Err("Test fixture has no dock".into());
        }
        sim.sample = (!offline).then_some(sample);
        (home, Behind::Memory(Box::new(sim)))
    };
    let fixed = smoke || options.on("--shot");
    // A picture at another hour, for the light of the landscapes.
    let hour = options.value("--hour").filter(|_| !ARM);
    let hour = hour.map(|h| h.parse::<i64>().map_err(|e| format!("--hour: {e}")));
    let hour = hour.transpose()?;
    let today = || {
        let mut local = if fixed { Local::sample() } else { Local::now() };
        if let Some(hour) = hour {
            local.epoch += (hour - (local.epoch + i64::from(local.offset)) / 3600 % 24) * 3600;
        }
        Some(local)
    };
    home.local = today();
    // A picture of the person's own, for this preview only.
    if let Some(file) = options.value("--picture").filter(|_| !ARM) {
        let id = "0123456789abcdef";
        let bytes = std::fs::read(file).map_err(|e| e.to_string())?;
        let mut config = home.profile();
        let contrast = options.value("--contrast").unwrap_or("normal");
        let set = serde_json::json!({"show": [id], "contrast": contrast});
        config.config.extra.insert("pictures".into(), set);
        home.adopt(config);
        home.picture = Picture::decode(id, bytes).map(Arc::new);
    }
    // "Easier to see", such as contrast=strong,text=large
    if let Some(list) = options.value("--easier").filter(|_| !ARM) {
        let mut config = home.profile();
        let set: serde_json::Map<_, _> = list
            .split(',')
            .filter_map(|c| c.split_once('='))
            .map(|(name, word)| (name.to_owned(), word.into()))
            .collect();
        config.config.extra.insert(easier::KEY.into(), set.into());
        home.adopt(config);
    }
    home.has_board |= !ARM && options.on("--dashboard");
    // Private details hidden while somebody looks, on a dashboard that has some.
    if !ARM && options.on("--watched") {
        let widgets = ["calendar", "clock", "world", "sun"];
        let widgets = widgets.map(|kind| serde_json::json!({"kind": kind}));
        let mut profile = home.profile();
        let extra = &mut profile.config.extra;
        extra.insert("maskPreview".into(), "on".into());
        let page = serde_json::json!({"on": true, "widgets": widgets});
        extra.insert("dashboard".into(), page);
        home.adopt(profile);
        home.has_board = true;
        home.tick(0);
        home.looked_at(Some("somebody"), 0);
    }
    home.has_guest |= !ARM && options.on("--guest");
    home.has_house |= !ARM && options.on("--house");
    // Named actions of two lengths for the lists of buttons.
    if !ARM && options.on("--named") {
        let name = |id: &str, name: &str| (id.to_owned(), name.to_owned());
        let long = "Everything off before we go to bed tonight";
        home.named = Some(vec![name("a1", "Movie night"), name("a2", long)]);
    }
    behind.settle(&mut home, 0)?;
    if options.on("--shot") {
        behind.rest(&mut home, 1)?;
    }
    if home.has_board && service.is_none() {
        home.run(Command::Board(Do::Turn(true)), 1);
        home.run(Command::Board(Do::Open), 1);
        behind.settle(&mut home, 1)?;
    }
    // The page of the dashboard, with the setting that hides its details from phones.
    if !ARM && options.on("--masks") {
        home.masks.able = true;
        home.run(Command::Board(Do::Turn(true)), 1);
    }
    if !ARM && options.on("--actions") {
        home.run(Command::Action("actions".into()), 1);
        behind.settle(&mut home, 1)?;
    }
    if let Some(script) = options.value("--play") {
        play(&mut home, &mut behind, script)?;
    }
    let mut stage = Stage::new(&home, smoke || options.on("--reduced-motion"));
    let read_clock = |home: &Home, idle| {
        let now = home.local.unwrap_or_else(Local::sample);
        let weather = home.weather.as_ref();
        let mut clock = Clock::read(now, home.config(), weather, idle, &home.words);
        clock.date.push_str(&home.vpn_text());
        clock
    };
    let mut display_clock = read_clock(&home, 0);
    if let Some(path) = options.value("--shot") {
        if let Some(idle) = options.value("--idle").filter(|_| !ARM) {
            display_clock = read_clock(&home, idle.parse().unwrap_or(0) * 1000);
        }
        stage.show(painter, &mut home, &display_clock, u64::MAX / 2)?;
        // The dock is not there on the idle screen.
        let theme = display_clock.drift.map_or(theme, |_| "idle");
        return inspect(painter, &home, theme, Some(Path::new(path)));
    }

    let started = std::time::Instant::now();
    let elapsed = || started.elapsed().as_millis() as u64;
    let mut events = sdl.event_pump()?;
    let folder = target(&format!("native{suffix}"));
    let began = options.began.unwrap_or(started);
    let since = move || began.elapsed().as_secs_f64() * 1000.;
    let present = |p: &mut Painter, home: &Home| -> Result<(), String> {
        if smoke {
            let name = match home.nav.focus {
                Position { row: 2.., .. } => "grid.png",
                Position { col: 0, .. } => "home.png",
                _ => "right.png",
            };
            let file = folder.join(name);
            let save = options.on("--capture").then_some(file.as_path());
            inspect(p, home, theme, save)?;
        }
        p.canvas.present();
        Ok(())
    };
    let mut last_tick = 0;
    let own = std::env::current_exe().ok().filter(|_| ARM);
    let beside = own
        .as_deref()
        .map_or(options.value("--data").map(Path::new), Path::parent);
    let mut times = Times::open(beside, &folders(options), began);
    stage.show(painter, &mut home, &display_clock, 0)?;
    present(painter, &home)?;
    if let Some(times) = &mut times {
        times.drawn(false, home.catalog().dock.len());
    }
    // what to add to a time of the probe for that of the computer's clock, which others go by too
    let clock = || {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
        now.map_or(0., |t| t.as_secs_f64() * 1000. - since())
    };
    let clock_first = clock();
    let mut probe = options.value("--probe").filter(|_| !ARM).map(|wait| {
        let number = |text: &str| text.parse().unwrap_or(0);
        let cycles = options.value("--cycles").map_or(0, number);
        let mut probe = Probe::new(number(wait), cycles as usize, options.on("--try"));
        probe.drawn(since(), &home);
        probe
    });
    if smoke {
        let queue = sdl.event()?;
        for code in [
            Keycode::Right,
            Keycode::Down,
            Keycode::Home,
            Keycode::Home,
            Keycode::Down,
            Keycode::Backspace,
        ] {
            queue.push_event(key(code, true))?;
        }
        queue.push_event(Event::Quit { timestamp: 0 })?;
    }
    let mut last_draw = 0;
    let mut animating = false;
    // Whether tiles may still have to be made for the next button.
    let mut ahead = true;
    let mut saw_grid = false;
    loop {
        if let Some(probe) = &mut probe {
            if probe.over(since()) {
                println!("{}", probe.report(options.window, [clock_first, clock()]));
                break;
            }
            if let Some(event) = probe.next(since(), &home) {
                sdl.event()?.push_event(event)?;
            }
        }
        let timeout = if ahead {
            0
        } else if animating {
            16
        } else {
            let weather = moving(&stage, &home, &display_clock);
            let next = weather.map(|ms| (last_draw + ms).saturating_sub(elapsed()) as u32);
            home.wait_ms(elapsed()).min(next.unwrap_or(u32::MAX))
        };
        let timeout = probe.as_ref().map_or(timeout, |_| timeout.min(20));
        let mut redraw = home.tick(elapsed());
        if redraw {
            // Something was due: draw it before waiting for the next event.
        } else if let Some(event) = lifecycle::wait(&mut events, timeout) {
            if probe.is_some()
                && matches!(event, Event::Window { window_id, .. } if window_id != probe::WINDOW)
            {
                continue;
            }
            if lifecycle::wanted(&event) {
                painter.canvas.window_mut().raise();
                continue;
            }
            let now = elapsed();
            let (heard, away) = (std::time::Instant::now(), home.nav.hidden);
            let button = matches!(event, Event::KeyDown { repeat: false, .. });
            let mouse = matches!(
                event,
                Event::MouseMotion { .. }
                    | Event::MouseButtonDown { .. }
                    | Event::MouseButtonUp { .. }
                    | Event::MouseWheel { .. }
            );
            if mouse && !home.pointer() {
                continue;
            }
            if !ARM
                && home.menu.depth() == 0
                && home.find.is_none()
                && !home.remote.on
                && matches!(
                    event,
                    Event::KeyDown {
                        keycode: Some(Keycode::Escape),
                        ..
                    }
                )
            {
                break;
            }
            let pointer = match event {
                Event::MouseMotion { x, y, .. }
                | Event::MouseButtonDown { x, y, .. }
                | Event::MouseButtonUp { x, y, .. } => Some((x, y)),
                _ => None,
            };
            let input = pointer.is_some()
                || matches!(event, Event::KeyDown { .. } | Event::MouseWheel { .. });
            if !home.nav.hidden && input {
                home.touched = now;
                // The first input on the idle screen only wakes it.
                if display_clock.drift.is_some() {
                    display_clock = read_clock(&home, 0);
                    home.nav.resume(now);
                    stage.show(painter, &mut home, &display_clock, now)?;
                    present(painter, &home)?;
                    continue;
                }
            }
            let at = pointer.and_then(|(x, y)| {
                if let Some(find) = &home.find {
                    return finder_view::hit(find, &home.words, x, y);
                }
                if home.remote.on {
                    return remote_view::hit(&stage.scene, painter, &home, x, y);
                }
                if home.board.is_some() {
                    let col = dashboard_view::hit(&stage.scene, painter, &home, x, y)?;
                    return Some(Position { row: 0, col });
                }
                stage
                    .scene
                    .hit(painter, home.catalog(), stage.motion.frame(now), x, y)
            });
            let row =
                pointer.and_then(|(x, y)| stage.scene.menu_row(painter, home.menu.page()?, x, y));
            let ours = probe.as_mut().is_some_and(|p| p.takes(&event, &home));
            match home.event(&event, now, at, row) {
                Decision::Quit => break,
                Decision::Redraw => {
                    home.touched = now;
                    redraw = true;
                }
                _ => (),
            }
            if let Some(probe) = probe.as_mut().filter(|_| ours) {
                probe.handled(since(), &home);
            }
            if let Some(times) = &mut times {
                if away && !home.nav.hidden {
                    times.asked("return", heard);
                } else if button && redraw && !home.nav.hidden {
                    times.asked("key", heard);
                }
            }
        } else if smoke && !animating {
            return Err("SDL test event missing".into());
        }
        redraw |= behind.settle(&mut home, elapsed())?;
        if home.nav.hidden {
            (animating, ahead) = (false, false);
            continue;
        }
        let now = elapsed();
        if now.saturating_sub(last_tick) >= 1000 {
            last_tick = now;
            home.local = today();
            // A menu stays readable for as long as it is open.
            let open = home.menu.depth() > 0 || home.find.is_some() || home.remote.on;
            let idle = now.saturating_sub(home.touched);
            let next = read_clock(&home, if open { 0 } else { idle });
            redraw |= next != display_clock;
            display_clock = next;
        }
        redraw |= moving(&stage, &home, &display_clock).is_some_and(|ms| now >= last_draw + ms);
        if redraw || animating {
            last_draw = now;
            stage.sync(&home);
            stage.motion.change(home.shown_focus(), now);
            saw_grid |= home.nav.focus.row >= 2;
            stage.show(painter, &mut home, &display_clock, now)?;
            present(painter, &home)?;
            animating = stage.motion.moving(now, home.nav.hidden);
            if home.drawn(now) {
                animating |= behind.settle(&mut home, now)?;
            }
            if let Some(times) = &mut times {
                times.drawn(animating, home.catalog().dock.len());
            }
            if let Some(probe) = &mut probe {
                probe.drawn(since(), &home);
            }
            ahead = !animating;
        } else if ahead {
            ahead = stage.ahead(painter, &home);
        }
    }
    if smoke {
        // Where the grid is a part of Home, Back shows the running apps instead.
        let back = if home.design().grid_folds() {
            home.nav.focus == (Position { row: 1, col: 1 })
        } else {
            home.menu.depth() == 1
        };
        if !saw_grid || !back {
            return Err(format!("Unexpected final focus {:?}", home.nav.focus));
        }
        println!(
            "PASS {} GL frames, Right, grid, Back and Quit",
            sdl.video()?.current_video_driver()
        );
    }
    Ok(())
}
