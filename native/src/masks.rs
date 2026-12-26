//! The private details of the dashboard while a paired device may see the screen
//! (helper/masks.js): the titles of the calendar. A setting that is off by default,
//! chosen here and never on a device.
//!
//! Details are only drawn while the service has given this Home an id for it. As long as
//! it has that id there is no picture of the screen. When somebody looks, the id goes back
//! after a frame without the details has been presented, as with the guest Wi-Fi
//! (guest.rs). Without an id they stay hidden: with an older service, or a full disk.
use crate::{
    dashboard::{self, Do, Kind},
    home::{Ask, Command, Effect, Home},
    menu::Item,
    render::{Draw, Line, Painter},
    scene::{Scene, alpha, mix, solid},
    service::Call,
};
use sdl2::rect::Rect;
use serde_json::{Value, json};

const KEY: &str = "maskPreview";

#[derive(Debug, Default)]
pub struct Masks {
    /// The service knows them.
    pub able: bool,
    /// Somebody looks, by the service's id.
    look: Option<String>,
    /// Details may be shown, by the service's id.
    guard: Option<String>,
    /// Ids of what is hidden or closed by now, but not yet drawn over.
    gone: Vec<String>,
    /// The setting as the service last heard of it with the open request.
    heard: bool,
    /// An id may have been given that never arrived here.
    lost: bool,
}
impl Kind {
    /// It shows something that is hidden.
    pub(crate) fn has_details(self) -> bool {
        matches!(self, Self::Calendar)
    }
}

impl Home {
    /// The setting itself, whatever a paired device is trying out.
    pub fn hides_details(&self) -> bool {
        self.real().extra.get(KEY).is_some_and(|v| v == "on")
    }
    pub(crate) fn turn_masks(&mut self, on: bool) {
        self.edit(|c| {
            if on {
                c.extra.insert(KEY.into(), "on".into());
            } else {
                c.extra.remove(KEY);
            }
        });
    }
    /// Its row on the page of the dashboard, with a service that can do it, or to turn it
    /// off again.
    pub(crate) fn masks_rows(&self) -> Vec<Item<Command>> {
        let (w, on) = (&self.words, self.hides_details());
        if !self.masks.able && !on {
            return vec![];
        }
        let state = w.t(if on { "Enabled" } else { "Disabled" });
        let turn = Command::Board(Do::Masks(!on));
        vec![
            Item::new(w.t("Hide private details from phones"), turn)
                .detail(state)
                .stay(),
            Item::note(w.t("Calendar titles")),
        ]
    }
    /// The details must not be drawn now.
    pub fn masked(&self) -> bool {
        self.hides_details() && (self.masks.look.is_some() || self.masks.guard.is_none())
    }
    /// Somebody looks, and the TV says so.
    pub fn watched(&self) -> bool {
        self.hides_details() && self.masks.look.is_some()
    }
    pub(crate) fn wait_path(&self) -> String {
        let path = "/api/native/wait";
        if !self.masks.heard {
            return path.into();
        }
        let look = self.masks.look.as_deref().unwrap_or("none");
        format!("{path}?mask={look}")
    }
    /// What the request for the widgets says about it.
    pub(crate) fn guard_query(&self) -> String {
        if !self.hides_details() {
            return String::new();
        }
        let guard = match (&self.masks.look, &self.masks.guard) {
            (Some(_), _) => "no",
            (_, Some(id)) => id,
            _ => "new",
        };
        format!("&guard={guard}")
    }
    /// The service's answer to that.
    pub(crate) fn got_guard(&mut self, reply: &Value) {
        let id = reply["guard"].as_str().map(str::to_owned);
        if !self.hides_details() || self.masks.look.is_some() || self.board.is_none() {
            // Too late for it.
            self.masks.gone.extend(id);
        } else if id != self.masks.guard {
            let old = std::mem::replace(&mut self.masks.guard, id);
            self.masks.gone.extend(old);
        }
    }
    /// The details are not to be seen from the next frame on.
    pub(crate) fn drop_guard(&mut self) {
        let old = self.masks.guard.take();
        self.masks.gone.extend(old);
    }
    /// A request for the widgets was given up. It may have been answered.
    pub(crate) fn gave_up_widgets(&mut self) {
        self.masks.lost |= self.masked();
    }
    /// Somebody begins to look, or the last one has stopped.
    pub fn looked_at(&mut self, look: Option<&str>, now: u64) {
        self.masks.look = look.map(str::to_owned);
        if look.is_some() {
            self.drop_guard();
        } else {
            self.ask_details(now);
        }
    }
    /// Without the service nobody looks. The details stay hidden until it is back.
    pub(crate) fn unwatched(&mut self) {
        self.masks.look = None;
    }
    /// Ask once more, now that they may be shown.
    fn ask_details(&mut self, now: u64) {
        let there = dashboard::read(self.config());
        if self.board.is_none() || !there.iter().any(|w| w.kind.has_details()) {
            return;
        }
        if let Some(i) = self.asked.iter().position(|a| a.2 == Ask::Widgets) {
            let (token, ..) = self.asked.remove(i);
            self.effects.push(Effect::Cancel(token));
        }
        self.ask_widgets_soon(now);
    }
    /// The ids the service still has. This is the only Home, so what it does not show is
    /// gone: after a crash, or an answer that got lost. True when something changes.
    pub(crate) fn details_guarded(&mut self, ids: &Value, now: u64) -> bool {
        let ids: Vec<&str> = ids
            .as_array()
            .map_or(vec![], |v| v.iter().filter_map(Value::as_str).collect());
        let mine = self.masks.guard.clone();
        if self.asked.iter().any(|a| a.2 == Ask::Widgets) {
            // It can be the one that is on its way.
            if ids.iter().any(|id| mine.as_deref() != Some(id)) {
                self.doubt_guest(now);
            }
            return false;
        }
        let lost = mine.as_deref().is_some_and(|m| !ids.contains(&m));
        if lost {
            self.masks.guard = None;
            self.ask_details(now);
        }
        let others = ids.into_iter().filter(|id| mine.as_deref() != Some(id));
        let before = self.masks.gone.len();
        self.masks.gone.extend(others.map(str::to_owned));
        lost || self.masks.gone.len() > before
    }
    /// Home has just been drawn: what was to go is no longer on the screen.
    pub(crate) fn details_drawn(&mut self, now: u64) -> bool {
        let gone = std::mem::take(&mut self.masks.gone);
        for id in &gone {
            let call = Call::post("/api/native/masks", json!({ "view": id }));
            self.ask(call, Ask::GuestOff, now);
        }
        !gone.is_empty()
    }
    /// Follow the setting, wherever it was changed.
    pub(crate) fn masks_tick(&mut self, now: u64) -> bool {
        if std::mem::take(&mut self.masks.lost) {
            self.doubt_guest(now);
        }
        let on = self.hides_details();
        if on == self.masks.heard {
            return false;
        }
        self.masks.heard = on;
        self.masks.look = None;
        self.drop_guard();
        self.ask_details(now);
        if self.asked.iter().any(|a| a.2 == Ask::Wanted) {
            self.stop_listening();
            self.listen_again(now);
        }
        true
    }
}

