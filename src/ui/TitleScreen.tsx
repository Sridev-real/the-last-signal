import React, { useEffect, useState } from 'react';
import { CHAPTERS } from '../game/chapters';
import { CHARACTER_LIST, CHARACTER_PRESETS } from '../game/rules';
import type { CharacterId, GamePhase, SaveSnapshot } from '../game/types';

interface TitleScreenProps {
  phase: GamePhase;
  save: SaveSnapshot | null;
  selectedCharacter: CharacterId;
  openingTime: number;
  openingDuration: number;
  standbyExited: boolean;
  onSelectCharacter: (id: CharacterId) => void;
  onSkipOpening: () => void;
  onReplayOpening: () => void;
  onNewGame: (chapterId?: number) => void;
  onContinue: () => void;
  onOpenMultiplayer: () => void;
  onOpenSettings: () => void;
  onOpenCredits: () => void;
  onExitToStandby: () => void;
  onWakeFromStandby: () => void;
}

const CUTSCENE_CAPTIONS = [
  { atSec: 0, text: 'Year 2189. An AI machine locked people inside sleep pods.' },
  { atSec: 5.2, text: 'Guard robots patrol every hall and dark street outside.' },
  { atSec: 10.4, text: 'Wake up. Break the glass. Shut down the AI tower.' },
];

