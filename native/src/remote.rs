//! Buttons of the remote that open an app, an input, Switch or Quick settings from
//! anywhere (RB, buttonMenu and targetMenu in calm.js). The service binds them and waits
//! for the press itself, since the button still does its own thing that once.
use crate::{
    actions,
    home::{Ask, Command, Home},
    menu::{Item, Page},
    navigation::Position,
    service::{self, Call},
    tryout::Tryout,
};
use sdl2::{
    event::Event,
    keyboard::Keycode,
    mouse::{MouseButton, MouseWheelDirection},
};
use serde_json::{Value, json};

pub(crate) const CHECK_MS: u64 = 700;
const DONE_MS: u64 = 2600;
/// Cards on screen at once.
const CARDS: usize = 6;

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub enum Mode {
    #[default]
    List,
    /// The service waits for a press.
    Teach,
    Done,
    /// A press only says what it would do (tryout.rs).
    Try,
}
/// Why the service was asked about the buttons.
#[derive(Debug, Clone, PartialEq)]
pub enum About {
    List,
    /// A changed button, with the line that confirms it.
    Save(String),
    Learn(String),
    Check,
    Cancel,
    /// What else the buttons do. An older service has no answer.
    Extras,
    /// The test of the buttons, and whether this began it.
    Try(bool),
}
/// What a taught button does beyond one press.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Extra {
    pub code: String,
    pub double: String,
    pub long: String,
}
#[derive(Debug, Default)]
pub struct Remote {
    pub on: bool,
    pub mode: Mode,
    pub index: usize,
    /// Code and app of each button that was given away.
    pub buttons: Vec<(String, String)>,
    pub app: String,
    /// `None` until the service said that it can tell presses apart.
    pub extras: Option<Vec<Extra>>,
    /// The service can try the buttons. An older one cannot.
    pub tries: bool,
    pub tryout: Tryout,
    /// Something was chosen for the panel At home (helper/house.js).
    pub house: bool,
    /// The apps and devices with a rule of their own for a button.
    pub places: Vec<String>,
    /// Whether a change can be taken back.
    pub undo: bool,
    /// The service cannot read the remote on every TV.
    pub blind: bool,
    /// When to ask again, or to leave the confirmation.
    pub(crate) next: Option<u64>,
    /// Changes with each question, to show that something is awaited.
    pub beat: bool,
}
impl Remote {
    fn count(&self) -> usize {
        match self.mode {
            Mode::List => {
                self.buttons.len() + 1 + usize::from(self.can_try()) + usize::from(self.undo)
            }
            Mode::Try => 1 + usize::from(!self.places.is_empty()) + self.buttons.len(),
            Mode::Teach => 1,
            Mode::Done => 0,
        }
    }
    /// Whether the list has a card for it, after the one that teaches.
    pub fn can_try(&self) -> bool {
        self.tries && !self.buttons.is_empty()
    }
    /// The cards on screen, with the focus among them.
    pub fn window(&self) -> std::ops::Range<usize> {
        let cards = if self.mode == Mode::Try { 4 } else { CARDS };
        let start = (self.index + 1).saturating_sub(cards);
        start..(start + cards).min(self.count())
    }
    pub(crate) fn show(&mut self, mode: Mode, index: usize) {
        self.mode = mode;
        self.index = index;
        self.next = None;
    }
    pub fn extra(&self, code: &str) -> Option<&Extra> {
        self.extras.iter().flatten().find(|e| e.code == code)
    }
    fn read_extras(&mut self, reply: &Value) {
        let text = |v: &Value| v.as_str().unwrap_or_default().to_owned();
        self.extras = reply["buttons"].as_array().map(|list| {
            let one = |b: &Value| Extra {
                code: text(&b["code"]),
                double: text(&b["double"]),
                long: text(&b["long"]),
            };
            list.iter().map(one).collect()
        });
        self.tries = self.extras.is_some() && reply["tries"] == true;
        self.house = self.extras.is_some() && reply["house"] == true;
        self.places = vec![];
        for b in reply["buttons"].as_array().into_iter().flatten() {
            for place in b["apps"].as_object().into_iter().flat_map(|a| a.keys()) {
                if !self.places.contains(place) {
                    self.places.push(place.clone());
                }
            }
        }
        self.undo = self.extras.is_some() && reply["undo"].as_u64().is_some_and(|n| n > 0);
    }
    fn read(&mut self, reply: &Value) {
        let list = reply["buttons"].as_array().into_iter().flatten();
        self.buttons = list
            .filter_map(|b| Some((b["code"].as_str()?.into(), b["app"].as_str()?.into())))
            .collect();
    }
    pub(crate) fn due(&self) -> Option<u64> {
        self.next.filter(|_| self.on)
    }
}

