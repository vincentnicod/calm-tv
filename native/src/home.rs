//! What Home does. Owns a working copy of the settings, the focus, the menus and
//! the chosen design, and answers with effects for the platform to carry out.
//! It has no transport of its own: on a desktop the effects stay in memory.
use crate::{
    actions::{self, Named},
    catalog::{Card, Catalog, LIVE_ID, NATIVE_ID},
    clock::{Local, Weather},
    customise::Setting,
    dashboard::{Board, Do, Kind},
    easier,
    find::{Entry, Input},
    finder::{Finder, Outcome, Source},
    guest::Guest,
    health::{self, Health},
    icons::{Art, Icons, SIDE},
    inputs,
    lifecycle::{self, Decision},
    masks::Masks,
    menu::{Item, Menu, Page},
    navigation::{Action, Navigation, Position},
    options,
    pictures::{self, Picture},
    profile::{App, Config, Extra, Memory, Snapshot},
    remote::{About, Mode, Remote},
    running::Listening,
    schema::Spec,
    service::{self, Call},
    settings::Settings,
    simulator::Destination,
    startup::{Display, Startup, Thumbnail, Trouble},
    store::{Choice, DEFAULT, Store},
    system::System,
    vpn::{self, Vpn},
    widgets::Feed,
    words::Words,
};
use sdl2::{
    event::Event,
    keyboard::{Keycode, Mod},
    mouse::{MouseButton, MouseWheelDirection},
};
use serde_json::Value;
use std::{collections::HashMap, sync::Arc};

const TOAST_MS: u64 = 4000;
const OPENING_MS: u64 = 4000;
const PREVIEW_MS: u64 = 250;
/// How long OK is held for the options of a row, as on Home.
const HOLD_MS: u64 = 650;
/// webOS repeats a held OK, sometimes without marking it.
const REPEAT_MS: u64 = 1500;

