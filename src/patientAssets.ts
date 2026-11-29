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
  protocol: 1 | 2;
  regions: { id: string; label: string; node: string; point: [number, number, number] }[];
  /** Protocol 2 joint centres per side, used to name a contact the same way the exam service does. */
  joints?: Record<'left' | 'right', Record<'shoulder' | 'elbow' | 'wrist' | 'knee' | 'ankle', PatientPoint>>;
  bounds: { min: PatientPoint; max: PatientPoint };
  cameras: { face: PatientCamera; body: PatientCamera };
}

const modelUrls = import.meta.glob<string>("../assets/*.glb", {
  eager: true,
  import: "default",
  query: "?url",
});

const assetByCase = new Map<string, string>([
  ["wrist-fall", "adult-exam"],
  ["wrist-fall-maya", "adult-exam"],
  ["ankle-twist", "lena-exam"],
  ["shoulder-overhead", "sam-exam"],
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
  const spatial = entry as typeof entry & { protocol?: 1 | 2; regions?: { id: string; label: string; node: string; point: number[] }[];
    joints?: Record<'left' | 'right', Record<'shoulder' | 'elbow' | 'wrist' | 'knee' | 'ankle', number[]>> };
  const url = modelUrls[`..${entry.url}`];
  if (!url) return [];
  return [{
    id: entry.id,
    version: entry.version,
    url,
    protocol: spatial.protocol ?? 1,
    regions: spatial.regions?.map(region => ({ ...region, point: [...point(region.point)] })) ?? [],
    joints: spatial.joints && {
      left: Object.fromEntries(Object.entries(spatial.joints.left).map(([name, value]) => [name, point(value)])) as NonNullable<PatientAsset['joints']>['left'],
      right: Object.fromEntries(Object.entries(spatial.joints.right).map(([name, value]) => [name, point(value)])) as NonNullable<PatientAsset['joints']>['right'],
    },
    bounds: { min: point(entry.bounds.min), max: point(entry.bounds.max) },
    cameras: { face: camera(entry.cameras.face), body: camera(entry.cameras.body) },
  }];
});

const mayaModels = import.meta.glob<string>("../assets/appearances/maya-exam-v*.glb", {
  eager: true, import: "default", query: "?url",
});

export function getPatientAsset(caseId: string, ref?: { id: string; version: number }): PatientAsset | undefined {
  const asset = ref ? assets.find(asset => asset.id === ref.id && asset.version === ref.version)
    : assets.filter(asset => asset.id === assetByCase.get(caseId)).sort((a, b) => b.version - a.version)[0];
  // Both wrist patients use the same clinical contact coordinates. Only their visible mesh differs.
  if (caseId === "wrist-fall-maya" && asset?.id === "adult-exam") {
    return { ...asset, url: mayaModels[`../assets/appearances/maya-exam-v${asset.version}.glb`] ?? asset.url };
  }
  return asset;
}
