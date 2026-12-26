//! The HDMI card, the list of inputs and inputs pinned to Home (hdmiPick, hdmiItems,
//! showInputs, inputMenu and pinMenu in app/src/js, pinned() in helper/apps.js).
//! Pins are kept in this Home's own settings, so Classic and its service never see a change.
use crate::{
    find::Input,
    home::{Ask, Command, Home, Want},
    menu::{Item, Page},
    profile::{App, Config, Extra, Tile},
    service::{self, Call},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;

const NAMES: [&str; 7] = [
    "Set-top box",
    "TV box",
    "Apple TV",
    "PlayStation",
    "Xbox",
    "Game console",
    "Chromecast",
];
const FRESH_MS: u64 = 2000;
/// A read that never ends must not block the card for longer.
const BUSY_MS: u64 = 5000;
const PINS: usize = 20;
pub const CARD: &str = "__hdmi";

/// An input on Home, with the name it had when it was pinned.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct Pin {
    id: String,
    label: String,
    port: u16,
    #[serde(flatten)]
    extra: Extra,
}

impl Input {
    fn on(&self) -> bool {
        self.hdmi_plug_in == Some(true)
    }
    /// The name on the card: LG's long names lose what follows " /".
    pub fn short(&self) -> String {
        let name = self.name();
        match name.find(" /") {
            Some(at) if at > 0 => name[..at].into(),
            _ => name,
        }
    }
}
/// The port chosen for the card, or None for the device that is on.
fn fixed(c: &Config) -> Option<u16> {
    let v = c.extra.get("hdmi")?;
    let n = v.as_str().map_or_else(|| v.as_u64(), |s| s.parse().ok())?;
    u16::try_from(n).ok().filter(|&n| n > 0)
}
/// The input the card opens, or None when a person has to choose: the fixed port, else
/// the only device that is on, else of those the one opened last, the only one with a
/// picture, and the only one the TV marks active.
pub fn choose(devices: &[Input], fixed: Option<u16>, last: u16) -> Option<&Input> {
    let port = |n: u16| move |d: &&Input| d.port == n;
    if let Some(d) = fixed.and_then(|n| devices.iter().find(port(n))) {
        return Some(d);
    }
    let on: Vec<_> = devices.iter().filter(|d| d.on()).collect();
    if let [only] = on[..] {
        return Some(only);
    }
    let pool: Vec<_> = if on.is_empty() {
        devices.iter().collect()
    } else {
        on.clone()
    };
    if let Some(d) = pool.iter().find(|d| d.port == last) {
        return Some(d);
    }
    let only = |test: fn(&Input) -> bool| {
        let mut left = on.iter().filter(|d| test(d));
        left.next().filter(|_| left.next().is_none()).copied()
    };
    only(|d| d.hdmi_signal_exist == Some(true))
        .or_else(|| only(|d| d.activate == Some(true)))
        .or(match devices {
            [d] => Some(d),
            _ => None,
        })
}

impl Home {
    pub(crate) fn card_input(&self) -> Option<&Input> {
        choose(
            &self.memory.inputs,
            fixed(self.config()),
            self.memory.last_port,
        )
    }
    /// The name given to the card, else the device's, and its port with a sign of life.
    pub(crate) fn dress_card(&mut self) {
        let device = self.card_input().map(|d| (d.short(), d.port, d.on()));
        self.snapshot.card = device;
    }

