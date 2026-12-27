//! Order and joining for right-to-left names. Covers app names and guide titles on
//! one line: runs are reordered and Arabic letters take their joined forms.
use icu_normalizer::DecomposingNormalizerBorrowed;
use std::{collections::HashMap, sync::OnceLock};

/// Isolated, final, initial and medial form. Letters that never join onwards have two.
type Forms = [Option<char>; 4];
struct Tables {
    letters: HashMap<char, Forms>,
    /// Lam with an alef, isolated and final
    lam: HashMap<char, [char; 2]>,
}
/// Unicode lists the forms of each letter together, always in the same order.
fn tables() -> &'static Tables {
    static TABLES: OnceLock<Tables> = OnceLock::new();
    TABLES.get_or_init(|| {
        let nfkd = DecomposingNormalizerBorrowed::new_nfkd();
        let nfd = DecomposingNormalizerBorrowed::new_nfd();
        // Letters such as alef with hamza decompose further: compare in that form.
        let composed: HashMap<String, char> = ('\u{621}'..='\u{6d3}')
            .map(|c| (nfd.normalize(&c.to_string()).into_owned(), c))
            .collect();
        let mut letters: HashMap<char, Forms> = HashMap::new();
        let mut lam: HashMap<char, Vec<char>> = HashMap::new();
        for c in ('\u{fb50}'..='\u{fbb1}')
            .chain('\u{fbd3}'..='\u{fbe9}')
            .chain('\u{fbfc}'..='\u{fbff}')
            .chain('\u{fe80}'..='\u{fefc}')
        {
            let text = nfkd.normalize(&c.to_string()).into_owned();
            if let Some(&letter) = composed.get(&text) {
                let forms = letters.entry(letter).or_default();
                if let Some(free) = forms.iter_mut().find(|f| f.is_none()) {
                    *free = Some(c);
                }
            } else if let Some(alef) = text.strip_prefix('\u{644}')
                && let Some(&alef) = composed.get(alef)
            {
                lam.entry(alef).or_default().push(c);
            }
        }
        let lam = lam
            .into_iter()
            .filter_map(|(k, v)| Some((k, v.try_into().ok()?)))
            .collect();
        Tables { letters, lam }
    })
}
fn mark(c: char) -> bool {
    matches!(c, '\u{610}'..='\u{61a}' | '\u{64b}'..='\u{65f}' | '\u{670}' | '\u{6d6}'..='\u{6ed}')
}
fn rtl(c: char) -> bool {
    matches!(c, '\u{590}'..='\u{8ff}' | '\u{fb1d}'..='\u{fdff}' | '\u{fe70}'..='\u{fefc}')
        && !matches!(c, '\u{660}'..='\u{669}' | '\u{6f0}'..='\u{6f9}')
}
fn joined(text: &[char]) -> Vec<char> {
    let t = tables();
    let onwards = |c: char| c == '\u{640}' || t.letters.get(&c).is_some_and(|f| f[2].is_some());
    let backwards = |c: char| c == '\u{640}' || t.letters.get(&c).is_some_and(|f| f[1].is_some());
    let next = |from: usize| {
        text[from..]
            .iter()
            .position(|c| !mark(*c))
            .map(|n| from + n)
    };
    let mut out = vec![];
    let mut before = false;
    let mut i = 0;
    while i < text.len() {
        let c = text[i];
        i += 1;
        let Some(forms) = t.letters.get(&c) else {
            // A vowel sign does not break a word, anything else does.
            before = if mark(c) { before } else { onwards(c) };
            out.push(c);
            continue;
        };
        if c == '\u{644}'
            && let Some(&[alone, last]) = text.get(i).and_then(|a| t.lam.get(a))
        {
            out.push(if before { last } else { alone });
            before = false;
            i += 1;
            continue;
        }
        let after = onwards(c) && next(i).is_some_and(|n| backwards(text[n]));
        let form = match (before, after) {
            (true, true) => forms[3],
            (false, true) => forms[2],
            (true, false) => forms[1],
            _ => forms[0],
        };
        out.push(form.unwrap_or(c));
        before = after;
    }
    out
}
fn mirror(c: char) -> char {
    match c {
        '(' => ')',
        ')' => '(',
        '[' => ']',
        ']' => '[',
        '<' => '>',
        '>' => '<',
        '«' => '»',
        '»' => '«',
        c => c,
    }
}
/// The characters from left to right as they are drawn. None for the usual case of
/// a name without right-to-left letters.
pub fn visual(text: &str) -> Option<Vec<char>> {
    if !text.chars().any(rtl) {
        return None;
    }
    let chars: Vec<char> = text.chars().take(512).collect();
    let first = chars.iter().find(|c| c.is_alphabetic());
    let base = first.is_some_and(|c| rtl(*c));
    // Spaces and signs between two letters of the same direction go with them, and
    // with the direction of the whole line otherwise.
    let own = |c: char| match c {
        c if rtl(c) => Some(true),
        c if c.is_alphanumeric() => Some(false),
        _ => None,
    };
    let mut before = base;
    let mut directions = Vec::with_capacity(chars.len());
    for (i, c) in chars.iter().enumerate() {
        directions.push(match own(*c) {
            Some(d) => {
                before = d;
                d
            }
            None if mark(*c) => before,
            None => {
                let after = chars[i..].iter().find_map(|c| own(*c)).unwrap_or(base);
                if after == before { after } else { base }
            }
        });
    }
    let mut runs: Vec<Vec<char>> = vec![];
    let mut start = 0;
    for i in 1..=chars.len() {
        if i < chars.len() && directions[i] == directions[start] {
            continue;
        }
        let run = &chars[start..i];
        runs.push(if directions[start] {
            joined(run).into_iter().rev().map(mirror).collect()
        } else {
            run.to_vec()
        });
        start = i;
    }
    if base {
        runs.reverse();
    }
    Some(runs.concat())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn shown(text: &str) -> String {
        visual(text).map_or("unchanged".into(), |v| v.into_iter().collect())
    }
    #[test]
    fn arabic_joins_and_reads_from_the_right() {
        // Unicode's own forms: seen initial, lam alef final, meem isolated.
        assert_eq!(shown("سلام"), "\u{fee1}\u{fefc}\u{feb3}");
        // Ain initial, reh final, beh initial, yeh final (each from the block's order)
        assert_eq!(shown("عربي"), "\u{fef2}\u{fe91}\u{feae}\u{fecb}");
        // Persian letters live in another block.
        assert_eq!(shown("چپ"), "\u{fb57}\u{fb7c}");
        // A vowel sign leaves the letters around it joined.
        assert_eq!(shown("بَب"), "\u{fe90}\u{64e}\u{fe91}");
    }
    #[test]
    fn mixed_names_keep_latin_and_numbers_readable() {
        assert_eq!(shown("Netflix 2"), "unchanged");
        assert_eq!(shown("東京 TV"), "unchanged");
        assert_eq!(shown("שלום"), "םולש");
        assert_eq!(shown("שלום TV 24"), "TV 24 םולש");
        assert_eq!(shown("TV שלום 2"), "TV םולש 2");
        assert_eq!(shown("(שלום)"), "(םולש)");
        assert_eq!(shown("א 1.5"), "1.5 א");
    }
}
