//! Interface texts. The keys are Classic's English texts, so a missing
//! translation reads in English instead of failing. Built by tools/words.mjs.
//! tests/words.rs fails when a text has no translation.
use icu_collator::{Collator, CollatorBorrowed};
use serde::Deserialize;
use std::{collections::HashMap, sync::OnceLock};

#[derive(Deserialize)]
struct Locale {
    days: Vec<String>,
    short: Vec<String>,
    months: Vec<String>,
    date: String,
    twelve: bool,
    h23: String,
    h12: Vec<String>,
    decimal: String,
}
#[derive(Deserialize)]
struct Tables {
    text: HashMap<String, HashMap<String, String>>,
    locales: HashMap<String, Locale>,
}
fn tables() -> &'static Tables {
    static TABLES: OnceLock<Tables> = OnceLock::new();
    TABLES.get_or_init(|| {
        let mut tables: Tables =
            serde_json::from_slice(include_bytes!("../art/words.json")).expect("embedded texts");
        // Switzerland and Liechtenstein write no ß.
        let german = tables.text["de"].iter().filter(|(_, v)| v.contains('ß'));
        let swiss = german
            .map(|(k, v)| (k.clone(), v.replace('ß', "ss")))
            .collect();
        tables.text.insert("de-CH".into(), swiss);
        tables
    })
}

