//! What the native Home asks of Classic's service: paths and bodies only. There is
//! no transport here. The desktop answers from the simulator.
use serde_json::{Value, json};

// Shared with the UI timers. The helper holds phone events for 24s, native
// relaunch events for 50s, and may run six 10s Home Assistant steps.
pub(crate) const PHONE_MS: u64 = 30_000;
pub(crate) const WANTED_MS: u64 = 60_000;
pub(crate) const ACTION_MS: u64 = 65_000;
/// Reading a few small files, for a page that says whether the service answers.
pub(crate) const STATUS_MS: u64 = 5_000;
pub(crate) const ANSWER_MS: u64 = 25_000; // includes a 20s uninstall

#[derive(Debug, Clone, PartialEq)]
pub struct Call {
    pub path: String,
    /// None is a GET request.
    pub body: Option<Value>,
}
impl Call {
    pub(crate) fn budget(&self) -> std::time::Duration {
        let ms = match self.path.split('?').next().unwrap_or_default() {
            "/api/native/wait" => WANTED_MS,
            "/api/phone/wait" => PHONE_MS,
            "/api/native/actions" if self.body.is_some() => ACTION_MS,
            "/api/apps" => 5_000,
            "/api/native" | "/api/inputs" | "/api/launch" => 8_000,
            path if path.starts_with("/icon/") || path.starts_with("/api/native/picture/") => {
                10_000
            }
            _ => ANSWER_MS,
        };
        std::time::Duration::from_millis(ms)
    }

    pub fn get(path: impl Into<String>) -> Self {
        Self {
            path: path.into(),
            body: None,
        }
    }
    pub fn post(path: impl Into<String>, body: Value) -> Self {
        Self {
            path: path.into(),
            body: Some(body),
        }
    }
    pub fn uninstall(id: &str) -> Self {
        Self::post("/api/uninstall", json!({ "id": id }))
    }
    pub fn launch(id: &str, params: Value) -> Self {
        let mut body = json!({ "id": id });
        if params.is_object() {
            body["params"] = params;
        }
        Self::post("/api/launch", body)
    }
    /// An app chosen in Find or by the phone. The service checks that it is still there.
    pub fn launch_found(id: &str) -> Self {
        Self::post("/api/launch", json!({ "id": id, "fromFind": true }))
    }
    pub fn open_switch(from_find: bool) -> Self {
        Self::post("/api/switch/open", json!({ "fromFind": from_find }))
    }
    pub fn power_off() -> Self {
        Self::post("/api/power/off", json!({}))
    }
}

/// The service's own form of an app id.
pub fn app_id(id: &str) -> bool {
    (1..=120).contains(&id.len())
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_.-".contains(&c))
}
/// Apps that keep root, updates away or a way back Home (KEEP in helper/apps.js).
/// Never offered for removal, whatever the TV says about them.
pub fn protected(id: &str) -> bool {
    matches!(
        id,
        "com.webos.app.home"
            | "com.ecklf.luma"
            | "org.webosbrew.hbchannel"
            | "org.webosbrew.safeupdate"
            | "org.webosbrew.appupdateblocker"
            | "org.webosbrew.homechooser"
    ) || id.starts_with("com.cleanyourtv.")
}
/// An action the service confirmed.
pub fn done(reply: Option<&Value>) -> bool {
    reply.is_some_and(|r| r["returnValue"] == true)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ids_and_protection() {
        assert!(app_id("youtube.leanback.v4") && app_id("a_b-c.9"));
        for bad in ["", "a b", "a/b", "é", &"x".repeat(121)] {
            assert!(!app_id(bad), "{bad}");
        }
        for id in [
            "com.cleanyourtv.calm.native",
            "com.cleanyourtv.manager",
            "org.webosbrew.hbchannel",
            "com.ecklf.luma",
        ] {
            assert!(protected(id), "{id}");
        }
        assert!(!protected("org.webosbrew.sample") && !protected("com.cleanyourtv"));
        assert!(!done(None) && !done(Some(&json!({"error": "no"}))));
        assert!(done(Some(&json!({"returnValue": true}))));
    }
}
