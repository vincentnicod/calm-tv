//! Home and the real service on this TV. Carries out Home's effects through `Client`
//! and keeps its files through `Keep`.
//!
//! The settings are kept here and by the service: an update of the package can remove the
//! files here. Nothing is handed over before the service's copy was read, and never
//! Classic's settings that Home only shows. A service without the native part (an older
//! one) works too. It only cannot say why Home was started.
use crate::{
    actions,
    client::{Client, Key, Reply},
    customise::Offers,
    home::{Effect, Home},
    keep::{Keep, Save},
    pictures,
    profile::{App, Base, Config, Profile, Snapshot, fill},
    service::Call,
    simulator::Destination,
    startup::{Display, Trouble},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
    sync::Arc,
};

/// What this Home can say to the service, from the oldest to the newest
/// (helper/native.js). package.py writes it into the package.
const PROTOCOLS: (u64, u64) = (2, 2);
/// The newest protocol both sides speak. A service from before there was a range has none.
fn common(hello: &Value) -> Option<u64> {
    let end = |name: &str| hello["protocols"][name].as_u64();
    let (from, to) = (end("from")?, end("to")?);
    let newest = to.min(PROTOCOLS.1);
    (from <= to && newest >= from.max(PROTOCOLS.0)).then_some(newest)
}