#[derive(Debug, Clone, PartialEq)]
pub enum Command {
    Nothing,
    Open(String),
    Customise,
    /// Contrast, focus and size of text (easier.rs).
    EasierMenu,
    Easier(easier::Change),
    /// Hold OK on an app.
    Options(String),
    Dock(Vec<String>),
    Replace(String),
    Looks(String),
    Look {
        id: String,
        icon: String,
        label: String,
    },
    Hide(String),
    Unhide(String),
    HiddenApps,
    AskUninstall(String),
    Uninstall(String),
    Order,
    /// Asks first.
    AskReset,
    Reset,
    /// The earlier settings the service keeps, and going back to one.
    Copies,
    /// Asks first, with the day and the time of the copy.
    AskCopy(String, String),
    Copy(String),
    /// Settings changed here and on a paired device, and which ones count: these if true.
    Clash,
    Settle(bool),
    /// Status and copies.
    Health(health::Do),
    /// The code for the guest Wi-Fi.
    Guest,
    Step(Setting),
    /// Choose a city, for the weather too when true.
    Places(bool),
    Place(String, bool),
    Buttons,
    NewButton,
    ButtonApp,
    AddButton(Value),
    /// A new button in the place of a saved one, when the bar is full.
    SwapButton {
        old: Value,
        new: Value,
    },
    DropButton(Value),
    /// Another app by id, with the parameters its button was saved with.
    Start(String, Value),
    Homes,
    PowerOff,
    RemoteButtons,
    /// Give the next button that is pressed to this app.
    Teach(String),
    /// Another app for the button with this code.
    RetargetMenu(String),
    Retarget(String, String),
    GiveBack(String),
    /// Choose what a second press or holding a button does: code and press.
    PressMenu(String, &'static str),
    Press(String, &'static str, String),
    /// Only say what this press of a button would do, and with which app open.
    TryPress(String, &'static str),
    TryPlace(String),
    /// The last change of the remote's buttons taken back.
    UndoButtons,
    /// The pointer on Home works again.
    PointerOn,
    Board(Do),
    Inputs,
    Input(Input),
    /// Hold OK on an input.
    InputOptions(Input),
    PinMenu,
    /// Input app, its name, and whether it goes on Home.
    Pin(String, String, bool),
    /// "auto" or the port the HDMI card always opens.
    Fix(String),
    CardNames,
    CardName(String),
    /// Close this running app, or all of them.
    Close(Option<String>),
    Vpn(vpn::Do),
    Act(actions::Do),
    System,
    /// A line shown for a moment. The text is a key of `Words`.
    Tell(&'static str),
    Styles,
    SetStyle(String),
    RevertStyle,
    /// A toolbar action whose panel is not part of the native Home yet.
    Action(String),
}
#[derive(Debug, Clone, PartialEq)]
pub enum Effect {
    /// Read the apps and settings again. The answer goes to `Home::receive`.
    Load(u64),
    /// The service keeps newer settings of this Home. They go to `Home::adopt`.
    Renew,
    /// Ask the service what there is, among it guest screens it still protects.
    Greet,
    Launch(Destination),
    /// Keep these settings. Never sent anywhere by this module.
    Save(Box<Config>),
    /// Keep what this Home remembers for itself.
    Remember(Box<Memory>),
    /// The person chose between settings changed on both sides: these if true.
    Settle(bool),
    /// A request to the service. Its reply goes to `Home::answer` with the same token.
    Call {
        token: u64,
        call: Call,
    },
    /// Close the connection of this request.
    Cancel(u64),
    Action(String),
}
/// What to do with the reply to a request.
#[derive(Debug, Clone, PartialEq)]
pub enum Ask {
    Uninstall {
        id: String,
        name: String,
    },
    Start(String),
    Weather(&'static str),
    PowerOff,
    Switch,
    Quick,
    House,
    Remote(About),
    Vpn(vpn::About),
    /// For the panel with this number.
    System(u64),
    Running,
    Close,
    Inputs(Want),
    /// The named actions, and one of them carried out.
    Actions,
    Action(String),
    /// One pressed on a button of its own.
    Pressed(String),
    Phone,
    /// The earlier settings the service keeps, and one put back.
    Copies,
    Copy,
    /// For the page Status and copies, and what one of them would change.
    Health,
    Compare,
    Guest,
    GuestDismissed,
    GuestOff,
    /// What the widgets of the dashboard show.
    Widgets,
    /// Why Home was started, held open by the service (relaunch.rs).
    Wanted,
}
/// Why the inputs are read.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Want {
    Names,
    Card,
    List,
    Pins,
}
impl Ask {
    fn patience(&self) -> u64 {
        match self {
            Self::Phone => service::PHONE_MS,
            Self::Wanted => service::WANTED_MS,
            Self::Action(_) => service::ACTION_MS,
            Self::Health | Self::Compare => service::STATUS_MS,
            _ => service::ANSWER_MS,
        }
    }
}
#[derive(Debug, Clone, PartialEq)]
pub struct Button {
    pub label: String,
    pub icon: String,
    pub command: Command,
}

pub struct Home {
    pub words: Words,
    /// The apps' own icons, as far as they have arrived.
    pub icons: Icons,
    pub store: Store,
    pub startup: Startup,
    pub nav: Navigation,
    pub menu: Menu<Command>,
    pub find: Option<Finder>,
    pub remote: Remote,
    pub vpn: Vpn,
    pub(crate) actions: Vec<Named>,
    pub(crate) system: System,
    pub(crate) health: Health,
    pub(crate) listening: Listening,
    /// Whose settings these are, and what the service has of them (settings.rs).
    pub(crate) settings: Settings,
    /// The person's own picture behind the design, and those that could not be read.
    pub picture: Option<Arc<Picture>>,
    pub lost_pictures: Vec<String>,
    /// There is a Wi-Fi for guests, and it is on the screen.
    pub has_guest: bool,
    /// Something was chosen for the panel At home (helper/house.js).
    pub has_house: bool,
    /// The named actions, by id and name. None: this service does not say them.
    pub named: Option<Vec<(String, String)>>,
    /// What a newer version keeps beside the settings. It is carried along.
    pub(crate) extra: Extra,
    pub guest: Option<Guest>,
    /// Taken off the screen, but not yet drawn over.
    pub(crate) guests_gone: Vec<Option<String>>,
    /// The service may protect a guest screen that is gone: when to ask it, until it answers.
    pub(crate) guest_doubt: Option<u64>,
    /// The details of the dashboard while somebody looks.
    pub masks: Masks,
    /// Whether the service has the named actions. None until it said so.
    pub has_actions: Option<bool>,
    /// The service knows the dashboard, and it is open.
    pub has_board: bool,
    pub board: Option<Board>,
    /// What the service last said for the widgets.
    pub(crate) feeds: HashMap<Kind, Feed>,
    /// Earlier settings the service keeps.
    pub copies: usize,
    /// The app opened last, shown on its tile for a moment.
    pub opening: Option<(String, u64)>,
    pub memory: Memory,
    pub(crate) inputs_at: Option<u64>,
    /// OK went down on a row that does something else when held.
    row_held: Option<u64>,
    /// The open apps last read, as id and title.
    pub(crate) running: Vec<(String, String)>,
    /// What Home was started for, and when, while it is not in front yet.
    pub(crate) wanted: Option<(Value, u64)>,
    pub(crate) phone: bool,
    pub(crate) phone_retry: Option<u64>,
    /// The last use of the remote, the pointer or the phone.
    pub touched: u64,
    pub(crate) snapshot: Snapshot,
    /// What LG itself lists, for a start without the service.
    confirmed: Vec<App>,
    pub(crate) asked: Vec<(u64, u64, Ask)>,
    token: u64,
    /// The TV's date and time, set by the shell.
    pub local: Option<Local>,
    pub weather: Option<Weather>,
    pub(crate) weather_asked: Option<(&'static str, u64)>,
    pub(crate) save_note: Option<&'static str>,
    /// Why Home was empty at the last tick (help.rs).
    pub(crate) trouble: Option<Trouble>,
    pub(crate) toast: Option<(String, u64)>,
    /// The row that will be tried, and the one that is: `SetStyle` or `Easier`.
    preview: Option<(Command, u64)>,
    shown_preview: Option<Command>,
    /// Designs that could not be drawn.
    undrawable: Vec<String>,
    enter: Option<u64>,
    /// The buttons as they were last shown, for the focus to follow one.
    bar_was: Vec<Command>,
    pub(crate) effects: Vec<Effect>,
}

impl Home {
    pub fn new(display: Display, store: Store, words: Words) -> Self {
        let mut icons = Icons::default();
        for (id, t) in &display.icons {
            let size = (u32::from(t.width), u32::from(t.height));
            let picture = image::RgbaImage::from_raw(size.0, size.1, t.rgba.clone());
            icons.set(id, picture.map(|p| Art::new(id, p)));
        }
        let mut home = Self {
            words,
            icons,
            store,
            startup: Startup::cached(display),
            nav: Navigation::new(vec![0, 0]),
            menu: Menu::default(),
            find: None,
            remote: Remote::default(),
            vpn: Vpn::default(),
            actions: vec![],
            system: System::default(),
            health: Health::default(),
            listening: Listening::default(),
            settings: Settings::default(),
            picture: None,
            lost_pictures: vec![],
            has_guest: false,
            has_house: false,
            named: None,
            extra: Extra::new(),
            guest: None,
            guests_gone: vec![],
            guest_doubt: None,
            masks: Masks::default(),
            has_actions: None,
            has_board: false,
            board: None,
            feeds: HashMap::new(),
            copies: 0,
            opening: None,
            memory: Memory::default(),
            inputs_at: None,
            row_held: None,
            running: vec![],
            wanted: None,
            phone: false,
            phone_retry: None,
            touched: 0,
            snapshot: Snapshot::default(),
            confirmed: vec![],
            asked: vec![],
            bar_was: vec![],
            token: 0,
            local: None,
            weather: None,
            weather_asked: None,
            save_note: None,
            trouble: None,
            toast: None,
            preview: None,
            shown_preview: None,
            undrawable: vec![],
            enter: None,
            effects: vec![],
        };
        home.nav = Navigation::new(home.rows());
        home.bar_was = home.bar().into_iter().map(|b| b.command).collect();
        home
    }
    pub fn config(&self) -> &Config {
        &self.snapshot.config
    }
    pub fn snapshot(&self) -> &Snapshot {
        &self.snapshot
    }
    pub fn catalog(&self) -> &Catalog {
        &self.startup.display.catalog
    }
    /// The saved design, known before the service answers.
    pub fn adopt_theme(&mut self, theme: &Value) {
        self.snapshot.config.theme = theme.clone();
        self.rebuild();
    }
    pub fn take_effects(&mut self) -> Vec<Effect> {
        std::mem::take(&mut self.effects)
    }
    pub fn toast(&self) -> Option<&str> {
        self.toast.as_ref().map(|t| t.0.as_str())
    }
    /// A page is open that covers all of Home. A menu does not: Home stays behind it.
    pub fn covered(&self) -> bool {
        self.find.is_some() || self.remote.on || self.guest.is_some() || self.board.is_some()
    }
    /// The choice to draw: a design being tried, or the saved one.
    pub fn choice(&self) -> Choice {
        let choice = match &self.shown_preview {
            Some(Command::SetStyle(id)) => Choice {
                id: id.clone(),
                ..Choice::default()
            },
            _ => self.store.current(&self.config().theme),
        };
        match self.undrawable.contains(&choice.id) {
            true => self.store.current(&Value::Null),
            false => choice,
        }
    }
    /// The design in use cannot be drawn: from now on the usual one, until the next start.
    /// False when that is the one.
    pub fn give_up_design(&mut self, now: u64) -> bool {
        let id = self.choice().id;
        if id == DEFAULT {
            return false;
        }
        self.undrawable.push(id);
        self.rebuild();
        self.say(self.words.t("This style cannot be shown"), now);
        true
    }
    pub fn design(&self) -> Spec {
        self.store.design(&self.choice())
    }
    /// Ask for the apps and settings, at the start and on each return.
    pub fn load(&mut self, now: u64, resume: bool) {
        if let Some(seq) = self.startup.refresh(now, resume) {
            self.effects.push(Effect::Load(seq));
        }
    }
    /// The TV's language, from the service.
    pub fn speak(&mut self, tag: &str) -> bool {
        if tag.is_empty() || tag.len() > 40 || tag == self.memory.locale {
            return false;
        }
        self.memory.locale = tag.into();
        self.words = Words::new(tag);
        self.rebuild();
        true
    }
    /// The apps whose own icon is shown, the dock's first.
    pub fn wanted_picture(&self) -> Option<String> {
        let now = self.local.unwrap_or_else(Local::now);
        pictures::current(self.config(), now, &self.lost_pictures)
    }
    pub fn pictured(&self) -> Vec<String> {
        let all = self.catalog().dock.iter().chain(&self.catalog().grid);
        let own = |c: &&Card| c.glyph.is_empty() && !c.id.starts_with("__");
        all.filter(own).map(|c| c.id.clone()).collect()
    }
    /// The icon of an app has arrived, or could not be read.
    pub fn pictured_now(&mut self, id: &str, art: Option<Art>) {
        self.icons.set(id, art);
        self.keep_icons();
    }
    /// The dock's icons are kept for the first picture of the next start.
    fn keep_icons(&mut self) {
        let icons = &self.icons;
        let display = &mut self.startup.display;
        let dock = &display.catalog.dock;
        display
            .icons
            .retain(|id, _| dock.iter().any(|c| c.id == *id));
        for id in dock.iter().map(|c| &c.id) {
            let Some(art) = icons.get(id) else { continue };
            let (w, h) = art.picture.dimensions();
            debug_assert!(w <= SIDE && h <= SIDE);
            let kept = display.icons.get(id);
            if kept.is_some_and(|k| k.rgba == *art.picture.as_raw() && u32::from(k.width) == w) {
                continue;
            }
            let icon = Thumbnail {
                width: w as u8,
                height: h as u8,
                rgba: art.picture.as_raw().clone(),
            };
            display.icons.insert(id.clone(), icon);
        }
    }
    /// The apps LG lists, while the service has never answered. Only good to know that a
    /// remembered app is still there.
    pub fn installed(&mut self, apps: Vec<App>) {
        if !self.startup.ready && self.snapshot.apps.is_empty() {
            self.confirmed = apps;
        }
    }
    pub(crate) fn save_feedback(&mut self, message: &'static str, now: u64) -> bool {
        if self.save_note == Some(message) {
            return false;
        }
        self.save_note = Some(message);
        self.refresh_customise();
        self.refresh_health(now);
        let failed = "Could not save settings";
        if message == failed {
            self.say(self.words.t(failed), now);
        } else if self.toast() == Some(self.words.t(failed)) {
            self.toast = None;
        }
        true
    }
    pub(crate) fn unconfirmed(&mut self, id: &str, now: u64) {
        self.opening = None;
        let text = self
            .words
            .about("Could not confirm launch of", &self.title(id));
        self.say(text, now);
    }
    pub fn not_opened(&mut self, id: &str, now: u64) {
        self.opening = None;
        let text = self.words.about("Could not open", &self.title(id));
        self.say(text, now);
    }
    /// A fresh answer from the service, for the request `seq` of `startup`.
    pub fn receive(&mut self, seq: u64, now: u64, snapshot: Option<&Snapshot>) -> bool {
        // The focus is followed from what was on the screen, not from what has just arrived.
        let shown = self.catalog().clone();
        if !self.startup.complete(seq, now, snapshot) {
            return false;
        }
        self.startup.display.catalog = shown;
        if let Some(s) = snapshot {
            self.end_trial();
            let mine = std::mem::take(&mut self.snapshot.config);
            self.snapshot = s.clone();
            self.keep_mine(mine);
            self.follow_pins();
        }
        self.rebuild();
        if snapshot.is_some() {
            self.refresh_weather(now, false);
            if !self.nav.hidden {
                self.refresh_inputs(now);
            }
            self.first_look_at_vpn(now);
            self.phone_listen(self.snapshot.phone_remote, now);
        }
        true
    }
    pub(crate) fn ask(&mut self, call: Call, ask: Ask, now: u64) {
        self.token += 1;
        self.asked.push((self.token, now, ask));
        self.effects.push(Effect::Call {
            token: self.token,
            call,
        });
    }
    /// The service's reply, or None when it did not answer. Each token counts once.
    pub fn answer(&mut self, token: u64, reply: Option<&Value>, now: u64) -> bool {
        let Some(i) = self.asked.iter().position(|a| a.0 == token) else {
            return false;
        };
        let (_, sent, ask) = self.asked.remove(i);
        match ask {
            Ask::Uninstall { id, name } => self.uninstalled(&id, &name, service::done(reply), now),
            Ask::Weather(city) => self.got_weather(city, reply),
            // A failed reply is ambiguous. Never start the same app twice.
            Ask::Start(id) => {
                if reply.is_some_and(|r| r["returnValue"] == false || !r["error"].is_null()) {
                    self.not_opened(&id, now);
                } else if !service::done(reply) {
                    self.unconfirmed(&id, now);
                }
            }
            Ask::Switch => {
                if !service::done(reply) {
                    self.say(self.words.t("Switch is unavailable"), now);
                }
            }
            Ask::Quick => {
                if reply.is_none_or(|r| r["ok"] != true) {
                    self.say(self.words.t("Quick settings are not available"), now);
                }
            }
            Ask::House => {
                if reply.is_none_or(|r| r["ok"] != true) {
                    self.say(self.words.t("At home is not available"), now);
                }
            }
            Ask::Remote(about) => self.remote_answer(about, reply, now),
            Ask::Vpn(about) => self.vpn_answer(about, reply, now),
            Ask::Wanted => self.heard(reply, now),
            Ask::System(panel) => self.system_answer(panel, reply, now),
            Ask::Running => self.got_running(reply, now),
            Ask::Close => {
                if !service::done(reply) {
                    self.say(self.words.t("Could not close"), now);
                }
            }
            Ask::Inputs(want) => self.got_inputs(want, reply, now),
            Ask::Phone => self.phone_answer(reply, now),
            Ask::Copies => self.got_copies(reply, now),
            Ask::Guest => self.got_guest(reply, now),
            Ask::GuestDismissed => match reply {
                Some(b) => self.guest_is_off(now, b["view"].as_str()),
                None => self.doubt_guest(now),
            },
            Ask::GuestOff => {
                if reply.is_none_or(|r| r["ok"] != true) {
                    self.doubt_guest(now);
                }
            }
            Ask::Widgets => self.got_widgets(reply, sent, now),
            Ask::Actions => self.got_actions(reply),
            Ask::Action(id) => self.action_done(&id, reply, now),
            Ask::Pressed(id) => self.action_pressed(&id, reply, now),
            Ask::Copy => self.copy_back(reply, now),
            Ask::Health => self.health_answer(reply, sent, now),
            Ask::Compare => self.compared(reply, now),
            Ask::PowerOff => {
                // A TV going down may never answer.
                if reply.is_some_and(|r| !r["error"].is_null()) {
                    self.say(self.words.t("Could not power off"), now);
                }
            }
        }
        true
    }
    pub(crate) fn rebuild(&mut self) {
        let at = self.nav.focus;
        let target = self.target(at);
        self.dress_card();
        let limit = self.design().int("dock.count") as usize;
        // A cached dock stays until the first real inventory.
        if !self.snapshot.apps.is_empty() {
            self.startup.display.catalog = Catalog::build(&self.snapshot, limit, &self.words);
            let apps = &self.snapshot.apps;
            self.icons.retain(|id| apps.iter().any(|a| a.id == id));
            self.keep_icons();
        }
        // Without a cached dock the focus could only start on the toolbar. Whoever has used
        // that since then stays there.
        let (chosen, dock) = (self.nav.chosen(), !self.catalog().dock.is_empty());
        let first = at.row == 0 && self.nav.width(1) == 0 && dock && !chosen;
        self.nav.set_rows(self.rows());
        // A phone or the service can add or take away buttons at any time.
        let bar = self.bar().into_iter().map(|b| b.command).collect();
        let was = std::mem::replace(&mut self.bar_was, bar);
        let place = match &target {
            _ if first => Some(Position { row: 1, col: 0 }),
            Some(button) if at.row == 0 => Some(self.follow(button, at.col, &was)),
            // An app that left the dock opens the grid only for somebody who chose it.
            Some(Command::Open(id)) => self.position(id).filter(|p| p.row < 2 || chosen),
            _ => None,
        };
        if let Some(p) = place {
            self.nav.focus = p;
        }
        // OK is held on something that moved or went: it must not act on what is there now.
        if self.nav.focus != at || self.target(at) != target {
            self.nav.let_go();
        }
        self.refresh_find();
    }
    /// What OK does at this place, as it was last shown.
    fn target(&self, p: Position) -> Option<Command> {
        if p.row == 0 {
            return self.bar_was.get(p.col).cloned();
        }
        self.card_at(p).map(|c| Command::Open(c.id.clone()))
    }
    /// Where the button is that was at `col` of the toolbar `was`. When it is gone, the
    /// place after the nearest one before it that is still there.
    fn follow(&self, button: &Command, col: usize, was: &[Command]) -> Position {
        let place = |c: &Command| {
            let same = (0..self.bar_was.len()).filter(|&i| self.bar_was[i] == *c);
            same.min_by_key(|i| i.abs_diff(col)) // the same button can be there twice
        };
        let after = || was[..col].iter().rev().find_map(place).map_or(0, |i| i + 1);
        let col = place(button).unwrap_or_else(after);
        Position { row: 0, col }
    }
    fn columns(&self) -> usize {
        self.design().int("grid.cols") as usize
    }
    fn rows(&self) -> Vec<usize> {
        let catalog = self.catalog();
        let mut rows = vec![self.bar().len(), catalog.dock.len()];
        rows.extend(catalog.grid.chunks(self.columns()).map(<[_]>::len));
        rows
    }
    pub(crate) fn card_at(&self, p: Position) -> Option<&crate::catalog::Card> {
        match p.row {
            0 => None,
            1 => self.catalog().dock.get(p.col),
            r => self.catalog().grid.get((r - 2) * self.columns() + p.col),
        }
    }
    fn position(&self, id: &str) -> Option<Position> {
        let c = self.catalog();
        if let Some(col) = c.dock.iter().position(|c| c.id == id) {
            return Some(Position { row: 1, col });
        }
        let i = c.grid.iter().position(|c| c.id == id)?;
        let n = self.columns();
        Some(Position {
            row: 2 + i / n,
            col: i % n,
        })
    }
    pub(crate) fn say(&mut self, text: impl Into<String>, now: u64) {
        self.toast = Some((text.into(), now + TOAST_MS));
    }

    pub fn run(&mut self, command: Command, now: u64) {
        match command {
            Command::Nothing => (),
            Command::Open(id) if id == inputs::CARD => self.card(now),
            Command::Open(id) if id == "__live" => self.open_live(false, now),
            // It is on its way already. Another start could begin it anew.
            Command::Open(id) if self.opening.as_ref().is_some_and(|o| o.0 == id) => (),
            Command::Open(id) => {
                if let Some(port) = self.app(&id).and_then(|a| a.input).filter(|&n| n > 0) {
                    self.last_port(port);
                }
                let known = if self.snapshot.apps.is_empty() {
                    &self.confirmed
                } else {
                    &self.snapshot.apps
                };
                if let Some(target) = self.startup.destination(&id, known) {
                    self.effects.push(Effect::Launch(target));
                    self.opening = Some((id, now + OPENING_MS));
                } else if !self.startup.ready {
                    self.say(self.words.t("Helper not reachable, retrying..."), now);
                }
            }
            Command::Customise => self.customise(),
            Command::EasierMenu => self.easier_menu(),
            Command::Easier(change) => self.set_easier(change),
            Command::Options(id) => self.app_menu(&id),
            Command::Dock(ids) => self.set_dock(ids),
            Command::Replace(id) => self.replace_menu(&id),
            Command::Looks(id) => self.looks_menu(&id),
            Command::Look { id, icon, label } => self.set_look(id, icon, label),
            Command::Hide(id) => self.hide(id),
            Command::Unhide(id) => self.unhide(&id),
            Command::HiddenApps => self.hidden_menu(now),
            Command::AskUninstall(id) => self.ask_uninstall(&id),
            Command::Uninstall(id) => self.uninstall(&id, now),
            Command::Step(setting) => self.step(setting, now),
            Command::Places(weather) => self.places_menu(weather),
            Command::Place(id, weather) => self.set_place(id, weather, now),
            Command::Buttons => self.buttons_menu(),
            Command::NewButton => self.new_button_menu(),
            Command::ButtonApp => self.button_app_menu(),
            Command::AddButton(button) => self.add_button(button),
            Command::SwapButton { old, new } => self.swap_button(&old, new, now),
            Command::DropButton(button) => self.drop_button(&button, now),
            Command::Start(id, params) => self.start(&id, params, now),
            Command::Homes => self.homes_menu(),
            Command::Inputs => self.inputs_menu(now),
            Command::Input(d) => self.open_input(d, now),
            Command::InputOptions(d) => self.input_options(d),
            Command::PinMenu => self.pin_menu(now),
            Command::Pin(id, name, on) => self.pin(&id, &name, on, now),
            Command::Fix(port) => self.set_text("hdmi", &port),
            Command::CardNames => self.card_names(),
            Command::CardName(name) => self.set_card_name(name),
            Command::RemoteButtons => self.open_remote(now),
            Command::Teach(id) => self.teach(id, now),
            Command::RetargetMenu(code) => self.retarget_menu(code),
            Command::Retarget(code, id) => self.retarget(&code, &id, now),
            Command::GiveBack(code) => self.give_back(&code, now),
            Command::PressMenu(code, press) => self.press_menu(code, press),
            Command::Press(code, press, id) => self.set_press(&code, press, &id, now),
            Command::TryPress(code, press) => self.ask_try(Some((&code, press)), now),
            Command::TryPlace(place) => self.try_place(place, now),
            Command::UndoButtons => self.undo_buttons(now),
            Command::PointerOn => {
                self.set_text("pointer", "on");
                self.refresh_customise();
            }
            Command::Board(what) => self.run_board(what, now),
            Command::Vpn(what) => self.run_vpn(what, now),
            Command::System => self.open_system(now),
            Command::Health(what) => self.run_health(what, now),
            Command::Act(what) => self.run_action(what, now),
            Command::Close(id) => self.close_running(id, now),
            Command::PowerOff => {
                self.say(self.words.t("Powering off..."), now);
                self.ask(Call::power_off(), Ask::PowerOff, now);
            }
            Command::Order => self.edit(|c| {
                let alpha = c.sort.as_deref() == Some("alpha");
                c.sort = Some(if alpha { "usage" } else { "alpha" }.into());
            }),
            Command::AskReset => self.ask_reset(),
            Command::Reset => self.edit(options::reset),
            Command::Guest => self.ask_guest(now),
            Command::Clash => self.show_clash(),
            Command::Settle(mine) => self.settle_clash(mine),
            Command::Copies => self.ask(Call::get("/api/native/copies"), Ask::Copies, now),
            Command::AskCopy(id, when) => self.ask_copy(id, when),
            Command::Copy(id) => {
                let body = serde_json::json!({ "id": id });
                self.ask(Call::post("/api/native/copies", body), Ask::Copy, now);
            }
            Command::Tell(key) => self.say(self.words.t(key), now),
            Command::Styles => self.styles(),
            Command::SetStyle(id) => {
                self.end_preview();
                match self.store.choose(&self.config().theme, &id, None) {
                    Some(theme) => self.set_theme(theme),
                    None => self.say(self.words.t("Could not change the style"), now),
                }
            }
            Command::RevertStyle => {
                self.end_preview();
                if let Some(theme) = self.store.revert(&self.config().theme) {
                    self.set_theme(theme);
                }
            }
            Command::Action(name) => match name.as_str() {
                "lghome" => self.homes_menu(),
                "poweroff" => self.power_menu(),
                "inputs" => self.inputs_menu(now),
                "find" => self.show_find("", false, false, now),
                "switch" => self.open_switch(false, now),
                "quick" => self.open_quick(now),
                "house" => self.open_house(now),
                "dashboard" => self.run_board(Do::Open, now),
                "actions" => self.open_actions(now),
                "live" => self.open_live(false, now),
                "vpn" => self.run_vpn(vpn::Do::Button, now),
                _ => match name.strip_prefix(actions::BUTTON) {
                    Some(id) => self.run_action(actions::Do::Button(id.into()), now),
                    None => self.effects.push(Effect::Action(name)),
                },
            },
        }
    }
    pub(crate) fn start(&mut self, id: &str, params: Value, now: u64) {
        if id.starts_with("__") {
            self.run(Command::Open(id.into()), now);
        } else if !service::app_id(id) || id == NATIVE_ID {
            self.say(self.words.about("Could not open", id), now);
        } else if self.asked.iter().any(|a| a.2 == Ask::Start(id.into())) {
            // One press, one start.
        } else if self.startup.ready {
            // The service lifts its own blocks before a visit to LG Home.
            let call = Call::launch(id, params);
            self.ask(call, Ask::Start(id.into()), now);
        } else {
            self.effects
                .push(Effect::Launch(Destination::App(id.into())));
        }
    }
    /// Live TV reads its channels from the service, so it is never started without it.
    pub(crate) fn open_live(&mut self, guide: bool, now: u64) {
        let name = self.words.t("Live TV").to_owned();
        if !self.startup.ready {
            self.say(self.words.t("Helper not reachable, retrying..."), now);
        } else if self.config().live_on()
            && !self.asked.iter().any(|a| a.2 == Ask::Start(name.clone()))
        {
            let clock = self.config().extra.get("clock").cloned();
            let params = serde_json::json!({"live": true, "guide": guide, "clock": clock});
            self.ask(Call::launch(LIVE_ID, params), Ask::Start(name), now);
        }
    }
    /// The service starts it only if it is still there.
    pub(crate) fn start_checked(&mut self, id: String, now: u64) {
        self.ask(Call::launch_found(&id), Ask::Start(id), now);
    }
    pub(crate) fn open_switch(&mut self, from_find: bool, now: u64) {
        if !self.startup.ready {
            self.say(self.words.t("Helper not reachable, retrying..."), now);
        } else if self.asked.iter().any(|a| a.2 == Ask::Switch) {
            // One press, one overlay.
        } else if !self.snapshot.switch_available {
            self.say(self.words.t("Switch is unavailable"), now);
        } else {
            self.ask(Call::open_switch(from_find), Ask::Switch, now);
        }
    }
    pub(crate) fn remember(&mut self, change: impl FnOnce(&mut Memory)) {
        let before = self.memory.clone();
        change(&mut self.memory);
        if self.memory != before {
            self.effects
                .push(Effect::Remember(Box::new(self.memory.clone())));
        }
    }

    /// How long nobody has to touch anything before the idle screen.
    pub(crate) fn idle_delay(&self) -> Option<u64> {
        match self.text("idle") {
            "off" => None,
            "10" => Some(600_000),
            _ => Some(180_000),
        }
    }
    /// Find closes for the idle screen, as in Classic. A menu stays.
    fn find_ends(&self) -> Option<u64> {
        self.find.as_ref()?;
        Some(self.touched + self.idle_delay()?)
    }
    /// Open Find, or give an open one another text.
    pub fn show_find(&mut self, text: &str, launch: bool, from_switch: bool, now: u64) {
        let layout = self.memory.find_layout;
        self.touched = now;
        let mut find = self
            .find
            .take()
            .unwrap_or_else(|| Finder::new(layout, from_switch));
        find.open(text, &self.source());
        let first = find.focus().row == crate::finder::RESULTS;
        self.find = Some(find);
        if launch && first {
            self.find_key(Keycode::Return, Mod::NOMOD, now);
        }
    }
    fn source(&self) -> Source<'_> {
        Source {
            snapshot: &self.snapshot,
            inputs: &self.memory.inputs,
            words: &self.words,
        }
    }
    fn refresh_find(&mut self) {
        if let Some(mut find) = self.find.take() {
            find.refresh(&self.source());
            self.find = Some(find);
        }
    }
    /// A key for the open Find. False when it has no use there.
    pub(crate) fn find_key(&mut self, key: Keycode, mods: Mod, now: u64) -> bool {
        let Some(mut find) = self.find.take() else {
            return false;
        };
        let outcome = find.key(key, mods, now, &self.source());
        self.found(find, outcome, now)
    }
    fn found(&mut self, find: Finder, outcome: Outcome, now: u64) -> bool {
        match outcome {
            Outcome::Closed => {
                if find.from_switch {
                    self.open_switch(true, now);
                }
            }
            Outcome::Open(Entry { id, input, .. }) => {
                if let Some(port) = input {
                    self.last_port(port);
                }
                self.start_checked(id, now);
            }
            Outcome::Changed | Outcome::Ignored => {
                let layout = find.layout;
                self.find = Some(find);
                self.remember(|m| m.find_layout = layout);
                return outcome == Outcome::Changed;
            }
        }
        true
    }
    fn find_event(
        &mut self,
        e: &Event,
        now: u64,
        at: Option<Position>,
        ok: bool,
        repeated: bool,
    ) -> bool {
        match *e {
            Event::KeyDown {
                keycode: Some(key),
                keymod,
                repeat,
                ..
            } => !(ok && (repeat || repeated)) && self.find_key(key, keymod, now),
            Event::MouseWheel {
                x, y, direction, ..
            } if self.enter.is_none() => {
                let d = if y != 0 { y } else { -x };
                let down = (d > 0) == (direction == MouseWheelDirection::Flipped);
                let find = self.find.as_mut();
                d != 0 && find.is_some_and(|f| f.wheel(down, now))
            }
            Event::MouseMotion { .. } => {
                let find = self.find.as_mut().zip(at);
                find.is_some_and(|(f, at)| f.hover(at, now))
            }
            Event::MouseButtonDown {
                mouse_btn: MouseButton::Left,
                ..
            } => {
                let (Some(at), Some(mut find)) = (at, self.find.take()) else {
                    return false;
                };
                find.point(at);
                let outcome = find.activate(&self.source());
                self.found(find, outcome, now)
            }
            _ => false,
        }
    }
    /// OK is down on Home, so nothing else may act.
    pub(crate) fn pressed(&self) -> bool {
        self.nav.holding() || self.enter.is_some()
    }
    /// 1 to 9 and the colour keys open the dock's apps in order.
    fn open_nth(&mut self, n: usize, now: u64) -> bool {
        let Some(id) = self.dock_ids().into_iter().nth(n) else {
            return false;
        };
        self.nav.focus = Position { row: 1, col: n };
        self.run(Command::Open(id), now);
        true
    }
    fn set_theme(&mut self, theme: Value) {
        self.end_trial();
        if theme != self.snapshot.config.theme {
            let before = self.snapshot.config.clone();
            self.snapshot.config.theme = theme;
            self.save(before);
        }
    }
    /// Every usable design. Moving through the list shows it behind the menu, OK keeps
    /// it and Back returns to the saved one.
    fn styles(&mut self) {
        let current = self.choice().id;
        let mut items: Vec<_> = self
            .store
            .list()
            .iter()
            .map(|s| {
                Item::new(s.name.clone(), Command::SetStyle(s.id.clone())).tick(s.id == current)
            })
            .collect();
        let index = self
            .store
            .list()
            .iter()
            .position(|s| s.id == current)
            .unwrap_or(0);
        if let Some(previous) = self.store.previous(&self.config().theme) {
            let name = self.store.design(&previous).name;
            items.push(Item::new(name, Command::RevertStyle).icon("restore"));
        }
        let mut page = Page::new(self.words.t("Style"), items);
        page.index = index;
        page.side = true;
        self.menu.open(page);
    }

    /// OK on the focused row.
    pub fn pick(&mut self, now: u64) {
        let depth = self.menu.depth();
        let Some(item) = self.menu.focused().cloned() else {
            return;
        };
        let Some(command) = item.command else {
            return;
        };
        self.run(command, now);
        if self.menu.depth() == depth && !item.stay {
            self.menu.close();
        }
    }
    pub fn back(&mut self) {
        self.row_held = None;
        self.menu.back();
        self.end_preview();
    }
    fn moved(&mut self, now: u64) {
        let Some(page) = self.menu.page().filter(|p| p.side) else {
            return;
        };
        if let Some(command @ (Command::SetStyle(_) | Command::Easier(_))) =
            page.items.get(page.index).and_then(|i| i.command.as_ref())
        {
            self.preview = Some((command.clone(), now + PREVIEW_MS));
        }
    }
    pub(crate) fn previewed(&self) -> Option<&Command> {
        self.shown_preview.as_ref()
    }
    pub(crate) fn end_preview(&mut self) {
        self.preview = None;
        self.shown_preview = None;
    }
    /// Milliseconds until `tick` has something to do.
    pub fn wait_ms(&self, now: u64) -> u32 {
        let due = |t: u64| t.saturating_sub(now).min(2000) as u32;
        [
            self.toast.as_ref().map(|t| due(t.1)),
            self.preview.as_ref().map(|p| due(p.1)),
            self.asked.iter().map(|a| due(a.1 + a.2.patience())).min(),
            self.phone_retry.map(due),
            self.settings.trial_ends().map(due),
            self.guest.as_ref().map(|g| due(g.until)),
            self.guest_doubt.filter(|_| !self.nav.hidden).map(due),
            self.opening.as_ref().map(|o| due(o.1)),
            self.row_held.map(|t| due(t + HOLD_MS)),
            self.board_due().map(due),
            self.next_expiry().map(due),
            self.find_ends().filter(|_| !self.nav.hidden).map(due),
            self.remote.due().filter(|_| !self.nav.hidden).map(due),
            self.vpn_due().map(due),
            self.system_due().map(due),
            self.health_due().map(due),
            self.listening.due().filter(|_| !self.nav.hidden).map(due),
            self.startup.due().filter(|_| !self.nav.hidden).map(due),
        ]
        .into_iter()
        .flatten()
        .fold(self.nav.wait_ms(now), u32::min)
    }
    /// A press that something else opened over is not held any more: it would be due for
    /// as long as that is open, and act on what is below it afterwards.
    fn let_go(&mut self) {
        let menu = self.menu.depth() > 0;
        if menu || self.remote.on || self.board.is_some() {
            self.nav.let_go();
        }
        if let Some(board) = self.board.as_mut().filter(|_| menu) {
            board.let_go();
        }
    }
    pub fn tick(&mut self, now: u64) -> bool {
        let mut changed = false;
        if self.toast.as_ref().is_some_and(|t| now >= t.1) {
            self.toast = None;
            changed = true;
        }
        if self.guest.as_ref().is_some_and(|g| now >= g.until) {
            changed |= self.close_guest();
        }
        if !self.nav.hidden && self.guest_doubt.is_some_and(|t| now >= t) {
            self.doubt_guest(now);
            self.effects.push(Effect::Greet);
        }
        if self.settings.trial_ends().is_some_and(|t| now >= t) {
            changed |= self.end_trial();
        }
        if self.opening.as_ref().is_some_and(|o| now >= o.1) {
            self.opening = None;
            changed = true;
        }
        if !self.nav.hidden && self.startup.ready {
            self.refresh_weather(now, false);
        }
        self.phone_tick(now);
        self.vpn_tick(now);
        self.system_tick(now);
        self.health_tick(now);
        self.listen_tick(now);
        changed |= self.masks_tick(now);
        changed |= self.clash_tick();
        if !self.nav.hidden
            && let Some(seq) = self.startup.poll(now)
        {
            self.effects.push(Effect::Load(seq));
        }
        changed |= self.help_tick();
        changed |= self.remote_tick(now);
        self.let_go();
        changed |= self.expire_widgets(now);
        changed |= self.board_tick(now);
        if self.find_ends().is_some_and(|t| now >= t) {
            self.find = None;
            changed = true;
        }
        if self.row_held.is_some_and(|t| now >= t + HOLD_MS) {
            self.row_held = None;
            if let Some(command) = self.menu.focused().and_then(|i| i.hold.clone()) {
                self.run(command, now);
                changed = true;
            }
        }
        while let Some(&(token, ..)) = self.asked.iter().find(|a| now >= a.1 + a.2.patience()) {
            self.effects.push(Effect::Cancel(token));
            changed |= self.answer(token, None, now);
        }
        if self.preview.as_ref().is_some_and(|p| now >= p.1) {
            self.shown_preview = self.preview.take().map(|p| p.0);
            changed = true;
        }
        self.let_go(); // this tick can have opened something
        if let Some(action) = self.nav.tick(now) {
            changed |= self.act(action, now);
        }
        changed
    }
    fn act(&mut self, action: Action, now: u64) -> bool {
        match action {
            Action::Redraw => true,
            Action::Back => {
                if !(self.design().grid_folds() && self.nav.close_grid()) {
                    self.running_menu(now);
                }
                true
            }
            Action::Activate(p) => {
                let command = if p.row == 0 {
                    self.bar().get(p.col).map(|b| b.command.clone())
                } else {
                    self.card_at(p).map(|c| Command::Open(c.id.clone()))
                };
                self.run(command.unwrap_or(Command::Nothing), now);
                true
            }
            Action::Options(p) => {
                if !self.startup.ready {
                    self.say(self.words.t("Helper not reachable, retrying..."), now);
                } else if let Some(id) = self.card_at(p).map(|c| c.id.clone()) {
                    self.run(Command::Options(id), now);
                } else {
                    return p.row == 0 && self.button_menu(p.col);
                }
                true
            }
        }
    }
    /// `at` is what the pointer is over on Home or in Find, `row` in the menu.
    pub fn event(
        &mut self,
        e: &Event,
        now: u64,
        at: Option<Position>,
        row: Option<usize>,
    ) -> Decision {
        let was_hidden = self.nav.hidden;
        let decision = lifecycle::route(&mut self.nav, e, now);
        if self.nav.hidden {
            if !was_hidden {
                self.end_trial();
                self.stop_try(now);
                self.close_guest();
                // A design being tried is not kept, and its list closes with it.
                if self.menu.page().is_some_and(|p| p.side) {
                    self.menu.close();
                }
                self.menu.leave();
                self.enter = None;
                self.row_held = None;
                self.opening = None;
                self.end_preview();
                self.find = None;
                self.close_board();
                self.phone_listen(false, now);
                self.stop_listening();
                // A stale input reply must not open an HDMI port after resume.
                // Keep writes and multi-step actions running across focus changes.
                self.asked.retain(|(token, _, ask)| {
                    if matches!(ask, Ask::Inputs(_)) {
                        self.effects.push(Effect::Cancel(*token));
                        self.inputs_at = None;
                        return false;
                    }
                    true
                });
            }
            return decision;
        }
        if matches!(
            e,
            Event::KeyDown { .. }
                | Event::MouseWheel { .. }
                | Event::MouseMotion { .. }
                | Event::MouseButtonDown { .. }
        ) {
            self.touched = now;
        }
        if was_hidden {
            self.load(now, true);
            self.look_at_vpn(now);
            self.resumed(now);
            self.listen_again(now);
        }
        // The first button belongs to the preview, not to what it covers.
        if matches!(e, Event::KeyDown { .. } | Event::MouseButtonDown { .. }) && self.end_trial() {
            self.enter = None;
            return Decision::Redraw;
        }
        let home_key = matches!(
            e,
            Event::KeyDown {
                keycode: Some(Keycode::AcHome | Keycode::Home),
                repeat: false,
                ..
            }
        );
        if home_key && self.close_guest() {
            return Decision::Redraw;
        }
        if home_key && self.menu.depth() > 0 {
            self.menu.close();
            self.back();
            return Decision::Redraw;
        }
        // While a button is taught, Home only brings the person back to see the result.
        if home_key && self.remote.on {
            if self.remote.mode != Mode::Teach {
                self.close_remote(now);
            }
            return Decision::Redraw;
        }
        if home_key && self.find.take().is_some() {
            return Decision::Redraw;
        }
        if home_key && self.close_board() {
            return Decision::Redraw;
        }
        if decision != Decision::Pass {
            return decision;
        }
        let ok = matches!(
            e,
            Event::KeyDown {
                keycode: Some(Keycode::Return | Keycode::KpEnter),
                ..
            }
        );
        let repeated = ok
            && self
                .enter
                .is_some_and(|t| now.saturating_sub(t) < REPEAT_MS);
        if ok {
            self.enter = Some(now);
        } else if matches!(
            e,
            Event::KeyUp {
                keycode: Some(Keycode::Return | Keycode::KpEnter),
                ..
            }
        ) {
            self.enter = None;
        }
        let changed = if self.guest.is_some() {
            self.guest_event(e, repeated)
        } else if self.menu.depth() > 0 {
            self.menu_event(e, now, row, repeated)
        } else if self.remote.on {
            self.remote_event(e, now, at, repeated)
        } else if self.find.is_some() {
            self.find_event(e, now, at, ok, repeated)
        } else if self.board.is_some() {
            self.board_event(e, now, at.map(|p| p.col), repeated)
        } else if repeated {
            false
        } else if let Event::KeyDown {
            keycode: Some(Keycode::Num0 | Keycode::Kp0),
            ..
        } = e
        {
            self.zero(now)
        } else if let Event::KeyDown {
            keycode: Some(key),
            repeat,
            ..
        } = e
            && let Some(n) = dock_key(*key)
        {
            !repeat && self.open_nth(n, now)
        } else {
            let held = self.nav.held();
            let acted = match self.nav.event(e, now, |_, _| at) {
                Some(action) => self.act(action, now),
                None => false,
            };
            // A pressed tile shows it.
            acted || held != self.nav.held()
        };
        if changed {
            Decision::Redraw
        } else {
            Decision::Ignore
        }
    }
    fn menu_event(&mut self, e: &Event, now: u64, row: Option<usize>, repeated: bool) -> bool {
        let moved = match *e {
            Event::KeyDown {
                keycode: Some(key),
                repeat,
                ..
            } => match key {
                Keycode::Up | Keycode::Down if self.row_held.is_some() => false,
                Keycode::Up => self.menu.step(false),
                Keycode::Down => self.menu.step(true),
                Keycode::Return | Keycode::KpEnter if !repeat && !repeated => {
                    if self.menu.focused().is_some_and(|i| i.hold.is_some()) {
                        self.row_held = Some(now);
                        return false;
                    }
                    self.pick(now);
                    return true;
                }
                Keycode::Backspace | Keycode::AcBack | Keycode::Escape if !repeat => {
                    self.back();
                    return true;
                }
                _ => return false,
            },
            Event::KeyUp {
                keycode: Some(Keycode::Return | Keycode::KpEnter),
                ..
            }
            | Event::MouseButtonUp {
                mouse_btn: MouseButton::Left,
                ..
            } => {
                let picked = self.row_held.take().is_some();
                if picked {
                    self.pick(now);
                }
                return picked;
            }
            Event::MouseWheel { .. } | Event::MouseMotion { .. } if self.row_held.is_some() => {
                return false;
            }
            Event::MouseWheel { y, direction, .. } if y != 0 => self
                .menu
                .step((y > 0) == (direction == MouseWheelDirection::Flipped)),
            Event::MouseMotion { .. } => row.is_some_and(|r| self.menu.select(r)),
            Event::MouseButtonDown {
                mouse_btn: MouseButton::Left,
                ..
            } => {
                let Some(r) = row else { return false };
                self.menu.select(r);
                if self.menu.focused().is_some_and(|i| i.hold.is_some()) {
                    self.row_held = Some(now);
                } else {
                    self.pick(now);
                }
                return true;
            }
            _ => return false,
        };
        if moved {
            self.moved(now);
        }
        moved
    }
}

/// The place in the dock of a number or colour key. LG's red, green, yellow and
/// blue arrive as F1 to F4 (lifecycle.rs).
fn dock_key(key: Keycode) -> Option<usize> {
    use Keycode as K;
    [
        [K::Num1, K::Kp1, K::F1],
        [K::Num2, K::Kp2, K::F2],
        [K::Num3, K::Kp3, K::F3],
        [K::Num4, K::Kp4, K::F4],
        [K::Num5, K::Kp5, K::Num5],
        [K::Num6, K::Kp6, K::Num6],
        [K::Num7, K::Kp7, K::Num7],
        [K::Num8, K::Kp8, K::Num8],
        [K::Num9, K::Kp9, K::Num9],
    ]
    .iter()
    .position(|keys| keys.contains(&key))
}
