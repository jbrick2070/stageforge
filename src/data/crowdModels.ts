import { isSteamboatModelId, STEAMBOAT_APPEARANCES, STEAMBOAT_FILM, STEAMBOAT_MODEL_IDS, type SteamboatModelId } from './crowdFilmCast';

export type CrowdPose = 'standing' | 'seated';
export type CrowdRenderTier = 'high' | 'low' | 'xr';
export type CrowdPresentation = 'library' | 'posed' | 'concert';
export type CrowdModelFamily = 'human' | 'robot' | 'alien' | 'animal' | 'cartoon';
export type CrowdGeometryKey = 'legacy-human-v1' | 'original-robot-v1' | 'original-alien-v1' | 'original-human-v2' | 'original-fox-v1' | 'original-moth-v1' | 'original-ticket-taker-v1' | SteamboatModelId;

export const CROWD_MODEL_IDS_V11 = [
  'stageforge-human-v1',
  'stageforge-robot-v1',
  'stageforge-alien-v1',
] as const;
export const CROWD_MODEL_IDS_V12 = [
  ...CROWD_MODEL_IDS_V11,
  'stageforge-human-v2',
  'stageforge-fox-v1',
] as const;
export const CROWD_MODEL_IDS_V13 = [
  ...CROWD_MODEL_IDS_V12,
  'stageforge-moth-v1',
  'stageforge-ticket-taker-v1',
] as const;
export const CROWD_MODEL_IDS = [...CROWD_MODEL_IDS_V13, ...STEAMBOAT_MODEL_IDS] as const;
export type CrowdModelId = (typeof CROWD_MODEL_IDS)[number];

export interface CrowdHandsetSocket {
  translation: readonly [number, number, number];
  rotation: readonly [number, number, number];
}

export interface CrowdModelBudget {
  /** Exact indexed triangles contributed by one submitted figure instance. */
  trianglesPerInstance: number;
  /** Exact material slots on the figure batch. */
  materialSlots: number;
  /** Exact renderer textures referenced by the material slots. */
  materialTextures: number;
  /** Exact renderer-owned InstancedMesh morph texture allocation (0 or 1). */
  morphTextures: number;
  /** Exact figure draw batches contributed when this model is present. */
  figureBatches: number;
}

export interface CrowdModelSpec {
  id: CrowdModelId;
  family: CrowdModelFamily;
  label: string;
  geometryKey: CrowdGeometryKey;
  filmReference?: typeof STEAMBOAT_FILM & { role: string; appearance: string; scene: string };
  /** Measured highest local-space vertex across the base geometry and all morph targets. */
  geometryHeightM: number;
  /** Measured largest local-space XZ radius across the base geometry and all morph targets. */
  geometryRadiusM: number;
  provenance: {
    creator: string;
    source: string;
    license: 'StageForge original';
  };
  poses: Readonly<Record<CrowdPose, {
    /** Maximum top in stage metres after the v2 motion envelope is applied. */
    maxHeightM: number;
    /** Deterministic horizontal placement clearance for this pose. */
    clearanceRadiusM: number;
    /** Highest submitted local vertex, including shared accessories such as a handset. */
    submittedHeightM: number;
    /** Largest submitted local XZ radius, including shared accessories. */
    submittedRadiusM: number;
    /** Model-local point that is placed on the floor or seat anchor. */
    pivot: readonly [number, number, number];
    handset: CrowdHandsetSocket | null;
  }>>;
  budgets: Readonly<Record<CrowdRenderTier, CrowdModelBudget>>;
  /** Only the original human may use the frozen generator-v1 and legacy batch path. */
  legacyCompatible: boolean;
  /** Static figures can share one vertex texture when a packed model is present. */
  packing?: 'when-needed' | 'required';
}

export const CROWD_MAX_AUTHORED_OCCUPANTS = 680;
export const CROWD_PLACEMENT_ENVELOPE = Object.freeze({
  standing: Object.freeze({ clearanceRadiusM: 0.47, maxHeightM: 2.15 }),
  seated: Object.freeze({ clearanceRadiusM: 0.26, maxHeightM: 1.42 }),
});
export const CROWD_XR_EYE_VIEWS = 2;
/** Exact shared accessory geometry contributions measured in geometryBuilders.ts. */
export const CROWD_FOOTPRINT_TRIANGLES = 10;
export const CROWD_HANDSET_TRIANGLES = 2;
/** Locked single-batch concert crowd template: 140 body + 48 arms + 24 hood + 12 phone. */
export const CONCERT_CROWD_TEMPLATE_TRIANGLES = 224;
export const CROWD_XR_AGGREGATE_BUDGET = Object.freeze({
  ceiling: { draws: 270, triangles: 760_000, textures: 26 },
  measuredArena: { draws: 262, triangles: 745_712, textures: 25 },
  remaining: { draws: 8, triangles: 14_288, textures: 1 },
});

