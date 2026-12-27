use calm_home::{
    profile::Snapshot,
    simulator::{Activity, Destination, Simulator},
    startup::{Display, Startup, Thumbnail},
};
fn primed() -> (Startup, Snapshot) {
    let home = Simulator::default().snapshot().unwrap();
    let mut s = Startup::default();
    let id = s.refresh(0, false).unwrap();
    assert!(s.complete(id, 0, Some(&home)));
    (s, home)
}
#[test]
fn empty_stale_duplicate_and_timeout_do_not_erase_home() {
    let (mut s, mut home) = primed();
    let original = s.display.clone();
    let early = s.refresh(10, true).unwrap();
    assert_eq!(s.refresh(40, true), None);
    let newer = s.refresh(60, false).unwrap();
    assert!(!s.complete(early, 70, Some(&home)));
    assert!(!s.complete(newer, 80, Some(&Snapshot::default())));
    assert!(!s.complete(newer, 90, Some(&home)));
    assert_eq!(s.poll(929), None);
    let attempt = s.poll(930).unwrap();
    assert!(!s.complete(attempt, 5930, Some(&home)));
    assert_eq!(s.display, original);
    home.config.dock.reverse();
    let retry = s.poll(6780).unwrap();
    assert!(s.complete(retry, 6790, Some(&home)));
    assert!(s.display.catalog.find("example.box").is_some());
    home.apps.retain(|a| a.id != "example.box");
    let change = s.refresh(6900, false).unwrap();
    assert!(s.complete(change, 6901, Some(&home)));
    assert!(s.display.catalog.find("example.box").is_none());
    assert!(s.ready);
}
#[test]
fn no_retry_storm_if_service_never_answers() {
    let mut s = Startup::default();
    s.refresh(0, false).unwrap();
    let attempts = (1..1000).filter(|i| s.poll(i * 1000).is_some()).count();
    // Six quick ones, two minutes of slow ones, then one a minute.
    assert!((25..40).contains(&attempts), "{attempts}");
    assert!(s.refresh(1_000_000, true).is_some());
}
#[test]
fn offline_actions_use_only_confirmed_current_targets() {
    let (s, mut home) = primed();
    let mut sim = Simulator::default();
    sim.reply = None;
    let s = Startup::cached(s.display);
    assert!(!s.ready);
    let app = s.destination("example.cable", &home.apps).unwrap();
    sim.launch(app.clone()).unwrap();
    assert!(sim.launch(app).is_err());
    sim.transition(Activity::Home);
    sim.launch(s.destination("example.box", &home.apps).unwrap())
        .unwrap();
    assert_eq!(
        sim.launches(),
        [
            Destination::App("example.cable".into()),
            Destination::Hdmi(3)
        ]
    );
    assert!(s.destination("__live", &home.apps).is_none());
    assert!(s.destination("example.news", &home.apps).is_none());
    assert!(s.destination("example.cable", &[]).is_none());
    home.apps
        .iter_mut()
        .find(|a| a.id == "example.box")
        .unwrap()
        .input = Some(4);
    assert!(s.destination("example.box", &home.apps).is_none());
}
#[test]
fn atomic_cache_keeps_display_and_thumbnails_together() {
    let (mut s, _) = primed();
    let dir = std::env::temp_dir().join(format!(
        "calm-synthetic-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir(&dir).unwrap();
    let id = "example.cable".to_string();
    s.display.icons.insert(
        id.clone(),
        Thumbnail {
            width: 1,
            height: 1,
            rgba: vec![1, 2, 3, 255],
        },
    );
    s.display.save(&dir).unwrap();
    let good = Display::load(&dir).unwrap();
    assert_eq!(good, s.display);
    s.display.icons.get_mut(&id).unwrap().width = 193;
    assert!(s.display.save(&dir).is_err());
    assert_eq!(Display::load(&dir).unwrap(), good);
    let file = dir.join("display.v1");
    let data = std::fs::read(&file).unwrap();
    for n in [0, 9, data.len() - 1] {
        std::fs::write(&file, &data[..n]).unwrap();
        assert!(Display::load(&dir).is_err());
    }
    std::fs::remove_file(file).unwrap();
    std::fs::remove_dir(dir).unwrap();
}
