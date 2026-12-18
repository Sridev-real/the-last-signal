import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { clampPlayerSync, isValidRoomCode, normalizeRoomCode, sanitizeDisplayName } from '../game/rules';
import type {
  CoopBackendKind,
  EnemySyncEntry,
  MultiplayerRoomState,
  PlayerRole,
  PlayerSyncState,
} from '../game/types';
import { getFirebaseClient, handleFirestoreError, OperationType } from './FirebaseClient';

const RELAY_BASE_URL = (import.meta.env.VITE_RELAY_URL ?? '').trim().replace(/\/+$/, '');

export function getRelayBaseUrl(): string {
  return RELAY_BASE_URL;
}

export function hasConfiguredRelayUrl(): boolean {
  return RELAY_BASE_URL.length > 0;
}

function relayUrl(path: string): string {
  return `${RELAY_BASE_URL}${path}`;
}

async function parseRelayError(res: Response, fallback: string): Promise<string> {
  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    if (err.error) return err.error;
  }
  if (res.status === 404 || res.status === 405) {
    return 'Direct Relay server is not running on this host. Use Firebase Cloud Co-op, or deploy server.ts (e.g. on Render) and set VITE_RELAY_URL in Vercel.';
  }
  return fallback;
}

export interface MultiplayerCallbacks {
  onRoomUpdated: (room: MultiplayerRoomState | null) => void;
  onRemotePlayerSync: (player: PlayerSyncState) => void;
  onRemoteEnemySync: (enemies: EnemySyncEntry[]) => void;
  onError: (message: string) => void;
}

function getLocalRelaySessionId(): string {
  const key = 'tls_relay_uid_v1';
  let existing = '';
  try {
    existing = window.sessionStorage.getItem(key) ?? '';
    if (!existing) {
      existing = `op_${Math.random().toString(36).slice(2, 10)}`;
      window.sessionStorage.setItem(key, existing);
    }
  } catch {
    existing = `op_${Math.random().toString(36).slice(2, 10)}`;
  }
  return existing;
}

export class MultiplayerService {
  private callbacks: MultiplayerCallbacks;
  private room: MultiplayerRoomState | null = null;
  private unsubRoom: Unsubscribe | null = null;
  private unsubPlayers: Unsubscribe | null = null;
  private unsubEnemies: Unsubscribe | null = null;
  private relaySource: EventSource | null = null;

  private lastPlayerPushMs = 0;
  private lastPushedPlayer: PlayerSyncState | null = null;
  private lastEnemyPushMs = 0;

  public constructor(callbacks: MultiplayerCallbacks) {
    this.callbacks = callbacks;
  }

  public getRoom(): MultiplayerRoomState | null {
    return this.room;
  }

  private clearListeners(): void {
    this.unsubRoom?.();
    this.unsubRoom = null;
    this.unsubPlayers?.();
    this.unsubPlayers = null;
    this.unsubEnemies?.();
    this.unsubEnemies = null;
    this.relaySource?.close();
    this.relaySource = null;
  }

