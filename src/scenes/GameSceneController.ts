import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { AudioEngine } from '../audio/AudioEngine';
import { loadAllGameModels, type LoadedModelsBundle } from '../assets/ModelLoader';
import { ThirdPersonCamera } from '../camera/ThirdPersonCamera';
import { ArinController } from '../characters/ArinController';
import { MoteController } from '../characters/MoteController';
import { EnemySystem } from '../enemies/EnemySystem';
import { getChapter, RECORDINGS } from '../game/chapters';
import {
  CHARACTER_PRESETS,
  computeNextObjectiveTarget,
  createInitialSave,
  serializeSave,
  stepTaskHintTimer,
} from '../game/rules';
import type {
  ChapterDef,
  CharacterId,
  EndingChoice,
  EnemySyncEntry,
  GamePhase,
  HudSnapshot,
  MultiplayerRoomState,
  ObjectiveTargetHud,
  PlayerRole,
  PlayerSyncState,
  PlayMode,
  RecordingDef,
  SaveSnapshot,
  SettingsData,
} from '../game/types';
import { buildLevel3D, type BuiltLevel3D } from '../levels/LevelBuilder3D';
import { createPBRMaterialLibrary, type PBRMaterialLibrary } from '../materials/PBRMaterials';
import type { MultiplayerService } from '../networking/MultiplayerService';
import { WorldCollision3D } from '../physics/WorldCollision3D';

export const SAVE_STORAGE_KEY = 'the_last_signal_save_v2';

function detectSoftwareWebGL(renderer: THREE.WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext();
    const baseRen = String(gl.getParameter(gl.RENDERER) || '');
    if (/SwiftShader|llvmpipe|Software Rasterizer/i.test(baseRen)) return true;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (dbg) {
      const ren = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
      if (/SwiftShader|llvmpipe|Software Rasterizer/i.test(ren)) return true;
    }
  } catch {
    // Ignore probe errors
  }
  return false;
}

export class GameSceneController {
  private mountEl: HTMLElement;
  private audio: AudioEngine;
  private multiplayer: MultiplayerService;
  private onHudUpdate: (hud: HudSnapshot) => void;
  private onEnding: (
    choice: EndingChoice,
    motePresent: boolean,
    save: SaveSnapshot,
    elapsed: number,
  ) => void;

