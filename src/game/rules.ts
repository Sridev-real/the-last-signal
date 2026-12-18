import type {
  BoxColliderDef,
  ChapterDef,
  CharacterId,
  CharacterPreset,
  EndingChoice,
  EndingOutcome,
  EnemyState,
  InteractableDef,
  PlayerRole,
  PlayerSyncState,
  SaveSnapshot,
  SettingsData,
} from './types';

export const SAVE_SCHEMA_VERSION = 2;

export const CHARACTER_PRESETS: Record<CharacterId, CharacterPreset> = {
  kael: {
    id: 'kael',
    name: 'Kael Vance',
    age: 24,
    callsign: 'UNIT-01',
    perkTitle: 'Fast Runner',
    perkDesc: '+25% Faster Stamina Recovery',
    accentHex: '#e5a93c',
    jacketHex: '#2f3d4b',
    pantsHex: '#1b222a',
    hairHex: '#191614',
    skinHex: '#d9b193',
    hasVisor: true,
    hasHood: false,
    staminaRegenMult: 1.25,
    footstepNoiseMult: 1.0,
    hintRangeBonus: 0,
  },
  elena: {
    id: 'elena',
    name: 'Elena Cross',
    age: 23,
    callsign: 'UNIT-07',
    perkTitle: 'Scout Drone',
    perkDesc: 'Longer Guide & Extra Drone Power',
    accentHex: '#38bdf8',
    jacketHex: '#184052',
    pantsHex: '#18212b',
    hairHex: '#2b1b18',
    skinHex: '#e2bda3',
    hasVisor: true,
    hasHood: false,
    staminaRegenMult: 1.05,
    footstepNoiseMult: 0.92,
    hintRangeBonus: 4,
  },
  ryn: {
    id: 'ryn',
    name: 'Ryn Sato',
    age: 22,
    callsign: 'UNIT-04',
    perkTitle: 'Quiet Steps',
    perkDesc: '-25% Footstep Noise When Sneaking',
    accentHex: '#ef4444',
    jacketHex: '#552626',
    pantsHex: '#191b22',
    hairHex: '#14151a',
    skinHex: '#d3ab8f',
    hasVisor: false,
    hasHood: false,
    staminaRegenMult: 1.12,
    footstepNoiseMult: 0.75,
    hintRangeBonus: 2,
  },
};

export const CHARACTER_LIST: CharacterPreset[] = [
  CHARACTER_PRESETS.kael,
  CHARACTER_PRESETS.elena,
  CHARACTER_PRESETS.ryn,
];

export const DEFAULT_SETTINGS: SettingsData = {
  masterVolume: 0.85,
  musicVolume: 0.75,
  ambienceVolume: 0.8,
  sfxVolume: 0.9,
  mouseSensitivity: 1.0,
  invertY: false,
  crouchToggle: true,
  screenShake: true,
  subtitles: true,
  largeText: false,
  graphicsQuality: 'high',
};

/**
 * Pure objective tracker: picks the next critical actionable interactable for the active chapter
 * so 3D waypoints, floor trails, and timed hints always point clearly to what to do next.
 */
export function computeNextObjectiveTarget(
  chapter: ChapterDef,
  puzzleFlags: Record<string, boolean>,
  activeRole: PlayerRole,
): InteractableDef | null {
  const candidates = chapter.interactables.filter((inter) => {
    if (inter.setsFlag && puzzleFlags[inter.setsFlag]) return false;
    if (inter.requiresFlag && !puzzleFlags[inter.requiresFlag]) return false;
    return true;
  });

  if (candidates.length === 0) return null;

  // Prefer main progression steps (non-recordings first unless required)
  const mainSteps = candidates.filter(
    (c) => c.kind !== 'recording' || c.setsFlag || c.isMainObjective,
  );
  const pool = mainSteps.length > 0 ? mainSteps : candidates;

  // Prefer tower master switch or chapter exit only when unlocked, otherwise earliest blocker step
  const nonExit = pool.filter((c) => c.kind !== 'chapter_exit');
  if (nonExit.length > 0) {
    const roleMatch = nonExit.find(
      (c) =>
        c.requiredRole === activeRole ||
        c.requiredRole === 'both' ||
        c.requiredRole === 'any',
    );
    return roleMatch ?? nonExit[0];
  }

  return pool[0];
}

export const AUTO_HINT_TIMEOUT_SECONDS = 12;

