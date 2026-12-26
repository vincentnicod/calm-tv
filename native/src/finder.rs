//! Find on screen: a keyboard, the results and one focus over both. Pure state, as
//! app/src/js/find.js (tests/steps.rs plays both). The text typed is never kept.
use crate::{
    find::{Entry, Input, entries, fold, search},
    navigation::{Position, map_col},
    profile::Snapshot,
    words::Words,
};
use sdl2::keyboard::{Keycode, Mod};

/// Results on screen.
pub const SHOWN: usize = 5;
/// The row of a `Position` that means a result, below the keyboard's five rows.
pub const RESULTS: usize = 5;
const LONGEST: usize = 64;

#[derive(Clone, Copy, Debug, Default, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum Layout {
    #[default]
    Qwertz,
    Qwerty,
}
impl Layout {
    pub fn name(self) -> &'static str {
        match self {
            Self::Qwertz => "QWERTZ",
            Self::Qwerty => "QWERTY",
        }
    }
    fn letters(self) -> [&'static str; 4] {
        match self {
            Self::Qwertz => ["1234567890", "QWERTZUIOPÜ", "ASDFGHJKLÖÄ", "YXCVBNM"],
            Self::Qwerty => ["1234567890", "QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM"],
        }
    }
}
/// What is searched.
pub struct Source<'a> {
    pub snapshot: &'a Snapshot,
    pub inputs: &'a [Input],
    pub words: &'a Words,
}
impl Source<'_> {
    fn entries(&self) -> Vec<Entry> {
        entries(self.snapshot, self.inputs, self.words)
    }
}
#[derive(Debug, PartialEq)]
pub enum Outcome {
    Ignored,
    Changed,
    Closed,
    Open(Entry),
}

