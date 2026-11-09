// Measures the entry-speed window of every jump preset and every setup with the real core and
// stores it in the preset fixtures, so the Library doesn't run a solve sweep per preset on every
// visit. Setups also take a verified clean entry speed near the middle of their window.
// Re-run after any change to the physics or the presets: `node scripts/measure-preset-windows.mjs`.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const wasm = require(resolve(rootDir, "crates/physics-core/pkg-node/physics_core.js"));

const catalogPath = resolve(rootDir, "tests/fixtures/presets/catalog-v1.json");
const setupsPath = resolve(rootDir, "tests/fixtures/presets/setups-v1.json");
const base = JSON.parse(
  readFileSync(resolve(rootDir, "tests/fixtures/scenarios/standard-v1.json"), "utf8")
);
const catalog = JSON.parse(readFileSync(catalogPath, "utf8"));
const setups = JSON.parse(readFileSync(setupsPath, "utf8"));

const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const mergeDeep = (target, patch) => {
  if (!isRecord(patch)) return globalThis.structuredClone(patch);
  const result = isRecord(target) ? { ...target } : {};
  for (const [key, value] of Object.entries(patch)) result[key] = mergeDeep(result[key], value);
  return result;
};

const sectionsByCategory = {
  jump: ["jump", "entry"],
  rider: ["rider"],
  bike: ["bike"],
  movement: ["poseClip"]
};

const measure = (label, scenario) => {
  const started = performance.now();
  const window = JSON.parse(wasm.analyzeSpeedWindowJson(JSON.stringify(scenario)));
  process.stdout.write(
    `${label}: ${window.status} ${window.minimum.toFixed(2)}-${window.maximum.toFixed(2)} m/s (${Math.round(performance.now() - started)} ms)\n`
  );
  return {
    minimum: window.minimum,
    maximum: window.maximum,
    status: window.status,
    reason: window.reason ?? null
  };
};

const landsCleanly = (scenario, speed) => {
  const candidate = mergeDeep(scenario, { entry: { speed } });
  const { landing } = JSON.parse(wasm.solve(JSON.stringify(candidate), "measure").manifest);
  return (
    landing.status === "landed" &&
    landing.severity === "clean" &&
    landing.attitude === "balanced" &&
    ["early", "sweet-spot", "late"].includes(landing.region)
  );
};

/** The window is swept coarsely, so step out from its middle until a solve really lands clean. */
const cleanEntrySpeed = (scenario, window) => {
  const middle = Math.round(((window.minimum + window.maximum) / 2) * 10) / 10;
  for (let offset = 0; offset <= window.maximum - window.minimum; offset += 0.1) {
    for (const speed of [middle - offset, middle + offset]) {
      const rounded = Math.round(speed * 10) / 10;
      if (
        rounded >= window.minimum &&
        rounded <= window.maximum &&
        landsCleanly(scenario, rounded)
      ) {
        return rounded;
      }
    }
  }
  return null;
};

for (const preset of catalog) {
  if (preset.category !== "jump") continue;
  const scenario = mergeDeep(base, { jump: preset.patch.jump, entry: preset.patch.entry });
  preset.speedWindow = measure(preset.id, scenario);
  if (
    preset.speedWindow.status === "measured" &&
    !landsCleanly(scenario, preset.patch.entry.speed)
  ) {
    process.stderr.write(
      `${preset.id}: authored ${preset.patch.entry.speed} m/s does not land cleanly\n`
    );
  }
}

for (const setup of setups) {
  let scenario = base;
  for (const [category, presetId] of Object.entries(setup.components)) {
    const preset = catalog.find((candidate) => candidate.id === presetId);
    if (preset?.category !== category) {
      throw new Error(`${setup.id}: ${presetId} is not a ${category} preset`);
    }
    for (const key of sectionsByCategory[category]) {
      scenario = mergeDeep(scenario, { [key]: preset.patch[key] });
    }
  }
  setup.speedWindow = measure(setup.id, scenario);
  const speed =
    setup.speedWindow.status === "measured" ? cleanEntrySpeed(scenario, setup.speedWindow) : null;
  if (speed === null) {
    process.stderr.write(`${setup.id}: no clean entry speed, the setup will not land\n`);
    process.exitCode = 1;
  } else {
    setup.entrySpeed = speed;
  }
}

writeFileSync(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`);
writeFileSync(setupsPath, `${JSON.stringify(setups, null, 2)}\n`);