impl Home {
    pub(crate) fn open_remote(&mut self, now: u64) {
        self.menu.close();
        self.remote.on = true;
        self.remote.show(Mode::List, 0);
        self.read_remote(About::List, now);
        self.read_extras(now);
    }
    fn read_extras(&mut self, now: u64) {
        self.ask(Call::get("/api/presses"), Ask::Remote(About::Extras), now);
    }
    pub(crate) fn close_remote(&mut self, now: u64) {
        if self.remote.on && self.remote.mode == Mode::Teach {
            self.tell_remote(json!({"cancel": true}), About::Cancel, now);
        }
        self.stop_try(now);
        self.remote.on = false;
        self.remote.show(Mode::List, 0);
    }
    fn read_remote(&mut self, about: About, now: u64) {
        self.ask(Call::get("/api/remap"), Ask::Remote(about), now);
    }
    fn tell_remote(&mut self, body: Value, about: About, now: u64) {
        self.ask(Call::post("/api/remap", body), Ask::Remote(about), now);
    }
    fn stop_teaching(&mut self, now: u64) {
        self.tell_remote(json!({"cancel": true}), About::Cancel, now);
        let last = self.remote.buttons.len();
        self.remote.show(Mode::List, last);
    }

    /// What a button opens, as it is read on its card.
    pub fn target_name(&self, id: &str) -> String {
        let Some(port) = hdmi(id) else {
            return match id {
                "__switch" => self.words.t("Switch").into(),
                "__quick" => self.words.t("Quick settings").into(),
                "__inputs" => self.words.t("Inputs").into(),
                "__network" => self.words.t("Network").into(),
                "__house" => self.words.t("At home").into(),
                "__screen" => self.words.t("Screen off, sound on").into(),
                "__pointer" => self.words.t("Pointer on Home on or off").into(),
                _ => match id.strip_prefix(actions::TARGET) {
                    Some(action) => self.action_name(action),
                    None => self.title(id),
                },
            };
        };
        let named = self.memory.inputs.iter().find(|d| d.port == port);
        match named.filter(|d| d.name() != d.port_name()) {
            Some(d) => format!("{} · HDMI {port}", d.short()),
            None => format!("HDMI {port}"),
        }
    }
    /// Switch, Quick settings, the dock's apps, the inputs by device, then every app.
    fn target_menu(&mut self, nothing: Option<Command>, choose: impl Fn(String) -> Command) {
        let w = self.words;
        let mut rows: Vec<(String, String, String)> = vec![];
        let mut add = |id: &str, label: String, detail: String| {
            if !rows.iter().any(|r| r.0 == id) {
                rows.push((id.into(), label, detail));
            }
        };
        if self.snapshot.switch_available {
            let about = w.t("Recent apps").into();
            add("__switch", w.t("Switch").into(), about);
        }
        let about = w.t("Picture, sound, sleep timer").into();
        add("__quick", w.t("Quick settings").into(), about);
        if self.remote.extras.is_some() {
            for id in ["__inputs", "__network", "__screen", "__pointer"] {
                add(id, self.target_name(id), String::new());
            }
            if self.remote.house {
                add("__house", self.target_name("__house"), String::new());
            }
            for (id, name) in self.named.iter().flatten() {
                let id = format!("{}{id}", actions::TARGET);
                add(&id, name.clone(), w.t("Action").into());
            }
        }
        for card in &self.catalog().dock {
            if !card.id.starts_with('_') {
                add(&card.id, card.label.clone(), String::new());
            }
        }
        for d in &self.memory.inputs {
            let port = d.port_name();
            let name = if d.name() == port {
                port.clone()
            } else {
                d.short()
            };
            add(&d.app_id, name, port);
        }
        let order = w.collator();
        let mut apps = self.shown_all().grid;
        apps.retain(|a| !a.id.starts_with('_'));
        apps.sort_by(|a, b| order.compare(&a.label, &b.label));
        for a in apps {
            add(&a.id, a.label, String::new());
        }
        let nothing = nothing.map(|c| Item::new(w.t("Nothing"), c).stay());
        let rows = rows
            .into_iter()
            .map(|(id, label, detail)| Item::new(label, choose(id)).detail(detail).stay());
        let items = nothing.into_iter().chain(rows).collect();
        self.menu
            .open(Page::new(w.t("Which app should it open?"), items));
    }
    pub(crate) fn retarget_menu(&mut self, code: String) {
        self.target_menu(None, |id| Command::Retarget(code.clone(), id));
    }
    /// `press` is the service's word for it: "double" or "long".
    pub(crate) fn press_menu(&mut self, code: String, press: &'static str) {
        let clear = Command::Press(code.clone(), press, String::new());
        self.target_menu(Some(clear), |id| Command::Press(code.clone(), press, id));
    }
    pub(crate) fn set_press(&mut self, code: &str, press: &str, id: &str, now: u64) {
        let what = self.words.t(press_name(press));
        let name = if id.is_empty() {
            self.words.t("Nothing").to_owned()
        } else {
            self.target_name(id)
        };
        let body = json!({"code": code, "slot": press, "id": id});
        let call = Call::post("/api/presses", body);
        self.ask(
            call,
            Ask::Remote(About::Save(format!("{what}: {name}"))),
            now,
        );
    }
    pub(crate) fn undo_buttons(&mut self, now: u64) {
        let done = self.words.t("The last change is undone").into();
        let call = Call::post("/api/presses", json!({"undo": true}));
        self.ask(call, Ask::Remote(About::Save(done)), now);
    }
    pub(crate) fn retarget(&mut self, code: &str, id: &str, now: u64) {
        let text = self.words.t("The button now opens");
        let done = format!("{text} {}", self.target_name(id));
        self.tell_remote(json!({"code": code, "app": id}), About::Save(done), now);
    }
    pub(crate) fn give_back(&mut self, code: &str, now: u64) {
        let done = self
            .words
            .t("The button does what LG intended again")
            .into();
        let body = json!({"code": code, "remove": true});
        self.tell_remote(body, About::Save(done), now);
    }
    pub(crate) fn teach(&mut self, id: String, now: u64) {
        self.menu.close();
        self.tell_remote(json!({ "learn": id }), About::Learn(id), now);
    }
    fn activate_remote(&mut self, now: u64) {
        match self.remote.mode {
            Mode::Teach => self.stop_teaching(now),
            Mode::Done => (),
            Mode::Try => self.activate_try(now),
            Mode::List => {
                let Some((code, app)) = self.remote.buttons.get(self.remote.index).cloned() else {
                    let after = self.remote.index - self.remote.buttons.len();
                    if after == 1 && self.remote.can_try() {
                        return self.start_try(now);
                    }
                    if after > 0 {
                        return self.undo_buttons(now);
                    }
                    return self.target_menu(None, Command::Teach);
                };
                let w = self.words;
                let mut items = vec![
                    Item::new(
                        w.t("Open another app..."),
                        Command::RetargetMenu(code.clone()),
                    )
                    .stay(),
                    Item::new(w.t("Give it back to LG"), Command::GiveBack(code.clone())).stay(),
                ];
                if self.remote.extras.is_some() {
                    let extra = self.remote.extra(&code).cloned().unwrap_or_default();
                    for (n, (press, id)) in [("double", extra.double), ("long", extra.long)]
                        .into_iter()
                        .enumerate()
                    {
                        let name = if id.is_empty() {
                            w.t("Nothing").to_owned()
                        } else {
                            self.target_name(&id)
                        };
                        let choose = Command::PressMenu(code.clone(), press);
                        let item = Item::new(w.t(press_name(press)), choose).detail(name);
                        items.insert(1 + n, item.stay());
                    }
                }
                self.menu.open(Page::new(self.target_name(&app), items));
            }
        }
    }

