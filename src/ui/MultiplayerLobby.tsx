import React, { useState } from 'react';
import type { User } from 'firebase/auth';
import { normalizeRoomCode } from '../game/rules';
import type { CoopBackendKind, MultiplayerRoomState, PlayerRole } from '../game/types';
import {
  FIREBASE_FREE_TIER_LIMITS,
  signInWithGoogle,
  signOutFirebase,
} from '../networking/FirebaseClient';
import { getRelayBaseUrl, hasConfiguredRelayUrl } from '../networking/MultiplayerService';

interface MultiplayerLobbyProps {
  open: boolean;
  room: MultiplayerRoomState | null;
  firebaseUser: User | null;
  onClose: () => void;
  onCreateRoom: (
    backend: CoopBackendKind,
    name: string,
    role: PlayerRole,
    chapterId: number,
  ) => Promise<void>;
  onJoinRoom: (backend: CoopBackendKind, code: string, name: string) => Promise<void>;
  onSwapRoles: () => Promise<void>;
  onLaunchMission: (chapterId: number) => Promise<void>;
  onLeaveRoom: () => Promise<void>;
}

export const MultiplayerLobby: React.FC<MultiplayerLobbyProps> = ({
  open,
  room,
  firebaseUser,
  onClose,
  onCreateRoom,
  onJoinRoom,
  onSwapRoles,
  onLaunchMission,
  onLeaveRoom,
}) => {
  const relayConfigured = import.meta.env.DEV || hasConfiguredRelayUrl();
  const [backend, setBackend] = useState<CoopBackendKind>(relayConfigured ? 'relay' : 'firebase');
  const [displayName, setDisplayName] = useState('Kael_Op');
  const [preferredRole, setPreferredRole] = useState<PlayerRole>('arin');
  const [joinCode, setJoinCode] = useState('');
  const [chapterId, setChapterId] = useState(1);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const handleGoogleLogin = async () => {
    setErrorMsg(null);
    setBusy(true);
    try {
      const user = await signInWithGoogle();
      if (user.displayName) setDisplayName(user.displayName.slice(0, 32));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Google Sign-In failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async () => {
    setErrorMsg(null);
    setBusy(true);
    try {
      await onCreateRoom(backend, displayName, preferredRole, chapterId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create room.');
    } finally {
      setBusy(false);
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setBusy(true);
    try {
      await onJoinRoom(backend, joinCode, displayName);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to join room.');
    } finally {
      setBusy(false);
    }
  };

  const copyCode = async () => {
    if (!room) return;
    try {
      await navigator.clipboard.writeText(room.roomId);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback omitted safely
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[rgba(4,7,11,0.9)] p-4 overflow-y-auto">
      <div className="clip-chamfer animate-fade-slide w-full max-w-2xl bg-[#0a1018] border border-[#253447] p-6 sm:p-8 text-[#e2e8f0] space-y-6">
        <div className="flex items-start justify-between border-b border-[#1e293b] pb-4">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#38bdf8]">
              2 PLAYER CO-OP MODE
            </p>
            <h2 className="font-display text-xl font-bold uppercase tracking-[0.08em] mt-1">
              PLAY WITH A FRIEND
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="clip-chamfer-sm px-3.5 py-1.5 text-xs font-mono uppercase tracking-[0.16em] text-[#cbd5e1] hover:text-white border border-[#2a394b] cursor-pointer"
          >
            CLOSE
          </button>
        </div>

        {/* Network Mode Selector */}
        {!room && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  setBackend('relay');
                  setErrorMsg(null);
                }}
                className={`p-3.5 text-left border cursor-pointer transition-colors ${
                  backend === 'relay'
                    ? 'bg-[#121e2b] border-[#38bdf8] text-white'
                    : 'bg-[#090e14] border-[#1e293b] text-[#94a3b8]'
                }`}
              >
                <div className="text-xs font-mono uppercase tracking-[0.18em] text-[#38bdf8]">
                  DIRECT SESSION CO-OP
                </div>
                <p className="text-xs mt-1 text-[#94a3b8]">
                  {hasConfiguredRelayUrl()
                    ? `Express SSE relay (${getRelayBaseUrl()}). No account required.`
                    : import.meta.env.DEV
                      ? 'Instant two-window / LAN link through Express SSE relay. No account required.'
                      : 'Requires VITE_RELAY_URL (Render/Railway relay). Use Firebase Cloud Co-op on static Vercel.'}
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setBackend('firebase');
                  setErrorMsg(null);
                }}
                className={`p-3.5 text-left border cursor-pointer transition-colors ${
                  backend === 'firebase'
                    ? 'bg-[#121e2b] border-[#e67e22] text-white'
                    : 'bg-[#090e14] border-[#1e293b] text-[#94a3b8]'
                }`}
              >
                <div className="text-xs font-mono uppercase tracking-[0.18em] text-[#e67e22]">
                  FIREBASE CLOUD CO-OP
                </div>
                <p className="text-xs mt-1 text-[#94a3b8]">
                  Google Sign-In + Cloud Firestore persistent rooms (Spark Free Tier).
                </p>
              </button>
            </div>

            {backend === 'firebase' && (
              <div className="p-4 bg-[#080d12] border border-[#22303e] space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-mono uppercase tracking-[0.16em] text-[#cbd5e1]">
                      {firebaseUser
                        ? `SIGNED IN: ${firebaseUser.displayName ?? firebaseUser.email ?? firebaseUser.uid}`
                        : 'GOOGLE AUTHENTICATION REQUIRED FOR CLOUD ROOMS'}
                    </div>
                  </div>
                  {firebaseUser ? (
                    <button
                      type="button"
                      onClick={() => void signOutFirebase()}
                      className="px-3 py-1.5 text-xs font-mono uppercase bg-[#18222e] border border-[#334155] text-[#cbd5e1] cursor-pointer"
                    >
                      SIGN OUT
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleGoogleLogin()}
                      className="px-4 py-1.5 text-xs font-mono uppercase bg-[#e67e22] text-[#05070a] font-semibold cursor-pointer"
                    >
                      SIGN IN WITH GOOGLE
                    </button>
                  )}
                </div>
                <p className="text-[11px] font-mono text-[#64748b]">
                  Spark Free Limits: {FIREBASE_FREE_TIER_LIMITS.dailyReads} ·{' '}
                  {FIREBASE_FREE_TIER_LIMITS.dailyWrites} · {FIREBASE_FREE_TIER_LIMITS.resetSchedule}
                </p>
              </div>
            )}

            {/* Player Identity */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1.5">
                <span className="block text-xs font-mono uppercase tracking-[0.16em] text-[#94a3b8]">
                  CALLSIGN
                </span>
                <input
                  type="text"
                  maxLength={32}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full px-3 py-2 bg-[#070b10] border border-[#263545] text-sm text-white focus:outline-none focus:border-[#38bdf8]"
                />
              </label>

              <div className="space-y-1.5">
                <span className="block text-xs font-mono uppercase tracking-[0.16em] text-[#94a3b8]">
                  PREFERRED ROLE (HOST)
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setPreferredRole('arin')}
                    className={`py-2 text-xs font-mono uppercase border cursor-pointer ${
                      preferredRole === 'arin'
                        ? 'bg-[#1a2634] border-[#e67e22] text-white'
                        : 'bg-[#070b10] border-[#1e293b] text-[#94a3b8]'
                    }`}
                  >
                    OPERATIVE (HUMAN)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreferredRole('mote')}
                    className={`py-2 text-xs font-mono uppercase border cursor-pointer ${
                      preferredRole === 'mote'
                        ? 'bg-[#1a2634] border-[#38bdf8] text-white'
                        : 'bg-[#070b10] border-[#1e293b] text-[#94a3b8]'
                    }`}
                  >
                    MOTE (DRONE)
                  </button>
                </div>
              </div>
            </div>

            {/* Create vs Join split */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div className="p-4 bg-[#080d13] border border-[#1e293b] space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono uppercase tracking-[0.16em] text-[#e2e8f0]">
                    HOST NEW SESSION
                  </span>
                  <select
                    aria-label="Starting Chapter"
                    value={chapterId}
                    onChange={(e) => setChapterId(Number(e.target.value))}
                    className="bg-[#0e151f] border border-[#293748] text-xs px-2 py-1 text-[#cbd5e1]"
                  >
                    {[1, 2, 3, 4, 5, 6, 7].map((c) => (
                      <option key={c} value={c}>
                        Chapter {c}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  disabled={busy || (backend === 'firebase' && !firebaseUser)}
                  onClick={() => void handleCreate()}
                  className="w-full py-2.5 bg-[#e67e22] hover:bg-[#f59e0b] disabled:opacity-45 text-[#05070a] text-xs font-bold uppercase tracking-[0.18em] cursor-pointer"
                >
                  CREATE ROOM
                </button>
              </div>

              <form onSubmit={(e) => void handleJoin(e)} className="p-4 bg-[#080d13] border border-[#1e293b] space-y-3">
                <label htmlFor="join-room-input" className="block text-xs font-mono uppercase tracking-[0.16em] text-[#e2e8f0]">
                  JOIN BY ROOM CODE
                </label>
                <div className="flex gap-2">
                  <input
                    id="join-room-input"
                    type="text"
                    placeholder="AB12CD"
                    maxLength={12}
                    value={joinCode}
                    onChange={(e) => setJoinCode(normalizeRoomCode(e.target.value))}
                    className="flex-1 px-3 py-2 bg-[#070b10] border border-[#263545] font-mono text-sm uppercase tracking-[0.2em] text-white focus:outline-none focus:border-[#38bdf8]"
                  />
                  <button
                    type="submit"
                    disabled={busy || joinCode.length < 4 || (backend === 'firebase' && !firebaseUser)}
                    className="px-4 py-2 bg-[#38bdf8] hover:bg-[#7dd3fc] disabled:opacity-45 text-[#05070a] text-xs font-bold uppercase tracking-[0.16em] cursor-pointer"
                  >
                    JOIN
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Active Room State */}
        {room && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4 p-4 bg-[#080e15] border border-[#29384a]">
              <div>
                <div className="text-[11px] font-mono uppercase tracking-[0.2em] text-[#94a3b8]">
                  ROOM CODE ({room.backend === 'firebase' ? 'CLOUD FIRESTORE' : 'DIRECT RELAY'})
                </div>
                <div className="text-2xl font-mono font-bold tracking-[0.28em] text-[#38bdf8] mt-0.5" data-testid="room-code-display">
                  {room.roomId}
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void copyCode()}
                  className="px-3 py-2 text-xs font-mono uppercase bg-[#121c27] border border-[#2d3e52] text-[#e2e8f0] cursor-pointer"
                >
                  {copied ? 'COPIED' : 'COPY CODE'}
                </button>
                {room.isHost && (
                  <button
                    type="button"
                    onClick={() => void onSwapRoles()}
                    className="px-3 py-2 text-xs font-mono uppercase bg-[#121c27] border border-[#2d3e52] text-[#e2e8f0] cursor-pointer"
                  >
                    SWAP ROLES
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-4 bg-[#080d12] border border-[#233040]">
                <div className="text-[11px] font-mono uppercase tracking-[0.18em] text-[#e67e22]">
                  HOST · {room.hostRole.toUpperCase()}
                </div>
                <div className="text-sm font-medium mt-1 text-white">
                  {room.hostName} {room.isHost ? '(You)' : ''}
                </div>
                <div className="text-xs font-mono text-[#34d399] mt-1">ONLINE · AUTHORITATIVE</div>
              </div>

              <div className="p-4 bg-[#080d12] border border-[#233040]">
                <div className="text-[11px] font-mono uppercase tracking-[0.18em] text-[#38bdf8]">
                  PARTNER · {room.guestRole.toUpperCase()}
                </div>
                <div className="text-sm font-medium mt-1 text-white">
                  {room.guestUid ? `${room.guestName} ${!room.isHost ? '(You)' : ''}` : 'Waiting for partner…'}
                </div>
                <div className={`text-xs font-mono mt-1 ${room.guestUid ? 'text-[#34d399]' : 'text-[#64748b]'}`}>
                  {room.guestUid ? 'CONNECTED' : 'OPEN SLOT'}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={() => void onLeaveRoom()}
                className="px-4 py-2.5 text-xs font-mono uppercase tracking-[0.16em] border border-[#334155] text-[#cbd5e1] hover:border-[#ef4444] cursor-pointer"
              >
                LEAVE ROOM
              </button>

              {room.isHost ? (
                <button
                  type="button"
                  data-testid="launch-coop-btn"
                  onClick={() => void onLaunchMission(room.chapterId)}
                  className="px-6 py-2.5 bg-[#e67e22] hover:bg-[#f59e0b] text-[#05070a] text-xs font-bold uppercase tracking-[0.18em] cursor-pointer"
                >
                  LAUNCH CO-OP · CHAPTER {room.chapterId}
                </button>
              ) : (
                <div className="text-xs font-mono uppercase tracking-[0.16em] text-[#94a3b8]">
                  Waiting for Host to launch mission…
                </div>
              )}
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="p-3 bg-[#1f1014] border border-[#ef4444] text-xs font-mono text-[#fecaca]">
            {errorMsg}
          </div>
        )}
      </div>
    </div>
  );
};
