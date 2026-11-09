import {
  presetSchema,
  scenarioSchema,
  type Preset,
  type Scenario
} from "../../../../../packages/schema/src/index";
import catalogJson from "../../../../../tests/fixtures/presets/catalog-v1.json";
import setupsJson from "../../../../../tests/fixtures/presets/setups-v1.json";
import standardScenarioJson from "../../../../../tests/fixtures/scenarios/standard-v1.json";

export const presetCategories = ["jump", "rider", "bike", "movement", "setup"] as const;

export type PresetCategory = (typeof presetCategories)[number];

type ComponentCategory = Exclude<PresetCategory, "setup">;

/** A complete run assembled from one jump, rider, bike, and movement preset. */
export type SetupDefinition = {
  id: string;
  name: string;
  tags: string[];
  note: string;
  components: Record<ComponentCategory, string>;
  entrySpeed: number;
  speedWindow: Preset["speedWindow"];
};

const componentSections: Record<ComponentCategory, readonly string[]> = {
  jump: ["jump", "entry"],
  rider: ["rider"],
  bike: ["bike"],
  movement: ["poseClip"]
};

/**
 * Expands setups into ordinary presets whose patch carries every section of their component
 * presets, so a setup can never drift from the jump, rider, bike, and movement it names.
 */
export const expandSetups = (components: Preset[], setups: SetupDefinition[]): Preset[] =>
  setups.map((setup) => {
    const patch: Record<string, unknown> = { name: setup.name };
    for (const [category, presetId] of Object.entries(setup.components) as Array<
      [ComponentCategory, string]
    >) {
      const component = components.find((candidate) => candidate.id === presetId);
      if (component?.category !== category) {
        throw new Error(`Setup ${setup.id} needs ${category} preset ${presetId}`);
      }
      for (const key of componentSections[category]) {
        patch[key] = structuredClone(component.patch[key]);
      }
    }
    patch.entry = { ...(patch.entry as Record<string, unknown>), speed: setup.entrySpeed };
    return presetSchema.parse({
      id: setup.id,
      category: "setup",
      name: setup.name,
      tags: setup.tags,
      note: setup.note,
      patch,
      readOnly: true,
      speedWindow: setup.speedWindow
    });
  });

const componentPresets = presetSchema.array().parse(catalogJson);

export const presetCatalog = Object.freeze(
  [...componentPresets, ...expandSetups(componentPresets, setupsJson as SetupDefinition[])].map(
    (preset) => Object.freeze(structuredClone(preset))
  )
);

export const libraryBaseScenario = scenarioSchema.parse(standardScenarioJson);

export const clonePreset = (preset: Preset): Preset => structuredClone(preset);

export const cloneBaseScenario = (): Scenario => structuredClone(libraryBaseScenario);
