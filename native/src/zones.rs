//! The time in other cities. A TV has no usable list of time zones, so the few cities
//! offered here come with their rules. They are those in force in 2026.
//! tests/zones.rs compares them with the zone data of the computer that builds this.

#[derive(Debug, Clone, Copy, PartialEq)]
enum Summer {
    None,
    /// The last Sundays of March and October, at 01:00 UTC everywhere.
    Europe,
    /// The second Sunday of March to the first of November, at 02:00.
    America,
    /// The first Sunday of October to the first of April.
    Australia,
    /// The last Sunday of September to the first of April.
    NewZealand,
}
#[derive(Debug)]
pub struct Zone {
    pub id: &'static str,
    /// A key of `Words`.
    pub name: &'static str,
    /// Minutes ahead of UTC in winter.
    minutes: i64,
    summer: Summer,
    /// Its name in the zone database, for the comparison.
    pub official: &'static str,
}
const fn zone(
    id: &'static str,
    name: &'static str,
    minutes: i64,
    summer: Summer,
    official: &'static str,
) -> Zone {
    Zone {
        id,
        name,
        minutes,
        summer,
        official,
    }
}
/// From west to east.
pub const ZONES: [Zone; 18] = [
    zone(
        "losangeles",
        "Los Angeles",
        -480,
        Summer::America,
        "America/Los_Angeles",
    ),
    zone("denver", "Denver", -420, Summer::America, "America/Denver"),
    zone(
        "chicago",
        "Chicago",
        -360,
        Summer::America,
        "America/Chicago",
    ),
    zone(
        "newyork",
        "New York",
        -300,
        Summer::America,
        "America/New_York",
    ),
    zone(
        "saopaulo",
        "São Paulo",
        -180,
        Summer::None,
        "America/Sao_Paulo",
    ),
    zone("london", "London", 0, Summer::Europe, "Europe/London"),
    zone("zurich", "Zurich", 60, Summer::Europe, "Europe/Zurich"),
    zone("athens", "Athens", 120, Summer::Europe, "Europe/Athens"),
    zone(
        "johannesburg",
        "Johannesburg",
        120,
        Summer::None,
        "Africa/Johannesburg",
    ),
    zone("istanbul", "Istanbul", 180, Summer::None, "Europe/Istanbul"),
    zone("dubai", "Dubai", 240, Summer::None, "Asia/Dubai"),
    zone("delhi", "Delhi", 330, Summer::None, "Asia/Kolkata"),
    zone("bangkok", "Bangkok", 420, Summer::None, "Asia/Bangkok"),
    zone(
        "singapore",
        "Singapore",
        480,
        Summer::None,
        "Asia/Singapore",
    ),
    zone("beijing", "Beijing", 480, Summer::None, "Asia/Shanghai"),
    zone("tokyo", "Tokyo", 540, Summer::None, "Asia/Tokyo"),
    zone(
        "sydney",
        "Sydney",
        600,
        Summer::Australia,
        "Australia/Sydney",
    ),
    zone(
        "auckland",
        "Auckland",
        720,
        Summer::NewZealand,
        "Pacific/Auckland",
    ),
];
/// While none were chosen.
pub const USUAL: [&str; 3] = ["newyork", "london", "tokyo"];
pub fn zone_of(id: &str) -> Option<&'static Zone> {
    ZONES.iter().find(|z| z.id == id)
}

/// Days since 1970 of a date. Months from 1.
fn day(year: i64, month: i64, date: i64) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let of_era = y.rem_euclid(400);
    let of_year = (153 * ((month + 9) % 12) + 2) / 5 + date - 1;
    era * 146_097 + of_era * 365 + of_era / 4 - of_era / 100 + of_year - 719_468
}
fn year_of(day: i64) -> i64 {
    // Close enough, then exact.
    let guess = 1970 + day.div_euclid(366);
    (guess..).find(|y| self::day(y + 1, 1, 1) > day).unwrap()
}
/// The nth Sunday of a month, from 1.
fn sunday(year: i64, month: i64, nth: i64) -> i64 {
    let first = day(year, month, 1);
    // Day 0 was a Thursday, day 3 the first Sunday.
    first + (3 - first).rem_euclid(7) + (nth - 1) * 7
}
fn last_sunday(year: i64, month: i64) -> i64 {
    let last = day(year, month + 1, 1) - 1;
    last - (last - 3).rem_euclid(7)
}
impl Zone {
    /// Seconds ahead of UTC at a moment.
    pub fn offset(&self, epoch: i64) -> i64 {
        let winter = self.minutes * 60;
        // The changes are given in local winter time, 02:00 is `two`.
        let y = year_of((epoch + winter).div_euclid(86_400));
        let two = |day: i64| day * 86_400 + 7200 - winter;
        let summer = match self.summer {
            Summer::None => false,
            Summer::Europe => {
                let at = |month| last_sunday(y, month) * 86_400 + 3600;
                (at(3)..at(10)).contains(&epoch)
            }
            Summer::America => {
                (two(sunday(y, 3, 2))..two(sunday(y, 11, 1)) - 3600).contains(&epoch)
            }
            Summer::Australia => !(two(sunday(y, 4, 1))..two(sunday(y, 10, 1))).contains(&epoch),
            Summer::NewZealand => !(two(sunday(y, 4, 1))..two(last_sunday(y, 9))).contains(&epoch),
        };
        winter + if summer { 3600 } else { 0 }
    }
}
