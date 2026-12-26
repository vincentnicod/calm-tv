//! Whose settings Home uses. Until the first change these are Classic's, as the service
//! sends them. From then on they are Home's own, with a number for each change and with
//! what the service agreed to last. A paired device can try others out for a while.
//! link.rs hands them over and keeps the file, clash.rs asks when both sides changed one.
use crate::{
    clash::Clash,
    home::{Effect, Home},
    profile::{Base, Config, Profile, fill},
    words::Words,
};
use serde::Deserialize;
use serde_json::Value;

/// As the service says it (helper/editor.js).
const TRIAL_MS: u64 = 120_000;

#[derive(Default)]
pub(crate) struct Settings {
    revision: u64,
    /// Changed here, so a reply of the service no longer replaces them.
    own: bool,
    /// What the service and this Home had in common last.
    base: Option<Base>,
    /// Settings that were changed here and on a paired device.
    pub(crate) clash: Option<Clash>,
    /// Shown for a paired device: the real ones, and when it ends.
    trial: Option<(Box<Config>, u64)>,
}
impl Settings {
    pub(crate) fn trial_ends(&self) -> Option<u64> {
        self.trial.as_ref().map(|t| t.1)
    }
}
fn board(config: &Config) -> Option<&Value> {
    config.extra.get("dashboard")
}
impl Home {
    /// The settings that are kept, also while others are tried out.
    pub(crate) fn real(&self) -> &Config {
        let trial = self.settings.trial.as_ref();
        trial.map_or(&self.snapshot.config, |t| &t.0)
    }
    /// What to keep of this Home. The service's own options are not part of it.
    pub fn profile(&self) -> Profile {
        let mut config = self.real().clone();
        config.options = Value::Null;
        Profile {
            revision: self.settings.revision,
            own: self.settings.own,
            config,
            memory: self.memory.clone(),
            base: self.settings.base.clone(),
            extra: self.extra.clone(),
        }
    }
    pub fn revision(&self) -> u64 {
        self.settings.revision
    }
    /// The settings are this Home's own, not Classic's that it shows until then.
    pub fn owns(&self) -> bool {
        self.settings.own
    }
    /// The settings changed.
    pub fn revise(&mut self) {
        self.settings.revision += 1;
    }
    /// Go on with settings kept earlier.
    pub fn adopt(&mut self, saved: Profile) {
        self.end_trial();
        self.settings.revision = saved.revision;
        self.memory.join(saved.memory);
        self.extra.extend(saved.extra);
        if !self.memory.locale.is_empty() {
            self.words = Words::new(&self.memory.locale);
        }
        self.settings.own = saved.own;
        self.settings.base = saved.base;
        self.settings.clash = None;
        self.replace(saved.config);
    }
    fn replace(&mut self, config: Config) {
        self.end_trial();
        let options = std::mem::take(&mut self.snapshot.config.options);
        let dashboard_changed = board(self.config()) != board(&config);
        self.snapshot.config = Config { options, ..config };
        if dashboard_changed {
            self.widgets_changed();
        }
        self.rebuild();
    }
    /// The service keeps `kept` now. `sent` is what it was given, when it was from here.
    /// Settings changed since then stay changed. True when something may look different.
    pub fn agreed(&mut self, sent: Option<&Config>, kept: Base) -> bool {
        let now = self.profile().config;
        let next = sent.map_or_else(|| kept.config.clone(), |s| now.follow(s, &kept.config));
        self.settings.revision = kept.revision + u64::from(!next.alike(&kept.config));
        self.settings.base = Some(kept);
        self.settings.clash = None;
        let changed = !next.alike(&now);
        if changed {
            self.replace(next);
        }
        changed
    }
    /// Take another common state to go on from, without a change of the settings.
    pub fn restart_from(&mut self, base: Base) {
        self.settings.revision = self.settings.revision.max(base.revision + 1);
        self.settings.base = Some(base);
    }
    pub fn agreed_revision(&self) -> u64 {
        self.settings.base.as_ref().map_or(0, |b| b.revision)
    }
    /// Something was changed here that the service does not keep yet.
    pub fn pending(&self) -> bool {
        let real = self.real();
        let base = self.settings.base.as_ref();
        self.settings.own && base.is_none_or(|b| !b.config.alike(real))
    }
    /// Show settings a paired device is trying out. They are never kept.
    /// `keys` are the settings the service knows: any other is not in the preview, and
    /// stays as it is.
    pub(crate) fn try_out(&mut self, config: &Value, keys: &Value, now: u64) {
        let Ok(mut config) = Config::deserialize(config) else {
            return;
        };
        if let Some(known) = keys.as_array() {
            let mut more = self.real().extra.clone();
            more.retain(|key, _| !known.iter().any(|k| k == key));
            fill(&mut config.extra, more);
        }
        let theirs = Config {
            options: self.snapshot.config.options.clone(),
            ..config
        };
        let real = std::mem::replace(&mut self.snapshot.config, theirs);
        let first = self.settings.trial.take();
        let real = first.map_or_else(|| Box::new(real), |t| t.0);
        self.settings.trial = Some((real, now + TRIAL_MS));
        self.nav.let_go();
        self.menu.close();
        self.back();
        self.rebuild();
        let text = "Preview from your phone. Any button ends it.";
        self.say(self.words.t(text), now);
    }
    /// Back to the real settings. True when something else was shown.
    pub(crate) fn end_trial(&mut self) -> bool {
        let Some((real, _)) = self.settings.trial.take() else {
            return false;
        };
        let options = std::mem::take(&mut self.snapshot.config.options);
        self.snapshot.config = Config { options, ..*real };
        self.toast = None;
        self.rebuild();
        true
    }
    pub fn trying(&self) -> bool {
        self.settings.trial.is_some()
    }
    /// The service has sent its apps and settings. Those of this Home stay, once it has any.
    pub(crate) fn keep_mine(&mut self, mine: Config) {
        if self.settings.own {
            // Options belong to the service and its manager.
            let options = std::mem::take(&mut self.snapshot.config.options);
            self.snapshot.config = Config { options, ..mine };
        } else if board(&mine) != board(self.config()) {
            self.widgets_changed();
        }
    }
    /// Settings changed here: apply them at once and hand them over to be kept.
    pub(crate) fn save(&mut self, before: Config) {
        if !std::mem::replace(&mut self.settings.own, true) {
            // The changes begin with Classic's settings, which nobody keeps as Home's own.
            self.settings.base = Some(Base {
                revision: 0,
                config: Config {
                    options: Value::Null,
                    ..before
                },
            });
        }
        self.effects
            .push(Effect::Save(Box::new(self.snapshot.config.clone())));
        self.rebuild();
    }
    pub(crate) fn edit(&mut self, change: impl FnOnce(&mut Config)) {
        self.end_trial();
        let before = self.snapshot.config.clone();
        change(&mut self.snapshot.config);
        if self.snapshot.config != before {
            if board(&before) != board(self.config()) {
                self.widgets_changed();
            }
            self.save(before);
        }
    }
    /// Whether pins are this Home's own by now, or still what the service sends.
    pub(crate) fn own_pins(&self) -> bool {
        self.settings.own
    }
}