    pub(crate) fn remote_answer(&mut self, about: About, reply: Option<&Value>, now: u64) {
        let ok = reply.filter(|r| r.is_object() && r["error"].is_null());
        let t = |key| self.words.t(key);
        match about {
            About::List => {
                let Some(reply) = reply else {
                    return self.say(t("Could not read the remote buttons"), now);
                };
                self.remote.read(reply);
                self.remote.blind = reply["attached"] == false;
                if self.remote.mode == Mode::List {
                    self.remote.index = self.remote.index.min(self.remote.buttons.len());
                }
            }
            About::Save(done) => {
                if ok.is_none() {
                    return self.say(t("Could not save the button"), now);
                }
                self.say(done, now);
                self.menu.close();
                self.read_remote(About::List, now);
                self.read_extras(now);
            }
            About::Learn(id) => {
                let error = reply.and_then(|r| r["error"].as_str());
                if ok.is_none() {
                    let text = match error {
                        Some("unsupported") => "The remote cannot be read on this TV",
                        Some("full") => "Twelve buttons are already taught",
                        _ => "Could not save the button",
                    };
                    return self.say(t(text), now);
                }
                if !self.remote.on {
                    // The screen was left while the service was asked.
                    return self.tell_remote(json!({"cancel": true}), About::Cancel, now);
                }
                self.remote.app = id;
                self.remote.show(Mode::Teach, 0);
                self.remote.next = Some(now + CHECK_MS);
            }
            About::Check => {
                if !self.remote.on || self.remote.mode != Mode::Teach {
                    return;
                }
                let learning = reply.map(|r| &r["learning"]);
                let state = learning.and_then(|l| l["state"].as_str());
                let (Some(reply), Some(state)) = (reply, state.filter(|s| *s != "waiting")) else {
                    self.remote.next = Some(now + CHECK_MS);
                    return;
                };
                self.remote.read(reply);
                if state == "saved" {
                    if let Some(app) = reply["learning"]["app"].as_str() {
                        self.remote.app = app.into();
                    }
                    self.remote.show(Mode::Done, 0);
                    self.remote.next = Some(now + DONE_MS);
                    self.read_extras(now);
                    return;
                }
                self.remote.show(Mode::List, 0);
                match state {
                    "taken" => self.say(
                        t("This button is kept for its own use: choose another one"),
                        now,
                    ),
                    "failed" => self.say(t("Could not save the button"), now),
                    "timeout" => self.say(t("No button was pressed"), now),
                    "unsupported" => self.say(t("The remote cannot be read on this TV"), now),
                    _ => (),
                }
            }
            About::Cancel => (),
            About::Try(begun) => self.try_answer(begun, reply, now),
            About::Extras => {
                self.remote.read_extras(ok.unwrap_or(&Value::Null));
                let last = self.remote.count().saturating_sub(1);
                self.remote.index = self.remote.index.min(last);
            }
        }
    }
    pub(crate) fn remote_tick(&mut self, now: u64) -> bool {
        if self.nav.hidden || self.remote.due().is_none_or(|t| now < t) {
            return false;
        }
        self.remote.next = None;
        match self.remote.mode {
            Mode::Teach => {
                self.remote.beat = !self.remote.beat;
                self.read_remote(About::Check, now);
            }
            Mode::Try => {
                self.ask_try(None, now);
                return false;
            }
            _ => self.remote.show(Mode::List, 0),
        }
        true
    }

