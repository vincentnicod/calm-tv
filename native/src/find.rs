//! Search in the installed apps and inputs. Pure: no text or result is stored.
//! Matches app/src/js/find.js (tests/find.rs runs both).
use crate::{catalog::Catalog, profile::Snapshot, words::Words};
use icu_normalizer::DecomposingNormalizerBorrowed;
use std::collections::HashSet;

/// Text as it is compared: no case, accents, spaces or punctuation.
pub fn fold(text: &str) -> String {
    let nfd = DecomposingNormalizerBorrowed::new_nfd();
    let mut out = String::new();
    for c in nfd.normalize(&text.to_lowercase()).chars() {
        match c {
            '\u{300}'..='\u{36f}' | '\u{2000}'..='\u{206f}' => (),
            'ß' => out.push_str("ss"),
            'œ' => out.push_str("oe"),
            'æ' => out.push_str("ae"),
            c if c.is_ascii_punctuation() || c.is_whitespace() || c == '\u{feff}' => (),
            c => out.push(c),
        }
    }
    out
}
fn system(id: &str) -> bool {
    let id = id.to_ascii_lowercase();
    ["com.webos.", "com.palm.", "com.lge.", "org.webosports."]
        .iter()
        .any(|p| id.starts_with(p))
}
/// Management tools and the launcher itself never show up in results.
fn internal(id: &str) -> bool {
    let id = id.to_ascii_lowercase();
    ["__", "com.cleanyourtv.", "org.webosbrew."]
        .iter()
        .any(|p| id.starts_with(p))
        || id.split('.').any(|part| {
            matches!(
                part,
                "settings"
                    | "devmode"
                    | "developer"
                    | "shell"
                    | "terminal"
                    | "hbchannel"
                    | "safeupdate"
                    | "appupdateblocker"
            )
        })
}

/// An HDMI input as the service reports it.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Input {
    pub app_id: String,
    pub port: u16,
    pub label: String,
    pub hdmi_plug_in: Option<bool>,
    pub hdmi_signal_exist: Option<bool>,
    pub activate: Option<bool>,
}
impl Input {
    /// The usable devices of the service's reply.
    pub fn list(reply: &serde_json::Value) -> Vec<Self> {
        let devices = reply["devices"].as_array().into_iter().flatten();
        devices
            .filter_map(|d| {
                let port = &d["port"];
                let port = port
                    .as_u64()
                    .or_else(|| port.as_str()?.trim().parse().ok())
                    .and_then(|n| u16::try_from(n).ok())
                    .filter(|&n| n > 0)?;
                let id = d["appId"]
                    .as_str()
                    .filter(|id| crate::service::app_id(id))?;
                Some(Self {
                    app_id: id.into(),
                    port,
                    label: d["label"].as_str().unwrap_or("").into(),
                    hdmi_plug_in: d["hdmiPlugIn"].as_bool(),
                    hdmi_signal_exist: d["hdmiSignalExist"].as_bool(),
                    activate: d["activate"].as_bool(),
                })
            })
            .collect()
    }
    pub fn port_name(&self) -> String {
        format!("HDMI {}", self.port)
    }
    /// The device's own name, else the port.
    pub fn name(&self) -> String {
        let port = self.port_name();
        let label = self.label.trim();
        let plain = |v: &str| v.split_whitespace().collect::<String>().to_uppercase();
        if label.is_empty() || plain(label) == plain(&port) {
            port
        } else {
            label.into()
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    pub id: String,
    pub label: String,
    pub input: Option<u16>,
    name: String,
    alias: String,
    port: String,
}
/// Everything that can be found, connected inputs first.
pub fn entries(s: &Snapshot, inputs: &[Input], words: &Words) -> Vec<Entry> {
    // Every app with its displayed name. Order and dock do not matter here.
    let named = Catalog::build(s, 0, words);
    let mut seen: HashSet<String> = HashSet::new();
    let mut out = vec![];
    let mut add = |id: &str, title: &str, label: &str, input: Option<u16>| {
        let known = |c: u8| c.is_ascii_alphanumeric() || b"_.-".contains(&c);
        let port = input.map(|n| format!("HDMI {n}"));
        if id.is_empty()
            || id.len() > 120
            || !id.bytes().all(known)
            || s.config.hidden.iter().any(|h| h == id)
            || seen.contains(id)
            || internal(id)
            || (system(id) && input.is_none_or(|n| id != format!("com.webos.app.hdmi{n}")))
            || label.is_empty()
            || port.as_deref().is_some_and(|p| fold(label) == fold(p))
        {
            return;
        }
        seen.insert(id.into());
        out.push(Entry {
            id: id.into(),
            label: label.into(),
            input,
            name: fold(label),
            alias: fold(title),
            port: port.map(|p| fold(&p)).unwrap_or_default(),
        });
    };
    let custom = |id: &str| {
        s.config
            .tiles
            .get(id)
            .and_then(|t| t.label.clone())
            .filter(|l| !l.is_empty())
    };
    let mut gone = HashSet::new();
    for d in inputs.iter().filter(|d| d.port > 0) {
        if d.hdmi_plug_in == Some(false) || d.hdmi_signal_exist == Some(false) {
            gone.insert(d.app_id.as_str());
        } else {
            let name = d.name();
            let label = custom(&d.app_id).unwrap_or_else(|| name.clone());
            add(&d.app_id, &name, &label, Some(d.port));
        }
    }
    for a in &s.apps {
        let flag = |key: &str, on: bool| a.extra.get(key).is_some_and(|v| v == on);
        if a.off
            || a.system_app == Some(true)
            || flag("visible", false)
            || flag("sys", true)
            || gone.contains(a.id.as_str())
        {
            continue;
        }
        let label = named.find(&a.id).map_or(a.title.as_str(), |c| &c.label);
        add(&a.id, &a.title, label, a.input.filter(|&n| n > 0));
    }
    out
}
/// Best matches first: the whole name, its start, inside it, then other names of the app.
pub fn search(list: &[Entry], query: &str, s: &Snapshot, words: &Words) -> Vec<Entry> {
    let q = fold(query);
    let order = words.collator();
    let usage = |e: &Entry| s.usage.get(&e.id).copied().unwrap_or_default();
    let mut found: Vec<_> = list
        .iter()
        .filter_map(|e| {
            let at = e.name.find(&q);
            let rank = match at {
                _ if q.is_empty() || e.name == q => 0,
                Some(0) => 1,
                Some(_) => 2,
                None => 3,
            };
            (at.is_some() || e.alias.contains(&q) || e.port.contains(&q)).then_some((rank, e))
        })
        .collect();
    found.sort_by(|(a, x), (b, y)| {
        a.cmp(b)
            .then(usage(y).total_cmp(&usage(x)))
            .then_with(|| order.compare(&x.label, &y.label))
    });
    found.into_iter().map(|(_, e)| e.clone()).collect()
}
