//! One Home with one version of the service, for tests/pairs.mjs: it is also built with the
//! sources of an older Home. Says what Home did and what reached the service.
use calm_home::{
    client::{Client, Platform},
    home::{Command, Home},
    keep::Keep,
    link::Link,
    startup::Display,
    store::Store,
    words::Words,
};
use sdl2::{event::Event, keyboard::Keycode};
use serde_json::{Value, json};
use std::{
    fs,
    path::PathBuf,
    time::{Duration, Instant},
};

#[test]
#[ignore = "needs the service that tests/pairs.mjs starts"]
fn pair() {
    let folder = PathBuf::from(std::env::var("CALM_PAIR").unwrap());
    let port: u16 = std::env::var("CALM_PORT").unwrap().parse().unwrap();
    let client = Client::new(([127, 0, 0, 1], port).into(), Platform::default(), || ());
    let mut link = Link::new(client, Keep::open([folder.join("own")]));
    let shown: Display = link.display();
    let mut home = Home::new(shown, Store::open(None), Words::new("en-GB"));
    link.restore(&mut home);
    home.load(0, false);
    // What should happen is waited for, for long: a busy computer is slow. What should not
    // is watched for a moment.
    let expect = std::env::var("CALM_EXPECT").unwrap();
    let expect: Value = serde_json::from_str(&expect).unwrap();
    let ms = |hoped: bool| if hoped { 15_000 } else { 800 };
    let begin = Instant::now();
    let now = || begin.elapsed().as_millis() as u64;
    let read = |name: &str| fs::read_to_string(folder.join(name)).unwrap_or_default();
    let asked = |what: &str| read("requests").lines().filter(|l| *l == what).count();
    // Until something is so, or for a time when it may never be.
    let mut run = |home: &mut Home, ms: u64, good: &dyn Fn(&Home) -> bool| {
        let end = Instant::now() + Duration::from_millis(ms);
        loop {
            home.tick(now());
            link.settle(home, now());
            if good(home) || Instant::now() > end {
                return good(home);
            }
            std::thread::sleep(Duration::from_millis(3));
        }
    };
    let never = |_: &Home| false;
    let apps = run(&mut home, 15_000, &|h| h.startup.ready);
    run(&mut home, 600, &never);

    home.run(Command::SetStyle("lin".into()), now());
    let own = |_: &Home| read("own/profile.json").contains(r#""id":"lin""#);
    let kept_here = run(&mut home, 15_000, &own);
    let there = |_: &Home| read("cytv/native/profile.json").contains(r#""id":"lin""#);
    let kept_there = run(&mut home, ms(expect["both"] == true), &there);

    home.run(Command::Open("example.film".into()), now());
    let film = |_: &Home| read("started").contains("example.film\n");
    let opened = run(&mut home, 15_000, &film);
    home.run(Command::Action("live".into()), now());
    let live = |_: &Home| read("started").contains("com.cleanyourtv.live\n");
    let live = run(&mut home, ms(expect["live"] == true), &live);

    // The first action needs a yes, the second none. OK on each.
    let mut actions = vec![];
    for row in 0..2 {
        home.menu.close();
        home.run(Command::Action("actions".into()), now());
        let listed = |h: &Home| h.menu.page().is_some_and(|p| p.items.len() >= 2);
        run(&mut home, ms(expect["list"] == true), &listed);
        let mut press = |code: Keycode| {
            for down in [true, false] {
                let (keycode, keymod) = (Some(code), sdl2::keyboard::Mod::empty());
                let (timestamp, window_id, scancode, repeat) = (0, 0, None, false);
                #[rustfmt::skip]
                let e = if down {
                    Event::KeyDown { timestamp, window_id, keycode, scancode, keymod, repeat }
                } else {
                    Event::KeyUp { timestamp, window_id, keycode, scancode, keymod, repeat }
                };
                home.event(&e, now(), None, None);
            }
        };
        (0..row).for_each(|_| press(Keycode::Down));
        press(Keycode::Return);
        let did = || {
            let all = read("did");
            let own: Vec<_> = all.lines().filter(|l| !l.starts_with("app ")).collect();
            own.join(" ")
        };
        let hoped = expect["does"][row].as_str().unwrap_or("").to_owned();
        run(&mut home, 15_000, &|_| did() == hoped);
        run(&mut home, 600, &never); // and nothing more
        actions.push(did());
    }
    let out = json!({
        "apps": apps, "opened": opened, "live": live, "kept_here": kept_here,
        "kept_there": kept_there, "actions": actions,
        "asked": {
            "hello": asked("GET /api/native"), "wait": asked("GET /api/native/wait"),
            "profile": asked("POST /api/native/profile"),
            "list": asked("GET /api/native/actions"), "run": asked("POST /api/native/actions"),
        },
    });
    fs::write(folder.join("result.json"), out.to_string()).unwrap();
}
