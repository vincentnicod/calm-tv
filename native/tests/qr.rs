//! Our QR codes against the encoder the manager already uses (tests/qr.mjs). The two
//! may choose another mask, so the codes are compared without it.
use calm_home::qr::{Code, flips};
use serde_json::{Value, json};
use std::{
    io::Write,
    process::{Command, Stdio},
};

#[test]
fn the_same_code_as_another_encoder() {
    let mut texts = vec![
        "A".to_owned(),
        "WIFI:T:WPA;S:Guests;P:made-up-password;;".into(),
        "WIFI:T:nopass;S:Café ☕ Gäste;;".into(),
    ];
    // Every version, at its limit and one byte over.
    for n in [
        14, 15, 26, 27, 42, 43, 62, 63, 84, 85, 106, 107, 122, 123, 152, 153,
    ] {
        texts.push("k".repeat(n));
    }
    for n in [180, 181, 213, 214, 251, 252, 287] {
        texts.push("7;".repeat(n)[..n].into());
    }
    let script = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/qr.mjs");
    let mut child = Command::new("node")
        .arg(script)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut to = child.stdin.take().unwrap();
    to.write_all(json!(texts).to_string().as_bytes()).unwrap();
    drop(to);
    let out = child.wait_with_output().unwrap();
    let theirs: Value = serde_json::from_slice(&out.stdout).unwrap();
    for (text, other) in texts.iter().zip(theirs.as_array().unwrap()) {
        let code = Code::new(text).unwrap();
        let rows: Vec<&str> = other
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r.as_str().unwrap())
            .collect();
        assert_eq!(code.side, rows.len(), "{text}");
        let dark = |x: usize, y: usize| rows[y].as_bytes()[x] == b'#';
        let bit = |x| u32::from(dark(x, 8));
        let mask = ((bit(2) << 2) | (bit(3) << 1) | bit(4)) ^ 0b101;
        for y in 0..code.side {
            for x in 0..code.side {
                if code.is_data(x, y) {
                    let ours = code.dark(x, y) ^ flips(code.mask(), x, y);
                    assert_eq!(ours, dark(x, y) ^ flips(mask, x, y), "{text} at {x},{y}");
                } else if mask == code.mask() {
                    assert_eq!(code.dark(x, y), dark(x, y), "{text} at {x},{y}");
                }
            }
        }
    }
    assert!(Code::new(&"x".repeat(288)).is_none());
}

#[test]
fn a_name_cannot_change_the_rest_of_the_text() {
    use calm_home::guest::joining;
    assert_eq!(
        joining("Visitors", "made-up-1", false),
        "WIFI:T:WPA;S:Visitors;P:made-up-1;;"
    );
    assert_eq!(joining("Open", "", true), "WIFI:T:nopass;S:Open;H:true;;");
    let odd = joining(r#"a;b,c:d"e\f"#, "p;H:true;", false);
    assert_eq!(odd, r#"WIFI:T:WPA;S:a\;b\,c\:d\"e\\f;P:p\;H\:true\;;;"#);
    // The longest that can be set up still fits.
    assert!(Code::new(&joining(&";".repeat(32), &";".repeat(63), true)).is_some());
}