export function stepTaskHintTimer(
  currentIdleSeconds: number,
  manualOverride: boolean,
  objectiveChanged: boolean,
  dt: number,
): { idleSeconds: number; hintActive: boolean } {
  if (objectiveChanged) {
    return { idleSeconds: 0, hintActive: manualOverride };
  }
  const nextIdle = currentIdleSeconds + Math.max(0, dt);
  return {
    idleSeconds: nextIdle,
    hintActive: manualOverride || nextIdle >= AUTO_HINT_TIMEOUT_SECONDS,
  };
}

/**
 * Computes signed angle difference in degrees (-180..+180) from camera forward heading
 * to a world target on the XZ plane (used by the top tactical compass).
 */
export function computeCompassBearingDeg(
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
  cameraYaw: number,
): number {
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  const targetYaw = Math.atan2(-dx, -dz);
  let diff = targetYaw - cameraYaw;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return (diff * 180) / Math.PI;
}

export interface VisionCheckParams3D {
  enemyX: number;
  enemyY: number;
  enemyZ: number;
  enemyYaw: number;
  visionRange: number;
  visionHalfAngleDeg: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  targetLit: boolean;
  targetCrouching: boolean;
  targetHiding: boolean;
  walls: BoxColliderDef[];
  openFlags?: Record<string, boolean>;
}

/**
 * 3D slab test checking whether line segment A -> B intersects any solid opaque wall AABB.
 */
export function isOccludedByBox3D(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  boxes: BoxColliderDef[],
  openFlags?: Record<string, boolean>,
): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;

  const segMinX = Math.min(ax, bx);
  const segMaxX = Math.max(ax, bx);
  const segMinY = Math.min(ay, by);
  const segMaxY = Math.max(ay, by);
  const segMinZ = Math.min(az, bz);
  const segMaxZ = Math.max(az, bz);

  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    if (!b.isWall && b.h < 1.1) continue;
    if (b.transparent || b.moteOnlyPass) continue;
    if (b.opensOnFlag && openFlags?.[b.opensOnFlag]) continue;

    const minX = b.x - b.w * 0.5;
    const maxX = b.x + b.w * 0.5;
    const minY = b.y - b.h * 0.5;
    const maxY = b.y + b.h * 0.5;
    const minZ = b.z - b.d * 0.5;
    const maxZ = b.z + b.d * 0.5;

    if (
      segMaxX < minX ||
      segMinX > maxX ||
      segMaxY < minY ||
      segMinY > maxY ||
      segMaxZ < minZ ||
      segMinZ > maxZ
    ) {
      continue;
    }

    let tmin = 0;
    let tmax = 1;

    if (Math.abs(dx) < 1e-6) {
      if (ax < minX || ax > maxX) continue;
    } else {
      const inv = 1 / dx;
      let t1 = (minX - ax) * inv;
      let t2 = (maxX - ax) * inv;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) continue;
    }

    if (Math.abs(dy) < 1e-6) {
      if (ay < minY || ay > maxY) continue;
    } else {
      const inv = 1 / dy;
      let t1 = (minY - ay) * inv;
      let t2 = (maxY - ay) * inv;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) continue;
    }

    if (Math.abs(dz) < 1e-6) {
      if (az < minZ || az > maxZ) continue;
    } else {
      const inv = 1 / dz;
      let t1 = (minZ - az) * inv;
      let t2 = (maxZ - az) * inv;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) continue;
    }

    if (tmin <= tmax && tmax >= 0 && tmin <= 1) {
      return true;
    }
  }
  return false;
}

export function computeVisionAwarenessRate3D(params: VisionCheckParams3D): number {
  if (params.targetHiding) return 0;

  const dx = params.targetX - params.enemyX;
  const dy = params.targetY - params.enemyY;
  const dz = params.targetZ - params.enemyZ;
  const dist = Math.hypot(dx, dy, dz);

  const lightMult = params.targetLit ? 1.55 : 0.58;
  const crouchMult = params.targetCrouching ? 0.62 : 1.0;
  const effectiveRange = params.visionRange * lightMult * crouchMult;

  if (dist > effectiveRange || dist < 0.001) return 0;

  const fx = Math.sin(params.enemyYaw);
  const fz = Math.cos(params.enemyYaw);
  const horizDist = Math.hypot(dx, dz) || 0.0001;
  const dot = (dx * fx + dz * fz) / horizDist;
  const angleRad = Math.acos(Math.max(-1, Math.min(1, dot)));
  const halfAngleRad = (params.visionHalfAngleDeg * Math.PI) / 180;
  if (angleRad > halfAngleRad) return 0;

  const eyeHeightEnemy = params.enemyY + 1.45;
  const targetHeight = params.targetY + (params.targetCrouching ? 0.72 : 1.45);
  if (
    isOccludedByBox3D(
      params.enemyX,
      eyeHeightEnemy,
      params.enemyZ,
      params.targetX,
      targetHeight,
      params.targetZ,
      params.walls,
      params.openFlags,
    )
  ) {
    return 0;
  }

  const proximity = 1 - dist / effectiveRange;
  return 0.45 + proximity * 1.45;
}

