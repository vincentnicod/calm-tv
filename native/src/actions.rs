//! The named actions of the service (helper/actions.js), made on a paired device. Home
//! shows their names, asks before a sensitive one and shows what an action would do.
//! It sends the id and the version whose steps were on the screen, never the steps, and
//! nothing at all for the preview.
use crate::{
    home::{Ask, Command, Home},
    menu::{Item, Page},
    service::Call,
    words::Words,
};
use serde::Deserialize;
use serde_json::{Value, json};

const PATH: &str = "/api/native/actions";
const MARK: &str = "actions";

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "do", rename_all = "lowercase")]
enum Step {
    Ha { id: String, name: String },
    App { name: String },
    Picture { value: String },
    Sound { value: String },
    Sleep { value: String },
    Screen,
}
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Named {
    id: String,
    /// Names these steps. An older service has none.
    #[serde(default)]
    version: Option<String>,
    name: String,
    ask: bool,
    steps: Vec<Step>,
}
#[derive(Debug, Clone, PartialEq)]
pub enum Do {
    Press(String),
    /// A button of its own at the top. What it does now is only known to the service.
    Button(String),
    /// What it would do, with a way to do it.
    Show(String),
    /// Somebody saw the steps of this version and agreed.
    Run(String, Option<String>),
}

/// What a button that runs one is called in the settings, before the id: at the top of Home.
pub const BUTTON: &str = "act.";
/// And on the remote.
pub const TARGET: &str = "__act.";

/// The ids and names the service said with its greeting or since.
pub(crate) fn names(list: &Value) -> Option<Vec<(String, String)>> {
    let text = |v: &Value| v.as_str().map(str::to_owned);
    let one = |a: &Value| Some((text(&a["id"])?, text(&a["name"])?));
    Some(list.as_array()?.iter().filter_map(one).collect())
}

impl Step {
    fn row(&self, number: usize, w: Words) -> Item<Command> {
        let (what, which) = match self {
            Self::Ha { id, name } if id.starts_with("script.") => ("Script", name.clone()),
            Self::Ha { name, .. } => ("Scene", name.clone()),
            Self::App { name } => ("Open", name.clone()),
            Self::Picture { value } => ("Picture", spaced(value)),
            Self::Sound { value } => ("Sound", spaced(value)),
            Self::Sleep { value } if value == "off" => ("Sleep timer", w.t("Off").into()),
            Self::Sleep { value } => ("Sleep timer", format!("{value} min")),
            Self::Screen => ("Screen off, sound on", String::new()),
        };
        Item::note(format!("{number}. {}", w.t(what))).detail(which)
    }
}
/// LG's name of a mode with its words apart: `filmMaker` reads "film maker".
fn spaced(value: &str) -> String {
    let mut out = String::new();
    for c in value.chars() {
        if c.is_uppercase() && !out.is_empty() {
            out.push(' ');
        }
        out.extend(c.to_lowercase());
    }
    out.replace('_', " ")
}

