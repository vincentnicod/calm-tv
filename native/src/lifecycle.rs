//! Keep the native application subordinate to the compositor. SDL-webOS owns
//! the one lifecycle-v2 registration. No second bus connection or delayed launch.
use crate::navigation::Navigation;
use sdl2::{
    EventSubsystem,
    event::{Event, WindowEvent},
    keyboard::Keycode,
    sys,
};
use std::{
    ffi::{CStr, c_char, c_int, c_void},
    sync::atomic::{AtomicU32, Ordering},
};

/// The kind of event for "the TV wants Home in front". 0: nobody listens yet.
static WANTED: AtomicU32 = AtomicU32::new(0);

/// The TV asked for a Home that already runs. SDL hears it in a thread of its own, writes it
/// down and raises the window there, but does not send that request: it stays in the program
/// until the main thread wakes, and behind another app that can take a minute (seen on a C4).
/// What SDL writes down comes here first and wakes the main thread, which raises the window
/// itself. `audit.py` checks that the packaged SDL still says it in these words.
fn relaunched(message: &[u8]) -> bool {
    let Some(rest) = message.strip_prefix(b"lifecycleEvent(v") else {
        return false;
    };
    let json = rest.iter().position(|c| *c == b'{').map(|at| &rest[at..]);
    let told = json.and_then(|j| serde_json::from_slice::<serde_json::Value>(j).ok());
    told.is_some_and(|t| ["event", "message"].iter().any(|k| t[*k] == "relaunch"))
}
unsafe extern "C" fn written(
    _: *mut c_void,
    category: c_int,
    priority: sys::SDL_LogPriority,
    message: *const c_char,
) {
    // SAFETY: SDL hands over a text that ends, for the time of this call.
    let text = unsafe { CStr::from_ptr(message) }.to_bytes();
    let system = category == sys::SDL_LogCategory::SDL_LOG_CATEGORY_SYSTEM as c_int;
    if !system || priority as u32 >= sys::SDL_LogPriority::SDL_LOG_PRIORITY_CRITICAL as u32 {
        eprintln!("SDL: {}", String::from_utf8_lossy(text));
    } else if relaunched(text) {
        // SAFETY: an event of zeros is valid, and SDL takes events from any thread.
        unsafe {
            let mut event: sys::SDL_Event = std::mem::zeroed();
            event.type_ = WANTED.load(Ordering::Relaxed);
            sys::SDL_PushEvent(&mut event);
        }
    }
}
/// Hear of every time the TV asks for Home. Once, before the window is there.
pub fn listen(events: &EventSubsystem) -> Result<(), String> {
    // SAFETY: one kind of event for the whole run, without pointers. `written` stays valid.
    unsafe {
        WANTED.store(events.register_event()?, Ordering::Relaxed);
        sys::SDL_LogSetOutputFunction(Some(written), std::ptr::null_mut());
        sys::SDL_LogSetPriority(
            sys::SDL_LogCategory::SDL_LOG_CATEGORY_SYSTEM as c_int,
            sys::SDL_LogPriority::SDL_LOG_PRIORITY_INFO,
        );
    }
    Ok(())
}
/// Raise the window now if this event asks for it. It is sent with the next wait.
pub fn wanted(event: &Event) -> bool {
    matches!(event, Event::User { type_, .. } if *type_ == WANTED.load(Ordering::Relaxed))
}

#[cfg(all(target_arch = "arm", target_os = "linux"))]
pub fn configure() -> Result<(), String> {
    use crate::catalog::NATIVE_ID;
    let id = std::ffi::CString::new(NATIVE_ID).unwrap();
    // SAFETY: invoked in single-threaded startup before SDL initialization.
    // Both C strings are valid throughout the call. Never impersonate stock Home.
    if unsafe { sdl2::sys::SDL_setenv(c"APPID".as_ptr(), id.as_ptr(), 1) } != 0 {
        return Err("Cannot configure native identity".into());
    }
    for name in [
        "SDL_WEBOS_REGISTER_APP",
        "SDL_WEBOS_ACCESS_POLICY_KEYS_HOME",
        "SDL_WEBOS_ACCESS_POLICY_KEYS_BACK",
        "SDL_WEBOS_ACCESS_POLICY_KEYS_EXIT",
        "SDL_VIDEO_ALLOW_SCREENSAVER",
    ] {
        if !sdl2::hint::set(name, "true") {
            return Err(format!("Could not apply SDL hint {name}"));
        }
    }
    Ok(())
}

