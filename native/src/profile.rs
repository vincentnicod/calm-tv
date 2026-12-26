//! Owned copies of Classic's GET /api/apps response and native editing profile.
//! Service version strings are informational. Only our own envelope has a schema
//! version. This module never posts settings or opens a Classic configuration file.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

pub type Extra = BTreeMap<String, Value>;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub apps: Vec<App>,
    #[serde(default)]
    pub config: Config,
    #[serde(default)]
    pub usage: BTreeMap<String, f64>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub version: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub switch_available: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub phone_remote: bool,
    /// The device behind the HDMI card: name, port and whether it is on. Never saved.
    #[serde(skip)]
    pub card: Option<(String, u16, bool)>,
    #[serde(flatten)]
    pub extra: Extra,
}

/// What this Home remembers for itself, apart from the settings: Classic's
/// localStorage. Nothing here comes from a search.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Memory {
    /// The TV's language, as the service last read it.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub locale: String,
    #[serde(deserialize_with = "or_usual")]
    pub find_layout: crate::finder::Layout,
    /// The HDMI port opened last from here.
    pub last_port: u16,
    pub inputs: Vec<crate::find::Input>,
    #[serde(flatten)]
    pub extra: Extra,
}
/// A keyboard that a newer version chose is no reason to lose all settings.
fn or_usual<'de, D: serde::Deserializer<'de>>(from: D) -> Result<crate::finder::Layout, D::Error> {
    let kept = Value::deserialize(from)?;
    Ok(serde_json::from_value(kept).unwrap_or_default())
}

impl Memory {
    /// Take over what a kept copy remembers, but nothing that was seen here since.
    pub fn join(&mut self, kept: Self) {
        let new = Self::default();
        if self.locale.is_empty() {
            self.locale = kept.locale;
        }
        if self.find_layout == new.find_layout {
            self.find_layout = kept.find_layout;
        }
        if self.last_port == new.last_port {
            self.last_port = kept.last_port;
        }
        if self.inputs.is_empty() {
            self.inputs = kept.inputs;
        }
        fill(&mut self.extra, kept.extra);
    }
}

/// Add what is not there yet.
pub(crate) fn fill(all: &mut Extra, more: Extra) {
    for (key, value) in more {
        all.entry(key).or_insert(value);
    }
}

impl Snapshot {
    pub fn decode(bytes: &[u8]) -> serde_json::Result<Self> {
        serde_json::from_slice(bytes)
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct App {
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub input: Option<u16>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub off: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub removable: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub system_app: Option<bool>,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Tile {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Config {
    pub dock: Vec<String>,
    pub hidden: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sort: Option<String>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub tiles: BTreeMap<String, Tile>,
    /// An absent toolbar uses Classic's defaults. An empty one hides all optional buttons.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub topbar: Option<Vec<Value>>,
    #[serde(skip_serializing_if = "Value::is_null")]
    pub options: Value,
    #[serde(skip_serializing_if = "Value::is_null")]
    pub theme: Value,
    #[serde(flatten, deserialize_with = "without_secrets")]
    pub extra: Extra,
}

/// Settings of the service that hold tokens and keys. It leaves them out of its
/// replies. Home drops them as well, so they can never reach its own files.
const SECRET: [&str; 3] = ["voice", "notifyApi", "vpn"];
fn without_secrets<'de, D: serde::Deserializer<'de>>(from: D) -> Result<Extra, D::Error> {
    let mut extra = Extra::deserialize(from)?;
    extra.retain(|key, _| !SECRET.contains(&key.as_str()));
    Ok(extra)
}

fn alike(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(a), Value::Number(b)) => a == b || a.as_f64() == b.as_f64(),
        (Value::Array(a), Value::Array(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(a, b)| alike(a, b))
        }
        (Value::Object(a), Value::Object(b)) => {
            a.len() == b.len() && a.iter().all(|(k, v)| b.get(k).is_some_and(|w| alike(v, w)))
        }
        _ => a == b,
    }
}

impl Config {
    pub fn live_on(&self) -> bool {
        self.options["liveTv"] != false
    }

    /// The same settings. The service's own options and how a number is written do not count.
    pub fn alike(&self, other: &Self) -> bool {
        alike(&self.value(), &other.value())
    }
    fn value(&self) -> Value {
        let mut value = serde_json::to_value(self).unwrap_or_default();
        if let Some(all) = value.as_object_mut() {
            all.remove("options");
        }
        value
    }
    /// These settings moved on from `sent` while the service made `kept` of it: `kept`
    /// with what changed here since.
    pub fn follow(&self, sent: &Self, kept: &Self) -> Self {
        let (now, sent, mut all) = (self.value(), sent.value(), kept.value());
        let names = [&now, &sent].map(|v| v.as_object().cloned().unwrap_or_default());
        for key in names.iter().flat_map(|n| n.keys()) {
            if alike(&now[key], &sent[key]) {
                continue;
            }
            match now.get(key) {
                Some(v) => all[key] = v.clone(),
                None => drop(all.as_object_mut().and_then(|a| a.remove(key))),
            }
        }
        serde_json::from_value(all).unwrap_or_else(|_| self.clone())
    }

    pub fn dock_limit(&self) -> usize {
        // Classic's theme schema accepts 3..=8 entries and defaults to four.
        self.theme["dockN"]
            .as_u64()
            .filter(|n| (3..=8).contains(n))
            .unwrap_or(4) as usize
    }
}

/// The settings that Home and the service had in common last. What differs from them was
/// changed here and is not kept there yet.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Base {
    #[serde(default)]
    pub revision: u64,
    pub config: Config,
}

/// Local working data only. This can contain opaque settings, so a future
/// shareable backup must select its own allowed fields instead of dumping it.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Profile {
    /// Counts the changes. The higher one of two copies is the later one.
    pub revision: u64,
    /// The settings were changed here, so the service's own no longer replace them.
    /// Until then `config` is what the service had last, for the first picture.
    pub own: bool,
    pub config: Config,
    pub memory: Memory,
    /// Only in the file here: the service is told it apart from the settings.
    pub base: Option<Base>,
    pub extra: Extra,
}