const humanBudget: CrowdModelBudget = {
  trianglesPerInstance: 264, materialSlots: 1, materialTextures: 0, morphTextures: 1, figureBatches: 1,
};
const robotBudget: CrowdModelBudget = {
  trianglesPerInstance: 168, materialSlots: 1, materialTextures: 0, morphTextures: 0, figureBatches: 1,
};
const alienBudget: CrowdModelBudget = {
  trianglesPerInstance: 200, materialSlots: 1, materialTextures: 0, morphTextures: 0, figureBatches: 1,
};

/**
 * Measured from geometryBuilders.ts at the 6B pickup: 264 triangles, base foot at y=0,
 * raised-arm maximum y=1.918 scaled by the legacy 1.12 maximum, and no material map.
 * The existing human InstancedMesh allocates one renderer-owned morph texture for its two poses.
 */
export const STAGEFORGE_HUMAN_V1: CrowdModelSpec = Object.freeze({
  id: 'stageforge-human-v1', family: 'human', label: 'StageForge human', geometryKey: 'legacy-human-v1',
  geometryHeightM: 1.918,
  geometryRadiusM: 0.464082,
  provenance: {
    creator: 'StageForge', source: 'Built-in procedural legacy instanced human', license: 'StageForge original' as const,
  },
  poses: {
    standing: {
      maxHeightM: 2.15, clearanceRadiusM: 0.47, pivot: [0, 0, 0],
      submittedHeightM: 1.965, submittedRadiusM: 0.464082,
      handset: { translation: [0.37, 1.90, 0.145], rotation: [0, Math.PI, 0] },
    },
    seated: {
      maxHeightM: 1.42, clearanceRadiusM: 0.26, submittedHeightM: 1.918, submittedRadiusM: 0.464082,
      pivot: [0, 0, 0], handset: null,
    },
  },
  budgets: { high: humanBudget, low: humanBudget, xr: humanBudget },
  legacyCompatible: true,
} as CrowdModelSpec);

/** First contract-exercising original creature: matte, texture-free and deliberately low-poly. */
export const STAGEFORGE_ROBOT_V1: CrowdModelSpec = Object.freeze({
  id: 'stageforge-robot-v1', family: 'robot', label: 'StageForge robot', geometryKey: 'original-robot-v1',
  geometryHeightM: 1.8,
  geometryRadiusM: 0.341761,
  provenance: {
    creator: 'StageForge', source: 'Built-in original procedural service robot', license: 'StageForge original' as const,
  },
  poses: {
    standing: {
      maxHeightM: 2.08, clearanceRadiusM: 0.43, submittedHeightM: 1.8, submittedRadiusM: 0.341761,
      pivot: [0, 0, 0], handset: null,
    },
    seated: {
      maxHeightM: 1.38, clearanceRadiusM: 0.25, submittedHeightM: 1.8, submittedRadiusM: 0.341761,
      pivot: [0, 0, 0], handset: null,
    },
  },
  budgets: { high: robotBudget, low: robotBudget, xr: robotBudget },
  legacyCompatible: false,
} as CrowdModelSpec);

/** Second contract-exercising original creature with a distinct head and limb silhouette. */
export const STAGEFORGE_ALIEN_V1: CrowdModelSpec = Object.freeze({
  id: 'stageforge-alien-v1', family: 'alien', label: 'StageForge alien', geometryKey: 'original-alien-v1',
  geometryHeightM: 1.9096,
  geometryRadiusM: 0.388805,
  provenance: {
    creator: 'StageForge', source: 'Built-in original procedural long-headed alien', license: 'StageForge original' as const,
  },
  poses: {
    standing: {
      maxHeightM: 2.14, clearanceRadiusM: 0.42, submittedHeightM: 1.9096, submittedRadiusM: 0.388805,
      pivot: [0, 0, 0], handset: null,
    },
    seated: {
      maxHeightM: 1.42, clearanceRadiusM: 0.25, submittedHeightM: 1.9096, submittedRadiusM: 0.388805,
      pivot: [0, 0, 0], handset: null,
    },
  },
  budgets: { high: alienBudget, low: alienBudget, xr: alienBudget },
  legacyCompatible: false,
} as CrowdModelSpec);

