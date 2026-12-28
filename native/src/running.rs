//! The apps that are open now, to close them: Back on Home (runningMenu in menus.js).
//! The service lists only the user's apps, and closes only what it lists.
//! Also what Home was opened for: Switch asks for Find, a button for the inputs.
use crate::{
    actions,
    home::{Ask, Command, Effect, Home},
    menu::{Item, Page},
    service::{self, Call},
};
use serde_json::{Value, json};

/// A request that came with a start is dropped when Home is not in front by then.
const WANTED_MS: u64 = 5000;
const LISTEN_RETRY_MS: u64 = 5000;

impl Home {
    pub(crate) fn running_menu(&mut self, now: u64) {
        // One press, one list.
        if !self.asked.iter().any(|a| a.2 == Ask::Running) {
            self.ask(Call::get("/api/running"), Ask::Running, now);
        }
    }
    pub(crate) fn got_running(&mut self, reply: Option<&Value>, now: u64) {
        // The answer is only true for Home as it was.
        if self.nav.hidden || self.menu.depth() > 0 || self.remote.on || self.find.is_some() {
            return;
        }
        let Some(reply) = reply.filter(|r| r["error"].is_null()) else {
            return self.say(self.words.t("Could not read the running apps"), now);
        };
        let list = reply["apps"].as_array().into_iter().flatten();
        self.running = list
            .filter_map(|a| {
                let id = a["id"].as_str().filter(|id| service::app_id(id))?;
                Some((id.into(), a["title"].as_str().unwrap_or(id).into()))
            })
            .collect();
        let items = self.running_items();
        let mut page = Page::new(self.words.t("Running apps"), items);
        page.transient = true;
        self.menu.open(page);
    }
    fn running_items(&self) -> Vec<Item<Command>> {
        let t = |key| self.words.t(key);
        if self.running.is_empty() {
            return vec![Item::note(t("No apps are running"))];
        }
        let close = |(id, title): &(String, String)| {
            Item::new(title.clone(), Command::Close(Some(id.clone())))
                .detail(t("Close"))
                .stay()
        };
        let mut items: Vec<_> = self.running.iter().map(close).collect();
        if items.len() > 1 {
            items.push(Item::new(t("Close all"), Command::Close(None)).stay());
        }
        items
    }
    /// Close one app, or all. The TV's list lags by seconds, so the rows go at once.
    pub(crate) fn close_running(&mut self, id: Option<String>, now: u64) {
        let body = match &id {
            Some(id) => json!({ "id": id }),
            None => json!({ "all": true }),
        };
        self.running
            .retain(|a| id.as_ref().is_some_and(|id| a.0 != *id));
        self.ask(Call::post("/api/running/close", body), Ask::Close, now);
        let items = self.running_items();
        if let Some(page) = self.menu.page_mut().filter(|p| p.transient) {
            page.index = page.index.min(items.len() - 1);
            page.items = items;
        }
    }

    /// Home was started again with these parameters (wantInputs in input.js). It can
    /// arrive just before Home is in front.
    pub fn relaunched(&mut self, params: &Value, now: u64) {
        if self.nav.hidden {
            self.wanted = Some((params.clone(), now));
            return;
        }
        self.wanted = None;
        self.close_guest();
        let asked = |key: &str| params[key].as_bool() == Some(true);
        if asked("calmFind") {
            self.close_remote(now);
            self.menu.close();
            self.back();
            self.show_find("", false, asked("calmFromSwitch"), now);
            return;
        }
        self.find = None;
        if asked("inputs") {
            self.menu.close();
            self.inputs_menu(now);
        } else if asked("live") && self.config().live_on() {
            self.menu.close();
            self.open_live(asked("guide"), now);
        }
    }
    pub(crate) fn resumed(&mut self, now: u64) {
        if let Some((params, at)) = self.wanted.take()
            && now.saturating_sub(at) < WANTED_MS
        {
            self.relaunched(&params, now);
        }
    }
}

/// A native app cannot read what it was started for. The service knows, and holds one
/// request open to say it (helper/native.js), while Home is in front.
#[derive(Debug, Default)]
pub struct Listening {
    on: bool,
    retry: Option<u64>,
}
impl Listening {
    pub(crate) fn due(&self) -> Option<u64> {
        self.retry
    }
}
impl Home {
    /// The service has this part, or it has gone.
    pub fn listen(&mut self, on: bool, now: u64) {
        self.listening.on = on;
        if on {
            self.listen_again(now);
        } else {
            self.stop_listening();
            self.unwatched();
        }
    }
    pub(crate) fn listen_again(&mut self, now: u64) {
        self.listening.retry = None;
        if self.listening.on && !self.nav.hidden && !self.asked.iter().any(|a| a.2 == Ask::Wanted) {
            self.ask(Call::get(self.wait_path()), Ask::Wanted, now);
        }
    }
    /// Another app is in front: the next request has to wait for the return.
    pub(crate) fn stop_listening(&mut self) {
        self.listening.retry = None;
        if let Some(i) = self.asked.iter().position(|a| a.2 == Ask::Wanted) {
            let (token, ..) = self.asked.remove(i);
            self.effects.push(Effect::Cancel(token));
        }
    }
    pub(crate) fn heard(&mut self, reply: Option<&Value>, now: u64) {
        let Some(reply) = reply else {
            self.listening.retry = Some(now + LISTEN_RETRY_MS);
            self.unwatched();
            return;
        };
        if let Some(look) = reply.get("mask") {
            self.looked_at(look.as_str(), now);
        }
        self.listen_again(now);
        // The end of a preview first: new settings can come with it.
        if reply["preview"].is_null() && reply.get("preview").is_some() {
            self.end_trial();
        } else if reply["preview"].is_object() {
            self.try_out(&reply["preview"], &reply["keys"], now);
        }
        if let Some(there) = reply["guest"].as_bool() {
            self.guest_changed(there);
        }
        if let Some(there) = reply["house"].as_bool() {
            self.has_house = there;
            self.refresh_lists();
        }
        if let Some(list) = actions::names(&reply["actions"]) {
            self.name_actions(Some(list));
        }
        if reply["widgetsChanged"] == true {
            self.invalidate_widgets();
        }
        if reply["changed"]
            .as_u64()
            .is_some_and(|r| r != self.agreed_revision() || !self.owns())
        {
            self.effects.push(Effect::Renew);
        }
        if reply["params"].is_object() {
            self.relaunched(&reply["params"], now);
        }
    }
    pub(crate) fn listen_tick(&mut self, now: u64) {
        if self.listening.retry.is_some_and(|t| now >= t) {
            self.listen_again(now);
        }
    }
}