    fn read_inputs(&mut self, want: Want, now: u64) {
        self.inputs_at = Some(now);
        self.ask(Call::get("/api/inputs"), Ask::Inputs(want), now);
    }
    /// Read when Home is shown, at most every two seconds.
    pub(crate) fn refresh_inputs(&mut self, now: u64) {
        let fresh = |t| now.saturating_sub(t) < FRESH_MS;
        if !self.inputs_at.is_some_and(fresh) {
            self.read_inputs(Want::Names, now);
        }
    }
    pub(crate) fn got_inputs(&mut self, want: Want, reply: Option<&Value>, now: u64) {
        if let Some(reply) = reply {
            let inputs = Input::list(reply);
            self.remember(|m| m.inputs = inputs);
            self.follow_pins();
            self.rebuild();
        }
        // An answer that comes after Home was left opens nothing.
        if want == Want::Names || self.nav.hidden {
            return;
        }
        if reply.is_none() {
            self.say(self.words.t("Could not read the inputs"), now);
        } else if self.memory.inputs.is_empty() {
            self.say(self.words.t("No HDMI inputs found"), now);
        } else {
            match want {
                Want::Names => (),
                Want::Card => self.open_card(now),
                Want::List => self.inputs_page("Inputs"),
                Want::Pins => self.pins_page(),
            }
        }
    }
    fn open_card(&mut self, now: u64) {
        match self.card_input().cloned() {
            Some(d) => self.open_input(d, now),
            None => self.inputs_page("Which input?"),
        }
    }
    /// OK on the HDMI card.
    pub(crate) fn card(&mut self, now: u64) {
        if !self.startup.ready && !self.memory.inputs.is_empty() {
            return self.open_card(now);
        }
        let mine = |a: &(u64, u64, Ask)| a.2 == Ask::Inputs(Want::Card);
        if let Some(i) = self.asked.iter().position(mine) {
            if now.saturating_sub(self.asked[i].1) < BUSY_MS {
                return;
            }
            // Only the newest read may open something.
            self.asked.remove(i);
        }
        self.read_inputs(Want::Card, now);
    }
    pub(crate) fn inputs_menu(&mut self, now: u64) {
        if !self.startup.ready && !self.memory.inputs.is_empty() {
            self.inputs_page("Inputs");
        } else {
            self.read_inputs(Want::List, now);
        }
    }
    pub(crate) fn pin_menu(&mut self, now: u64) {
        self.read_inputs(Want::Pins, now);
    }
    pub(crate) fn open_input(&mut self, d: Input, now: u64) {
        self.last_port(d.port);
        self.start(&d.app_id, Value::Null, now);
    }
    /// The card takes the name of the input chosen last.
    pub(crate) fn last_port(&mut self, port: u16) {
        self.remember(|m| m.last_port = port);
        self.rebuild();
    }
    /// Devices that are on come first.
    fn inputs_page(&mut self, title: &'static str) {
        let w = self.words;
        let mut list = self.memory.inputs.clone();
        list.sort_by_key(|d| (!d.on(), d.port));
        let rows = list
            .into_iter()
            .map(|d| {
                let (name, port, on) = (d.name(), d.port_name(), d.on());
                let mut parts = vec![];
                if name != port {
                    parts.push(port.as_str());
                }
                if on {
                    parts.push(w.t("Connected"));
                }
                if d.activate == Some(true) {
                    parts.push(w.t("Active"));
                }
                let mut row = Item::new(name, Command::Input(d.clone()))
                    .detail(parts.join(" · "))
                    .icon("hdmi")
                    .hold(Command::InputOptions(d));
                row.dim = !on;
                row
            })
            .collect();
        self.menu.open(Page::new(w.t(title), rows));
    }
    pub(crate) fn input_options(&mut self, d: Input) {
        let w = self.words;
        let on = self.pinned(&d.app_id);
        let name = d.name();
        let pin = if on {
            "Remove from Home"
        } else {
            "Add to Home"
        };
        let rows = vec![
            Item::new(w.t("Open"), Command::Input(d.clone())),
            Item::new(w.t(pin), Command::Pin(d.app_id, name.clone(), !on)),
        ];
        self.menu.open(Page::new(name, rows));
    }
    fn pins_page(&mut self) {
        let rows = self.memory.inputs.iter().map(|d| {
            let on = self.pinned(&d.app_id);
            let pin = Command::Pin(d.app_id.clone(), d.name(), !on);
            Item::new(d.name(), pin).tick(on).icon("hdmi")
        });
        let page = Page::new(self.words.t("Inputs on Home"), rows.collect());
        self.menu.open(page);
    }

    /// The rows the HDMI card has besides those of every app.
    pub(crate) fn card_items(&self) -> Vec<Item<Command>> {
        let w = self.words;
        let fixed = fixed(self.config());
        let mut rows = vec![
            Item::new(
                w.t("Automatic (the device that is on)"),
                Command::Fix("auto".into()),
            )
            .tick(fixed.is_none()),
        ];
        rows.extend(self.memory.inputs.iter().map(|d| {
            let (name, port) = (d.name(), d.port_name());
            let state = if name != port {
                name
            } else if d.on() {
                w.t("Connected").into()
            } else {
                w.t("Nothing connected").into()
            };
            let tick = if fixed == Some(d.port) { "✓  " } else { "" };
            Item::new(
                format!("{} {port}", w.t("Always")),
                Command::Fix(d.port.to_string()),
            )
            .detail(format!("{tick}{state}"))
        }));
        rows.push(Item::new(w.t("All inputs..."), Command::Inputs).stay());
        rows.push(
            Item::new(w.t("Name..."), Command::CardNames)
                .detail(self.card_name())
                .stay(),
        );
        rows
    }
    fn card_name(&self) -> String {
        let tile = self.config().tiles.get(CARD);
        tile.and_then(|t| t.label.clone()).unwrap_or_default()
    }
    pub(crate) fn card_names(&mut self) {
        let w = self.words;
        let now = self.card_name();
        let own = Command::CardName(String::new());
        let mut rows = vec![Item::new(w.t("The device's own name"), own).tick(now.is_empty())];
        rows.extend(NAMES.map(|n| {
            let name = w.t(n);
            Item::new(name, Command::CardName(name.into())).tick(now == name)
        }));
        self.menu.open(Page::new(w.title("Name..."), rows));
    }
    pub(crate) fn set_card_name(&mut self, name: String) {
        self.edit(|c| {
            c.tiles.remove(CARD);
            if !name.is_empty() {
                let label = Some(name);
                let tile = Tile {
                    label,
                    ..Tile::default()
                };
                c.tiles.insert(CARD.into(), tile);
            }
        });
    }