export const CROWD_HUMAN_SKIN_TONES = [
  0x6c4033, 0x8b523d, 0xaf7151, 0xc99168, 0xd0a58b, 0xe5b99d, 0xf0c9b3,
] as const;
export const CROWD_HUMAN_CLOTHING_COLORS = [
  0x8ba4c8, 0xc28570, 0xb1b68e, 0xa18fb9, 0xbfaa83, 0x7e929a, 0xcbcac3,
] as const;

const originalHumanBudget: CrowdModelBudget = {
  trianglesPerInstance: 260, materialSlots: 1, materialTextures: 0, morphTextures: 0, figureBatches: 1,
};
const foxBudget: CrowdModelBudget = {
  trianglesPerInstance: 262, materialSlots: 1, materialTextures: 0, morphTextures: 0, figureBatches: 1,
};

const originalHumanBounds = { geometryHeightM: 1.773623, geometryRadiusM: 0.282096 };
const foxBounds = { geometryHeightM: 1.792152, geometryRadiusM: 0.369852 };

export const STAGEFORGE_HUMAN_V2: CrowdModelSpec = Object.freeze({
  id: 'stageforge-human-v2', family: 'human', label: 'StageForge human variant', geometryKey: 'original-human-v2',
  ...originalHumanBounds,
  provenance: {
    creator: 'StageForge', source: 'Original procedural audience figure with skin and garment tints', license: 'StageForge original',
  },
  poses: {
    standing: {
      maxHeightM: 2.02, clearanceRadiusM: 0.34, pivot: [0, 0, 0],
      submittedHeightM: originalHumanBounds.geometryHeightM, submittedRadiusM: originalHumanBounds.geometryRadiusM, handset: null,
    },
    seated: {
      maxHeightM: 1.34, clearanceRadiusM: 0.24, pivot: [0, 0, 0],
      submittedHeightM: originalHumanBounds.geometryHeightM, submittedRadiusM: originalHumanBounds.geometryRadiusM, handset: null,
    },
  },
  budgets: { high: originalHumanBudget, low: originalHumanBudget, xr: originalHumanBudget },
  packing: 'when-needed',
  legacyCompatible: false,
} as CrowdModelSpec);

export const STAGEFORGE_FOX_V1: CrowdModelSpec = Object.freeze({
  id: 'stageforge-fox-v1', family: 'animal', label: 'StageForge fox', geometryKey: 'original-fox-v1',
  ...foxBounds,
  provenance: {
    creator: 'StageForge', source: 'Original procedural foxlike audience figure', license: 'StageForge original',
  },
  poses: {
    standing: {
      maxHeightM: 2.04, clearanceRadiusM: 0.41, pivot: [0, 0, 0],
      submittedHeightM: foxBounds.geometryHeightM, submittedRadiusM: foxBounds.geometryRadiusM, handset: null,
    },
    seated: {
      maxHeightM: 1.36, clearanceRadiusM: 0.25, pivot: [0, 0, 0],
      submittedHeightM: foxBounds.geometryHeightM, submittedRadiusM: foxBounds.geometryRadiusM, handset: null,
    },
  },
  budgets: { high: foxBudget, low: foxBudget, xr: foxBudget },
  packing: 'when-needed',
  legacyCompatible: false,
} as CrowdModelSpec);

const mothBudget: CrowdModelBudget = {
  trianglesPerInstance: 232, materialSlots: 1, materialTextures: 0, morphTextures: 0, figureBatches: 1,
};
const ticketTakerBudget: CrowdModelBudget = {
  trianglesPerInstance: 244, materialSlots: 1, materialTextures: 0, morphTextures: 0, figureBatches: 1,
};

const mothBounds = { geometryHeightM: 1.829741, geometryRadiusM: 0.228984 };
const ticketTakerBounds = { geometryHeightM: 1.675, geometryRadiusM: 0.334139 };

export const STAGEFORGE_MOTH_V1: CrowdModelSpec = Object.freeze({
  id: 'stageforge-moth-v1', family: 'cartoon', label: 'StageForge moth', geometryKey: 'original-moth-v1',
  ...mothBounds,
  provenance: {
    creator: 'StageForge', source: 'Original procedural monochrome moth', license: 'StageForge original',
  },
  poses: {
    standing: {
      maxHeightM: 2.07, clearanceRadiusM: 0.30, pivot: [0, 0, 0],
      submittedHeightM: mothBounds.geometryHeightM, submittedRadiusM: mothBounds.geometryRadiusM, handset: null,
    },
    seated: {
      maxHeightM: 1.38, clearanceRadiusM: 0.24, pivot: [0, 0, 0],
      submittedHeightM: mothBounds.geometryHeightM, submittedRadiusM: mothBounds.geometryRadiusM, handset: null,
    },
  },
  budgets: { high: mothBudget, low: mothBudget, xr: mothBudget },
  packing: 'required',
  legacyCompatible: false,
} as CrowdModelSpec);

