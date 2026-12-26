//! The hidden System panel (calm.js): 0 three times on Home. Memory, processor, the
//! OLED panel's own counters and the largest programs, read every two seconds while
//! it is open and Home is in front. Nothing is read otherwise.
use crate::{
    home::{Ask, Command, Home},
    menu::{Item, Page},
    service::Call,
    words::Words,
};
use serde::Deserialize;
use serde_json::Value;

const TAPS_MS: u64 = 1500;
const EVERY_MS: u64 = 2000;
const MARK: &str = "system";

#[derive(Deserialize)]
struct Memory {
    total: f64,
    used: f64,
    available: f64,
}
#[derive(Deserialize)]
struct Swap {
    total: f64,
    used: f64,
}
#[derive(Deserialize)]
struct Cpu {
    #[serde(rename = "use")]
    share: f64,
    cores: f64,
}
#[derive(Deserialize)]
struct Wifi {
    signal: f64,
}
#[derive(Deserialize)]
struct Net {
    down: f64,
    up: f64,
}
#[derive(Deserialize)]
struct Storage {
    free: f64,
}
/// oled.js. Each figure is missing on a TV without its counter.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Oled {
    hours: Option<f64>,
    refresh_in: Option<f64>,
    failures: Option<f64>,
}
#[derive(Deserialize)]
struct Program {
    name: String,
    kb: f64,
    cpu: f64,
    count: u32,
}
#[derive(Deserialize)]
struct Reading {
    mem: Memory,
    swap: Swap,
    cpu: Cpu,
    load: Vec<f64>,
    uptime: f64,
    temp: Option<f64>,
    wifi: Option<Wifi>,
    net: Option<Net>,
    storage: Option<Storage>,
    flash: Option<f64>,
    panel: Option<Oled>,
    top: Vec<Program>,
}

/// Rounded as Classic does, halves up.
fn rounded(x: f64, places: usize) -> String {
    let unit = 10_f64.powi(places as i32);
    format!("{:.places$}", (x * unit + 0.5).floor() / unit)
}
pub(crate) fn size(kb: f64) -> String {
    if kb >= 1_048_576. {
        rounded(kb / 1_048_576., 2) + " GB"
    } else {
        rounded(kb / 1024., 0) + " MB"
    }
}
fn rate(kb: f64) -> String {
    if kb >= 1024. {
        rounded(kb / 1024., 1) + " MB/s"
    } else {
        format!("{kb} kB/s")
    }
}
pub(crate) fn since(seconds: f64) -> String {
    let minutes = (seconds / 60.) as u64;
    match (minutes / 60, minutes % 60) {
        (0, m) => format!("{m} min"),
        (h, m) => format!("{h} h {m} min"),
    }
}
fn rows(x: &Reading, w: Words) -> Vec<Item<Command>> {
    let t = |key| w.t(key);
    let mut rows = vec![];
    let mut add = |name: &str, parts: &[Option<String>]| {
        let parts: Vec<_> = parts.iter().flatten().map(String::as_str).collect();
        let mut row = Item::note(w.t(name)).detail(parts.join(" · "));
        row.dim = false;
        rows.push(row);
    };
    let share = |used: f64, total: f64| format!("{} {} {}", size(used), t("of"), size(total));
    let (used, total) = (x.mem.used, x.mem.total);
    let percent = rounded(used / if total == 0. { 1. } else { total } * 100., 0);
    add(
        "Memory used",
        &[Some(share(used, total)), Some(percent + " %")],
    );
    add("Free for apps", &[Some(size(x.mem.available))]);
    let swap = if x.swap.total > 0. {
        share(x.swap.used, x.swap.total)
    } else {
        t("none").into()
    };
    add("Swap", &[Some(swap)]);
    let load = x.load.first().map(|l| format!("{} {l}", t("load")));
    let cores = format!("{} {}", x.cpu.cores, t("cores"));
    add(
        "Processor",
        &[Some(format!("{} %", x.cpu.share)), Some(cores), load],
    );
    add("Up for", &[Some(since(x.uptime))]);
    // Each only where this TV gives it.
    if let Some(degrees) = x.temp {
        add("Chip temperature", &[Some(format!("{degrees} °C"))]);
    }
    if x.wifi.is_some() || x.net.is_some() {
        let wifi = x.wifi.as_ref().map(|w| format!("Wi-Fi {} dBm", w.signal));
        let net = x.net.as_ref();
        let net = net.map(|n| format!("↓ {} · ↑ {}", rate(n.down), rate(n.up)));
        add("Network", &[wifi, net]);
    }
    if x.storage.is_some() || x.flash.is_some() {
        let free = x.storage.as_ref();
        let free = free.map(|s| format!("{} {}", size(s.free), t("free")));
        let wear = x.flash.map(|f| format!("{} ≤ {f} %", t("wear")));
        add("Storage", &[free, wear]);
    }
    if let Some((panel, hours)) = x.panel.as_ref().and_then(|p| Some((p, p.hours?))) {
        let next = panel
            .refresh_in
            .map(|h| format!("{} {h} h", t("Pixel Refresher in")));
        let bad = panel.failures.filter(|n| *n != 0.);
        let bad = bad.map(|n| format!("{n} {}", t("failed")));
        add("Panel", &[Some(format!("{hours} h")), next, bad]);
    }
    for p in &x.top {
        let name = match p.count {
            0 | 1 => p.name.clone(),
            n => format!("{} ×{n}", p.name),
        };
        let cpu = if p.cpu == 0. {
            String::new()
        } else {
            format!(" · {} %", p.cpu)
        };
        rows.push(Item::note(name).detail(size(p.kb) + &cpu));
    }
    rows
}

