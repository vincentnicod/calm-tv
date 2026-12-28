//! Only in-memory effects. Neither URLs nor a device transport can be configured.
use crate::{
    profile::Snapshot,
    service::{self, Call},
};
use serde_json::{Value, json};
use std::collections::VecDeque;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Activity {
    Home,
    App,
    Hdmi,
    AirPlay,
    Suspended,
}

#[derive(Debug, PartialEq, Eq, Clone)]
pub enum Destination {
    App(String),
    Hdmi(u16),
}

#[derive(Debug, PartialEq, Eq)]
pub enum Failure {
    Offline,
    Invalid,
    Hidden,
    Unknown,
}

pub struct Simulator {
    now: u64,
    activity: Activity,
    pub reply: Option<Vec<u8>>,
    /// Sent when Home asks for the apps again. None while the service is away.
    pub sample: Option<Snapshot>,
    launches: Vec<Destination>,
    calls: Vec<Call>,
    /// Sent as the weather of any city. None while the network is away.
    pub weather: Option<Value>,
    /// The TV's HDMI ports as the service lists them.
    pub inputs: Value,
    /// Buttons of the remote given away, and the one being taught.
    pub remap: Value,
    /// What else the buttons do. `None` is a service that cannot tell presses apart.
    pub presses: Option<Value>,
    /// What the service has for the widgets of the dashboard.
    pub widgets: Value,
    /// The earlier settings the service keeps. None while it does not answer about them.
    pub copies: Option<Value>,
    /// It answers about them once, and then no more.
    pub leaves: bool,
    /// The VPN as the service reports it, with made-up servers.
    pub vpn: Value,
    /// Apps started so far and not closed.
    pub running: Vec<String>,
    /// Keys and texts a paired phone sends, oldest first.
    pub phone: VecDeque<Value>,
    /// What Home Chooser starts with. Nothing in Calm may change it.
    chosen: &'static str,
}
/// Every Home that can be visited, LG's settings and Live TV.
const SYSTEM: [&str; 5] = [
    crate::catalog::LIVE_ID,
    "com.webos.app.home",
    "com.ecklf.luma",
    "org.webosbrew.homechooser",
    "com.palm.app.settings",
];

impl Default for Simulator {
    fn default() -> Self {
        Self {
            now: 0,
            activity: Activity::Home,
            reply: Some(include_bytes!("../fixtures/home.json").to_vec()),
            sample: None,
            launches: Vec::new(),
            calls: Vec::new(),
            weather: None,
            inputs: serde_json::from_str(include_str!("../fixtures/inputs.json")).unwrap(),
            remap: json!({"buttons": [], "learning": null, "attached": true}),
            presses: None,
            widgets: Value::Null,
            copies: serde_json::from_str(include_str!("../fixtures/copies.json")).ok(),
            leaves: false,
            vpn: json!({"on": false, "kill": false, "server": "", "servers": [], "pauseFor": [],
                "state": "none", "blocked": false, "error": "", "paused": "", "pairing": null}),
            running: vec![],
            phone: VecDeque::new(),
            chosen: crate::catalog::NATIVE_ID,
        }
    }
}

