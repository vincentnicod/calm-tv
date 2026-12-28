//! The Customise menu and the settings behind its rows, power off, and visits to
//! another Home (customizeMenu, idleItem, nightItem, placeMenu, weatherItem,
//! powerOffMenu and lgHomeMenu in app/src/js).
use crate::{
    clash,
    clock::{self, CITIES, Local, Weather},
    dashboard::{self, Do},
    health,
    home::{Ask, Command, Effect, Home},
    menu::{Item, Page},
    options, pictures,
    service::Call,
    toolbar,
};
use serde_json::Value;

/// The list of settings, to write it again while it is open.
const MARK: &str = "customise";
const WEATHER_MS: u64 = 10 * 60_000;
/// Every other Home that can be visited: name and app.
pub(crate) const HOMES: [(&str, &str); 3] = [
    ("LG Home", "com.webos.app.home"),
    ("Luma", "com.ecklf.luma"),
    ("Home Chooser", "org.webosbrew.homechooser"),
];

/// A setting that steps to its next value on OK.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Setting {
    Idle,
    Night,
    Weather,
    Clock,
    Pictures,
}

/// What a service offers besides the apps, as it says itself (helper/native.js).
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Offers {
    pub board: bool,
    pub actions: bool,
    /// There is a Wi-Fi for guests.
    pub guest: bool,
    pub house: bool,
    /// Earlier settings it keeps.
    pub copies: usize,
    /// It waits for Home to hide private details before a picture of the screen.
    pub masks: bool,
}

