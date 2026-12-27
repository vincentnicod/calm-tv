use calm_home::{catalog::Catalog, profile::Snapshot};
#[test]
fn matches_classic_inventories() {
    let output = std::process::Command::new("node")
        .arg("tests/catalog.mjs")
        .env("LC_ALL", "en_GB.UTF-8")
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let lines = String::from_utf8(output.stdout).unwrap();
    assert_eq!(lines.lines().count(), 40);
    for line in lines.lines() {
        let case: serde_json::Value = serde_json::from_str(line).unwrap();
        let s: Snapshot = serde_json::from_value(case["input"].clone()).unwrap();
        let actual = Catalog::from_snapshot(&s);
        assert_eq!(serde_json::to_value(actual).unwrap(), case["expected"]);
    }
}