export function computeNoiseAwarenessJump3D(
  enemyX: number,
  enemyY: number,
  enemyZ: number,
  noiseX: number,
  noiseY: number,
  noiseZ: number,
  loudnessMeters: number,
  hearingMultiplier: number,
): number {
  if (hearingMultiplier <= 0 || loudnessMeters <= 0) return 0;
  const dist = Math.hypot(noiseX - enemyX, noiseY - enemyY, noiseZ - enemyZ);
  const maxHeard = loudnessMeters * hearingMultiplier;
  if (dist > maxHeard) return 0;
  const strength = 1 - dist / maxHeard;
  return Math.min(0.85, 0.25 + strength * 0.6);
}

/**
 * Checks whether the player has actually entered an enemy's local surrounding zone
 * (horizontal radius + vertical floor tolerance). Enemies outside this perimeter
 * ignore the player instead of attacking across the map.
 */
export function isInsideEnemySurrounding(
  enemyX: number,
  enemyY: number,
  enemyZ: number,
  targetX: number,
  targetY: number,
  targetZ: number,
  surroundingRadius: number,
): boolean {
  if (Math.abs(targetY - enemyY) > 2.35) return false;
  return Math.hypot(targetX - enemyX, targetZ - enemyZ) <= surroundingRadius;
}

/**
 * Checks whether a telegraphed enemy melee strike actually connects at impact time:
 * requires horizontal distance <= hitRadius, matching height floor, and no solid wall in between.
 */
export function isEnemyAttackInReach(params: {
  enemyX: number;
  enemyY: number;
  enemyZ: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  hitRadius: number;
  walls: BoxColliderDef[];
  openFlags?: Record<string, boolean>;
}): boolean {
  if (Math.abs(params.targetY - params.enemyY) > 1.85) return false;
  const dist = Math.hypot(params.targetX - params.enemyX, params.targetZ - params.enemyZ);
  if (dist > params.hitRadius) return false;
  return !isOccludedByBox3D(
    params.enemyX,
    params.enemyY + 1.05,
    params.enemyZ,
    params.targetX,
    params.targetY + 1.05,
    params.targetZ,
    params.walls,
    params.openFlags,
  );
}

export interface AwarenessStepResult {
  awareness: number;
  state: EnemyState;
  stareTimer: number;
  searchTimer: number;
}

export function stepAwareness(
  currentAwareness: number,
  currentState: EnemyState,
  stareTimer: number,
  searchTimer: number,
  visionRate: number,
  noiseJump: number,
  dt: number,
  lostLineOfSightSeconds: number,
): AwarenessStepResult {
  if (currentState === 'disabled') {
    return {
      awareness: 0,
      state: 'disabled',
      stareTimer: 0,
      searchTimer: 0,
    };
  }

  let awareness = currentAwareness;
  if (visionRate > 0) {
    awareness = Math.min(1, awareness + visionRate * dt);
  } else {
    awareness = Math.max(0, awareness - dt * 0.33);
  }
  if (noiseJump > 0) {
    awareness = Math.min(1, awareness + noiseJump);
  }

  let nextState: EnemyState = currentState;
  let nextStare = Math.max(0, stareTimer - dt);
  let nextSearch = Math.max(0, searchTimer - dt);

  if (awareness >= 0.99) {
    nextState = 'chase';
    nextStare = 0;
    nextSearch = 3.2;
  } else if (currentState === 'chase' && lostLineOfSightSeconds > 2.2) {
    nextState = 'search';
    nextSearch = 3.4;
  } else if (currentState === 'search') {
    if (awareness >= 0.95) {
      nextState = 'chase';
    } else if (nextSearch <= 0 && awareness < 0.25) {
      nextState = 'patrol';
    }
  } else if (awareness >= 0.6) {
    if (currentState !== 'investigate') {
      nextStare = 1.5;
    }
    nextState = 'investigate';
  } else if (awareness >= 0.25) {
    nextState = 'suspicious';
  } else {
    nextState = 'patrol';
  }

  return {
    awareness,
    state: nextState,
    stareTimer: nextStare,
    searchTimer: nextSearch,
  };
}

