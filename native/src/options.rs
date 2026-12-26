//! Holding OK on an app: open, move, pin, rename, hide and uninstall
//! (appMenu, looksMenu, hiddenMenu and uninstallMenu in app/src/js).
use crate::{
    catalog::Catalog,
    customise::HOMES,
    home::{Ask, Command, Home},
    inputs,
    menu::{Item, Page},
    profile::{App, Config},
    service::{self, Call},
    words::Words,
};

/// The drawn icons that can be chosen, with the names they give.
const LOOKS: [(&str, &str); 7] = [
    ("youtube", "YouTube"),
    ("spotify", "Spotify"),
    ("iptv", "IPTV"),
    ("tv", "TV"),
    ("film", "Films"),
    ("music", "Music"),
    ("sport", "Sport"),
];
const NAME: usize = 40;
/// Its removal also ends the privacy blocks it runs.
const PRIVACY: &str = "ooo.lew.lifesgoodwithoutspying";
/// The settings the launcher owns (LAUNCHER_KEYS in helper/config.js) that have no field.
const OWN: [&str; 6] = ["clock", "hdmi", "idle", "night", "weather", "place"];

fn moved(dock: &[String], from: usize, to: usize) -> Vec<String> {
    let mut dock = dock.to_vec();
    let id = dock.remove(from);
    dock.insert(to, id);
    dock
}

impl Home {
    pub(crate) fn app(&self, id: &str) -> Option<&App> {
        self.snapshot.apps.iter().find(|a| a.id == id)
    }
    /// The displayed name, also of a hidden app.
    pub(crate) fn title(&self, id: &str) -> String {
        if let Some(card) = self.catalog().find(id) {
            return card.label.clone();
        }
        self.shown_all()
            .find(id)
            .map(|c| c.label.clone())
            // The service lists no other Home.
            .or_else(|| Some(HOMES.iter().find(|h| h.1 == id)?.0.into()))
            .unwrap_or_else(|| id.into())
    }
    /// Every app and card as if none were hidden.
    pub(crate) fn shown_all(&self) -> Catalog {
        let mut all = self.snapshot.clone();
        all.config.hidden.clear();
        Catalog::build(&all, 0, &self.words)
    }
    pub(crate) fn dock_ids(&self) -> Vec<String> {
        self.catalog().dock.iter().map(|c| c.id.clone()).collect()
    }
    fn places(&self) -> usize {
        self.design().int("dock.count") as usize
    }
    pub(crate) fn app_menu(&mut self, id: &str) {
        let w = self.words;
        let dock = self.dock_ids();
        let mut items = vec![Item::new(w.t("Open"), Command::Open(id.into()))];
        if id == inputs::CARD {
            items.extend(self.card_items());
        }
        if let Some(at) = dock.iter().position(|d| d == id) {
            if at > 0 {
                let to = Command::Dock(moved(&dock, at, at - 1));
                items.push(Item::new(w.t("Move left in dock"), to));
            }
            if at + 1 < dock.len() {
                let to = Command::Dock(moved(&dock, at, at + 1));
                items.push(Item::new(w.t("Move right in dock"), to));
            }
            let rest = dock.iter().filter(|d| *d != id).cloned().collect();
            items.push(Item::new(w.t("Remove from dock"), Command::Dock(rest)));
        } else if dock.len() < self.places() {
            let more = dock.iter().cloned().chain([id.to_owned()]).collect();
            items.push(Item::new(w.t("Add to dock"), Command::Dock(more)));
        } else {
            items.push(Item::new(w.t("Add to dock..."), Command::Replace(id.into())).stay());
        }
        if !id.starts_with('_') {
            items.push(Item::new(w.t("Icon and name..."), Command::Looks(id.into())).stay());
        }
        items.push(if self.pinned(id) {
            let pin = Command::Pin(id.into(), self.title(id), false);
            Item::new(w.t("Remove from Home"), pin)
        } else {
            Item::new(w.t("Hide app"), Command::Hide(id.into()))
        });
        let removable = self.app(id).is_some_and(|a| a.removable == Some(true));
        if removable && service::app_id(id) && !service::protected(id) {
            items.push(Item::new(w.t("Uninstall..."), Command::AskUninstall(id.into())).stay());
        }
        items.extend(self.vpn_app_item(id));
        self.menu.open(Page::new(self.title(id), items));
    }
    pub(crate) fn replace_menu(&mut self, id: &str) {
        let dock = self.dock_ids();
        let items = (0..dock.len())
            .map(|i| {
                let mut next = dock.clone();
                next[i] = id.into();
                Item::new(self.title(&dock[i]), Command::Dock(next))
            })
            .collect();
        self.menu
            .open(Page::new(self.words.t("Replace which app?"), items));
    }
    pub(crate) fn looks_menu(&mut self, id: &str) {
        let w = self.words;
        let own = self.app(id).map_or(String::new(), |a| a.title.clone());
        let look = |icon: &str, label: &str| Command::Look {
            id: id.into(),
            icon: icon.into(),
            label: label.chars().take(NAME).collect(),
        };
        let mut items = vec![Item::new(w.t("The app’s own icon"), look("", &own))];
        items.extend(LOOKS.map(|(icon, name)| {
            let name = w.t(name);
            Item::new(name, look(icon, name))
        }));
        self.menu
            .open(Page::new(w.title("Icon and name..."), items));
    }
    pub(crate) fn hidden_menu(&mut self, now: u64) {
        let all = self.shown_all();
        let hidden: Vec<_> = self
            .config()
            .hidden
            .iter()
            .filter_map(|id| all.find(id))
            .map(|c| Item::new(c.label.clone(), Command::Unhide(c.id.clone())))
            .collect();
        if hidden.is_empty() {
            self.say(self.words.t("No hidden apps"), now);
        } else {
            let title = self.words.t("Hidden apps (OK to show again)");
            self.menu.open(Page::new(title, hidden));
        }
    }
    pub(crate) fn ask_uninstall(&mut self, id: &str) {
        let w = self.words;
        let detail = if id == PRIVACY {
            w.t("Its privacy blocks stop working").into()
        } else {
            self.title(id)
        };
        // Cancel comes first, so a second OK does nothing harmful.
        self.menu.open(Page::new(
            w.t("Uninstall this app?"),
            vec![
                Item::new(w.t("Cancel"), Command::Nothing),
                Item::new(w.t("Yes, uninstall"), Command::Uninstall(id.into())).detail(detail),
            ],
        ));
    }
    pub(crate) fn uninstall(&mut self, id: &str, now: u64) {
        let allowed = self.app(id).is_some_and(|a| a.removable == Some(true));
        if !allowed || service::protected(id) {
            return;
        }
        let name = self.title(id);
        self.say(self.words.about("Uninstalling...", &name), now);
        let ask = Ask::Uninstall {
            id: id.into(),
            name,
        };
        self.ask(Call::uninstall(id), ask, now);
    }
    pub(crate) fn uninstalled(&mut self, id: &str, name: &str, ok: bool, now: u64) {
        if ok {
            self.snapshot.apps.retain(|a| a.id != id);
            self.rebuild();
            let text = format!("{}: {name}", self.words.t("Uninstalled"));
            self.say(text, now);
        } else {
            let text = self.words.about("Could not uninstall", name);
            self.say(text, now);
        }
    }