impl Simulator {
    pub fn now_ms(&self) -> u64 {
        self.now
    }
    pub fn advance(&mut self, ms: u64) {
        self.now = self.now.saturating_add(ms);
    }
    pub fn transition(&mut self, activity: Activity) {
        self.activity = activity;
    }
    pub fn visible(&self) -> bool {
        self.activity == Activity::Home
    }
    pub fn snapshot(&self) -> Result<Snapshot, Failure> {
        Snapshot::decode(self.reply.as_deref().ok_or(Failure::Offline)?)
            .map_err(|_| Failure::Invalid)
    }
    pub fn chosen_home(&self) -> &str {
        self.chosen
    }
    pub fn calls(&self) -> &[Call] {
        &self.calls
    }
    /// A request the service keeps open.
    pub fn waits(&self, call: &Call) -> bool {
        call.path == "/api/phone/wait" && self.phone.is_empty()
    }
    /// The service's reply to a request, from memory. None when it does not answer.
    pub fn call(&mut self, call: &Call) -> Option<Value> {
        self.calls.push(call.clone());
        let mut state = self.snapshot().ok()?;
        let body = call.body.as_ref().unwrap_or(&Value::Null);
        let reply = match call.path.as_str() {
            "/api/uninstall" => {
                let id = body["id"].as_str().unwrap_or("");
                match state.apps.iter().find(|a| a.id == id) {
                    _ if !service::app_id(id) => json!({"error": "bad id"}),
                    None => json!({"error": "not installed"}),
                    Some(a) if a.removable != Some(true) || service::protected(id) => {
                        json!({"error": "not removable"})
                    }
                    Some(_) => {
                        state.apps.retain(|a| a.id != id);
                        json!({"returnValue": true})
                    }
                }
            }
            "/api/launch" => {
                let id = body["id"].as_str().unwrap_or("");
                let input = |d: &Value| d["appId"] == id && d["hdmiPlugIn"] == true;
                let inputs = self.inputs["devices"].as_array().unwrap();
                if !SYSTEM.contains(&id)
                    && !state.apps.iter().any(|a| a.id == id)
                    && !inputs.iter().any(input)
                {
                    return Some(json!({"returnValue": false}));
                }
                self.open(id);
                self.launches.push(Destination::App(id.into()));
                self.activity = Activity::App;
                return Some(json!({"returnValue": true}));
            }
            "/api/inputs" => return Some(self.inputs.clone()),
            "/api/system" => return Some(self.system()),
            "/api/native/guest" => {
                return Some(
                    json!({"name": "Visitors", "password": "made-up;pass", "security": "wpa"}),
                );
            }
            "/api/native/actions" if body.is_null() => {
                return Some(json!({"actions": [
                    {"id": "a1", "name": "Movie night", "ask": true, "steps": [
                        {"do": "ha", "id": "scene.example", "name": "Example scene"},
                        {"do": "picture", "value": "filmMaker"},
                        {"do": "sleep", "value": "120"},
                        {"do": "app", "id": "example.films", "name": "Example Films"}]},
                    {"id": "a2", "name": "Music", "ask": false, "steps": [{"do": "screen"}]}]}));
            }
            "/api/native/actions" => {
                let known = body["id"] == "a2" || body["confirmed"] == true;
                return Some(if known {
                    json!({"ok": true})
                } else {
                    json!({"error": "confirm"})
                });
            }
            "/api/house" if body["open"] == true => return Some(json!({"ok": true})),
            "/api/quick" => {
                let ok = body["open"] == "quick";
                return Some(if ok {
                    json!({"ok": true})
                } else {
                    json!({"error": "bad request"})
                });
            }
            path if call.body.is_none() && path.starts_with("/api/native/copies") => {
                let all = self.copies.clone()?;
                self.copies = self.copies.take().filter(|_| !self.leaves);
                // Any of them compares alike.
                let one = path.contains("?id=");
                return Some(all[if one { "compared" } else { "list" }].clone());
            }
            "/api/remap" => return Some(self.remap(body)),
            "/api/presses" => return self.presses(body),
            path if path.starts_with("/api/vpn") => return Some(self.vpn(path, body)),
            "/api/running" => {
                let apps = self.running.iter();
                let apps = apps.filter_map(|id| state.apps.iter().find(|a| a.id == *id));
                let apps: Vec<_> = apps
                    .map(|a| json!({"id": a.id, "title": a.title}))
                    .collect();
                return Some(json!({ "apps": apps }));
            }
            "/api/running/close" => {
                let before = self.running.len();
                self.running
                    .retain(|id| body["all"] != true && body["id"] != id.as_str());
                return Some(json!({"returnValue": self.running.len() < before}));
            }
            "/api/phone/wait" => return self.phone.pop_front(),
            "/api/switch/open" => {
                self.launches
                    .push(Destination::App("com.calmtv.picker".into()));
                return Some(json!({"returnValue": true}));
            }
            "/api/power/off" => {
                self.activity = Activity::Suspended;
                return None;
            }
            path if path.starts_with("/api/native/widgets?kinds=") => {
                return Some(json!({"widgets": self.widgets, "again": 60000}));
            }
            path => {
                let city = path.strip_prefix("/api/weather?city=")?;
                let mut reply = self.weather.clone()?;
                reply["city"] = city.into();
                return Some(reply);
            }
        };
        self.reply = serde_json::to_vec(&state).ok();
        Some(reply)
    }
    /// The next button is pressed as soon as somebody looks.
    fn presses(&mut self, body: &Value) -> Option<Value> {
        let kept = self.presses.as_mut()?;
        if !body["try"].is_null() {
            // Ready at the first question, and pressed twice before the second one.
            let asked = |c: &&Call| c.body.as_ref().is_some_and(|b| b["try"] == "made-up");
            let pressed = self.calls.iter().filter(asked).count() > 1;
            let first = &self.remap["buttons"][0]["code"];
            let ready = body["try"] != true;
            let last = json!({"code": first, "slot": "double", "id": "__quick", "place": "", "own": false, "taken": false});
            return Some(
                json!({"try": {"id": "made-up", "ready": ready, "blind": false, "left": 60,
                "last": if pressed { last } else { Value::Null }}}),
            );
        }
        if let (Some(code), Some(slot)) = (body["code"].as_str(), body["slot"].as_str()) {
            kept[code][slot] = body["id"].clone();
        }
        let list = self.remap["buttons"].as_array()?;
        let list = list.iter().map(|b| {
            let more = &kept[b["code"].as_str().unwrap_or_default()];
            json!({"code": b["code"], "app": b["app"], "double": more["double"], "long": more["long"],
                "apps": {"hdmi": "__lg"}})
        });
        let list: Vec<_> = list.collect();
        Some(json!({"tries": true, "undo": usize::from(!list.is_empty()), "buttons": list}))
    }
    fn remap(&mut self, body: &Value) -> Value {
        let code = body["code"].as_str();
        let state = &mut self.remap;
        let waiting = state["learning"]["state"] == "waiting";
        let app = state["learning"]["app"].clone();
        let buttons = state["buttons"].as_array_mut().unwrap();
        if body["learn"].is_string() {
            state["learning"] = json!({"app": body["learn"], "state": "waiting", "code": ""});
        } else if body["cancel"] == true {
            state["learning"] = Value::Null;
        } else if let Some(code) = code {
            if body["remove"] == true {
                buttons.retain(|b| b["code"] != code);
            } else if let Some(b) = buttons.iter_mut().find(|b| b["code"] == code) {
                b["app"] = body["app"].clone();
            }
        } else if waiting {
            let code = (600 + buttons.len()).to_string();
            buttons.retain(|b| b["app"] != app);
            buttons.push(json!({"code": code, "app": app}));
            state["learning"] = json!({"app": app, "state": "saved", "code": code});
        }
        state.clone()
    }
    /// A made-up TV that has been on for two hours.
    fn system(&self) -> Value {
        json!({
            "mem": {"total": 2030392, "used": 1582332, "available": 448060},
            "swap": {"total": 614396, "used": 359172},
            "cpu": {"use": 23, "cores": 4}, "load": [1.21, 0.98, 0.8],
            "uptime": 7319 + self.now / 1000, "temp": 61,
            "wifi": {"signal": -52, "quality": 83},
            "net": {"iface": "wlan0", "down": 2210, "up": 35},
            "storage": {"free": 1405000, "total": 2900000}, "flash": 10,
            "panel": {"hours": 3120, "refreshIn": 880, "failures": 0},
            "top": [
                {"name": "YouTube", "kb": 301200, "cpu": 8.4, "count": 2},
                {"name": "Calm TV service", "kb": 62100, "cpu": 0.3, "count": 1},
                {"name": "surface-manager", "kb": 54020, "cpu": 0, "count": 1}
            ]
        })
    }
    /// A server arrives from the phone as soon as somebody looks.
    fn vpn(&mut self, path: &str, body: &Value) -> Value {
        let state = &mut self.vpn;
        match path {
            "/api/vpn/pair" => {
                let pairing = json!({"url": "http://192.0.2.10:8770", "code": "123456"});
                state["pairing"] = pairing.clone();
                return pairing;
            }
            "/api/vpn/pair/stop" => {
                state["pairing"] = Value::Null;
                return json!({"returnValue": true});
            }
            "/api/vpn/pause-for" => {
                let list = state["pauseFor"].as_array_mut().unwrap();
                list.retain(|id| *id != body["id"]);
                if body["on"] == true {
                    list.push(body["id"].clone());
                }
                return json!({"returnValue": true, "pauseFor": list});
            }
            _ => (),
        }
        let paired = state["pairing"].is_object();
        let servers = state["servers"].as_array_mut().unwrap();
        if path == "/api/vpn/remove" {
            servers.retain(|s| s["id"] != body["id"]);
        } else if paired {
            let n = servers.len() + 1;
            let name = format!("TV-NL-{n}");
            servers.push(json!({"id": name.to_lowercase(), "name": name, "cc": "NL"}));
            state["pairing"] = Value::Null;
        }
        for key in ["on", "kill", "server"] {
            if !body[key].is_null() {
                state[key] = body[key].clone();
            }
        }
        let servers = state["servers"].as_array().unwrap();
        let none = servers.is_empty();
        if !servers.iter().any(|s| s["id"] == state["server"]) {
            state["server"] = servers.first().map_or("".into(), |s| s["id"].clone());
        }
        if none {
            state["on"] = false.into();
        }
        state["state"] = match (none, state["on"] == true) {
            (true, _) => "none",
            (_, true) => "connected",
            _ => "off",
        }
        .into();
        state.clone()
    }
    fn open(&mut self, id: &str) {
        self.running.retain(|r| r != id);
        self.running.insert(0, id.into());
    }
    pub fn launches(&self) -> &[Destination] {
        &self.launches
    }
    pub fn launch(&mut self, target: Destination) -> Result<(), Failure> {
        if !self.visible() {
            return Err(Failure::Hidden);
        }
        self.activity = match &target {
            Destination::App(id) if id.starts_with("example.") || id == "youtube.leanback.v4" => {
                Activity::App
            }
            Destination::Hdmi(1..=4) => Activity::Hdmi,
            _ => return Err(Failure::Unknown),
        };
        if let Destination::App(id) = &target {
            self.open(&id.clone());
        }
        self.launches.push(target);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn simulated_time_and_lifecycle_never_launch_on_resume() {
        let mut s = Simulator::default();
        for activity in [
            Activity::AirPlay,
            Activity::Suspended,
            Activity::Hdmi,
            Activity::App,
        ] {
            s.transition(activity);
            s.advance(500);
            assert_eq!(s.launch(Destination::Hdmi(3)), Err(Failure::Hidden));
        }
        s.transition(Activity::Home);
        assert_eq!(s.now_ms(), 2000);
        assert!(s.launches().is_empty());
        assert_eq!(
            s.launch(Destination::App("arbitrary".into())),
            Err(Failure::Unknown)
        );
        s.launch(Destination::Hdmi(3)).unwrap();
        assert!(!s.visible());
        assert_eq!(s.launches(), [Destination::Hdmi(3)]);
    }

    #[test]
    fn reads_owned_fixtures_and_models_outages() {
        let mut s = Simulator::default();
        let mut first = s.snapshot().unwrap();
        assert!(first.apps.iter().any(|app| app.input == Some(3)));
        first.config.dock.clear();
        assert_eq!(s.snapshot().unwrap().config.dock.len(), 5);
        s.reply = None;
        assert_eq!(s.snapshot(), Err(Failure::Offline));
        s.reply = Some(b"bad".to_vec());
        assert_eq!(s.snapshot(), Err(Failure::Invalid));
    }
}
