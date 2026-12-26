//! The Wi-Fi for guests as a code to scan. The service keeps it (helper/guest.js) and
//! gives it away only while it is on the screen. It is never part of the settings.
use crate::{
    home::{Ask, Home},
    qr::Code,
    render::{Draw, Line, Painter, Style},
    scene::{Scene, alpha, solid, wrap},
    service::Call,
};
use sdl2::{event::Event, keyboard::Keycode, pixels::Color, rect::Rect};
use serde_json::{Value, json};

/// As the service says it.
const SHOW_MS: u64 = 120_000;
/// A disk that is full or a service that is busy is not asked all the time.
const DOUBT_MS: u64 = 20_000;

pub struct Guest {
    pub name: String,
    password: String,
    view: Option<String>,
    pub revealed: bool,
    pub code: Code,
    pub until: u64,
}
// It must not end up in a log by accident.
impl std::fmt::Debug for Guest {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str("Guest")
    }
}
impl Guest {
    fn new(reply: &Value, now: u64) -> Option<Self> {
        let name = reply["name"].as_str().filter(|n| !n.is_empty())?;
        let password = reply["password"].as_str().unwrap_or("");
        Some(Self {
            code: Code::new(&joining(name, password, reply["hidden"] == true))?,
            name: name.into(),
            password: password.into(),
            view: reply["view"].as_str().map(str::to_owned),
            revealed: false,
            until: now + SHOW_MS,
        })
    }
    /// What stands for the password. Its length is not given away either.
    pub fn password(&self) -> Option<&str> {
        (!self.password.is_empty()).then_some(if self.revealed {
            &self.password
        } else {
            "••••••••"
        })
    }
}
/// The text phones understand.
pub fn joining(name: &str, password: &str, hidden: bool) -> String {
    let plain = |text: &str| -> String {
        let mark = |c| matches!(c, '\\' | ';' | ',' | ':' | '"');
        let out = text
            .chars()
            .flat_map(|c| mark(c).then_some('\\').into_iter().chain([c]));
        out.collect()
    };
    let kind = if password.is_empty() { "nopass" } else { "WPA" };
    let mut text = format!("WIFI:T:{kind};S:{};", plain(name));
    if !password.is_empty() {
        text += &format!("P:{};", plain(password));
    }
    if hidden {
        text += "H:true;";
    }
    text + ";"
}