export const STAGEFORGE_TICKET_TAKER_V1: CrowdModelSpec = Object.freeze({
  id: 'stageforge-ticket-taker-v1', family: 'cartoon', label: 'StageForge ticket taker', geometryKey: 'original-ticket-taker-v1',
  ...ticketTakerBounds,
  provenance: {
    creator: 'StageForge', source: 'Original procedural monochrome ticket taker', license: 'StageForge original',
  },
  poses: {
    standing: {
      maxHeightM: 1.91, clearanceRadiusM: 0.38, pivot: [0, 0, 0],
      submittedHeightM: ticketTakerBounds.geometryHeightM, submittedRadiusM: ticketTakerBounds.geometryRadiusM, handset: null,
    },
    seated: {
      maxHeightM: 1.28, clearanceRadiusM: 0.26, pivot: [0, 0, 0],
      submittedHeightM: ticketTakerBounds.geometryHeightM, submittedRadiusM: ticketTakerBounds.geometryRadiusM, handset: null,
    },
  },
  budgets: { high: ticketTakerBudget, low: ticketTakerBudget, xr: ticketTakerBudget },
  packing: 'required',
  legacyCompatible: false,
} as CrowdModelSpec);

// Indexed triangles, highest vertex and largest XZ radius. Measured on the Mac mini.
const steamboatShapes = {
  'stageforge-steamboat-1928-mickey-capped': [264, 1.430000, 0.259383],
  'stageforge-steamboat-1928-mickey-bare': [222, 1.357942, 0.259383],
  'stageforge-steamboat-1928-minnie-with-ukulele': [262, 1.479601, 0.248301],
  'stageforge-steamboat-1928-minnie': [234, 1.479601, 0.221415],
  'stageforge-steamboat-1928-pete': [262, 1.711647, 0.401463],
  'stageforge-steamboat-1928-parrot': [216, 0.938000, 0.342401],
  'stageforge-steamboat-1928-cow-thin': [248, 1.326730, 0.445253],
  'stageforge-steamboat-1928-cow-round': [248, 1.326730, 0.445309],
  'stageforge-steamboat-1928-goat': [256, 1.473267, 0.442888],
  'stageforge-steamboat-1928-galley-cat': [248, 0.843406, 0.409648],
  'stageforge-steamboat-1928-waterfowl': [178, 0.909250, 0.365652],
  'stageforge-steamboat-1928-sow': [264, 0.669500, 0.436965],
  'stageforge-steamboat-1928-piglet-light': [234, 0.318000, 0.275412],
  'stageforge-steamboat-1928-piglet-dark': [234, 0.318000, 0.275412],
  'stageforge-steamboat-1928-dock-bird-upright': [204, 1.662303, 0.389850],
  'stageforge-steamboat-1928-dock-bird-leaning': [204, 1.539198, 0.438061],
} as const satisfies Record<SteamboatModelId, readonly [number, number, number]>;

const steamboatModels = STEAMBOAT_MODEL_IDS.map<CrowdModelSpec>((id) => {
  const { family, role, appearance, scene } = STEAMBOAT_APPEARANCES[id];
  const [trianglesPerInstance, geometryHeightM, geometryRadiusM] = steamboatShapes[id];
  const budget: CrowdModelBudget = {
    trianglesPerInstance, materialSlots: 1, materialTextures: 0, morphTextures: 0, figureBatches: 1,
  };
  const submitted = { submittedHeightM: geometryHeightM, submittedRadiusM: geometryRadiusM, pivot: [0, 0, 0] as const, handset: null };
  return Object.freeze({
    id, family, label: `${role} · ${appearance}`, geometryKey: id, geometryHeightM, geometryRadiusM,
    provenance: { creator: 'StageForge', source: 'StageForge mesh based on the 1928 film', license: 'StageForge original' as const },
    filmReference: { ...STEAMBOAT_FILM, role, appearance, scene },
    poses: {
      standing: {
        ...submitted,
        maxHeightM: CROWD_PLACEMENT_ENVELOPE.standing.maxHeightM,
        clearanceRadiusM: Math.min(CROWD_PLACEMENT_ENVELOPE.standing.clearanceRadiusM, geometryRadiusM + 0.04),
      },
      seated: { ...submitted, ...CROWD_PLACEMENT_ENVELOPE.seated },
    },
    budgets: { high: budget, low: budget, xr: budget },
    legacyCompatible: false,
    packing: 'required' as const,
  });
});