impl Profile {
    pub fn import(snapshot: &Snapshot) -> Self {
        Self {
            config: snapshot.config.clone(),
            ..Self::default()
        }
    }

    pub fn encode(&self) -> serde_json::Result<Vec<u8>> {
        serde_json::to_vec(self)
    }
    pub fn decode_value(value: &Value) -> Option<Self> {
        Self::decode(value.to_string().as_bytes()).ok()
    }

    pub fn decode(bytes: &[u8]) -> serde_json::Result<Self> {
        let saved: Envelope<Config, Memory, Base, Extra> = serde_json::from_slice(bytes)?;
        if saved.schema_version != SCHEMA {
            return Err(serde::de::Error::custom(
                "unsupported native profile schema",
            ));
        }
        Ok(Self {
            revision: saved.revision,
            own: saved.own,
            config: saved.config,
            memory: saved.memory,
            base: saved.base,
            extra: saved.extra,
        })
    }
}

const SCHEMA: u32 = 1;
fn is_default<T: Default + PartialEq>(value: &T) -> bool {
    *value == T::default()
}
impl Serialize for Profile {
    fn serialize<S: serde::Serializer>(&self, to: S) -> Result<S::Ok, S::Error> {
        Envelope {
            schema_version: SCHEMA,
            revision: self.revision,
            own: self.own,
            config: &self.config,
            memory: self.memory.clone(),
            base: self.base.clone(),
            extra: &self.extra,
        }
        .serialize(to)
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Envelope<C, M: Default + PartialEq, B, E> {
    schema_version: u32,
    #[serde(default, skip_serializing_if = "is_default")]
    revision: u64,
    #[serde(default, skip_serializing_if = "is_default")]
    own: bool,
    config: C,
    #[serde(default, skip_serializing_if = "is_default")]
    memory: M,
    #[serde(default = "Option::default", skip_serializing_if = "Option::is_none")]
    base: Option<B>,
    #[serde(flatten)]
    extra: E,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn secrets_of_the_service_are_never_kept() {
        let token = json!({"token": "made-up-secret"});
        let config = json!({"dock": ["a"], "place": {"lat": 1}, "voice": {"ha": token},
            "notifyApi": token, "vpn": token});
        let reply = json!({"apps": [], "config": config});
        let snapshot = Snapshot::decode(reply.to_string().as_bytes()).unwrap();
        assert_eq!(snapshot.config.extra["place"]["lat"], 1);
        let saved = Profile::import(&snapshot).encode().unwrap();
        let old = json!({"schemaVersion": 1, "config": config}).to_string();
        let old = Profile::decode(old.as_bytes()).unwrap().encode().unwrap();
        for text in [saved, old, serde_json::to_vec(&snapshot).unwrap()] {
            assert!(!String::from_utf8(text).unwrap().contains("made-up-secret"));
        }
    }
    #[test]
    fn classic_service_fixture_round_trips() {
        let replies: Value =
            serde_json::from_str(include_str!("../../tools/test/golden/api.json")).unwrap();
        let body = &replies["apps"]["body"];
        let response = Snapshot::decode(&serde_json::to_vec(body).unwrap()).unwrap();
        assert_eq!(response.apps[0].id, "netflix");
        assert_eq!(response.apps[0].removable, Some(false));
        assert_eq!(response.config.dock_limit(), 5);
        assert!(response.config.live_on() && response.switch_available);
        assert_eq!(serde_json::to_value(&response).unwrap(), *body);
    }

    #[test]
    fn isolated_import_preserves_unknown_fields_and_omits_session_data() {
        let response = Snapshot::decode(br#"{
            "apps":[{"id":"demo.input","input":3,"off":true,"futureApp":9}],
            "config":{"dock":["demo.input"], "topbar":[], "tiles":{"demo.input":{"label":"Game","futureTile":42}},
                      "options":{"liveTv":false,"future":[42]}, "futureConfig":{"group":1}},
            "version":"newer-service","phoneRemote":true,"futureApi":12,"usage":{"demo.input":0.25}
        }"#).unwrap();
        assert!(response.apps[0].off);
        assert_eq!(response.apps[0].input, Some(3));
        assert_eq!(response.apps[0].extra["futureApp"], 9);
        assert_eq!(response.extra["futureApi"], 12);
        assert_eq!(response.usage["demo.input"], 0.25);
        let mut working = Profile::import(&response);
        working.config.dock.clear();
        working.config.options["future"][0] = json!(5);
        assert_eq!(response.config.dock, ["demo.input"]);
        assert_eq!(response.config.options["future"][0], 42);

        let bytes = working.encode().unwrap();
        let saved: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(saved.as_object().unwrap().len(), 2);
        assert_eq!(saved["schemaVersion"], 1);
        assert_eq!(saved["config"]["tiles"]["demo.input"]["futureTile"], 42);
        assert_eq!(saved["config"]["futureConfig"]["group"], 1);
        assert!(!working.config.live_on());
        assert_eq!(working.config.topbar, Some(vec![]));
        assert_eq!(Profile::decode(&bytes).unwrap(), working);
    }

    #[test]
    fn a_keyboard_of_a_newer_version_does_not_cost_the_settings() {
        let text = r#"{"schemaVersion":1,"config":{"sort":"alpha"},"memory":{"findLayout":"AZERTY","lastPort":3}}"#;
        let saved = Profile::decode(text.as_bytes()).unwrap();
        assert_eq!(saved.config.sort.as_deref(), Some("alpha"));
        assert_eq!(saved.memory.last_port, 3);
        assert_eq!(saved.memory.find_layout, crate::finder::Layout::default());
    }
    #[test]
    fn a_kept_memory_fills_only_what_is_missing() {
        let read = |v: Value| serde_json::from_value::<Memory>(v).unwrap();
        let mut now = read(json!({"lastPort": 1, "both": "here"}));
        now.join(read(json!({"lastPort": 2, "both": "there", "later": [1]})));
        assert_eq!(now.last_port, 1);
        assert_eq!(
            (&now.extra["both"], &now.extra["later"]),
            (&json!("here"), &json!([1]))
        );
    }
    #[test]
    fn rejects_incompatible_and_malformed_profiles() {
        for invalid in [
            r#"{"schemaVersion":0,"config":{}}"#,
            r#"{"schemaVersion":2,"config":{}}"#,
            r#"{"schemaVersion":"1","config":{}}"#,
            r#"{"schemaVersion":1,"config":{"dock":"wrong"}}"#,
            r#"{"schemaVersion":1}"#,
            r#"{"config":{}}"#,
            "{",
        ] {
            assert!(Profile::decode(invalid.as_bytes()).is_err(), "{invalid}");
        }
        assert!(Snapshot::decode(br#"{"error":"unavailable"}"#).is_err());
        assert!(Snapshot::decode(br#"{"apps":[{"title":"missing id"}]}"#).is_err());
    }

    #[test]
    fn defaults_and_future_profile_fields_survive() {
        let p =
            Profile::decode(br#"{"schemaVersion":1,"extraSection":[null],"config":{}}"#).unwrap();
        assert!(p.config.live_on());
        assert_eq!(p.config.dock_limit(), 4);
        assert_eq!(p.config.topbar, None);
        assert_eq!(p.extra["extraSection"], json!([null]));
        assert_eq!(Profile::decode(&p.encode().unwrap()).unwrap(), p);
        let config: Config =
            serde_json::from_str(include_str!("../../config.example.json")).unwrap();
        assert_eq!(config.topbar.unwrap()[2]["app"], "com.palm.app.settings");
    }
}