    /// `at.row` is the card under the pointer.
    pub(crate) fn remote_event(
        &mut self,
        e: &Event,
        now: u64,
        at: Option<Position>,
        repeated: bool,
    ) -> bool {
        let last = self.remote.count().saturating_sub(1);
        let index = &mut self.remote.index;
        match *e {
            Event::KeyDown {
                keycode: Some(key),
                repeat,
                ..
            } => match key {
                Keycode::Up if *index > 0 => *index -= 1,
                Keycode::Down if *index < last => *index += 1,
                Keycode::Return | Keycode::KpEnter if !repeat && !repeated => {
                    self.activate_remote(now);
                }
                Keycode::Backspace | Keycode::AcBack | Keycode::Escape if !repeat => {
                    match self.remote.mode {
                        Mode::List => self.close_remote(now),
                        Mode::Teach => self.stop_teaching(now),
                        Mode::Done => self.remote.show(Mode::List, 0),
                        Mode::Try => self.stop_try(now),
                    }
                }
                _ => return false,
            },
            Event::MouseWheel { y, direction, .. } if y != 0 => {
                let down = (y > 0) == (direction == MouseWheelDirection::Flipped);
                match (down, *index) {
                    (true, i) if i < last => *index += 1,
                    (false, i) if i > 0 => *index -= 1,
                    _ => return false,
                }
            }
            Event::MouseButtonDown {
                mouse_btn: MouseButton::Left,
                ..
            } => {
                let Some(at) = at else { return false };
                *index = at.row;
                self.activate_remote(now);
            }
            _ => return false,
        }
        true
    }
    /// The panel over the screen: picture, sound, sleep timer and screen off.
    pub(crate) fn open_quick(&mut self, now: u64) {
        if !self.asked.iter().any(|a| a.2 == Ask::Quick) {
            let call = Call::post("/api/quick", json!({"open": "quick"}));
            self.ask(call, Ask::Quick, now);
        }
    }
    /// The chosen things of Home Assistant, over the screen.
    pub(crate) fn open_house(&mut self, now: u64) {
        if !self.asked.iter().any(|a| a.2 == Ask::House) {
            let call = Call::post("/api/house", json!({"open": true}));
            self.ask(call, Ask::House, now);
        }
    }
}
pub(crate) fn press_name(press: &str) -> &'static str {
    match press {
        "single" => "Pressed once",
        "double" => "Pressed twice",
        _ => "Held",
    }
}
/// The port of an input's app.
pub(crate) fn hdmi(id: &str) -> Option<u16> {
    let digit = id.strip_prefix("com.webos.app.hdmi")?;
    let one = digit.len() == 1 && service::app_id(id);
    digit.parse().ok().filter(|_| one)
}
