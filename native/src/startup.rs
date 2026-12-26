//! Startup state and display-only cache. No API payloads or launch parameters go to disk.
use crate::{
    catalog::{Catalog, NATIVE_ID},
    profile::Snapshot,
    simulator::Destination,
};
use std::{
    collections::BTreeMap,
    fs,
    io::{self, Read, Write},
    os::unix::fs::OpenOptionsExt,
    path::Path,
};

const LIMIT: u64 = 2 * 1024 * 1024;
const RETRY_MS: [u64; 6] = [850, 850, 1700, 3000, 3000, 3000];
const TIMEOUT: u64 = 5_000;
/// After the quick ones: the service can start a minute later than Home. Asked for two
/// minutes, then only now and then, and only while Home is in front.
const LATER_MS: (usize, u64, u64) = (18, 10_000, 60_000);
/// Without apps for longer than that slow start takes. Said only after one more failure.
const LONG_MS: u64 = 90_000;

/// Why Home still has nothing to show.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Trouble {
    /// The service does not answer, or with nothing that can be read.
    Away,
    /// It answers, without a single app.
    Empty,
}

#[derive(Default, Clone, Debug, PartialEq)]
pub struct Thumbnail {
    pub width: u8,
    pub height: u8,
    pub rgba: Vec<u8>,
}

#[derive(Default, Clone, Debug, PartialEq)]
pub struct Display {
    pub catalog: Catalog,
    pub icons: BTreeMap<String, Thumbnail>,
}

fn invalid() -> io::Error {
    io::ErrorKind::InvalidData.into()
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum WriteStage {
    Create,
    Write,
    Sync,
    Rename,
    DirectorySync,
}
/// After rename a directory sync failure means durability is unknown. The new file
/// may already be visible, so never unlink the destination on an error.
pub(crate) fn write_whole(dir: &Path, name: &str, bytes: &[u8]) -> io::Result<()> {
    write_checked(dir, name, bytes, |_| Ok(()))
}
pub(crate) fn write_checked(
    dir: &Path,
    name: &str,
    bytes: &[u8],
    mut before: impl FnMut(WriteStage) -> io::Result<()>,
) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    let tmp = dir.join(format!(".{name}.{}.tmp", std::process::id()));
    let _ = fs::remove_file(&tmp);
    before(WriteStage::Create)?;
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&tmp)?;
    let result = (|| {
        before(WriteStage::Write)?;
        file.write_all(bytes)?;
        before(WriteStage::Sync)?;
        file.sync_all()?;
        before(WriteStage::Rename)?;
        fs::rename(&tmp, dir.join(name))?;
        before(WriteStage::DirectorySync)?;
        fs::File::open(dir)?.sync_all()
    })();
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result
}
fn pixels(w: u8, h: u8) -> io::Result<usize> {
    match (w, h) {
        (0, 0) => Ok(0),
        (1..=192, 1..=192) => Ok(4 * usize::from(w) * usize::from(h)),
        _ => Err(invalid()),
    }
}
impl Display {
    fn encode(&self) -> io::Result<Vec<u8>> {
        let json = serde_json::to_vec(&self.catalog)?;
        if json.len() > 512 * 1024 || self.catalog.dock.len() > 8 {
            return Err(invalid());
        }
        let mut data = b"CALM01".to_vec();
        data.extend((json.len() as u32).to_le_bytes());
        data.extend(json);
        for c in &self.catalog.dock {
            if let Some(t) = self.icons.get(&c.id) {
                if pixels(t.width, t.height)? != t.rgba.len() {
                    return Err(invalid());
                }
                data.extend([t.width, t.height]);
                data.extend(&t.rgba);
            } else {
                data.extend([0, 0]);
            }
        }
        Ok(data)
    }

    pub fn save(&self, dir: &Path) -> io::Result<()> {
        write_whole(dir, "display.v1", &self.encode()?)
    }

    pub fn load(dir: &Path) -> io::Result<Self> {
        let mut bytes = vec![];
        fs::File::open(dir.join("display.v1"))?
            .take(LIMIT + 1)
            .read_to_end(&mut bytes)?;
        if bytes.len() as u64 > LIMIT || bytes.len() < 10 || !bytes.starts_with(b"CALM01") {
            return Err(invalid());
        }
        let n = u32::from_le_bytes(bytes[6..10].try_into().unwrap()) as usize;
        if n > 512 * 1024 || n > bytes.len() - 10 {
            return Err(invalid());
        }
        let catalog: Catalog = serde_json::from_slice(&bytes[10..10 + n])?;
        if catalog.dock.len() > 8 {
            return Err(invalid());
        }
        let mut rest = &bytes[10 + n..];
        let mut icons = BTreeMap::new();
        for c in &catalog.dock {
            let mut dims = [0; 2];
            rest.read_exact(&mut dims)?;
            let [width, height] = dims;
            let size = pixels(width, height)?;
            if size != 0 {
                let mut rgba = vec![0; size];
                rest.read_exact(&mut rgba)?;
                icons.insert(
                    c.id.clone(),
                    Thumbnail {
                        width,
                        height,
                        rgba,
                    },
                );
            }
        }
        if !rest.is_empty() {
            return Err(invalid());
        }
        Ok(Self { catalog, icons })
    }
}

