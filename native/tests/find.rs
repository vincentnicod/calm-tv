use calm_home::{
    find::{Input, entries, fold, search},
    profile::Snapshot,
    words::Words,
};
use serde_json::{Value, json};

#[test]
fn results_match_classic_in_every_language() {
    for tag in ["en-GB", "fr-CH", "de-CH", "nl-NL", "es-ES"] {
        let output = std::process::Command::new("node")
            .args(["tests/find.mjs", tag])
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let words = Words::new(tag);
        let lines = String::from_utf8(output.stdout).unwrap();
        assert_eq!(lines.lines().count(), 42);
        for line in lines.lines() {
            let case: Value = serde_json::from_str(line).unwrap();
            let snapshot: Snapshot = serde_json::from_value(case["snapshot"].clone()).unwrap();
            let inputs: Vec<Input> = serde_json::from_value(case["inputs"].clone()).unwrap();
            let query = case["query"].as_str().unwrap();
            assert_eq!(fold(query), case["folded"], "{query}");
            let list = entries(&snapshot, &inputs, &words);
            let found: Vec<_> = search(&list, query, &snapshot, &words)
                .iter()
                .map(|e| json!([e.id, e.label, e.input]))
                .collect();
            assert_eq!(json!(found), case["ids"], "{tag} {query:?}");
        }
    }
}
