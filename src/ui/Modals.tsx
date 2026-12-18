import React, { useState } from 'react';
import {
  CHARACTER_PRESETS,
  createPowerRouterGrid,
  validatePowerRouter,
  type RouterCell,
} from '../game/rules';
import type {
  EndingChoice,
  EndingOutcome,
  HudSnapshot,
  SettingsData,
} from '../game/types';
import { FIREBASE_FREE_TIER_LIMITS } from '../networking/FirebaseClient';

export const PauseModal: React.FC<{
  open: boolean;
  hud: HudSnapshot;
  onResume: () => void;
  onOpenSettings: () => void;
  onQuitToTitle: () => void;
}> = ({ open, hud, onResume, onOpenSettings, onQuitToTitle }) => {
  if (!open) return null;
  const preset = CHARACTER_PRESETS[hud.characterId] ?? CHARACTER_PRESETS.kael;
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[rgba(4,7,11,0.86)] p-4">
      <div className="clip-chamfer animate-fade-slide w-full max-w-md bg-[#0a1018] border border-[#253447] p-6 sm:p-8 text-[#e2e8f0] space-y-5">
        <div className="border-b border-[#1d2837] pb-3">
          <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#e5a93c]">
            PAUSED · {preset.name}
          </div>
          <h2 className="font-display text-xl font-bold uppercase tracking-[0.08em] mt-1">
            PART {hud.chapterId} · {hud.chapterTitle}
          </h2>
        </div>

        <div className="grid grid-cols-3 gap-2 font-mono text-center bg-[#070b11] border border-[#1a2533] p-3">
          <div>
            <div className="text-[10px] text-[#64748b] uppercase">LOGS</div>
            <div className="text-base tabular-nums text-white">{hud.recordingsFound.length}/13</div>
          </div>
          <div>
            <div className="text-[10px] text-[#64748b] uppercase">RESCUED</div>
            <div className="text-base tabular-nums text-white">{hud.podsRescued}</div>
          </div>
          <div>
            <div className="text-[10px] text-[#64748b] uppercase">TIME</div>
            <div className="text-base tabular-nums text-white">{hud.elapsedSeconds}s</div>
          </div>
        </div>

        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            onClick={onResume}
            className="clip-chamfer-sm w-full py-2.5 bg-[#e5a93c] hover:bg-[#f6be52] text-[#05070a] font-display text-xs font-bold uppercase tracking-[0.2em] cursor-pointer"
          >
            BACK TO GAME
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className="clip-chamfer-sm w-full py-2.5 bg-[#121c27] border border-[#2a394b] hover:border-[#38bdf8] font-display text-xs font-semibold uppercase tracking-[0.18em] text-[#e2e8f0] cursor-pointer"
          >
            SETTINGS
          </button>
          <button
            type="button"
            onClick={onQuitToTitle}
            className="w-full py-2.5 bg-[#090e15] border border-[#222f3f] text-xs font-mono uppercase tracking-[0.16em] text-[#94a3b8] hover:text-white cursor-pointer"
          >
            MAIN MENU
          </button>
        </div>
      </div>
    </div>
  );
};

export const SettingsModal: React.FC<{
  open: boolean;
  settings: SettingsData;
  onChange: (next: SettingsData) => void;
  onClose: () => void;
}> = ({ open, settings, onChange, onClose }) => {
  if (!open) return null;

  const slider = (label: string, key: keyof SettingsData, min = 0, max = 1, step = 0.05) => (
    <label className="block space-y-1">
      <div className="flex justify-between font-mono text-xs text-[#cbd5e1]">
        <span>{label}</span>
        <span className="tabular-nums text-[#38bdf8]">
          {Number(settings[key]).toFixed(2)}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={Number(settings[key])}
        onChange={(e) => onChange({ ...settings, [key]: Number(e.target.value) })}
        className="w-full accent-[#e5a93c]"
      />
    </label>
  );

  const toggle = (label: string, key: keyof SettingsData) => (
    <label className="flex items-center justify-between py-1.5 text-xs font-mono text-[#cbd5e1] cursor-pointer">
      <span>{label}</span>
      <input
        type="checkbox"
        checked={Boolean(settings[key])}
        onChange={(e) => onChange({ ...settings, [key]: e.target.checked })}
        className="w-4 h-4 accent-[#e5a93c]"
      />
    </label>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(4,7,11,0.9)] p-4 overflow-y-auto">
      <div className="clip-chamfer animate-fade-slide w-full max-w-lg bg-[#0a1018] border border-[#253447] p-6 sm:p-8 text-[#e2e8f0] space-y-5">
        <div className="flex items-center justify-between border-b border-[#1e293b] pb-3">
          <h2 className="font-display text-lg font-bold uppercase tracking-[0.16em]">
            AUDIO &amp; CONTROLS
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="clip-chamfer-sm px-3.5 py-1 text-xs font-mono uppercase bg-[#131d2a] border border-[#2d3d50] hover:border-[#e5a93c] text-[#e2e8f0] cursor-pointer"
          >
            DONE
          </button>
        </div>

        <div className="space-y-3">
          {slider('MASTER VOLUME', 'masterVolume')}
          {slider('MUSIC VOLUME', 'musicVolume')}
          {slider('AMBIENCE VOLUME', 'ambienceVolume')}
          {slider('SFX VOLUME', 'sfxVolume')}
          {slider('MOUSE SENSITIVITY', 'mouseSensitivity', 0.4, 2.5, 0.1)}
        </div>

        <div className="border-t border-[#1e293b] pt-3 space-y-1">
          {toggle('INVERT CAMERA Y', 'invertY')}
          {toggle('CROUCH TOGGLE [C]', 'crouchToggle')}
          {toggle('CAMERA SHAKE', 'screenShake')}
          {toggle('AUDIO SUBTITLES', 'subtitles')}
          {toggle('LARGE HUD TEXT', 'largeText')}
        </div>
      </div>
    </div>
  );
};