#[derive(Clone, Copy)]
pub struct Words {
    /// What the region writes differently, then the language.
    text: [Option<&'static HashMap<String, String>>; 2],
    locale: &'static Locale,
    pub language: &'static str,
}
/// Where webOS keeps its language. An app that runs in a jail, as Home does, can read it.
const PREFERENCE: &str = "/var/luna/preferences/localeInfo";
/// The language of the menus in that file, such as fr-CH.
pub fn menus(text: &str) -> Option<String> {
    let all: serde_json::Value = serde_json::from_str(text).ok()?;
    let tag = all["localeInfo"]["locales"]["UI"].as_str()?;
    let good = tag.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-');
    (good && (2..=40).contains(&tag.len())).then(|| tag.to_owned())
}
/// The language to begin with, before the service has named one: the TV's own, or that of the
/// environment. webOS starts its apps with `LANG=C`, which is no language.
pub fn system() -> Option<String> {
    let named = |l: &String| !matches!(l.split('.').next(), Some("" | "C" | "POSIX"));
    let kept = std::fs::metadata(PREFERENCE).is_ok_and(|m| m.len() < 65536);
    let text = kept.then(|| std::fs::read_to_string(PREFERENCE).ok());
    let tag = text.flatten().and_then(|t| menus(&t));
    tag.or_else(|| std::env::var("LANG").ok().filter(named))
}
impl Words {
    /// The TV's locale, such as fr-CH. Unknown languages read in English, and an
    /// unknown region uses the main form of its language.
    pub fn new(tag: &str) -> Self {
        let tables = tables();
        let tag = tag.replace('_', "-");
        let short: String = tag.chars().take(2).collect::<String>().to_lowercase();
        let (language, main) = match short.as_str() {
            "fr" => ("fr", "fr-FR"),
            "de" => ("de", "de-DE"),
            "nl" => ("nl", "nl-NL"),
            "es" => ("es", "es-ES"),
            _ => ("en", "en-GB"),
        };
        let region = match tag.rsplit('-').next().unwrap_or("").to_uppercase() {
            r if r == "LI" => "CH".into(),
            r => r,
        };
        let place = format!("{language}-{region}");
        let locale = tables.locales.get(&place).unwrap_or(&tables.locales[main]);
        Self {
            text: [tables.text.get(&place), tables.text.get(language)],
            locale,
            language,
        }
    }
    pub fn t<'a>(&self, key: &'a str) -> &'a str
    where
        'static: 'a,
    {
        let mut tables = self.text.iter().flatten();
        tables.find_map(|t| t.get(key)).map_or(key, String::as_str)
    }
    /// A text about something with a name. Some languages have a place for the name, `%s`,
    /// else it comes last.
    pub fn about(&self, key: &str, name: &str) -> String {
        let text = self.t(key);
        if text.contains("%s") {
            text.replace("%s", name)
        } else {
            format!("{text} {name}")
        }
    }
    /// Alphabetical order of this language, as localeCompare in the TV's browser.
    pub fn collator(&self) -> CollatorBorrowed<'static> {
        let tag: Result<icu_locale_core::Locale, _> = self.language.parse();
        tag.ok()
            .and_then(|t| Collator::try_new((&t).into(), Default::default()).ok())
            .unwrap_or_else(|| {
                Collator::try_new(Default::default(), Default::default())
                    .expect("compiled root collation")
            })
    }
    /// A menu entry without the dots that announce another menu.
    pub fn title(&self, key: &str) -> String {
        self.t(key).trim_end_matches(['.', '…']).to_owned()
    }
    /// The name of a day at the start of a line. 0 is Sunday.
    pub fn day(&self, weekday: usize) -> String {
        capital(&self.locale.days[weekday % 7])
    }
    /// The same in two or three letters.
    pub fn short_day(&self, weekday: usize) -> String {
        capital(&self.locale.short[weekday % 7])
    }
    pub fn date(&self, weekday: usize, day: i32, month: usize) -> String {
        self.locale
            .date
            .replace("{weekday}", &self.locale.days[weekday % 7])
            .replace("{month}", &self.locale.months[month % 12])
            .replace("{day}", &day.to_string())
    }
    /// A number written with a point, as this language writes it.
    pub fn number(&self, text: &str) -> String {
        text.replace('.', &self.locale.decimal)
    }
    /// `preference` is Classic's setting: "24", "12" or anything else for the locale's own.
    pub fn time(&self, hour: i64, minute: i64, preference: &str) -> String {
        let twelve = match preference {
            "24" => false,
            "12" => true,
            _ => self.locale.twelve,
        };
        let (pattern, hour) = if twelve {
            (
                self.locale.h12[usize::from(hour >= 12)].as_str(),
                (hour + 11) % 12 + 1,
            )
        } else {
            (self.locale.h23.as_str(), hour)
        };
        pattern
            .replace("{hh}", &format!("{hour:02}"))
            .replace("{h}", &hour.to_string())
            .replace("{mm}", &format!("{minute:02}"))
            .replace(['\u{202f}', '\u{a0}'], " ")
    }
}
fn capital(name: &str) -> String {
    let first = name.chars().next().into_iter().flat_map(char::to_uppercase);
    first.chain(name.chars().skip(1)).collect()
}
impl Default for Words {
    fn default() -> Self {
        Self::new("en-GB")
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn languages_regions_and_fallbacks() {
        for (tag, find, date, evening) in [
            ("fr-CH", "Rechercher", "mardi 22 décembre", "19:42"),
            ("de-CH", "Suchen", "Dienstag, 22. Dezember", "19:42"),
            ("nl-NL", "Zoeken", "dinsdag 22 december", "19:42"),
            ("es-ES", "Buscar", "martes, 22 de diciembre", "19:42"),
            ("en-US", "Find", "Tuesday, December 22", "7:42 PM"),
            ("en-GB", "Find", "Tuesday 22 December", "19:42"),
            ("ja-JP", "Find", "Tuesday 22 December", "19:42"),
            ("fr-XX", "Rechercher", "mardi 22 décembre", "19:42"),
            ("", "Find", "Tuesday 22 December", "19:42"),
        ] {
            let w = Words::new(tag);
            assert_eq!(w.t("Find"), find, "{tag}");
            assert_eq!(w.date(2, 22, 11), date, "{tag}");
            assert_eq!(w.time(19, 42, "auto"), evening, "{tag}");
        }
        for (tag, large) in [
            ("de-CH", "Grösserer Text"),
            ("de_LI", "Grösserer Text"),
            ("de-DE", "Größerer Text"),
            ("de", "Größerer Text"),
        ] {
            assert_eq!(Words::new(tag).t("Larger text"), large, "{tag}");
        }
        assert_eq!(Words::new("en-US").t("Customise"), "Customize");
        assert_eq!(Words::new("en-AU").t("Customise"), "Customise");
        for (tag, said) in [
            ("en-GB", "Could not open News"),
            ("de-CH", "News konnte nicht geöffnet werden"),
            ("nl-NL", "Kan News niet openen"),
        ] {
            assert_eq!(Words::new(tag).about("Could not open", "News"), said);
        }
        assert_eq!(Words::new("de").t("No such text"), "No such text");
        assert_eq!(Words::new("fr").title("Icon and name..."), "Icône et nom");
        let fr = Words::new("fr-CH");
        assert_eq!(fr.time(9, 5, "24"), "09:05");
        assert_eq!(fr.time(0, 5, "12"), "12:05 AM");
        assert_eq!(Words::new("es").time(9, 5, ""), "9:05");
    }
}
