//! Status and copies (src/health.rs) with the keys of the remote on a clock of the test's
//! own. The same with the real service is in link.rs.
use calm_home::{
    home::{Effect, Home},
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

const COPIES: &str = "/api/native/copies";
const HOUR: i64 = 3_600_000;
/// The time of the made-up service, in milliseconds.
const NOW: i64 = 1_797_964_920_000;

struct Tv {
    home: Home,
    now: u64,
    /// What Home asked for, but not answered yet: token and path.
    open: Vec<(u64, String)>,
    /// Everything that is more than a question.
    acts: Vec<Effect>,
    asked: Vec<(u64, String)>,
}
impl Tv {
    /// `ready`: the service has sent its apps.
    fn new(ready: bool, locale: &str) -> Self {
        let mut home = Home::new(Display::default(), Store::open(None), Words::new(locale));
        home.load(0, false);
        if ready {
            let apps = Simulator::default().snapshot().unwrap();
            assert!(home.receive(1, 0, Some(&apps)));
            home.service_spoke(0);
        }
        let mut tv = Self {
            home,
            now: 1000,
            open: vec![],
            acts: vec![],
            asked: vec![],
        };
        tv.settle();
        tv.acts.clear();
        tv.asked.clear();
        tv
    }
    fn settle(&mut self) {
        for effect in self.home.take_effects() {
            match effect {
                Effect::Call { token, call } if call.body.is_none() => {
                    self.asked.push((self.now, call.path.clone()));
                    self.open.push((token, call.path));
                }
                Effect::Cancel(token) => self.open.retain(|o| o.0 != token),
                Effect::Load(_) => (),
                other => self.acts.push(other),
            }
        }
    }
    fn key(&mut self, code: Keycode) {
        let (timestamp, window_id, keycode) = (0, 0, Some(code));
        let (scancode, keymod, repeat) = (None, Mod::NOMOD, false);
        for down in [true, false] {
            let event = match down {
                true => Event::KeyDown {
                    timestamp,
                    window_id,
                    keycode,
                    scancode,
                    keymod,
                    repeat,
                },
                false => Event::KeyUp {
                    timestamp,
                    window_id,
                    keycode,
                    scancode,
                    keymod,
                    repeat,
                },
            };
            self.home.event(&event, self.now, None, None);
            self.wait(50);
        }
    }
    fn wait(&mut self, ms: u64) {
        let end = self.now + ms;
        while self.now < end {
            self.now += 50;
            self.home.tick(self.now);
            self.settle();
        }
    }
    fn front(&mut self, on: bool) {
        let win_event = match on {
            true => WindowEvent::FocusGained,
            false => WindowEvent::FocusLost,
        };
        let event = Event::Window {
            timestamp: 0,
            window_id: 1,
            win_event,
        };
        self.home.event(&event, self.now, None, None);
        self.settle();
    }
    /// With the arrows to the row with this label, in this Home's language.
    fn go(&mut self, label: &str) {
        let label = self.home.words.t(label).to_owned();
        let to = self.rows().iter().position(|r| r.0 == label);
        let to = to.unwrap_or_else(|| panic!("no {label} in {:?}", self.rows()));
        while self.index() != to {
            let down = self.index() < to;
            self.key(if down { Keycode::Down } else { Keycode::Up });
        }
    }
    fn choose(&mut self, label: &str) {
        self.go(label);
        self.key(Keycode::Return);
    }
    fn customise(&mut self) {
        self.key(Keycode::Up);
        while self.home.nav.focus.col + 1 < self.home.bar().len() {
            self.key(Keycode::Right);
        }
        self.key(Keycode::Return);
    }
    fn status(&mut self) {
        self.customise();
        self.choose("Status and copies");
        assert_eq!(self.title(), self.home.words.t("Status and copies"));
    }
    fn title(&self) -> &str {
        self.home.menu.page().map_or("", |p| p.title.as_str())
    }
    fn index(&self) -> usize {
        self.home.menu.page().expect("a page").index
    }
    fn rows(&self) -> Vec<(String, String)> {
        let page = self.home.menu.page().expect("a page");
        let row = |i: &calm_home::menu::Item<_>| (i.label.clone(), i.detail.clone());
        page.items.iter().map(row).collect()
    }
    /// The detail of the row with this label.
    fn says(&self, label: &str) -> Option<String> {
        self.rows().into_iter().find(|r| r.0 == label).map(|r| r.1)
    }
    /// Answer the question for this path. None: the service is not there.
    fn answer(&mut self, path: &str, reply: Option<Value>) {
        let at = self.open.iter().position(|o| o.1 == path);
        let (token, _) = self
            .open
            .remove(at.unwrap_or_else(|| panic!("{path} was not asked")));
        if reply.is_some() {
            self.home.service_spoke(self.now);
        }
        self.home.answer(token, reply.as_ref(), self.now);
        self.settle();
    }
    fn questions(&self) -> usize {
        let about = |a: &&(u64, String)| a.1.starts_with(COPIES);
        self.asked.iter().filter(about).count()
    }
}
/// Copies of these ages in hours, newest first.
fn copies(ages: &[i64]) -> Value {
    let one = |h: &i64| {
        let at = NOW - h * HOUR;
        json!({"id": at.to_string(), "at": at, "why": "edit"})
    };
    json!({"copies": ages.iter().map(one).collect::<Vec<_>>(), "unreadable": 0,
        "now": NOW, "up": 7260, "revision": 0})
}
fn some(text: &str) -> Option<String> {
    Some(text.into())
}

#[test]
fn nothing_is_asked_before_it_is_opened_or_after_it_is_left() {
    let mut tv = Tv::new(true, "en-GB");
    tv.wait(60_000);
    tv.customise();
    tv.go("Status and copies");
    tv.wait(60_000);
    assert_eq!(tv.questions(), 0);
    tv.key(Keycode::Return);
    assert_eq!(tv.questions(), 1);
    assert_eq!(tv.says("Service"), some("Reading..."));
    assert_eq!(tv.says("Saved copies"), some("Reading..."));
    // Open for a minute: every ten seconds after the last answer, never two at a time.
    for _ in 0..6 {
        tv.answer(COPIES, Some(copies(&[2])));
        tv.wait(10_000);
    }
    assert_eq!(tv.questions(), 7);
    tv.answer(COPIES, Some(copies(&[2])));
    // Under the list of copies it rests, and is read again on the way back.
    tv.choose("Compare a copy");
    tv.wait(60_000);
    assert_eq!(tv.questions(), 7);
    tv.key(Keycode::AcBack);
    assert_eq!(tv.questions(), 8);
    tv.answer(COPIES, Some(copies(&[2])));
    tv.key(Keycode::AcBack);
    assert_eq!(tv.title(), "Customise");
    tv.wait(60_000);
    assert_eq!(tv.questions(), 8);
    // Another app in front closes it, and Home asks nothing for it any more.
    tv.choose("Status and copies");
    tv.answer(COPIES, Some(copies(&[2])));
    tv.front(false);
    tv.wait(60_000);
    tv.front(true);
    tv.wait(20_000);
    assert_eq!((tv.home.menu.depth(), tv.questions()), (0, 9));
    assert_eq!(tv.acts, [], "looking changes nothing");
}
#[test]
fn it_says_what_is_known_and_what_is_not() {
    let mut tv = Tv::new(true, "en-GB");
    tv.status();
    // No history at all
    tv.answer(COPIES, Some(copies(&[])));
    let rows = [
        ("Service", "Answering · running for 2 h 1 min"),
        ("Your changes", "Nothing changed yet"),
        ("Last synced", "not needed yet"),
        ("Saved copies", "None yet"),
    ];
    let plain = |tv: &Tv| tv.rows();
    let own = |rows: &[(&str, &str)]| -> Vec<(String, String)> {
        let row = |r: &(&str, &str)| (r.0.into(), r.1.into());
        rows.iter().map(row).collect()
    };
    assert_eq!(plain(&tv), own(&rows));
    // One copy, then five and a damaged one. The ages go on between two answers.
    tv.wait(10_000);
    tv.answer(COPIES, Some(copies(&[0])));
    assert_eq!(tv.says("Newest copy"), some("just now"));
    assert_eq!(tv.says("Oldest copy"), None);
    tv.wait(10_000);
    let mut five = copies(&[3, 5, 26, 50, 288]);
    five["unreadable"] = json!(1);
    tv.answer(COPIES, Some(five.clone()));
    let rows = [
        rows[0],
        rows[1],
        rows[2],
        ("Saved copies", "5"),
        ("Newest copy", "3 h ago"),
        ("Oldest copy", "12 days ago"),
        ("Unreadable copies", "1"),
        ("Compare a copy", ""),
    ];
    assert_eq!(plain(&tv), own(&rows));
    // The service goes: the numbers are still there, and said to be old ones.
    tv.go("Oldest copy");
    tv.wait(10_000);
    tv.answer(COPIES, None);
    assert_eq!(
        tv.says("Service"),
        some("Not answering · last answer just now")
    );
    assert_eq!(tv.says("Saved copies"), some("5 · not up to date"));
    tv.go("Oldest copy");
    for _ in 0..12 {
        tv.wait(10_000);
        tv.answer(COPIES, None);
    }
    assert_eq!(
        tv.says("Service"),
        some("Not answering · last answer 2 min ago")
    );
    // Something answers, but says nothing about copies: a service from before them.
    tv.wait(10_000);
    tv.answer(COPIES, Some(json!({"error": "not found"})));
    assert_eq!(tv.says("Service"), some("Answering"));
    assert_eq!(tv.says("Saved copies"), some("5 · not up to date"));
    // A disk that does not say, and a copy from the future after the clock was set back
    tv.wait(10_000);
    tv.answer(COPIES, Some(json!({"copies": null, "now": NOW, "up": 5})));
    assert_eq!(tv.says("Saved copies"), some("unknown"));
    assert_eq!(tv.says("Compare a copy"), None);
    tv.wait(10_000);
    tv.answer(COPIES, Some(copies(&[-5, 26])));
    assert_eq!(tv.says("Newest copy"), some("unknown"));
    assert_eq!(tv.says("Oldest copy"), some("1 day ago"));
    // Made before the clock was set: it is there, without a made-up age or day.
    tv.wait(10_000);
    let mut early = copies(&[1, 2]);
    early["copies"][1] = json!({"id": "5000", "at": 0, "why": "edit"});
    tv.answer(COPIES, Some(early));
    assert_eq!(tv.says("Saved copies"), some("2"));
    assert_eq!(tv.says("Oldest copy"), some("unknown"));
    tv.choose("Compare a copy");
    assert_eq!(tv.says("unknown"), some(""));
    tv.key(Keycode::AcBack);
    // An older service that counted less than none knows nothing about them.
    tv.wait(10_000);
    let mut less = copies(&[1]);
    less["unreadable"] = json!(-1);
    tv.answer(COPIES, Some(less));
    assert_eq!(tv.says("Saved copies"), some("unknown"));
    assert_eq!(tv.says("Unreadable copies"), None);
    assert_eq!(tv.acts, []);
}
#[test]
fn a_silent_service_and_one_that_never_answered() {
    let mut tv = Tv::new(true, "en-GB");
    tv.wait(180_000);
    tv.status();
    tv.wait(4_000);
    assert_eq!(tv.says("Service"), some("Reading..."));
    tv.wait(1_500);
    assert_eq!(
        tv.says("Service"),
        some("Not answering · last answer 3 min ago")
    );
    assert_eq!(tv.says("Saved copies"), some("unknown"));
    assert_eq!(tv.acts, []);
    // Never since the start. Customise leads to the other Homes then, and from there.
    let mut tv = Tv::new(false, "en-GB");
    tv.wait(100_000);
    tv.customise();
    assert_eq!(tv.title(), "Home");
    assert_eq!(tv.questions(), 0);
    tv.choose("Status and copies");
    tv.answer(COPIES, None);
    assert_eq!(tv.says("Service"), some("No answer since Home started"));
    assert_eq!(tv.says("Saved copies"), some("unknown"));
    // It comes back while this is open.
    tv.wait(10_000);
    tv.answer(COPIES, Some(copies(&[1])));
    assert_eq!(tv.says("Saved copies"), some("1"));
    tv.key(Keycode::AcBack);
    let row = tv.home.menu.focused().unwrap();
    assert_eq!(
        (tv.title(), row.label.as_str()),
        ("Home", "Status and copies")
    );
    assert_eq!(tv.acts, []);
}
#[test]
fn an_older_service_lists_its_copies_and_compares_none() {
    let mut tv = Tv::new(true, "en-GB");
    tv.home.local = Some(calm_home::clock::Local::sample());
    tv.status();
    let list = copies(&[1, 49])["copies"].clone();
    tv.answer(COPIES, Some(json!({ "copies": list })));
    assert_eq!(tv.says("Service"), some("Answering"));
    assert_eq!(tv.says("Saved copies"), some("2"));
    assert_eq!(tv.says("Newest copy"), some("1 h ago"));
    assert_eq!(tv.says("Oldest copy"), some("2 days ago"));
    assert_eq!(tv.says("Compare a copy"), None);
}
#[test]
fn a_comparison_shows_names_and_numbers_and_every_back_is_one_step() {
    let mut tv = Tv::new(true, "en-GB");
    tv.status();
    tv.answer(COPIES, Some(copies(&[1, 30])));
    tv.choose("Compare a copy");
    assert_eq!((tv.title(), tv.rows().len()), ("Compare a copy", 2));
    tv.key(Keycode::Down);
    let path = format!("{COPIES}?id={}", NOW - 30 * HOUR);
    // Two presses are one question and one page.
    tv.key(Keycode::Return);
    tv.key(Keycode::Return);
    assert_eq!(tv.questions(), 2);
    let changes = json!([{"key": "dock", "count": 1}, {"key": "topbar", "order": true},
        {"key": "buttons", "count": 2}, {"key": "presses", "count": 1},
        {"key": "liveTv", "count": 1}, {"key": "other", "count": 4}]);
    let at = NOW - 30 * HOUR;
    let reply = json!({"id": at.to_string(), "at": at, "changes": changes});
    tv.answer(&path, Some(reply));
    assert_eq!((tv.title(), tv.home.menu.depth()), ("What would change", 4));
    let rows = tv.rows();
    let wanted = [
        ("Dock", "1 change"),
        ("Top buttons", "another order"),
        ("Remote buttons", "3 changes"),
        ("Live TV", "1 change"),
        ("Settings", "4 changes"),
        ("Earlier settings", "to go back"),
    ];
    let seen: Vec<_> = rows[1..]
        .iter()
        .map(|r| (r.0.as_str(), r.1.as_str()))
        .collect();
    assert_eq!(seen, wanted);
    // OK does nothing on what is only said.
    for _ in 0..5 {
        tv.key(Keycode::Return);
        tv.key(Keycode::Down);
    }
    assert_eq!((tv.home.menu.depth(), tv.questions()), (4, 2));
    // The pointer moves the focus like in every other list.
    assert!(tv.home.menu.select(2) && tv.index() == 2);
    // Back: the copy it was, then the row it was, then Customise, then Home.
    tv.key(Keycode::AcBack);
    assert_eq!((tv.title(), tv.index()), ("Compare a copy", 1));
    tv.key(Keycode::AcBack);
    let row = |tv: &Tv| tv.home.menu.focused().map(|i| i.label.clone());
    assert_eq!(
        (tv.title(), row(&tv)),
        ("Status and copies", some("Compare a copy"))
    );
    tv.key(Keycode::AcBack);
    assert_eq!(
        (tv.title(), row(&tv)),
        ("Customise", some("Status and copies"))
    );
    tv.key(Keycode::AcBack);
    assert_eq!(tv.home.menu.depth(), 0);
    assert_eq!(tv.home.nav.focus.col + 1, tv.home.bar().len());
    assert_eq!(tv.acts, []);
}
#[test]
fn a_copy_that_is_gone_damaged_or_the_same() {
    let mut tv = Tv::new(true, "en-GB");
    tv.status();
    tv.answer(COPIES, Some(copies(&[1, 30])));
    tv.choose("Compare a copy");
    let newest = format!("{COPIES}?id={}", NOW - HOUR);
    for (reply, says) in [
        (
            Some(json!({"error": "gone"})),
            "This copy is no longer there",
        ),
        (
            Some(json!({"error": "unreadable"})),
            "This copy cannot be read",
        ),
        (Some(json!({"copies": []})), "Could not compare"),
        (None, "Could not compare"),
    ] {
        tv.key(Keycode::Return);
        tv.answer(&newest, reply);
        assert_eq!(tv.home.toast(), Some(says));
        // The list is read again, and stays where it was.
        tv.answer(COPIES, Some(copies(&[1, 30])));
        assert_eq!((tv.title(), tv.index()), ("Compare a copy", 0));
    }
    // It has left the list by then, and then all of them have.
    tv.key(Keycode::Return);
    tv.answer(&newest, Some(json!({"error": "gone"})));
    tv.answer(COPIES, Some(copies(&[30])));
    assert_eq!(tv.rows().len(), 1);
    tv.key(Keycode::Return);
    let last = format!("{COPIES}?id={}", NOW - 30 * HOUR);
    let same = json!({"id": "1", "at": NOW, "changes": []});
    tv.answer(&last, Some(same));
    assert_eq!(tv.title(), "What would change");
    assert_eq!(tv.says("Nothing would change"), some(""));
    assert_eq!(tv.says("Earlier settings"), None);
    tv.key(Keycode::AcBack);
    tv.key(Keycode::Return);
    tv.answer(&last, Some(json!({"error": "gone"})));
    tv.answer(COPIES, Some(copies(&[])));
    assert_eq!(tv.rows(), [("None yet".into(), String::new())]);
    // An answer for a list that was left opens nothing.
    tv.key(Keycode::AcBack);
    tv.wait(10_000);
    tv.answer(COPIES, Some(copies(&[1])));
    tv.choose("Compare a copy");
    tv.key(Keycode::Return);
    tv.key(Keycode::AcBack);
    tv.answer(&newest, Some(json!({"id": "1", "at": NOW, "changes": []})));
    assert_eq!(tv.title(), "Status and copies");
    assert_eq!(tv.acts, []);
}
#[test]
fn every_language_has_its_own_words() {
    let texts = |locale: &str| {
        let mut tv = Tv::new(true, locale);
        tv.status();
        tv.answer(COPIES, Some(copies(&[2, 60])));
        let mut all = tv.rows();
        tv.wait(10_000);
        tv.answer(COPIES, None);
        all.extend(tv.rows());
        all.extend([(tv.title().to_owned(), String::new())]);
        all
    };
    let english = texts("en-GB");
    assert_eq!(texts("en-US"), english);
    for locale in ["fr-CH", "de-CH", "nl-NL", "es-ES"] {
        let own = texts(locale);
        assert_eq!(own.len(), english.len());
        for (own, other) in own.iter().zip(&english) {
            // Service is the same word in French and Dutch.
            assert!(own.0 != other.0 || other.0 == "Service", "{own:?}");
            let number = other.1.parse::<u32>().is_ok() || other.1.is_empty();
            assert!(own.1 != other.1 || number, "{own:?}");
        }
    }
}