const SAFE_MODEL_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const CROWD_POSE_MAX_SCALE = Object.freeze({ standing: 1.12, seated: 0.74 });
const EXPECTED_MODEL_KIND: Readonly<Record<(typeof CROWD_MODEL_IDS_V13)[number], readonly [CrowdModelFamily, CrowdGeometryKey]>> = Object.freeze({
  'stageforge-human-v1': ['human', 'legacy-human-v1'],
  'stageforge-robot-v1': ['robot', 'original-robot-v1'],
  'stageforge-alien-v1': ['alien', 'original-alien-v1'],
  'stageforge-human-v2': ['human', 'original-human-v2'],
  'stageforge-fox-v1': ['animal', 'original-fox-v1'],
  'stageforge-moth-v1': ['cartoon', 'original-moth-v1'],
  'stageforge-ticket-taker-v1': ['cartoon', 'original-ticket-taker-v1'],
});

function finiteTuple(value: readonly number[], path: string): void {
  if (value.length !== 3 || value.some((item) => !Number.isFinite(item))) {
    throw new Error(`${path} must contain three finite values.`);
  }
}

/** Fail closed before a built-in model can enter the authoritative registry. */
export function validateCrowdModelSpec(spec: CrowdModelSpec): void {
  if (!SAFE_MODEL_ID.test(spec.id) || !CROWD_MODEL_IDS.includes(spec.id)) {
    throw new Error(`crowd model id "${spec.id}" is not a registered safe ID.`);
  }
  const expectedKind: readonly [CrowdModelFamily, CrowdGeometryKey] = isSteamboatModelId(spec.id)
    ? [STEAMBOAT_APPEARANCES[spec.id].family, spec.id]
    : EXPECTED_MODEL_KIND[spec.id];
  if (spec.family !== expectedKind[0] || spec.geometryKey !== expectedKind[1]) {
    throw new Error(`crowd model ${spec.id} has an invalid family or geometry key.`);
  }
  if (isSteamboatModelId(spec.id)) {
    const reference = spec.filmReference;
    const appearance = STEAMBOAT_APPEARANCES[spec.id];
    if (!reference || reference.title !== STEAMBOAT_FILM.title || reference.year !== STEAMBOAT_FILM.year
      || reference.sourceUrl !== STEAMBOAT_FILM.sourceUrl || reference.continuityUrl !== STEAMBOAT_FILM.continuityUrl
      || reference.role !== appearance.role || reference.appearance !== appearance.appearance || reference.scene !== appearance.scene) {
      throw new Error(`crowd model ${spec.id} has an invalid film reference.`);
    }
  }
  if (!Number.isFinite(spec.geometryHeightM) || spec.geometryHeightM <= 0) {
    throw new Error(`crowd model ${spec.id} geometry height must be positive and finite.`);
  }
  if (!Number.isFinite(spec.geometryRadiusM) || spec.geometryRadiusM <= 0
    || spec.geometryRadiusM > spec.poses.standing.clearanceRadiusM) {
    throw new Error(`crowd model ${spec.id} geometry radius must fit its standing clearance.`);
  }
  for (const [path, value] of [
    ['label', spec.label],
    ['provenance.creator', spec.provenance.creator],
    ['provenance.source', spec.provenance.source],
    ['provenance.license', spec.provenance.license],
  ] as const) {
    if (!value.trim()) throw new Error(`crowd model ${spec.id} ${path} cannot be empty.`);
  }
  for (const pose of ['standing', 'seated'] as const) {
    const value = spec.poses[pose];
    const envelope = CROWD_PLACEMENT_ENVELOPE[pose];
    if (!Number.isFinite(value.maxHeightM) || value.maxHeightM <= 0 || value.maxHeightM > envelope.maxHeightM) {
      throw new Error(`crowd model ${spec.id} ${pose} height exceeds the shared envelope.`);
    }
    if (!Number.isFinite(value.clearanceRadiusM) || value.clearanceRadiusM <= 0 || value.clearanceRadiusM > envelope.clearanceRadiusM) {
      throw new Error(`crowd model ${spec.id} ${pose} clearance exceeds the shared envelope.`);
    }
    finiteTuple(value.pivot, `crowd model ${spec.id} ${pose} pivot`);
    if (!Number.isFinite(value.submittedHeightM) || value.submittedHeightM < spec.geometryHeightM
      || !Number.isFinite(value.submittedRadiusM) || value.submittedRadiusM < spec.geometryRadiusM) {
      throw new Error(`crowd model ${spec.id} ${pose} submitted bounds must contain its figure geometry.`);
    }
    if (value.submittedHeightM - value.pivot[1] <= 0) {
      throw new Error(`crowd model ${spec.id} ${pose} submitted height must extend above its pivot.`);
    }
    if (value.handset) {
      finiteTuple(value.handset.translation, `crowd model ${spec.id} ${pose} handset translation`);
      finiteTuple(value.handset.rotation, `crowd model ${spec.id} ${pose} handset rotation`);
    }
  }
  for (const tier of ['high', 'low', 'xr'] as const) {
    const budget = spec.budgets[tier];
    for (const [name, value] of Object.entries(budget)) {
      if (!Number.isSafeInteger(value) || value < 0) {
        throw new Error(`crowd model ${spec.id} ${tier} ${name} must be a non-negative integer.`);
      }
    }
    if (budget.trianglesPerInstance <= 0 || budget.trianglesPerInstance > humanBudget.trianglesPerInstance) {
      throw new Error(`crowd model ${spec.id} ${tier} triangle contribution exceeds the admitted template.`);
    }
    if (budget.materialSlots !== 1 || budget.figureBatches !== 1 || budget.materialTextures > 0 || budget.morphTextures > 1) {
      throw new Error(`crowd model ${spec.id} ${tier} has an unsupported renderer contribution.`);
    }
  }
  if (spec.packing && (spec.legacyCompatible || spec.poses.standing.handset || spec.poses.seated.handset
    || Object.values(spec.budgets).some(budget => budget.morphTextures || budget.materialTextures))) {
    throw new Error(`crowd model ${spec.id} cannot share a packed static figure batch.`);
  }
  if (spec.legacyCompatible !== (spec.id === STAGEFORGE_HUMAN_V1.id)) {
    throw new Error(`crowd model ${spec.id} has an invalid legacy-compatibility claim.`);
  }
}

