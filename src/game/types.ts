export type GamePhase =
  | 'opening'
  | 'title'
  | 'loading'
  | 'playing'
  | 'paused'
  | 'gameover'
  | 'liberation'
  | 'ending';

export type PlayerRole = 'arin' | 'mote';
export type PlayMode = 'solo' | 'coop';

export type CharacterId = 'kael' | 'elena' | 'ryn';

export interface CharacterPreset {
  id: CharacterId;
  name: string;
  age: number;
  callsign: string;
  perkTitle: string;
  perkDesc: string;
  accentHex: string;
  jacketHex: string;
  pantsHex: string;
  hairHex: string;
  skinHex: string;
  hasVisor: boolean;
  hasHood: boolean;
  staminaRegenMult: number;
  footstepNoiseMult: number;
  hintRangeBonus: number;
}

export type ArinAnimState =
  | 'idle'
  | 'walk'
  | 'run'
  | 'sprint'
  | 'jump'
  | 'fall'
  | 'land'
  | 'crouch'
  | 'crawl'
  | 'turn'
  | 'climb'
  | 'openDoor'
  | 'interact'
  | 'push'
  | 'pull'
  | 'death';

export type EnemyType = 'terminal' | 'crawler' | 'watcher' | 'archivist' | 'carrier';
export type EnemyState =
  | 'patrol'
  | 'suspicious'
  | 'investigate'
  | 'chase'
  | 'attack'
  | 'search'
  | 'disabled';

export type EndingChoice = 'severance' | 'symbiosis' | 'signal';

export type SurfaceMaterial =
  | 'concrete'
  | 'metal'
  | 'asphalt'
  | 'grate'
  | 'glass'
  | 'rust'
  | 'vent'
  | 'terrain';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * 3D Axis-Aligned Bounding Box collider representing floors, walls, ceilings,
 * catwalks, pillars, doors, desks, or vent blocks.
 */
export interface BoxColliderDef {
  id: string;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  material: SurfaceMaterial;
  isWall?: boolean;
  /** Glass panels block physical movement but allow line of sight */
  transparent?: boolean;
  /** True if only Mote can fly through (vent grille / drone conduit) */
  moteOnlyPass?: boolean;
  /** True if collider belongs to a toggleable door/bulkhead */
  isDoor?: boolean;
  /** True if collider starts open or disabled when flag is set */
  opensOnFlag?: string;
}

export interface ClimbVolumeDef {
  id: string;
  x: number;
  z: number;
  minY: number;
  maxY: number;
  radius: number;
  facingYaw: number;
}

export interface LightVolumeDef {
  id: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  color: string;
  intensity: number;
  flicker?: boolean;
  /** Dynamic light cycles on/off (Ch.2 neon street gauntlet) */
  cyclePeriod?: number;
  cycleDuty?: number;
}

export interface HideSpotDef {
  id: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  label: string;
}

export type InteractableKind =
  | 'pod_escape'
  | 'fuse_panel'
  | 'vent_tool_drop'
  | 'door_lock'
  | 'lamp_splice'
  | 'junction_blind'
  | 'recording'
  | 'tram_push'
  | 'crane_hack'
  | 'ballast_overload'
  | 'power_router'
  | 'sound_door_valve'
  | 'conveyor_pod'
  | 'memory_shard'
  | 'key_pickup'
  | 'broadcast_heist'
  | 'tower_master_switch'
  | 'triad_console'
  | 'chapter_exit';

export interface InteractableDef {
  id: string;
  kind: InteractableKind;
  x: number;
  y: number;
  z: number;
  radius?: number;
  label: string;
  shortAction?: string;
  requiredRole: 'arin' | 'mote' | 'both' | 'any';
  isMainObjective?: boolean;
  targetId?: string;
  recordingId?: string;
  keyId?: string;
  endingChoice?: EndingChoice;
  holdSeconds?: number;
  batteryCost?: number;
  requiresFlag?: string;
  setsFlag?: string;
}

export interface EnemySpawnDef {
  id: string;
  type: EnemyType;
  x: number;
  y: number;
  z: number;
  waypoints: Vec3[];
  yaw: number;
  visionRange: number;
  visionHalfAngleDeg: number;
  hearingMultiplier: number;
  speedPatrol: number;
  speedChase: number;
  sweepMinDeg?: number;
  sweepMaxDeg?: number;
}

export interface RecordingDef {
  id: string;
  code: string;
  title: string;
  speaker: string;
  isYaraFragment: boolean;
  lines: string[];
  chapter: number;
}

export interface CheckpointDef {
  id: string;
  x: number;
  y: number;
  z: number;
  label: string;
}

export interface ChapterColorScript {
  bgHex: string;
  fogHex: string;
  fogDensity: number;
  keyLightHex: string;
  fillLightHex: string;
  accentHex: string;
  wetFloor: boolean;
  rain?: boolean;
  outdoor?: boolean;
  biome?: 'lab' | 'dusk_highway' | 'substation' | 'factory' | 'archive' | 'core' | 'tower';
}

export interface StoryPropDef {
  kind:
    | 'hero_tube'
    | 'somnia_pod'
    | 'open_pod'
    | 'desk_terminal'
    | 'crate'
    | 'pipe_run'
    | 'signage'
    | 'server_rack'
    | 'dream_stream'
    | 'signal_core'
    | 'tram_car'
    | 'derelict_car'
    | 'cryo_vat'
    | 'vent_duct'
    | 'pine_tree'
    | 'palm_tree'
    | 'utility_pole'
    | 'control_tower'
    | 'master_switch'
    | 'locker';
  x: number;
  y: number;
  z: number;
  yaw?: number;
  scale?: number;
  label?: string;
  pushableId?: string;
}

