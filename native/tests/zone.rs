//! The TV's own time zone, changed while Home runs. The only test of its file: it changes
//! the environment, which other tests would share.
use calm_home::clock::Local;

#[test]
fn another_time_zone_counts_at_once() {
    for (zone, hours) in [("XXX-1", 1), ("XXX-9", 9), ("XXX5", -5)] {
        // SAFETY: no other thread of this program reads or writes the environment.
        unsafe { std::env::set_var("TZ", zone) };
        assert_eq!(Local::now().offset, hours * 3600, "{zone}");
    }
}