    /// The inputs on Home: the saved list, else those the service sent with the apps.
    fn pins(&self) -> Vec<Pin> {
        if let Some(Value::Array(list)) = self.config().extra.get("pinnedInputs") {
            return list
                .iter()
                .filter_map(|p| serde_json::from_value::<Pin>(p.clone()).ok())
                .filter(|p| service::app_id(&p.id))
                .collect();
        }
        let sent = self.snapshot.apps.iter();
        sent.filter_map(|a| {
            Some(Pin {
                id: a.id.clone(),
                label: a.title.clone(),
                port: a.input.filter(|&n| n > 0)?,
                extra: Extra::new(),
            })
        })
        .collect()
    }
    pub(crate) fn pinned(&self, id: &str) -> bool {
        self.snapshot
            .apps
            .iter()
            .any(|a| a.id == id && a.input.is_some_and(|n| n > 0))
    }
    pub(crate) fn pin(&mut self, id: &str, name: &str, on: bool, now: u64) {
        let device = self.memory.inputs.iter().find(|d| d.app_id == id);
        if on && device.is_none() {
            return self.say(self.words.t("Could not change Home"), now);
        }
        let mut pins = self.pins();
        pins.retain(|p| p.id != id);
        if let Some(d) = device.filter(|_| on) {
            pins.push(Pin {
                id: id.into(),
                label: d.label.clone(),
                port: d.port,
                extra: Extra::new(),
            });
        }
        pins.truncate(PINS);
        self.edit(|c| {
            let list = serde_json::to_value(pins).unwrap_or_default();
            c.extra.insert("pinnedInputs".into(), list);
            if !on {
                c.dock.retain(|d| d != id);
            }
        });
        self.follow_pins();
        self.rebuild();
        let text = if on {
            "%s added to Home"
        } else {
            "%s removed from Home"
        };
        self.say(self.words.t(text).replace("%s", name), now);
    }
    /// List the pinned inputs with the apps, with the name and state the TV reports now.
    pub(crate) fn follow_pins(&mut self) {
        if !self.own_pins() {
            return;
        }
        let inputs = &self.memory.inputs;
        let shown: Vec<_> = self
            .pins()
            .into_iter()
            .map(|p| {
                let d = inputs.iter().find(|d| d.app_id == p.id);
                let port = d.map_or(p.port, |d| d.port);
                let name = d.map(|d| d.label.clone()).filter(|l| !l.is_empty());
                let saved = Some(p.label).filter(|l| !l.is_empty());
                App {
                    title: name.or(saved).unwrap_or_else(|| format!("HDMI {port}")),
                    id: p.id,
                    input: Some(port),
                    off: d.is_some_and(|d| !d.on()),
                    ..App::default()
                }
            })
            .collect();
        self.snapshot.apps.retain(|a| a.input.is_none());
        self.snapshot.apps.extend(shown);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn device(port: u16, on: bool, picture: bool, active: bool) -> Input {
        Input {
            app_id: format!("com.webos.app.hdmi{port}"),
            port,
            hdmi_plug_in: Some(on),
            hdmi_signal_exist: Some(picture),
            activate: Some(active),
            ..Input::default()
        }
    }
    #[test]
    fn the_card_only_guesses_when_one_device_stands_out() {
        let pick = |d: &[Input], fixed, last| choose(d, fixed, last).map(|d| d.port);
        let off = [
            device(1, false, false, false),
            device(2, false, false, false),
        ];
        assert_eq!(pick(&[], None, 1), None);
        assert_eq!(pick(&off, None, 0), None);
        assert_eq!(pick(&off, None, 2), Some(2));
        assert_eq!(pick(&off, Some(1), 2), Some(1));
        assert_eq!(pick(&off[..1], None, 0), Some(1));
        let on = [
            device(1, true, false, false),
            device(2, false, false, true),
            device(3, true, true, false),
            device(4, true, true, true),
        ];
        assert_eq!(pick(&on, None, 1), Some(1));
        assert_eq!(
            pick(&on, None, 2),
            Some(4),
            "a device that is off is not it"
        );
        assert_eq!(pick(&on, Some(2), 1), Some(2));
        assert_eq!(pick(&on, Some(9), 3), Some(3), "a port the TV lacks");
        assert_eq!(pick(&on[..3], None, 0), Some(3));
        assert_eq!(pick(&on[..2], None, 0), Some(1));
        let d = |label: &str| Input {
            label: label.into(),
            ..device(2, true, true, true)
        };
        assert_eq!(d("Box décodeur /Internet").short(), "Box décodeur");
        assert_eq!(d(" /Internet").short(), "/Internet");
        assert_eq!(d("Hdmi 2 ").short(), "HDMI 2");
    }
}