/// SDL's host bindings do not include the TV extension scancodes.
#[cfg(any(test, all(target_arch = "arm", target_os = "linux")))]
fn translated(scan: u32) -> Option<Keycode> {
    match scan {
        384 => Some(Keycode::AcHome),
        482 | 505 => Some(Keycode::AcBack),
        // Red, green, yellow and blue
        486 => Some(Keycode::F1),
        487 => Some(Keycode::F2),
        488 => Some(Keycode::F3),
        489 => Some(Keycode::F4),
        _ => None,
    }
}

/// The next event. Positions of the pointer that wait one after the other are one, the last:
/// there are more of them than pictures, and each could cost a picture.
pub fn wait(pump: &mut sdl2::EventPump, ms: u32) -> Option<Event> {
    let mut event = next(pump, ms)?;
    while matches!(event, Event::MouseMotion { .. })
        && let Some(later) = later_position()
    {
        event = later;
    }
    Some(event)
}
/// The event at the head of the queue, if it is a position of the pointer.
fn later_position() -> Option<Event> {
    use sdl2::sys::{SDL_EventType::*, SDL_PeepEvents, SDL_eventaction::*};
    let mut slot = std::mem::MaybeUninit::uninit();
    let mut head = |action| {
        let (first, last) = (SDL_FIRSTEVENT as u32, SDL_LASTEVENT as u32);
        // SAFETY: room for one event, read only after SDL wrote one. Only this thread takes
        // events out, so the head that was looked at is the one that is taken.
        unsafe {
            let n = SDL_PeepEvents(slot.as_mut_ptr(), 1, action, first, last);
            (n == 1).then(|| slot.assume_init())
        }
    };
    // SAFETY: every kind of event begins with its type.
    let kind = unsafe { head(SDL_PEEKEVENT)?.type_ };
    if kind != SDL_MOUSEMOTION as u32 {
        return None;
    }
    head(SDL_GETEVENT).map(Event::from_ll)
}
fn next(pump: &mut sdl2::EventPump, ms: u32) -> Option<Event> {
    #[cfg(not(all(target_arch = "arm", target_os = "linux")))]
    {
        pump.wait_event_timeout(ms)
    }
    #[cfg(all(target_arch = "arm", target_os = "linux"))]
    {
        let _ = pump;
        let mut slot = std::mem::MaybeUninit::<sys::SDL_Event>::uninit();
        // SAFETY: the exclusive SDL event pump is held on the main thread.
        // Read only initialized events. Access the raw scan field as an ABI
        // integer before consulting any Rust enum and normalize TV extensions.
        unsafe {
            if sys::SDL_WaitEventTimeout(slot.as_mut_ptr(), ms as i32) != 1 {
                return None;
            }
            let mut raw = slot.assume_init();
            if raw.type_ == sys::SDL_EventType::SDL_KEYDOWN as u32
                || raw.type_ == sys::SDL_EventType::SDL_KEYUP as u32
            {
                let scan = std::ptr::addr_of!(raw.key.keysym.scancode)
                    .cast::<u32>()
                    .read();
                if scan >= 300 {
                    raw.key.keysym.scancode = sys::SDL_Scancode::SDL_SCANCODE_UNKNOWN;
                    if let Some(key) = translated(scan) {
                        raw.key.keysym.sym = i32::from(key);
                    }
                }
            }
            Some(Event::from_ll(raw))
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Decision {
    Pass,
    Ignore,
    Redraw,
    Quit,
}

/// A restored surface or a timer alone does not prove that Home owns focus.
pub fn route(nav: &mut Navigation, e: &Event, now: u64) -> Decision {
    match e {
        Event::AppTerminating { .. } | Event::Quit { .. } => Decision::Quit,
        Event::AppWillEnterBackground { .. }
        | Event::AppDidEnterBackground { .. }
        | Event::Window {
            win_event: WindowEvent::FocusLost | WindowEvent::Hidden | WindowEvent::Minimized,
            ..
        } => {
            nav.suspend();
            Decision::Ignore
        }
        Event::AppDidEnterForeground { .. }
        | Event::Window {
            win_event: WindowEvent::FocusGained,
            ..
        } => {
            if nav.hidden {
                nav.resume(now);
                nav.close_grid();
                Decision::Redraw
            } else {
                Decision::Ignore
            }
        }
        Event::Window {
            win_event: WindowEvent::Restored | WindowEvent::Shown,
            ..
        } => Decision::Ignore,
        _ if nav.hidden => Decision::Ignore,
        Event::KeyDown {
            keycode: Some(Keycode::AcHome | Keycode::Home),
            repeat,
            ..
        } => {
            if *repeat {
                return Decision::Ignore;
            }
            nav.resume(now);
            if nav.home() {
                Decision::Redraw
            } else {
                Decision::Ignore
            }
        }
        _ => Decision::Pass,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        navigation::Position,
        simulator::{Activity, Simulator},
    };
    fn home() -> Event {
        Event::KeyDown {
            timestamp: 0,
            window_id: 1,
            keycode: translated(384),
            scancode: None,
            keymod: sdl2::keyboard::Mod::NOMOD,
            repeat: false,
        }
    }
    #[test]
    fn only_a_relaunch_brings_home_back() {
        for (told, wanted) in [
            (
                r#"lifecycleEvent(v2): {"event":"relaunch","reason":"undefined","appId":"x","parameters":{},"returnValue":true}"#,
                true,
            ),
            (
                r#"lifecycleEvent(v1): {"message":"relaunch","returnValue":true}"#,
                true,
            ),
            (
                r#"lifecycleEvent(v2): {"event":"launch","parameters":{"was":"relaunch"}}"#,
                false,
            ),
            (
                r#"lifecycleEvent(v2): {"event":"close","reason":"memoryReclaim"}"#,
                false,
            ),
            (
                r#"lifecycleEvent(v2): {"returnValue":true,"subscribed":true}"#,
                false,
            ),
            (r#"Screen saver request: {"event":"relaunch"}"#, false),
            ("lifecycleEvent(v2): {\"event\":\"relaunch\"", false),
            ("lifecycleEvent(v", false),
            ("", false),
        ] {
            assert_eq!(relaunched(told.as_bytes()), wanted, "{told}");
        }
    }
    #[test]
    fn home_on_foreground_never_exits_or_opens_recents() {
        assert_eq!(translated(482), Some(Keycode::AcBack));
        assert_eq!(translated(505), Some(Keycode::AcBack));
        assert_eq!(translated(486), Some(Keycode::F1));
        assert_eq!(translated(489), Some(Keycode::F4));
        assert_eq!(translated(485), None);
        let mut n = Navigation::new(vec![6, 5, 10]);
        n.focus = Position { row: 2, col: 3 };
        assert_eq!(route(&mut n, &home(), 0), Decision::Redraw);
        for t in 1..12 {
            assert_eq!(route(&mut n, &home(), t), Decision::Ignore);
        }
        assert_eq!(n.focus, Position { row: 1, col: 3 });
        assert_eq!(
            route(&mut n, &Event::Quit { timestamp: 0 }, 42),
            Decision::Quit
        );
    }
    #[test]
    fn late_events_do_not_interrupt_other_surfaces() {
        let mut sim = Simulator::default();
        let mut n = Navigation::new(vec![6, 5, 10]);
        for active in [
            Activity::Hdmi,
            Activity::App,
            Activity::AirPlay,
            Activity::Suspended,
        ] {
            sim.transition(active);
            n.focus = Position { row: 2, col: 2 };
            route(&mut n, &Event::AppWillEnterBackground { timestamp: 0 }, 0);
            for e in [
                Event::Window {
                    timestamp: 0,
                    window_id: 1,
                    win_event: WindowEvent::Restored,
                },
                home(),
                Event::AppWillEnterForeground { timestamp: 0 },
            ] {
                assert_eq!(route(&mut n, &e, 500), Decision::Ignore);
            }
            assert!(n.hidden && !sim.visible() && sim.launches().is_empty());
            sim.transition(Activity::Home);
            let foreground = Event::AppDidEnterForeground { timestamp: 0 };
            assert_eq!(route(&mut n, &foreground, 900), Decision::Redraw);
            assert_eq!(route(&mut n, &foreground, 901), Decision::Ignore);
            assert_eq!(n.focus, Position { row: 1, col: 2 });
        }
    }
}