  public async createRoom(
    backend: CoopBackendKind,
    displayName: string,
    preferredRole: PlayerRole,
    chapterId = 1,
  ): Promise<string> {
    this.clearListeners();
    const safeName = sanitizeDisplayName(displayName, 'Operative');

    if (backend === 'relay') {
      const uid = getLocalRelaySessionId();
      let res: Response;
      try {
        res = await fetch(relayUrl('/api/coop/rooms'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uid, name: safeName, role: preferredRole, chapterId }),
        });
      } catch {
        throw new Error('Could not reach Direct Relay server. Check VITE_RELAY_URL or switch to Firebase Cloud Co-op.');
      }
      if (!res.ok) {
        throw new Error(await parseRelayError(res, 'Failed to create Direct Session room.'));
      }
      const data = (await res.json().catch(() => null)) as { roomId?: string } | null;
      if (!data?.roomId) {
        throw new Error('Direct Relay server is not configured here. Set VITE_RELAY_URL or use Firebase Cloud Co-op.');
      }
      this.attachRelayStream(data.roomId, uid);
      return data.roomId;
    }

    // Firebase Firestore Cloud Room
    const { auth, db } = getFirebaseClient();
    const user = auth.currentUser;
    if (!user) {
      throw new Error('Sign in with Google before creating a Firebase Cloud Room.');
    }

    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let roomId = '';
    for (let i = 0; i < 6; i++) roomId += chars[Math.floor(Math.random() * chars.length)];

    const guestRole: PlayerRole = preferredRole === 'arin' ? 'mote' : 'arin';
    const roomPath = `rooms/${roomId}`;
    try {
      await setDoc(doc(db, 'users', user.uid), {
        uid: user.uid,
        displayName: safeName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }, { merge: true }).catch(() => {
        // Ignore if existing user doc already created with createdAt
        return updateDoc(doc(db, 'users', user.uid), {
          displayName: safeName,
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);
      });

      await setDoc(doc(db, 'rooms', roomId), {
        roomId,
        hostUid: user.uid,
        hostName: safeName,
        hostRole: preferredRole,
        guestUid: '',
        guestName: '',
        guestRole,
        status: 'lobby',
        chapterId: Math.max(1, Math.min(7, chapterId)),
        checkpointId: `ch${chapterId}_cp1`,
        completedFlags: [],
        keysCollected: [],
        recordingsFound: [],
        podsRescued: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, roomPath);
    }

    this.attachFirebaseListeners(roomId, user.uid);
    return roomId;
  }

  public async joinRoom(
    backend: CoopBackendKind,
    rawCode: string,
    displayName: string,
  ): Promise<string> {
    this.clearListeners();
    const code = normalizeRoomCode(rawCode);
    if (!isValidRoomCode(code)) {
      throw new Error('Enter a valid 4–12 character alphanumeric Room Code.');
    }
    const safeName = sanitizeDisplayName(displayName, 'Partner');

    if (backend === 'relay') {
      const uid = getLocalRelaySessionId();
      let res: Response;
      try {
        res = await fetch(relayUrl(`/api/coop/rooms/${code}/join`), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uid, name: safeName }),
        });
      } catch {
        throw new Error('Could not reach Direct Relay server. Check VITE_RELAY_URL or switch to Firebase Cloud Co-op.');
      }
      if (!res.ok) {
        throw new Error(await parseRelayError(res, 'Could not join room.'));
      }
      this.attachRelayStream(code, uid);
      return code;
    }

    const { auth, db } = getFirebaseClient();
    const user = auth.currentUser;
    if (!user) {
      throw new Error('Sign in with Google before joining a Firebase Cloud Room.');
    }

    const roomPath = `rooms/${code}`;
    try {
      const snap = await getDoc(doc(db, 'rooms', code));
      if (!snap.exists()) {
        throw new Error('Room not found.');
      }
      const data = snap.data();
      if (data.hostUid !== user.uid && data.guestUid && data.guestUid !== user.uid) {
        throw new Error('Room is already full (2/2 players).');
      }
      if (data.hostUid !== user.uid) {
        await updateDoc(doc(db, 'rooms', code), {
          guestUid: user.uid,
          guestName: safeName,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      if (error instanceof Error && (error.message === 'Room not found.' || error.message.startsWith('Room is already'))) {
        throw error;
      }
      handleFirestoreError(error, OperationType.UPDATE, roomPath);
    }

    this.attachFirebaseListeners(code, user.uid);
    return code;
  }

  public async swapRoles(): Promise<void> {
    if (!this.room || !this.room.isHost) return;
    if (this.room.backend === 'relay') {
      await fetch(relayUrl(`/api/coop/rooms/${this.room.roomId}/swap`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid: this.room.localUid }),
      });
      return;
    }

    const { db } = getFirebaseClient();
    const path = `rooms/${this.room.roomId}`;
    try {
      await updateDoc(doc(db, 'rooms', this.room.roomId), {
        hostRole: this.room.guestRole,
        guestRole: this.room.hostRole,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  public async launchGame(chapterId: number): Promise<void> {
    if (!this.room || !this.room.isHost) return;
    if (this.room.backend === 'relay') {
      await fetch(relayUrl(`/api/coop/rooms/${this.room.roomId}/start`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid: this.room.localUid, chapterId }),
      });
      return;
    }

    const { db } = getFirebaseClient();
    const path = `rooms/${this.room.roomId}`;
    try {
      await updateDoc(doc(db, 'rooms', this.room.roomId), {
        status: 'playing',
        chapterId,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  public async pushLocalPlayerState(state: PlayerSyncState): Promise<void> {
    if (!this.room || this.room.status !== 'playing') return;
    const now = performance.now();
    const minIntervalMs = this.room.backend === 'firebase' ? 250 : 55;
    if (now - this.lastPlayerPushMs < minIntervalMs) return;

    const clean = clampPlayerSync(state);
    if (
      this.lastPushedPlayer &&
      Math.abs(clean.x - this.lastPushedPlayer.x) < 0.04 &&
      Math.abs(clean.y - this.lastPushedPlayer.y) < 0.04 &&
      Math.abs(clean.z - this.lastPushedPlayer.z) < 0.04 &&
      Math.abs(clean.yaw - this.lastPushedPlayer.yaw) < 0.04 &&
      clean.anim === this.lastPushedPlayer.anim &&
      clean.crouching === this.lastPushedPlayer.crouching &&
      clean.lampActive === this.lastPushedPlayer.lampActive
    ) {
      return;
    }

    this.lastPlayerPushMs = now;
    this.lastPushedPlayer = clean;

    if (this.room.backend === 'relay') {
      void fetch(relayUrl(`/api/coop/rooms/${this.room.roomId}/sync`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid: this.room.localUid,
          player: { ...clean, uid: this.room.localUid, role: this.room.localRole, online: true },
        }),
      });
      return;
    }

    const { db } = getFirebaseClient();
    const path = `rooms/${this.room.roomId}/players/${this.room.localRole}`;
    try {
      await setDoc(doc(db, 'rooms', this.room.roomId, 'players', this.room.localRole), {
        uid: this.room.localUid,
        role: this.room.localRole,
        x: clean.x,
        y: clean.y,
        z: clean.z,
        yaw: clean.yaw,
        anim: clean.anim,
        crouching: clean.crouching,
        lampActive: clean.lampActive,
        battery: clean.battery,
        health: clean.health,
        online: true,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  public async pushHostEnemies(enemies: EnemySyncEntry[]): Promise<void> {
    if (!this.room || !this.room.isHost || this.room.status !== 'playing') return;
    const now = performance.now();
    const minIntervalMs = this.room.backend === 'firebase' ? 400 : 85;
    if (now - this.lastEnemyPushMs < minIntervalMs) return;
    this.lastEnemyPushMs = now;

    if (this.room.backend === 'relay') {
      void fetch(relayUrl(`/api/coop/rooms/${this.room.roomId}/sync`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid: this.room.localUid,
          enemies,
        }),
      });
      return;
    }

    const { db } = getFirebaseClient();
    const encoded = enemies.slice(0, 12).map(
      (e) => `${e.id}|${e.x}|${e.y}|${e.z}|${e.yaw}|${e.state}|${e.awareness}`,
    );
    try {
      await setDoc(doc(db, 'rooms', this.room.roomId, 'sync', 'enemies'), {
        hostUid: this.room.hostUid,
        enemyStates: encoded,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `rooms/${this.room.roomId}/sync/enemies`);
    }
  }

  public async syncMissionFlags(
    addFlags: string[],
    addRecordings: string[],
    chapterId?: number,
    keysCollected?: string[],
    podsRescued?: number,
  ): Promise<void> {
    if (!this.room) return;
    const mergedFlags = Array.from(new Set([...this.room.completedFlags, ...addFlags])).slice(0, 40);
    const mergedRecs = Array.from(new Set([...this.room.recordingsFound, ...addRecordings])).slice(0, 20);

    if (this.room.backend === 'relay') {
      await fetch(relayUrl(`/api/coop/rooms/${this.room.roomId}/sync`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid: this.room.localUid,
          addFlags,
          addRecordings,
          ...(this.room.isHost
            ? { chapterId, keysCollected, podsRescued }
            : {}),
        }),
      });
      return;
    }

    const { db } = getFirebaseClient();
    const path = `rooms/${this.room.roomId}`;
    try {
      if (this.room.isHost) {
        await updateDoc(doc(db, 'rooms', this.room.roomId), {
          completedFlags: mergedFlags,
          recordingsFound: mergedRecs,
          chapterId: chapterId ?? this.room.chapterId,
          keysCollected: keysCollected ?? this.room.keysCollected,
          podsRescued: podsRescued ?? this.room.podsRescued,
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(doc(db, 'rooms', this.room.roomId), {
          completedFlags: mergedFlags,
          recordingsFound: mergedRecs,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  public async leaveRoom(): Promise<void> {
    const active = this.room;
    this.clearListeners();
    this.room = null;
    this.lastPushedPlayer = null;
    this.callbacks.onRoomUpdated(null);
    if (!active) return;

    if (active.backend === 'relay') {
      await fetch(relayUrl(`/api/coop/rooms/${active.roomId}/leave`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid: active.localUid }),
      }).catch(() => undefined);
      return;
    }

    const { db } = getFirebaseClient();
    if (!active.isHost && active.status !== 'ended') {
      await updateDoc(doc(db, 'rooms', active.roomId), {
        guestUid: '',
        guestName: '',
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
    }
  }

  private attachRelayStream(roomId: string, localUid: string): void {
    const src = new EventSource(relayUrl(`/api/coop/rooms/${roomId}/events`));
    this.relaySource = src;

    src.onmessage = (evt) => {
      try {
        const data = JSON.parse(evt.data) as {
          roomId: string;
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
          players: Record<'arin' | 'mote', PlayerSyncState | null>;
          enemies: EnemySyncEntry[];
        };

        const isHost = data.hostUid === localUid;
        const localRole = isHost ? data.hostRole : data.guestRole;
        const partnerRole: PlayerRole = localRole === 'arin' ? 'mote' : 'arin';
        const partnerSync = data.players?.[partnerRole];
        const hasGuest = Boolean(data.guestUid);

        const prevPartner = this.room?.partnerOnline ?? false;
        const nowPartner = isHost ? hasGuest : data.status !== 'ended';
        const disconnectNote =
          prevPartner && !nowPartner ? 'Partner disconnected. Waiting for reconnection...' : null;

        this.room = {
          roomId: data.roomId,
          backend: 'relay',
          hostUid: data.hostUid,
          hostName: data.hostName,
          hostRole: data.hostRole,
          guestUid: data.guestUid,
          guestName: data.guestName,
          guestRole: data.guestRole,
          status: data.status,
          chapterId: data.chapterId,
          checkpointId: data.checkpointId,
          completedFlags: data.completedFlags,
          keysCollected: data.keysCollected,
          recordingsFound: data.recordingsFound,
          podsRescued: data.podsRescued,
          localUid,
          localRole,
          isHost,
          partnerOnline: nowPartner,
          partnerDisconnectedNotice: disconnectNote,
        };
        this.callbacks.onRoomUpdated(this.room);

        if (partnerSync && partnerSync.uid !== localUid) {
          this.callbacks.onRemotePlayerSync(partnerSync);
        }
        if (!isHost && Array.isArray(data.enemies) && data.enemies.length > 0) {
          this.callbacks.onRemoteEnemySync(data.enemies);
        }
      } catch {
        // Ignore malformed event
      }
    };

    src.onerror = () => {
      this.callbacks.onError('Direct Session connection interrupted.');
    };
  }

  private attachFirebaseListeners(roomId: string, localUid: string): void {
    const { db } = getFirebaseClient();
    const roomPath = `rooms/${roomId}`;

    this.unsubRoom = onSnapshot(
      doc(db, 'rooms', roomId),
      (snap) => {
        if (!snap.exists()) {
          this.room = null;
          this.callbacks.onRoomUpdated(null);
          return;
        }
        const d = snap.data();
        const isHost = d.hostUid === localUid;
        const localRole: PlayerRole = isHost ? d.hostRole : d.guestRole;
        const partnerOnline = isHost ? Boolean(d.guestUid) : d.status !== 'ended';
        const prevPartner = this.room?.partnerOnline ?? false;
        const disconnectNote =
          prevPartner && !partnerOnline ? 'Partner left session. Waiting for reconnection...' : null;

        this.room = {
          roomId: d.roomId,
          backend: 'firebase',
          hostUid: d.hostUid,
          hostName: d.hostName,
          hostRole: d.hostRole,
          guestUid: d.guestUid ?? '',
          guestName: d.guestName ?? '',
          guestRole: d.guestRole,
          status: d.status,
          chapterId: d.chapterId,
          checkpointId: d.checkpointId,
          completedFlags: Array.isArray(d.completedFlags) ? d.completedFlags : [],
          keysCollected: Array.isArray(d.keysCollected) ? d.keysCollected : [],
          recordingsFound: Array.isArray(d.recordingsFound) ? d.recordingsFound : [],
          podsRescued: Number(d.podsRescued ?? 0),
          localUid,
          localRole,
          isHost,
          partnerOnline,
          partnerDisconnectedNotice: disconnectNote,
        };
        this.callbacks.onRoomUpdated(this.room);
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, roomPath);
      },
    );

    this.unsubPlayers = onSnapshot(
      collection(db, 'rooms', roomId, 'players'),
      (qs) => {
        qs.forEach((docSnap) => {
          const p = docSnap.data();
          if (p.uid && p.uid !== localUid) {
            this.callbacks.onRemotePlayerSync({
              uid: p.uid,
              role: p.role,
              x: Number(p.x ?? 0),
              y: Number(p.y ?? 0),
              z: Number(p.z ?? 0),
              yaw: Number(p.yaw ?? 0),
              anim: p.anim ?? 'idle',
              crouching: Boolean(p.crouching),
              lampActive: Boolean(p.lampActive),
              battery: Number(p.battery ?? 100),
              health: Number(p.health ?? 100),
              online: Boolean(p.online),
              updatedAtMs: Date.now(),
            });
          }
        });
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, `${roomPath}/players`);
      },
    );

    this.unsubEnemies = onSnapshot(
      doc(db, 'rooms', roomId, 'sync', 'enemies'),
      (snap) => {
        if (!snap.exists() || this.room?.isHost) return;
        const d = snap.data();
        if (!Array.isArray(d.enemyStates)) return;
        const parsed: EnemySyncEntry[] = [];
        for (const raw of d.enemyStates) {
          const parts = String(raw).split('|');
          if (parts.length === 7) {
            parsed.push({
              id: parts[0],
              x: Number(parts[1]),
              y: Number(parts[2]),
              z: Number(parts[3]),
              yaw: Number(parts[4]),
              state: parts[5] as EnemySyncEntry['state'],
              awareness: Number(parts[6]),
            });
          }
        }
        this.callbacks.onRemoteEnemySync(parsed);
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, `${roomPath}/sync/enemies`);
      },
    );
  }
}