impl Home {
    pub(crate) fn ask_guest(&mut self, now: u64) {
        if self.guest.is_some() || self.asked.iter().any(|a| a.2 == Ask::Guest) {
            return;
        }
        let call = Call::post("/api/native/guest", json!({"show": true, "guarded": true}));
        self.ask(call, Ask::Guest, now);
    }
    pub(crate) fn got_guest(&mut self, reply: Option<&Value>, now: u64) {
        let guest = reply.and_then(|r| Guest::new(r, now));
        if reply.is_none() {
            // It may have been given away, and the answer lost on its way.
            self.doubt_guest(now);
        }
        if self.nav.hidden || guest.is_none() {
            if let Some(b) = reply {
                self.guest_is_off(now, b["view"].as_str());
            }
            if self.nav.hidden {
                return;
            }
        }
        self.menu.close();
        self.guest = guest;
        if self.guest.is_none() {
            self.say(self.words.t("Could not read the guest Wi-Fi"), now);
        }
    }
    /// Take it off the screen. True when it was there. The service hears of it only when
    /// another picture has been drawn: until then the old one can still be seen.
    pub(crate) fn close_guest(&mut self) -> bool {
        // A pending response still needs its matching dismissal, even if
        // Home has returned to the foreground before that response arrives.
        if let Some((_, _, ask)) = self.asked.iter_mut().find(|a| a.2 == Ask::Guest) {
            *ask = Ask::GuestDismissed;
        }
        let Some(guest) = self.guest.take() else {
            return false;
        };
        self.guests_gone.push(guest.view);
        true
    }
    /// Home has just been drawn. True when that took a guest screen or the details of the
    /// dashboard away.
    pub fn drawn(&mut self, now: u64) -> bool {
        let gone = std::mem::take(&mut self.guests_gone);
        for view in &gone {
            self.guest_is_off(now, view.as_deref());
        }
        self.details_drawn(now) || !gone.is_empty()
    }
    pub(crate) fn guest_is_off(&mut self, now: u64, view: Option<&str>) {
        let call = Call::post("/api/native/guest", json!({"show":false,"view":view}));
        self.ask(call, Ask::GuestOff, now);
    }
    pub(crate) fn doubt_guest(&mut self, now: u64) {
        self.guest_doubt = Some(now + DOUBT_MS);
    }
    /// The screens the service still protects. There is one Home, so what it neither shows
    /// nor waits for is gone: after a crash, a lost answer or a failed dismissal.
    pub(crate) fn guests_guarded(&mut self, views: &Value, now: u64) {
        self.guest_doubt = None;
        let Some(views) = views.as_array().filter(|v| !v.is_empty()) else {
            return;
        };
        let waiting =
            |a: &(u64, u64, Ask)| matches!(a.2, Ask::Guest | Ask::GuestDismissed | Ask::GuestOff);
        // The service calls it unknown when it lost its list: that can be the one shown here.
        let lost = self.guest.is_some() && views.iter().any(|v| v == "unknown");
        if lost || !self.guests_gone.is_empty() || self.asked.iter().any(waiting) {
            return self.doubt_guest(now);
        }
        let mine = self.guest.as_ref().and_then(|g| g.view.clone());
        for view in views.iter().filter_map(Value::as_str) {
            if mine.as_deref() != Some(view) {
                self.guest_is_off(now, Some(view));
            }
        }
    }
    /// OK shows and hides the password, anything else ends it.
    pub(crate) fn guest_event(&mut self, e: &Event, repeated: bool) -> bool {
        let Some(guest) = &mut self.guest else {
            return false;
        };
        match e {
            Event::KeyDown {
                keycode: Some(Keycode::Return | Keycode::KpEnter),
                ..
            } => {
                let turn = !repeated && !guest.password.is_empty();
                guest.revealed ^= turn;
                turn
            }
            Event::KeyDown { repeat: false, .. } | Event::MouseButtonDown { .. } => {
                self.close_guest()
            }
            _ => false,
        }
    }
    /// A change on a paired device.
    pub(crate) fn guest_changed(&mut self, there: bool) {
        self.has_guest = there;
        self.refresh_lists();
        self.close_guest();
    }
}

