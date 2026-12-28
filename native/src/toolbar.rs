//! The buttons above the dock (shownBar, barLabel, barMenu, topButtonsMenu and
//! addButtonMenu in app/src/js). Saved buttons are kept as they are, so one from a
//! newer version survives.
use crate::{
    actions, dashboard,
    home::{Button, Command, Home},
    layout::{self, Button as Kind},
    menu::{Item, Page},
};
use serde_json::{Value, json};

/// The list of buttons that can be added.
pub(crate) const MARK: &str = "add-button";
/// The service keeps this many.
pub(crate) const MOST: usize = 12;
const LETTERS: usize = 40;
const LG_SETTINGS: &str = "com.palm.app.settings";

fn preset(label: &str, icon: &str, action: &str) -> Value {
    json!({"label": label, "icon": icon, "action": action})
}
fn lg_settings() -> Value {
    json!({"label": "Settings", "icon": "settings", "app": LG_SETTINGS})
}
pub(crate) fn default() -> Vec<Value> {
    vec![
        preset("Switch", "switch", "switch"),
        preset("Find", "search", "find"),
        preset("Inputs", "inputs", "inputs"),
        preset("Quick settings", "quick", "quick"),
        lg_settings(),
    ]
}
fn presets() -> Vec<Value> {
    vec![
        preset("Switch", "switch", "switch"),
        preset("Find", "search", "find"),
        preset("Inputs", "inputs", "inputs"),
        lg_settings(),
        preset("Live TV", "tv", "live"),
        preset("Quick settings", "quick", "quick"),
        preset("LG Home", "restore", "lghome"),
        preset("Power off", "power", "poweroff"),
        preset("VPN", "shield", "vpn"),
        preset("Dashboard", "grid", "dashboard"),
        preset("Actions", "check", "actions"),
        preset("At home", "house", "house"),
    ]
}
fn kind(o: &Value) -> Kind<'_> {
    match (o["action"].as_str(), o["app"].as_str()) {
        (Some(action), _) => Kind::Action(action),
        (_, app) => Kind::App(app.unwrap_or("")),
    }
}
/// The name a button was saved with, no longer than the service keeps (homeconfig.js). LG
/// lists apps without a title too: those go by their id.
fn named(o: &Value) -> String {
    let or = |key: &str| o[key].as_str().map(str::trim).filter(|s| !s.is_empty());
    let name = or("label").or(or("app")).or(or("action")).unwrap_or("?");
    name.chars().take(LETTERS).collect()
}
/// Built-in buttons are translated, others keep the name they were given.
fn label(o: &Value, home: &Home) -> String {
    let w = &home.words;
    let key = match kind(o) {
        // The name it has now. While the service has not said any, the one it was saved with.
        Kind::Action(name) if name.starts_with(actions::BUTTON) && home.named.is_some() => {
            return home.action_name(&name[actions::BUTTON.len()..]);
        }
        Kind::Action("find") => "Find",
        Kind::Action("switch") => "Switch",
        Kind::Action("inputs") => "Inputs",
        Kind::Action("live") => "Live TV",
        Kind::Action("dashboard") => "Dashboard",
        Kind::Action("actions") => "Actions",
        Kind::Action("house") => "At home",
        Kind::Action("quick") => "Quick settings",
        Kind::Action("poweroff") => "Power off",
        Kind::App(LG_SETTINGS) => "Settings",
        _ => return named(o),
    };
    w.t(key).into()
}

