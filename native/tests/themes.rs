use calm_home::{
    motion::Track,
    scene::Scene,
    schema::{Spec, wallpaper_name},
};
use serde_json::Value;
use std::collections::HashMap;

#[test]
fn themes_resolve_exactly_like_classic() {
    let output = std::process::Command::new("node")
        .arg("tests/themes.mjs")
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let mut known: HashMap<String, Spec> = HashMap::new();
    let mut count = 0;
    for line in String::from_utf8(output.stdout).unwrap().lines() {
        let case: Value = serde_json::from_str(line).unwrap();
        let id = case["id"].as_str().unwrap();
        let base = case["baseId"].as_str().map(|id| &known[id]);
        let actual = Spec::normalize(&case["raw"], id, base, |_| false);
        count += 1;
        let expected = &case["theme"];
        let Some(spec) = actual else {
            assert!(expected.is_null(), "{id}");
            continue;
        };
        assert_eq!(spec.name, expected["name"], "{id}");
        assert_eq!(spec.author, expected["author"], "{id}");
        let values = expected["v"].as_object().unwrap();
        assert_eq!(values.len(), spec.values.len());
        for (key, want) in values {
            let have = &spec.values[key.as_str()];
            match (have.as_f64(), want.as_f64()) {
                (Some(a), Some(b)) => assert!((a - b).abs() < 1e-9, "{id} {key} {a} {b}"),
                _ => assert_eq!(have, want, "{id} {key}"),
            }
        }
        let want = &case["resolved"];
        let scene = Scene::new(spec.clone());
        assert_eq!(scene.columns() as u64, want["cols"], "{id}");
        assert_eq!(scene.view_top(), want["viewTop"], "{id}");
        // Lower than in Classic only where the ring of a focused tile would cut the names below the dock. Of the real designs that is Horizon.
        let lower = i64::from(scene.grid_offset()) - want["gridTop"].as_i64().unwrap();
        let named = !spec.on("shelf.show")
            && spec.text("dock.style") == "tile"
            && spec.text("grid.mode") != "overlay"
            && spec.auto("grid.y").is_none();
        match id {
            "horizon" => assert_eq!(lower, 11),
            _ if id.starts_with("case-") && named => assert!(lower >= 0, "{id}"),
            _ => assert_eq!(lower, 0, "{id}"),
        }
        match scene.track(40) {
            Track::Push { up, .. } => {
                assert_eq!(up, want["push"]["up"], "{id}");
            }
            Track::Overlay { .. } => assert_eq!(want["overlay"], true, "{id}"),
            Track::Below { .. } => {
                assert!(want["push"].is_null() && want["overlay"] == false, "{id}");
            }
        }
        if !id.starts_with("case-") {
            known.insert(id.into(), spec);
        }
    }
    assert!(count > 420);
}

#[test]
fn wallpaper_names_are_never_paths() {
    for good in ["warm.jpg", "a_b-2.webp", "x.png"] {
        assert!(wallpaper_name(good), "{good}");
    }
    for bad in [
        "../warm.jpg",
        "a/b.png",
        ".jpg",
        "a.gif",
        "a.JPG",
        "",
        "é.jpg",
        "a.b.jpg",
    ] {
        assert!(!wallpaper_name(bad), "{bad}");
    }
}
