use physics_core::analysis::is_clean_landing;
use physics_core::pose::validate_design;
use physics_core::scenario::Scenario;
use serde_json::{Map, Value};

const STANDARD_SCENARIO: &str =
    include_str!("../../../../tests/fixtures/scenarios/standard-v1.json");
const CATALOG: &str = include_str!("../../../../tests/fixtures/presets/catalog-v1.json");
const SETUPS: &str = include_str!("../../../../tests/fixtures/presets/setups-v1.json");

fn merge(target: &mut Value, patch: &Value) {
    match (target, patch) {
        (Value::Object(target), Value::Object(patch)) => {
            for (key, value) in patch {
                merge(target.entry(key.clone()).or_insert(Value::Null), value);
            }
        }
        (target, patch) => *target = patch.clone(),
    }
}

fn sections(category: &str) -> &'static [&'static str] {
    match category {
        "jump" => &["jump", "entry"],
        "rider" => &["rider"],
        "bike" => &["bike"],
        "movement" => &["poseClip"],
        other => panic!("unknown preset category {other}"),
    }
}

fn catalog() -> Vec<Value> {
    serde_json::from_str(CATALOG).expect("valid preset catalog")
}

fn apply(scenario: &mut Value, preset: &Value) {
    let category = preset["category"].as_str().expect("preset category");
    for key in sections(category) {
        if let Some(section) = preset["patch"].get(*key) {
            merge(&mut scenario[*key], section);
        }
    }
}

fn parse(value: Value) -> Scenario {
    serde_json::from_value(value).expect("preset scenario deserializes")
}

fn by_category<'a>(presets: &'a [Value], category: &str) -> Vec<&'a Value> {
    presets
        .iter()
        .filter(|preset| preset["category"] == category)
        .collect()
}

#[test]
fn every_setup_lands_cleanly_at_its_entry_speed() {
    let presets = catalog();
    let setups: Vec<Map<String, Value>> = serde_json::from_str(SETUPS).expect("valid setups");
    assert!(!setups.is_empty());

    for setup in setups {
        let id = setup["id"].as_str().expect("setup id");
        let mut scenario: Value = serde_json::from_str(STANDARD_SCENARIO).unwrap();
        for (category, preset_id) in setup["components"].as_object().expect("components") {
            let preset = presets
                .iter()
                .find(|preset| preset["id"] == *preset_id)
                .unwrap_or_else(|| panic!("{id}: missing preset {preset_id}"));
            assert_eq!(preset["category"], *category, "{id}: {preset_id}");
            apply(&mut scenario, preset);
        }
        let speed = setup["entrySpeed"].as_f64().expect("entry speed") as f32;
        let window = &setup["speedWindow"];
        assert_eq!(window["status"], "measured", "{id} has no measured window");
        let minimum = window["minimum"].as_f64().unwrap() as f32;
        let maximum = window["maximum"].as_f64().unwrap() as f32;
        assert!(
            (minimum..=maximum).contains(&speed),
            "{id}: {speed} m/s outside window"
        );

        let scenario = parse(scenario);
        scenario
            .validate()
            .unwrap_or_else(|err| panic!("{id}: {err}"));
        assert!(
            is_clean_landing(&scenario, speed),
            "{id} does not land cleanly at {speed} m/s"
        );
    }
}

#[test]
fn jump_presets_with_measured_windows_start_inside_them() {
    for preset in by_category(&catalog(), "jump") {
        let window = &preset["speedWindow"];
        if window["status"] != "measured" {
            continue;
        }
        let speed = preset["patch"]["entry"]["speed"].as_f64().unwrap();
        let minimum = window["minimum"].as_f64().unwrap();
        let maximum = window["maximum"].as_f64().unwrap();
        assert!(
            (minimum..=maximum).contains(&speed),
            "{}: {speed} m/s outside {minimum}-{maximum}",
            preset["id"]
        );
    }
}

#[test]
fn every_rider_bike_and_movement_preset_combination_is_a_valid_design() {
    let presets = catalog();
    let base: Value = serde_json::from_str(STANDARD_SCENARIO).unwrap();
    let riders = by_category(&presets, "rider");
    let bikes = by_category(&presets, "bike");
    let movements = by_category(&presets, "movement");

    let mut failures = Vec::new();
    for rider in [None].into_iter().chain(riders.iter().copied().map(Some)) {
        for bike in [None].into_iter().chain(bikes.iter().copied().map(Some)) {
            for movement in [None]
                .into_iter()
                .chain(movements.iter().copied().map(Some))
            {
                let mut scenario = base.clone();
                for preset in [rider, bike, movement].into_iter().flatten() {
                    apply(&mut scenario, preset);
                }
                let validation = validate_design(&parse(scenario)).expect("design validates");
                if !validation.can_solve {
                    failures.push(format!(
                        "{} + {} + {}: {} conflicts",
                        rider.map_or("standard rider", |p| p["id"].as_str().unwrap()),
                        bike.map_or("standard bike", |p| p["id"].as_str().unwrap()),
                        movement.map_or("standard movement", |p| p["id"].as_str().unwrap()),
                        validation.conflict_count
                    ));
                }
            }
        }
    }
    assert!(
        failures.is_empty(),
        "invalid preset combinations:\n{}",
        failures.join("\n")
    );
}
