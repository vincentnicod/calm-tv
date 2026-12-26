//! The files of this Home: its own settings and what it draws before the service
//! answers. They sit in one folder that nothing else uses. Classic's config.json is
//! never opened. Writing happens beside the picture, whole files only, the last good
//! settings stay next to the new ones.
use crate::{
    profile::Profile,
    startup::{Display, write_whole},
};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        mpsc::{Sender, channel},
    },
    thread::JoinHandle,
};

const PROFILE: &str = "profile.json";
const PREVIOUS: &str = "profile.previous.json";
// Same limit as helper/native.js. A local copy can additionally hold the last
// agreed config for merging, which is sent separately on the wire.
const LIMIT: usize = 256 * 1024;
const BASE_FIELD: usize = br#","base":"#.len();
const LOCAL_LIMIT: usize = LIMIT * 2 + BASE_FIELD;
fn fits(profile: &Profile, bytes: usize) -> bool {
    match &profile.base {
        None => bytes <= LIMIT,
        Some(base) => serde_json::to_vec(base).is_ok_and(|encoded| {
            encoded.len() <= LIMIT && bytes <= LIMIT + BASE_FIELD + encoded.len()
        }),
    }
}

enum Job {
    Profile(u64, Box<Profile>),
    Display(Box<Display>),
}
/// State of the latest local settings request. A pending write is not an acknowledgement.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Save {
    #[default]
    Unavailable,
    Ready,
    Pending(u64),
    Saved(u64),
    Failed(u64),
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Progress {
    pub latest: Save,
    /// Last revision committed by this writer, even if a newer request failed.
    pub durable: Option<u64>,
    // A memory-only edit can have the same revision as the previous write.
    ticket: u64,
}

impl Progress {
    fn queued(&mut self, revision: u64) -> u64 {
        self.ticket += 1;
        self.latest = Save::Pending(revision);
        self.ticket
    }

    fn finished(&mut self, ticket: u64, revision: u64, ok: bool) {
        if ok {
            self.durable = Some(revision);
        }
        if self.ticket == ticket {
            self.latest = if ok {
                Save::Saved(revision)
            } else {
                Save::Failed(revision)
            };
        }
    }
}

