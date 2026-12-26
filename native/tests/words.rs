//! Every text of the native Home has its translations. A text that has none is read in
//! English, which nobody notices who reads English.
use calm_home::words::{Words, menus};
use serde_json::Value;
use std::{
    fs,
    path::{Path, PathBuf},
};

const LANGUAGES: [&str; 4] = ["fr", "de", "nl", "es"];
/// The same in every language. What has no small letter, as VPN, needs no line here.
const NAMES: [&str; 23] = [
    "HDMI",
    "Apple TV",
    "Auckland",
    "Bangkok",
    "Chicago",
    "Chromecast",
    "Denver",
    "Dock",
    "Guest",
    "Home Chooser",
    "Internet",
    "LG Home",
    "Luma",
    "Netflix",
    "PlayStation",
    "Spotify",
    "São Paulo",
    "Wi-Fi",
    "Xbox",
    "YouTube",
    "TV box",
    "Script",
    "Widgets",
];
/// They speak to whoever builds or tests Home, in English. What they give to `t` counts.
const TOOLS: [&str; 9] = [
    "fallback.rs",
    "keep.rs",
    "lifecycle.rs",
    "main.rs",
    "probe.rs",
    "render.rs",
    "simulator.rs",
    "store.rs",
    "times.rs",
];

struct Text {
    file: String,
    /// The code just before it.
    before: String,
    text: String,
}
/// The texts between quotes, without comments and tests.
fn literals(file: &str, source: &str) -> Vec<Text> {
    let code: String = source
        .split("#[cfg(test)]")
        .next()
        .unwrap()
        .lines()
        .filter(|l| !l.trim_start().starts_with("//"))
        .collect::<Vec<_>>()
        .join("\n")
        .replace("'\"'", "' '");
    let mut all = vec![];
    let mut rest = code.as_str();
    while let Some(start) = rest.find('"') {
        let mut text = String::new();
        let mut chars = rest[start + 1..].char_indices();
        let mut end = rest.len();
        while let Some((i, c)) = chars.next() {
            match c {
                '"' => {
                    end = start + 1 + i;
                    break;
                }
                '\\' => match chars.next().unwrap().1 {
                    'u' => {
                        let code = chars.by_ref().map(|c| c.1).take_while(|c| *c != '}');
                        let code = u32::from_str_radix(&code.skip(1).collect::<String>(), 16);
                        text.push(char::from_u32(code.unwrap()).unwrap());
                    }
                    other => text.push(other),
                },
                c => text.push(c),
            }
        }
        all.push(Text {
            file: file.into(),
            before: rest[..start].trim_end().into(),
            text,
        });
        rest = &rest[(end + 1).min(rest.len())..];
    }
    all
}
impl Text {
    /// It goes to a function that translates.
    fn given(&self) -> bool {
        let calls = [".t(", " t(", "(t(", ".title(", ".about(", "row("];
        calls.iter().any(|c| self.before.ends_with(c))
    }
    /// Words for people, wherever they are: many are chosen first and translated later.
    fn looks_like_one(&self) -> bool {
        let known = |c: char| c.is_alphanumeric() || " .,:'’%-…()?".contains(c);
        self.text
            .starts_with(|c: char| c.is_uppercase() || c == '%')
            && self.text.chars().filter(|c| c.is_alphabetic()).count() > 2
            && self.text.chars().any(char::is_lowercase)
            && self.text.chars().all(known)
            && !self.text.contains("::")
            && !TOOLS.contains(&self.file.as_str())
    }
}
fn sources(folder: &Path, found: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(folder).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            sources(&path, found);
        } else {
            found.push(path);
        }
    }
}
fn texts() -> Vec<Text> {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let (mut all, mut found) = (vec![], vec![]);
    sources(&folder, &mut found);
    assert!(found.contains(&folder.join("scene/places.rs")));
    for path in found {
        let file = path.file_name().unwrap().to_str().unwrap().to_owned();
        all.extend(literals(&file, &fs::read_to_string(&path).unwrap()));
    }
    all.retain(|t| (t.given() || t.looks_like_one()) && !NAMES.contains(&t.text.as_str()));
    all
}
fn tables() -> Value {
    serde_json::from_str(include_str!("../art/words.json")).unwrap()
}

#[test]
fn every_text_has_its_translations() {
    let (tables, all) = (tables(), texts());
    assert!(all.len() > 300, "only {} texts found", all.len());
    let mut missing = vec![];
    for t in &all {
        for language in LANGUAGES {
            let said = tables["text"][language]
                .get(&t.text)
                .and_then(Value::as_str);
            if said.is_none_or(str::is_empty) {
                missing.push(format!("{}: {:?} in {language}", t.file, t.text));
            }
        }
    }
    assert!(missing.is_empty(), "{missing:#?}");
}
#[test]
fn a_name_has_its_place_in_every_language() {
    let (tables, all) = (tables(), texts());
    for t in &all {
        for language in LANGUAGES {
            let said = tables["text"][language][&t.text].as_str().unwrap_or("");
            let places = said.matches("%s").count();
            let about = t.before.ends_with(".about(");
            let expected = t.text.matches("%s").count();
            // `about` puts the name last where the language has no place for it.
            assert!(
                places == expected || about && places == 1,
                "{}: {:?} in {language}: {said}",
                t.file,
                t.text
            );
        }
    }
}
#[test]
fn regions_spell_it_their_way() {
    let british = ["customis", "avourite", "programme", "colour", "centre"];
    for t in texts() {
        let american = Words::new("en-US").t(&t.text).to_lowercase();
        let left = british.iter().find(|b| american.contains(**b));
        assert_eq!(left, None, "{american}");
        for tag in ["de-CH", "de-LI"] {
            assert!(!Words::new(tag).t(&t.text).contains('ß'), "{}", t.text);
        }
    }
}
#[test]
fn a_text_without_translations_is_noticed() {
    let source = r#"
        // "A comment"
        let a = w.t("lower case"); let q = '"';
        say("Said \u{2019}later\u{2019}"); w.t(if on { "Turned" } else { "id" })
        #[cfg(test)] mod tests { "Not this" }"#;
    let found = literals("home.rs", source);
    let texts: Vec<_> = found
        .iter()
        .filter(|t| t.given() || t.looks_like_one())
        .map(|t| t.text.as_str())
        .collect();
    assert_eq!(texts, ["lower case", "Said ’later’", "Turned"]);
}
#[test]
fn the_language_of_the_menus_is_read_from_the_tv() {
    // As a C4 keeps it: the menus in one language, the voices and the guide in others.
    let kept = r#"{"localeInfo":{"keyboards":["en","fr"],"locales":{"UI":"fr-CH","FMT":"en-GB","NLP":"en-GB","AUD":"de-DE","TV":"en-GB"},"clock":"locale","timezone":""},"country":"CHE"}"#;
    assert_eq!(menus(kept).as_deref(), Some("fr-CH"));
    assert_eq!(Words::new(&menus(kept).unwrap()).language, "fr");
    let ui = |tag: &str| {
        let all = serde_json::json!({"localeInfo": {"locales": {"UI": tag}}});
        menus(&all.to_string())
    };
    assert_eq!(ui("zh-Hans-CN").as_deref(), Some("zh-Hans-CN"));
    for bad in ["", "f", "fr/../..", "fr CH", &"f".repeat(41)] {
        assert_eq!(ui(bad), None, "{bad}");
    }
    for other in [
        "",
        "{}",
        "fr-CH",
        "null",
        r#"{"localeInfo":{"locales":{"UI":7}}}"#,
        &kept[..60],
    ] {
        assert_eq!(menus(other), None, "{other}");
    }
}
