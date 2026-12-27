//! The VPN of the service (vpn.js): its state after the date, one button that turns it
//! on or off, servers added from a phone, and apps that pause it. Keys and addresses of
//! servers stay in the service. Home only knows their names.
use crate::{
    home::{Ask, Command, Home},
    menu::{Item, Page},
    service::Call,
};
use serde::Deserialize;
use serde_json::{Value, json};

/// How often a VPN that is on is read again while Home is on screen.
const LOOK_MS: u64 = 20_000;
/// The first handshake takes a moment.
const SOON_MS: u64 = 3000;
/// How often the service is asked whether the phone sent a server.
const PAIR_MS: u64 = 2500;
const MENU: &str = "vpn";
const PAIR: &str = "vpn pairing";

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Server {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub cc: String,
}
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub state: String,
    pub servers: Vec<Server>,
    #[serde(default)]
    pub on: bool,
    #[serde(default)]
    pub kill: bool,
    #[serde(default)]
    pub server: String,
    #[serde(default)]
    pub pause_for: Vec<String>,
    #[serde(default)]
    pub blocked: bool,
    #[serde(default)]
    pub error: String,
    /// The app that pauses it now.
    #[serde(default)]
    pub paused: String,
}
impl Status {
    fn read(reply: Option<&Value>) -> Option<Self> {
        serde_json::from_value(reply?.clone()).ok()
    }
    pub(crate) fn used(&self) -> Option<&Server> {
        self.servers.iter().find(|s| s.id == self.server)
    }
}
/// What a menu row does.
#[derive(Debug, Clone, PartialEq)]
pub enum Do {
    /// The top button: on or off, or the setup when there is no server yet.
    Button,
    Menu,
    On(bool),
    Block(bool),
    Servers,
    Use(String),
    RemoveMenu,
    AskRemove(Server),
    Remove(String),
    Back,
    Add,
    Added,
    /// Pause it while this app is open, or no longer.
    Pause(String, bool),
}
/// Why the service was asked.
#[derive(Debug, Clone, PartialEq)]
pub enum About {
    Look,
    Button,
    Pressed,
    Menu,
    Set,
    /// A moment after it was turned on.
    Soon,
    Remove,
    Pair,
    Paired,
    Done,
    Pause(String, bool),
}
#[derive(Debug, Default)]
pub struct Vpn {
    pub now: Option<Status>,
    looked: Option<u64>,
    soon: Option<u64>,
    /// Servers before the phone page was opened, and when to look for another one.
    pair: Option<(usize, u64)>,
}

impl Home {
    fn get_vpn(&mut self, about: About, now: u64) {
        self.ask(Call::get("/api/vpn"), Ask::Vpn(about), now);
    }
    fn tell_vpn(&mut self, path: &str, body: Value, about: About, now: u64) {
        self.ask(Call::post(path, body), Ask::Vpn(about), now);
    }
    pub fn look_at_vpn(&mut self, now: u64) {
        self.vpn.looked = Some(now);
        self.get_vpn(About::Look, now);
    }
    /// Later looks follow the clock and each return to Home.
    pub(crate) fn first_look_at_vpn(&mut self, now: u64) {
        if self.vpn.looked.is_none() {
            self.look_at_vpn(now);
        }
    }
    /// What follows the date. Nothing while it is off.
    pub fn vpn_text(&self) -> String {
        let Some(v) = self.vpn.now.as_ref().filter(|v| v.on) else {
            return String::new();
        };
        let t = |key| format!(" · {}", self.words.t(key));
        match v.state.as_str() {
            "connected" => match v.used().filter(|s| !s.cc.is_empty()) {
                Some(s) => format!(" · VPN {}", s.cc),
                None => " · VPN".into(),
            },
            "paused" => t("VPN paused"),
            "error" => t("VPN not connected"),
            _ => " · VPN…".into(),
        }
    }
    pub(crate) fn vpn_words(&self, v: &Status) -> String {
        let t = |key| self.words.t(key).to_owned();
        if v.servers.is_empty() {
            return t("Add a server");
        }
        match v.state.as_str() {
            "connected" => t("Connected"),
            "starting" | "waiting" => t("Connecting..."),
            "paused" => t("Paused while %s is open").replace("%s", &self.title(&v.paused)),
            "error" => {
                let why = if v.error.is_empty() {
                    t("Not connected")
                } else {
                    v.error.clone()
                };
                if v.blocked {
                    format!("{}: {why}", t("Internet blocked"))
                } else {
                    why
                }
            }
            _ => t("Disabled"),
        }
    }
    /// The row in Customise.
    pub(crate) fn vpn_item(&self) -> Item<Command> {
        let now = self.vpn.now.as_ref();
        Item::new("VPN", Command::Vpn(Do::Menu))
            .detail(now.map_or(String::new(), |v| self.vpn_words(v)))
            .stay()
    }
    /// The row in an app's menu.
    pub(crate) fn vpn_app_item(&self, id: &str) -> Option<Item<Command>> {
        let v = self.vpn.now.as_ref().filter(|v| !v.servers.is_empty())?;
        if id.starts_with('_') || self.app(id).is_some_and(|a| a.input.is_some()) {
            return None;
        }
        let on = v.pause_for.iter().any(|a| a == id);
        let pause = Command::Vpn(Do::Pause(id.into(), !on));
        Some(Item::new(self.words.t("Pause the VPN while open"), pause).tick(on))
    }
    fn vpn_rows(&self, v: &Status) -> Vec<Item<Command>> {
        let w = self.words;
        let row = |key: &str, what: Do| Item::new(w.t(key), Command::Vpn(what)).stay();
        let apps: Vec<_> = v.pause_for.iter().map(|id| self.title(id)).collect();
        let apps = if apps.is_empty() {
            w.t("hold OK on an app").into()
        } else {
            apps.join(", ")
        };
        let hint = "Hold OK on an app to pause the VPN while it is open";
        vec![
            row(if v.on { "Turn off" } else { "Turn on" }, Do::On(!v.on)).detail(self.vpn_words(v)),
            row("Server", Do::Servers).detail(v.used().map_or("", |s| &s.name)),
            row("Block the internet if the VPN drops", Do::Block(!v.kill)).detail(w.t(if v.kill {
                "Enabled"
            } else {
                "Disabled"
            })),
            Item::new(w.t("Pause for apps"), Command::Tell(hint))
                .detail(apps)
                .stay(),
            row("Add a server...", Do::Add),
            row("Remove a server...", Do::RemoveMenu),
        ]
    }
    fn show_vpn(&mut self, v: Status) {
        let page = Page::new("VPN", self.vpn_rows(&v)).mark(MENU);
        self.vpn.now = Some(v);
        self.menu.open(page);
    }
    /// The VPN menu with what the service says now, the focus kept.
    fn redraw_vpn(&mut self, v: Status) {
        let rows = self.vpn_rows(&v);
        self.vpn.now = Some(v);
        if let Some(page) = self.menu.return_to(MENU) {
            page.index = page.index.min(rows.len() - 1);
            page.items = rows;
        }
    }
    fn servers(&self) -> Vec<Server> {
        self.vpn.now.as_ref().map_or(vec![], |v| v.servers.clone())
    }
    fn connecting(&mut self, now: u64) {
        self.say(self.words.t("Connecting..."), now);
    }