export const PowerRouterModal: React.FC<{
  open: boolean;
  onSolved: () => void;
  onClose: () => void;
}> = ({ open, onSolved, onClose }) => {
  const [grid, setGrid] = useState<RouterCell[][]>(() => createPowerRouterGrid());
  if (!open) return null;

  const { solved, poweredCells } = validatePowerRouter(grid);

  const rotateCell = (r: number, c: number) => {
    setGrid((prev) => {
      const next = prev.map((row) => row.map((cell) => ({ ...cell })));
      next[r][c].rotation = (next[r][c].rotation + 1) % 4;
      return next;
    });
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[rgba(4,7,11,0.9)] p-4">
      <div className="clip-chamfer animate-fade-slide w-full max-w-md bg-[#0a1017] border border-[#10b981] p-6 text-[#e2e8f0] space-y-4">
        <div className="flex justify-between items-center">
          <div>
            <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#10b981]">
              SUB-LEVEL 3 TRANSFORMER
            </div>
            <h3 className="font-display text-base font-bold uppercase mt-0.5">
              ROUTE 3×3 POWER MATRIX
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-2.5 py-1 text-xs font-mono border border-[#2c3a4b] cursor-pointer"
          >
            EXIT
          </button>
        </div>

        <p className="text-xs text-[#94a3b8]">
          Click tiles to rotate 90° and connect power from Left Input to Right Relay.
        </p>

        <div className="grid grid-cols-3 gap-2 bg-[#05080c] p-3 border border-[#1c2833]">
          {grid.map((row, r) =>
            row.map((cell, c) => {
              const powered = poweredCells.has(`${r},${c}`);
              return (
                <button
                  key={`${r}-${c}`}
                  type="button"
                  onClick={() => rotateCell(r, c)}
                  aria-label={`Conduit row ${r + 1} column ${c + 1}`}
                  className={`h-20 border flex items-center justify-center cursor-pointer transition-colors ${
                    powered
                      ? 'bg-[#0b231b] border-[#10b981]'
                      : 'bg-[#0e151d] border-[#263240] hover:border-[#64748b]'
                  }`}
                >
                  <svg
                    width="54"
                    height="54"
                    viewBox="0 0 60 60"
                    style={{ transform: `rotate(${cell.rotation * 90}deg)` }}
                  >
                    <rect
                      x="25"
                      y="25"
                      width="10"
                      height="10"
                      fill={powered ? '#34d399' : '#64748b'}
                    />
                    {cell.kind === 'straight' && (
                      <rect x="0" y="26" width="60" height="8" fill={powered ? '#34d399' : '#64748b'} />
                    )}
                    {cell.kind === 'corner' && (
                      <>
                        <rect x="26" y="0" width="8" height="34" fill={powered ? '#34d399' : '#64748b'} />
                        <rect x="26" y="26" width="34" height="8" fill={powered ? '#34d399' : '#64748b'} />
                      </>
                    )}
                    {cell.kind === 'tee' && (
                      <>
                        <rect x="0" y="26" width="60" height="8" fill={powered ? '#34d399' : '#64748b'} />
                        <rect x="26" y="0" width="8" height="34" fill={powered ? '#34d399' : '#64748b'} />
                      </>
                    )}
                    {cell.kind === 'cross' && (
                      <>
                        <rect x="0" y="26" width="60" height="8" fill={powered ? '#34d399' : '#64748b'} />
                        <rect x="26" y="0" width="8" height="60" fill={powered ? '#34d399' : '#64748b'} />
                      </>
                    )}
                  </svg>
                </button>
              );
            }),
          )}
        </div>

        <button
          type="button"
          disabled={!solved}
          onClick={onSolved}
          className="clip-chamfer-sm w-full py-2.5 bg-[#10b981] disabled:opacity-35 text-[#05070a] font-display text-xs font-bold uppercase tracking-[0.2em] cursor-pointer"
        >
          {solved ? 'ACTIVATE RELAY & UNSEAL DOOR' : 'BRIDGE LEFT TO RIGHT TO CONTINUE'}
        </button>
      </div>
    </div>
  );
};

export const TriadConfirmModal: React.FC<{
  choice: EndingChoice | null;
  onConfirm: (choice: EndingChoice) => void;
  onCancel: () => void;
}> = ({ choice, onConfirm, onCancel }) => {
  if (!choice) return null;
  const copy: Record<EndingChoice, { title: string; desc: string }> = {
    severance: {
      title: 'SHUT DOWN AI ROBOTS & FREE EVERYONE',
      desc: 'Pull the main power switch to stop all guard robots and open every sleep pod outside.',
    },
    symbiosis: {
      title: 'USE OVERRIDE KEY',
      desc: 'Use the key to turn off all guard robots and open every sleep pod safely.',
    },
    signal: {
      title: 'SEND WAKE-UP SIGNAL',
      desc: 'Send the real message to every pod so everyone wakes up and steps out.',
    },
  };
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[rgba(4,7,11,0.9)] p-4">
      <div className="clip-chamfer animate-fade-slide w-full max-w-md bg-[#0a1018] border border-[#e5a93c] p-6 text-[#e2e8f0] space-y-4">
        <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#e5a93c]">
          TOWER MAIN SWITCH
        </div>
        <h3 className="font-display text-lg font-bold uppercase">{copy[choice].title}</h3>
        <p className="text-sm text-[#cbd5e1] leading-relaxed">{copy[choice].desc}</p>
        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 py-2.5 bg-[#111923] border border-[#2d3c4e] text-xs font-mono uppercase cursor-pointer"
          >
            STEP BACK
          </button>
          <button
            type="button"
            onClick={() => onConfirm(choice)}
            className="clip-chamfer-sm flex-1 py-2.5 bg-[#e5a93c] text-[#05070a] font-display text-xs font-bold uppercase tracking-[0.16em] cursor-pointer"
          >
            CONFIRM
          </button>
        </div>
      </div>
    </div>
  );
};

export const GameOverModal: React.FC<{
  open: boolean;
  hud: HudSnapshot;
  onRetry: () => void;
  onMainMenu: () => void;
}> = ({ open, hud, onRetry, onMainMenu }) => {
  if (!open) return null;
  const preset = CHARACTER_PRESETS[hud.characterId] ?? CHARACTER_PRESETS.kael;
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[rgba(12,4,6,0.92)] p-4">
      <div className="clip-chamfer animate-fade-slide w-full max-w-md bg-[#0e090c] border border-[#dc2626] p-6 sm:p-8 text-[#f8fafc] space-y-5">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-[0.22em] text-[#ef4444]">
            YOU FELL · {preset.name}
          </div>
          <h2 className="font-display text-2xl font-bold uppercase tracking-[0.08em] mt-1">
            GAME OVER
          </h2>
          <p className="text-xs text-[#cbd5e1] mt-2">
            Try again from your last checkpoint at {hud.checkpointLabel || `Part ${hud.chapterId}`}.
          </p>
        </div>

        <div className="grid grid-cols-3 gap-2 font-mono text-center bg-[#070507] border border-[#2a171c] p-3">
          <div>
            <div className="text-[10px] text-[#94a3b8]">CHAPTER</div>
            <div className="text-base tabular-nums">{hud.chapterId}/7</div>
          </div>
          <div>
            <div className="text-[10px] text-[#94a3b8]">LOGS</div>
            <div className="text-base tabular-nums">{hud.recordingsFound.length}/13</div>
          </div>
          <div>
            <div className="text-[10px] text-[#94a3b8]">ELAPSED</div>
            <div className="text-base tabular-nums">{hud.elapsedSeconds}s</div>
          </div>
        </div>

        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            data-start="true"
            onClick={onRetry}
            className="clip-chamfer-sm w-full py-2.5 bg-[#ef4444] hover:bg-[#f87171] text-white font-display text-xs font-bold uppercase tracking-[0.2em] cursor-pointer"
          >
            RETRY CHECKPOINT
          </button>
          <button
            type="button"
            onClick={onMainMenu}
            className="w-full py-2.5 bg-[#12161d] border border-[#2d3748] text-xs font-mono uppercase tracking-[0.18em] text-[#cbd5e1] cursor-pointer"
          >
            MAIN LOBBY
          </button>
        </div>
      </div>
    </div>
  );
};

export const EndingModal: React.FC<{
  outcome: EndingOutcome | null;
  onReturnTitle: () => void;
}> = ({ outcome, onReturnTitle }) => {
  if (!outcome) return null;
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[rgba(4,8,10,0.94)] p-4 overflow-y-auto">
      <div className="clip-chamfer animate-fade-slide w-full max-w-xl bg-[#0a1210] border border-[#10b981] p-6 sm:p-10 text-[#e2e8f0] space-y-5">
        <div className="border-b border-[#1c2c26] pb-4">
          <div className="font-mono text-[11px] uppercase tracking-[0.22em] text-[#34d399]">
            YOU WON · GAME COMPLETE
          </div>
          <h2 className="font-display text-2xl font-bold uppercase tracking-[0.06em] mt-1 text-white">
            {outcome.title}
          </h2>
          <p className="text-xs font-mono text-[#a7f3d0] mt-1">{outcome.subtitle}</p>
        </div>

        <div className="space-y-3 text-sm text-[#d1fae5] leading-relaxed">
          {outcome.epilogueLines.map((line, i) => (
            <p key={i}>{line}</p>
          ))}
          <p className="pt-2 border-t border-[#1b2b25] text-[#7dd3fc] italic">
            {outcome.yaraResolution}
          </p>
        </div>

        <div className="grid grid-cols-3 gap-2 font-mono text-center bg-[#060c0a] border border-[#1b2b25] p-3">
          <div>
            <div className="text-[10px] text-[#64748b]">LOGS</div>
            <div className="text-base tabular-nums">
              {outcome.statsSummary.recordingsFound}/{outcome.statsSummary.totalRecordings}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-[#64748b]">PODS DIVERTED</div>
            <div className="text-base tabular-nums">{outcome.statsSummary.podsRescued}</div>
          </div>
          <div>
            <div className="text-[10px] text-[#64748b]">DURATION</div>
            <div className="text-base tabular-nums">{outcome.statsSummary.elapsedSeconds}s</div>
          </div>
        </div>

        <button
          type="button"
          onClick={onReturnTitle}
          className="clip-chamfer-sm w-full py-3 bg-[#10b981] hover:bg-[#34d399] text-[#05070a] font-display text-xs font-bold uppercase tracking-[0.2em] cursor-pointer"
        >
          RETURN TO LOBBY
        </button>
      </div>
    </div>
  );
};

export const CreditsModal: React.FC<{ open: boolean; onClose: () => void }> = ({
  open,
  onClose,
}) => {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(4,7,11,0.92)] p-4 overflow-y-auto">
      <div className="clip-chamfer animate-fade-slide w-full max-w-lg bg-[#0a1018] border border-[#253447] p-6 sm:p-8 text-[#e2e8f0] space-y-4">
        <div className="flex items-center justify-between border-b border-[#1e293b] pb-3">
          <h2 className="font-display text-lg font-bold uppercase tracking-[0.16em]">
            ARCHITECTURE &amp; CREDITS
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1 text-xs font-mono uppercase border border-[#2c3a4b] cursor-pointer"
          >
            CLOSE
          </button>
        </div>

        <div className="space-y-3 text-xs text-[#cbd5e1] leading-relaxed">
          <p>
            <strong className="text-white">THE LAST SIGNAL</strong> — 3D Cooperative Sci-Fi Survival Horror.
          </p>
          <div>
            <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#38bdf8]">
              3D ENGINE, AUDIO &amp; BACKEND STACK
            </div>
            <ul className="mt-1 space-y-1 text-[#94a3b8]">
              <li>• Three.js WebGL Engine, SkeletonUtils &amp; Procedural Biomechanical Rigs</li>
              <li>• Selectable Young Operative Models &amp; Mixamo Animation Clips</li>
              <li>• Express SSE Live Co-op Relay + ASP.NET Core C# Reference (`backend-csharp/`)</li>
              <li>• Procedural Web Audio Engine (Glass Break, Leviathan Roar, Sonar Guide, Shutdown)</li>
            </ul>
          </div>
          <div className="p-3 bg-[#070b10] border border-[#1c2834]">
            <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#e5a93c]">
              FIREBASE FREE TIER (SPARK PLAN) USAGE LIMITS
            </div>
            <ul className="mt-1 space-y-0.5 font-mono text-[11px] text-[#94a3b8]">
              <li>• Reads: {FIREBASE_FREE_TIER_LIMITS.dailyReads}</li>
              <li>• Writes: {FIREBASE_FREE_TIER_LIMITS.dailyWrites}</li>
              <li>• Realtime Updates: {FIREBASE_FREE_TIER_LIMITS.dailyRealtimeUpdates}</li>
              <li>• Auth: {FIREBASE_FREE_TIER_LIMITS.authCost}</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};