impl Home {
    pub(crate) fn saved_bar(&self) -> Vec<Value> {
        self.config().topbar.clone().unwrap_or_else(default)
    }
    /// The saved buttons that can be used now, with their places in the settings.
    fn shown_bar(&self) -> Vec<(usize, Value)> {
        let saved = self.saved_bar();
        let kinds: Vec<_> = saved.iter().map(kind).collect();
        // Until the first answer nothing is known to be missing.
        let switch = self.snapshot.switch_available || self.snapshot.apps.is_empty();
        let board = dashboard::on(self.config());
        layout::visible_buttons(&kinds, self.config().live_on(), switch)
            .into_iter()
            .filter(|&i| board || kinds[i] != Kind::Action("dashboard"))
            // One that was removed on a paired device.
            .filter(|&i| match kinds[i] {
                Kind::Action(name) => name
                    .strip_prefix(actions::BUTTON)
                    .is_none_or(|id| !self.action_gone(id)),
                Kind::App(_) => true,
            })
            .map(|i| (i, saved[i].clone()))
            .collect()
    }
    /// The toolbar, always ending with Customise.
    pub fn bar(&self) -> Vec<Button> {
        let w = &self.words;
        let mut bar: Vec<_> = self
            .shown_bar()
            .iter()
            .map(|(_, o)| Button {
                label: label(o, self),
                icon: o["icon"].as_str().unwrap_or("grid").into(),
                command: match kind(o) {
                    Kind::Action(name) => Command::Action(name.into()),
                    Kind::App(id) => Command::Start(id.into(), o["params"].clone()),
                },
            })
            .collect();
        bar.push(Button {
            label: w.t("Customise").into(),
            icon: "edit".into(),
            command: Command::Customise,
        });
        bar
    }
    /// Holding OK on a button. Customise itself has no options.
    pub fn button_menu(&mut self, at: usize) -> bool {
        let Some((_, o)) = self.shown_bar().into_iter().nth(at) else {
            return false;
        };
        let w = self.words;
        self.menu.open(Page::new(
            label(&o, self),
            vec![Item::new(w.t("Remove this button"), Command::DropButton(o))],
        ));
        true
    }
    pub(crate) fn drop_button(&mut self, button: &Value, now: u64) {
        let mut bar = self.saved_bar();
        // A paired device can have changed the bar since it was on the screen.
        let Some(at) = bar.iter().position(|b| b == button) else {
            return self.say(self.words.t("The top buttons have changed"), now);
        };
        bar.remove(at);
        self.edit(|c| c.topbar = Some(bar));
    }
    pub(crate) fn add_button(&mut self, button: Value) {
        let mut bar = self.saved_bar();
        if bar.len() >= MOST {
            return self.full_menu(&button);
        }
        bar.push(button);
        self.edit(|c| c.topbar = Some(bar));
    }
    /// No button goes without being chosen, also not one that is hidden for now. Nothing
    /// is written until then.
    pub(crate) fn full_menu(&mut self, new: &Value) {
        let w = self.words;
        let shown: Vec<_> = self.shown_bar().into_iter().map(|(i, _)| i).collect();
        let mut items = vec![Item::new(w.t("Keep all buttons"), Command::Nothing)];
        items.extend(self.saved_bar().into_iter().enumerate().map(|(i, old)| {
            let state = if shown.contains(&i) {
                "OK to replace"
            } else {
                "Hidden now, OK to replace"
            };
            let new = new.clone();
            Item::new(label(&old, self), Command::SwapButton { old, new }).detail(w.t(state))
        }));
        self.menu.open(Page::new(w.t("The top bar is full"), items));
    }
    /// The new one takes the place of the old one. The others stay where they are.
    pub(crate) fn swap_button(&mut self, old: &Value, new: Value, now: u64) {
        let mut bar = self.saved_bar();
        // A paired device can have changed the bar in the meantime.
        let Some(at) = bar.iter().position(|b| b == old) else {
            return self.say(self.words.t("The top buttons have changed"), now);
        };
        let board = new["action"] == "dashboard";
        bar[at] = new;
        self.edit(|c| {
            c.topbar = Some(bar);
            if board {
                dashboard::turn(c, true);
            }
        });
        if board {
            self.run_board(dashboard::Do::Menu, now);
        }
    }
    pub(crate) fn buttons_menu(&mut self) {
        let w = self.words;
        let mut items: Vec<_> = self
            .shown_bar()
            .iter()
            .map(|(_, o)| {
                Item::new(label(o, self), Command::DropButton(o.clone()))
                    .detail(w.t("OK to remove"))
            })
            .collect();
        items.push(Item::new(w.t("Add a button..."), Command::NewButton).stay());
        self.menu.open(Page::new(w.t("Top buttons"), items));
    }
    pub(crate) fn new_button_menu(&mut self) {
        let page = Page::new(self.words.t("Add a button"), self.new_button_items());
        self.menu.open(page.mark(MARK));
    }
    pub(crate) fn new_button_items(&self) -> Vec<Item<Command>> {
        let w = self.words;
        let saved = self.saved_bar();
        let mut items: Vec<_> = presets()
            .into_iter()
            .filter(|p| match kind(p) {
                Kind::Action("live") => self.config().live_on(),
                Kind::Action(once @ "dashboard") => {
                    dashboard::on(self.config()) && !saved.iter().any(|o| o["action"] == once)
                }
                // Only with a service that knows them.
                Kind::Action(once @ "actions") => {
                    self.has_actions == Some(true) && !saved.iter().any(|o| o["action"] == once)
                }
                // Only once something was chosen for it.
                Kind::Action(once @ "house") => {
                    self.has_house && !saved.iter().any(|o| o["action"] == once)
                }
                Kind::Action(once @ ("switch" | "find")) => {
                    (once == "find" || self.snapshot.switch_available)
                        && !saved.iter().any(|o| o["action"] == once)
                }
                _ => true,
            })
            .map(|p| {
                let icon = crate::menu::icon(p["icon"].as_str().unwrap_or(""));
                Item::new(label(&p, self), Command::AddButton(p)).icon(icon)
            })
            .collect();
        for (id, name) in self.named.iter().flatten() {
            let action = format!("{}{id}", actions::BUTTON);
            if saved.iter().any(|o| o["action"] == action) {
                continue;
            }
            let button = preset(
                &name.chars().take(LETTERS).collect::<String>(),
                "check",
                &action,
            );
            let row = Item::new(name.clone(), Command::AddButton(button)).detail(w.t("Action"));
            items.push(row.icon(crate::menu::icon("check")));
        }
        items.push(Item::new(w.t("An app..."), Command::ButtonApp).stay());
        items
    }
    pub(crate) fn button_app_menu(&mut self) {
        let w = self.words;
        let order = w.collator();
        let mut apps: Vec<_> = self
            .snapshot
            .apps
            .iter()
            .map(|a| (a.id.clone(), a.title.clone()))
            .collect();
        apps.push(("__hdmi".into(), "HDMI".into()));
        if self.config().live_on() {
            apps.push(("__live".into(), w.t("Live TV").into()));
        }
        apps.sort_by(|a, b| order.compare(&a.1, &b.1));
        let items = apps
            .into_iter()
            .map(|(id, title)| {
                let button = json!({"label": title, "icon": "grid", "app": id});
                Item::new(title, Command::AddButton(button))
            })
            .collect();
        self.menu.open(Page::new(w.t("Pick an app"), items));
    }
}