impl Home {
    /// The list is read each time, and only then.
    pub(crate) fn open_actions(&mut self, now: u64) {
        let w = self.words;
        // A saved button can still be there with a service that has none.
        if self.has_actions == Some(false) {
            return self.say(w.t("Actions are not available"), now);
        }
        let rows = vec![Item::note(w.t("Reading..."))];
        self.menu.open(Page::new(w.t("Actions"), rows).mark(MARK));
        self.ask(Call::get(PATH), Ask::Actions, now);
    }
    pub(crate) fn got_actions(&mut self, reply: Option<&Value>) {
        let w = self.words;
        let list = reply.map(|r| &r["actions"]).and_then(Value::as_array);
        let known = list.is_some();
        // One this Home cannot read is left out, the others stay.
        let list = list.into_iter().flatten();
        self.actions = list
            .filter_map(|a| serde_json::from_value(a.clone()).ok())
            .collect();
        let mut rows: Vec<_> = self
            .actions
            .iter()
            .map(|a| {
                Item::new(a.name.clone(), Command::Act(Do::Press(a.id.clone())))
                    .detail(if a.ask { w.t("Asks first") } else { "" })
                    .hold(Command::Act(Do::Show(a.id.clone())))
                    .stay()
            })
            .collect();
        if rows.is_empty() {
            let text = if known {
                "Make them on a paired device"
            } else {
                "No data right now"
            };
            rows.push(Item::note(w.t(text)));
        }
        // Somebody may have left the page meanwhile.
        if let Some(page) = self.menu.page_mut().filter(|p| p.mark == MARK) {
            *page = Page::new(w.t("Actions"), rows).mark(MARK);
        }
    }
    pub(crate) fn run_action(&mut self, what: Do, now: u64) {
        if let Do::Button(id) = what {
            return self.press_action(id, now);
        }
        let (Do::Button(id) | Do::Press(id) | Do::Show(id) | Do::Run(id, _)) = &what;
        let Some(action) = self.actions.iter().find(|a| a.id == *id).cloned() else {
            return;
        };
        let w = self.words;
        // Another service answers now than the one the list is from.
        if self.has_actions == Some(false) {
            self.menu.close();
            return self.say(w.t("Actions are not available"), now);
        }
        let (agreed, version) = match what {
            Do::Run(_, seen) => (true, seen),
            Do::Press(_) if !action.ask => (false, action.version),
            _ => return self.show_action(action),
        };
        if self.action_runs() {
            return self.say(w.t("Another action is still running"), now);
        }
        self.menu.close();
        self.say(format!("{}...", action.name), now);
        let body = json!({"id": action.id, "confirmed": agreed, "version": version});
        self.ask(Call::post(PATH, body), Ask::Action(action.id), now);
    }
    /// True when it says something new. Buttons and lists that name them follow.
    pub(crate) fn name_actions(&mut self, list: Option<Vec<(String, String)>>) -> bool {
        if self.named == list {
            return false;
        }
        self.named = list;
        self.refresh_lists();
        true
    }
    fn action_runs(&self) -> bool {
        let one = |a: &Ask| matches!(a, Ask::Action(_) | Ask::Pressed(_));
        self.asked.iter().any(|a| one(&a.2))
    }
    /// Sent without a yes: the service runs it at once, or answers with the steps to ask about.
    fn press_action(&mut self, id: String, now: u64) {
        let w = self.words;
        if self.has_actions == Some(false) {
            return self.say(w.t("Actions are not available"), now);
        }
        if self.action_runs() {
            return self.say(w.t("Another action is still running"), now);
        }
        self.say(format!("{}...", self.action_name(&id)), now);
        let body = json!({"id": id, "confirmed": false});
        self.ask(Call::post(PATH, body), Ask::Pressed(id), now);
    }
    pub(crate) fn action_pressed(&mut self, id: &str, reply: Option<&Value>, now: u64) {
        let asks = reply.filter(|r| r["error"] == "confirm");
        let action = asks.and_then(|r| serde_json::from_value::<Named>(r["action"].clone()).ok());
        let Some(action) = action else {
            return self.action_done(id, reply, now);
        };
        if self.nothing_open() {
            self.actions.retain(|a| a.id != action.id);
            self.actions.push(action.clone());
            self.show_action(action);
        }
    }
    /// The name it has now. One that is gone keeps no name.
    pub(crate) fn action_name(&self, id: &str) -> String {
        let named = self.named.iter().flatten().find(|a| a.0 == id);
        named.map_or_else(|| self.words.t("Removed action").into(), |a| a.1.clone())
    }
    /// True when the service said its actions and this is none of them.
    pub(crate) fn action_gone(&self, id: &str) -> bool {
        let list = self.named.as_ref();
        list.is_some_and(|l| !l.iter().any(|a| a.0 == id))
    }
    fn show_action(&mut self, action: Named) {
        let w = self.words;
        // Cancel comes first, so a second OK does nothing harmful.
        let run = Do::Run(action.id, action.version);
        let mut rows = vec![
            Item::new(w.t("Cancel"), Command::Nothing),
            Item::new(w.t("Yes, run it"), Command::Act(run)),
        ];
        let steps = action.steps.iter().enumerate();
        rows.extend(steps.map(|(i, s)| s.row(i + 1, w)));
        self.menu.open(Page::new(action.name, rows));
    }
    pub(crate) fn action_done(&mut self, id: &str, reply: Option<&Value>, now: u64) {
        let w = self.words;
        let name = self.actions.iter().find(|a| a.id == id);
        let name = name.map_or_else(|| self.action_name(id), |a| a.name.clone());
        let text = match reply {
            Some(r) if r["ok"] == true => format!("{name}: {}", w.t("Done")),
            // Changed on a paired device since it was on the screen: the steps as they are now.
            Some(r) if r["error"] == "confirm" => {
                self.say(w.t("It was changed. Look at it again"), now);
                if !self.nothing_open() {
                    return;
                }
                let Ok(new) = serde_json::from_value::<Named>(r["action"].clone()) else {
                    return self.open_actions(now);
                };
                if let Some(old) = self.actions.iter_mut().find(|a| a.id == new.id) {
                    *old = new.clone();
                }
                return self.show_action(new);
            }
            Some(r) if r["error"] == "step" => {
                let number = r["done"].as_u64().unwrap_or(0) + 1;
                let text = w
                    .t("Step %s did not work")
                    .replace("%s", &number.to_string());
                format!("{name}: {text}")
            }
            Some(r) if r["error"] == "busy" => w.t("Another action is still running").into(),
            _ => format!("{name}: {}", w.t("Could not run it")),
        };
        self.say(text, now);
    }
}