    pub(crate) fn set_dock(&mut self, mut ids: Vec<String>) {
        ids.truncate(self.places());
        self.edit(|c| c.dock = ids);
    }
    pub(crate) fn set_look(&mut self, id: String, icon: String, label: String) {
        self.edit(|c| {
            let tile = c.tiles.entry(id).or_default();
            tile.label = Some(label);
            tile.icon = Some(icon);
        });
    }
    pub(crate) fn hide(&mut self, id: String) {
        let dock = self.dock_ids().into_iter().filter(|d| *d != id).collect();
        self.edit(|c| {
            c.dock = dock;
            if !c.hidden.contains(&id) {
                c.hidden.push(id);
            }
        });
    }
    pub(crate) fn unhide(&mut self, id: &str) {
        self.edit(|c| c.hidden.retain(|h| h != id));
    }
}

/// "Reset customisation": the launcher's own choices go. The design, the options of
/// the service and settings this version does not know stay.
pub(crate) fn reset(c: &mut Config) {
    c.dock.clear();
    c.hidden.clear();
    c.tiles.clear();
    c.sort = None;
    c.topbar = None;
    for key in OWN {
        c.extra.remove(key);
    }
}
pub(crate) fn order_name(c: &Config, w: &Words) -> &'static str {
    let key = if c.sort.as_deref() == Some("alpha") {
        "A to Z"
    } else {
        "Most used first"
    };
    w.t(key)
}