export const TitleScreen: React.FC<TitleScreenProps> = ({
  phase,
  save,
  selectedCharacter,
  openingTime,
  openingDuration,
  standbyExited,
  onSelectCharacter,
  onSkipOpening,
  onReplayOpening,
  onNewGame,
  onContinue,
  onOpenMultiplayer,
  onOpenSettings,
  onOpenCredits,
  onExitToStandby,
  onWakeFromStandby,
}) => {
  const [chapterPickerOpen, setChapterPickerOpen] = useState(false);

  useEffect(() => {
    if (phase === 'opening') {
      const onKey = (e: KeyboardEvent) => {
        if (e.code === 'Space' || e.code === 'Escape') {
          e.preventDefault();
          onSkipOpening();
        }
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }

    if (phase !== 'title' || standbyExited || chapterPickerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Enter') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'BUTTON' || tag === 'TEXTAREA') return;
        e.preventDefault();
        onNewGame(1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, standbyExited, chapterPickerOpen, onSkipOpening, onNewGame]);

  if (standbyExited) {
    return (
      <div className="fixed inset-0 z-30 flex flex-col items-center justify-center bg-[#05070a] text-[#e2e8f0] p-6">
        <p className="font-mono text-xs tracking-[0.22em] uppercase text-[#64748b] mb-3">
          GAME PAUSED · OFFLINE
        </p>
        <p className="text-sm text-[#94a3b8] mb-6 text-center max-w-md">
          Ready whenever you want to return.
        </p>
        <button
          type="button"
          onClick={onWakeFromStandby}
          className="clip-chamfer-sm px-6 py-2.5 bg-[#e5a93c] text-[#05070a] text-xs font-display font-bold tracking-[0.2em] uppercase cursor-pointer"
        >
          BACK TO MENU
        </button>
      </div>
    );
  }

  // Live 3D animated video cutscene (continuous camera fly-through, no static image skipping)
  if (phase === 'opening') {
    const activeCaption =
      [...CUTSCENE_CAPTIONS].reverse().find((c) => openingTime >= c.atSec)?.text ??
      CUTSCENE_CAPTIONS[0].text;
    const pct = Math.max(0, Math.min(100, (openingTime / Math.max(1, openingDuration)) * 100));

    return (
      <div
        data-testid="video-opening-overlay"
        className="fixed inset-0 z-20 pointer-events-none flex flex-col justify-between"
      >
        {/* Top cinematic black bar */}
        <div className="w-full h-14 sm:h-16 bg-black flex items-center justify-between px-6 sm:px-10">
          <div className="flex items-center gap-2.5">
            <span className="h-2 w-2 rounded-full bg-[#ef4444]" />
            <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#cbd5e1]">
              STORY INTRO · YEAR 2189
            </span>
          </div>

          <button
            type="button"
            data-testid="skip-intro-btn"
            onClick={onSkipOpening}
            className="pointer-events-auto clip-chamfer-sm px-4 py-1.5 bg-[#121923] border border-[#2d3b4e] hover:border-[#e5a93c] font-mono text-[11px] uppercase tracking-[0.16em] text-[#e2e8f0] cursor-pointer"
          >
            SKIP [SPACE]
          </button>
        </div>

        {/* Bottom cinematic black bar + simple 1-line subtitle */}
        <div className="w-full bg-black px-6 sm:px-10 pt-3 pb-4 flex flex-col items-center gap-2.5">
          <p
            data-testid="opening-subtitle"
            className="text-center text-sm sm:text-base font-medium text-white tracking-wide"
          >
            {activeCaption}
          </p>
          <div className="w-full max-w-md h-0.5 bg-[#1e293b] overflow-hidden">
            <div className="h-full bg-[#e5a93c]" style={{ width: `${pct}%` }} />
          </div>
        </div>
      </div>
    );
  }

  if (phase !== 'title') return null;

  const activePreset = CHARACTER_PRESETS[selectedCharacter];
  const hasSavedProgress = Boolean(
    save &&
      (save.chapterId > 1 ||
        save.checkpointId !== 'ch1_cp1' ||
        Object.keys(save.puzzleFlags).length > 0),
  );

  return (
    <div className="fixed inset-0 z-20 pointer-events-none flex flex-col justify-between p-5 sm:p-8 md:p-11 bg-[linear-gradient(90deg,rgba(4,7,11,0.92)_0%,rgba(4,7,11,0.58)_38%,rgba(4,7,11,0.18)_70%,rgba(4,7,11,0.72)_100%)]">
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="h-2.5 w-2.5 bg-[#e5a93c] rotate-45 inline-block" />
          <span className="font-mono text-[11px] tracking-[0.22em] uppercase text-[#cbd5e1]">
            THE LAST SIGNAL · SURVIVAL GAME
          </span>
        </div>

        <button
          type="button"
          onClick={onReplayOpening}
          className="pointer-events-auto clip-chamfer-sm px-3.5 py-1.5 bg-[#0c121b] border border-[#283648] hover:border-[#38bdf8] font-mono text-[11px] uppercase tracking-[0.16em] text-[#cbd5e1] cursor-pointer"
        >
          WATCH STORY
        </button>
      </div>

      {/* Main Split: Left Menu + Right Hero Select */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 my-auto">
        <div className="max-w-sm pointer-events-auto space-y-5 animate-fade-slide">
          <div>
            <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-[0.08em] uppercase text-white leading-none">
              THE LAST SIGNAL
            </h1>
            <p className="mt-2.5 text-sm text-[#94a3b8] leading-snug">
              Escape the lab pod, survive the robots, and shut down the AI tower.
            </p>
          </div>

          <nav aria-label="Main Menu" className="flex flex-col gap-2">
            <button
              type="button"
              data-start="true"
              onClick={() => onNewGame(1)}
              className="clip-chamfer px-5 py-3.5 bg-[#e5a93c] hover:bg-[#f7bd52] text-[#05070a] text-left flex items-center justify-between font-display text-sm font-bold tracking-[0.18em] uppercase transition-transform active:scale-[0.99] cursor-pointer"
            >
              <span>PLAY NOW</span>
              <span className="font-mono text-xs">PART 1</span>
            </button>

            {hasSavedProgress && (
              <button
                type="button"
                onClick={onContinue}
                className="clip-chamfer-sm px-5 py-2.5 bg-[#111924] border border-[#38bdf8] hover:bg-[#162232] text-white text-left flex items-center justify-between font-display text-xs font-semibold tracking-[0.16em] uppercase cursor-pointer"
              >
                <span>CONTINUE</span>
                <span className="font-mono text-[#38bdf8]">PART {save?.chapterId ?? 1}</span>
              </button>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setChapterPickerOpen((v) => !v)}
                className="clip-chamfer-sm px-4 py-2.5 bg-[#0d141d] border border-[#273547] hover:border-[#e5a93c] text-left font-display text-xs font-semibold tracking-[0.14em] uppercase text-[#e2e8f0] cursor-pointer"
              >
                LEVELS (1–7)
              </button>
              <button
                type="button"
                onClick={onOpenMultiplayer}
                className="clip-chamfer-sm px-4 py-2.5 bg-[#0d141d] border border-[#273547] hover:border-[#38bdf8] text-left font-display text-xs font-semibold tracking-[0.14em] uppercase text-[#38bdf8] cursor-pointer"
              >
                2P CO-OP
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-1">
              <button
                type="button"
                onClick={onOpenSettings}
                className="px-3 py-2 bg-[#0a0f16] border border-[#1d2836] hover:border-[#94a3b8] font-mono text-[11px] uppercase tracking-[0.14em] text-[#cbd5e1] cursor-pointer"
              >
                SETTINGS
              </button>
              <button
                type="button"
                onClick={onOpenCredits}
                className="px-3 py-2 bg-[#0a0f16] border border-[#1d2836] hover:border-[#94a3b8] font-mono text-[11px] uppercase tracking-[0.14em] text-[#cbd5e1] cursor-pointer"
              >
                CREDITS
              </button>
              <button
                type="button"
                onClick={onExitToStandby}
                className="px-3 py-2 bg-[#0a0f16] border border-[#1d2836] hover:border-[#ef4444] font-mono text-[11px] uppercase tracking-[0.14em] text-[#94a3b8] hover:text-[#fca5a5] cursor-pointer"
              >
                EXIT
              </button>
            </div>
          </nav>

          {chapterPickerOpen && (
            <div className="clip-chamfer-sm bg-[#0b1119] border border-[#2a394c] p-3 space-y-1.5">
              <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#94a3b8]">
                PICK A LEVEL
              </div>
              <div className="grid grid-cols-1 gap-1 max-h-44 overflow-y-auto">
                {CHAPTERS.map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => {
                      setChapterPickerOpen(false);
                      onNewGame(ch.id);
                    }}
                    className="flex items-center justify-between px-3 py-1.5 bg-[#0f1722] hover:bg-[#1a2636] text-left text-xs text-[#e2e8f0] cursor-pointer"
                  >
                    <span className="font-semibold">
                      {ch.id}. {ch.title}
                    </span>
                    <span className="font-mono text-[10px] text-[#e5a93c]">PLAY</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right Side: Young Hero Picker */}
        <div className="pointer-events-auto w-full lg:w-[350px] space-y-3 animate-fade-slide">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#cbd5e1]">
              CHOOSE HERO
            </span>
            <span
              className="font-mono text-[11px] uppercase font-semibold"
              style={{ color: activePreset.accentHex }}
            >
              AGE {activePreset.age}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {CHARACTER_LIST.map((char) => {
              const active = char.id === selectedCharacter;
              return (
                <button
                  key={char.id}
                  type="button"
                  data-testid={`char-select-${char.id}`}
                  onClick={() => onSelectCharacter(char.id)}
                  className={`clip-chamfer-sm p-2.5 text-left transition-colors cursor-pointer border ${
                    active
                      ? 'bg-[#131d2a] border-[#e5a93c]'
                      : 'bg-[#090e15] border-[#212d3c] hover:border-[#4b5f78]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className="inline-block w-2.5 h-2.5"
                      style={{ backgroundColor: char.accentHex }}
                    />
                    <span className="font-mono text-[10px] text-[#94a3b8]">{char.age}</span>
                  </div>
                  <div className="font-display text-xs font-bold uppercase text-white mt-2 truncate">
                    {char.name.split(' ')[0]}
                  </div>
                  <div className="font-mono text-[9px] text-[#94a3b8] truncate">
                    {char.perkTitle}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="clip-chamfer-sm bg-[#090e15] border border-[#223042] p-3.5 space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-display text-sm font-bold uppercase text-white">
                {activePreset.name}
              </span>
              <span
                className="font-mono text-[10px] uppercase"
                style={{ color: activePreset.accentHex }}
              >
                {activePreset.perkTitle}
              </span>
            </div>
            <p className="text-xs text-[#94a3b8]">{activePreset.perkDesc}</p>
          </div>
        </div>
      </div>

      {/* Bottom Controls Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 font-mono text-[11px] tracking-[0.12em] text-[#64748b]">
        <span>WASD Move · Mouse Look · Shift Run · C Sneak · E Use · H Guide</span>
        <span>1P SOLO OR 2P CO-OP</span>
      </div>
    </div>
  );
};