#[derive(Default)]
pub struct Startup {
    pub display: Display,
    seq: u64,
    pending: Option<(u64, u64)>,
    next: Option<u64>,
    attempts: usize,
    /// The first request since the last good answer.
    since: Option<u64>,
    trouble: Option<Trouble>,
    pub ready: bool,
}

impl Startup {
    pub fn cached(display: Display) -> Self {
        Self {
            display,
            ..Self::default()
        }
    }
    fn begin(&mut self, now: u64) -> u64 {
        self.seq += 1;
        self.pending = Some((self.seq, now));
        self.since.get_or_insert(now);
        self.next = None;
        self.seq
    }
    /// Explicit refresh supersedes a previous request. Coalesce paired resume events.
    pub fn refresh(&mut self, now: u64, resume: bool) -> Option<u64> {
        if resume
            && self
                .pending
                .is_some_and(|(_, t)| now.saturating_sub(t) < 200)
        {
            return None;
        }
        self.attempts = 0;
        // The service can be well again when Home comes back to the front.
        self.trouble = None;
        Some(self.begin(now))
    }
    /// Set after a long time without apps, while there are none to show from earlier.
    pub fn trouble(&self) -> Option<Trouble> {
        let c = &self.display.catalog;
        self.trouble
            .filter(|_| c.dock.is_empty() && c.grid.is_empty())
    }
    fn failed(&mut self, now: u64, why: Trouble) {
        let since = self.since.unwrap_or(now);
        self.trouble = (now.saturating_sub(since) >= LONG_MS).then_some(why);
        self.pending = None;
        self.ready = false;
        let (many, soon, late) = LATER_MS;
        let slow = if self.attempts < many { soon } else { late };
        let delay = RETRY_MS.get(self.attempts).copied().unwrap_or(slow);
        self.next = Some(now.saturating_add(delay));
        self.attempts += 1;
    }
    pub fn poll(&mut self, now: u64) -> Option<u64> {
        if self
            .pending
            .is_some_and(|(_, t)| now.saturating_sub(t) >= TIMEOUT)
        {
            self.failed(now, Trouble::Away);
        }
        self.next.filter(|&t| now >= t).map(|_| self.begin(now))
    }
    /// When `poll` has something to do.
    pub fn due(&self) -> Option<u64> {
        self.next.or(self.pending.map(|(_, t)| t + TIMEOUT))
    }
    pub fn complete(&mut self, seq: u64, now: u64, snapshot: Option<&Snapshot>) -> bool {
        let Some((expected, start)) = self.pending else {
            return false;
        };
        if expected != seq {
            return false;
        }
        let Some(s) =
            snapshot.filter(|s| !s.apps.is_empty() && now.saturating_sub(start) < TIMEOUT)
        else {
            let empty = snapshot.is_some_and(|s| s.apps.is_empty());
            self.failed(now, if empty { Trouble::Empty } else { Trouble::Away });
            return false;
        };
        let catalog = Catalog::from_snapshot(s);
        self.display
            .icons
            .retain(|id, _| catalog.dock.iter().any(|c| &c.id == id));
        self.display.catalog = catalog;
        self.ready = true;
        self.pending = None;
        self.since = None;
        self.trouble = None;
        true
    }
    /// Require a fresh platform inventory even when the helper is not running.
    /// Cached titles, app parameters and input numbers never authorise a launch.
    pub fn destination(&self, id: &str, installed: &[crate::profile::App]) -> Option<Destination> {
        // The open grid is only trusted once the service has answered.
        let catalog = &self.display.catalog;
        let dock = catalog.dock.iter();
        let grid = catalog.grid.iter().filter(|_| self.ready);
        let tile = dock.chain(grid).find(|c| c.id == id)?;
        if id.starts_with('_') || id == NATIVE_ID || !crate::service::app_id(id) {
            return None;
        }
        let app = installed.iter().find(|app| app.id == id)?;
        match (tile.input, app.input) {
            (Some(a), Some(b)) if a == b && (1..=4).contains(&a) => Some(Destination::Hdmi(a)),
            (None, None) => Some(Destination::App(id.into())),
            _ => None,
        }
    }
}
