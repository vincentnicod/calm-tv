//! What each widget of the dashboard says. Only words and numbers, drawn by
//! dashboard_view.rs in whatever size the widget has.
use crate::{
    clock::{self, Local},
    dashboard::{self, Do, Kind},
    home::{Ask, Command, Effect, Home},
    service::Call,
    system, vpn,
};
use serde_json::Value;

/// After a reply that did not come.
const RETRY_MS: u64 = 15_000;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Tone {
    #[default]
    Plain,
    Up,
    Down,
    /// Less important than the row above it.
    Quiet,
}
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Row {
    pub left: String,
    pub right: String,
    /// What is on the right in fewer letters, for when it has no room. Empty for most.
    pub less: String,
    pub tone: Tone,
    /// A bar in the place of what is on the left (masks.rs).
    pub hidden: bool,
    /// A small chart before what is on the right, in percent.
    pub line: Vec<f32>,
}
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Body {
    pub label: String,
    /// The one thing to read from across the room.
    pub big: String,
    pub sub: String,
    pub rows: Vec<Row>,
    /// A chart in percent, and whether it ends up or down.
    pub line: Vec<f32>,
    pub tone: Tone,
    /// Bars in the place of the big text and the chart (masks.rs).
    pub hidden: bool,
    /// Where it comes from, how old it is, or what is missing.
    pub foot: String,
}

/// What the service has for a widget (helper/widgets.js).
#[derive(Debug, Clone, PartialEq)]
pub enum Feed {
    /// Its first data is on its way.
    Loading,
    /// It has to be set up first.
    Missing,
    Failed,
    Data {
        data: Value,
        /// Seconds since 1970.
        at: i64,
        stale: bool,
        expires: Option<u64>,
    },
}
impl Feed {
    fn read(v: &Value, expires: Option<u64>) -> Option<Self> {
        Some(if v["missing"] == true {
            Self::Missing
        } else if v["loading"] == true {
            Self::Loading
        } else if v["error"] == true {
            Self::Failed
        } else {
            Self::Data {
                data: v.get("data").filter(|d| d.is_object())?.clone(),
                at: v["at"].as_i64()? / 1000,
                stale: v["stale"] == true,
                expires,
            }
        })
    }
}

impl Kind {
    // Match widgetsources.js. Only the forecast has a public offline copy.
    pub(crate) fn private(self) -> bool {
        self.fed() && self != Self::Forecast
    }
}

impl Home {
    pub(crate) fn invalidate_widgets(&mut self) {
        // A new question gets a different token, even if the same widget is
        // removed and immediately added back with another source.
        let mut asked = false;
        self.asked.retain(|(token, _, ask)| {
            if *ask != Ask::Widgets {
                return true;
            }
            self.effects.push(Effect::Cancel(*token));
            asked = true;
            false
        });
        if asked {
            self.gave_up_widgets();
        }
        self.feeds.retain(|kind, _| !kind.private());
        self.ask_widgets_soon(0);
    }
    pub(crate) fn widgets_changed(&mut self) {
        if !dashboard::on(self.config()) {
            self.close_board();
        }
        // OK can be held on one that has just gone.
        if let Some(board) = &mut self.board {
            board.let_go();
        }
        self.invalidate_widgets();
    }
    pub(crate) fn next_expiry(&self) -> Option<u64> {
        self.feeds
            .values()
            .filter_map(|f| match f {
                Feed::Data { expires, .. } => *expires,
                _ => None,
            })
            .min()
    }
    pub(crate) fn expire_widgets(&mut self, now: u64) -> bool {
        let before = self.feeds.len();
        self.feeds
            .retain(|_, f| !matches!(f,Feed::Data{expires:Some(end),..} if now>=*end));
        self.feeds.len() != before
    }