export interface ChapterDef {
  id: number;
  title: string;
  subtitle: string;
  location: string;
  loadingQuote: string;
  objectiveStart: string;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  arinSpawn: Vec3;
  arinSpawnYaw: number;
  moteSpawn: Vec3;
  moteStartsActive: boolean;
  lampStartsActive: boolean;
  colorScript: ChapterColorScript;
  colliders: BoxColliderDef[];
  climbVolumes: ClimbVolumeDef[];
  lights: LightVolumeDef[];
  hideSpots: HideSpotDef[];
  interactables: InteractableDef[];
  enemies: EnemySpawnDef[];
  checkpoints: CheckpointDef[];
  storyProps: StoryPropDef[];
}

export interface SettingsData {
  masterVolume: number;
  musicVolume: number;
  ambienceVolume: number;
  sfxVolume: number;
  mouseSensitivity: number;
  invertY: boolean;
  crouchToggle: boolean;
  screenShake: boolean;
  subtitles: boolean;
  largeText: boolean;
  graphicsQuality: 'low' | 'medium' | 'high';
}

export interface SaveSnapshot {
  version: number;
  chapterId: number;
  checkpointId: string;
  highestChapterUnlocked: number;
  characterId?: CharacterId;
  keysCollected: string[];
  recordingsFound: string[];
  podsRescued: number;
  puzzleFlags: Record<string, boolean>;
  updatedAt: string;
}

export interface CoopMemberPresence {
  uid: string;
  name: string;
  role: PlayerRole;
  online: boolean;
}

export interface PlayerSyncState {
  uid: string;
  role: PlayerRole;
  x: number;
  y: number;
  z: number;
  yaw: number;
  anim: ArinAnimState | 'hover' | 'scan' | 'hack';
  crouching: boolean;
  lampActive: boolean;
  battery: number;
  health: number;
  online: boolean;
  updatedAtMs: number;
}

export interface EnemySyncEntry {
  id: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  state: EnemyState;
  awareness: number;
}

export type CoopBackendKind = 'firebase' | 'relay';

export interface MultiplayerRoomState {
  roomId: string;
  backend: CoopBackendKind;
  hostUid: string;
  hostName: string;
  hostRole: PlayerRole;
  guestUid: string;
  guestName: string;
  guestRole: PlayerRole;
  status: 'lobby' | 'playing' | 'ended';
  chapterId: number;
  checkpointId: string;
  completedFlags: string[];
  keysCollected: string[];
  recordingsFound: string[];
  podsRescued: number;
  localUid: string;
  localRole: PlayerRole;
  isHost: boolean;
  partnerOnline: boolean;
  partnerDisconnectedNotice: string | null;
}

export interface ObjectiveTargetHud {
  id: string;
  label: string;
  actionHint: string;
  distanceMeters: number;
  screenX: number; // 0..1 normalized viewport
  screenY: number; // 0..1 normalized viewport
  onScreen: boolean;
  requiresSwitchToMote: boolean;
  worldX: number;
  worldZ: number;
}

export interface RadarEnemyBlip {
  dx: number;
  dz: number;
  type: EnemyType;
  state: EnemyState;
}

export interface HudSnapshot {
  phase: GamePhase;
  chapterId: number;
  chapterTitle: string;
  activeRole: PlayerRole;
  characterId: CharacterId;
  playMode: PlayMode;
  coopRoomId: string | null;
  coopPartnerConnected: boolean;
  arinHealth: number;
  arinStamina: number;
  arinCrouching: boolean;
  arinCrawling: boolean;
  arinHiding: boolean;
  arinPos: Vec3;
  arinYaw: number;
  cameraYaw: number;
  arinAnim: ArinAnimState;
  lampActive: boolean;
  lampFlicker: number;
  moteActive: boolean;
  moteBattery: number;
  moteCommandState: string;
  highestEnemyAwareness: number;
  highestEnemyState: EnemyState;
  objectiveText: string;
  objectiveTarget: ObjectiveTargetHud | null;
  hintActive: boolean;
  hintIdleSeconds: number;
  checkpointLabel: string;
  keysCollected: string[];
  recordingsFound: string[];
  podsRescued: number;
  radarEnemies: RadarEnemyBlip[];
  liberationProgress: number;
  activePrompt: {
    id: string;
    label: string;
    keyHint: string;
    progress: number;
    blockedReason?: string;
  } | null;
  activeRecording: RecordingDef | null;
  toastMessage: string | null;
  powerRouterOpen: boolean;
  triadPromptChoice: EndingChoice | null;
  elapsedSeconds: number;
  openingTime?: number;
  openingDuration?: number;
  pointerLocked: boolean;
  modelsStatus: {
    arinLoaded: boolean;
    robotLoaded: boolean;
  };
}

export interface EndingOutcome {
  choice: EndingChoice;
  title: string;
  subtitle: string;
  motePresent: boolean;
  epilogueLines: string[];
  yaraResolution: string;
  statsSummary: {
    chaptersCompleted: number;
    recordingsFound: number;
    totalRecordings: number;
    podsRescued: number;
    elapsedSeconds: number;
  };
}
