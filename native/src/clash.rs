//! The same setting was changed on this TV and on a paired device before either knew of
//! the other. Everything else is joined by the service (helper/native.js). For these the
//! person is asked once, and can find the question again in Customise.
use crate::{
    home::{Command, Effect, Home},
    menu::{Item, Page},
};

pub const TITLE: &str = "Changed in two places";

#[derive(Debug, Clone, PartialEq)]
pub struct Clash {
    /// The settings, by their names in the profile.
    pub keys: Vec<String>,
    /// What the service keeps, as the question is about these two only.
    pub revision: u64,
    asked: bool,
}
pub(crate) fn name(key: &str) -> &'static str {
    match key {
        "dock" => "Dock",
        "theme" => "Style",
        "tiles" | "hdmi" => "Names and icons",
        "hidden" => "Hidden apps",
        "sort" => "App order",
        "clock" => "Clock",
        "topbar" => "Top buttons",
        "idle" => "Idle screen",
        "night" => "Night mode",
        "weather" => "Weather",
        "place" => "City",
        "pinnedInputs" => "Inputs on Home",
        "pictures" => "Own pictures",
        "pointer" => "Pointer on Home",
        "dashboard" => "Dashboard",
        "liveTv" => "Live TV",
        "buttons" | "presses" => "Remote buttons",
        crate::easier::KEY => "Easier to see",
        _ => "Settings",
    }
}

impl Home {
    pub fn clashed(&mut self, keys: Vec<String>, revision: u64) {
        let same = |c: &Clash| c.revision == revision && c.keys == keys;
        if !self.settings.clash.as_ref().is_some_and(same) {
            self.settings.clash = Some(Clash {
                keys,
                revision,
                asked: false,
            });
        }
    }
    pub fn clash(&self) -> Option<&Clash> {
        self.settings.clash.as_ref()
    }
    /// Home is in front, and a question would interrupt nothing.
    pub(crate) fn nothing_open(&self) -> bool {
        !self.nav.hidden
            && self.menu.depth() == 0
            && self.find.is_none()
            && self.board.is_none()
            && self.guest.is_none()
            && !self.trying()
    }
    /// Ask when nothing else is open on Home.
    pub(crate) fn clash_tick(&mut self) -> bool {
        if !self.nothing_open()
            || !self.startup.ready
            || self.settings.clash.as_ref().is_none_or(|c| c.asked)
        {
            return false;
        }
        self.show_clash();
        true
    }
    pub(crate) fn show_clash(&mut self) {
        let w = self.words;
        let Some(clash) = &mut self.settings.clash else {
            return;
        };
        clash.asked = true;
        // Cancel comes first: nothing is decided by a second OK.
        let mut rows = vec![
            Item::new(w.t("Cancel"), Command::Nothing),
            Item::new(w.t("Keep the settings of this TV"), Command::Settle(true)),
            Item::new(w.t("Take the ones from the phone"), Command::Settle(false)),
        ];
        let mut names: Vec<_> = Vec::new();
        for name in clash.keys.iter().map(|k| w.t(name(k))) {
            if !names.contains(&name) {
                names.push(name);
            }
        }
        rows.extend(names.into_iter().map(Item::note));
        self.menu.open(Page::new(w.t(TITLE), rows));
    }
    pub(crate) fn settle_clash(&mut self, mine: bool) {
        self.menu.close();
        self.effects.push(Effect::Settle(mine));
    }
}
