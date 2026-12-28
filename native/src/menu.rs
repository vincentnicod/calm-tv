//! Lists over Home: options, settings and confirmations. Pure state. A choice
//! gives back a command, and home.rs decides what it does.
pub const ROWS: usize = 8;

/// The drawing of a saved button. Unknown names are drawn as a grid.
pub fn icon(name: &str) -> &'static str {
    [
        "switch", "search", "inputs", "settings", "quick", "edit", "tv", "hdmi", "power", "shield",
        "restore", "check", "house",
    ]
    .into_iter()
    .find(|i| *i == name)
    .unwrap_or("grid")
}

#[derive(Debug, Clone, PartialEq)]
pub struct Item<C> {
    pub label: String,
    pub detail: String,
    pub icon: Option<&'static str>,
    pub dim: bool,
    pub command: Option<C>,
    /// What holding OK does, for rows that have it.
    pub hold: Option<C>,
    /// Keep the menu open after OK.
    pub stay: bool,
}
impl<C> Item<C> {
    pub fn new(label: impl Into<String>, command: C) -> Self {
        Self {
            label: label.into(),
            detail: String::new(),
            icon: None,
            dim: false,
            command: Some(command),
            hold: None,
            stay: false,
        }
    }
    /// A line of information. OK does nothing.
    pub fn note(label: impl Into<String>) -> Self {
        Self {
            label: label.into(),
            detail: String::new(),
            icon: None,
            dim: true,
            command: None,
            hold: None,
            stay: true,
        }
    }
    pub fn detail(mut self, text: impl Into<String>) -> Self {
        self.detail = text.into();
        self
    }
    pub fn tick(self, on: bool) -> Self {
        self.detail(if on { "✓" } else { "" })
    }
    pub fn icon(mut self, name: &'static str) -> Self {
        self.icon = Some(name);
        self
    }
    pub fn stay(mut self) -> Self {
        self.stay = true;
        self
    }
    pub fn hold(mut self, command: C) -> Self {
        self.hold = Some(command);
        self
    }
}
#[derive(Debug, Clone, PartialEq)]
pub struct Page<C> {
    pub title: String,
    pub items: Vec<Item<C>>,
    pub index: usize,
    /// Drawn at the side, so Home stays visible while a design is tried.
    pub side: bool,
    /// Only true for the moment it was read: closed when Home is left.
    pub transient: bool,
    /// Tells a list that is written again from the others. Empty for most.
    pub mark: &'static str,
}
impl<C> Page<C> {
    pub fn mark(mut self, mark: &'static str) -> Self {
        self.mark = mark;
        self
    }
    pub fn new(title: impl Into<String>, items: Vec<Item<C>>) -> Self {
        Self {
            title: title.into(),
            items,
            index: 0,
            side: false,
            transient: false,
            mark: "",
        }
    }
    /// The rows on screen. The focus stays near the fourth one.
    pub fn window(&self) -> std::ops::Range<usize> {
        let start = self
            .index
            .saturating_sub(3)
            .min(self.items.len().saturating_sub(ROWS));
        start..(start + ROWS).min(self.items.len())
    }
}
#[derive(Debug)]
pub struct Menu<C> {
    stack: Vec<Page<C>>,
}
impl<C> Default for Menu<C> {
    fn default() -> Self {
        Self { stack: vec![] }
    }
}
impl<C: Clone + PartialEq> Page<C> {
    /// Other rows for the same list. The focus stays on the row that does the same. When
    /// that is gone, it goes to the one above: never on to something nobody chose.
    pub fn renew(&mut self, items: Vec<Item<C>>) {
        let command = |i: &Item<C>| i.command.clone();
        let focus = self.items.get(self.index).and_then(command);
        let same = items
            .iter()
            .position(|i| focus.is_some() && i.command == focus);
        let above = self.index.saturating_sub(usize::from(focus.is_some()));
        self.index = same.unwrap_or(above).min(items.len().saturating_sub(1));
        self.items = items;
    }
}
impl<C: Clone> Menu<C> {
    /// Every open list with this mark, also under another one.
    pub fn marked(&mut self, mark: &'static str) -> impl Iterator<Item = &mut Page<C>> {
        self.stack.iter_mut().filter(move |p| p.mark == mark)
    }
    pub fn open(&mut self, page: Page<C>) {
        self.stack.push(page);
    }
    pub fn page(&self) -> Option<&Page<C>> {
        self.stack.last()
    }
    pub fn page_mut(&mut self) -> Option<&mut Page<C>> {
        self.stack.last_mut()
    }
    pub fn depth(&self) -> usize {
        self.stack.len()
    }
    pub fn close(&mut self) {
        self.stack.clear();
    }
    /// Leaving Home drops lists that would be out of date on return.
    pub fn leave(&mut self) {
        if self.stack.iter().any(|p| p.transient) {
            self.close();
        }
    }
    pub fn back(&mut self) {
        self.stack.pop();
    }
    /// Close what was opened from the list with this mark, if it is there.
    pub fn return_to(&mut self, mark: &str) -> Option<&mut Page<C>> {
        let at = self.stack.iter().rposition(|p| p.mark == mark)?;
        self.stack.truncate(at + 1);
        self.stack.last_mut()
    }
    pub fn step(&mut self, down: bool) -> bool {
        let Some(p) = self.stack.last_mut() else {
            return false;
        };
        let next = if down {
            (p.index + 1).min(p.items.len().saturating_sub(1))
        } else {
            p.index.saturating_sub(1)
        };
        std::mem::replace(&mut p.index, next) != next
    }
    pub fn select(&mut self, index: usize) -> bool {
        match self.stack.last_mut() {
            Some(p) if index < p.items.len() && p.index != index => {
                p.index = index;
                true
            }
            _ => false,
        }
    }
    pub fn focused(&self) -> Option<&Item<C>> {
        self.page().and_then(|p| p.items.get(p.index))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn page(n: usize) -> Page<usize> {
        Page::new("t", (0..n).map(|i| Item::new(i.to_string(), i)).collect())
    }
    #[test]
    fn other_rows_keep_the_same_command_in_focus() {
        let rows = |list: &[i32]| -> Vec<Item<i32>> {
            list.iter().map(|n| Item::new(n.to_string(), *n)).collect()
        };
        for (before, index, after, then) in [
            (&[1, 2, 3][..], 2, &[1, 9, 2, 3][..], 3), // one more above
            (&[1, 2, 3], 1, &[2, 3], 0),               // the one above is gone
            (&[1, 2, 3], 1, &[1, 3], 0),               // it is gone itself
            (&[1, 2, 3], 0, &[2, 3], 0),
            (&[1, 2, 3], 2, &[1], 0),
            (&[1], 0, &[], 0),
        ] {
            let mut page = Page::new("", rows(before));
            page.index = index;
            page.renew(rows(after));
            assert_eq!(
                (page.index, page.items.len()),
                (then, after.len()),
                "{before:?} {after:?}"
            );
        }
        // A line of information does nothing, and is no command to look for.
        let mut page = Page::new("", vec![Item::note("Reading..."), Item::new("a", 1)]);
        page.renew(vec![Item::new("b", 2), Item::note("...")]);
        assert_eq!(page.index, 0);
    }
    #[test]
    fn window_follows_the_focus() {
        let mut m = Menu::default();
        m.open(page(20));
        assert_eq!(m.page().unwrap().window(), 0..8);
        assert!(!m.step(false));
        for _ in 0..30 {
            m.step(true);
            let p = m.page().unwrap();
            assert!(p.window().contains(&p.index) && p.window().len() == 8);
        }
        assert_eq!(m.page().unwrap().window(), 12..20);
        assert!(!m.step(true));
        m.open(page(0));
        assert!(m.focused().is_none() && !m.step(true) && m.page().unwrap().window().is_empty());
        m.back();
        assert_eq!(m.focused().unwrap().command, Some(19));
        m.page_mut().unwrap().transient = true;
        m.open(page(2));
        m.leave();
        assert_eq!(m.depth(), 0);
    }
}
