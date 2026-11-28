import manifest from "../assets/manifest.json";

export type PatientPoint = readonly [number, number, number];

export interface PatientCamera {
  target: PatientPoint;
  position: PatientPoint;
  fov_degrees: number;
}

export interface PatientAsset {
  id: string;
  version: number;
  /** Vite-served URL for the registered GLB file. */
  url: string;
  bounds: { min: PatientPoint; max: PatientPoint };
  cameras: { face: PatientCamera; body: PatientCamera };
}

const modelUrls = import.meta.glob<string>("../assets/*.glb", {
  eager: true,
  import: "default",
  query: "?url",
});

const assetByCase = new Map<string, { id: string; version: number }>([
  ["wrist-fall", { id: "adult-exam", version: 1 }],
  ["ankle-twist", { id: "lena-exam", version: 1 }],
  ["shoulder-overhead", { id: "sam-exam", version: 1 }],
]);

function point(coordinates: number[]): PatientPoint {
  const [x, y, z] = coordinates;
  return [x, y, z];
}

function camera(preset: (typeof manifest.assets)[number]["cameras"]["face"]): PatientCamera {
  return {
    target: point(preset.target),
    position: point(preset.position),
    fov_degrees: preset.fov_degrees,
  };
}

const assets = manifest.assets.flatMap((entry): PatientAsset[] => {
  const url = modelUrls[`..${entry.url}`];
  if (!url) return [];
  return [{
    id: entry.id,
    version: entry.version,
    url,
    bounds: { min: point(entry.bounds.min), max: point(entry.bounds.max) },
    cameras: { face: camera(entry.cameras.face), body: camera(entry.cameras.body) },
  }];
});

export function getPatientAsset(caseId: string): PatientAsset | undefined {
  const expected = assetByCase.get(caseId);
  return expected && assets.find(({ id, version }) => id === expected.id && version === expected.version);
}