pub struct Finder {
    pub layout: Layout,
    pub query: String,
    /// Back returns to Switch when it was opened from there.
    pub from_switch: bool,
    key: Position,
    selected: Option<usize>,
    start: usize,
    list: Vec<Entry>,
    found: Vec<Entry>,
    last_key: Option<u64>,
}
impl Finder {
    pub fn new(layout: Layout, from_switch: bool) -> Self {
        Self {
            layout,
            query: String::new(),
            from_switch,
            key: Position { row: 1, col: 0 },
            selected: None,
            start: 0,
            list: vec![],
            found: vec![],
            last_key: None,
        }
    }
    /// Show the results for this text. The first one gets the focus.
    pub fn open(&mut self, text: &str, src: &Source) {
        self.list = src.entries();
        self.edit(text.into(), true, src);
    }
    pub fn found(&self) -> &[Entry] {
        &self.found
    }
    /// The results on screen, with their number among all.
    pub fn window(&self) -> std::ops::Range<usize> {
        self.start..(self.start + SHOWN).min(self.found.len())
    }
    pub fn focus(&self) -> Position {
        match self.selected {
            Some(i) => Position {
                row: RESULTS,
                col: i - self.start,
            },
            None => self.key,
        }
    }
    /// The captions of a row of keys. The key without one deletes a letter.
    pub fn keys(&self, row: usize, words: &Words) -> Vec<String> {
        match self.layout.letters().get(row) {
            Some(letters) => letters.chars().map(String::from).collect(),
            None => vec![
                format!("{} ⇄", self.layout.name()),
                words.t("Space").into(),
                String::new(),
                words.t("Clear search").into(),
            ],
        }
    }
    fn width(&self, row: usize) -> usize {
        self.layout
            .letters()
            .get(row)
            .map_or(4, |l| l.chars().count())
    }
    fn edit(&mut self, text: String, first: bool, src: &Source) {
        self.query = text
            .chars()
            .take(LONGEST)
            .filter(|c| !c.is_ascii_control())
            .collect();
        self.found = search(&self.list, &self.query, src.snapshot, src.words);
        let useful = first && !self.found.is_empty() && !fold(&self.query).is_empty();
        self.selected = useful.then_some(0);
        self.start = 0;
    }
    fn add(&mut self, c: char, first: bool, src: &Source) {
        self.edit(format!("{}{c}", self.query), first, src);
    }
    fn shorten(&mut self, first: bool, src: &Source) {
        let mut text = self.query.clone();
        text.pop();
        self.edit(text, first, src);
    }
    /// Another inventory. A pending OK never lands on what took an entry's place.
    pub fn refresh(&mut self, src: &Source) {
        let old = self.selected.map(|i| self.found[i].id.clone());
        self.list = src.entries();
        self.found = search(&self.list, &self.query, src.snapshot, src.words);
        self.selected = old.and_then(|id| self.found.iter().position(|e| e.id == id));
        self.start = self.selected.map_or(0, |i| {
            i.saturating_sub(2)
                .min(self.found.len().saturating_sub(SHOWN))
        });
    }
    pub fn activate(&mut self, src: &Source) -> Outcome {
        if let Some(i) = self.selected {
            let target = self.found[i].clone();
            let there = |e: &Entry| e.id == target.id && e.input == target.input;
            if src.entries().iter().any(there) {
                return Outcome::Open(target);
            }
            self.refresh(src);
            return Outcome::Changed;
        }
        let Position { row, col } = self.key;
        match (self.layout.letters().get(row), col) {
            (Some(letters), _) => {
                if let Some(c) = letters.chars().nth(col) {
                    self.add(c, false, src);
                }
            }
            (None, 0) => {
                self.layout = match self.layout {
                    Layout::Qwertz => Layout::Qwerty,
                    Layout::Qwerty => Layout::Qwertz,
                }
            }
            (None, 1) => self.add(' ', false, src),
            (None, 2) => self.shorten(false, src),
            _ => self.edit(String::new(), false, src),
        }
        Outcome::Changed
    }
    /// One result further, from the wheel or the arrows.
    pub fn scroll(&mut self, down: bool) -> bool {
        let Some(last) = self.found.len().checked_sub(1) else {
            return false;
        };
        let next = match self.selected {
            Some(i) if down => (i + 1).min(last),
            Some(i) => i.saturating_sub(1),
            None => 0,
        };
        if next < self.start {
            self.start = next;
        } else if next >= self.start + SHOWN {
            self.start = next + 1 - SHOWN;
        }
        self.selected.replace(next) != Some(next)
    }
    fn arrow(&mut self, key: Keycode) {
        let Position { row, col } = self.key;
        match (key, self.selected) {
            (Keycode::Left, Some(_)) => self.selected = None,
            (Keycode::Up | Keycode::Down, Some(_)) => {
                self.scroll(key == Keycode::Down);
            }
            (_, Some(_)) => (),
            (Keycode::Left, None) => self.key.col = col.saturating_sub(1),
            (Keycode::Right, None) if col + 1 < self.width(row) => self.key.col += 1,
            (Keycode::Right, None) if !self.found.is_empty() => self.selected = Some(self.start),
            (Keycode::Up | Keycode::Down, None) => {
                let to = if key == Keycode::Down {
                    row + 1
                } else {
                    row.wrapping_sub(1)
                };
                if to < RESULTS {
                    self.key = Position {
                        row: to,
                        col: map_col(self.width(row), self.width(to), col),
                    };
                }
            }
            _ => (),
        }
    }
    /// A key of the remote or of a keyboard. OK arrives once, whatever is repeated.
    pub fn key(&mut self, key: Keycode, mods: Mod, now: u64, src: &Source) -> Outcome {
        self.last_key = Some(now);
        match key {
            Keycode::Backspace | Keycode::Delete => self.shorten(true, src),
            Keycode::AcBack | Keycode::Escape => return Outcome::Closed,
            Keycode::Return | Keycode::KpEnter => return self.activate(src),
            Keycode::Left | Keycode::Right | Keycode::Up | Keycode::Down => self.arrow(key),
            _ => match typed(key, mods) {
                Some(c) => self.add(c, true, src),
                None => return Outcome::Ignored,
            },
        }
        Outcome::Changed
    }
    pub fn wheel(&mut self, down: bool, now: u64) -> bool {
        self.last_key = Some(now);
        self.scroll(down)
    }
    /// The pointer is over a key or a result.
    pub fn point(&mut self, at: Position) -> bool {
        let before = self.focus();
        if at.row < RESULTS && at.col < self.width(at.row) {
            self.key = at;
            self.selected = None;
        } else if at.row == RESULTS && self.window().contains(&(self.start + at.col)) {
            self.selected = Some(self.start + at.col);
        }
        self.focus() != before
    }
    /// Moving the pointer counts only a moment after the last key.
    pub fn hover(&mut self, at: Position, now: u64) -> bool {
        self.last_key.is_none_or(|t| now.saturating_sub(t) >= 500) && self.point(at)
    }
}
/// The character of a key. LG's text input would open its own keyboard, so only key
/// events are used.
fn typed(key: Keycode, mods: Mod) -> Option<char> {
    use Keycode as K;
    let pad = [
        K::Kp0,
        K::Kp1,
        K::Kp2,
        K::Kp3,
        K::Kp4,
        K::Kp5,
        K::Kp6,
        K::Kp7,
        K::Kp8,
        K::Kp9,
    ];
    if mods.intersects(
        Mod::LCTRLMOD | Mod::RCTRLMOD | Mod::LALTMOD | Mod::RALTMOD | Mod::LGUIMOD | Mod::RGUIMOD,
    ) {
        return None;
    }
    if let Some(n) = pad.iter().position(|k| *k == key) {
        return char::from_digit(n as u32, 10);
    }
    let c = char::from_u32(i32::from(key).try_into().ok()?)?;
    let shift = mods.intersects(Mod::LSHIFTMOD | Mod::RSHIFTMOD);
    match c {
        ' ' | '0'..='9' => Some(c),
        'a'..='z' | '\u{c0}'..='\u{17f}' if shift != mods.contains(Mod::CAPSMOD) => {
            c.to_uppercase().next()
        }
        'a'..='z' | '\u{c0}'..='\u{17f}' => Some(c),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn letters_from_keys() {
        for (key, mods, c) in [
            (Keycode::A, Mod::NOMOD, Some('a')),
            (Keycode::A, Mod::LSHIFTMOD, Some('A')),
            (Keycode::A, Mod::LSHIFTMOD | Mod::CAPSMOD, Some('a')),
            (Keycode::Num7, Mod::LSHIFTMOD, Some('7')),
            (Keycode::Kp0, Mod::NOMOD, Some('0')),
            (Keycode::Kp9, Mod::NUMMOD, Some('9')),
            (Keycode::Space, Mod::NOMOD, Some(' ')),
            (Keycode::C, Mod::LCTRLMOD, None),
            (Keycode::F1, Mod::NOMOD, None),
            (Keycode::Comma, Mod::NOMOD, None),
            (Keycode::AcHome, Mod::NOMOD, None),
        ] {
            assert_eq!(typed(key, mods), c, "{key:?} {mods:?}");
        }
    }
}