pub struct Keep {
    /// Where it may be, also when none of them could be written.
    places: Vec<PathBuf>,
    dir: Option<PathBuf>,
    jobs: Option<Sender<Job>>,
    writer: Option<JoinHandle<()>>,
    progress: Arc<Mutex<Progress>>,
}
fn read(path: &Path) -> Option<Profile> {
    let about = fs::metadata(path).ok()?;
    if !about.is_file() || about.len() > LOCAL_LIMIT as u64 {
        return None;
    }
    let bytes = fs::read(path).ok()?;
    let profile = Profile::decode(&bytes).ok()?;
    fits(&profile, bytes.len()).then_some(profile)
}
fn write(dir: &Path, profile: &Profile) -> std::io::Result<()> {
    write_using(dir, profile, write_whole)
}
fn write_using(
    dir: &Path,
    profile: &Profile,
    mut replace: impl FnMut(&Path, &str, &[u8]) -> std::io::Result<()>,
) -> std::io::Result<()> {
    let bytes = profile.encode()?;
    if !fits(profile, bytes.len()) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "settings too large",
        ));
    }
    let file = dir.join(PROFILE);
    // A copy, so that there is never a moment without the file.
    if read(&file).is_some() {
        replace(dir, PREVIOUS, &fs::read(&file)?)?;
    }
    replace(dir, PROFILE, &bytes)
}
impl Keep {
    /// Use the first of these folders that can be written. Without one, the service's
    /// copy is the only one.
    pub fn open(dirs: impl IntoIterator<Item = PathBuf>) -> Self {
        Self::open_with(dirs, |run| {
            std::thread::Builder::new()
                .name("keep".into())
                .stack_size(256 * 1024)
                .spawn(run)
        })
    }
    fn open_with(
        dirs: impl IntoIterator<Item = PathBuf>,
        spawn: impl FnOnce(Box<dyn FnOnce() + Send>) -> std::io::Result<JoinHandle<()>>,
    ) -> Self {
        let places: Vec<PathBuf> = dirs.into_iter().collect();
        let usable = |dir: &&PathBuf| {
            let probe = write_whole(dir, "probe", b"");
            probe
                .and_then(|()| fs::remove_file(dir.join("probe")))
                .is_ok()
        };
        let Some(dir) = places.iter().find(usable).cloned() else {
            eprintln!("No folder to keep the settings in");
            return Self {
                places,
                dir: None,
                jobs: None,
                writer: None,
                progress: Arc::default(),
            };
        };
        let (jobs, waiting) = channel::<Job>();
        let folder = dir.clone();
        let progress = Arc::new(Mutex::new(Progress {
            latest: Save::Ready,
            ..Progress::default()
        }));
        let report = progress.clone();
        let writer = spawn(Box::new(move || {
            while let Ok(first) = waiting.recv() {
                // Only the latest of each is worth writing.
                let (mut profile, mut display) = (None, None);
                for job in std::iter::once(first).chain(waiting.try_iter()) {
                    match job {
                        Job::Profile(ticket, p) => profile = Some((ticket, p)),
                        Job::Display(d) => display = Some(d),
                    }
                }
                if let Some((ticket, profile)) = profile {
                    let result = write(&folder, &profile);
                    report
                        .lock()
                        .unwrap()
                        .finished(ticket, profile.revision, result.is_ok());
                    if let Err(e) = result {
                        eprintln!("Could not keep the settings here: {e}");
                    }
                }
                if let Some(display) = display
                    && let Err(e) = display.save(&folder)
                {
                    eprintln!("Could not write the display cache: {e}");
                }
            }
        }));
        if let Err(e) = &writer {
            eprintln!("Could not start the settings writer: {e}");
            progress.lock().unwrap().latest = Save::Unavailable;
        }
        Self {
            places,
            dir: Some(dir),
            jobs: writer.is_ok().then_some(jobs),
            writer: writer.ok(),
            progress,
        }
    }
    /// Look for a folder again, when there was none. True when there is one now.
    pub fn again(&mut self) -> bool {
        if self.dir.is_none() {
            *self = Self::open(std::mem::take(&mut self.places));
        }
        self.dir.is_some()
    }
    pub fn progress(&self) -> Progress {
        let mut state = *self.progress.lock().unwrap();
        if self.writer.as_ref().is_some_and(JoinHandle::is_finished) {
            state.latest = match state.latest {
                Save::Pending(rev) => Save::Failed(rev),
                Save::Ready => Save::Unavailable,
                other => other,
            };
        }
        state
    }
    /// Can a new request be queued? For durability, inspect progress() instead.
    pub fn works(&self) -> bool {
        self.writer
            .as_ref()
            .is_some_and(|writer| !writer.is_finished())
            && !matches!(self.progress().latest, Save::Failed(_) | Save::Unavailable)
    }
    /// The settings kept here, or the ones before when the file is damaged.
    pub fn profile(&self) -> Option<Profile> {
        let dir = self.dir.as_ref()?;
        read(&dir.join(PROFILE)).or_else(|| read(&dir.join(PREVIOUS)))
    }
    pub fn dir(&self) -> Option<&Path> {
        self.dir.as_deref()
    }
    pub fn display(&self) -> Option<Display> {
        Display::load(self.dir.as_ref()?).ok()
    }
    pub fn save(&self, profile: Profile) {
        let revision = profile.revision;
        let mut state = self.progress.lock().unwrap();
        let ticket = state.queued(revision);
        if self
            .jobs
            .as_ref()
            .is_none_or(|jobs| jobs.send(Job::Profile(ticket, Box::new(profile))).is_err())
        {
            state.finished(ticket, revision, false);
        }
    }
    pub fn save_display(&self, display: Display) {
        if let Some(jobs) = &self.jobs
            && jobs.send(Job::Display(Box::new(display))).is_err()
        {
            eprintln!("Display cache writer is unavailable");
        }
    }
}
impl Drop for Keep {
    /// Finish what was handed over.
    fn drop(&mut self) {
        self.jobs = None;
        if let Some(writer) = self.writer.take() {
            let _ = writer.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    fn folder(case: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("calm-keep-{case}-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        dir
    }
    fn profile(revision: u64) -> Profile {
        Profile {
            revision,
            ..Profile::default()
        }
    }
    fn until(check: impl Fn() -> bool) {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while !check() {
            assert!(
                std::time::Instant::now() < deadline,
                "writer did not finish"
            );
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
    }

    #[test]
    fn no_writer_is_never_reported_as_a_save() {
        let dir = folder("unavailable");
        write(&dir, &profile(1)).unwrap();
        let absent = Keep::open_with([dir.clone()], |_| Err(std::io::Error::other("no thread")));
        assert!(!absent.works());
        assert_eq!(absent.progress().latest, Save::Unavailable);
        let disconnected = Keep::open_with([dir.clone()], |run| {
            drop(run);
            Ok(std::thread::spawn(|| ()))
        });
        for keep in [absent, disconnected] {
            keep.save(profile(2));
            assert!(!keep.works());
            assert_eq!(keep.progress().latest, Save::Failed(2));
            assert_eq!(keep.progress().durable, None);
            assert_eq!(keep.profile().unwrap().revision, 1);
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn queued_edits_are_flushed_on_shutdown() {
        let dir = folder("delayed");
        let (release, wait) = channel();
        let keep = Keep::open_with([dir.clone()], |run| {
            Ok(std::thread::spawn(move || {
                if wait.recv().is_ok() {
                    run();
                }
            }))
        });
        keep.save(profile(4));
        keep.save(profile(5));
        assert_eq!(keep.progress().latest, Save::Pending(5));
        assert_eq!(keep.progress().durable, None);
        assert!(keep.profile().is_none());
        let report = keep.progress.clone();
        release.send(()).unwrap();
        drop(keep);
        assert_eq!(report.lock().unwrap().durable, Some(5));
        assert_eq!(read(&dir.join(PROFILE)).unwrap().revision, 5);
        assert!(
            !dir.join(PREVIOUS).exists(),
            "only the latest queued profile was written"
        );
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn an_older_acknowledgement_cannot_finish_a_newer_write_of_the_same_revision() {
        let mut progress = Progress::default();
        let earlier = progress.queued(3);
        let later = progress.queued(3);
        progress.finished(earlier, 3, true);
        assert_eq!(progress.latest, Save::Pending(3));
        progress.finished(later, 3, false);
        assert_eq!(progress.latest, Save::Failed(3));
        assert_eq!(progress.durable, Some(3));
    }

    #[test]
    fn cache_and_settings_report_independent_results() {
        let dir = folder("independent");
        let keep = Keep::open([dir.clone()]);
        keep.save(profile(1));
        until(|| keep.progress().latest == Save::Saved(1));
        // A directory in place of the backup prevents the next rename.
        fs::create_dir(dir.join(PREVIOUS)).unwrap();
        keep.save(profile(2));
        until(|| keep.progress().latest == Save::Failed(2));
        keep.save_display(Display::default());
        until(|| keep.display().is_some());
        assert!(!keep.works());
        assert_eq!(keep.progress().durable, Some(1));
        assert_eq!(keep.profile().unwrap().revision, 1);
        fs::remove_dir(dir.join(PREVIOUS)).unwrap();
        fs::remove_file(dir.join("display.v1")).unwrap();
        fs::create_dir(dir.join("display.v1")).unwrap();
        keep.save(profile(2));
        keep.save_display(Display::default());
        let report = keep.progress.clone();
        drop(keep);
        assert_eq!(report.lock().unwrap().latest, Save::Saved(2));
        assert_eq!(read(&dir.join(PROFILE)).unwrap().revision, 2);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn any_interrupted_write_keeps_a_complete_settings_file() {
        use crate::startup::{WriteStage::*, write_checked};
        let dir = folder("interrupt");
        for name in [PREVIOUS, PROFILE] {
            for failed in [Create, Write, Sync, Rename, DirectorySync] {
                write(&dir, &profile(1)).unwrap();
                write(&dir, &profile(2)).unwrap();
                let result = write_using(&dir, &profile(3), |path, file, bytes| {
                    write_checked(path, file, bytes, |stage| {
                        if file == name && stage == failed {
                            Err(std::io::Error::other("interrupted"))
                        } else {
                            Ok(())
                        }
                    })
                });
                assert!(result.is_err());
                let visible = read(&dir.join(PROFILE)).unwrap().revision;
                let previous = read(&dir.join(PREVIOUS)).unwrap().revision;
                if name == PROFILE && failed == DirectorySync {
                    assert_eq!((visible, previous), (3, 2));
                } else {
                    assert_eq!(visible, 2);
                    assert!(matches!(previous, 1 | 2));
                }
                assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
            }
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn profile_and_merge_base_have_separate_byte_budgets() {
        use crate::profile::Base;
        let dir = folder("limit");
        let mut p = profile(1);
        p.extra.insert("future".into(), "é".into());
        let padding = LIMIT - p.encode().unwrap().len();
        p.extra
            .insert("future".into(), format!("é{}", "x".repeat(padding)).into());
        let at = p.encode().unwrap();
        assert_eq!(at.len(), LIMIT);
        write(&dir, &p).unwrap();
        assert_eq!(read(&dir.join(PROFILE)), Some(p.clone()));
        let mut over = at.clone();
        over.push(b' ');
        fs::write(dir.join(PROFILE), over).unwrap();
        assert!(read(&dir.join(PROFILE)).is_none());
        let mut base = Base {
            revision: 1,
            config: p.config.clone(),
        };
        base.config.extra.insert("other".into(), "".into());
        let n = LIMIT - serde_json::to_vec(&base).unwrap().len();
        base.config
            .extra
            .insert("other".into(), "x".repeat(n).into());
        p.base = Some(base.clone());
        write(&dir, &p).unwrap();
        let both = p.encode().unwrap();
        assert_eq!(both.len(), LOCAL_LIMIT);
        assert_eq!(read(&dir.join(PROFILE)), Some(p.clone()));
        base.config
            .extra
            .insert("other".into(), "x".repeat(n + 1).into());
        p.base = Some(base);
        assert!(write(&dir, &p).is_err());
        p.base = None;
        p.extra.insert(
            "future".into(),
            format!("é{}", "x".repeat(padding + 1)).into(),
        );
        assert!(write(&dir, &p).is_err());
        assert_eq!(fs::read(dir.join(PROFILE)).unwrap(), both);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn there_is_a_whole_file_at_every_moment() {
        let dir = std::env::temp_dir().join(format!("calm-keep-{}", std::process::id()));
        let of = |revision| Profile {
            revision,
            ..Profile::default()
        };
        write_whole(&dir, PROFILE, &of(1).encode().unwrap()).unwrap();
        let done = AtomicBool::new(false);
        std::thread::scope(|s| {
            s.spawn(|| {
                for revision in 2..60 {
                    write(&dir, &of(revision)).unwrap();
                }
                done.store(true, Ordering::Relaxed);
            });
            let mut last = 1;
            while !done.load(Ordering::Relaxed) {
                let now = read(&dir.join(PROFILE)).expect("the settings").revision;
                assert!(now >= last);
                last = now;
            }
        });
        let left = |name| read(&dir.join(name)).unwrap().revision;
        assert_eq!((left(PROFILE), left(PREVIOUS)), (59, 58));
        fs::remove_dir_all(dir).unwrap();
    }
}