  private renderer: THREE.WebGLRenderer;
  private isSoftwareGl: boolean;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.1, 160);
  private pmrem: THREE.PMREMGenerator | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private mats: PBRMaterialLibrary;

  private bundle: LoadedModelsBundle | null = null;
  private arin: ArinController | null = null;
  private mote: MoteController;
  private enemies = new EnemySystem();
  private collision = new WorldCollision3D();
  private tpCamera = new ThirdPersonCamera();
  private builtLevel: BuiltLevel3D | null = null;

  private chapter: ChapterDef = getChapter(1);
  private phase: GamePhase = 'opening';
  private playMode: PlayMode = 'solo';
  private localRole: PlayerRole = 'arin';
  private selectedCharacterId: CharacterId = 'kael';
  private settings: SettingsData;
  private save: SaveSnapshot = createInitialSave();

  private remoteArinSync: PlayerSyncState | null = null;
  private remoteMoteSync: PlayerSyncState | null = null;

  private keysHeld = new Set<string>();
  private jumpJustPressed = false;
  private interactJustPressed = false;
  private crouchToggled = false;
  private crawlHeld = false;
  private mouseDragActive = false;
  private pointerLocked = false;

  private activePromptTarget: string | null = null;
  private interactHoldProgress = 0;
  private activeRecording: RecordingDef | null = null;
  private recordingClearTimer = 0;
  private toastMessage: string | null = null;
  private toastClearTimer = 0;
  private powerRouterOpen = false;
  private triadPromptChoice: EndingChoice | null = null;
  private objectiveText = '';
  private checkpointLabel = '';
  private elapsedSeconds = 0;
  private deathPauseTimer = 0;

  private lastObjectiveId: string | null = null;
  private hintIdleSeconds = 0;
  private manualHintToggled = false;
  private hintActive = false;

  private liberationTimer = 0;
  private readonly liberationDuration = 4.6;
  private openingElapsed = 0;
  private readonly openingDuration = 15.5;

  private projVec = new THREE.Vector3();
  private rafId: number | null = null;
  private afterDrawTimerId: number | null = null;
  private disposed = false;
  private lastTimeMs = performance.now();
  private timeSec = 0;
  private lastHudPushMs = 0;

  private resizeObserver: ResizeObserver;
  private unbindFns: Array<() => void> = [];

  public constructor(opts: {
    mountEl: HTMLElement;
    audio: AudioEngine;
    multiplayer: MultiplayerService;
    initialSettings: SettingsData;
    initialSave: SaveSnapshot | null;
    startDirectly: boolean;
    initialChapter?: number;
    onHudUpdate: (hud: HudSnapshot) => void;
    onEnding: (
      choice: EndingChoice,
      motePresent: boolean,
      save: SaveSnapshot,
      elapsed: number,
    ) => void;
  }) {
    this.mountEl = opts.mountEl;
    this.audio = opts.audio;
    this.multiplayer = opts.multiplayer;
    this.settings = opts.initialSettings;
    if (opts.initialSave) {
      this.save = opts.initialSave;
      if (opts.initialSave.characterId) {
        this.selectedCharacterId = opts.initialSave.characterId;
      }
    }
    this.onHudUpdate = opts.onHudUpdate;
    this.onEnding = opts.onEnding;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.isSoftwareGl = detectSoftwareWebGL(this.renderer);
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 0.75 : Math.min(window.devicePixelRatio || 1, 2),
    );
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const w = this.mountEl.clientWidth || window.innerWidth || 1280;
    const h = this.mountEl.clientHeight || window.innerHeight || 720;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();

    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.mountEl.appendChild(this.renderer.domElement);

    if (!this.isSoftwareGl) {
      this.pmrem = new THREE.PMREMGenerator(this.renderer);
      const roomEnv = new RoomEnvironment();
      this.envRT = this.pmrem.fromScene(roomEnv, 0.04);
      this.scene.environment = this.envRT.texture;
      roomEnv.dispose();
    }

    const maxAniso = this.isSoftwareGl ? 1 : Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.mats = createPBRMaterialLibrary(maxAniso);

    this.mote = new MoteController();
    this.scene.add(this.mote.root);
    this.scene.add(this.enemies.container);

    const startChapter =
      opts.initialChapter && opts.initialChapter >= 1 && opts.initialChapter <= 7
        ? opts.initialChapter
        : 1;
    this.loadChapterSync(startChapter);

    if (opts.startDirectly) {
      this.phase = 'playing';
      document.body.dataset.state = 'playing';
      this.pushHud(true);
    } else {
      this.phase = 'opening';
      document.body.dataset.state = 'title';
      this.pushHud(true);
    }

    this.bindInputListeners();
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.mountEl);

    void this.initModels();
    this.scheduleNextFrame();
  }

  private async initModels(): Promise<void> {
    const bundle = await loadAllGameModels();
    if (this.disposed) return;
    this.bundle = bundle;

    this.arin = new ArinController(bundle, this.isSoftwareGl, this.selectedCharacterId);
    this.scene.add(this.arin.root);
    this.arin.spawnAt(
      this.chapter.arinSpawn.x,
      this.chapter.arinSpawn.y,
      this.chapter.arinSpawn.z,
      this.chapter.arinSpawnYaw,
      this.chapter.lampStartsActive || Boolean(this.save.puzzleFlags.lamp_repaired),
    );
    this.tpCamera.resetBehind(
      this.arin.x,
      this.arin.y,
      this.arin.z,
      this.chapter.arinSpawnYaw,
    );

    this.enemies.buildForChapter(this.chapter.enemies, bundle);
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }
    this.pushHud(true);
  }

  private loadChapterSync(chapterId: number): void {
    this.chapter = getChapter(chapterId);
    this.save.chapterId = this.chapter.id;
    this.save.highestChapterUnlocked = Math.max(this.save.highestChapterUnlocked, this.chapter.id);

    if (this.builtLevel) {
      this.scene.remove(this.builtLevel.root);
    }

    this.scene.background = new THREE.Color(this.chapter.colorScript.bgHex);
    this.scene.fog = new THREE.FogExp2(
      this.chapter.colorScript.fogHex,
      this.chapter.colorScript.fogDensity,
    );
    this.audio.setRainActive(Boolean(this.chapter.colorScript.rain));

    this.builtLevel = buildLevel3D(this.chapter, this.mats, this.isSoftwareGl);
    this.scene.add(this.builtLevel.root);
    this.collision.setWorldData(
      this.chapter.colliders,
      this.chapter.climbVolumes,
      this.builtLevel.rayOccluders,
    );

    if (this.arin) {
      this.arin.setCharacterPreset(this.selectedCharacterId);
      this.arin.spawnAt(
        this.chapter.arinSpawn.x,
        this.chapter.arinSpawn.y,
        this.chapter.arinSpawn.z,
        this.chapter.arinSpawnYaw,
        this.chapter.lampStartsActive || Boolean(this.save.puzzleFlags.lamp_repaired),
      );
      this.tpCamera.resetBehind(
        this.arin.x,
        this.arin.y,
        this.arin.z,
        this.chapter.arinSpawnYaw,
      );
    } else {
      this.tpCamera.resetBehind(
        this.chapter.arinSpawn.x,
        this.chapter.arinSpawn.y,
        this.chapter.arinSpawn.z,
        this.chapter.arinSpawnYaw,
      );
    }

    const moteShouldBeActive =
      this.chapter.moteStartsActive || Boolean(this.save.puzzleFlags.mote_awake);
    this.mote.spawnAt(
      this.chapter.moteSpawn.x,
      this.chapter.moteSpawn.y,
      this.chapter.moteSpawn.z,
      moteShouldBeActive,
    );

    if (this.bundle) {
      this.enemies.buildForChapter(this.chapter.enemies, this.bundle);
    }

    this.objectiveText = this.chapter.objectiveStart;
    this.checkpointLabel = this.chapter.checkpoints[0]?.label ?? '';
    this.powerRouterOpen = false;
    this.triadPromptChoice = null;
    this.interactHoldProgress = 0;
    this.lastObjectiveId = null;
    this.hintIdleSeconds = 0;
    this.manualHintToggled = false;
    this.hintActive = false;
  }

  public setSettings(s: SettingsData): void {
    this.settings = s;
    this.audio.applySettings(s);
  }

  public setCharacter(id: CharacterId): void {
    this.selectedCharacterId = id;
    this.save.characterId = id;
    this.arin?.setCharacterPreset(id);
    this.audio.unlock();
    this.audio.playUiClick();
    this.persistSave();
    this.pushHud(true);
  }

  public startSoloNewGame(chapterId = 1, charId?: CharacterId): void {
    this.audio.unlock();
    this.audio.playUiClick();
    if (charId) this.selectedCharacterId = charId;
    this.playMode = 'solo';
    this.localRole = 'arin';
    if (chapterId === 1) {
      this.save = createInitialSave(this.selectedCharacterId);
      this.elapsedSeconds = 0;
    } else {
      this.save.chapterId = chapterId;
      this.save.characterId = this.selectedCharacterId;
      this.save.puzzleFlags.ch1_pod_escaped = true;
      this.save.puzzleFlags.mote_awake = true;
      this.save.puzzleFlags.lamp_repaired = true;
    }
    this.loadChapterSync(chapterId);
    this.setPhase('playing');
    this.persistSave();
  }

  public continueSoloGame(): void {
    this.audio.unlock();
    this.audio.playUiClick();
    this.playMode = 'solo';
    this.localRole = 'arin';
    this.loadChapterSync(this.save.chapterId);
    this.setPhase('playing');
  }

  public enterCoopSession(room: MultiplayerRoomState): void {
    this.audio.unlock();
    this.playMode = 'coop';
    this.localRole = room.localRole;
    this.remoteArinSync = null;
    this.remoteMoteSync = null;

    for (const f of room.completedFlags) {
      this.save.puzzleFlags[f] = true;
    }
    this.save.keysCollected = [...room.keysCollected];
    this.save.recordingsFound = [...room.recordingsFound];
    this.save.podsRescued = room.podsRescued;
    this.loadChapterSync(room.chapterId);
    this.setPhase('playing');
  }

  public syncCoopRoomState(room: MultiplayerRoomState): void {
    if (this.playMode !== 'coop') return;
    this.localRole = room.localRole;
    const needsChapterSwitch = room.chapterId !== this.chapter.id;

    for (const f of room.completedFlags) {
      if (!this.save.puzzleFlags[f]) {
        this.save.puzzleFlags[f] = true;
        if (f === 'mote_awake' && !this.mote.active) {
          this.mote.active = true;
          this.audio.playMoteChirp('wake');
          this.showToast('Mote Reactivated by Partner');
        }
        if (f === 'ch1_pod_escaped') {
          this.audio.playGlassPodBreak();
        }
        if (f.includes('open') || f.includes('routed') || f.includes('unsealed')) {
          this.audio.playDoorHydraulic();
        }
        if (f === 'lamp_repaired' && this.arin) {
          this.arin.lampActive = true;
        }
      }
    }

    this.save.keysCollected = Array.from(new Set([...this.save.keysCollected, ...room.keysCollected]));
    this.save.recordingsFound = Array.from(new Set([...this.save.recordingsFound, ...room.recordingsFound]));
    this.save.podsRescued = Math.max(this.save.podsRescued, room.podsRescued);

    if (needsChapterSwitch) {
      this.loadChapterSync(room.chapterId);
    }
  }

  public applyRemotePlayer(p: PlayerSyncState): void {
    if (p.role === 'arin') this.remoteArinSync = p;
    else this.remoteMoteSync = p;
  }

  public applyRemoteEnemies(entries: EnemySyncEntry[]): void {
    const room = this.multiplayer.getRoom();
    if (room?.isHost) return;
    this.enemies.applyRemoteSync(entries, 0.05, this.timeSec);
  }

  public skipOpeningToTitle(): void {
    this.audio.unlock();
    this.audio.playUiClick();
    if (this.phase === 'opening') {
      this.setPhase('title');
    }
  }

  public replayOpening(): void {
    this.audio.unlock();
    this.audio.playUiClick();
    this.openingElapsed = 0;
    this.setPhase('opening');
  }

  public toggleHint(): void {
    if (this.phase !== 'playing') return;
    this.audio.unlock();
    this.manualHintToggled = !this.manualHintToggled;
    const prev = this.hintActive;
    this.hintActive =
      this.manualHintToggled || this.hintIdleSeconds >= 12;
    if (this.hintActive && !prev) {
      this.audio.playHintSonar();
    } else {
      this.audio.playUiClick();
    }
    this.showToast(
      this.hintActive
        ? 'Path Guide ON — Follow the blue arrows'
        : 'Path Guide Off [H]',
    );
    this.pushHud(true);
  }

  public togglePause(): void {
    if (this.phase === 'playing') this.setPhase('paused');
    else if (this.phase === 'paused') this.setPhase('playing');
  }

  public returnToTitle(): void {
    this.powerRouterOpen = false;
    this.triadPromptChoice = null;
    this.loadChapterSync(1);
    this.setPhase('title');
  }

  public retryFromCheckpoint(): void {
    this.audio.unlock();
    const cp =
      this.chapter.checkpoints.find((c) => c.id === this.save.checkpointId) ??
      this.chapter.checkpoints[0];
    if (this.arin && cp) {
      this.arin.spawnAt(cp.x, cp.y, cp.z, this.chapter.arinSpawnYaw, this.arin.lampActive);
      this.tpCamera.resetBehind(cp.x, cp.y, cp.z, this.chapter.arinSpawnYaw);
    }
    this.setPhase('playing');
  }

  public toggleLamp(): void {
    if (!this.arin) return;
    if (!this.chapter.lampStartsActive && !this.save.puzzleFlags.lamp_repaired) {
      this.showToast('Chest Lamp wire is severed — follow the cyan waypoint to repair it.');
      return;
    }
    this.arin.lampActive = !this.arin.lampActive;
    this.audio.playInteractChime(true);
    this.pushHud(true);
  }

  public switchSoloRole(): void {
    if (this.playMode !== 'solo') return;
    if (!this.mote.active) {
      this.showToast('Wake Mote at the Fuse Panel first.');
      return;
    }
    this.localRole = this.localRole === 'arin' ? 'mote' : 'arin';
    this.audio.playMoteChirp('scan');
    const heroName = CHARACTER_PRESETS[this.selectedCharacterId].name.split(' ')[0].toUpperCase();
    this.showToast(
      this.localRole === 'mote' ? 'Controlling MOTE (Flying Recon Drone)' : `Controlling ${heroName}`,
    );
    this.pushHud(true);
  }

  public solvePowerRouter(): void {
    this.powerRouterOpen = false;
    this.save.puzzleFlags.ch3_power_routed = true;
    this.audio.playDoorHydraulic();
    this.showToast('Transformer Matrix Routed — Hall Door Unsealed');
    if (this.playMode === 'coop') {
      void this.multiplayer.syncMissionFlags(['ch3_power_routed'], []);
    }
    this.persistSave();
    this.pushHud(true);
  }

  public closePowerRouter(): void {
    this.powerRouterOpen = false;
    this.pushHud(true);
  }

  public confirmTriadEnding(choice: EndingChoice): void {
    this.triadPromptChoice = null;
    this.audio.playTowerMasterShutdown();
    this.enemies.shutdownAllForLiberation();
    this.setPhase('ending');
    this.onEnding(choice, this.mote.active, this.save, this.elapsedSeconds);
  }

  public cancelTriadPrompt(): void {
    this.triadPromptChoice = null;
    this.pushHud(true);
  }

  private setPhase(next: GamePhase): void {
    this.phase = next;
    if (next === 'opening') {
      this.openingElapsed = 0;
    }
    if (next === 'playing' || next === 'liberation') {
      document.body.dataset.state = 'playing';
      this.keysHeld.clear();
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    } else if (next === 'paused') {
      document.body.dataset.state = 'paused';
      document.exitPointerLock?.();
      this.keysHeld.clear();
    } else if (next === 'gameover' || next === 'ending') {
      document.body.dataset.state = 'gameover';
      document.exitPointerLock?.();
      this.keysHeld.clear();
    } else {
      document.body.dataset.state = 'title';
      document.exitPointerLock?.();
      this.keysHeld.clear();
    }
    this.pushHud(true);
  }

  private showToast(msg: string): void {
    this.toastMessage = msg;
    this.toastClearTimer = 3.2;
    this.pushHud(true);
  }

  private triggerRecording(id: string): void {
    const rec = RECORDINGS[id];
    if (!rec) return;
    if (!this.save.recordingsFound.includes(id)) {
      this.save.recordingsFound.push(id);
      if (this.playMode === 'coop') {
        void this.multiplayer.syncMissionFlags([], [id]);
      }
      this.persistSave();
    }
    this.activeRecording = rec;
    this.recordingClearTimer = 6.5;
    this.audio.playInteractChime(true);
    this.pushHud(true);
  }

  private persistSave(): void {
    try {
      this.save.updatedAt = new Date().toISOString();
      window.localStorage.setItem(SAVE_STORAGE_KEY, serializeSave(this.save));
    } catch {
      // Ignore quota
    }
  }

  private bindInputListeners(): void {
    const onKeyDown = (e: KeyboardEvent) => {
      const code = e.code;
      if (this.phase === 'playing') {
        if (code === 'Escape' || code === 'KeyP') {
          e.preventDefault();
          this.togglePause();
          return;
        }
        if (!e.repeat) {
          if (code === 'Space') this.jumpJustPressed = true;
          if (code === 'KeyE') this.interactJustPressed = true;
          if (code === 'KeyF') this.toggleLamp();
          if (code === 'KeyH') this.toggleHint();
          if (code === 'Tab') {
            e.preventDefault();
            this.switchSoloRole();
          }
          if (code === 'KeyC' && this.settings.crouchToggle) {
            this.crouchToggled = !this.crouchToggled;
          }
          if (code === 'KeyQ' && this.mote.canEmitNoisePulse()) {
            this.mote.consumeNoisePulse();
            this.enemies.emitNoise(this.mote.x, this.mote.y, this.mote.z, 11);
            this.audio.playMoteChirp('hack');
            this.showToast('Mote Acoustic Distraction Pulse Emitted');
          }
        }
        this.keysHeld.add(code);
      } else if (this.phase === 'paused' && (code === 'Escape' || code === 'KeyP')) {
        e.preventDefault();
        this.togglePause();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      this.keysHeld.delete(e.code);
    };

    const onBlur = () => {
      this.keysHeld.clear();
      this.mouseDragActive = false;
    };

    const onCanvasMouseDown = (e: MouseEvent) => {
      if (this.phase !== 'playing' || this.powerRouterOpen || this.triadPromptChoice) return;
      this.audio.unlock();
      if (e.button === 0) {
        this.mouseDragActive = true;
        if (!this.isSoftwareGl && !this.pointerLocked && this.renderer.domElement.requestPointerLock) {
          try {
            this.renderer.domElement.requestPointerLock();
          } catch {
            // Drag fallback works cleanly
          }
        }
      }
    };

    const onMouseUp = () => {
      this.mouseDragActive = false;
    };

    const onMouseMove = (e: MouseEvent) => {
      if (this.phase !== 'playing' || this.powerRouterOpen || this.triadPromptChoice) return;
      if (this.pointerLocked || this.mouseDragActive) {
        this.tpCamera.addLookDelta(
          e.movementX,
          e.movementY,
          this.settings.mouseSensitivity,
          this.settings.invertY,
        );
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (this.phase === 'playing') {
        this.tpCamera.adjustZoom(e.deltaY);
      }
    };

    const onPointerLockChange = () => {
      this.pointerLocked = document.pointerLockElement === this.renderer.domElement;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onBlur);
    document.addEventListener('pointerlockchange', onPointerLockChange);
    this.renderer.domElement.addEventListener('mousedown', onCanvasMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('mousemove', onMouseMove);
    this.renderer.domElement.addEventListener('wheel', onWheel, { passive: true });

    this.unbindFns.push(() => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onBlur);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      this.renderer.domElement.removeEventListener('mousedown', onCanvasMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('mousemove', onMouseMove);
      this.renderer.domElement.removeEventListener('wheel', onWheel);
    });
  }

  private handleResize(): void {
    const w = this.mountEl.clientWidth || window.innerWidth || 1280;
    const h = this.mountEl.clientHeight || window.innerHeight || 720;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private scheduleNextFrame(): void {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame((now) => this.tick(now));
  }

  private tick(nowMs: number): void {
    if (this.disposed) return;
    const rawDt = (nowMs - this.lastTimeMs) / 1000;
    this.lastTimeMs = nowMs;
    const dt = Math.min(Math.max(rawDt, 0.001), this.isSoftwareGl ? 0.11 : 0.05);
    this.timeSec += dt;

    if (this.toastClearTimer > 0) {
      this.toastClearTimer = Math.max(0, this.toastClearTimer - dt);
      if (this.toastClearTimer <= 0) this.toastMessage = null;
    }
    if (this.recordingClearTimer > 0) {
      this.recordingClearTimer = Math.max(0, this.recordingClearTimer - dt);
      if (this.recordingClearTimer <= 0) this.activeRecording = null;
    }

    if (this.phase === 'opening') {
      this.openingElapsed += dt;
      this.arin?.mixer.update(dt);
      this.enemies.stepOpeningPatrolOnly(dt, this.timeSec);
      this.builtLevel?.updateParticles(dt, this.timeSec, Boolean(this.chapter.colorScript.rain));
      this.builtLevel?.updateDoorsAndLights(this.timeSec, this.save.puzzleFlags, dt);
      this.tpCamera.updateOpeningCutscene(
        this.camera,
        this.openingElapsed,
        this.openingDuration,
        this.arin?.x ?? this.chapter.arinSpawn.x,
        this.arin?.y ?? this.chapter.arinSpawn.y,
        this.arin?.z ?? this.chapter.arinSpawn.z,
      );
      if (this.openingElapsed >= this.openingDuration) {
        this.setPhase('title');
      } else {
        this.pushHudThrottled(nowMs);
      }
    } else if (this.phase === 'title') {
      this.arin?.mixer.update(dt);
      this.builtLevel?.updateParticles(dt, this.timeSec, Boolean(this.chapter.colorScript.rain));
      this.builtLevel?.updateDoorsAndLights(this.timeSec, this.save.puzzleFlags, dt);
      this.tpCamera.updateCinematicTitle(
        this.camera,
        this.arin?.x ?? this.chapter.arinSpawn.x,
        this.arin?.y ?? this.chapter.arinSpawn.y,
        this.arin?.z ?? this.chapter.arinSpawn.z,
        this.timeSec,
        null,
      );
    } else if (this.phase === 'playing') {
      this.stepPlayingSimulation(dt, nowMs);
    } else if (this.phase === 'liberation') {
      this.stepLiberationFinale(dt, nowMs);
    } else if (this.phase === 'paused' || this.phase === 'gameover' || this.phase === 'ending') {
      this.audio.updateMusicAndBreathing(0, 'patrol', 100, 100, dt, true);
    }

    this.renderer.render(this.scene, this.camera);

    if (this.isSoftwareGl) {
      this.afterDrawTimerId = window.setTimeout(() => this.scheduleNextFrame(), 70);
    } else {
      this.scheduleNextFrame();
    }
  }

  private stepLiberationFinale(dt: number, nowMs: number): void {
    this.liberationTimer += dt;
    this.arin?.mixer.update(dt);
    this.builtLevel?.updateParticles(dt, this.timeSec, false);
    this.builtLevel?.updateDoorsAndLights(this.timeSec, this.save.puzzleFlags, dt);
    this.builtLevel?.updateWayfinding(null, 0, 0, 0, false, this.timeSec);
    this.builtLevel?.updateLiberationSequence(true, dt, this.liberationTimer);
    this.tpCamera.updateLiberationOrbit(this.camera, 0, 0, -6, this.liberationTimer);

    if (this.liberationTimer >= this.liberationDuration) {
      this.setPhase('ending');
      this.onEnding('severance', this.mote.active, this.save, this.elapsedSeconds);
      return;
    }
    this.pushHudThrottled(nowMs, 0, 'disabled');
  }

  private stepPlayingSimulation(dt: number, nowMs: number): void {
    if (!this.arin) return;

    this.elapsedSeconds += dt;
    this.builtLevel?.updateParticles(dt, this.timeSec, Boolean(this.chapter.colorScript.rain));
    this.builtLevel?.updateDoorsAndLights(this.timeSec, this.save.puzzleFlags, dt);

    if (this.arin.dead) {
      this.arin.mixer.update(dt);
      this.deathPauseTimer -= dt;
      if (this.deathPauseTimer <= 0) {
        this.setPhase('gameover');
      }
      this.pushHudThrottled(nowMs);
      return;
    }

    const fwd =
      (this.keysHeld.has('KeyW') || this.keysHeld.has('ArrowUp') ? 1 : 0) -
      (this.keysHeld.has('KeyS') || this.keysHeld.has('ArrowDown') ? 1 : 0);
    const right =
      (this.keysHeld.has('KeyD') || this.keysHeld.has('ArrowRight') ? 1 : 0) -
      (this.keysHeld.has('KeyA') || this.keysHeld.has('ArrowLeft') ? 1 : 0);
    const sprint = this.keysHeld.has('ShiftLeft') || this.keysHeld.has('ShiftRight');
    const ctrlHeld = this.keysHeld.has('ControlLeft') || this.keysHeld.has('ControlRight');
    const crouchActive = this.settings.crouchToggle ? this.crouchToggled : ctrlHeld;
    this.crawlHeld = this.keysHeld.has('KeyX');
    const interactHeld = this.keysHeld.has('KeyE') || this.interactJustPressed;
    const ascend =
      (this.keysHeld.has('Space') || this.keysHeld.has('KeyR') ? 1 : 0) -
      (ctrlHeld || this.keysHeld.has('KeyC') ? 1 : 0);

    const arinLocalControl =
      this.localRole === 'arin' && !this.powerRouterOpen && !this.triadPromptChoice;
    const moteLocalControl =
      this.localRole === 'mote' && !this.powerRouterOpen && !this.triadPromptChoice;

    // Lock movement while hero is still sealed inside Chapter 1 Pod 14-B before pressing [E]
    const trappedInPod = this.chapter.id === 1 && !this.save.puzzleFlags.ch1_pod_escaped;

    if (this.playMode === 'coop' && !arinLocalControl && this.remoteArinSync) {
      this.arin.applyRemoteSync(
        dt,
        this.remoteArinSync.x,
        this.remoteArinSync.y,
        this.remoteArinSync.z,
        this.remoteArinSync.yaw,
        this.remoteArinSync.anim as never,
        this.remoteArinSync.crouching,
        this.remoteArinSync.lampActive,
        this.remoteArinSync.health,
        this.timeSec,
      );
    } else {
      let inHideSpot = false;
      if (this.arin.crouching) {
        for (const hs of this.chapter.hideSpots) {
          if (Math.hypot(this.arin.x - hs.x, this.arin.z - hs.z) <= hs.radius) {
            inHideSpot = true;
            break;
          }
        }
      }
      this.arin.hiding = inHideSpot;

      const ev = this.arin.updateLocal(
        dt,
        {
          moveForward: fwd,
          moveRight: right,
          sprint,
          crouch: crouchActive,
          jumpJustPressed: this.jumpJustPressed,
          cameraYaw: this.tpCamera.yaw,
          interactHeld,
        },
        this.collision,
        this.save.puzzleFlags,
        arinLocalControl,
        this.crawlHeld,
        this.timeSec,
        trappedInPod,
      );

      if (ev.footstep) {
        this.audio.playFootstep(ev.footstep.surface, ev.footstep.crouch);
        this.enemies.emitNoise(this.arin.x, this.arin.y, this.arin.z, ev.footstep.loudnessMeters);
      }
      if (ev.jumped) this.audio.playJump(false);
      if (ev.landed) {
        this.audio.playJump(true);
        this.enemies.emitNoise(this.arin.x, this.arin.y, this.arin.z, 5.5);
      }
      if (ev.fellOutOfBounds) {
        const cp =
          this.chapter.checkpoints.find((c) => c.id === this.save.checkpointId) ??
          this.chapter.checkpoints[0];
        const rx = cp?.x ?? this.chapter.arinSpawn.x;
        const ry = (cp?.y ?? this.chapter.arinSpawn.y) + 0.05;
        const rz = cp?.z ?? this.chapter.arinSpawn.z;
        this.arin.health = Math.max(0, this.arin.health - 25);
        this.tpCamera.addTrauma(0.5);
        this.audio.playJump(true);
        if (this.arin.health <= 0 && !this.arin.dead) {
          this.arin.dead = true;
          this.arin.triggerActionAnim('death', 0.95);
          this.deathPauseTimer = 0.7;
          this.audio.playSignalLost();
        } else {
          this.arin.teleportRespawn(rx, ry, rz, this.chapter.arinSpawnYaw);
          this.tpCamera.resetBehind(rx, ry, rz, this.chapter.arinSpawnYaw);
          this.showToast('You fell! Returned to checkpoint.');
        }
      }
    }
    this.jumpJustPressed = false;

    if (this.playMode === 'coop' && !moteLocalControl && this.remoteMoteSync) {
      this.mote.applyRemoteSync(
        dt,
        this.remoteMoteSync.x,
        this.remoteMoteSync.y,
        this.remoteMoteSync.z,
        this.remoteMoteSync.yaw,
        this.remoteMoteSync.anim === 'scan',
        this.remoteMoteSync.battery,
        this.mote.active,
        this.timeSec,
      );
    } else {
      this.mote.updateLocal(
        dt,
        moteLocalControl,
        {
          moveForward: fwd,
          moveRight: right,
          ascend,
          scanHeld: this.keysHeld.has('KeyV') || this.keysHeld.has('MouseRight'),
          cameraYaw: this.tpCamera.yaw,
        },
        { x: this.arin.x, y: this.arin.y, z: this.arin.z, yaw: this.arin.yaw },
        this.collision,
        this.save.puzzleFlags,
        this.timeSec,
      );
    }

    // Update checkpoints
    for (const cp of this.chapter.checkpoints) {
      if (Math.hypot(this.arin.x - cp.x, this.arin.z - cp.z) < 2.2) {
        if (this.save.checkpointId !== cp.id) {
          this.save.checkpointId = cp.id;
          this.checkpointLabel = cp.label;
          this.persistSave();
        }
      }
    }

    // Check interactables
    this.stepInteractables(dt, interactHeld);
    this.interactJustPressed = false;

    // Objective Tracker + Auto-Hint Timer (triggers at 12s if stuck!)
    const activeTarget = computeNextObjectiveTarget(
      this.chapter,
      this.save.puzzleFlags,
      this.localRole,
    );
    const objectiveChanged = (activeTarget?.id ?? null) !== this.lastObjectiveId;
    if (objectiveChanged) {
      this.lastObjectiveId = activeTarget?.id ?? null;
      if (activeTarget) {
        this.objectiveText = activeTarget.label;
      }
    }
    const prevHint = this.hintActive;
    const hintStep = stepTaskHintTimer(
      this.hintIdleSeconds,
      this.manualHintToggled,
      objectiveChanged,
      dt,
    );
    this.hintIdleSeconds = hintStep.idleSeconds;
    this.hintActive = hintStep.hintActive;
    if (this.hintActive && !prevHint && activeTarget) {
      this.audio.playHintSonar();
    }

    const activeActorPos =
      this.localRole === 'mote'
        ? { x: this.mote.x, y: this.mote.y, z: this.mote.z }
        : { x: this.arin.x, y: this.arin.y, z: this.arin.z };

    this.builtLevel?.updateWayfinding(
      activeTarget
        ? {
            x: activeTarget.x,
            y: activeTarget.y,
            z: activeTarget.z,
            requiresSwitchToMote:
              activeTarget.requiredRole === 'mote' && this.localRole !== 'mote',
          }
        : null,
      activeActorPos.x,
      activeActorPos.y,
      activeActorPos.z,
      this.hintActive,
      this.timeSec,
    );

    // Update enemies
    const room = this.multiplayer.getRoom();
    const isHostAuthoritative = this.playMode === 'solo' || (room?.isHost ?? true);
    let awareness = 0;
    let enemyState: EnemySyncEntry['state'] = 'patrol';

    if (isHostAuthoritative) {
      const targetLit = this.arin.lampActive || this.mote.scanning;
      const res = this.enemies.updateHost(
        dt,
        this.timeSec,
        {
          x: this.arin.x,
          y: this.arin.y,
          z: this.arin.z,
          lit: targetLit,
          crouching: this.arin.crouching,
          hiding: this.arin.hiding,
        },
        this.chapter.colliders,
        this.collision,
        this.save.puzzleFlags,
        {
          onEnemyStateAlert: (st, type) => {
            if (type === 'carrier' && st === 'chase') this.audio.playLeviathanRoar();
            else this.audio.playTerminalVoice(st);
          },
          onLeviathanFootstep: () => this.audio.playLeviathanStep(),
          onPlayerDamaged: (dmg) => {
            this.arin!.health = Math.max(0, this.arin!.health - dmg);
            this.tpCamera.addTrauma(0.65);
            this.audio.playElectricalZap();
            if (this.arin!.health <= 0 && !this.arin!.dead) {
              this.arin!.dead = true;
              this.arin!.triggerActionAnim('death', 0.95);
              this.deathPauseTimer = 0.7;
              this.audio.playSignalLost();
            }
          },
        },
      );
      awareness = res.highestAwareness;
      enemyState = res.highestState;

      if (this.playMode === 'coop') {
        void this.multiplayer.pushHostEnemies(this.enemies.exportSyncSnapshot());
      }
    }

    if (this.playMode === 'coop' && room) {
      const localActor =
        this.localRole === 'arin'
          ? {
              uid: room.localUid,
              role: 'arin' as const,
              x: this.arin.x,
              y: this.arin.y,
              z: this.arin.z,
              yaw: this.arin.yaw,
              anim: this.arin.getCurrentAnim(),
              crouching: this.arin.crouching,
              lampActive: this.arin.lampActive,
              battery: this.mote.battery,
              health: this.arin.health,
              online: true,
              updatedAtMs: Date.now(),
            }
          : {
              uid: room.localUid,
              role: 'mote' as const,
              x: this.mote.x,
              y: this.mote.y,
              z: this.mote.z,
              yaw: this.mote.yaw,
              anim: (this.mote.scanning ? 'scan' : 'hover') as 'scan' | 'hover',
              crouching: false,
              lampActive: false,
              battery: this.mote.battery,
              health: this.arin.health,
              online: true,
              updatedAtMs: Date.now(),
            };
      void this.multiplayer.pushLocalPlayerState(localActor);
    }

    const camTarget =
      this.localRole === 'mote'
        ? { x: this.mote.x, y: this.mote.y, z: this.mote.z, crouch: false }
        : { x: this.arin.x, y: this.arin.y, z: this.arin.z, crouch: this.arin.crouching };

    this.tpCamera.updateGameplay(
      this.camera,
      camTarget.x,
      camTarget.y,
      camTarget.z,
      camTarget.crouch,
      this.localRole === 'mote',
      this.collision,
      dt,
      this.settings.screenShake,
      this.timeSec,
    );

    this.audio.updateMusicAndBreathing(
      awareness,
      enemyState,
      this.arin.stamina,
      this.arin.health,
      dt,
      false,
    );

    this.pushHudThrottled(nowMs, awareness, enemyState);
  }

  private stepInteractables(dt: number, interactHeld: boolean): void {
    if (!this.arin) return;
    const actorPos =
      this.localRole === 'mote'
        ? { x: this.mote.x, y: this.mote.y, z: this.mote.z }
        : { x: this.arin.x, y: this.arin.y + 0.9, z: this.arin.z };

    let bestDist = Infinity;
    let bestInter: (typeof this.chapter.interactables)[0] | null = null;

    for (const inter of this.chapter.interactables) {
      if (inter.setsFlag && this.save.puzzleFlags[inter.setsFlag]) continue;
      if (inter.requiresFlag && !this.save.puzzleFlags[inter.requiresFlag]) continue;
      const r = inter.radius ?? 2.2;
      const d = Math.hypot(actorPos.x - inter.x, actorPos.y - inter.y, actorPos.z - inter.z);
      if (d <= r && d < bestDist) {
        bestDist = d;
        bestInter = inter;
      }
    }

    if (!bestInter) {
      this.activePromptTarget = null;
      this.interactHoldProgress = 0;
      return;
    }

    const roleBlocked =
      (bestInter.requiredRole === 'arin' && this.localRole !== 'arin') ||
      (bestInter.requiredRole === 'mote' && this.localRole !== 'mote');

    this.activePromptTarget = bestInter.id;

    if (roleBlocked) {
      this.interactHoldProgress = 0;
      return;
    }

    if (interactHeld) {
      const holdReq = bestInter.holdSeconds ?? 0;
      if (holdReq <= 0) {
        this.keysHeld.delete('KeyE');
        this.executeInteractable(bestInter);
      } else {
        this.interactHoldProgress = Math.min(1, this.interactHoldProgress + dt / holdReq);
        if (this.interactHoldProgress >= 1) {
          this.interactHoldProgress = 0;
          this.keysHeld.delete('KeyE');
          this.executeInteractable(bestInter);
        }
      }
    } else {
      this.interactHoldProgress = Math.max(0, this.interactHoldProgress - dt * 2.5);
    }
  }

  private executeInteractable(inter: (typeof this.chapter.interactables)[0]): void {
    if (this.localRole === 'arin' && this.arin) {
      this.arin.triggerActionAnim(
        inter.kind === 'chapter_exit' || inter.kind === 'door_lock' ? 'openDoor' : 'interact',
        0.7,
      );
    } else if (this.localRole === 'mote') {
      this.mote.triggerHackBeam(inter.x, inter.y, inter.z, 0.7);
      this.audio.playMoteChirp('hack');
    }

    if (inter.batteryCost) {
      if (this.mote.battery < inter.batteryCost) {
        this.showToast('Mote Battery low — wait briefly to recharge.');
        this.audio.playInteractChime(false);
        return;
      }
      this.mote.battery = Math.max(0, this.mote.battery - inter.batteryCost);
    }

    if (inter.kind === 'power_router') {
      this.powerRouterOpen = true;
      document.exitPointerLock?.();
      this.pushHud(true);
      return;
    }

    if (inter.kind === 'triad_console' && inter.endingChoice) {
      this.triadPromptChoice = inter.endingChoice;
      document.exitPointerLock?.();
      this.pushHud(true);
      return;
    }

    if (inter.recordingId) {
      this.triggerRecording(inter.recordingId);
    }

    if (inter.keyId && !this.save.keysCollected.includes(inter.keyId)) {
      this.save.keysCollected.push(inter.keyId);
    }

    if (inter.kind === 'conveyor_pod') {
      this.save.podsRescued += 1;
    }

    if (inter.setsFlag) {
      this.save.puzzleFlags[inter.setsFlag] = true;

      if (inter.setsFlag === 'ch1_pod_escaped') {
        this.audio.playGlassPodBreak();
        this.tpCamera.addTrauma(0.5);
        this.showToast('Pod Opened! Go wake your Drone.');
      } else if (inter.setsFlag === 'mote_awake') {
        this.mote.active = true;
        this.audio.playMoteChirp('wake');
        this.showToast('Drone Awake! Press [Tab] to fly through vents.');
      } else if (inter.setsFlag === 'lamp_repaired' && this.arin) {
        this.arin.lampActive = true;
        this.audio.playElectricalZap();
        this.showToast('Flashlight Fixed [F]');
      } else if (inter.setsFlag === 'tower_master_shutdown') {
        this.audio.playTowerMasterShutdown();
        this.enemies.shutdownAllForLiberation();
        this.liberationTimer = 0;
        this.setPhase('liberation');
        this.persistSave();
        return;
      } else if (
        inter.setsFlag.includes('open') ||
        inter.setsFlag.includes('unsealed') ||
        inter.setsFlag.includes('bridged') ||
        inter.setsFlag.includes('ready') ||
        inter.setsFlag.includes('key_taken')
      ) {
        this.audio.playDoorHydraulic();
        this.enemies.disableNearestInRange(inter.x, inter.y, inter.z, 14);
        this.showToast(`${inter.label} — Complete`);
      }

      if (this.playMode === 'coop') {
        void this.multiplayer.syncMissionFlags(
          [inter.setsFlag],
          inter.recordingId ? [inter.recordingId] : [],
          this.chapter.id,
          this.save.keysCollected,
          this.save.podsRescued,
        );
      }
      this.persistSave();
    }

    if (inter.kind === 'chapter_exit') {
      const nextChapter = Math.min(7, this.chapter.id + 1);
      this.audio.playDoorHydraulic();
      this.loadChapterSync(nextChapter);
      this.showToast(`Entered Chapter ${nextChapter}: ${this.chapter.title}`);
      if (this.playMode === 'coop') {
        void this.multiplayer.syncMissionFlags([], [], nextChapter);
      }
      this.persistSave();
    }

    this.pushHud(true);
  }

  private computeProjectedObjective(): ObjectiveTargetHud | null {
    if (this.phase !== 'playing' || !this.arin) return null;
    const inter = computeNextObjectiveTarget(
      this.chapter,
      this.save.puzzleFlags,
      this.localRole,
    );
    if (!inter) return null;

    const refX = this.localRole === 'mote' ? this.mote.x : this.arin.x;
    const refZ = this.localRole === 'mote' ? this.mote.z : this.arin.z;
    const dist = Math.round(Math.hypot(inter.x - refX, inter.z - refZ));

    this.projVec.set(inter.x, inter.y + 0.95, inter.z);
    this.projVec.project(this.camera);

    const behind = this.projVec.z > 1;
    let sx = (this.projVec.x * 0.5 + 0.5);
    let sy = (-this.projVec.y * 0.5 + 0.5);
    if (behind) {
      sx = 1 - sx;
      sy = 0.88;
    }
    const onScreen = !behind && sx >= 0.06 && sx <= 0.94 && sy >= 0.08 && sy <= 0.88;
    sx = THREE.MathUtils.clamp(sx, 0.07, 0.93);
    sy = THREE.MathUtils.clamp(sy, 0.12, 0.84);

    return {
      id: inter.id,
      label: inter.label,
      actionHint: inter.shortAction ?? 'OBJECTIVE [E]',
      distanceMeters: dist,
      screenX: Number(sx.toFixed(3)),
      screenY: Number(sy.toFixed(3)),
      onScreen,
      requiresSwitchToMote: inter.requiredRole === 'mote' && this.localRole !== 'mote',
      worldX: inter.x,
      worldZ: inter.z,
    };
  }

  private pushHudThrottled(
    nowMs: number,
    awareness = 0,
    enemyState: EnemySyncEntry['state'] = 'patrol',
  ): void {
    if (nowMs - this.lastHudPushMs < 95) return;
    this.lastHudPushMs = nowMs;
    this.pushHud(false, awareness, enemyState);
  }

  private pushHud(
    force = false,
    awareness = 0,
    enemyState: EnemySyncEntry['state'] = 'patrol',
  ): void {
    void force;
    const room = this.multiplayer.getRoom();
    let promptObj: HudSnapshot['activePrompt'] = null;
    if (this.activePromptTarget) {
      const inter = this.chapter.interactables.find((i) => i.id === this.activePromptTarget);
      if (inter) {
        const blocked =
          (inter.requiredRole === 'arin' && this.localRole !== 'arin') ||
          (inter.requiredRole === 'mote' && this.localRole !== 'mote');
        promptObj = {
          id: inter.id,
          label: inter.label,
          keyHint: 'E',
          progress: this.interactHoldProgress,
          blockedReason: blocked
            ? this.playMode === 'coop'
              ? `Requires ${inter.requiredRole.toUpperCase()} partner`
              : `Press [Tab] to switch to ${inter.requiredRole.toUpperCase()}`
            : undefined,
        };
      }
    }

    const ax = this.arin?.x ?? 0;
    const az = this.arin?.z ?? 0;
    const radarEnemies = this.enemies.enemies
      .filter((e) => e.state !== 'disabled')
      .map((e) => ({
        dx: Number((e.x - ax).toFixed(1)),
        dz: Number((e.z - az).toFixed(1)),
        type: e.def.type,
        state: e.state,
      }));

    this.onHudUpdate({
      phase: this.phase,
      chapterId: this.chapter.id,
      chapterTitle: this.chapter.title,
      activeRole: this.localRole,
      characterId: this.selectedCharacterId,
      playMode: this.playMode,
      coopRoomId: room?.roomId ?? null,
      coopPartnerConnected: room?.partnerOnline ?? false,
      arinHealth: this.arin?.health ?? 100,
      arinStamina: this.arin?.stamina ?? 100,
      arinCrouching: this.arin?.crouching ?? false,
      arinCrawling: this.arin?.crawling ?? false,
      arinHiding: this.arin?.hiding ?? false,
      arinPos: {
        x: Number(ax.toFixed(2)),
        y: Number((this.arin?.y ?? 0).toFixed(2)),
        z: Number(az.toFixed(2)),
      },
      arinYaw: this.arin?.yaw ?? Math.PI,
      cameraYaw: this.tpCamera.yaw,
      arinAnim: this.arin?.getCurrentAnim() ?? 'idle',
      lampActive: this.arin?.lampActive ?? false,
      lampFlicker: this.arin?.lampFlicker ?? 1,
      moteActive: this.mote.active,
      moteBattery: Math.round(this.mote.battery),
      moteCommandState: this.mote.commandState,
      highestEnemyAwareness: awareness,
      highestEnemyState: enemyState,
      objectiveText: this.objectiveText,
      objectiveTarget: this.computeProjectedObjective(),
      hintActive: this.hintActive,
      hintIdleSeconds: Math.floor(this.hintIdleSeconds),
      checkpointLabel: this.checkpointLabel,
      keysCollected: [...this.save.keysCollected],
      recordingsFound: [...this.save.recordingsFound],
      podsRescued: this.save.podsRescued,
      radarEnemies,
      liberationProgress:
        this.phase === 'liberation'
          ? Math.min(1, this.liberationTimer / this.liberationDuration)
          : 0,
      activePrompt: promptObj,
      activeRecording: this.activeRecording,
      toastMessage: this.toastMessage,
      powerRouterOpen: this.powerRouterOpen,
      triadPromptChoice: this.triadPromptChoice,
      elapsedSeconds: Math.round(this.elapsedSeconds),
      openingTime: Number(this.openingElapsed.toFixed(2)),
      openingDuration: this.openingDuration,
      pointerLocked: this.pointerLocked,
      modelsStatus: {
        arinLoaded: Boolean(this.bundle?.arinLoaded),
        robotLoaded: Boolean(this.bundle?.robotLoaded),
      },
    });
  }

  public dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    if (this.afterDrawTimerId !== null) clearTimeout(this.afterDrawTimerId);
    this.resizeObserver.disconnect();
    this.unbindFns.forEach((fn) => fn());
    this.arin?.dispose();
    this.enemies.clear();
    this.mats.dispose();
    this.envRT?.dispose();
    this.pmrem?.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.mountEl) {
      this.mountEl.removeChild(this.renderer.domElement);
    }
  }
}
