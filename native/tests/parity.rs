use calm_home::layout::{Button, DEFAULT_BAR, Dock, visible_buttons};
use calm_home::navigation::Navigation;
use sdl2::keyboard::Keycode;
use std::process::Command;

fn ids(s: &str) -> Vec<&str> {
    if s.is_empty() {
        Vec::new()
    } else {
        s.split(',').collect()
    }
}

#[test]
fn agrees_with_classic() {
    let result = Command::new("node")
        .arg("tests/classic.mjs")
        .output()
        .expect("Node is needed to run Classic");
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    let fixtures = String::from_utf8(result.stdout).unwrap();
    let mut count = 0;
    for row in fixtures.lines() {
        let fields: Vec<_> = row.split('\t').collect();
        match fields.as_slice() {
            ["dock", available, saved, hidden, limit, tv, iptv, expected] => {
                let dock = Dock {
                    available: &ids(available),
                    saved: &ids(saved),
                    hidden: &ids(hidden),
                    television: (!tv.is_empty()).then_some(*tv),
                    iptv: (!iptv.is_empty()).then_some(*iptv),
                };
                assert_eq!(dock.visible(limit.parse().unwrap()), ids(expected), "{row}");
            }
            ["bar", live, switch, buttons, expected] => {
                let buttons = if *buttons == "default" {
                    DEFAULT_BAR.to_vec()
                } else {
                    ids(buttons)
                        .into_iter()
                        .map(|s| match s.strip_prefix('@') {
                            Some(id) => Button::App(id),
                            None => Button::Action(s),
                        })
                        .collect()
                };
                let shown: Vec<_> =
                    visible_buttons(&buttons, live.parse().unwrap(), switch.parse().unwrap())
                        .into_iter()
                        .map(|i| match buttons[i] {
                            Button::App(id) => format!("@{id}"),
                            Button::Action(action) => action.to_owned(),
                        })
                        .collect();
                assert_eq!(shown, ids(expected), "{row}");
            }
            ["move", widths, keys, expected] => {
                let widths = ids(widths).iter().map(|n| n.parse().unwrap()).collect();
                let mut nav = Navigation::new(widths);
                let places: Vec<_> = keys
                    .bytes()
                    .enumerate()
                    .map(|(i, k)| {
                        let k = [Keycode::Left, Keycode::Up, Keycode::Right, Keycode::Down]
                            [usize::from(k - b'0')];
                        nav.step(k, false, i as u64 * 100);
                        format!("{}.{}", nav.focus.row, nav.focus.col)
                    })
                    .collect();
                assert_eq!(places, ids(expected), "{row}");
            }
            _ => panic!("Unexpected Classic fixture {row}"),
        }
        count += 1;
    }
    assert_eq!(count, 175);
}