    pub(crate) fn run_vpn(&mut self, what: Do, now: u64) {
        let w = self.words;
        match what {
            Do::Button => self.get_vpn(About::Button, now),
            Do::Menu => self.get_vpn(About::Menu, now),
            Do::On(on) => {
                if on {
                    self.connecting(now);
                }
                self.tell_vpn("/api/vpn", json!({ "on": on }), About::Set, now);
            }
            Do::Block(on) => self.tell_vpn("/api/vpn", json!({ "kill": on }), About::Set, now),
            Do::Servers => {
                let used = self.vpn.now.as_ref().map(|v| v.server.clone());
                let row = |s: Server| {
                    let tick = if used.as_deref() == Some(&s.id) {
                        "✓"
                    } else {
                        ""
                    };
                    let place = if s.cc.is_empty() {
                        String::new()
                    } else {
                        s.cc + " "
                    };
                    Item::new(s.name, Command::Vpn(Do::Use(s.id)))
                        .detail(place + tick)
                        .stay()
                };
                let rows = self.servers().into_iter().map(row).collect();
                self.menu.open(Page::new(w.t("Server"), rows));
            }
            Do::Use(id) => {
                self.menu.back();
                self.tell_vpn("/api/vpn", json!({ "server": id }), About::Set, now);
            }
            Do::RemoveMenu => {
                let row =
                    |s: Server| Item::new(s.name.clone(), Command::Vpn(Do::AskRemove(s))).stay();
                let rows = self.servers().into_iter().map(row).collect();
                self.menu.open(Page::new(w.t("Remove a server..."), rows));
            }
            Do::AskRemove(s) => self.menu.open(Page::new(
                w.t("Remove this server?"),
                vec![
                    Item::new(w.t("Cancel"), Command::Vpn(Do::Back)).stay(),
                    Item::new(w.t("Yes, remove"), Command::Vpn(Do::Remove(s.id)))
                        .detail(s.name)
                        .stay(),
                ],
            )),
            Do::Remove(id) => {
                self.tell_vpn("/api/vpn/remove", json!({ "id": id }), About::Remove, now);
            }
            Do::Back => self.menu.back(),
            Do::Add => self.tell_vpn("/api/vpn/pair", json!({}), About::Pair, now),
            Do::Added => self.tell_vpn("/api/vpn/pair/stop", json!({}), About::Done, now),
            Do::Pause(id, on) => {
                let body = json!({"id": id, "on": on});
                self.tell_vpn("/api/vpn/pause-for", body, About::Pause(id, on), now);
            }
        }
    }
    pub(crate) fn vpn_answer(&mut self, about: About, reply: Option<&Value>, now: u64) {
        let w = self.words;
        let status = Status::read(reply);
        let failed = |home: &mut Self| home.say(w.t("Could not change the VPN"), now);
        match (about, status) {
            (About::Look, None) => {
                // No answer keeps what is known, an answer without a state clears it.
                if reply.is_some() {
                    self.vpn.now = None;
                }
            }
            (About::Look, v) => self.vpn.now = v,
            (About::Button | About::Menu, None) => {
                self.say(w.t("Could not read the VPN"), now);
            }
            (About::Button, Some(v)) if v.servers.is_empty() => self.run_vpn(Do::Menu, now),
            (About::Button, Some(v)) => {
                if v.on {
                    self.say(w.t("VPN off"), now);
                } else {
                    self.connecting(now);
                }
                self.tell_vpn("/api/vpn", json!({ "on": !v.on }), About::Pressed, now);
            }
            (About::Pressed, Some(v)) => {
                if v.state == "error" {
                    self.say(v.error.clone(), now);
                } else if v.on {
                    self.vpn.soon = Some(now + SOON_MS);
                }
                self.vpn.now = Some(v);
            }
            (About::Menu, Some(v)) if v.servers.is_empty() => {
                self.vpn.now = Some(v);
                self.run_vpn(Do::Add, now);
            }
            (About::Menu, Some(v)) => self.show_vpn(v),
            (About::Set, Some(v)) => {
                if v.state == "error" {
                    self.say(v.error.clone(), now);
                }
                if v.on && v.state != "connected" {
                    self.vpn.soon = Some(now + SOON_MS);
                }
                self.redraw_vpn(v);
            }
            (About::Soon, Some(v)) => {
                if self.menu.page().is_some_and(|p| p.mark == MENU) {
                    self.redraw_vpn(v);
                } else {
                    self.vpn.now = Some(v);
                }
            }
            (About::Remove, Some(v)) => {
                if v.servers.is_empty() {
                    self.vpn.now = Some(v);
                    self.menu.close();
                } else {
                    self.redraw_vpn(v);
                }
            }
            (About::Pair, _) => {
                let text = |key| reply.and_then(|r| r[key].as_str());
                let (Some(url), Some(code)) = (text("url"), text("code")) else {
                    return failed(self);
                };
                let show = |text: &str, about: &str| {
                    let mut row = Item::note(text).detail(w.t(about));
                    row.dim = false;
                    row
                };
                let mut page = Page::new(
                    w.t("Add a VPN server"),
                    vec![
                        show(url, "open this on your phone or computer"),
                        show(code, "then enter this code and the WireGuard file"),
                        Item::note(w.t("Proton VPN: account.proton.me › Downloads › WireGuard")),
                        Item::new(w.t("Done"), Command::Vpn(Do::Added)),
                    ],
                )
                .mark(PAIR);
                page.index = 3;
                self.menu.open(page);
                self.vpn.pair = Some((self.servers().len(), now + PAIR_MS));
            }
            (About::Paired, v) => {
                let Some((before, _)) = self.vpn.pair else {
                    return;
                };
                if !self.pairing() {
                    self.vpn.pair = None;
                } else if let Some(v) = v.filter(|v| v.servers.len() > before) {
                    self.vpn.pair = None;
                    self.say(w.t("Server added"), now);
                    self.menu.back();
                    if self.menu.page().is_some_and(|p| p.mark == MENU) {
                        self.redraw_vpn(v);
                    } else {
                        self.show_vpn(v);
                    }
                }
            }
            (About::Pause(id, on), _) => {
                let list = reply.filter(|r| r["returnValue"] == true);
                let list = list.and_then(|r| serde_json::from_value(r["pauseFor"].clone()).ok());
                let Some(list) = list else {
                    return failed(self);
                };
                if let Some(v) = &mut self.vpn.now {
                    v.pause_for = list;
                }
                let what = if on {
                    "Pause the VPN while open"
                } else {
                    "Disabled"
                };
                self.say(format!("{}: {}", self.title(&id), w.t(what)), now);
            }
            (About::Pressed | About::Set | About::Remove, None) => failed(self),
            (About::Soon | About::Done, _) => (),
        }
    }
    fn pairing(&self) -> bool {
        self.menu.page().is_some_and(|p| p.mark == PAIR)
    }
    /// When there is something to ask, while Home is on screen.
    pub(crate) fn vpn_due(&self) -> Option<u64> {
        let on = self.vpn.now.as_ref().is_some_and(|v| v.on);
        let look = self.vpn.looked.filter(|_| on).map(|t| t + LOOK_MS);
        let due = [look, self.vpn.soon, self.vpn.pair.map(|p| p.1)];
        due.into_iter().flatten().min().filter(|_| !self.nav.hidden)
    }
    pub(crate) fn vpn_tick(&mut self, now: u64) {
        if self.vpn_due().is_none_or(|t| now < t) {
            return;
        }
        if self.vpn.soon.take_if(|t| now >= *t).is_some() {
            self.vpn.looked = Some(now);
            self.get_vpn(About::Soon, now);
        } else if let Some((before, at)) = self.vpn.pair
            && now >= at
        {
            if self.pairing() {
                self.vpn.pair = Some((before, now + PAIR_MS));
                self.get_vpn(About::Paired, now);
            } else {
                self.vpn.pair = None;
            }
        } else {
            self.look_at_vpn(now);
        }
    }
}