const registeredModels = [
  STAGEFORGE_HUMAN_V1, STAGEFORGE_ROBOT_V1, STAGEFORGE_ALIEN_V1,
  STAGEFORGE_HUMAN_V2, STAGEFORGE_FOX_V1, STAGEFORGE_MOTH_V1, STAGEFORGE_TICKET_TAKER_V1,
  ...steamboatModels,
]
  .sort((a, b) => a.id.localeCompare(b.id));
registeredModels.forEach(validateCrowdModelSpec);

export const CROWD_MODEL_REGISTRY: Readonly<Record<CrowdModelId, CrowdModelSpec>> = Object.freeze(
  Object.fromEntries(registeredModels.map((model) => [model.id, model])) as Record<CrowdModelId, CrowdModelSpec>,
);

export function crowdModel(modelId: string): CrowdModelSpec {
  const model = CROWD_MODEL_REGISTRY[modelId as CrowdModelId];
  if (!Object.hasOwn(CROWD_MODEL_REGISTRY, modelId)) throw new Error(`crowd model "${modelId}" is not available in this build.`);
  return model;
}

/** Allocation-free shared motion calculation used by the per-spectator frame loop. */
export function crowdMotionScaleY(
  modelId: CrowdModelId,
  pose: CrowdPose,
  authoredScaleY: number,
  hop: number,
  sway: number,
  envelopeSafe: boolean,
): number {
  if (!Number.isFinite(authoredScaleY) || authoredScaleY <= 0 || !Number.isFinite(hop) || hop < 0 || !Number.isFinite(sway)) {
    throw new Error('crowd motion scale must be positive; hop must be non-negative; scale, hop, and sway must be finite.');
  }
  const legacyScaleY = authoredScaleY + hop * 0.25;
  if (!envelopeSafe) return legacyScaleY;
  const model = crowdModel(modelId);
  const pivotY = model.poses[pose].pivot[1];
  const localTop = model.poses[pose].submittedHeightM - pivotY;
  const rollCos = Math.max(1e-6, Math.abs(Math.cos(sway)));
  // Clearance is a conservative measured horizontal bound. Its roll contribution must be
  // reserved before scaling the local top or a raised hand can cross the height envelope.
  const rollLift = Math.abs(Math.sin(sway)) * model.poses[pose].submittedRadiusM;
  const admittedScaleY = Math.max(0, (model.poses[pose].maxHeightM - hop - rollLift) / (localTop * rollCos));
  return Math.min(legacyScaleY, admittedScaleY);
}

