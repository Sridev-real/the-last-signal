# Security Specification — THE LAST SIGNAL Firestore Rules

## 1. Data Invariants
1. A `UserProfile` at `/users/{userId}` can only be read, created, or updated by the verified authenticated user whose `request.auth.uid == userId`.
2. A `CoopRoom` at `/rooms/{roomId}` must always have a valid 4–12 uppercase alphanumeric `roomId`, an immutable `hostUid` matching the creator, an immutable `createdAt`, and server-enforced `request.time` timestamps.
3. Only the current `hostUid` may mutate mission progression (`chapterId`, `status`, `podsRescued`, `keysCollected`) or switch room status back/forward before `'ended'`.
4. Once `status == 'ended'`, terminal state locking prevents further updates to the room progression.
5. Subcollections under `/rooms/{roomId}/players/{roleId}` and `/rooms/{roomId}/sync/{syncDocId}` enforce Master Gate membership: the caller must be either `hostUid` or `guestUid` on the parent `/rooms/{roomId}` document, and a player can only update the `PlayerSync` doc belonging to their own `uid` and assigned `role`.
6. Only `hostUid` can write `/rooms/{roomId}/sync/{syncDocId}` (host-authoritative enemy state).

## 2. The "Dirty Dozen" Adversarial Payloads (All Must Yield PERMISSION_DENIED)
1. Unauthenticated read or write on `/rooms/AB12CD`.
2. Verified user creating `/users/otherUid` with `{ uid: 'myUid' }`.
3. Creating a room with `hostUid != request.auth.uid` (identity spoofing).
4. Creating a room with a "ghost field" `{ ..., isAdmin: true }` (shadow field injection).
5. Creating a room with a 1MB `roomId` or special-character path poisoning (`roomId: "../admin"`).
6. Creating a room with client-forged `createdAt` timestamp instead of `request.time`.
7. Unverified email user (`email_verified == false`) attempting to create or join a room.
8. Non-member user attempting to `get` or `update` `/rooms/{roomId}/players/arin`.
9. Guest attempting to overwrite `hostUid` or change `chapterId` directly.
10. Guest attempting to write `/rooms/{roomId}/sync/enemies` (non-host enemy tampering).
11. Updating a room whose `status == 'ended'` (terminal state lock bypass).
12. `list` query scraping `/rooms` without matching member constraint (`hostUid` or `guestUid`).
