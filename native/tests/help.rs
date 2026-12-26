//! The words on a Home that stays empty (src/help.rs), on a clock of the test's own:
//! when they come and go, where they lead, and that a good start never shows them.
use calm_home::{
    clock::{Clock, Local},
    home::{Effect, Home},
    navigation::Position,
    profile::Snapshot,
    service::Call,
    simulator::{Destination, Simulator},
    startup::Display,
    store::Store,
    words::Words,
};
use sdl2::{
    event::{Event, WindowEvent},
    keyboard::{Keycode, Mod},
};

/// What a request for the apps meets.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Service {
    Well,
    Refused,
    /// Takes the connection and says nothing.
    Silent,
    /// Answers without a single app.
    Bare,
}
use Service::*;

struct Tv {
    home: Home,
    now: u64,
    service: Service,
    apps: Snapshot,
    /// All but the requests for the apps.
    effects: Vec<Effect>,
}
impl Tv {
    fn new(service: Service) -> Self {
        Self::with(service, Display::default(), "en-GB")
    }
    fn with(service: Service, display: Display, locale: &str) -> Self {
        let mut home = Home::new(display, Store::open(None), Words::new(locale));
        home.load(0, false);
        let apps = Simulator::default().snapshot().unwrap();
        let mut tv = Self {
            home,
            now: 0,
            service,
            apps,
            effects: vec![],
        };
        tv.settle();
        tv
    }
    fn settle(&mut self) {
        for effect in self.home.take_effects() {
            let Effect::Load(seq) = effect else {
                self.effects.push(effect);
                continue;
            };
            let none = Snapshot::default();
            let answer = match self.service {
                Well => Some(&self.apps),
                Bare => Some(&none),
                Refused => None,
                Silent => continue,
            };
            self.home.receive(seq, self.now, answer);
        }
    }
    /// Until this moment, 50 ms at a time. When the words came or went, and that each
    /// time Home was drawn again for it.
    fn until(&mut self, end: u64) -> Vec<(u64, bool)> {
        let mut seen = vec![];
        let mut before = self.home.help();
        while self.now < end {
            self.now += 50;
            let drawn = self.home.tick(self.now);
            self.settle();
            // An answer ends the wait for the next event, and `tick` follows at once.
            let drawn = drawn | self.home.tick(self.now) | self.home.startup.ready;
            let help = self.home.help();
            if help != before {
                assert!(drawn, "not drawn at {}", self.now);
                seen.push((self.now, help.is_some()));
                before = help;
            }
        }
        seen
    }
    fn event(&mut self, event: &Event) {
        self.home.event(event, self.now, None, None);
        self.settle();
    }
    fn front(&mut self, on: bool) {
        let win_event = match on {
            true => WindowEvent::FocusGained,
            false => WindowEvent::FocusLost,
        };
        self.event(&Event::Window {
            timestamp: 0,
            window_id: 1,
            win_event,
        });
    }
    fn press(&mut self, code: Keycode) {
        let (timestamp, window_id, keycode) = (0, 0, Some(code));
        let (scancode, keymod, repeat) = (None, Mod::NOMOD, false);
        self.event(&Event::KeyDown {
            timestamp,
            window_id,
            keycode,
            scancode,
            keymod,
            repeat,
        });
        self.now += 50;
        self.home.tick(self.now);
        self.event(&Event::KeyUp {
            timestamp,
            window_id,
            keycode,
            scancode,
            keymod,
            repeat,
        });
        self.now += 100;
    }
    /// With the arrows from the first button to Customise, and OK.
    fn customise(&mut self) {
        assert_eq!(self.home.nav.focus, Position { row: 0, col: 0 });
        while self.home.nav.focus.col + 1 < self.home.bar().len() {
            self.press(Keycode::Right);
        }
        self.press(Keycode::Return);
    }
    fn menu(&self) -> Option<(&str, &str)> {
        let row = self.home.menu.focused().map_or("", |i| i.label.as_str());
        self.home.menu.page().map(|p| (p.title.as_str(), row))
    }
    /// Apps opened, settings changed or anything else that nobody asked for.
    fn acts(&mut self) -> Vec<Effect> {
        let mut all = std::mem::take(&mut self.effects);
        all.retain(|e| match e {
            Effect::Call { call, .. } => call.path == "/api/launch",
            Effect::Remember(_) | Effect::Cancel(_) => false,
            _ => true,
        });
        all
    }
}