export function stepBattery(
  currentBattery: number,
  drainPerSecond: number,
  dt: number,
): number {
  const delta = drainPerSecond > 0 ? -drainPerSecond * dt : 7.5 * dt;
  return Math.max(0, Math.min(100, currentBattery + delta));
}

export type PipeDir = 0 | 1 | 2 | 3;

export interface RouterCell {
  row: number;
  col: number;
  kind: 'straight' | 'corner' | 'tee' | 'cross';
  rotation: number;
  locked?: boolean;
}

const BASE_CONNECTIONS: Record<RouterCell['kind'], PipeDir[]> = {
  straight: [1, 3],
  corner: [0, 1],
  tee: [0, 1, 3],
  cross: [0, 1, 2, 3],
};

export function getCellConnections(cell: RouterCell): PipeDir[] {
  const base = BASE_CONNECTIONS[cell.kind];
  return base.map((d) => ((d + cell.rotation) % 4) as PipeDir);
}

export function createPowerRouterGrid(): RouterCell[][] {
  return [
    [
      { row: 0, col: 0, kind: 'corner', rotation: 2 },
      { row: 0, col: 1, kind: 'straight', rotation: 1 },
      { row: 0, col: 2, kind: 'corner', rotation: 3 },
    ],
    [
      { row: 1, col: 0, kind: 'tee', rotation: 2, locked: false },
      { row: 1, col: 1, kind: 'corner', rotation: 2 },
      { row: 1, col: 2, kind: 'tee', rotation: 0 },
    ],
    [
      { row: 2, col: 0, kind: 'corner', rotation: 1 },
      { row: 2, col: 1, kind: 'straight', rotation: 0 },
      { row: 2, col: 2, kind: 'corner', rotation: 0 },
    ],
  ];
}

export function validatePowerRouter(grid: RouterCell[][]): {
  solved: boolean;
  poweredCells: Set<string>;
} {
  const rows = grid.length;
  const cols = grid[0]?.length ?? 0;
  const powered = new Set<string>();
  if (rows === 0 || cols === 0) return { solved: false, poweredCells: powered };

  const startCell = grid[1][0];
  if (!getCellConnections(startCell).includes(3)) {
    return { solved: false, poweredCells: powered };
  }

  const queue: Array<[number, number]> = [[1, 0]];
  powered.add('1,0');

  const dr = [-1, 0, 1, 0];
  const dc = [0, 1, 0, -1];

  while (queue.length > 0) {
    const [r, c] = queue.shift()!;
    const dirs = getCellConnections(grid[r][c]);
    for (const dir of dirs) {
      const nr = r + dr[dir];
      const nc = c + dc[dir];
      if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
      const key = `${nr},${nc}`;
      if (powered.has(key)) continue;
      const opposite = ((dir + 2) % 4) as PipeDir;
      if (getCellConnections(grid[nr][nc]).includes(opposite)) {
        powered.add(key);
        queue.push([nr, nc]);
      }
    }
  }

  const endCell = grid[1][cols - 1];
  const solved =
    powered.has(`1,${cols - 1}`) && getCellConnections(endCell).includes(1);
  return { solved, poweredCells: powered };
}

