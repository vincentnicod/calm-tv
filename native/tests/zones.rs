//! The time zones offered for the world clocks against the zone data of Node on this computer.
use calm_home::zones::{USUAL, ZONES, zone_of};
use serde_json::Value;
use std::process::Command;

#[test]
fn the_clocks_change_when_they_do_in_the_real_zones() {
    let out = Command::new("node")
        .arg(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/zones.mjs"))
        .args(ZONES.iter().map(|z| z.official))
        .output()
        .unwrap();
    let real: Value = serde_json::from_slice(&out.stdout).unwrap();
    let mut changes = 0;
    for z in &ZONES {
        let list = real[z.official].as_array().unwrap();
        for (i, change) in list.iter().enumerate() {
            let (at, offset) = (change[0].as_i64().unwrap(), change[1].as_i64().unwrap());
            assert_eq!(z.offset(at), offset, "{} from {at}", z.id);
            let end = list
                .get(i + 1)
                .map_or(at + 86_400, |n| n[0].as_i64().unwrap());
            assert_eq!(z.offset(end - 1), offset, "{} until {end}", z.id);
            assert_eq!(z.offset((at + end) / 2), offset, "{} between", z.id);
            changes += 1;
        }
    }
    assert!(changes > 100, "{changes}");
    assert!(USUAL.iter().all(|id| zone_of(id).is_some()));
}
