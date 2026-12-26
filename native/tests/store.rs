use calm_home::store::{Choice, Store};
use serde_json::{Value, json};
use std::path::PathBuf;

#[test]
fn choices_and_broken_themes_match_classic() {
    let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("themes");
    let output = std::process::Command::new("node")
        .arg("tests/store.mjs")
        .arg(&dir)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let store = Store::open(Some(dir));
    let (mut shown, mut set) = (0, 0);
    for line in String::from_utf8(output.stdout).unwrap().lines() {
        let case: Value = serde_json::from_str(line).unwrap();
        if case["kind"] == "show" {
            shown += 1;
            let choice = store.current(&json!({"id": case["id"]}));
            let spec = store.design(&choice);
            assert_eq!(spec.id, case["shown"], "{line}");
            assert_eq!(spec.name, case["name"], "{line}");
            assert_eq!(spec.text("colors.accent"), case["accent"], "{line}");
            assert_eq!(spec.int("dock.count"), case["dockN"], "{line}");
            assert_eq!(spec.text("effects.wallpaper"), case["wallpaper"], "{line}");
            assert_eq!(
                store.wallpaper(&spec).is_some(),
                case["wallpaper"] != "",
                "{line}"
            );
        } else {
            set += 1;
            let id = case["body"]["id"].as_str().unwrap();
            let next = store.choose(&case["start"], id, case["body"]["accent"].as_str());
            assert_eq!(next.is_some(), case["ok"] == true, "{line}");
            assert_eq!(
                next.unwrap_or(case["start"].clone()),
                case["theme"],
                "{line}"
            );
        }
    }
    assert_eq!((shown, set), (20, 42));
}

#[test]
fn revert_swaps_and_can_be_undone() {
    let store = Store::open(None);
    let first = json!({"id": "lin", "accent": "#4c8dff"});
    let second = store.choose(&first, "aurore", None).unwrap();
    assert_eq!(store.current(&second).accent, "");
    let back = store.revert(&second).unwrap();
    assert_eq!(
        store.current(&back),
        Choice {
            id: "lin".into(),
            accent: "#4c8dff".into()
        }
    );
    assert_eq!(store.current(&store.revert(&back).unwrap()).id, "aurore");
    assert_eq!(store.revert(&first), None);
    assert_eq!(
        store.design(&store.current(&back)).text("colors.accent"),
        "#4c8dff"
    );
    // The service sends the resolved form, where the accent is a variable.
    let resolved = json!({"id": "calm", "vars": {"--acc": "#ff5a5f"}});
    assert_eq!(store.current(&resolved).accent, "#ff5a5f");
    let own = json!({"id": "calm", "vars": {"--acc": "#f2f3f5"}});
    assert_eq!(store.current(&own).accent, "");
    assert_eq!(store.list().len(), 7);
}
