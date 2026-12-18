import React, { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { AudioEngine } from './audio/AudioEngine';
import {
  DEFAULT_SETTINGS,
  deserializeSave,
  resolveEnding,
} from './game/rules';
import type {
  CoopBackendKind,
  EndingChoice,
  EndingOutcome,
  HudSnapshot,
  MultiplayerRoomState,
  PlayerRole,
  SaveSnapshot,
  SettingsData,
} from './game/types';
import {
  subscribeFirebaseAuth,
  testFirestoreConnection,
} from './networking/FirebaseClient';
import { MultiplayerService } from './networking/MultiplayerService';
import { GameSceneController, SAVE_STORAGE_KEY } from './scenes/GameSceneController';
import { GameHUD } from './ui/GameHUD';
import {
  CreditsModal,
  EndingModal,
  GameOverModal,
  PauseModal,
  PowerRouterModal,
  SettingsModal,
  TriadConfirmModal,
} from './ui/Modals';
import { MultiplayerLobby } from './ui/MultiplayerLobby';
import { TitleScreen } from './ui/TitleScreen';

const SETTINGS_STORAGE_KEY = 'the_last_signal_settings_v2';

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  public constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  public static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message };
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div className="fixed inset-0 flex flex-col items-center justify-center bg-[#06090d] text-[#e2e8f0] p-6 text-center">
          <h1 className="text-lg font-mono uppercase tracking-[0.2em] text-[#ef4444]">
            SYSTEM FAULT
          </h1>
          <p className="text-xs text-[#94a3b8] mt-2 max-w-md">{this.state.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-4 px-5 py-2 bg-[#e67e22] text-[#05070a] text-xs font-bold uppercase cursor-pointer"
          >
            RELOAD
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function loadSettings(): SettingsData {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<SettingsData>) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function loadSave(): SaveSnapshot | null {
  try {
    return deserializeSave(window.localStorage.getItem(SAVE_STORAGE_KEY));
  } catch {
    return null;
  }
}

const INITIAL_HUD: HudSnapshot = {
  phase: 'opening',
  chapterId: 1,
  chapterTitle: 'The Awakening',
  characterId: 'kael',
  activeRole: 'arin',
  playMode: 'solo',
  coopRoomId: null,
  coopPartnerConnected: false,
  arinHealth: 100,
  arinStamina: 100,
  arinCrouching: false,
  arinCrawling: false,
  arinHiding: false,
  arinPos: { x: 0, y: 0, z: 12 },
  arinYaw: Math.PI,
  cameraYaw: 0,
  arinAnim: 'idle',
  lampActive: false,
  lampFlicker: 1,
  moteActive: false,
  moteBattery: 100,
  moteCommandState: 'Dormant',
  highestEnemyAwareness: 0,
  highestEnemyState: 'patrol',
  objectiveText: '',
  objectiveTarget: null,
  hintActive: false,
  hintIdleSeconds: 0,
  radarEnemies: [],
  liberationProgress: 0,
  checkpointLabel: 'Pod 14-B',
  keysCollected: [],
  recordingsFound: [],
  podsRescued: 0,
  activePrompt: null,
  activeRecording: null,
  toastMessage: null,
  powerRouterOpen: false,
  triadPromptChoice: null,
  elapsedSeconds: 0,
  pointerLocked: false,
  modelsStatus: { arinLoaded: false, robotLoaded: false },
};

function GameShell() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<GameSceneController | null>(null);
  const audioRef = useRef<AudioEngine | null>(null);
  const multiplayerRef = useRef<MultiplayerService | null>(null);

  const [settings, setSettings] = useState<SettingsData>(() => loadSettings());
  const [savedSnapshot, setSavedSnapshot] = useState<SaveSnapshot | null>(() => loadSave());
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [muted, setMuted] = useState(false);

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [coopRoom, setCoopRoom] = useState<MultiplayerRoomState | null>(null);
  const [multiplayerOpen, setMultiplayerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [creditsOpen, setCreditsOpen] = useState(false);
  const [standbyExited, setStandbyExited] = useState(false);
  const [endingOutcome, setEndingOutcome] = useState<EndingOutcome | null>(null);

  const prevCoopStatusRef = useRef<string | null>(null);

  useEffect(() => {
    void testFirestoreConnection();
    const unsubAuth = subscribeFirebaseAuth((user) => {
      setFirebaseUser(user);
    });
    return unsubAuth;
  }, []);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    const params = new URLSearchParams(window.location.search);
    const autostart = params.get('autostart') === '1';
    const chapterParam = Number(params.get('chapter') || '1');

    const audio = new AudioEngine();
    audio.applySettings(settings);
    audioRef.current = audio;

    const mp = new MultiplayerService({
      onRoomUpdated: (room) => {
        setCoopRoom(room);
        const ctrl = controllerRef.current;
        if (!ctrl || !room) {
          prevCoopStatusRef.current = null;
          return;
        }
        if (room.status === 'playing' && prevCoopStatusRef.current !== 'playing') {
          setMultiplayerOpen(false);
          ctrl.enterCoopSession(room);
        } else if (room.status === 'playing') {
          ctrl.syncCoopRoomState(room);
        }
        prevCoopStatusRef.current = room.status;
      },
      onRemotePlayerSync: (p) => controllerRef.current?.applyRemotePlayer(p),
      onRemoteEnemySync: (enemies) => controllerRef.current?.applyRemoteEnemies(enemies),
      onError: () => undefined,
    });
    multiplayerRef.current = mp;

    const ctrl = new GameSceneController({
      mountEl: el,
      audio,
      multiplayer: mp,
      initialSettings: settings,
      initialSave: savedSnapshot,
      startDirectly: autostart,
      initialChapter: chapterParam,
      onHudUpdate: (nextHud) => setHud(nextHud),
      onEnding: (choice, motePresent, finalSave, elapsed) => {
        setEndingOutcome(
          resolveEnding(
            choice,
            motePresent,
            finalSave.recordingsFound.length,
            13,
            finalSave.podsRescued,
            elapsed,
          ),
        );
      },
    });
    controllerRef.current = ctrl;

    const onGlobalMuteKey = (e: KeyboardEvent) => {
      if (e.code === 'KeyM' && !e.repeat) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        const nextMuted = !audio.isMuted();
        audio.setMuted(nextMuted);
        setMuted(nextMuted);
      }
    };
    window.addEventListener('keydown', onGlobalMuteKey);

    return () => {
      window.removeEventListener('keydown', onGlobalMuteKey);
      void mp.leaveRoom();
      ctrl.dispose();
      controllerRef.current = null;
    };
    // Mount WebGL canvas once
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateSettings = (next: SettingsData) => {
    setSettings(next);
    controllerRef.current?.setSettings(next);
    try {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage error
    }
  };

  const handleToggleMute = () => {
    const audio = audioRef.current;
    if (!audio) return;
    const next = !audio.isMuted();
    audio.setMuted(next);
    setMuted(next);
  };

  const handleCreateRoom = async (
    backend: CoopBackendKind,
    name: string,
    role: PlayerRole,
    chapterId: number,
  ) => {
    await multiplayerRef.current?.createRoom(backend, name, role, chapterId);
  };

  const handleJoinRoom = async (backend: CoopBackendKind, code: string, name: string) => {
    await multiplayerRef.current?.joinRoom(backend, code, name);
  };

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#05070a]">
      {/* Isolated WebGL canvas container */}
      <div
        ref={mountRef}
        data-testid="game-canvas-mount"
        className="absolute inset-0 w-full h-full"
      />

      <TitleScreen
        phase={hud.phase}
        save={savedSnapshot}
        selectedCharacter={hud.characterId}
        openingTime={hud.openingTime ?? 0}
        openingDuration={hud.openingDuration ?? 15.5}
        standbyExited={standbyExited}
        onSelectCharacter={(id) => {
          audioRef.current?.playUiClick();
          controllerRef.current?.setCharacter(id);
        }}
        onSkipOpening={() => {
          audioRef.current?.playUiClick();
          controllerRef.current?.skipOpeningToTitle();
        }}
        onReplayOpening={() => {
          audioRef.current?.playUiClick();
          controllerRef.current?.replayOpening();
        }}
        onNewGame={(chapterId = 1) => {
          audioRef.current?.playUiClick();
          setEndingOutcome(null);
          controllerRef.current?.startSoloNewGame(chapterId);
        }}
        onContinue={() => {
          audioRef.current?.playUiClick();
          setEndingOutcome(null);
          controllerRef.current?.continueSoloGame();
        }}
        onOpenMultiplayer={() => {
          audioRef.current?.playUiClick();
          setMultiplayerOpen(true);
        }}
        onOpenSettings={() => {
          audioRef.current?.playUiClick();
          setSettingsOpen(true);
        }}
        onOpenCredits={() => {
          audioRef.current?.playUiClick();
          setCreditsOpen(true);
        }}
        onExitToStandby={() => {
          audioRef.current?.playUiClick();
          setStandbyExited(true);
        }}
        onWakeFromStandby={() => {
          audioRef.current?.playUiClick();
          setStandbyExited(false);
        }}
      />

      <GameHUD
        hud={hud}
        muted={muted}
        largeText={settings.largeText}
        subtitlesEnabled={settings.subtitles}
        onToggleMute={handleToggleMute}
        onTogglePause={() => controllerRef.current?.togglePause()}
        onToggleLamp={() => controllerRef.current?.toggleLamp()}
        onSwitchRole={() => controllerRef.current?.switchSoloRole()}
        onToggleHint={() => controllerRef.current?.toggleHint()}
      />

      <MultiplayerLobby
        open={multiplayerOpen}
        room={coopRoom}
        firebaseUser={firebaseUser}
        onClose={() => setMultiplayerOpen(false)}
        onCreateRoom={handleCreateRoom}
        onJoinRoom={handleJoinRoom}
        onSwapRoles={async () => {
          await multiplayerRef.current?.swapRoles();
        }}
        onLaunchMission={async (ch) => {
          await multiplayerRef.current?.launchGame(ch);
        }}
        onLeaveRoom={async () => {
          await multiplayerRef.current?.leaveRoom();
        }}
      />

      <PauseModal
        open={hud.phase === 'paused'}
        hud={hud}
        onResume={() => controllerRef.current?.togglePause()}
        onOpenSettings={() => setSettingsOpen(true)}
        onQuitToTitle={() => {
          setSavedSnapshot(loadSave());
          void multiplayerRef.current?.leaveRoom();
          controllerRef.current?.returnToTitle();
        }}
      />

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        onChange={updateSettings}
        onClose={() => setSettingsOpen(false)}
      />

      <PowerRouterModal
        open={hud.powerRouterOpen}
        onSolved={() => controllerRef.current?.solvePowerRouter()}
        onClose={() => controllerRef.current?.closePowerRouter()}
      />

      <TriadConfirmModal
        choice={hud.triadPromptChoice}
        onConfirm={(c) => controllerRef.current?.confirmTriadEnding(c)}
        onCancel={() => controllerRef.current?.cancelTriadPrompt()}
      />

      <GameOverModal
        open={hud.phase === 'gameover'}
        hud={hud}
        onRetry={() => controllerRef.current?.retryFromCheckpoint()}
        onMainMenu={() => {
          setSavedSnapshot(loadSave());
          controllerRef.current?.returnToTitle();
        }}
      />

      <EndingModal
        outcome={endingOutcome}
        onReturnTitle={() => {
          setEndingOutcome(null);
          setSavedSnapshot(loadSave());
          controllerRef.current?.returnToTitle();
        }}
      />

      <CreditsModal open={creditsOpen} onClose={() => setCreditsOpen(false)} />
    </div>
  );
}

export default function App() {
  return (
    <AppErrorBoundary>
      <GameShell />
    </AppErrorBoundary>
  );
}
