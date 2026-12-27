//! Status and copies, from Customise: whether the service answers, whether the settings
//! are the same on both sides, the copies it keeps, and what going back to one would
//! change. It only reads. Going back stays under Earlier settings (customise.rs).
//! Nothing is asked before it is opened, and only while its first page is in front.
use crate::{
    clash,
    clock::Local,
    home::{Ask, Command, Home},
    menu::{Item, Page},
    service::Call,
    system::since,
    words::Words,
};
use serde_json::Value;

const COPIES: &str = "/api/native/copies";
const EVERY_MS: u64 = 10_000;
const MARK: &str = "health";
const LIST: &str = "health-copies";

#[derive(Debug, Clone, PartialEq)]
pub enum Do {
    Open,
    /// The copies, to choose one to compare.
    List,
    Compare(String),
}

/// What the service said about the copies, newest first, and when.
struct Reading {
    /// Id and time. None: its disk does not say.
    copies: Option<Vec<(String, i64)>>,
    unreadable: u64,
    /// The time there. An older service does not say it, and cannot compare either.
    now: Option<i64>,
    up: Option<f64>,
    at: u64,
}
impl Reading {
    fn new(reply: &Value, at: u64) -> Option<Self> {
        let copy = |c: &Value| Some((c["id"].as_str()?.to_owned(), c["at"].as_i64()?));
        let copies = match reply.get("copies")? {
            Value::Null => None,
            list => Some(list.as_array()?.iter().filter_map(copy).collect()),
        };
        // An older service could answer with less than none: then it does not know.
        let unreadable = &reply["unreadable"];
        let copies = copies.filter(|_| unreadable.is_null() || unreadable.is_u64());
        Some(Self {
            copies,
            unreadable: unreadable.as_u64().unwrap_or(0),
            now: reply["now"].as_i64(),
            up: reply["up"].as_f64(),
            at,
        })
    }
}

#[derive(Default)]
pub(crate) struct Health {
    /// The last answer of the service to anything.
    heard: Option<u64>,
    /// When both sides last had the same settings.
    synced: Option<u64>,
    /// Whether it answered this page. None while it is asked for the first time.
    answers: Option<bool>,
    /// The last one there was, also when the service has gone since.
    reading: Option<Reading>,
    /// It did not come with the last answer.
    old: bool,
    next: Option<u64>,
}

fn ago(w: Words, seconds: i64) -> String {
    let (key, n) = match seconds {
        ..0 => return w.t("unknown").into(), // the clock of the TV was wrong then, or is now
        0..60 => return w.t("just now").into(),
        60..3600 => ("%s min ago", seconds / 60),
        3600..86_400 => ("%s h ago", seconds / 3600),
        86_400..172_800 => return w.t("1 day ago").into(),
        _ => ("%s days ago", seconds / 86_400),
    };
    w.t(key).replace("%s", &n.to_string())
}
fn line(label: &str, detail: impl Into<String>) -> Item<Command> {
    let mut row = Item::note(label).detail(detail);
    row.dim = false;
    row
}