#[derive(Debug, Default)]
pub struct System {
    taps: Vec<u64>,
    /// Counts the panels opened, so an answer for a closed one is ignored.
    panel: u64,
    next: Option<u64>,
}

impl Home {
    /// 0 was pressed on Home.
    pub(crate) fn zero(&mut self, now: u64) -> bool {
        self.system.taps.retain(|t| now - t < TAPS_MS);
        self.system.taps.push(now);
        if self.system.taps.len() < 3 {
            return false;
        }
        self.system.taps.clear();
        self.open_system(now);
        true
    }
    pub(crate) fn open_system(&mut self, now: u64) {
        let w = self.words;
        self.menu.close();
        self.menu
            .open(Page::new(w.t("System"), vec![Item::note(w.t("Reading..."))]).mark(MARK));
        self.system.panel += 1;
        self.read_system(now);
    }
    fn read_system(&mut self, now: u64) {
        self.system.next = None;
        self.ask(
            Call::get("/api/system"),
            Ask::System(self.system.panel),
            now,
        );
    }
    fn system_open(&self) -> bool {
        self.menu.page().is_some_and(|p| p.mark == MARK)
    }
    pub(crate) fn system_answer(&mut self, panel: u64, reply: Option<&Value>, now: u64) {
        if panel != self.system.panel || !self.system_open() {
            return;
        }
        let w = self.words;
        let read = reply.and_then(|r| Reading::deserialize(r).ok());
        let rows = match &read {
            Some(x) => rows(x, w),
            None => vec![Item::note(w.t("Could not read the system"))],
        };
        // Without any answer it is not asked again. Opening the panel once more does.
        self.system.next = reply.map(|_| now + EVERY_MS);
        if let Some(page) = self.menu.page_mut() {
            page.index = page.index.min(rows.len() - 1);
            page.items = rows;
        }
    }
    pub(crate) fn system_due(&self) -> Option<u64> {
        self.system
            .next
            .filter(|_| !self.nav.hidden && self.system_open())
    }
    pub(crate) fn system_tick(&mut self, now: u64) {
        if self.system_due().is_some_and(|t| now >= t) {
            self.read_system(now);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn figures_round_halves_up() {
        assert_eq!(size(1_048_576. * 1.125), "1.13 GB");
        assert_eq!(size(1_048_575.), "1024 MB");
        assert_eq!(size(512.), "1 MB");
        assert_eq!(
            (rate(1023.), rate(1152.)),
            ("1023 kB/s".into(), "1.1 MB/s".into())
        );
        assert_eq!(
            (since(59.), since(7319.48)),
            ("0 min".into(), "2 h 1 min".into())
        );
    }
}