/** Allocation-free horizontal scale that keeps a moving v2 figure inside its pose clearance. */
export function crowdMotionScaleXZ(
  modelId: CrowdModelId,
  pose: CrowdPose,
  motionScaleY: number,
  sway: number,
  envelopeSafe: boolean,
): number {
  if (!Number.isFinite(motionScaleY) || motionScaleY <= 0 || !Number.isFinite(sway)) {
    throw new Error('crowd horizontal motion scale and sway must be finite; scale must be positive.');
  }
  if (!envelopeSafe) return 1;
  const model = crowdModel(modelId);
  const poseSpec = model.poses[pose];
  const localTop = poseSpec.submittedHeightM - poseSpec.pivot[1];
  const rollReach = localTop * motionScaleY * Math.abs(Math.sin(sway));
  return Math.min(1, Math.max(0, (poseSpec.clearanceRadiusM - rollReach) / poseSpec.submittedRadiusM));
}

export interface CrowdResourcePlacement {
  modelId: CrowdModelId;
  phone: boolean;
  pose?: CrowdPose;
  detailedVariant?: string;
}

export interface CrowdFigureBatchPlan<T extends CrowdResourcePlacement> {
  packed: boolean;
  concertTemplate?: boolean;
  modelIds: CrowdModelId[];
  placements: T[];
  trianglesPerInstance: number;
  materialTextures: number;
  morphTextures: number;
}

/**
 * Standing `stageforge-human-v1` and `stageforge-human-v2` placements without an explicit
 * authored `detailedVariant` are eligible for the single-batch 224-triangle concert template.
 * Authored nonhuman originals, Steamboat models, seated sources, supported chair geometry,
 * and explicit detailed variants always retain their existing library paths.
 */
export function isConcertTemplateEligible(
  placement: Pick<CrowdResourcePlacement, 'modelId' | 'pose' | 'detailedVariant'>,
): boolean {
  if (placement.modelId !== 'stageforge-human-v1' && placement.modelId !== 'stageforge-human-v2') {
    return false;
  }
  if ((placement.pose ?? 'standing') !== 'standing') return false;
  if (placement.detailedVariant) return false;
  return true;
}

/** Renderer and admission share the same sorted batches and padded draw size. */
export function planCrowdFigureBatches<T extends CrowdResourcePlacement>(
  placements: readonly T[],
  tier: CrowdRenderTier,
  presentation: CrowdPresentation = 'library',
): CrowdFigureBatchPlan<T>[] {
  const byModel = new Map<CrowdModelId, T[]>();
  const concertEligible: T[] = [];
  for (const placement of placements) {
    const model = crowdModel(placement.modelId);
    if (placement.phone && !model.poses.standing.handset) {
      throw new Error(`crowd model ${model.id} cannot own a handset.`);
    }
    if (presentation !== 'library' && isConcertTemplateEligible(placement)) {
      concertEligible.push(placement);
      continue;
    }
    const group = byModel.get(model.id);
    if (group) group.push(placement);
    else byModel.set(model.id, [placement]);
  }

  const modelIds = [...byModel.keys()].sort();
  const needsPacked = modelIds.some(id => crowdModel(id).packing === 'required');
  const batches: CrowdFigureBatchPlan<T>[] = [];
  if (concertEligible.length > 0) {
    const concertModels = [...new Set(concertEligible.map(p => p.modelId))].sort() as CrowdModelId[];
    batches.push({
      packed: false,
      concertTemplate: true,
      modelIds: concertModels,
      placements: concertEligible,
      trianglesPerInstance: CONCERT_CROWD_TEMPLATE_TRIANGLES,
      materialTextures: 0,
      morphTextures: 0,
    });
  }
  let packed: CrowdFigureBatchPlan<T> | undefined;
  for (const modelId of modelIds) {
    const model = crowdModel(modelId);
    const budget = model.budgets[tier];
    const people = byModel.get(modelId)!;
    if (needsPacked && model.packing) {
      if (!packed) {
        packed = { packed: true, modelIds: [], placements: [], trianglesPerInstance: 0, materialTextures: 0, morphTextures: 0 };
        batches.push(packed);
      }
      packed.modelIds.push(modelId);
      packed.placements.push(...people);
      packed.trianglesPerInstance = Math.max(packed.trianglesPerInstance, budget.trianglesPerInstance);
    } else {
      batches.push({
        packed: false,
        modelIds: [modelId],
        placements: people,
        trianglesPerInstance: budget.trianglesPerInstance,
        materialTextures: budget.materialTextures,
        morphTextures: budget.morphTextures,
      });
    }
  }
  return batches;
}