/// What stands for a detail. Always as wide, so it says nothing about what it hides.
pub(crate) fn bar(s: &Scene, p: &mut Painter, at: Rect) -> Draw {
    p.rounded(at, at.height().min(16) / 2, alpha(s.ink, 0.16))
}
/// Somebody sees this screen. In the margin above what Home and its pages show.
pub fn draw(s: &Scene, p: &mut Painter, home: &Home) -> Draw {
    if !home.watched() {
        return Ok(());
    }
    let text = home.words.t("A paired device sees this screen");
    let style = s.style(500, 20., 0.);
    p.still();
    p.canvas.set_clip_rect(None);
    p.part = "watched";
    let width = p.measure(text, style) + 62;
    let r = Rect::new(120, 16, width, 38);
    p.rounded(r, 19, solid(mix(s.spec.color("colors.panel"), s.ink, 0.06)))?;
    p.ring(r, 19, 1, alpha(s.ink, 0.2))?;
    p.rounded(Rect::new(r.x + 18, r.y + 14, 10, 10), 5, solid(s.accent))?;
    let line = Line {
        x: r.x + 40,
        y: r.y + 5,
        width: width - 56,
        height: 28,
        align: 0.,
    };
    p.line(text, style, line, solid(s.ink))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{clock::Local, store::Store, words::Words};

    const ONE: &str = "11111111111111111111111111111111";
    const TWO: &str = "22222222222222222222222222222222";

    fn open(on: bool) -> Home {
        let mut home = Home::new(Default::default(), Store::open(None), Words::new("en-GB"));
        home.has_board = true;
        home.local = Some(Local::sample());
        let mut profile = home.profile();
        profile.own = true;
        let board = json!({"on": true, "widgets": [{"kind": "calendar"}]});
        profile.config.extra.insert("dashboard".into(), board);
        if on {
            profile.config.extra.insert(KEY.into(), "on".into());
        }
        home.adopt(profile);
        home.tick(0);
        home.run(Command::Board(Do::Open), 0);
        home
    }
    /// The service answers the request for the widgets, with a marker in every field.
    fn answer(home: &mut Home, guard: Option<&str>, now: u64) {
        home.ask_widgets(now);
        let token = home.asked.iter().find(|a| a.2 == Ask::Widgets).unwrap().0;
        let start = Local::sample().epoch;
        let mut reply = json!({"again": 60_000, "widgets": {
            "calendar": {"at": 1, "data": {"events": [
                {"start": start + 3600, "end": start + 7200, "title": "marker"},
                {"start": start + 7200, "end": start + 9000, "title": ""}]}}}});
        if let Some(id) = guard {
            reply["guard"] = id.into();
        }
        assert!(home.answer(token, Some(&reply), now));
    }
    fn hidden(home: &Home) -> bool {
        let calendar = home.body(Kind::Calendar);
        let bodies = format!("{calendar:?}");
        // Neither what it is nor that one has no title
        let told = ["marker", "Busy"];
        let none = !told.iter().any(|t| bodies.contains(t));
        assert_eq!(calendar.rows.len(), 2, "each keeps its place");
        assert!(calendar.rows.iter().all(|r| !r.right.is_empty()));
        assert_eq!(none, calendar.rows.iter().all(|r| r.hidden));
        none
    }
    /// The ids that are given back with the frame that is presented now.
    fn given_back(home: &mut Home, now: u64) -> Vec<String> {
        home.effects.clear();
        home.drawn(now);
        let sent = std::mem::take(&mut home.effects);
        let calls = sent.into_iter().filter_map(|e| match e {
            Effect::Call { call, .. } if call.path == "/api/native/masks" => call.body,
            _ => None,
        });
        calls.map(|b| b["view"].as_str().unwrap().into()).collect()
    }
    #[test]
    fn details_need_an_id_and_the_id_goes_back_with_a_frame() {
        let mut home = open(true);
        assert_eq!(home.guard_query(), "&guard=new");
        answer(&mut home, None, 1);
        assert!(hidden(&home), "an older service, or one with a full disk");
        answer(&mut home, Some(ONE), 2);
        assert!(!hidden(&home));
        assert!(given_back(&mut home, 3).is_empty());
        // Somebody looks
        home.looked_at(Some(TWO), 4);
        assert!(hidden(&home) && home.watched());
        assert!(home.wait_path().ends_with(TWO));
        assert_eq!(home.guard_query(), "&guard=no");
        assert_eq!(given_back(&mut home, 5), [ONE]);
        assert!(given_back(&mut home, 6).is_empty(), "once");
        // New data meanwhile, also with an id that was on its way
        answer(&mut home, None, 7);
        assert!(hidden(&home));
        answer(&mut home, Some(ONE), 8);
        assert!(hidden(&home));
        assert_eq!(given_back(&mut home, 9), [ONE]);
        // Nobody looks any more: not before there is a new id
        home.looked_at(None, 10);
        assert!(!home.watched());
        answer(&mut home, None, 11);
        assert!(hidden(&home));
        answer(&mut home, Some(TWO), 12);
        assert!(!hidden(&home));
        home.close_board();
        assert_eq!(given_back(&mut home, 13), [TWO], "the page is closed");
    }
    #[test]
    fn a_device_that_tries_settings_does_not_show_them() {
        let mut home = open(true);
        answer(&mut home, Some(ONE), 1);
        home.looked_at(Some(TWO), 2);
        let mut config = home.config().clone();
        config.extra.remove(KEY);
        let all = serde_json::to_value(&config).unwrap();
        home.heard(
            Some(&json!({"preview": all, "keys": [KEY, "dashboard"]})),
            3,
        );
        assert!(home.trying(), "it is a preview");
        assert!(home.hides_details() && home.masked() && home.watched());
    }
    #[test]
    fn the_next_home_ends_what_the_last_one_left() {
        let mut home = open(true);
        answer(&mut home, Some(ONE), 1);
        assert!(!home.details_guarded(&json!([ONE]), 2), "this is its own");
        assert!(home.details_guarded(&json!([ONE, TWO, "legacy"]), 3));
        assert_eq!(given_back(&mut home, 4), [TWO, "legacy"]);
        assert!(!hidden(&home));
        // The service has lost its list
        assert!(home.details_guarded(&json!([]), 5));
        assert!(home.masked());
    }
    #[test]
    fn off_it_asks_and_hides_nothing() {
        let mut home = open(false);
        assert!(home.guard_query().is_empty() && home.wait_path() == "/api/native/wait");
        assert!(
            home.masks_rows().is_empty(),
            "nor is it offered by this service"
        );
        answer(&mut home, None, 1);
        assert!(!hidden(&home));
        assert!(given_back(&mut home, 2).is_empty());
        home.masks.able = true;
        assert_eq!(home.masks_rows().len(), 2);
    }
}
