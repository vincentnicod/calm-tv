//! "Try the buttons" on the Remote buttons screen: a press says what it would do and does
//! nothing. The service decides (helper/presses.js), as for a real press. It is asked all
//! the time: without a question it ends the test by itself, so Home cannot forget it.
use crate::{
    home::{Ask, Command, Home},
    menu::{Item, Page},
    remote::{About, CHECK_MS, Mode, press_name},
    service::Call,
};
use serde_json::{Value, json};

/// What the last press would do.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Tried {
    pub code: String,
    pub press: &'static str,
    pub id: String,
    /// The app whose rule decided, `hdmi`, `live`, or nothing for the one everywhere.
    pub place: String,
    /// The button keeps what it was made for.
    pub own: bool,
    /// Calm uses it itself.
    pub taken: bool,
}
#[derive(Debug, Default)]
pub struct Tryout {
    id: Option<String>,
    /// The remote is heard now. Before that a button could still do its own thing.
    pub ready: bool,
    pub blind: bool,
    /// The app that is as good as open. Nothing: Home, which really is.
    pub place: String,
    pub last: Option<Tried>,
}

impl Home {
    pub(crate) fn start_try(&mut self, now: u64) {
        self.remote.tryout = Tryout::default();
        self.remote.show(Mode::Try, 0);
        self.tell_try(json!({"try": true}), About::Try(true), now);
    }
    /// Back to the card it was opened with.
    pub(crate) fn stop_try(&mut self, now: u64) {
        if self.remote.mode != Mode::Try {
            return;
        }
        if let Some(id) = std::mem::take(&mut self.remote.tryout).id {
            self.tell_try(json!({"try": id, "stop": true}), About::Cancel, now);
        }
        self.remote.show(Mode::List, self.remote.buttons.len() + 1);
    }
    fn tell_try(&mut self, body: Value, about: About, now: u64) {
        self.ask(Call::post("/api/presses", body), Ask::Remote(about), now);
    }
    /// `more` is a press without the remote, or nothing.
    pub(crate) fn ask_try(&mut self, more: Option<(&str, &str)>, now: u64) {
        let t = &self.remote.tryout;
        let Some(id) = &t.id else { return };
        let mut body = json!({"try": id, "front": t.place});
        if let Some((code, press)) = more {
            body["code"] = code.into();
            body["slot"] = press.into();
        }
        self.tell_try(body, About::Try(false), now);
    }
    pub(crate) fn try_place(&mut self, place: String, now: u64) {
        self.remote.tryout.place = place;
        self.remote.tryout.last = None;
        self.ask_try(None, now);
    }
    /// The way out, the app to pretend, then the buttons.
    pub(crate) fn activate_try(&mut self, now: u64) {
        let places = !self.remote.places.is_empty();
        let w = self.words;
        match self.remote.index {
            0 => self.stop_try(now),
            1 if places => {
                let home = std::iter::once(String::new());
                let items = home.chain(self.remote.places.iter().cloned()).map(|id| {
                    let on = id == self.remote.tryout.place;
                    Item::new(self.place_name(&id), Command::TryPlace(id)).tick(on)
                });
                let page = Page::new(w.t("As if this were open"), items.collect());
                self.menu.open(page);
            }
            n => {
                let n = n - 1 - usize::from(places);
                let Some((code, app)) = self.remote.buttons.get(n) else {
                    return;
                };
                let row = |press| {
                    let command = Command::TryPress(code.clone(), press);
                    Item::new(w.t(press_name(press)), command)
                };
                let items = ["single", "double", "long"].map(row).into();
                let page = Page::new(self.target_name(app), items);
                self.menu.open(page);
            }
        }
    }
    pub fn place_name(&self, id: &str) -> String {
        match id {
            "" => self.words.t("Home").into(),
            "hdmi" => self.words.t("Any HDMI device").into(),
            "live" => self.words.t("Live TV").into(),
            id => self.target_name(id),
        }
    }
    pub(crate) fn try_answer(&mut self, begun: bool, reply: Option<&Value>, now: u64) {
        let state = reply.map_or(&Value::Null, |r| &r["try"]);
        let id = state["id"].as_str();
        if !self.remote.on || self.remote.mode != Mode::Try {
            // Left while the service was asked.
            if let Some(id) = id.filter(|_| begun) {
                self.tell_try(json!({"try": id, "stop": true}), About::Cancel, now);
            }
            return;
        }
        let t = &mut self.remote.tryout;
        if !begun && id != t.id.as_deref() && id.is_some() {
            return;
        }
        let Some(id) = id else {
            let text = match reply.and_then(|r| r["ended"].as_str().or(r["error"].as_str())) {
                Some("other") => "The buttons are being tried somewhere else",
                _ => "The test has ended",
            };
            if self.menu.depth() > 0 {
                self.menu.close();
            }
            self.stop_try(now);
            return self.say(self.words.t(text), now);
        };
        t.id = Some(id.into());
        t.ready = state["ready"] == true;
        t.blind = state["blind"] == true;
        let last = &state["last"];
        let text = |key: &str| last[key].as_str().unwrap_or_default().to_owned();
        t.last = last.is_object().then(|| Tried {
            code: text("code"),
            press: match last["slot"].as_str() {
                Some("double") => "double",
                Some("long") => "long",
                _ => "single",
            },
            id: text("id"),
            place: text("place"),
            own: last["own"] == true,
            taken: last["taken"] == true,
        });
        self.remote.next = Some(now + CHECK_MS);
    }
}