export interface CrowdResourceAdmission {
  eyeViews: number;
  figureBatches: number;
  phoneBatches: number;
  footprintBatches: number;
  sceneDraws: number;
  submittedDraws: number;
  instanceTriangles: number;
  footprintTriangles: number;
  handsetTriangles: number;
  sceneTriangles: number;
  submittedTriangles: number;
  materialTextures: number;
  morphTextures: number;
  packedVertexTextures: number;
  rendererTextures: number;
  arenaDelta: { draws: number; triangles: number; textures: number };
  admitted: boolean;
}

/** Deterministic worst-path accounting before Three.js resources are admitted. */
export function crowdResourceAdmission(
  placements: readonly CrowdResourcePlacement[],
  tier: CrowdRenderTier,
  eyeViews = CROWD_XR_EYE_VIEWS,
  presentation: CrowdPresentation = 'library',
): CrowdResourceAdmission {
  if (!Number.isSafeInteger(eyeViews) || eyeViews < 1 || eyeViews > CROWD_XR_EYE_VIEWS) {
    throw new Error(`crowd eyeViews must be an integer from 1 to ${CROWD_XR_EYE_VIEWS}.`);
  }
  const batches = planCrowdFigureBatches(placements, tier, presentation);
  const figureBatches = batches.length;
  // Concert template embeds phone screens in its 224-tri batch with zero separate handset draw.
  const phoneBatches = batches.filter(batch => !batch.concertTemplate && batch.placements.some(placement => placement.phone)).length;
  const instanceTriangles = batches.reduce((total, batch) => total + batch.trianglesPerInstance * batch.placements.length, 0);
  const materialTextures = batches.reduce((total, batch) => total + batch.materialTextures, 0);
  const morphTextures = batches.reduce((total, batch) => total + batch.morphTextures, 0);
  const packedVertexTextures = batches.filter(batch => batch.packed).length;
  const rendererTextures = materialTextures + morphTextures + packedVertexTextures;
  const phoneInstances = batches.reduce(
    (total, batch) => total + (batch.concertTemplate ? 0 : batch.placements.reduce((s, p) => s + Number(p.phone), 0)),
    0,
  );
  const footprintBatches = placements.length ? 1 : 0;
  const sceneDraws = figureBatches + phoneBatches + footprintBatches;
  const submittedDraws = sceneDraws * eyeViews;
  const footprintTriangles = placements.length * CROWD_FOOTPRINT_TRIANGLES;
  const handsetTriangles = phoneInstances * CROWD_HANDSET_TRIANGLES;
  const sceneTriangles = instanceTriangles + footprintTriangles + handsetTriangles;
  const submittedTriangles = sceneTriangles * eyeViews;
  const baselineBudget = STAGEFORGE_HUMAN_V1.budgets[tier];
  const baselineSceneDraws = placements.length ? 2 + (phoneBatches ? 1 : 0) : 0;
  const baselineSceneTriangles = placements.length * (baselineBudget.trianglesPerInstance + CROWD_FOOTPRINT_TRIANGLES)
    + handsetTriangles;
  const arenaDelta = {
    draws: Math.max(0, (sceneDraws - baselineSceneDraws) * eyeViews),
    triangles: Math.max(0, submittedTriangles - baselineSceneTriangles * eyeViews),
    textures: Math.max(0, rendererTextures - (placements.length ? baselineBudget.materialTextures + baselineBudget.morphTextures : 0)),
  };
  return {
    eyeViews, figureBatches, phoneBatches, footprintBatches, sceneDraws, submittedDraws,
    instanceTriangles, footprintTriangles, handsetTriangles, sceneTriangles, submittedTriangles,
    materialTextures, morphTextures, packedVertexTextures, rendererTextures,
    arenaDelta,
    admitted:
      arenaDelta.draws <= CROWD_XR_AGGREGATE_BUDGET.remaining.draws &&
      arenaDelta.triangles <= CROWD_XR_AGGREGATE_BUDGET.remaining.triangles &&
      arenaDelta.textures <= CROWD_XR_AGGREGATE_BUDGET.remaining.textures,
  };
}