impl Home {
    /// The service answered something.
    pub fn service_spoke(&mut self, now: u64) {
        self.health.heard = Some(now);
    }
    /// The service and this Home have just agreed about the settings.
    pub(crate) fn in_step(&mut self, now: u64) {
        self.health.synced = Some(now);
        // An open page says it at once.
        self.health.next = self.health.next.map(|t| t.min(now));
    }
    pub(crate) fn run_health(&mut self, what: Do, now: u64) {
        match what {
            Do::Open => {
                self.health.answers = None;
                let mut page = Page::new(self.words.t("Status and copies"), self.health_rows(now));
                page.transient = true;
                self.menu.open(page.mark(MARK));
                self.read_health(now);
            }
            Do::List => {
                let mut page = Page::new(self.words.t("Compare a copy"), self.copy_rows());
                page.transient = true;
                self.menu.open(page.mark(LIST));
            }
            // One press, one page.
            Do::Compare(_) if self.asked.iter().any(|a| a.2 == Ask::Compare) => (),
            Do::Compare(id) => {
                self.ask(Call::get(format!("{COPIES}?id={id}")), Ask::Compare, now);
            }
        }
    }
    fn read_health(&mut self, now: u64) {
        self.health.next = None;
        if !self.asked.iter().any(|a| a.2 == Ask::Health) {
            self.ask(Call::get(COPIES), Ask::Health, now);
        }
    }
    pub(crate) fn health_due(&self) -> Option<u64> {
        let open = self.menu.page().is_some_and(|p| p.mark == MARK);
        self.health.next.filter(|_| open && !self.nav.hidden)
    }
    pub(crate) fn health_tick(&mut self, now: u64) {
        if self.health_due().is_some_and(|t| now >= t) {
            self.read_health(now);
        }
    }
    pub(crate) fn health_answer(&mut self, reply: Option<&Value>, sent: u64, now: u64) {
        // An answer that says nothing about the copies is one of a service too old for them.
        self.health.answers = Some(self.health.heard.is_some_and(|t| t >= sent));
        let reading = reply.and_then(|r| Reading::new(r, now));
        self.health.old = reading.is_none();
        if reading.is_some() {
            self.health.reading = reading;
        }
        let same = reply.is_some_and(|r| r["revision"] == self.agreed_revision());
        if same && self.owns() && !self.pending() {
            self.in_step(now);
        }
        self.health.next = Some(now + EVERY_MS);
        self.refresh_health(now);
    }
    pub(crate) fn refresh_health(&mut self, now: u64) {
        if self.menu.marked(MARK).next().is_none() {
            return;
        }
        let (rows, copies) = (self.health_rows(now), self.copy_rows());
        for page in self.menu.marked(MARK) {
            // These lines have no command to follow, and are always in the same order.
            let at = page.items.get(page.index);
            let label = at.filter(|i| i.command.is_none()).map(|i| i.label.as_str());
            let same = label.and_then(|l| rows.iter().position(|r| r.label == l));
            page.renew(rows.clone());
            page.index = same.unwrap_or(page.index);
        }
        for page in self.menu.marked(LIST) {
            page.renew(copies.clone());
        }
    }
    fn health_rows(&self, now: u64) -> Vec<Item<Command>> {
        let (w, h) = (self.words, &self.health);
        let before = |t: u64| ago(w, (now.saturating_sub(t) / 1000) as i64);
        let reading = h.reading.as_ref().filter(|_| h.answers.is_some());
        let service = match (h.answers, h.heard) {
            (None, _) => w.t("Reading...").into(),
            (Some(true), _) => match reading.filter(|_| !h.old).and_then(|r| r.up) {
                Some(up) => {
                    let running = w.t("running for %s").replace("%s", &since(up));
                    format!("{} · {running}", w.t("Answering"))
                }
                None => w.t("Answering").into(),
            },
            (_, Some(t)) => {
                let last = w.t("last answer %s").replace("%s", &before(t));
                format!("{} · {last}", w.t("Not answering"))
            }
            (_, None) => w.t("No answer since Home started").into(),
        };
        let synced = match h.synced {
            _ if !self.owns() => w.t("not needed yet").into(),
            Some(t) => before(t),
            None => w.t("not since Home started").into(),
        };
        let mut rows = vec![
            line(w.t("Service"), service),
            line(w.t("Your changes"), w.t(self.changes_kept())),
            line(w.t("Last synced"), synced),
        ];
        // From before the service went, or did not say it any more
        let old = |text: String| match h.old {
            true => format!("{text} · {}", w.t("not up to date")),
            false => text,
        };
        let copies = reading.and_then(|r| r.copies.as_ref());
        let many = match copies {
            _ if h.answers.is_none() => w.t("Reading...").into(),
            None => w.t("unknown").into(),
            Some(all) if all.is_empty() => old(w.t("None yet").into()),
            Some(all) => old(all.len().to_string()),
        };
        rows.push(line(w.t("Saved copies"), many));
        let Some(r) = reading else {
            return rows;
        };
        let clock = || self.local.unwrap_or_else(Local::now).epoch * 1000;
        let there = r.now.unwrap_or_else(clock) + now.saturating_sub(r.at) as i64;
        // 0: the clock of the TV was not set yet.
        let age = |at: i64| match at {
            ..=0 => w.t("unknown").into(),
            _ => ago(w, (there - at).div_euclid(1000)),
        };
        if let Some([newest, others @ ..]) = copies.map(Vec::as_slice) {
            rows.push(line(w.t("Newest copy"), age(newest.1)));
            if let Some(oldest) = others.last() {
                rows.push(line(w.t("Oldest copy"), age(oldest.1)));
            }
        }
        if r.unreadable > 0 {
            rows.push(line(w.t("Unreadable copies"), r.unreadable.to_string()));
        }
        if r.now.is_some() && copies.is_some_and(|c| !c.is_empty()) {
            rows.push(Item::new(w.t("Compare a copy"), Command::Health(Do::List)).stay());
        }
        rows
    }
    /// Where the settings changed here are by now.
    fn changes_kept(&self) -> &'static str {
        let note = self.save_note;
        if !self.owns() {
            "Nothing changed yet"
        } else if self.clash().is_some() {
            clash::TITLE
        } else if !self.pending() {
            note.filter(|n| *n == "Saved by service only")
                .unwrap_or("All saved")
        } else {
            // Kept by Home from an earlier start, when nothing was said about it yet.
            note.filter(|n| matches!(*n, "Saving settings…" | "Could not save settings"))
                .unwrap_or("Saved in Home only")
        }
    }
    fn copy_rows(&self) -> Vec<Item<Command>> {
        let all = self.health.reading.as_ref().and_then(|r| r.copies.as_ref());
        let rows: Vec<_> = all
            .into_iter()
            .flatten()
            .map(|(id, at)| {
                let (day, time) = self.day_and_time(*at);
                Item::new(day, Command::Health(Do::Compare(id.clone())))
                    .detail(time)
                    .stay()
            })
            .collect();
        match rows.is_empty() {
            true => vec![Item::note(self.words.t("None yet"))],
            false => rows,
        }
    }
    pub(crate) fn compared(&mut self, reply: Option<&Value>, now: u64) {
        if self.menu.page().is_none_or(|p| p.mark != LIST) {
            return;
        }
        let w = self.words;
        let found = reply.and_then(|r| Some((r["at"].as_i64()?, r["changes"].as_array()?)));
        let Some((at, changes)) = found else {
            let why = match reply.and_then(|r| r["error"].as_str()) {
                Some("gone") => "This copy is no longer there",
                Some("unreadable") => "This copy cannot be read",
                _ => "Could not compare",
            };
            self.say(w.t(why), now);
            // The list may be out of date.
            return self.read_health(now);
        };
        let (day, time) = self.day_and_time(at);
        let mut rows = vec![line(&day, time)];
        // Some settings are one thing to a person, such as the remote's buttons.
        let mut names: Vec<(&str, u64)> = vec![];
        for c in changes {
            let name = w.t(clash::name(c["key"].as_str().unwrap_or("")));
            let count = c["count"].as_u64().unwrap_or(0);
            match names.iter_mut().find(|n| n.0 == name) {
                Some(n) => n.1 += count,
                None => names.push((name, count)),
            }
        }
        rows.extend(names.iter().map(|(name, count)| {
            let detail = match count {
                0 => w.t("another order").into(),
                1 => w.t("1 change").into(),
                n => w.t("%s changes").replace("%s", &n.to_string()),
            };
            line(name, detail)
        }));
        if self.pending() {
            rows.push(Item::note(w.t("Without your latest changes")));
        }
        if names.is_empty() {
            rows.insert(1, line(w.t("Nothing would change"), ""));
        } else {
            let back = Item::new(w.t("Earlier settings"), Command::Copies);
            rows.push(back.detail(w.t("to go back")).stay());
        }
        let mut page = Page::new(w.t("What would change"), rows);
        page.transient = true;
        self.menu.open(page);
    }
}
