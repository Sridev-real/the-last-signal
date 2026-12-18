import React, { useEffect, useState } from 'react';
import { CHARACTER_PRESETS, computeCompassBearingDeg } from '../game/rules';
import type { HudSnapshot } from '../game/types';

interface GameHUDProps {
  hud: HudSnapshot;
  muted: boolean;
  largeText: boolean;
  subtitlesEnabled: boolean;
  onToggleMute: () => void;
  onTogglePause: () => void;
  onToggleLamp: () => void;
  onSwitchRole: () => void;
  onToggleHint: () => void;
}

const COMPASS_POINTS: Array<{ deg: number; label: string }> = [
  { deg: 0, label: 'N' },
  { deg: 45, label: 'NE' },
  { deg: 90, label: 'E' },
  { deg: 135, label: 'SE' },
  { deg: 180, label: 'S' },
  { deg: -135, label: 'SW' },
  { deg: -90, label: 'W' },
  { deg: -45, label: 'NW' },
];

export const GameHUD: React.FC<GameHUDProps> = ({
  hud,
  muted,
  largeText,
  subtitlesEnabled,
  onToggleMute,
  onTogglePause,
  onToggleLamp,
  onSwitchRole,
  onToggleHint,
}) => {
  const [ghostHealth, setGhostHealth] = useState(hud.arinHealth);

  useEffect(() => {
    if (hud.arinHealth >= ghostHealth) {
      setGhostHealth(hud.arinHealth);
      return;
    }
    const timer = window.setTimeout(() => setGhostHealth(hud.arinHealth), 380);
    return () => window.clearTimeout(timer);
  }, [hud.arinHealth, ghostHealth]);

  // Liberation Finale Banner (while Control Tower shuts down AI robots & captive humans walk out)
  if (hud.phase === 'liberation') {
    return (
      <div className="fixed inset-0 z-20 pointer-events-none select-none flex flex-col justify-between p-6 md:p-10">
        <div className="mx-auto max-w-2xl w-full clip-chamfer bg-[#09120e] border border-[#10b981] px-6 py-4 text-center animate-fade-slide">
          <div className="font-mono text-xs uppercase tracking-[0.22em] text-[#34d399]">
            TOWER POWER OFF
          </div>
          <h2 className="font-display text-xl md:text-2xl font-bold tracking-[0.08em] uppercase text-white mt-1">
            ALL ROBOTS STOPPED · PEOPLE FREE
          </h2>
          <div className="h-1.5 bg-[#12261e] mt-3 overflow-hidden">
            <div
              className="h-full bg-[#10b981]"
              style={{ width: `${Math.round(hud.liberationProgress * 100)}%` }}
            />
          </div>
        </div>
        <div className="mx-auto font-mono text-xs tracking-[0.16em] uppercase text-[#d1fae5] bg-[#070d0a] px-4 py-1.5 border border-[#10b981]">
          PODS OPENING… EVERYONE WALKING OUT
        </div>
      </div>
    );
  }

  if (hud.phase !== 'playing') return null;

  const isCritical = hud.arinHealth <= 35 || hud.highestEnemyAwareness > 0.65;
  const preset = CHARACTER_PRESETS[hud.characterId] ?? CHARACTER_PRESETS.kael;

  // Compute objective relative bearing (-180..180 deg) for Top Tactical Compass
  const targetBearingDeg = hud.objectiveTarget
    ? computeCompassBearingDeg(
        hud.arinPos.x,
        hud.arinPos.z,
        hud.objectiveTarget.worldX,
        hud.objectiveTarget.worldZ,
        hud.cameraYaw,
      )
    : null;

  const camDeg = (((-hud.cameraYaw * 180) / Math.PI) % 360 + 360) % 360;

  return (
    <div className="fixed inset-0 z-10 pointer-events-none select-none flex flex-col justify-between p-3 sm:p-5">
      {/* Peripheral Threat Vignette */}
      {isCritical && (
        <div
          className="fixed inset-0 pointer-events-none transition-opacity duration-300"
          style={{
            boxShadow:
              hud.arinHealth <= 35
                ? 'inset 0 0 110px rgba(220, 38, 38, 0.45)'
                : 'inset 0 0 85px rgba(245, 158, 11, 0.25)',
          }}
        />
      )}

      {/* Center Reticle */}
      <div
        className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none"
        aria-hidden="true"
      >
        <svg width="22" height="22" viewBox="0 0 22 22">
          <circle
            cx="11"
            cy="11"
            r="2.4"
            fill="none"
            stroke={hud.activeRole === 'mote' ? '#38bdf8' : preset.accentHex}
            strokeOpacity="0.72"
            strokeWidth="1.2"
          />
          <circle
            cx="11"
            cy="11"
            r="0.9"
            fill={hud.activeRole === 'mote' ? '#38bdf8' : '#f8fafc'}
          />
        </svg>
      </div>

      {/* Live World-Space Floating 3D Waypoint Marker (Zero confusing text walls) */}
      {hud.objectiveTarget && (
        <div
          data-testid="floating-waypoint"
          className="fixed pointer-events-none -translate-x-1/2 -translate-y-1/2 flex flex-col items-center gap-1"
          style={{
            left: `${hud.objectiveTarget.screenX * 100}%`,
            top: `${hud.objectiveTarget.screenY * 100}%`,
          }}
        >
          <div
            className="flex items-center gap-1.5 px-2.5 py-0.5 bg-[#080d14] border text-[10px] font-mono uppercase tracking-[0.14em]"
            style={{
              borderColor: hud.objectiveTarget.requiresSwitchToMote
                ? '#38bdf8'
                : hud.hintActive
                  ? '#22d3ee'
                  : '#e5a93c',
              color: '#f8fafc',
            }}
          >
            <span
              className="w-2 h-2 rotate-45 inline-block"
              style={{
                backgroundColor: hud.objectiveTarget.requiresSwitchToMote
                  ? '#38bdf8'
                  : hud.hintActive
                    ? '#22d3ee'
                    : '#e5a93c',
              }}
            />
            <span>
              {hud.objectiveTarget.requiresSwitchToMote
                ? 'TAB → MOTE'
                : hud.objectiveTarget.actionHint}
            </span>
            <span className="tabular-nums text-[#94a3b8]">
              {hud.objectiveTarget.distanceMeters}m
            </span>
          </div>
          {!hud.objectiveTarget.onScreen && (
            <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-[#e5a93c] bg-[#080d14] px-1.5">
              LOOK HERE
            </span>
          )}
        </div>
      )}

      {/* TOP ROW: Radar + Telemetry (Left) | Compass Tape (Center) | Objective & Quick Controls (Right) */}
      <div className="flex items-start justify-between gap-3">
        {/* Top-Left: Live Tactical Minimap Radar + Character Vitals */}
        <div className="flex items-start gap-2.5">
          {/* Minimap Radar */}
          <div className="hidden sm:block clip-chamfer-sm bg-[#080d14] border border-[#223042] p-1.5">
            <svg width="78" height="78" viewBox="-40 -40 80 80" aria-label="Tactical Radar">
              <circle cx="0" cy="0" r="36" fill="#05080d" stroke="#1e293b" strokeWidth="1.2" />
              <circle cx="0" cy="0" r="22" fill="none" stroke="#17212e" strokeWidth="0.8" />
              <line x1="-36" y1="0" x2="36" y2="0" stroke="#151f2b" strokeWidth="0.7" />
              <line x1="0" y1="-36" x2="0" y2="36" stroke="#151f2b" strokeWidth="0.7" />

              {/* Objective Blip rotated relative to camera view */}
              {hud.objectiveTarget &&
                (() => {
                  const dx = hud.objectiveTarget.worldX - hud.arinPos.x;
                  const dz = hud.objectiveTarget.worldZ - hud.arinPos.z;
                  const cos = Math.cos(hud.cameraYaw);
                  const sin = Math.sin(hud.cameraYaw);
                  const rx = Math.max(-32, Math.min(32, (dx * cos - dz * sin) * 1.1));
                  const ry = Math.max(-32, Math.min(32, (dx * sin + dz * cos) * 1.1));
                  return (
                    <rect
                      x={rx - 3}
                      y={ry - 3}
                      width="6"
                      height="6"
                      transform={`rotate(45 ${rx} ${ry})`}
                      fill="#22d3ee"
                    />
                  );
                })()}

              {/* Enemy Threat Blips */}
              {hud.radarEnemies.map((e, i) => {
                const cos = Math.cos(hud.cameraYaw);
                const sin = Math.sin(hud.cameraYaw);
                const rx = (e.dx * cos - e.dz * sin) * 1.1;
                const ry = (e.dx * sin + e.dz * cos) * 1.1;
                if (Math.hypot(rx, ry) > 34) return null;
                return (
                  <circle
                    key={i}
                    cx={rx}
                    cy={ry}
                    r={e.type === 'carrier' ? 4.2 : 2.6}
                    fill={e.state === 'chase' ? '#ef4444' : '#f59e0b'}
                  />
                );
              })}

              {/* Center Player Arrow */}
              <polygon points="0,-6 4,4 0,2 -4,4" fill="#f8fafc" />
            </svg>
          </div>

          {/* Character Telemetry */}
          <div className="clip-chamfer-sm bg-[#080d14] border border-[#223042] px-3.5 py-2 min-w-[205px]">
            <div className="flex items-center justify-between gap-3 font-mono text-[10px] uppercase tracking-[0.16em] text-[#94a3b8]">
              <span style={{ color: preset.accentHex }}>
                {preset.name.split(' ')[0]} · CH.{hud.chapterId}
              </span>
              <span className="tabular-nums text-white font-semibold">
                {Math.round(hud.arinHealth)} HP
              </span>
            </div>

            <div className="relative h-1.5 bg-[#151e29] mt-1.5 overflow-hidden">
              <div
                className="absolute inset-y-0 left-0 bg-[#ef4444] transition-all duration-300"
                style={{ width: `${Math.max(0, Math.min(100, ghostHealth))}%` }}
              />
              <div
                className="absolute inset-y-0 left-0 bg-[#f8fafc]"
                style={{ width: `${Math.max(0, Math.min(100, hud.arinHealth))}%` }}
              />
            </div>

            <div className="flex items-center justify-between gap-3 mt-1.5 font-mono text-[10px] tracking-[0.14em] text-[#94a3b8] tabular-nums">
              <span>
                {hud.activeRole === 'mote'
                  ? `DRONE POWER ${hud.moteBattery}%`
                  : `STAMINA ${Math.round(hud.arinStamina)}%`}
              </span>
              <span className={hud.lampActive ? 'text-[#38bdf8]' : 'text-[#64748b]'}>
                {hud.arinHiding
                  ? 'HIDDEN'
                  : hud.arinCrouching
                    ? 'SNEAK'
                    : hud.lampActive
                      ? 'LIGHT ON'
                      : 'READY'}
              </span>
            </div>
          </div>
        </div>

        {/* Top-Center: Tactical Compass Tape (BGMI / Once Human style) */}
        <div className="hidden md:flex flex-col items-center gap-1">
          <div className="relative w-72 h-7 bg-[#080d14] border border-[#223042] overflow-hidden flex items-center justify-center">
            <div className="absolute top-0 bottom-0 left-1/2 w-[1px] bg-[#e5a93c]" />
            {COMPASS_POINTS.map((cp) => {
              let diff = cp.deg - camDeg;
              while (diff > 180) diff -= 360;
              while (diff < -180) diff += 360;
              if (Math.abs(diff) > 75) return null;
              return (
                <span
                  key={cp.label}
                  className="absolute font-mono text-[10px] font-semibold text-[#94a3b8]"
                  style={{ left: `${50 + (diff / 75) * 46}%`, transform: 'translateX(-50%)' }}
                >
                  {cp.label}
                </span>
              );
            })}
            {targetBearingDeg !== null && (
              <span
                className="absolute top-0.5 w-2.5 h-2.5 rotate-45 bg-[#22d3ee]"
                style={{
                  left: `${50 + Math.max(-46, Math.min(46, (-targetBearingDeg / 75) * 46))}%`,
                  transform: 'translateX(-50%) rotate(45deg)',
                }}
                title="Active Objective Direction"
              />
            )}
          </div>
          <span className="font-mono text-[9px] tracking-[0.18em] uppercase text-[#64748b]">
            {hud.chapterTitle} · {hud.checkpointLabel}
          </span>
        </div>

        {/* Top-Right: Concise Mission Card + Utility Controls */}
        <div className="flex flex-col items-end gap-2">
          <div className="flex items-center gap-1.5 pointer-events-auto">
            <button
              type="button"
              tabIndex={-1}
              data-testid="hint-toggle-btn"
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleHint();
              }}
              className={`px-2.5 py-1.5 font-mono text-[10px] tracking-[0.14em] uppercase border cursor-pointer ${
                hud.hintActive
                  ? 'bg-[#0e2833] border-[#22d3ee] text-[#67e8f9]'
                  : 'bg-[#080d14] border-[#223042] text-[#cbd5e1] hover:border-[#22d3ee]'
              }`}
              aria-label="Toggle Visual Navigation Hint H"
            >
              [H] GUIDE
            </button>
            {hud.playMode === 'solo' && hud.moteActive && (
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onSwitchRole();
                }}
                className="px-2.5 py-1.5 bg-[#080d14] border border-[#223042] hover:border-[#38bdf8] font-mono text-[10px] tracking-[0.14em] uppercase text-[#38bdf8] cursor-pointer"
              >
                [TAB] {hud.activeRole === 'arin' ? 'DRONE' : 'HERO'}
              </button>
            )}
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleLamp();
              }}
              className="px-2.5 py-1.5 bg-[#080d14] border border-[#223042] hover:border-[#38bdf8] font-mono text-[10px] tracking-[0.14em] uppercase text-[#cbd5e1] cursor-pointer"
            >
              [F] LAMP
            </button>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleMute();
              }}
              className="px-2.5 py-1.5 bg-[#080d14] border border-[#223042] hover:border-[#38bdf8] font-mono text-[10px] tracking-[0.14em] uppercase text-[#cbd5e1] cursor-pointer"
            >
              {muted ? 'MUTED' : '[M] SFX'}
            </button>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onTogglePause();
              }}
              className="px-2.5 py-1.5 bg-[#080d14] border border-[#223042] hover:border-[#e5a93c] font-mono text-[10px] tracking-[0.14em] uppercase text-[#cbd5e1] cursor-pointer"
            >
              [P] PAUSE
            </button>
          </div>

          <div className="clip-chamfer-sm max-w-[270px] bg-[#080d14] border border-[#223042] px-3 py-2 text-right">
            <div className="font-mono text-[9px] uppercase tracking-[0.18em] text-[#e5a93c]">
              CURRENT TASK
            </div>
            <div
              data-testid="hud-objective"
              className={`${largeText ? 'text-sm' : 'text-xs'} text-[#f1f5f9] font-medium leading-snug mt-0.5`}
            >
              {hud.objectiveTarget?.label ?? hud.objectiveText}
            </div>
          </div>
        </div>
      </div>

      {/* BOTTOM CLUSTER: Timed Auto-Hint Banner, Interact Prompt, Subtitles & Action Dock */}
      <div className="flex flex-col items-center gap-2.5 mb-1">
        {hud.hintActive && hud.objectiveTarget && (
          <div
            data-testid="hint-guide-banner"
            className="clip-chamfer-sm bg-[#081a24] border border-[#22d3ee] px-4 py-1.5 font-mono text-[11px] tracking-[0.12em] uppercase text-[#a5f3fc]"
          >
            GUIDE ON · FOLLOW BLUE ARROWS ({hud.objectiveTarget.distanceMeters}M){' '}
            {hud.objectiveTarget.requiresSwitchToMote ? '· PRESS [TAB] FOR DRONE' : ''}
          </div>
        )}

        {hud.toastMessage && (
          <div className="bg-[#080d14] border border-[#334155] px-4 py-1.5 font-mono text-xs tracking-[0.12em] text-[#e2e8f0]">
            {hud.toastMessage}
          </div>
        )}

        {hud.activePrompt && (
          <div
            data-testid="interact-prompt"
            className="clip-chamfer-sm bg-[#0a1019] border border-[#e5a93c] px-5 py-2.5 min-w-[260px] text-center"
          >
            <div className="flex items-center justify-center gap-2.5">
              <span className="px-2 py-0.5 bg-[#e5a93c] text-[#05070a] font-mono text-xs font-bold">
                {hud.activePrompt.keyHint}
              </span>
              <span className={`${largeText ? 'text-base' : 'text-sm'} text-white font-semibold`}>
                {hud.activePrompt.label}
              </span>
            </div>
            {hud.activePrompt.blockedReason && (
              <div className="mt-1 font-mono text-[11px] uppercase tracking-[0.14em] text-[#38bdf8]">
                {hud.activePrompt.blockedReason}
              </div>
            )}
            {hud.activePrompt.progress > 0 && (
              <div className="h-1 bg-[#1e293b] mt-2">
                <div
                  className="h-full bg-[#e5a93c]"
                  style={{ width: `${Math.round(hud.activePrompt.progress * 100)}%` }}
                />
              </div>
            )}
          </div>
        )}

        {subtitlesEnabled && hud.activeRecording && (
          <div className="max-w-xl w-full clip-chamfer-sm bg-[#070b11] border border-[#38bdf8] px-4 py-2.5 text-left">
            <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#38bdf8]">
              {hud.activeRecording.code} · {hud.activeRecording.speaker}
            </div>
            <div className={`${largeText ? 'text-base' : 'text-sm'} text-[#e2e8f0] mt-1 space-y-0.5`}>
              {hud.activeRecording.lines.map((line, i) => (
                <p key={i}>{line}</p>
              ))}
            </div>
          </div>
        )}

        <div className="bg-[#070a10] border border-[#1a2432] px-3.5 py-1 font-mono text-[10px] tracking-[0.14em] text-[#94a3b8]">
          WASD Move · Mouse Look · Shift Run · C Sneak · E Use · F Light · H Guide
        </div>
        <span className="sr-only" data-testid="hud-coords">
          ARIN ({hud.arinPos.x.toFixed(1)}, {hud.arinPos.z.toFixed(1)}) · ANIM:{' '}
          {hud.arinAnim.toUpperCase()}
        </span>
      </div>
    </div>
  );
};