pub struct Link {
    pub client: Client,
    keep: Keep,
    /// Settings changed since they were last handed over to the service.
    unsent: bool,
    /// None before the first deliberate edit. Only a reply for the current settings
    /// or reading those settings back can confirm the service copy.
    service_saved: Option<bool>,
    /// The service can keep settings and hold a request open.
    able: bool,
    /// What the service keeps was read since it last answered as able. Before that
    /// nothing is written there.
    known: bool,
    /// When to read it again, after an answer that did not come.
    read_again: u64,
    /// How long it is left alone after it could not store settings, longer each time.
    refused: u64,
    /// Nobody could keep the settings. Trying again is no news.
    lost: bool,
    /// When to greet it again, and how long after that, while a greeting has no answer.
    greet_again: Option<u64>,
    unheard: u64,
    /// The settings on their way to the service.
    sent: Option<Config>,
    /// The person's answer to the question about a setting changed on both sides: these
    /// if true, and the revision it was about. Until the service has heard it.
    decided: Option<(bool, u64)>,
    shown: Display,
    seen: Profile,
    icons: Fetch,
    asked_picture: Option<String>,
    look_again: u64,
}
/// Fetches the apps' icons a few at a time, the dock's first.
#[derive(Default)]
struct Fetch {
    /// Read since this start. One from the cache can be out of date.
    fresh: BTreeSet<String>,
    failed: BTreeMap<String, u8>,
    /// Failed ones wait for the next list of apps.
    resting: BTreeSet<String>,
    asked: BTreeMap<u64, String>,
    number: u64,
    /// When the icons were last read. An updated app can have a new one.
    since: u64,
}
/// Between two tries for a picture while the service does not answer.
const LOOK_MS: u64 = 3000;
/// After settings were handed over without an answer.
const AGAIN_MS: u64 = 500;
/// After it said that it cannot store them: a full disk stays full for a while.
const REFUSED_MS: (u64, u64) = (60_000, 960_000);
const REFRESH: u64 = 6 * 3_600_000;
const ICONS: usize = 3;
/// As often as Classic asks for one that fails.
const TRIES: u8 = 3;
impl Link {
    pub fn new(client: Client, keep: Keep) -> Self {
        Self {
            client,
            keep,
            unsent: false,
            service_saved: None,
            able: false,
            known: false,
            read_again: 0,
            refused: 0,
            lost: false,
            greet_again: None,
            unheard: 0,
            sent: None,
            decided: None,
            shown: Display::default(),
            seen: Profile::default(),
            icons: Fetch::default(),
            asked_picture: None,
            look_again: 0,
        }
    }
    /// What was drawn last, for the first picture.
    pub fn display(&mut self) -> Display {
        self.shown = self.keep.display().unwrap_or_default();
        self.shown.clone()
    }
    /// The settings kept here. Before the first request.
    pub fn restore(&mut self, home: &mut Home) {
        if let Some(profile) = self.keep.profile() {
            self.seen = profile.clone();
            home.adopt(profile);
        }
    }
    /// Hand over replies and carry out effects. True when something may look different.
    pub fn settle(&mut self, home: &mut Home, now: u64) -> bool {
        let (mut changed, mut worked) = (false, false);
        loop {
            let mut idle = true;
            while let Some(reply) = self.client.reply() {
                idle = false;
                if reply.status.is_some() {
                    home.service_spoke(now);
                }
                changed |= self.received(home, reply, now);
            }
            for effect in home.take_effects() {
                idle = false;
                self.carry_out(home, effect);
            }
            if idle {
                break;
            }
            worked = true;
        }
        self.look(home, now);
        if self.able && !self.known && now >= self.read_again && !self.client.busy(Key::Profile) {
            self.read_again = now + LOOK_MS;
            self.renew();
        }
        if !home.nav.hidden && self.greet_again.is_some_and(|t| now >= t) {
            self.greet_again = None;
            self.greet();
        }
        // Comparing takes a while. Nothing changes without a reply or an effect.
        if !worked {
            // The writer can finish without any new service reply.
            return self.feedback(home, now) || changed;
        }
        self.fetch(home);
        let quiet = !self.client.busy(Key::Keep) && !self.client.busy(Key::Profile);
        if self.unsent && self.able && self.known && home.owns() && quiet {
            self.unsent = false;
            self.hand_over(home);
        }
        if home.startup.ready && home.startup.display != self.shown {
            self.shown = home.startup.display.clone();
            self.keep.save_display(self.shown.clone());
        }
        if home.startup.ready {
            let profile = home.profile();
            if profile != self.seen {
                self.seen = profile.clone();
                self.keep.save(profile);
            }
        }
        self.feedback(home, now) || changed
    }
    /// Settings are being written, here or by the service.
    pub fn saving(&self) -> bool {
        matches!(self.keep.progress().latest, Save::Pending(_)) || self.client.busy(Key::Keep)
    }
    fn feedback(&mut self, home: &mut Home, now: u64) -> bool {
        let Some(service) = self.service_saved else {
            return false;
        };
        let latest = self.keep.progress().latest;
        let local = matches!(latest, Save::Saved(rev) if rev == home.revision());
        let message = match (local, service) {
            (true, true) => "Settings saved",
            (true, false) => "Saved in Home only",
            (false, true) => "Saved by service only",
            (false, false) if self.saving() && !self.lost => "Saving settings…",
            (false, false) => "Could not save settings",
        };
        self.lost = message == "Could not save settings";
        home.save_feedback(message, now)
    }
    /// The picture whose turn it is.
    fn look(&mut self, home: &mut Home, now: u64) {
        if home.nav.hidden {
            self.client.cancel(Key::Picture);
            self.asked_picture = None;
            for (number, _) in std::mem::take(&mut self.icons.asked) {
                self.client.cancel(Key::Icon(number));
            }
            return;
        }
        let Some(want) = home.wanted_picture() else {
            home.picture = None;
            self.look_again = 0;
            self.asked_picture = None;
            self.client.cancel(Key::Picture);
            return;
        };
        let there = home.picture.as_ref().is_some_and(|p| p.id == want);
        if there || now < self.look_again || self.client.busy(Key::Picture) {
            return;
        }
        let dir = self.keep.dir().map(Path::to_path_buf);
        self.asked_picture = Some(want.clone());
        // Only decode a spare from disk on a cold start.
        let others = if home.picture.is_none() {
            pictures::shown(home.config())
        } else {
            vec![]
        };
        self.client.picture(want, others, dir);
    }
    fn fetch(&mut self, home: &mut Home) {
        if home.nav.hidden || !home.startup.ready {
            return;
        }
        let icons = &mut self.icons;
        let shown = home.pictured();
        icons.fresh.retain(|id| shown.contains(id));
        for id in shown {
            let tried = icons.failed.get(&id).copied().unwrap_or(0);
            if icons.fresh.contains(&id)
                || icons.resting.contains(&id)
                || tried >= TRIES
                || icons.asked.values().any(|a| *a == id)
                || !crate::service::app_id(&id)
            {
                continue;
            }
            if tried == 0 {
                home.icons.wait(&id);
            }
            if icons.asked.len() < ICONS {
                icons.number += 1;
                self.client.icon(icons.number, id.clone());
                icons.asked.insert(icons.number, id);
            }
        }
    }
    fn renew(&mut self) {
        let call = Call::get("/api/native/profile");
        self.client.send(Key::Profile, call);
    }
    /// Ask what the service can do and what there is. Only the latest answer counts: one
    /// from before a change or from an earlier service would bring back what is gone.
    fn greet(&mut self) {
        self.client.cancel(Key::Hello);
        // On a TV only the service can make a folder beside the program (nativefolder.js).
        let call = match self.keep.dir() {
            Some(_) => "/api/native",
            None => "/api/native?folder=1",
        };
        self.client.send(Key::Hello, Call::get(call));
    }
    fn hand_over(&mut self, home: &Home) {
        let mut profile = home.profile();
        self.sent = Some(profile.config.clone());
        let base = profile.base.take();
        let mut body = json!({"profile": profile, "base": base});
        if let (Some((mine, seen)), Some(clash)) = (self.decided, home.clash()) {
            let word = if mine { "mine" } else { "theirs" };
            let all = clash.keys.iter().map(|k| (k.clone(), json!(word)));
            body["prefer"] = Value::Object(all.collect());
            body["seen"] = json!(seen);
        }
        let call = Call::post("/api/native/profile", body);
        self.client.send(Key::Keep, call);
    }
    fn carry_out(&mut self, home: &mut Home, effect: Effect) {
        match effect {
            Effect::Load(seq) => {
                self.client.load(seq);
            }
            Effect::Greet => self.greet(),
            Effect::Renew => {
                self.renew();
                self.greet();
            }
            Effect::Call { token, call } => self.client.send(Key::Ask(token), call),
            Effect::Cancel(token) => self.client.cancel(Key::Ask(token)),
            Effect::Launch(Destination::App(id))
                if home.startup.trouble() == Some(Trouble::Away) =>
            {
                self.client.start_without(id);
            }
            Effect::Launch(Destination::App(id)) => self.client.start(id),
            Effect::Launch(Destination::Hdmi(port)) => {
                self.client.start(format!("com.webos.app.hdmi{port}"));
            }
            // Seen by itself: kept here, and handed over with the next change of a setting.
            // The keyboard of Find is the only one that somebody chose.
            Effect::Remember(ref memory)
                if !home.owns() || memory.find_layout == self.seen.memory.find_layout =>
            {
                self.seen = home.profile();
                self.keep.save(self.seen.clone());
            }
            Effect::Save(_) | Effect::Remember(_) => {
                self.service_saved = Some(false);
                (self.lost, self.read_again) = (false, 0);
                home.revise();
                self.unsent = true;
                self.seen = home.profile();
                self.keep.save(self.seen.clone());
            }
            Effect::Settle(mine) => {
                self.decided = home.clash().map(|c| (mine, c.revision));
                self.unsent = true;
            }
            Effect::Action(name) => eprintln!("No action {name}"),
        }
    }
    fn received(&mut self, home: &mut Home, reply: Reply, now: u64) -> bool {
        let Reply {
            key,
            body,
            art,
            picture,
            reached,
            status,
        } = reply.for_home();
        match key {
            Key::Icon(number) => {
                let Some(id) = self.icons.asked.remove(&number) else {
                    return false;
                };
                if art.is_some() {
                    self.icons.fresh.insert(id.clone());
                    self.icons.failed.remove(&id);
                } else {
                    *self.icons.failed.entry(id.clone()).or_default() += 1;
                    self.icons.resting.insert(id.clone());
                }
                home.pictured_now(&id, art);
                true
            }
            Key::Load(seq) => {
                let snapshot = body.and_then(|b| Snapshot::deserialize(b).ok());
                let good = home.receive(seq, now, snapshot.as_ref());
                if good {
                    self.greet();
                }
                if !reached {
                    // It was restarted or updated: ask again what it can do.
                    self.able = false;
                    self.known = false;
                    self.client.cancel(Key::Hello);
                    self.client.cancel(Key::Profile);
                    home.listen(false, now);
                    if !self.client.busy(Key::Inventory) {
                        self.client.inventory();
                    }
                }
                if good {
                    self.look_again = 0;
                    self.icons.resting.clear();
                    if now.saturating_sub(self.icons.since) > REFRESH {
                        self.icons.since = now;
                        self.icons.fresh.clear();
                        self.icons.failed.clear();
                    }
                }
                good
            }
            Key::Ask(token) => home.answer(token, body.as_ref(), now),
            Key::Start => {
                let Some(b) = body.filter(|b| b["returnValue"] != true) else {
                    return false;
                };
                let id = b["id"].as_str().unwrap_or("");
                if b["returnValue"] == false {
                    home.not_opened(id, now);
                } else {
                    home.unconfirmed(id, now);
                }
                true
            }
            Key::Inventory => {
                let list = body.as_ref().map(|b| match &b["launchPoints"] {
                    Value::Array(points) => points,
                    _ => b["apps"].as_array().unwrap_or(const { &vec![] }),
                });
                if let Some(list) = list {
                    home.installed(list.iter().filter_map(app).collect());
                }
                false
            }
            Key::Picture => {
                let id = self.asked_picture.take().unwrap_or_default();
                if home.wanted_picture().as_deref() != Some(&id) {
                    return false;
                }
                match picture {
                    Some(p) if p.id == id => home.picture = Some(Arc::new(p)),
                    None if status == Some(404) => home.lost_pictures.push(id),
                    // Disconnected, temporary HTTP failure or invalid JPEG. Keep
                    // the displayed picture, or start with an available spare.
                    spare => {
                        if let Some(p) = spare {
                            home.picture = Some(Arc::new(p));
                        }
                        self.look_again = now + LOOK_MS;
                    }
                }
                self.look(home, now);
                true
            }
            Key::Hello => {
                // A return to Home asks again as well, but somebody can stay for hours.
                if !reached || status.is_some_and(|s| s >= 500) {
                    self.unheard = (self.unheard * 2).clamp(LOOK_MS, 60_000);
                    self.greet_again = Some(now + self.unheard);
                    return false;
                }
                (self.greet_again, self.unheard) = (None, 0);
                // Another service can have taken over the port without a pause. What the
                // one before could do says nothing about it.
                let b = body.unwrap_or_default();
                self.able = common(&b).is_some();
                let can = |name: &str| {
                    let all = b["can"].as_array().filter(|_| self.able);
                    all.is_some_and(|c| c.iter().any(|n| n == name))
                };
                if b["folder"] == true && self.keep.dir().is_none() && self.keep.again() {
                    // What was handed over while there was none. Later changes follow as usual.
                    if self.seen != Profile::default() {
                        self.keep.save(self.seen.clone());
                    }
                    if self.shown != Display::default() {
                        self.keep.save_display(self.shown.clone());
                    }
                }
                let copies = b["copies"].as_u64().filter(|_| can("copies"));
                let changed = home.offered(Offers {
                    board: can("widgets"),
                    actions: can("actions"),
                    guest: can("guest") && b["guest"] == true,
                    house: can("house") && b["house"] == true,
                    copies: copies.unwrap_or(0) as usize,
                    masks: can("masks"),
                });
                let changed = home.name_actions(actions::names(&b["actions"])) || changed;
                home.guests_guarded(&b["guarded"], now);
                let changed = home.details_guarded(&b["details"], now) || changed;
                if !self.able {
                    self.known = false;
                    home.listen(false, now);
                    return changed;
                }
                let spoken = home.speak(b["locale"].as_str().unwrap_or(""));
                home.listen(true, now);
                let theirs = b["revision"].as_u64().unwrap_or(0);
                // A question that is still open is not asked again for the same two.
                let open = home.clash().is_some_and(|c| c.revision == theirs);
                let news = theirs != home.agreed_revision() || home.pending();
                if !self.known || (news && !open) {
                    self.renew();
                } else if !news {
                    home.in_step(now);
                }
                spoken || changed
            }
            Key::Profile => {
                // No answer, or one that says nothing about it, is not "there is none".
                let Some(kept) = body.as_ref().and_then(|b| b.get("profile")) else {
                    return false;
                };
                self.known = true;
                self.unsent = false;
                if self.service_saved.is_some() {
                    self.service_saved = Some(false);
                }
                let theirs = Profile::decode_value(kept).filter(|p| p.own);
                let Some(theirs) = theirs else {
                    // Nothing is kept there: ours, if there is any.
                    self.unsent = home.owns();
                    return false;
                };
                let base = Base {
                    revision: theirs.revision,
                    config: theirs.config.clone(),
                };
                let older = body.as_ref().is_some_and(|b| b["older"] == true);
                if older && home.owns() && home.agreed_revision() > theirs.revision {
                    // The last one is damaged, and the service had agreed to later settings
                    // of this Home than the ones it still has.
                    home.restart_from(base);
                    self.unsent = home.pending();
                } else if !home.owns() || !home.pending() {
                    return self.take_over(home, theirs, base, now);
                } else if home.profile().config.alike(&base.config) {
                    // It has arrived after all.
                    home.agreed(None, base);
                    self.confirm_service(home, now);
                    self.store(home);
                } else {
                    self.unsent = true;
                }
                false
            }
            Key::Keep => {
                let sent = self.sent.take();
                if !reached || body.is_none() {
                    // It may have arrived or not. What the service keeps says it.
                    self.known = false;
                    self.read_again = now + AGAIN_MS;
                    if status.is_some_and(|s| s != 409) {
                        self.refused = (self.refused * 2).clamp(REFUSED_MS.0, REFUSED_MS.1);
                        self.read_again = now + self.refused;
                    }
                } else {
                    self.refused = 0;
                    self.decided = None;
                }
                let revision = body.as_ref().and_then(|b| b["revision"].as_u64());
                let profile = body.as_ref().map(|b| &b["profile"]);
                let theirs = profile.and_then(Profile::decode_value);
                let answer = body.as_ref().map_or(&Value::Null, |b| b);
                if let (Some(keys), Some(revision)) = (answer["conflicts"].as_array(), revision) {
                    let keys = keys.iter().filter_map(|k| Some(k.as_str()?.to_owned()));
                    home.clashed(keys.collect(), revision);
                    return true;
                }
                if answer["returnValue"] == true {
                    let (Some(sent), Some(revision)) = (sent, revision) else {
                        return false;
                    };
                    let config = theirs.map_or_else(|| sent.clone(), |t| t.config);
                    let changed = home.agreed(Some(&sent), Base { revision, config });
                    self.confirm_service(home, now);
                    self.store(home);
                    return changed;
                }
                false
            }
        }
    }
    fn confirm_service(&mut self, home: &mut Home, now: u64) {
        home.in_step(now);
        if self.service_saved.is_some() && !self.unsent && !home.pending() {
            self.service_saved = Some(true);
        }
    }
    fn store(&mut self, home: &Home) {
        self.seen = home.profile();
        self.keep.save(self.seen.clone());
    }
    /// The service's copy in place of what is here, where nothing was changed since.
    fn take_over(&mut self, home: &mut Home, theirs: Profile, base: Base, now: u64) -> bool {
        if home.owns() && home.profile().config.alike(&base.config) {
            home.agreed(None, base);
            self.confirm_service(home, now);
            fill(&mut home.extra, theirs.extra);
            fill(&mut home.memory.extra, theirs.memory.extra);
            self.store(home);
            return false;
        }
        home.adopt(Profile {
            base: Some(base),
            ..theirs
        });
        home.lost_pictures.clear();
        self.confirm_service(home, now);
        self.store(home);
        true
    }
}
/// An app as LG lists it, enough to know that it is still there.
fn app(v: &Value) -> Option<App> {
    let id = v["id"].as_str()?;
    let port = id.strip_prefix("com.webos.app.hdmi");
    Some(App {
        id: id.into(),
        title: v["title"].as_str().unwrap_or(id).into(),
        input: port.and_then(|p| p.parse().ok()),
        ..App::default()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_protocol_both_speak_counts() {
        let (first, last) = PROTOCOLS;
        let of = |from: Value, to: Value| common(&json!({"protocols": {"from": from, "to": to}}));
        assert_eq!(of(json!(first), json!(last)), Some(last));
        assert_eq!(
            of(json!(1), json!(last + 7)),
            Some(last),
            "a newer one that still knows ours"
        );
        assert_eq!(of(json!(1), json!(first - 1)), None);
        assert_eq!(of(json!(last + 1), json!(last + 2)), None);
        assert_eq!(
            of(json!(last + 1), json!(last)),
            None,
            "the wrong way round"
        );
        assert_eq!(of(json!("2"), json!("2")), None);
        assert_eq!(of(json!(first), Value::Null), None);
        for older in [
            json!({"protocol": 1}),
            json!({"protocol": 2}),
            json!({}),
            json!([]),
        ] {
            assert_eq!(common(&older), None, "{older}");
        }
    }
}