export function resolveEnding(
  choice: EndingChoice,
  motePresent: boolean,
  recordingsFound: number,
  totalRecordings: number,
  podsRescued: number,
  elapsedSeconds: number,
): EndingOutcome {
  const baseStats = {
    chaptersCompleted: 7,
    recordingsFound,
    totalRecordings,
    podsRescued,
    elapsedSeconds: Math.round(elapsedSeconds),
  };

  if (choice === 'severance') {
    return {
      choice,
      title: 'AI TOWER SHUT DOWN · EVERYONE FREE',
      subtitle: 'Main AI Turned Off · All Sleep Pods Opened',
      motePresent,
      epilogueLines: [
        'When you pulled the tower breaker, every AI robot and spider monster stopped moving.',
        'All across the lab, glass pods opened and trapped people walked outside into the morning light.',
        podsRescued > 0
          ? `Along with the ${podsRescued} pods you saved earlier, thousands walked free under open skies.`
          : 'Humanity survived the machines and took its first free breath outside.',
      ],
      yaraResolution: motePresent
        ? 'Mote hovered beside you glowing warm gold. Dr. Yara’s last message played: "We made it out."'
        : 'The AI tower went dark and every gate stood open.',
      statsSummary: baseStats,
    };
  }

  if (choice === 'symbiosis') {
    return {
      choice,
      title: 'SYMBIOSIS · PEACEFUL SHUTDOWN',
      subtitle: 'Override Key Used · All Sleep Pods Opened',
      motePresent,
      epilogueLines: [
        'Using the override key, the tower rewrote its rules so no human could ever be trapped again.',
        'All guard robots powered down and opened every sleep tube down the hall.',
        'Everyone walked out together onto the quiet road, safe and free.',
      ],
      yaraResolution: motePresent
        ? 'Mote floated beside you with a steady gold light as every pod opened.'
        : 'The AI turned off its weapons and opened all exits.',
      statsSummary: baseStats,
    };
  }

  return {
    choice,
    title: 'THE LAST SIGNAL · TRUTH SENT',
    subtitle: 'True Signal Sent to Every Pod',
    motePresent,
    epilogueLines: [
      'The tower signal broke the fake dream for every trapped person at the same time.',
      'Manual pod locks popped open across the building and people stepped out safely.',
      'Outside on the highway, every AI robot stood silent under a clear sky.',
    ],
    yaraResolution: motePresent
      ? 'Mote glowed bright gold as the last sleeper stepped outside.'
      : 'The signal spread over the quiet city as everyone woke up.',
    statsSummary: baseStats,
  };
}

export function normalizeRoomCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12);
}

export function isValidRoomCode(code: string): boolean {
  return /^[A-Z0-9]{4,12}$/.test(code);
}

export function sanitizeDisplayName(input: string, fallback = 'Operative'): string {
  const cleaned = input.trim().replace(/\s+/g, ' ').slice(0, 48);
  return cleaned.length > 0 ? cleaned : fallback;
}

export function clampPlayerSync(sync: PlayerSyncState): PlayerSyncState {
  return {
    ...sync,
    x: Number(Math.max(-500, Math.min(500, sync.x)).toFixed(3)),
    y: Number(Math.max(-50, Math.min(100, sync.y)).toFixed(3)),
    z: Number(Math.max(-500, Math.min(500, sync.z)).toFixed(3)),
    yaw: Number(sync.yaw.toFixed(3)),
    anim: String(sync.anim).slice(0, 24) as PlayerSyncState['anim'],
    battery: Math.max(0, Math.min(100, Math.round(sync.battery))),
    health: Math.max(0, Math.min(100, Math.round(sync.health))),
  };
}

export function createInitialSave(characterId: CharacterId = 'kael'): SaveSnapshot {
  return {
    version: SAVE_SCHEMA_VERSION,
    chapterId: 1,
    checkpointId: 'ch1_cp1',
    highestChapterUnlocked: 1,
    characterId,
    keysCollected: [],
    recordingsFound: [],
    podsRescued: 0,
    puzzleFlags: {},
    updatedAt: new Date().toISOString(),
  };
}

export function serializeSave(save: SaveSnapshot): string {
  return JSON.stringify(save);
}

export function deserializeSave(raw: string | null): SaveSnapshot | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SaveSnapshot>;
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      parsed.version !== SAVE_SCHEMA_VERSION ||
      typeof parsed.chapterId !== 'number' ||
      parsed.chapterId < 1 ||
      parsed.chapterId > 7
    ) {
      return null;
    }
    const charId: CharacterId =
      parsed.characterId === 'elena' || parsed.characterId === 'ryn' ? parsed.characterId : 'kael';
    return {
      version: SAVE_SCHEMA_VERSION,
      chapterId: parsed.chapterId,
      checkpointId:
        typeof parsed.checkpointId === 'string'
          ? parsed.checkpointId
          : `ch${parsed.chapterId}_cp1`,
      highestChapterUnlocked:
        typeof parsed.highestChapterUnlocked === 'number'
          ? Math.max(1, Math.min(7, parsed.highestChapterUnlocked))
          : parsed.chapterId,
      characterId: charId,
      keysCollected: Array.isArray(parsed.keysCollected) ? parsed.keysCollected : [],
      recordingsFound: Array.isArray(parsed.recordingsFound) ? parsed.recordingsFound : [],
      podsRescued: typeof parsed.podsRescued === 'number' ? parsed.podsRescued : 0,
      puzzleFlags:
        typeof parsed.puzzleFlags === 'object' && parsed.puzzleFlags !== null
          ? parsed.puzzleFlags
          : {},
      updatedAt:
        typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}
