//! All time calculations can be driven from a synthetic UTC timestamp and offset.
use crate::{profile::Config, weather::Sky, words::Words};
use serde::Deserialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Phase {
    Dawn,
    Day,
    Dusk,
    Night,
}
impl Phase {
    pub fn lake(self) -> (&'static str, &'static [u8]) {
        match self {
            Self::Dawn => ("dawn", include_bytes!("../../app/scene-lac-aube.jpg")),
            Self::Day => ("day", include_bytes!("../../app/scene-lac-jour.jpg")),
            Self::Dusk => ("dusk", include_bytes!("../../app/scene-lac.jpg")),
            Self::Night => ("night", include_bytes!("../../app/scene-lac-nuit.jpg")),
        }
    }
}
/// The cities the service knows for the weather. The sun's times need no network.
pub struct City {
    pub id: &'static str,
    /// A key of `Words`.
    pub name: &'static str,
    at: (f64, f64),
}
const fn place(id: &'static str, name: &'static str, lat: f64, lon: f64) -> City {
    City {
        id,
        name,
        at: (lat, lon),
    }
}
pub const CITIES: [City; 10] = [
    place("madrid", "Madrid", 40.4168, -3.7038),
    place("brussels", "Brussels", 50.8503, 4.3517),
    place("amsterdam", "Amsterdam", 52.3676, 4.9041),
    place("berlin", "Berlin", 52.52, 13.405),
    place("rome", "Rome", 41.9028, 12.4964),
    place("vienna", "Vienna", 48.2082, 16.3738),
    place("prague", "Prague", 50.0755, 14.4378),
    place("copenhagen", "Copenhagen", 55.6761, 12.5683),
    place("paris", "Paris", 48.8566, 2.3522),
    place("lisbon", "Lisbon", 38.7223, -9.1393),
];
pub fn city(id: &str) -> Option<&'static City> {
    CITIES.iter().find(|c| c.id == id)
}
/// The chosen city. The weather's city stands in until one is chosen.
pub fn place_id(cfg: &Config) -> Option<&'static City> {
    let key = |k: &str| cfg.extra.get(k).and_then(|v| v.as_str()).unwrap_or("");
    match key("place") {
        "none" => None,
        v => city(v).or_else(|| city(key("weather"))),
    }
}
/// Sunrise and sunset of the local day as short times.
pub fn sun_today(cfg: &Config, now: Local) -> Option<(String, String)> {
    let day = (now.epoch + i64::from(now.offset)).div_euclid(86400);
    let (lat, lon) = place_id(cfg)?.at;
    let (rise, set) = solar(day, lat, lon)?;
    let text = |t: f64| {
        let m = (t.floor() as i64 + i64::from(now.offset)).rem_euclid(86400) / 60;
        format!("{}:{:02}", m / 60, m % 60)
    };
    Some((text(rise), text(set)))
}
/// Same equation as Classic's sunTimes. Day zero is 1970-01-01.
pub fn solar(day: i64, lat: f64, lon: f64) -> Option<(f64, f64)> {
    let j = (day - 10957) as f64 - lon / 360.;
    let m = ((357.5291 + 0.98560028 * j) % 360.).to_radians();
    let c = 1.9148 * m.sin() + 0.02 * (2. * m).sin() + 0.0003 * (3. * m).sin();
    let l = m + (c + 282.9372).to_radians();
    let transit = 2451545. + j + 0.0053 * m.sin() - 0.0069 * (2. * l).sin();
    let sd = l.sin() * 23.4397_f64.to_radians().sin();
    let lat = lat.to_radians();
    let cw = ((-0.833_f64).to_radians().sin() - lat.sin() * sd) / (lat.cos() * sd.asin().cos());
    if !(-1.0..=1.0).contains(&cw) {
        return None;
    }
    let half = cw.acos() / std::f64::consts::TAU;
    Some((
        (transit - half - 2440587.5) * 86400.,
        (transit + half - 2440587.5) * 86400.,
    ))
}