const LEFT: i32 = 170;
const WIDTH: u32 = 800;
const PAPER: i32 = 620;
/// A name or a password over several lines without changing a character of it.
fn cut(p: &Painter, text: &str, style: Style) -> Vec<String> {
    let mut lines = vec![String::new()];
    for c in text.chars() {
        let mut longer = lines.last().unwrap().clone();
        longer.push(c);
        if p.measure(&longer, style) > WIDTH {
            lines.push(c.into());
        } else {
            *lines.last_mut().unwrap() = longer;
        }
    }
    lines
}
pub fn draw(s: &Scene, p: &mut Painter, home: &Home) -> Draw {
    let Some(guest) = &home.guest else {
        return Ok(());
    };
    let w = &home.words;
    let night = s.spec.color("colors.night");
    p.mark_private();
    p.canvas.set_draw_color(solid(night));
    p.canvas.fill_rect(None)?;

    // Black on white with the quiet margin of four modules, whatever the design is.
    let paper = Rect::new(
        1920 - 170 - PAPER,
        (1080 - PAPER) / 2,
        PAPER as u32,
        PAPER as u32,
    );
    p.rounded(paper, 40, Color::WHITE)?;
    let side = guest.code.side as i32;
    let size = PAPER / (side + 8);
    let start = |edge: i32| edge + (PAPER - size * side) / 2;
    p.canvas.set_draw_color(Color::BLACK);
    let (x0, y0) = (start(paper.x()), start(paper.y()));
    let dark =
        (0..side * side).filter(|i| guest.code.dark((i % side) as usize, (i / side) as usize));
    let dots: Vec<Rect> = dark
        .map(|i| {
            Rect::new(
                x0 + i % side * size,
                y0 + i / side * size,
                size as u32,
                size as u32,
            )
        })
        .collect();
    p.canvas.fill_rects(&dots)?;

    let ink = s.ink;
    let mut lines: Vec<(String, _, i32, Color)> = vec![];
    let mut add = |p: &Painter, text: &str, style: Style, after: i32, a: f64, exact: bool| {
        let rows = if exact {
            cut(p, text, style)
        } else {
            wrap(p, text, style, WIDTH, 3)
        };
        let last = rows.len().saturating_sub(1);
        for (i, row) in rows.into_iter().enumerate() {
            let height = (f64::from(style.size) * 1.3).round() as i32;
            lines.push((
                row,
                style,
                height + if i == last { after } else { 0 },
                alpha(ink, s.easier.soft(a)),
            ));
        }
    };
    let label = |text: &str| w.t(text).to_uppercase();
    add(
        p,
        w.t("Guest Wi-Fi"),
        s.style(700, 56., -0.02),
        16,
        1.,
        false,
    );
    let hint = w.t("Point a phone’s camera at the code to join.");
    add(p, hint, s.style(400, 26., 0.), 44, 0.72, false);
    add(p, &label("Network"), s.style(600, 17., 0.2), 6, 0.62, false);
    add(p, &guest.name, s.style(600, 40., 0.), 30, 1., true);
    if let Some(password) = guest.password() {
        add(
            p,
            &label("Password"),
            s.style(600, 17., 0.2),
            6,
            0.62,
            false,
        );
        add(p, password, s.style(600, 40., 0.), 30, 1., true);
        let key = if guest.revealed {
            "OK hides the password"
        } else {
            "OK shows the password"
        };
        add(p, w.t(key), s.style(400, 21., 0.), 0, 0.62, false);
    } else {
        add(p, w.t("No password"), s.style(400, 26., 0.), 0, 0.72, false);
    }
    let mut y = (1080 - lines.iter().map(|l| l.2).sum::<i32>()) / 2;
    for (text, style, height, color) in lines {
        let line = Line {
            x: LEFT,
            y,
            width: WIDTH,
            height: u32::from(style.size) * 13 / 10,
            align: 0.,
        };
        p.line(&text, style, line, color)?;
        y += height;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{home::Effect, store::Store, words::Words};

    #[test]
    fn what_is_under_way_or_not_drawn_over_is_not_ended() {
        let mut home = Home::new(Default::default(), Store::open(None), Words::new("en-GB"));
        let off = |home: &mut Home| -> Vec<Value> {
            let calls = home.take_effects().into_iter().filter_map(|e| match e {
                Effect::Call { call, .. } => call.body,
                _ => None,
            });
            calls.filter(|b| b["show"] == false).collect()
        };
        let guarded = json!(["first"]);
        let last = |home: &Home| home.asked.last().unwrap().0;
        // The code is on its way, with an id Home does not know yet.
        home.ask_guest(0);
        home.guests_guarded(&guarded, 1);
        assert_eq!(off(&mut home), [Value::Null; 0]);
        assert!(home.guest_doubt.is_some(), "but asked about later");
        let reply = json!({"name":"Test","password":"dummy-pass","view":"first"});
        let token = last(&home);
        home.answer(token, Some(&reply), 2);
        home.guests_guarded(&guarded, 3);
        assert_eq!(off(&mut home), [Value::Null; 0]);
        // Taken away, and nothing drawn since.
        assert!(home.close_guest());
        home.guests_guarded(&guarded, 5);
        assert_eq!(off(&mut home), [Value::Null; 0]);
        assert!(home.drawn(6) && !home.drawn(7));
        assert_eq!(off(&mut home), [json!({"show":false,"view":"first"})]);
        // The answer to a reveal is lost: Home asks what there is.
        let token = last(&home);
        home.answer(token, Some(&json!({"ok":true})), 8);
        home.ask_guest(9);
        let token = last(&home);
        home.answer(token, None, 10);
        assert!(home.guest_doubt.is_some());
        home.guests_guarded(&json!(["lost"]), 11);
        assert_eq!(off(&mut home), [json!({"show":false,"view":"lost"})]);
    }
    #[test]
    fn a_late_reveal_after_replacement_only_releases_its_own_guard() {
        let mut home = Home::new(Default::default(), Store::open(None), Words::new("en-GB"));
        home.ask_guest(0);
        let token = home.asked.iter().find(|a| a.2 == Ask::Guest).unwrap().0;
        home.take_effects();
        home.guest_changed(true);
        let old = json!({"name":"Old","password":"dummy-old","view":"first"});
        home.answer(token, Some(&old), 2);
        assert!(home.guest.is_none());
        assert!(home.take_effects().iter().any(|e| matches!(e,Effect::Call{call,..} if call.body==Some(json!({"show":false,"view":"first"})))));
    }
}