impl Home {
    pub(crate) fn text(&self, key: &str) -> &str {
        let extra = &self.config().extra;
        extra.get(key).and_then(Value::as_str).unwrap_or("")
    }
    pub(crate) fn set_text(&mut self, key: &str, value: &str) {
        self.edit(|c| {
            c.extra.insert(key.into(), value.into());
        });
    }
    fn customise_items(&self) -> Vec<Item<Command>> {
        let w = self.words;
        let place = clock::place_id(self.config());
        let on = |on: bool| w.t(if on { "Enabled" } else { "Disabled" });
        let night = if self.text("night") == "off" {
            w.t("Disabled")
        } else if place.is_some() {
            w.t("22:00 to sunrise")
        } else {
            "22:00–6:00"
        };
        let idle = w.t(match self.text("idle") {
            "off" => "Disabled",
            "10" => "after 10 min",
            _ => "after 3 min",
        });
        let city = match place {
            None => w.t("None (fixed hours)").to_owned(),
            Some(c) => {
                let sun = self.local.and_then(|l| clock::sun_today(self.config(), l));
                let sun = sun.map(|(rise, set)| format!(" · ☀ {rise}–{set}"));
                format!("{}{}", w.t(c.name), sun.unwrap_or_default())
            }
        };
        let hours = w.t(match self.text("clock") {
            "24" => "24-hour",
            "12" => "12-hour",
            _ => "Automatic",
        });
        let row = |label: &str, command| Item::new(w.t(label), command);
        let mut rows = vec![
            row("Style", Command::Styles)
                .detail(self.design().name)
                .stay(),
            row("Remote buttons", Command::RemoteButtons).stay(),
            row("Home", Command::Homes)
                .detail("LG Home · Luma · Home Chooser")
                .stay(),
            row("Inputs on Home", Command::PinMenu).stay(),
            self.vpn_item(),
            row("Idle screen", Command::Step(Setting::Idle))
                .detail(idle)
                .stay(),
            row("Night mode", Command::Step(Setting::Night))
                .detail(night)
                .stay(),
            row("City", Command::Places(false)).detail(city).stay(),
            self.easier_item(),
            row("Weather", Command::Step(Setting::Weather))
                .detail(on(clock::city(self.text("weather")).is_some()))
                .stay(),
            Item::new(
                "Dock",
                Command::Tell("Hold OK on any app to change the dock"),
            )
            .detail(w.t("hold OK on an app"))
            .stay(),
            row("Top buttons", Command::Buttons).stay(),
            row("Hidden apps", Command::HiddenApps).stay(),
            row("App order", Command::Order).detail(options::order_name(self.config(), &w)),
            row("Clock", Command::Step(Setting::Clock)).detail(hours),
            row("Status and copies", Command::Health(health::Do::Open)).stay(),
            row("Reset customisation", Command::AskReset).stay(),
        ];
        // Only when some were sent from a paired device (helper/gallery.js).
        if pictures::chosen(self.config()) {
            let item = row("Own pictures", Command::Step(Setting::Pictures));
            rows.insert(1, item.detail(on(pictures::on(self.config()))).stay());
        }
        // Only while it is off: a button of the remote or a paired device did that.
        if !self.pointer() {
            let item = row("Pointer on Home", Command::PointerOn).detail(w.t("Off"));
            rows.insert(rows.len() - 1, item.stay());
        }
        // Only with a service that knows it. The button above the dock opens it.
        if self.has_board {
            let item = row("Dashboard", Command::Board(Do::Menu));
            let item = item.detail(on(dashboard::on(self.config())));
            rows.insert(rows.len() - 1, item.stay());
        }
        // Only when somebody set it up on a paired device (helper/guest.js).
        if self.has_guest {
            rows.insert(rows.len() - 1, row("Guest Wi-Fi", Command::Guest).stay());
        }
        // Until somebody has chosen between them.
        if self.clash().is_some() {
            rows.insert(0, row(clash::TITLE, Command::Clash).stay());
        }
        // Only when a paired device changed something (helper/backup.js).
        if self.copies > 0 {
            let item = row("Earlier settings", Command::Copies).stay();
            rows.insert(rows.len() - 1, item);
        }
        // Keep the focus and order of the controls. A failed edit is also announced immediately.
        if let Some(status) = self.save_note {
            rows.push(Item::note(w.t(status)));
        }
        rows
    }
    /// When a copy was made, as the list of them says it. In milliseconds.
    pub(crate) fn day_and_time(&self, at: i64) -> (String, String) {
        let (w, l) = (self.words, Local::at(at / 1000));
        if at <= 0 {
            return (w.t("unknown").into(), String::new());
        }
        let day = (l.epoch + i64::from(l.offset)).rem_euclid(86_400);
        let time = w.time(day / 3600, day / 60 % 60, self.text("clock"));
        (w.date(l.weekday, l.date, l.month), time)
    }
    /// The settings the service kept before a paired device changed them, newest first.
    pub(crate) fn got_copies(&mut self, reply: Option<&Value>, now: u64) {
        let list = reply.and_then(|r| r["copies"].as_array());
        let Some(list) = list.filter(|l| !l.is_empty()) else {
            return self.say(self.words.t("Could not read the earlier settings"), now);
        };
        if self.nav.hidden || self.menu.page().is_none_or(|p| p.side) {
            return;
        }
        let w = self.words;
        let row = |c: &Value| {
            let (day, time) = self.day_and_time(c["at"].as_i64()?);
            let id = c["id"].as_str()?.to_owned();
            let when = [day.as_str(), &time].join(" · ");
            let ask = Command::AskCopy(id, when.trim_end_matches(" · ").into());
            Some(Item::new(day, ask).detail(time).stay())
        };
        let page = Page::new(
            w.t("Earlier settings"),
            list.iter().filter_map(row).collect(),
        );
        self.menu.open(page);
    }
    pub(crate) fn ask_copy(&mut self, id: String, when: String) {
        let w = self.words;
        // Cancel comes first, so a second OK does nothing harmful.
        let rows = vec![
            Item::new(w.t("Cancel"), Command::Nothing),
            Item::new(w.t("Yes, go back"), Command::Copy(id)).detail(when),
            Item::note(w.t("Your current settings are kept as a copy")),
        ];
        let title = w.t("Go back to these settings?");
        self.menu.open(Page::new(title, rows));
    }
    /// A held key ends on this row, so it asks first.
    pub(crate) fn ask_reset(&mut self) {
        let w = self.words;
        let mut rows = vec![
            Item::new(w.t("Cancel"), Command::Nothing),
            Item::new(w.t("Yes, reset"), Command::Reset),
        ];
        // What `options::reset` takes away, and what people might fear for.
        rows.extend(
            [
                "Dock, hidden apps, names, order and top buttons are reset",
                "So are the chosen input, clock, idle screen, night mode, weather and city",
                "The style and the remote buttons stay",
            ]
            .map(|text| Item::note(w.t(text))),
        );
        self.menu.open(Page::new(w.t("Reset customisation?"), rows));
    }
    /// The service puts one back. It is taken over like any newer profile.
    pub(crate) fn copy_back(&mut self, reply: Option<&Value>, now: u64) {
        if reply.is_some_and(|r| r["ok"] == true) {
            self.effects.push(Effect::Renew);
            self.say(self.words.t("Earlier settings are back"), now);
        } else {
            self.say(self.words.t("Could not read the earlier settings"), now);
        }
    }
    /// What the service said that it offers. True when something is new or gone. The
    /// settings and their revision have nothing to do with it.
    pub(crate) fn offered(&mut self, now: Offers) -> bool {
        let before = Offers {
            board: self.has_board,
            actions: self.has_actions == Some(true),
            guest: self.has_guest,
            house: self.has_house,
            copies: self.copies,
            masks: self.masks.able,
        };
        self.has_actions = Some(now.actions);
        if now == before {
            return false;
        }
        self.has_board = now.board;
        if !now.board {
            self.close_board();
        }
        self.has_guest = now.guest;
        self.has_house = now.house;
        self.copies = now.copies;
        self.masks.able = now.masks;
        if !now.guest {
            self.close_guest();
        }
        self.refresh_lists();
        true
    }
    pub(crate) fn customise(&mut self) {
        if !self.startup.ready {
            // Without the service a way to another Home still works.
            return self.homes_menu();
        }
        let page = Page::new(self.words.t("Customise"), self.customise_items());
        self.menu.open(page.mark(MARK));
    }
    /// The same row stays in focus after its value changed.
    pub(crate) fn refresh_customise(&mut self) {
        let items = self.customise_items();
        for page in self.menu.marked(MARK) {
            // The status has no command. Keep it selected when an acknowledgement
            // arrives, otherwise focus could move to the reset control above it.
            let on_status = page
                .items
                .get(page.index)
                .is_some_and(|i| i.command.is_none());
            page.renew(items.clone());
            if on_status && page.items.last().is_some_and(|i| i.command.is_none()) {
                page.index = page.items.len() - 1;
            }
        }
    }
    /// The lists that show what the service offers.
    pub(crate) fn refresh_lists(&mut self) {
        self.refresh_customise();
        let items = self.new_button_items();
        for page in self.menu.marked(toolbar::MARK) {
            page.renew(items.clone());
        }
    }
    /// Home listens to the pointer and the wheel unless they were turned off.
    pub fn pointer(&self) -> bool {
        self.text("pointer") != "off"
    }
    pub(crate) fn step(&mut self, setting: Setting, now: u64) {
        let next = |now: &str, table: &[(&str, &'static str)], other: &'static str| {
            table.iter().find(|t| t.0 == now).map_or(other, |t| t.1)
        };
        match setting {
            Setting::Pictures => {
                let on = !pictures::on(self.config());
                self.edit(|c| {
                    if let Some(p) = c.extra.get_mut("pictures") {
                        p["on"] = on.into();
                    }
                });
            }
            Setting::Idle => {
                let v = next(self.text("idle"), &[("off", "3"), ("10", "off")], "10");
                self.set_text("idle", v);
            }
            Setting::Night => {
                let v = next(self.text("night"), &[("off", "on")], "off");
                self.set_text("night", v);
            }
            Setting::Clock => {
                let v = next(self.text("clock"), &[("24", "12"), ("12", "auto")], "24");
                self.set_text("clock", v);
                return;
            }
            Setting::Weather => {
                let v = if clock::city(self.text("weather")).is_some() {
                    "off"
                } else if let Some(c) = clock::place_id(self.config()) {
                    c.id
                } else {
                    return self.places_menu(true);
                };
                self.set_text("weather", v);
                self.refresh_weather(now, true);
            }
        }
        self.refresh_customise();
    }
    /// `weather`: the city is asked for because the weather is being switched on.
    pub(crate) fn places_menu(&mut self, weather: bool) {
        let w = self.words;
        let chosen = clock::place_id(self.config());
        let mut items = vec![
            Item::new(
                w.t("None (fixed hours)"),
                Command::Place("none".into(), false),
            )
            .tick(chosen.is_none()),
        ];
        items.extend(CITIES.iter().map(|c| {
            Item::new(w.t(c.name), Command::Place(c.id.into(), weather))
                .tick(chosen.is_some_and(|x| x.id == c.id))
        }));
        self.menu.open(Page::new(w.t("Which city?"), items));
    }
    pub(crate) fn set_place(&mut self, id: String, weather: bool, now: u64) {
        let known = clock::city(&id).is_some();
        let follow = known && (weather || clock::city(self.text("weather")).is_some());
        self.edit(|c| {
            if follow {
                c.extra.insert("weather".into(), id.clone().into());
            }
            c.extra.insert("place".into(), id.into());
        });
        if known {
            self.refresh_weather(now, true);
        }
    }

    /// The weather of the chosen city, at most every ten minutes also when offline.
    pub(crate) fn refresh_weather(&mut self, now: u64, force: bool) {
        let Some(c) = clock::city(self.text("weather")) else {
            self.weather = None;
            self.weather_asked = None;
            return;
        };
        let fresh = |(id, at): &(&str, u64)| *id == c.id && now.saturating_sub(*at) < WEATHER_MS;
        if !force && self.weather_asked.as_ref().is_some_and(fresh) {
            return;
        }
        self.weather_asked = Some((c.id, now));
        let call = Call::get(format!("/api/weather?city={}", c.id));
        self.ask(call, Ask::Weather(c.id), now);
    }
    pub(crate) fn got_weather(&mut self, city: &str, reply: Option<&Value>) {
        if self.text("weather") != city {
            return;
        }
        // No answer keeps the last reading. An answer without a temperature clears it.
        if let Some(reply) = reply {
            self.weather = serde_json::from_value::<Weather>(reply.clone())
                .ok()
                .filter(|w| w.city == city);
        }
    }

    pub(crate) fn power_menu(&mut self) {
        let w = self.words;
        self.menu.open(Page::new(
            w.t("Power off completely?"),
            vec![
                Item::new(w.t("Cancel"), Command::Nothing),
                Item::new(w.t("Yes, power off"), Command::PowerOff)
                    .detail(w.t("The next start is slower, and Wake-on-LAN will not wake the TV.")),
            ],
        ));
    }
    /// LG Home, Luma and the chooser are opened as apps. Which Home the TV starts
    /// with is only changed inside Home Chooser, by the person using it.
    pub(crate) fn homes_menu(&mut self) {
        let w = self.words;
        let open =
            |(label, id): (&str, &str)| Item::new(label, Command::Start(id.into(), Value::Null));
        let mut rows: Vec<_> = HOMES.into_iter().map(open).collect();
        rows[0].detail = w.t("for now, without a restart").into();
        // Customise leads here while the service is away. That is when somebody wants to know.
        if !self.startup.ready {
            let status = Command::Health(health::Do::Open);
            rows.push(Item::new(w.t("Status and copies"), status).stay());
        }
        self.menu.open(Page::new(w.t("Home"), rows));
    }
}