unsafe extern "C" {
    fn tzset();
}
#[derive(Debug, Clone, Copy)]
pub struct Local {
    pub epoch: i64,
    pub offset: i32,
    pub month: usize,
    pub date: i32,
    pub weekday: usize,
}
impl Local {
    pub fn now() -> Self {
        // localtime_r looks for the zone only once. Somebody can choose another one in LG's
        // settings while Home runs.
        // SAFETY: nothing here changes the environment that it reads.
        unsafe { tzset() };
        // SAFETY: time(NULL) only returns seconds.
        Self::at(unsafe { libc::time(std::ptr::null_mut()) } as i64)
    }
    /// A moment in the TV's time zone.
    pub fn at(epoch: i64) -> Self {
        // SAFETY: localtime_r initializes our own
        // storage, which is read only on success. Summer time can begin at any tick.
        unsafe {
            let t = epoch as libc::time_t;
            let mut out = std::mem::MaybeUninit::uninit();
            if libc::localtime_r(&t, out.as_mut_ptr()).is_null() {
                return Self::sample();
            }
            let d = out.assume_init();
            Self {
                epoch,
                // 32 bits on the TV, 64 on a computer
                #[allow(clippy::unnecessary_cast)]
                offset: d.tm_gmtoff as i32,
                month: d.tm_mon as usize,
                date: d.tm_mday,
                weekday: d.tm_wday as usize,
            }
        }
    }
    pub fn sample() -> Self {
        Self {
            epoch: 1797964920,
            offset: 3600,
            month: 11,
            date: 22,
            weekday: 2,
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct Weather {
    pub city: String,
    pub temp: i32,
    pub code: u8,
    #[serde(default)]
    pub stale: bool,
    /// Light outside, in the city.
    #[serde(default)]
    pub day: Option<bool>,
}
impl Weather {
    pub(crate) fn sky(&self) -> &'static str {
        sky(self.code)
    }
}
/// Classic's skyWords, as keys for the translations.
pub(crate) fn sky(code: u8) -> &'static str {
    match code {
        0 => "Clear",
        1 => "Mostly clear",
        2 => "Partly cloudy",
        3 => "Overcast",
        45 | 48 => "Fog",
        51..=57 => "Drizzle",
        61..=67 => "Rain",
        71..=77 => "Snow",
        80..=82 => "Showers",
        85 | 86 => "Snow showers",
        95.. => "Thunderstorm",
        _ => "",
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Clock {
    pub time: String,
    pub date: String,
    pub phase: Phase,
    pub night: bool,
    pub drift: Option<(i32, i32)>,
    /// The weather to show over a landscape, and whether it is dark there.
    pub sky: Option<(Sky, bool)>,
}
impl Clock {
    pub fn read(
        now: Local,
        cfg: &Config,
        weather: Option<&Weather>,
        inactive_ms: u64,
        words: &Words,
    ) -> Self {
        let key = |k: &str| cfg.extra.get(k).and_then(|v| v.as_str()).unwrap_or("");
        let secs = now.epoch + i64::from(now.offset);
        let minute = secs.rem_euclid(86400) / 60;
        let h = minute / 60;
        let sun = place_id(cfg).and_then(|c| solar(secs.div_euclid(86400), c.at.0, c.at.1));
        let phase = if let Some((rise, set)) = sun {
            let t = now.epoch as f64;
            if (rise - 2400. ..rise + 4800.).contains(&t) {
                Phase::Dawn
            } else if (rise + 4800. ..set - 5400.).contains(&t) {
                Phase::Day
            } else if (set - 5400. ..set + 2400.).contains(&t) {
                Phase::Dusk
            } else {
                Phase::Night
            }
        } else {
            match h {
                6..=8 => Phase::Dawn,
                9..=16 => Phase::Day,
                17..=20 => Phase::Dusk,
                _ => Phase::Night,
            }
        };
        let end = sun.map_or(360, |(rise, _)| {
            ((rise as i64 + i64::from(now.offset)).rem_euclid(86400) / 60).max(360)
        });
        let night = key("night") != "off" && (h >= 22 || minute < end);
        let time = words.time(h, minute % 60, key("clock"));
        let mut date = words.date(now.weekday, now.date, now.month);
        let weather = weather.filter(|w| w.city == key("weather") && city(&w.city).is_some());
        let sky = weather.and_then(|w| Some((Sky::read(w.code)?, w.day == Some(false))));
        if let Some(w) = weather {
            date.push_str(&format!(" · {}°", w.temp));
            if !w.sky().is_empty() {
                date.push(' ');
                date.push_str(&words.t(w.sky()).to_lowercase());
            }
            if w.stale {
                date.push_str(" · ");
                date.push_str(words.t("offline"));
            }
        }
        let delay = match key("idle") {
            "off" => 0,
            "10" => 600000,
            _ => 180000,
        };
        let drift = (delay > 0 && inactive_ms >= delay).then(|| {
            let n = (inactive_ms - delay) / 60000;
            (
                ((n * 11 + 14) % 29) as i32 - 14,
                ((n * 7 + 9) % 19) as i32 - 9,
            )
        });
        Self {
            time,
            date,
            phase,
            night,
            drift,
            sky,
        }
    }
}