    /// Only while the dashboard is open, and only for the widgets on it.
    pub(crate) fn ask_widgets(&mut self, now: u64) {
        if !dashboard::on(self.config()) || self.nav.hidden {
            self.close_board();
            return;
        }
        let kinds: Vec<_> = dashboard::read(self.config())
            .iter()
            .filter(|w| w.kind.fed())
            .map(|w| w.kind.id())
            .collect();
        let Some(board) = &mut self.board else {
            return;
        };
        board.ask = None;
        if !kinds.is_empty() && !self.asked.iter().any(|a| a.2 == Ask::Widgets) {
            let kinds = kinds.join(",");
            let path = format!("/api/native/widgets?kinds={kinds}{}", self.guard_query());
            self.ask(Call::get(path), Ask::Widgets, now);
        }
    }
    /// After a change of the page.
    pub(crate) fn ask_widgets_soon(&mut self, now: u64) {
        if let Some(board) = &mut self.board {
            board.ask = Some(now);
        }
    }
    pub(crate) fn got_widgets(&mut self, reply: Option<&Value>, sent: u64, now: u64) {
        if let Some(reply) = reply {
            self.got_guard(reply);
        }
        if self.board.is_none() || self.nav.hidden || !dashboard::on(self.config()) {
            return;
        }
        let selected = dashboard::read(self.config());
        for kind in selected.into_iter().map(|w| w.kind).filter(|k| k.fed()) {
            let data = reply.and_then(|r| r["widgets"].get(kind.id()));
            let fresh = data.and_then(|v| {
                // Charge the whole round trip. Older helpers grant no explicit
                // lifetime, so keep a private reply at most one poll interval.
                let expires = kind.private().then(|| {
                    sent.saturating_add(v["validFor"].as_u64().unwrap_or(60_000).min(90_000))
                });
                Feed::read(v, expires)
            });
            if let Some(feed) = fresh {
                self.feeds.insert(kind, feed);
            } else if kind.private() {
                self.feeds.remove(&kind);
            } else if let Some(Feed::Data { stale, .. }) = self.feeds.get_mut(&kind) {
                *stale = true;
            }
        }
        self.expire_widgets(now);
        let again = reply.and_then(|r| r["again"].as_u64());
        let again = again.map_or(RETRY_MS, |ms| ms.clamp(500, 60_000));
        if let Some(board) = &mut self.board {
            let earlier = board.ask.filter(|t| *t <= now + again);
            board.ask = earlier.or(Some(now + again));
        }
    }
    /// The data of a widget with the line below it, or what to say instead.
    fn fed(&self, kind: Kind, from: &str, missing: &str) -> Result<(&Value, String), Box<Body>> {
        let w = &self.words;
        let say = |text: &str| {
            Box::new(Body {
                sub: w.t(text).into(),
                ..Body::default()
            })
        };
        match self.feeds.get(&kind) {
            None | Some(Feed::Loading) => Err(say("Loading...")),
            Some(Feed::Missing) => Err(say(missing)),
            Some(Feed::Failed) => Err(say("No data right now")),
            Some(Feed::Data {
                data, at, stale, ..
            }) => Ok((data, self.aged(from, *at, *stale))),
        }
    }
    /// Where something comes from and how old it is.
    pub(crate) fn aged(&self, from: &str, at: i64, stale: bool) -> String {
        let w = &self.words;
        let l = Local::at(at);
        let secs = at + i64::from(l.offset);
        let minute = secs.rem_euclid(86_400) / 60;
        let mut text = from.to_owned();
        if !text.is_empty() {
            text += " · ";
        }
        if self
            .local
            .is_some_and(|n| day_of(n) != secs.div_euclid(86_400))
        {
            text += &w.date(l.weekday, l.date, l.month);
            text.push(' ');
        }
        text += &w.time(minute / 60, minute % 60, self.text("clock"));
        if stale {
            text += " · ";
            text += w.t("not up to date");
        }
        text
    }
    fn forecast_body(&self) -> Body {
        let w = &self.words;
        let city = clock::city(self.text("weather")).map_or("", |c| w.t(c.name));
        let (data, foot) = match self.fed(Kind::Forecast, city, "OK to choose a city") {
            Ok(fed) => fed,
            Err(body) => return *body,
        };
        let today = self.local.map_or(0, day_of);
        let days = data["days"].as_array();
        let rows = days.into_iter().flatten().filter_map(|d| {
            let day = d["day"].as_i64().filter(|day| *day >= today)?;
            let (min, max) = (d["min"].as_i64()?, d["max"].as_i64()?);
            // 1 January 1970 was a Thursday.
            let left = if day == today {
                w.t("Today").to_owned()
            } else {
                w.day((day + 4).rem_euclid(7) as usize)
            };
            let sky = w.t(clock::sky(d["code"].as_u64()? as u8)).to_owned();
            let sky = if sky.is_empty() { sky } else { sky + " · " };
            Some(Row {
                left,
                right: format!("{sky}{min}° / {max}°"),
                ..Row::default()
            })
        });
        Body {
            rows: rows.collect(),
            foot,
            ..Body::default()
        }
    }
    pub fn body(&self, kind: Kind) -> Body {
        let w = &self.words;
        let label = w.t(kind.name()).to_owned();
        let named = |mut body: Body| {
            if body.label.is_empty() {
                body.label = label.clone();
            }
            body
        };
        named(match kind {
            Kind::Clock => self.clock_body(),
            Kind::Weather => self.weather_body(),
            Kind::Sun => self.sun_body(),
            Kind::Forecast => self.forecast_body(),
            Kind::World => self.world_body(),
            Kind::Channel => self.channel_body(),
            Kind::Calendar => self.calendar_body(),
            Kind::Network => self.network_body(),
            Kind::Vpn => self.vpn_body(),
            Kind::Health => self.health_body(),
        })
    }
    /// What OK on a widget does. Without anything its options open.
    pub(crate) fn opens(&self, kind: Kind) -> Option<Command> {
        match kind {
            Kind::Weather | Kind::Forecast if clock::city(self.text("weather")).is_none() => {
                Some(Command::Places(true))
            }
            Kind::World => Some(Command::Board(Do::Clocks)),
            Kind::Vpn => Some(Command::Vpn(vpn::Do::Menu)),
            Kind::Health => Some(Command::System),
            Kind::Channel if self.config().live_on() => Some(Command::Action("live".into())),
            Kind::Sun if clock::place_id(self.config()).is_none() => Some(Command::Places(false)),
            _ => None,
        }
    }
    fn short_time(&self, secs: i64) -> String {
        let minute = secs.rem_euclid(86_400) / 60;
        let clock = self.text("clock");
        self.words.time(minute / 60, minute % 60, clock)
    }
    fn world_body(&self) -> Body {
        let Some(l) = self.local else {
            return Body::default();
        };
        let w = &self.words;
        let rows = dashboard::clocks(self.config()).into_iter().map(|z| {
            let secs = l.epoch + z.offset(l.epoch);
            let (mut right, mut less) = (self.short_time(secs), String::new());
            let day = secs.div_euclid(86_400);
            if day != day_of(l) {
                let day = (day + 4).rem_euclid(7) as usize;
                less = format!("{} {right}", w.short_day(day));
                right = format!("{} {right}", w.day(day));
            }
            Row {
                left: w.t(z.name).into(),
                right,
                less,
                ..Row::default()
            }
        });
        let rows: Vec<_> = rows.collect();
        let sub = if rows.is_empty() {
            w.t("OK to choose the cities")
        } else {
            ""
        };
        Body {
            sub: sub.into(),
            rows,
            ..Body::default()
        }
    }
    /// Two rows for each favourite: what is on, and what follows.
    fn channel_body(&self) -> Body {
        let w = &self.words;
        let (data, _) = match self.fed(Kind::Channel, "", "Set up Live TV first") {
            Ok(fed) => fed,
            Err(body) => return *body,
        };
        let now = self.local.map_or(0, |l| l.epoch);
        let offset = self.local.map_or(0, |l| i64::from(l.offset));
        let mut rows = vec![];
        for c in data["channels"].as_array().into_iter().flatten() {
            // [start, end, title]: the data can be a minute old, so what ended is left out.
            let list = c["list"].as_array().into_iter().flatten();
            let mut list = list.filter(|p| p[1].as_i64().is_some_and(|end| end > now));
            let mut item = list.next();
            let on = item.filter(|p| p[0].as_i64().is_some_and(|start| start <= now));
            if on.is_some() {
                item = list.next();
            }
            let title = |p: &Value| p[2].as_str().unwrap_or("").to_owned();
            rows.push(Row {
                left: c["name"].as_str().unwrap_or("").into(),
                right: on.map_or_else(|| w.t("No programme information").into(), title),
                ..Row::default()
            });
            if let Some(p) = item {
                rows.push(Row {
                    left: self.short_time(p[0].as_i64().unwrap_or(0) + offset),
                    right: title(p),
                    tone: Tone::Quiet,
                    ..Row::default()
                });
            }
        }
        let sub = if rows.is_empty() {
            w.t("No favourites yet")
        } else {
            ""
        };
        Body {
            sub: sub.into(),
            rows,
            ..Body::default()
        }
    }
    /// The service did not hear from this source for a while.
    fn old(&self, kind: Kind) -> bool {
        matches!(self.feeds.get(&kind), Some(Feed::Data { stale: true, .. }))
    }
    /// What is on or comes in the next days. Titles only when the owner wants them here, and
    /// nobody else looks. Its times stay: that somebody is busy then says no more.
    fn calendar_body(&self) -> Body {
        let (data, aged) =
            match self.fed(Kind::Calendar, "", "Enter its address on a paired device") {
                Ok(fed) => fed,
                Err(body) => return *body,
            };
        let Some(now) = self.local else {
            return Body::default();
        };
        let w = &self.words;
        let wall = now.epoch + i64::from(now.offset);
        let hidden = self.masked();
        let mut rows = vec![];
        for e in data["events"].as_array().into_iter().flatten() {
            let (Some(start), Some(end)) = (e["start"].as_i64(), e["end"].as_i64()) else {
                continue;
            };
            // Without a zone it is the time on this clock.
            let here = e["local"] == true;
            let current = if here { wall } else { now.epoch };
            if end.max(start + 1) <= current {
                continue;
            }
            let from = if here {
                start - i64::from(Local::at(start - i64::from(now.offset)).offset)
            } else {
                start
            };
            let l = Local::at(from);
            let time = self.short_time(from + i64::from(l.offset));
            let days = day_of(l) - day_of(now);
            let day = match days {
                ..=0 => String::new(),
                1..=6 => w.day(l.weekday),
                _ => w.date(l.weekday, l.date, l.month),
            };
            let title = e["title"].as_str().filter(|t| !t.is_empty());
            rows.push(Row {
                left: if hidden {
                    String::new()
                } else {
                    title.unwrap_or(w.t("Busy")).into()
                },
                hidden,
                right: match (days <= 0, e["day"] == true) {
                    (true, true) => w.t("Today").into(),
                    (true, false) if start <= current => w.t("Now").into(),
                    (true, false) => time,
                    (false, true) => day,
                    (false, false) => format!("{day} {time}"),
                },
                ..Row::default()
            });
        }
        let sub = if rows.is_empty() {
            w.t("Nothing planned")
        } else {
            ""
        };
        Body {
            sub: sub.into(),
            rows,
            foot: if self.old(Kind::Calendar) {
                aged
            } else {
                String::new()
            },
            ..Body::default()
        }
    }
    fn facts(&self, rows: Vec<(&str, String)>) -> Body {
        let rows = rows.into_iter().map(|(name, right)| Row {
            left: self.words.t(name).into(),
            right,
            ..Row::default()
        });
        Body {
            rows: rows.collect(),
            ..Body::default()
        }
    }
    fn network_body(&self) -> Body {
        let (data, aged) = match self.fed(Kind::Network, "", "No data right now") {
            Ok(fed) => fed,
            Err(body) => return *body,
        };
        let w = &self.words;
        let link = data["link"].as_str().unwrap_or("");
        let name = data["name"].as_str().filter(|n| !n.is_empty());
        let by = match link {
            "wifi" => name.unwrap_or("Wi-Fi"),
            "cable" => w.t("Cable"),
            _ => {
                return Body {
                    sub: w.t("Not connected").into(),
                    ..Body::default()
                };
            }
        };
        let online = w.t(if data["online"] == true {
            "Connected"
        } else {
            "Not connected"
        });
        let mut body = self.facts(vec![
            (if link == "wifi" { "Wi-Fi" } else { "Network" }, by.into()),
            ("Internet", online.into()),
        ]);
        if self.old(Kind::Network) {
            body.foot = aged;
        }
        body
    }
    fn vpn_body(&self) -> Body {
        let Some(v) = &self.vpn.now else {
            return Body {
                sub: self.words.t("Could not read the VPN").into(),
                ..Body::default()
            };
        };
        Body {
            sub: self.vpn_words(v),
            foot: v.used().map_or(String::new(), |s| s.name.clone()),
            ..Body::default()
        }
    }
    /// Each figure only where this TV gives it.
    fn health_body(&self) -> Body {
        let (data, aged) = match self.fed(Kind::Health, "", "No data right now") {
            Ok(fed) => fed,
            Err(body) => return *body,
        };
        let number = |key: &str| data[key].as_f64();
        let share = |n: f64| format!("{n} %");
        let free = data["storage"]["free"].as_f64();
        let rows = [
            ("Memory used", number("memory").map(share)),
            ("Processor", number("cpu").map(share)),
            (
                "Chip temperature",
                number("temp").map(|n| format!("{n} °C")),
            ),
            (
                "Storage",
                free.map(|n| format!("{} {}", system::size(n), self.words.t("free"))),
            ),
            ("Up for", number("uptime").map(system::since)),
        ];
        let rows = rows.into_iter().filter_map(|(name, v)| Some((name, v?)));
        let mut body = self.facts(rows.collect());
        if self.old(Kind::Health) {
            body.foot = aged;
        }
        body
    }
    fn clock_body(&self) -> Body {
        let Some(l) = self.local else {
            return Body::default();
        };
        let minute = (l.epoch + i64::from(l.offset)).rem_euclid(86_400) / 60;
        let w = &self.words;
        Body {
            big: w.time(minute / 60, minute % 60, self.text("clock")),
            sub: w.date(l.weekday, l.date, l.month),
            ..Body::default()
        }
    }
    fn weather_body(&self) -> Body {
        let w = &self.words;
        let Some(city) = clock::city(self.text("weather")) else {
            return Body {
                sub: w.t("OK to choose a city").into(),
                ..Body::default()
            };
        };
        let Some(now) = self.weather.as_ref().filter(|x| x.city == city.id) else {
            return Body {
                sub: w.t("No data yet").into(),
                foot: w.t(city.name).into(),
                ..Body::default()
            };
        };
        let mut foot = w.t(city.name).to_owned();
        if now.stale {
            foot += " · ";
            foot += w.t("offline");
        }
        Body {
            big: format!("{}°", now.temp),
            sub: w.t(now.sky()).into(),
            foot,
            ..Body::default()
        }
    }
    fn sun_body(&self) -> Body {
        let w = &self.words;
        let Some(city) = clock::place_id(self.config()) else {
            return Body {
                sub: w.t("OK to choose a city").into(),
                ..Body::default()
            };
        };
        let sun = self.local.and_then(|l| clock::sun_today(self.config(), l));
        let row = |left: &str, right: String| Row {
            left: w.t(left).into(),
            right,
            ..Row::default()
        };
        Body {
            rows: sun.map_or(vec![], |(rise, set)| {
                vec![row("Sunrise", rise), row("Sunset", set)]
            }),
            foot: w.t(city.name).into(),
            ..Body::default()
        }
    }
}
/// Days since 1970, where the TV is.
fn day_of(l: Local) -> i64 {
    (l.epoch + i64::from(l.offset)).div_euclid(86_400)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{store::Store, words::Words};
    use serde_json::json;

    fn open() -> Home {
        let mut home = Home::new(Default::default(), Store::open(None), Words::new("en-GB"));
        home.has_board = true;
        let mut profile = home.profile();
        profile.own = true;
        profile.config.extra.insert("dashboard".into(),json!({"on":true,"widgets":[{"kind":"forecast"},{"kind":"calendar"},{"kind":"network"}]}));
        home.adopt(profile);
        home.run_board(Do::Open, 0);
        home
    }
    fn token(home: &Home) -> u64 {
        home.asked.iter().find(|a| a.2 == Ask::Widgets).unwrap().0
    }
    fn reply() -> Value {
        let private = json!({"data":{"name":"marker-987"},"at":1000,"validFor":500});
        json!({"widgets":{"forecast":{"data":{"days":[]},"at":1000},"calendar":private,"network":private,"health":private},"again":1000})
    }
    #[test]
    fn private_expiry_and_outages_leave_only_the_public_offline_feed() {
        let mut home = open();
        let data = reply();
        home.answer(token(&home), Some(&data), 100);
        assert_eq!(home.feeds.len(), 3, "unrequested health ignored");
        assert_eq!(home.next_expiry(), Some(500));
        home.tick(500);
        assert!(home.feeds.keys().all(|k| *k == Kind::Forecast));
        home.ask_widgets(600);
        home.answer(token(&home), Some(&data), 1101);
        assert_eq!(home.feeds.len(), 1, "even in transit the feed ages");
        home.ask_widgets(1200);
        home.answer(token(&home), Some(&data), 1201);
        home.ask_widgets(1202);
        home.answer(token(&home), None, 1203);
        assert_eq!(home.feeds.len(), 1);
        assert!(home.old(Kind::Forecast));
    }
    #[test]
    fn removal_revocation_and_close_invalidate_pending_widget_tokens() {
        let mut home = open();
        let old = token(&home);
        home.run_board(Do::Remove(Kind::Calendar), 1);
        home.run_board(Do::Add(Kind::Calendar), 2);
        assert!(!home.answer(old, Some(&reply()), 3));
        home.tick(4);
        home.answer(token(&home), Some(&reply()), 5);
        assert!(home.feeds.contains_key(&Kind::Calendar));
        home.ask_widgets(6);
        let pending = token(&home);
        home.heard(Some(&json!({"widgetsChanged":true})), 7);
        assert!(!home.answer(pending, Some(&reply()), 8));
        assert_eq!(home.feeds.len(), 1);
        home.tick(9);
        home.answer(token(&home), Some(&reply()), 10);
        home.ask_widgets(11);
        let pending = token(&home);
        home.close_board();
        assert!(!home.answer(pending, Some(&reply()), 12));
        assert_eq!(home.feeds.len(), 1);
        home.run_board(Do::Turn(false), 13);
        home.run_board(Do::Open, 14);
        home.tick(15000);
        assert!(!home.asked.iter().any(|a| a.2 == Ask::Widgets));
    }
}
