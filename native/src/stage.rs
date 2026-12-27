//! What is drawn, and in which order.
use std::{
    hash::{DefaultHasher, Hash, Hasher},
    ops::RangeInclusive,
    time::Duration,
};

use crate::{
    clock::Clock,
    dashboard_view,
    easier::GOAL,
    finder_view, guest,
    home::Home,
    masks,
    motion::{Frame, Motion},
    navigation::Position,
    pictures, remote_view,
    render::{Draw, Painter},
    scene::Scene,
    store::Choice,
};

/// The renderer for the design in use, rebuilt only when the design changes.
/// Home as it is on the screen: its design, where the focus moves, and the page in front.
pub struct Stage {
    pub scene: Scene,
    pub motion: Motion,
    choice: Choice,
    reduced: bool,
    /// The tiles that were made ahead, as `wanted` counts them.
    ready: Option<u64>,
}
/// For how long tiles are made between two looks at the remote.
const SLICE: Duration = Duration::from_millis(8);
impl Stage {
    pub fn new(home: &Home, reduced: bool) -> Self {
        let choice = home.choice();
        let spec = home.design();
        let wallpaper = home.store.wallpaper(&spec);
        let mut scene = Scene::with(spec, home.easier()).with_wallpaper(wallpaper);
        scene.set_bar(&home.bar(), home.words);
        scene.set_icons(&home.icons);
        Self::backdrop(&mut scene, home);
        let track = scene.track(home.catalog().grid.len());
        Self {
            motion: Motion::on(track, scene.speed(), home.shown_focus(), reduced),
            scene,
            choice,
            reduced,
            ready: None,
        }
    }
    fn backdrop(scene: &mut Scene, home: &Home) {
        let (wanted, goal) = (
            home.wanted_picture().is_some(),
            pictures::goal(home.config()).max(if scene.easier.contrast { GOAL } else { 0. }),
        );
        scene.set_own(home.picture.as_ref().filter(|_| wanted), wanted, goal);
    }
    /// Follow settings that change the picture.
    pub fn sync(&mut self, home: &Home) {
        if home.choice() != self.choice || home.easier() != self.scene.easier {
            *self = Self::new(home, self.reduced);
        } else {
            self.scene.set_bar(&home.bar(), home.words);
            self.scene.set_icons(&home.icons);
            Self::backdrop(&mut self.scene, home);
            self.scene.held = home.nav.held();
            self.scene.opening = home.opening.as_ref().map(|o| o.0.clone());
            self.motion
                .retrack(self.scene.track(home.catalog().grid.len()));
        }
    }
    /// Changes with every tile near the focus, its name and its icon.
    fn wanted(home: &Home, rows: &RangeInclusive<usize>) -> u64 {
        let mut all = DefaultHasher::new();
        rows.hash(&mut all);
        for card in &home.catalog().grid {
            let icon = home.icons.get(&card.id).map(|a| a.serial);
            let waiting = home.icons.waiting(&card.id);
            (&card.id, &card.label, &card.glyph, icon, waiting).hash(&mut all);
        }
        all.finish()
    }
    /// Make the tiles that the next buttons may show, a few milliseconds at a time while
    /// Home has nothing else to do. On a TV the first opening of the grid would stand still
    /// until all of them are made. True when there is more to do.
    pub fn ahead(&mut self, p: &mut Painter, home: &Home) -> bool {
        let catalog = home.catalog();
        let cols = self.scene.columns();
        let (focus, last) = (
            home.shown_focus().row,
            1 + catalog.grid.len().div_ceil(cols),
        );
        // From the row above the focus to the third below it.
        let rows = focus.saturating_sub(1).max(2)..=(focus.max(2) + 3).min(last);
        let wanted = Self::wanted(home, &rows);
        // Nothing is kept of a page with a password, nor made beside it.
        if self.ready == Some(wanted) || !p.can_inspect() {
            return false;
        }
        let (scene, track) = (&self.scene, self.scene.track(catalog.grid.len()));
        let more = p.ahead(SLICE, |p| {
            for row in rows {
                let frame = Frame {
                    focus: Position { row, col: 0 },
                    scroll: track.offset(row),
                    amount: 1.,
                    open: 1.,
                };
                scene.tiles(p, catalog, frame, 1.)?;
            }
            Ok(())
        });
        if !more {
            self.ready = Some(wanted);
        }
        more
    }
    /// Home, or why it cannot be drawn. A design that cannot gives way to the usual one:
    /// a saved one would otherwise end every start.
    pub fn show(&mut self, p: &mut Painter, home: &mut Home, clock: &Clock, now: u64) -> Draw {
        let Err(why) = self.draw(p, home, clock, now) else {
            return Ok(());
        };
        if !home.give_up_design(now) {
            return Err(why);
        }
        eprintln!("design {}: {why}", self.choice.id);
        p.begin();
        self.sync(home);
        self.draw(p, home, clock, now)
    }
    pub fn draw(
        &mut self,
        p: &mut Painter,
        home: &Home,
        clock: &Clock,
        now: u64,
    ) -> Result<(), String> {
        self.scene.now = (!self.reduced).then_some(now);
        self.scene.help = home.help();
        // A page that covers Home comes without it: two pictures of the whole screen do not
        // both stay in the kept textures, and each would be made again for every key.
        if !home.covered() {
            self.scene
                .draw(p, home.catalog(), self.motion.frame(now), clock)?;
        }
        dashboard_view::draw(&self.scene, p, home, clock.night)?;
        if let Some(find) = &home.find {
            finder_view::draw(p, find, &home.words, self.scene.easier)?;
        }
        if home.remote.on {
            remote_view::draw(&self.scene, p, home)?;
        }
        guest::draw(&self.scene, p, home)?;
        if let Some(page) = home.menu.page() {
            self.scene.menu(p, page)?;
        }
        masks::draw(&self.scene, p, home)?;
        if let Some(text) = home.toast() {
            self.scene.toast(p, text)?;
        }
        Ok(())
    }
}

/// How often the weather moves, while it can be seen.
pub fn moving(stage: &Stage, home: &Home, clock: &Clock) -> Option<u64> {
    let covered = home.nav.hidden || home.covered();
    stage.scene.pace(clock).filter(|_| !covered)
}
