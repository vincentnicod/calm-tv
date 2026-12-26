use calm_home::{
    clock::{Clock, Local, Phase, Weather, solar},
    profile::Config,
    words::Words,
};
use serde_json::json;
fn config(data: serde_json::Value) -> Config {
    serde_json::from_value(data).unwrap()
}
#[test]
fn midnight_offset_and_clock_format() {
    let mut time = Local::sample();
    assert_eq!(
        Clock::read(time, &Config::default(), None, 0, &Words::new("fr-CH")).time,
        "19:42"
    );
    time.offset = 7200;
    assert_eq!(
        Clock::read(time, &Config::default(), None, 0, &Words::new("fr-CH")).time,
        "20:42"
    );
    time.epoch = time.epoch.div_euclid(86400) * 86400 - 7200;
    let midnight = Clock::read(
        time,
        &config(json!({"clock":"12"})),
        None,
        0,
        &Words::new("fr-CH"),
    );
    assert!(midnight.night && midnight.time == "12:00 AM");
    assert_eq!(
        Clock::read(time, &Config::default(), None, 0, &Words::new("fr-CH")).time,
        "00:00"
    );
    time.epoch += 43200;
    assert_eq!(
        Clock::read(
            time,
            &config(json!({"clock":"12"})),
            None,
            0,
            &Words::new("fr-CH")
        )
        .time,
        "12:00 PM"
    );
}
#[test]
fn all_four_scenes_and_winter_night() {
    let mut t = Local::sample();
    for (hour, phase) in [
        (6, Phase::Dawn),
        (9, Phase::Day),
        (17, Phase::Dusk),
        (21, Phase::Night),
    ] {
        t.epoch = t.epoch.div_euclid(86400) * 86400 + (hour - 1) * 3600;
        let clock = Clock::read(t, &Config::default(), None, 0, &Words::new("fr-CH"));
        assert_eq!(clock.phase, phase);
        assert_eq!(
            image::load_from_memory(phase.lake().1).unwrap().width(),
            1920
        );
    }
    let day = t.epoch.div_euclid(86400);
    let (rise, set) = solar(day, 46.5197, 6.6323).unwrap();
    let city = config(json!({"place":"lausanne"}));
    for (epoch, phase, night) in [
        (rise - 1800., Phase::Dawn, true),
        (rise + 5460., Phase::Day, false),
        (set, Phase::Dusk, false),
        (set + 2700., Phase::Night, false),
    ] {
        t.epoch = epoch as i64;
        let c = Clock::read(t, &city, None, 0, &Words::new("fr-CH"));
        assert_eq!((c.phase, c.night), (phase, night));
    }
    assert_eq!(solar(day, 90., 0.), None);
}
#[test]
fn idle_weather_offline_and_opt_out() {
    let now = Local::sample();
    let config_on = config(json!({"weather":"lausanne"}));
    let report: Weather =
        serde_json::from_value(json!({"city":"lausanne","temp":12,"code":2,"stale":true})).unwrap();
    let get = |ms| Clock::read(now, &config_on, Some(&report), ms, &Words::new("fr-CH"));
    assert!(
        get(0)
            .date
            .ends_with("12° partiellement nuageux · hors ligne")
    );
    assert_eq!(get(179999).drift, None);
    assert_ne!(get(180000).drift, get(240000).drift);
    let off = Clock::read(
        now,
        &config(json!({"idle":"off","weather":"geneve"})),
        Some(&report),
        900000,
        &Words::new("fr-CH"),
    );
    assert_eq!(off.drift, None);
    assert_eq!(off.date, "mardi 22 décembre");
}
