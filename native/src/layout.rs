//! Match Classic's defaultDock, dockIds and shownBar. App discovery and
//! rendering are separate so refreshing a layout cannot change preferences.

const STREAMING: [&str; 4] = [
    "netflix",
    "youtube.leanback.v4",
    "amazon",
    "com.disney.disneyplus-prod",
];
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Button<'a> {
    Action(&'a str),
    App(&'a str),
}

pub const DEFAULT_BAR: [Button<'static>; 5] = [
    Button::Action("switch"),
    Button::Action("find"),
    Button::Action("inputs"),
    Button::Action("quick"),
    Button::App("com.palm.app.settings"),
];

#[derive(Debug, Default)]
pub struct Dock<'a> {
    /// Visible candidates before hiding, including enabled virtual tiles.
    pub available: &'a [&'a str],
    pub hidden: &'a [&'a str],
    pub saved: &'a [&'a str],
    /// Already identified by the catalogue, never guessed from a package ID.
    pub television: Option<&'a str>,
    pub iptv: Option<&'a str>,
}

impl<'a> Dock<'a> {
    pub fn visible(&self, limit: usize) -> Vec<&'a str> {
        let mut result = Vec::new();
        let automatic = self.saved.is_empty();
        let defaults = [
            Some("__hdmi"),
            self.television,
            Some("youtube.leanback.v4"),
            self.iptv,
        ];
        let candidates = defaults
            .into_iter()
            .flatten()
            .chain(STREAMING)
            .filter(|_| automatic)
            .chain(self.saved.iter().copied());
        for id in candidates {
            if result.len() == limit {
                break;
            }
            if automatic && result.contains(&id) {
                continue;
            }
            if !id.is_empty() && self.available.contains(&id) && !self.hidden.contains(&id) {
                result.push(id);
            }
        }
        result
    }
}

/// Return indices so custom app buttons retain their labels, icons and parameters.
/// An empty custom bar is intentional. The renderer adds Customise separately.
pub fn visible_buttons(actions: &[Button<'_>], live: bool, switch: bool) -> Vec<usize> {
    actions
        .iter()
        .enumerate()
        .filter_map(|(i, action)| match action {
            Button::Action("live") if !live => None,
            Button::Action("switch") if !switch => None,
            _ => Some(i),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saved_order_survives_missing_and_hidden_apps() {
        let dock = Dock {
            available: &["__hdmi", "tv", "a", "b"],
            hidden: &["tv"],
            saved: &["missing", "tv", "b", "a"],
            ..Dock::default()
        };
        assert_eq!(dock.visible(1), ["b"]);
        assert_eq!(dock.visible(5), ["b", "a"]);
        assert!(dock.visible(0).is_empty());
    }

    #[test]
    fn unavailable_saved_dock_does_not_repopulate_itself() {
        let dock = Dock {
            available: &["__hdmi"],
            saved: &["missing"],
            ..Dock::default()
        };
        assert!(dock.visible(5).is_empty());
    }

    #[test]
    fn automatic_order_deduplicates_before_limiting() {
        let dock = Dock {
            available: &["__hdmi", "amazon", "youtube.leanback.v4", "tv", "netflix"],
            television: Some("tv"),
            iptv: Some("amazon"),
            ..Dock::default()
        };
        assert_eq!(
            dock.visible(5),
            ["__hdmi", "tv", "youtube.leanback.v4", "amazon", "netflix"]
        );
    }

    #[test]
    fn unavailable_commands_are_hidden_without_losing_custom_buttons() {
        let actions = [
            Button::Action("switch"),
            Button::App("switch"),
            Button::Action("live"),
            Button::Action("find"),
        ];
        assert_eq!(visible_buttons(&actions, false, false), [1, 3]);
        assert_eq!(visible_buttons(&actions, true, true), [0, 1, 2, 3]);
        assert!(visible_buttons(&[], true, true).is_empty());
    }
}
