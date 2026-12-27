//! For `tools/starts.mjs`, never on a TV: one press as soon as the dock is there, or on the
//! toolbar when it does not come in time, then leaving and coming back as often as asked.
//! Goes through the same loop as a person's press. A press counts only when Home took it,
//! it led to the place it should lead to, and the picture after it still shows that place.
use crate::{
    home::{Command, Home},
    navigation::{Position, map_col},
};
use sdl2::{
    event::{Event, WindowEvent},
    keyboard::{Keycode, Mod},
};
use serde_json::json;

/// Marks the window events made here. Real ones of the computer do not count.
pub const WINDOW: u32 = 4242;
const LATEST: f64 = 3000.;
/// After the last try, so that the service hears of it. A slow one takes its time.
const HEARD: f64 = 1500.;
/// The ways out that need no service.
const WAYS: [&str; 3] = [
    "com.webos.app.home",
    "com.ecklf.luma",
    "org.webosbrew.homechooser",
];

#[derive(Clone, Copy, PartialEq, Eq)]
enum Step {
    Key,
    Moved,
    Away,
    Back,
    Returned,
    Again,
    MovedAgain,
    Ways,
    Dock,
    Done,
    /// The answer that did not come, and why.
    Lost(&'static str),
}
/// One press, from the queue to its picture.
#[derive(Clone, Copy)]
struct Press {
    from: Position,
    to: Position,
    queued: f64,
    handled: Option<f64>,
    submitted: Option<f64>,
}
pub struct Probe {
    step: Step,
    /// How long to wait for the dock before the press goes to the toolbar.
    wait: f64,
    cycles: usize,
    tries: bool,
    since: f64,
    /// The first press, which later ones never change.
    start: Option<Press>,
    press: Option<Press>,
    first: Option<(f64, usize)>,
    ways: Option<f64>,
    dock: Option<f64>,
    usable: Option<f64>,
    returns: Vec<f64>,
    keys: Vec<f64>,
    /// Each time away and back: when it began, Home was in front again, its picture, the
    /// press and its picture. There is room for all of them from the beginning.
    log: Vec<[f64; 5]>,
    away: f64,
    shown: f64,
    /// For the tries: a key is on its way, OK still has to be let go, OK went to the dock.
    sent: bool,
    down: bool,
    asked: bool,
    tried: usize,
    recovery: Option<bool>,
    /// OK was pressed on the dock: the app Home then began to open, or none (false).
    opened: Option<Option<String>>,
}
fn key(code: Keycode, down: bool) -> Event {
    let (timestamp, window_id, keycode) = (0, WINDOW, Some(code));
    let (scancode, keymod, repeat) = (None, Mod::NOMOD, false);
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
fn window(win_event: WindowEvent) -> Event {
    Event::Window {
        timestamp: 0,
        window_id: WINDOW,
        win_event,
    }
}
/// A key that moves the focus from where it is, and where to. None with a single place.
fn aim(home: &Home) -> Option<(Keycode, Position)> {
    let nav = &home.nav;
    let Position { row, col } = nav.focus;
    let to = |row, col| Position { row, col };
    let other = |row| to(row, map_col(nav.width(nav.focus.row), nav.width(row), col));
    if col + 1 < nav.width(row) && col == 0 {
        Some((Keycode::Right, to(row, 1)))
    } else if col > 0 {
        Some((Keycode::Left, to(row, col - 1)))
    } else if row == 1 && nav.width(0) > 0 {
        Some((Keycode::Up, other(0)))
    } else if row == 0 && nav.width(1) > 0 {
        Some((Keycode::Down, other(1)))
    } else {
        None
    }
}
/// Would OK open one of the apps in the dock? One kept from last time only shows.
fn opens(home: &Home) -> bool {
    let apps = &home.snapshot().apps;
    let dock = &home.catalog().dock;
    dock.iter()
        .any(|c| home.startup.destination(&c.id, apps).is_some())
}
impl Probe {
    /// `tries`: at the end go to a way out and open the first app of the dock.
    pub fn new(wait: u32, cycles: usize, tries: bool) -> Self {
        Self {
            step: Step::Key,
            wait: f64::from(wait),
            cycles,
            tries,
            since: 0.,
            start: None,
            press: None,
            first: None,
            ways: None,
            dock: None,
            usable: None,
            returns: Vec::with_capacity(cycles),
            keys: Vec::with_capacity(cycles),
            log: Vec::with_capacity(cycles),
            away: 0.,
            shown: 0.,
            sent: false,
            down: false,
            asked: false,
            tried: 0,
            recovery: None,
            opened: None,
        }
    }
    /// The next event to put in the queue, if it is time for one. `now` is in ms since
    /// the program began, as in all of this.
    pub fn next(&mut self, now: f64, home: &Home) -> Option<Event> {
        let (step, event) = match self.step {
            Step::Key if self.dock.is_some() || now >= self.wait => {
                (Step::Moved, self.send(now, home)?)
            }
            Step::Away => {
                self.away = now;
                (Step::Back, window(WindowEvent::FocusLost))
            }
            Step::Back if home.nav.hidden => (Step::Returned, window(WindowEvent::FocusGained)),
            Step::Again => (Step::MovedAgain, self.send(now, home)?),
            Step::Ways | Step::Dock if !self.sent => {
                let event = self.attempt(now, home)?;
                self.sent = true;
                (self.step, event)
            }
            _ => return None,
        };
        self.step = step;
        self.since = now;
        Some(event)
    }
    fn send(&mut self, now: f64, home: &Home) -> Option<Event> {
        let Some((code, to)) = aim(home) else {
            self.step = Step::Lost("there is only one place, so no press can move");
            return None;
        };
        self.press = Some(Press {
            from: home.nav.focus,
            to,
            queued: now,
            handled: None,
            submitted: None,
        });
        self.keep();
        Some(key(code, true))
    }
    /// The first press stays as it was, whatever the later ones do.
    fn keep(&mut self) {
        if matches!(self.step, Step::Key | Step::Moved) {
            self.start = self.press;
        }
    }
    /// The loop is about to hand this event to Home. Is it the press from here?
    pub fn takes(&mut self, event: &Event, home: &Home) -> bool {
        let (Event::KeyDown { window_id, .. } | Event::KeyUp { window_id, .. }) = event else {
            return false;
        };
        if *window_id != WINDOW {
            return false;
        }
        if !matches!(self.step, Step::Moved | Step::MovedAgain) {
            return self.sent;
        }
        let Some(p) = self.press.filter(|p| p.handled.is_none()) else {
            return false;
        };
        if home.nav.hidden {
            self.step = Step::Lost("Home was not in front any more when the press came");
        } else if home.nav.focus != p.from {
            self.step = Step::Lost("the focus had moved before the press came");
        }
        !matches!(self.step, Step::Lost(_))
    }
    /// Home has taken the event for which `takes` said yes.
    pub fn handled(&mut self, now: f64, home: &Home) {
        if std::mem::take(&mut self.sent) {
            return;
        }
        let Some(p) = &mut self.press else {
            return;
        };
        if home.nav.focus == p.to {
            p.handled = Some(now);
            self.keep();
        } else {
            self.step = Step::Lost("the press did not lead where it should");
        }
    }
    /// A picture was handed to the screen.
    pub fn drawn(&mut self, now: f64, home: &Home) {
        let cards = home.catalog().dock.len();
        self.first.get_or_insert((now, cards));
        if !home.bar().is_empty() {
            self.ways.get_or_insert(now);
        }
        if cards > 0 {
            self.dock.get_or_insert(now);
        }
        if self.usable.is_none() && opens(home) {
            self.usable = Some(now);
        }
        match self.step {
            Step::Returned if !home.nav.hidden => {
                self.returns.push(now - self.since);
                self.shown = now;
                self.step = Step::Again;
            }
            Step::Moved | Step::MovedAgain => self.answered(now, home),
            _ => (),
        }
    }
    /// Only the picture after a press that Home took can be its answer.
    fn answered(&mut self, now: f64, home: &Home) {
        let Some(p) = self.press.as_mut().filter(|p| p.handled.is_some()) else {
            return;
        };
        if home.nav.focus != p.to {
            self.step = Step::Lost("the focus had moved on before the picture");
            return;
        }
        p.submitted = Some(now);
        let queued = p.queued;
        let took = now - queued;
        self.keep();
        if self.step == Step::MovedAgain {
            self.keys.push(took);
            let back = self.shown - self.returns.last().copied().unwrap_or_default();
            self.log.push([self.away, back, self.shown, queued, now]);
        }
        self.step = if self.keys.len() < self.cycles {
            Step::Away
        } else if self.tries {
            Step::Ways
        } else {
            Step::Done
        };
    }
    /// The next key on the way to another Home, and then to the first app of the dock.
    fn attempt(&mut self, now: f64, home: &Home) -> Option<Event> {
        // The service may still answer.
        if self.step == Step::Dock && !self.down && !self.asked && !opens(home) && now < self.wait {
            return None;
        }
        self.tried += 1;
        if self.tried > 80 {
            self.step = Step::Lost("the way to another Home or to the dock was not found");
            return None;
        }
        if std::mem::take(&mut self.down) {
            return Some(key(Keycode::Return, false));
        }
        let Position { row, col } = home.nav.focus;
        let command = |i: &crate::menu::Item<Command>| i.command.clone();
        let code = if self.step == Step::Dock {
            if self.asked {
                self.opened = Some(home.opening.as_ref().map(|o| o.0.clone()));
            }
            if self.asked || home.nav.width(1) == 0 {
                self.step = Step::Done;
                return None;
            }
            match (row, col) {
                (0, _) => Keycode::Down,
                (1, 0) => {
                    self.asked = true;
                    Keycode::Return
                }
                _ => Keycode::Left,
            }
        } else if let Some(page) = home.menu.page() {
            let way = |i| matches!(command(i), Some(Command::Start(id, _)) if WAYS.contains(&id.as_str()));
            let found = page.items.iter().filter(|i| way(i)).count();
            match page.items.get(page.index).and_then(command) {
                // Home Chooser is the last one and changes nothing by itself.
                Some(Command::Start(id, _)) if id == WAYS[2] => {
                    self.recovery = Some(found == WAYS.len());
                    self.step = Step::Dock;
                    Keycode::Return
                }
                Some(Command::Homes) => Keycode::Return,
                _ => Keycode::Down,
            }
        } else if row > 0 {
            Keycode::Up
        } else if col + 1 < home.nav.width(0) {
            Keycode::Right
        } else {
            Keycode::Return
        };
        self.down = code == Keycode::Return;
        Some(key(code, true))
    }
    /// The last answer has come, or none will.
    pub fn over(&self, now: f64) -> bool {
        let began = if self.start.is_some() {
            self.since
        } else {
            self.wait
        };
        match self.step {
            Step::Lost(_) => true,
            Step::Done if self.tries => now > self.since + HEARD,
            // A dock kept from last time is there before its apps open.
            Step::Done => self.usable.is_some() || now >= self.wait,
            _ => now > began + LATEST,
        }
    }
    /// Why the run is not complete.
    fn missing(&self) -> Option<&'static str> {
        let handled = self.press.is_some_and(|p| p.handled.is_some());
        Some(match self.step {
            Step::Done => return None,
            Step::Lost(why) => why,
            Step::Moved | Step::MovedAgain if handled => "no picture came after the press",
            Step::Moved | Step::MovedAgain => "the press never came to Home",
            Step::Key | Step::Again => "no key was pressed",
            Step::Away | Step::Back => "Home did not go to the background",
            Step::Returned => "no picture came after the return",
            Step::Ways | Step::Dock => "the last tries did not come to an end",
        })
    }
    /// What did not happen is null. `window` is what this computer needed for its own window.
    /// `clock`: what to add to these times for those of the computer's clock, at the
    /// beginning and now.
    pub fn report(&self, window: u64, clock: [f64; 2]) -> String {
        let place = |p: Position| [p.row, p.col];
        let start = self.start;
        let app = |id: &Option<String>| id.as_ref().map_or(json!(false), |id| json!(id));
        let opened = self.opened.as_ref().map(app);
        json!({
            "first": self.first.map(|f| f.0), "cards": self.first.map(|f| f.1),
            "ways": self.ways, "dock": self.dock, "usable": self.usable,
            "on": start.map(|p| if p.from.row == 0 { "toolbar" } else { "dock" }),
            "from": start.map(|p| place(p.from)), "to": start.map(|p| place(p.to)),
            "queued": start.map(|p| p.queued), "handled": start.and_then(|p| p.handled),
            "submitted": start.and_then(|p| p.submitted),
            "returns": self.returns, "keys": self.keys, "log": self.log, "clock": clock,
            "recovery": self.recovery, "opened": opened,
            "done": self.step == Step::Done, "missing": self.missing(), "window": window,
        })
        .to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        home::Effect,
        profile::{App, Snapshot},
        simulator::{Destination, Simulator},
        startup::Display,
        store::Store,
        words::Words,
    };
    use serde_json::Value;

    fn home() -> Home {
        Home::new(Display::default(), Store::open(None), Words::new("en-GB"))
    }
    /// The answer of the service, with only the first `cards` favourites when given.
    fn sample(cards: Option<usize>) -> Snapshot {
        let mut s = Simulator::default().snapshot().unwrap();
        if let Some(n) = cards {
            s.apps = (0..n.max(1))
                .map(|i| App {
                    id: format!("example.app{i}"),
                    title: format!("App {i}"),
                    ..App::default()
                })
                .collect();
            s.config.dock = s.apps.iter().take(n).map(|a| a.id.clone()).collect();
            s.config.hidden = vec!["__hdmi".into(), "__live".into()];
            if n == 0 {
                s.config.hidden.push("example.app0".into());
            }
        }
        s
    }
    fn answer(h: &mut Home, now: u64, s: &Snapshot) {
        let seq = h.startup.refresh(now, false).unwrap();
        assert!(h.receive(seq, now, Some(s)));
    }
    /// What the loop does with an event of the queue.
    fn hand(p: &mut Probe, h: &mut Home, e: &Event, now: f64) {
        let ours = p.takes(e, h);
        h.event(e, now as u64, None, None);
        if ours {
            p.handled(now, h);
        }
    }
    fn said(p: &Probe) -> Value {
        serde_json::from_str(&p.report(340, [1000., 1000.])).unwrap()
    }

    #[test]
    fn a_whole_run_keeps_its_first_press_apart_from_the_later_ones() {
        let mut h = home();
        let mut p = Probe::new(500, 2, false);
        p.drawn(10., &h);
        assert!(p.next(20., &h).is_none(), "the dock may still come");
        answer(&mut h, 30, &sample(None));
        p.drawn(40., &h);
        let e = p.next(50., &h).unwrap();
        assert!(p.next(51., &h).is_none(), "one at a time");
        p.drawn(55., &h);
        assert!(p.next(56., &h).is_none(), "Home does not have it yet");
        hand(&mut p, &mut h, &e, 57.);
        p.drawn(60., &h);
        for round in [100., 200.] {
            // Away, back, one more press.
            for (at, step) in [(0., "lost"), (10., "gained"), (20., "key")] {
                let e = p.next(round + at, &h).expect(step);
                hand(&mut p, &mut h, &e, round + at + 1.);
                if step != "lost" {
                    p.drawn(round + at + 5., &h);
                }
            }
        }
        assert!(p.over(226.));
        let wanted = json!({"first": 10., "cards": 0, "ways": 10., "dock": 40., "usable": 40.,
            "on": "dock", "from": [1, 0], "to": [1, 1],
            "queued": 50., "handled": 57., "submitted": 60.,
            "returns": [5., 5.], "keys": [5., 5.], "recovery": null, "opened": null,
            "log": [[100., 110., 115., 120., 125.], [200., 210., 215., 220., 225.]],
            "clock": [1000., 1000.],
            "done": true, "missing": null, "window": 340});
        assert_eq!(said(&p), wanted);
    }
    #[test]
    fn a_press_that_never_arrives_is_not_answered_by_another_picture() {
        // As in the third review: queued at 11, the inventory at 13, its picture at 14.
        let mut h = home();
        let mut p = Probe::new(0, 0, false);
        p.drawn(10., &h);
        assert!(p.next(11., &h).is_some());
        answer(&mut h, 13, &sample(None));
        assert_eq!(h.nav.focus.row, 1, "the focus did move, but by itself");
        p.drawn(14., &h);
        let r = said(&p);
        assert_eq!(r["done"], false, "{r}");
        assert!(!p.over(15.) && p.over(3012.), "it waits, but not for ever");
        assert_eq!(
            (&r["handled"], &r["submitted"]),
            (&Value::Null, &Value::Null)
        );
        assert_eq!(r["missing"], "the press never came to Home");
        assert_eq!((&r["queued"], &r["on"]), (&json!(11.), &json!("toolbar")));
    }
    #[test]
    fn a_press_that_comes_after_the_late_answer_of_the_service_does_not_count() {
        let mut h = home();
        let mut p = Probe::new(0, 0, false);
        p.drawn(10., &h);
        let e = p.next(11., &h).unwrap();
        answer(&mut h, 13, &sample(None));
        hand(&mut p, &mut h, &e, 15.);
        p.drawn(16., &h);
        let r = said(&p);
        assert!(p.over(17.) && r["done"] == false, "{r}");
        assert_eq!(r["missing"], "the focus had moved before the press came");
        assert_eq!(r["to"], json!([0, 1]), "where it should have led");
    }
    #[test]
    fn a_focus_that_moves_on_before_the_picture_is_no_answer() {
        let mut h = home();
        let mut p = Probe::new(0, 0, false);
        p.drawn(10., &h);
        let e = p.next(11., &h).unwrap();
        hand(&mut p, &mut h, &e, 12.);
        // The apps that come now leave the focus where the press put it. Another key does not.
        answer(&mut h, 13, &sample(None));
        assert_eq!(h.nav.focus, Position { row: 0, col: 1 });
        let mut other = key(Keycode::Left, true);
        if let Event::KeyDown { window_id, .. } = &mut other {
            *window_id = 1;
        }
        hand(&mut p, &mut h, &other, 13.);
        p.drawn(14., &h);
        let r = said(&p);
        assert!(p.over(15.) && r["done"] == false, "{r}");
        assert_eq!(
            (&r["handled"], &r["submitted"]),
            (&json!(12.), &Value::Null)
        );
        assert_eq!(r["missing"], "the focus had moved on before the picture");
    }
    #[test]
    fn a_press_while_another_app_is_in_front_does_not_count() {
        for before in [true, false] {
            let mut h = home();
            let mut p = Probe::new(0, 0, false);
            p.drawn(10., &h);
            let e = p.next(11., &h).unwrap();
            if before {
                h.event(&window(WindowEvent::FocusLost), 12, None, None);
                hand(&mut p, &mut h, &e, 13.);
            } else {
                // Home has the press, and goes before it can draw.
                hand(&mut p, &mut h, &e, 12.);
                h.event(&window(WindowEvent::FocusLost), 13, None, None);
            }
            let r = said(&p);
            assert!(p.over(3012.) && r["done"] == false && r["submitted"].is_null());
            let why = if before {
                "Home was not in front any more when the press came"
            } else {
                "no picture came after the press"
            };
            assert_eq!(r["missing"], why);
        }
    }
    #[test]
    fn a_real_key_of_this_computer_is_not_the_press() {
        let mut h = home();
        let mut p = Probe::new(0, 0, false);
        p.drawn(10., &h);
        let ours = p.next(11., &h).unwrap();
        let Event::KeyDown { keycode, .. } = ours else {
            panic!()
        };
        let other = Event::KeyDown {
            timestamp: 0,
            window_id: 1,
            keycode,
            scancode: None,
            keymod: Mod::NOMOD,
            repeat: false,
        };
        hand(&mut p, &mut h, &other, 12.);
        p.drawn(13., &h);
        assert_eq!(said(&p)["done"], false);
    }
    #[test]
    fn without_a_dock_it_uses_the_toolbar_and_what_never_came_is_null() {
        let mut h = home();
        let mut p = Probe::new(500, 0, false);
        p.drawn(10., &h);
        let e = p.next(501., &h).unwrap();
        assert!(!p.over(502.));
        assert!(p.over(3600.), "nothing answered");
        assert_eq!(said(&p)["submitted"], Value::Null);
        hand(&mut p, &mut h, &e, 503.);
        p.drawn(510., &h);
        let r = said(&p);
        assert!(p.over(511.) && r["done"] == true && r["on"] == "toolbar");
        assert!(r["dock"].is_null() && r["usable"].is_null(), "{r}");
    }
    #[test]
    fn one_card_leads_to_the_toolbar_and_an_empty_dock_is_said() {
        let mut h = home();
        answer(&mut h, 5, &sample(Some(1)));
        assert_eq!(h.catalog().dock.len(), 1);
        let mut p = Probe::new(500, 0, false);
        p.drawn(10., &h);
        let e = p.next(11., &h).unwrap();
        hand(&mut p, &mut h, &e, 12.);
        p.drawn(13., &h);
        let r = said(&p);
        assert_eq!(
            (&r["done"], &r["on"]),
            (&json!(true), &json!("dock")),
            "{r}"
        );
        assert_eq!((&r["from"], &r["to"]), (&json!([1, 0]), &json!([0, 0])));

        let mut h = home();
        answer(&mut h, 5, &sample(Some(0)));
        assert!(h.catalog().dock.is_empty());
        let mut p = Probe::new(20, 0, false);
        p.drawn(10., &h);
        assert!(p.next(11., &h).is_none());
        let e = p.next(21., &h).unwrap();
        hand(&mut p, &mut h, &e, 22.);
        p.drawn(23., &h);
        let r = said(&p);
        assert!(r["done"] == true && r["on"] == "toolbar" && r["cards"] == 0);
        assert!(r["dock"].is_null() && r["usable"].is_null(), "{r}");
    }

    /// The tries to their end, and what they asked the TV to open.
    fn tried(h: &mut Home) -> (Value, Vec<String>) {
        let mut p = Probe::new(0, 0, true);
        let (mut now, mut opened) = (10., vec![]);
        p.drawn(now, h);
        while !p.over(now) {
            now += 10.;
            if let Some(e) = p.next(now, h) {
                hand(&mut p, h, &e, now + 1.);
                p.drawn(now + 2., h);
            }
            for effect in h.take_effects() {
                match effect {
                    Effect::Launch(Destination::App(id)) => opened.push(id),
                    Effect::Launch(Destination::Hdmi(port)) => opened.push(format!("HDMI {port}")),
                    Effect::Call { call, .. } if call.path == "/api/launch" => {
                        let body = call.body.unwrap_or_default();
                        opened.push(body["id"].as_str().unwrap().into());
                    }
                    _ => (),
                }
            }
        }
        (said(&p), opened)
    }
    #[test]
    fn the_way_out_and_the_dock_are_tried_with_ok() {
        const CHOOSER: &str = "org.webosbrew.homechooser";
        // With the service both work.
        let mut h = home();
        let s = sample(Some(2));
        answer(&mut h, 5, &s);
        let (r, opened) = tried(&mut h);
        assert_eq!((&r["done"], &r["recovery"]), (&json!(true), &json!(true)));
        assert_eq!(r["opened"], "example.app0");
        assert!(!r["usable"].is_null(), "{r}");
        assert_eq!(opened, [CHOOSER, "example.app0"]);
        // A dock kept from last time shows its apps, and without the service none opens.
        let display = h.startup.display.clone();
        let mut h = Home::new(display, Store::open(None), Words::new("en-GB"));
        assert_eq!(h.catalog().dock.len(), 2);
        let (r, opened) = tried(&mut h);
        assert_eq!((&r["done"], &r["recovery"]), (&json!(true), &json!(true)));
        assert!(!r["dock"].is_null() && r["usable"].is_null(), "{r}");
        assert_eq!(r["opened"], false);
        assert_eq!(opened, [CHOOSER]);
        // An input with nothing on it is dimmed, and still opens.
        let mut dim = s.clone();
        (dim.apps[0].input, dim.apps[0].off) = (Some(2), true);
        let mut h = home();
        answer(&mut h, 5, &dim);
        assert!(h.catalog().dock[0].off);
        let (r, opened) = tried(&mut h);
        assert_eq!(r["opened"], "example.app0");
        assert!(
            !r["usable"].is_null() && opened == [CHOOSER, "HDMI 2"],
            "{r}"
        );
        // A new TV without the service has only the way out.
        let (r, opened) = tried(&mut home());
        assert_eq!((&r["done"], &r["recovery"]), (&json!(true), &json!(true)));
        assert!(
            r["dock"].is_null() && r["opened"].is_null() && opened == [CHOOSER],
            "{r}"
        );
    }
    #[test]
    fn a_kept_dock_is_watched_until_its_apps_open() {
        let mut h = home();
        answer(&mut h, 5, &sample(Some(2)));
        let display = h.startup.display.clone();
        let mut h = Home::new(display, Store::open(None), Words::new("en-GB"));
        let mut p = Probe::new(500, 0, false);
        p.drawn(10., &h);
        let e = p.next(11., &h).unwrap();
        hand(&mut p, &mut h, &e, 12.);
        p.drawn(13., &h);
        assert!(said(&p)["done"] == true && said(&p)["usable"].is_null());
        assert!(!p.over(499.) && p.over(500.), "no longer than for the dock");
        answer(&mut h, 400, &sample(Some(2)));
        p.drawn(410., &h);
        let r = said(&p);
        assert!(
            p.over(411.) && r["dock"] == 10. && r["usable"] == 410.,
            "{r}"
        );
        assert_eq!(r["submitted"], 13., "the press keeps its own times");
    }
    #[test]
    fn an_app_that_is_gone_shows_and_does_not_open() {
        let mut h = home();
        answer(&mut h, 5, &sample(Some(2)));
        let mut p = Probe::new(0, 0, false);
        p.drawn(9., &h);
        assert_eq!(said(&p)["usable"], 9.);
        // The card is still there, the TV no longer has the app.
        let mut p = Probe::new(0, 0, false);
        h.startup.display.catalog.dock.truncate(1);
        h.startup.display.catalog.dock[0].id = "example.gone".into();
        p.drawn(10., &h);
        let r = said(&p);
        assert!(!r["dock"].is_null() && r["usable"].is_null(), "{r}");
    }
}
