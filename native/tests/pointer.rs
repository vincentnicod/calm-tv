//! A row of waiting positions of the pointer is one event. Nothing else is skipped or moved.
use calm_home::lifecycle;
use sdl2::{event::Event, keyboard::Keycode, mouse::MouseState};

#[test]
fn only_the_last_of_a_row_of_positions_counts() {
    let sdl = sdl2::init().unwrap();
    let queue = sdl.event().unwrap();
    let mut pump = sdl.event_pump().unwrap();
    while lifecycle::wait(&mut pump, 0).is_some() {}
    let position = |x| Event::MouseMotion {
        timestamp: 0,
        window_id: 0,
        which: 0,
        mousestate: MouseState::from_sdl_state(0),
        x,
        y: 5,
        xrel: 0,
        yrel: 0,
    };
    let key = |down| {
        let (timestamp, window_id) = (0, 0);
        let (keycode, scancode) = (Some(Keycode::Right), None);
        let (keymod, repeat) = (sdl2::keyboard::Mod::NOMOD, false);
        if down {
            Event::KeyDown {
                timestamp,
                window_id,
                keycode,
                scancode,
                keymod,
                repeat,
            }
        } else {
            Event::KeyUp {
                timestamp,
                window_id,
                keycode,
                scancode,
                keymod,
                repeat,
            }
        }
    };
    for x in 0..500 {
        queue.push_event(position(x)).unwrap();
    }
    queue.push_event(key(true)).unwrap();
    queue.push_event(position(500)).unwrap();
    queue.push_event(key(false)).unwrap();
    for x in 501..504 {
        queue.push_event(position(x)).unwrap();
    }
    let mut seen = vec![];
    while let Some(event) = lifecycle::wait(&mut pump, 0) {
        match event {
            Event::MouseMotion { x, .. } => seen.push(x),
            Event::KeyDown { .. } => seen.push(-1),
            Event::KeyUp { .. } => seen.push(-2),
            _ => (),
        }
    }
    assert_eq!(seen, [499, -1, 500, -2, 503]);
}
