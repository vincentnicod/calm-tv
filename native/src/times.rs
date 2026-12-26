//! Times for a trial on the TV, in a small text file. Off unless a file named `measure`
//! lies next to the program: `trial.sh measure` puts it there and `trial.sh times`
//! reads the results. They hold numbers only, no app names and no keys.
//!
//!   session 1766500000-812          a start of Home, with the number `trial.sh measure` gave
//!   first 412 up 21 memory 61234 cards 5
//!                                   the first picture: ms since the program began, seconds
//!                                   since power-on, KB of memory, apps in its dock
//!   dock 412                        ms until the first picture with an app to open
//!   return 23                       ms from being in front again to a picture
//!   key 14                          ms from a button to a picture
//!   move 18 16.7 21.0 0             pictures of a movement, mean and longest ms from
//!                                   one to the next, and how many took over 25 ms
//!   full                            there was no room for what came after
//!
//! A line that was cut off by a power cut gets an `x` at its end, so it is no number any
//! more. `tools/numbers.mjs` and `trial.sh` read the file by the same rules.
use std::{
    fmt::Write as _,
    fs::{File, OpenOptions},
    io::{Read as _, Seek as _, SeekFrom, Write as _},
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

const SWITCH: &str = "measure";
const FILE: &str = "times.txt";
const LIMIT: u64 = 256 * 1024;
const FULL: &str = "full\n";
const LATE: Duration = Duration::from_millis(25);

pub struct Times {
    file: File,
    full: bool,
    began: Instant,
    first: bool,
    dock: bool,
    asked: Option<(&'static str, Instant)>,
    last: Option<Instant>,
    gaps: Vec<Duration>,
}
fn ms(d: Duration) -> f64 {
    d.as_secs_f64() * 1000.
}
/// The first number after a name in one of Linux's own files.
fn number(file: &str, name: &str) -> u64 {
    let text = std::fs::read_to_string(file).unwrap_or_default();
    let rest = text.split_once(name).map_or("", |(_, rest)| rest);
    let digits = rest.trim_start().split(|c: char| !c.is_ascii_digit());
    digits.into_iter().next().unwrap_or("").parse().unwrap_or(0)
}
/// The number of a session, and nothing else that may be in that file.
fn session(switch: &Path) -> String {
    let text = std::fs::read_to_string(switch).unwrap_or_default();
    let id = text.trim();
    let good = (1..=32).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_digit() || c == b'-');
    if good { id } else { "0" }.to_owned()
}
/// The last bytes of the file.
fn end(file: &mut File) -> Vec<u8> {
    let mut end = Vec::new();
    let len = file.metadata().map_or(0, |m| m.len());
    let back = len.saturating_sub(FULL.len() as u64);
    if file.seek(SeekFrom::Start(back)).is_ok() {
        let _ = file.read_to_end(&mut end);
    }
    end
}
impl Times {
    /// `beside` is where the switch may lie, `folders` where the program may write.
    pub fn open(beside: Option<&Path>, folders: &[PathBuf], began: Instant) -> Option<Self> {
        let switch = beside?.join(SWITCH);
        if !switch.is_file() {
            return None;
        }
        let open = |dir: &PathBuf| {
            std::fs::create_dir_all(dir).ok()?;
            let file = OpenOptions::new()
                .create(true)
                .read(true)
                .append(true)
                .open(dir.join(FILE));
            file.ok()
        };
        let mut file = folders.iter().find_map(open)?;
        let end = end(&mut file);
        let mut times = Self {
            file,
            full: end == FULL.as_bytes(),
            began,
            first: true,
            dock: true,
            asked: None,
            last: None,
            gaps: Vec::new(),
        };
        let cut = end.last().is_some_and(|&c| c != b'\n');
        let mark = if cut { "x\n" } else { "" };
        times.write(&format!("{mark}session {}\n", session(&switch)));
        Some(times)
    }
    fn write(&mut self, text: &str) {
        if self.full || text.is_empty() {
            return;
        }
        let size = self.file.metadata().map_or(LIMIT, |m| m.len());
        self.full = size + (text.len() + FULL.len()) as u64 > LIMIT;
        let text = if !self.full {
            text
        } else if size + FULL.len() as u64 <= LIMIT {
            FULL
        } else {
            return;
        };
        let _ = self.file.write_all(text.as_bytes());
    }
    /// Something happened that a picture will answer. The earliest one counts.
    pub fn asked(&mut self, what: &'static str, at: Instant) {
        self.asked.get_or_insert((what, at));
    }
    /// A picture was handed to the screen. `more` while a movement goes on, `cards` is how
    /// many apps can be opened from its dock.
    pub fn drawn(&mut self, more: bool, cards: usize) {
        let now = Instant::now();
        let mut text = String::new();
        let since = ms(now - self.began);
        if std::mem::take(&mut self.first) {
            let up = number("/proc/uptime", "");
            let memory = number("/proc/self/status", "VmRSS:");
            let _ = writeln!(
                text,
                "first {since:.0} up {up} memory {memory} cards {cards}"
            );
        }
        if cards > 0 && std::mem::take(&mut self.dock) {
            let _ = writeln!(text, "dock {since:.0}");
        }
        if let Some((what, at)) = self.asked.take() {
            let _ = writeln!(text, "{what} {:.0}", ms(now - at));
        }
        self.gaps.extend(self.last.map(|last| now - last));
        self.last = more.then_some(now);
        if !more && !self.gaps.is_empty() {
            let sum: Duration = self.gaps.iter().sum();
            let worst = self.gaps.iter().max().copied().unwrap_or_default();
            let late = self.gaps.iter().filter(|g| **g > LATE).count();
            let (n, mean) = (self.gaps.len(), ms(sum) / self.gaps.len() as f64);
            let _ = writeln!(text, "move {n} {mean:.1} {:.1} {late}", ms(worst));
            self.gaps.clear();
        }
        self.write(&text);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Place(PathBuf);
    impl Place {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("calm-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
        fn own(&self) -> PathBuf {
            self.0.join("data")
        }
        fn switch(&self, id: &str) {
            std::fs::write(self.0.join(SWITCH), id).unwrap();
        }
        fn open(&self) -> Option<Times> {
            Times::open(Some(&self.0), &[self.own()], Instant::now())
        }
        fn text(&self) -> String {
            std::fs::read_to_string(self.own().join(FILE)).unwrap()
        }
        fn kinds(&self) -> Vec<String> {
            let text = self.text();
            let kind = |l: &str| l.split(' ').next().unwrap().to_owned();
            text.lines().map(kind).collect()
        }
    }
    impl Drop for Place {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn nothing_without_the_switch_and_plain_numbers_with_it() {
        let at = Place::new("times");
        assert!(at.open().is_none() && !at.own().exists());
        assert!(Times::open(None, &[at.own()], Instant::now()).is_none());

        at.switch("1766500000-812\n");
        let mut times = at.open().unwrap();
        times.drawn(false, 0);
        times.drawn(false, 5);
        times.asked("key", Instant::now());
        times.asked("return", Instant::now());
        times.drawn(true, 5);
        std::thread::sleep(Duration::from_millis(30));
        times.drawn(true, 5);
        times.drawn(false, 5);
        let text = at.text();
        assert_eq!(at.kinds(), ["session", "first", "dock", "key", "move"]);
        assert!(text.starts_with("session 1766500000-812\nfirst "), "{text}");
        assert!(text.contains(" cards 0\n"), "the first picture was empty");
        assert!(text.lines().last().unwrap().starts_with("move 2 "));
        assert!(text.ends_with(" 1\n"), "one took over 25 ms: {text}");
        // Nothing but numbers and the words of the form.
        let words = "session first up memory cards dock key move";
        for word in text.split_whitespace() {
            let number = word
                .bytes()
                .all(|c| c.is_ascii_digit() || b".-".contains(&c));
            assert!(number || words.split(' ').any(|w| w == word), "{word}");
        }
        // Switched off again: the file stays as it is.
        std::fs::remove_file(at.0.join(SWITCH)).unwrap();
        assert!(at.open().is_none());
        assert_eq!(at.text(), text);
    }
    #[test]
    fn sessions_follow_one_another_and_a_cut_line_is_no_number() {
        let at = Place::new("sessions");
        at.switch("1");
        at.open().unwrap().drawn(false, 3);
        at.switch("2");
        at.open().unwrap().drawn(false, 3);
        let first = at.text();
        let ids: Vec<_> = first.lines().filter(|l| l.starts_with("session")).collect();
        assert_eq!(ids, ["session 1", "session 2"]);
        // The power went while "key 14" was written.
        std::fs::write(at.own().join(FILE), first + "key 1").unwrap();
        at.open().unwrap();
        assert!(at.text().ends_with("\nkey 1x\nsession 2\n"));
        // A name in the switch never gets into the file.
        for id in ["Film night", "", "../x", &"1".repeat(33)] {
            at.switch(id);
            at.open().unwrap();
            assert!(at.text().ends_with("\nsession 0\n"), "{id}");
        }
    }
    #[test]
    fn a_full_file_says_so_once_and_grows_no_more() {
        let at = Place::new("full");
        at.switch("7");
        std::fs::create_dir_all(at.own()).unwrap();
        let old = "key 14\n".repeat(LIMIT as usize / 7 - 5);
        std::fs::write(at.own().join(FILE), &old).unwrap();
        let mut times = at.open().unwrap();
        for _ in 0..50 {
            times.asked("key", Instant::now());
            times.drawn(false, 1);
        }
        for _ in 0..3 {
            at.open().unwrap().drawn(false, 1);
        }
        let text = at.text();
        assert!(text.len() as u64 <= LIMIT);
        assert_eq!(text.matches(FULL).count(), 1);
        assert!(text.ends_with(FULL) && text.starts_with(&old));
        // One from before this rule, with no room for that word.
        std::fs::write(at.own().join(FILE), vec![b'x'; LIMIT as usize]).unwrap();
        at.open().unwrap().drawn(false, 1);
        assert_eq!(at.text().len() as u64, LIMIT);
    }
}