#[test]
fn a_start_that_ends_well_never_shows_them() {
    for before in [Refused, Silent, Bare] {
        // The last one is asked again only after the 90 seconds are over.
        for up in [0, 400, 5_000, 30_000, 60_000, 85_000] {
            let mut tv = Tv::new(if up == 0 { Well } else { before });
            assert_eq!(tv.until(up), [], "{before:?} until {up}");
            tv.service = Well;
            assert_eq!(tv.until(up + 120_000), [], "{before:?}, well from {up}");
            assert!(tv.home.startup.ready && !tv.home.catalog().dock.is_empty());
            assert_eq!(tv.acts(), []);
        }
    }
}
#[test]
fn they_come_after_a_long_failure_stay_and_go_with_the_first_answer() {
    for (service, title, from) in [
        (Refused, "Waiting for your apps", 92_400),
        (Silent, "Waiting for your apps", 92_400),
        (Bare, "No apps found yet", 92_400),
    ] {
        let mut tv = Tv::new(service);
        assert_eq!(tv.until(600_000), [(from, true)], "{service:?}");
        assert_eq!(
            tv.home.help().unwrap(),
            [
                title,
                "Home keeps trying by itself.",
                "Customise opens LG Home, Luma or Home Chooser."
            ]
        );
        // Nothing else happened to the screen, and nothing by itself.
        assert_eq!(tv.home.nav.focus, Position { row: 0, col: 0 });
        assert_eq!((tv.menu(), tv.home.toast()), (None, None));
        assert_eq!(tv.acts(), []);
        tv.service = Well;
        let seen = tv.until(700_000);
        assert!(
            matches!(seen[..], [(at, false)] if at <= 665_000),
            "{seen:?}"
        );
        assert!(tv.home.startup.ready);
        assert_eq!(tv.acts(), []);
        // The apps are there now: a later failure is no empty Home.
        tv.service = service;
        tv.home.load(tv.now, false);
        assert_eq!(tv.until(1_200_000), []);
    }
}
#[test]
fn a_home_with_something_to_show_or_nothing_on_purpose_has_none() {
    let mut used = Tv::new(Well);
    used.until(100);
    for service in [Refused, Silent, Bare] {
        let display = used.home.startup.display.clone();
        let mut tv = Tv::with(service, display, "en-GB");
        assert_eq!(tv.until(600_000), [], "{service:?}");
        assert!(!tv.home.startup.ready && !tv.home.catalog().dock.is_empty());
    }
    // Every app hidden by the person: the service is well and nothing is tried again.
    let mut tv = Tv::new(Refused);
    let hidden = &mut tv.apps.config.hidden;
    hidden.extend(tv.apps.apps.iter().map(|a| a.id.clone()));
    hidden.extend(["__hdmi".into(), "__live".into()]);
    tv.service = Well;
    assert_eq!(tv.until(600_000), []);
    assert!(tv.home.startup.ready);
    assert!(tv.home.catalog().dock.is_empty() && tv.home.catalog().grid.is_empty());
}
#[test]
fn arrows_and_ok_visit_another_home_once_and_change_nothing() {
    let homes = [
        ("LG Home", "com.webos.app.home"),
        ("Luma", "com.ecklf.luma"),
        ("Home Chooser", "org.webosbrew.homechooser"),
    ];
    for service in [Refused, Silent, Bare] {
        for (down, (name, id)) in homes.into_iter().enumerate() {
            let mut tv = Tv::new(service);
            tv.until(100_000);
            assert!(tv.home.help().is_some());
            tv.customise();
            assert_eq!(tv.menu(), Some(("Home", "LG Home")));
            // Back only closes the list, on the button it was opened from.
            let button = tv.home.nav.focus;
            tv.press(Keycode::AcBack);
            assert_eq!((tv.menu(), tv.home.nav.focus), (None, button));
            assert!(tv.home.help().is_some());
            tv.press(Keycode::Return);
            for _ in 0..down {
                tv.press(Keycode::Down);
            }
            assert_eq!(tv.menu(), Some(("Home", name)));
            assert_eq!(tv.acts(), [], "nothing before OK");
            tv.press(Keycode::Return);
            // One start, and no setting with it: the TV's own Home stays the chosen one.
            let app = Destination::App(id.into());
            assert_eq!(tv.acts(), [Effect::Launch(app)], "{service:?} {name}");
            // One that is not there says so, by the name it has in the list.
            tv.home.not_opened(id, tv.now);
            let text = format!("Could not open {name}");
            assert_eq!(tv.home.toast(), Some(text.as_str()));
            assert!(tv.menu().is_none() && tv.home.help().is_some());
        }
    }
}
#[test]
fn the_service_can_come_back_under_the_open_list() {
    let mut tv = Tv::new(Refused);
    tv.until(100_000);
    tv.customise();
    tv.press(Keycode::Down);
    tv.service = Well;
    tv.until(120_000);
    assert!(tv.home.startup.ready && tv.home.help().is_none());
    assert_eq!(tv.menu(), Some(("Home", "Luma")), "same list, same row");
    assert_eq!(tv.acts(), [], "nothing opens by itself");
    tv.press(Keycode::Return);
    let acts = tv.acts();
    let [Effect::Call { call, .. }] = &acts[..] else {
        panic!("{acts:?}");
    };
    assert_eq!(call, &Call::launch("com.ecklf.luma", Default::default()));
}
#[test]
fn a_return_to_home_waits_for_one_more_failure() {
    for (service, wait) in [(Refused, 100), (Silent, 5_000)] {
        let mut tv = Tv::new(service);
        tv.until(100_000);
        tv.front(false);
        tv.now += 20_000;
        tv.front(true);
        // Refused at once, or still open: then it can be well by now.
        assert_eq!(tv.home.help().is_some(), service == Refused);
        tv.until(120_000 + wait);
        assert!(tv.home.help().is_some(), "{service:?}");
        assert_eq!(tv.until(200_000), [], "{service:?}");
        tv.front(false);
        tv.service = Well;
        tv.now += 20_000;
        tv.front(true);
        assert!(tv.home.help().is_none() && tv.home.startup.ready);
    }
    // Two minutes in the background of another app are no failure either.
    let mut tv = Tv::new(Silent);
    tv.front(false);
    tv.now = 120_000;
    tv.service = Well;
    tv.front(true);
    assert_eq!(tv.until(300_000), []);
}
#[test]
fn an_idle_screen_still_dims() {
    let mut tv = Tv::new(Refused);
    tv.until(200_000);
    assert!(tv.home.help().is_some());
    assert_eq!(tv.home.touched, 0, "nobody was there");
    let away = tv.now - tv.home.touched;
    let clock = |ms| Clock::read(Local::sample(), tv.home.config(), None, ms, &tv.home.words);
    assert!(clock(away).drift.is_some() && clock(0).drift.is_none());
}
#[test]
fn every_language_names_the_button_and_the_three_homes() {
    let texts = |locale, service| {
        let mut tv = Tv::with(service, Display::default(), locale);
        tv.until(100_000);
        let button = tv.home.bar().last().unwrap().label.clone();
        (tv.home.help().unwrap(), button)
    };
    for service in [Refused, Bare] {
        let (english, _) = texts("en-GB", service);
        for locale in ["en-GB", "en-US", "fr-CH", "de-CH", "nl-NL", "es-ES"] {
            let (lines, button) = texts(locale, service);
            assert!(lines[2].starts_with(&format!("{button} ")), "{lines:?}");
            for name in ["LG Home", "Luma", "Home Chooser"] {
                assert!(lines[2].contains(name), "{lines:?}");
            }
            for (own, other) in lines.iter().zip(&english) {
                let british = own.replace("Customize", "Customise");
                assert_eq!(british == *other, locale.starts_with("en"), "{own}");
            }
        }
    }
}
