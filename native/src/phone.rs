//! Requests of a paired phone. The service holds one request open and answers it with
//! the next key or search text (phoneListen and phoneDispatch in controls.js). Only
//! Home, Find and the dock can be reached, never settings or menus.
use crate::{
    home::{Ask, Command, Effect, Home},
    navigation::Position,
    service::Call,
};
use sdl2::keyboard::{Keycode, Mod};
use serde_json::Value;

const RETRY_MS: u64 = 2500;

impl Home {
    /// Wait for the phone while it is paired and Home is in front.
    pub(crate) fn phone_listen(&mut self, on: bool, now: u64) {
        self.phone = on;
        if !on || self.nav.hidden {
            self.phone_retry = None;
            if let Some(i) = self.asked.iter().position(|a| a.2 == Ask::Phone) {
                let (token, ..) = self.asked.remove(i);
                // The service must not hand a key to a request nobody reads.
                self.effects.push(Effect::Cancel(token));
            }
        } else if self.phone_retry.is_none() && !self.asked.iter().any(|a| a.2 == Ask::Phone) {
            self.ask(Call::get("/api/phone/wait"), Ask::Phone, now);
        }
    }
    pub(crate) fn phone_answer(&mut self, reply: Option<&Value>, now: u64) {
        let Some(event) = reply else {
            self.phone_retry = Some(now + RETRY_MS);
            return;
        };
        if !event.is_object() || event["off"] == true || self.nav.hidden {
            return self.phone_listen(false, now);
        }
        if event["action"].is_string() {
            self.phone_event(event, now);
        }
        self.phone_listen(self.phone, now);
    }
    pub(crate) fn phone_tick(&mut self, now: u64) {
        if self.phone_retry.is_some_and(|t| now >= t) {
            self.phone_retry = None;
            self.phone_listen(self.phone, now);
        }
    }
    /// One key, search text or favourite.
    pub fn phone_event(&mut self, event: &Value, now: u64) {
        if self.nav.hidden || self.remote.on || self.menu.depth() > 0 || self.pressed() {
            return;
        }
        self.touched = now;
        let key = match event["action"].as_str().unwrap_or("") {
            "find" => {
                if let Some(text) = event["query"].as_str() {
                    self.show_find(text, event["first"] == true, false, now);
                }
                return;
            }
            "favourite" => {
                let n = event["index"].as_u64().unwrap_or(0) as usize;
                let id = event["id"].as_str().unwrap_or("");
                let saved = n.checked_sub(1).and_then(|n| self.config().dock.get(n));
                if saved.is_some_and(|s| s == id) && self.dock_ids().iter().any(|d| d == id) {
                    self.find = None;
                    self.start_checked(id.into(), now);
                }
                return;
            }
            "left" => Keycode::Left,
            "right" => Keycode::Right,
            "up" => Keycode::Up,
            "down" => Keycode::Down,
            "ok" => Keycode::Return,
            "back" => Keycode::AcBack,
            _ => return,
        };
        if self.find.is_some() {
            self.find_key(key, Mod::NOMOD, now);
        } else if key == Keycode::AcBack {
            self.nav.close_grid();
        } else if key == Keycode::Return {
            let Position { row, col } = self.nav.focus;
            if row > 0 {
                let id = self.card_at(self.nav.focus).map(|c| c.id.clone());
                if let Some(id) = id.filter(|id| !id.starts_with('_')) {
                    self.start_checked(id, now);
                }
            } else if let Some(Command::Action(name)) = self.bar().get(col).map(|b| &b.command)
                && matches!(name.as_str(), "find" | "switch")
            {
                self.run(Command::Action(name.clone()), now);
            }
        } else {
            self.nav.step(key, false, now);
        }
    }
}
