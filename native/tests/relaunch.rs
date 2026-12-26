//! The TV asks for a Home that already runs, behind another app. SDL-webOS hears it in a thread of
//! its own, writes it down and only then raises the window, without sending that. The main thread
//! has to wake for it, or Home stays where it is. The text is the one a C4 sent.
use calm_home::lifecycle;
use sdl2::{event::Event, sys};
use std::time::{Duration, Instant};

const SYSTEM: i32 = sys::SDL_LogCategory::SDL_LOG_CATEGORY_SYSTEM as i32;

/// As SDL_webos_init.c does, from the thread of the bus.
fn told(event: &str) {
    let text = format!(
        r#"{{"event":"{event}","reason":"undefined","appId":"com.cleanyourtv.calm.native","parameters":{{}},"returnValue":true}}"#
    );
    let text = std::ffi::CString::new(text).unwrap();
    // SAFETY: the format takes this one text.
    unsafe { sys::SDL_LogInfo(SYSTEM, c"lifecycleEvent(v2): %s".as_ptr(), text.as_ptr()) };
}

#[test]
fn a_relaunch_wakes_a_waiting_home() {
    // No screen is needed: what counts is the wait.
    sdl2::hint::set("SDL_VIDEODRIVER", "dummy");
    let sdl = sdl2::init().unwrap();
    let video = sdl.video().unwrap();
    let window = video.window("Home", 64, 64).build().unwrap();
    lifecycle::listen(&sdl.event().unwrap()).unwrap();
    let mut pump = sdl.event_pump().unwrap();
    while lifecycle::wait(&mut pump, 50).is_some() {}
    for round in 0..3 {
        let bus = std::thread::spawn(|| {
            std::thread::sleep(Duration::from_millis(80));
            told("launch");
            told("relaunch");
        });
        let began = Instant::now();
        let event = lifecycle::wait(&mut pump, 20_000).expect("still asleep");
        assert!(began.elapsed() < Duration::from_secs(5), "round {round}");
        assert!(lifecycle::wanted(&event), "{event:?}");
        bus.join().unwrap();
        // Once for each time, and nothing for the rest.
        assert!(lifecycle::wait(&mut pump, 50).is_none());
    }
    let other = Event::Quit { timestamp: 0 };
    assert!(!lifecycle::wanted(&other));
    drop(window);
}
