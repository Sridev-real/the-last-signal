import test from 'node:test';
import assert from 'node:assert/strict';
import { CHAPTERS } from './chapters';
import {
  AUTO_HINT_TIMEOUT_SECONDS,
  CHARACTER_LIST,
  CHARACTER_PRESETS,
  clampPlayerSync,
  computeCompassBearingDeg,
  computeNextObjectiveTarget,
  computeNoiseAwarenessJump3D,
  computeVisionAwarenessRate3D,
  createInitialSave,
  createPowerRouterGrid,
  deserializeSave,
  getCellConnections,
  isEnemyAttackInReach,
  isInsideEnemySurrounding,
  isOccludedByBox3D,
  isValidRoomCode,
  normalizeRoomCode,
  resolveEnding,
  sanitizeDisplayName,
  serializeSave,
  stepAwareness,
  stepBattery,
  stepTaskHintTimer,
  validatePowerRouter,
} from './rules';

test('Enemy surrounding zone and telegraphed attack reach gate attacks accurately', () => {
  const wall = [
    {
      id: 'cover_wall',
      x: 0,
      y: 1.8,
      z: 2,
      w: 4,
      h: 3.6,
      d: 0.6,
      material: 'concrete' as const,
      isWall: true,
    },
  ];

  // Player outside 10.5m surrounding does not alert enemy
  assert.equal(isInsideEnemySurrounding(0, 0, 0, 0, 0, 15, 10.5), false);
  // Player inside surrounding radius on same floor
  assert.equal(isInsideEnemySurrounding(0, 0, 0, 3, 0, 5, 10.5), true);
  // Player far above/below on catwalk does not count
  assert.equal(isInsideEnemySurrounding(0, 0, 0, 1, 3.2, 1, 10.5), false);

  // Attack fails if player dodged outside hit radius
  assert.equal(
    isEnemyAttackInReach({
      enemyX: 0,
      enemyY: 0,
      enemyZ: 0,
      targetX: 0,
      targetY: 0,
      targetZ: 2.2,
      hitRadius: 1.55,
      walls: [],
    }),
    false,
  );

  // Attack fails through a solid wall
  assert.equal(
    isEnemyAttackInReach({
      enemyX: 0,
      enemyY: 0,
      enemyZ: 0,
      targetX: 0,
      targetY: 0,
      targetZ: 2.8,
      hitRadius: 3.1,
      walls: wall,
    }),
    false,
  );

  // Attack hits when unoccluded and inside reach
  assert.equal(
    isEnemyAttackInReach({
      enemyX: 0,
      enemyY: 0,
      enemyZ: 0,
      targetX: 0,
      targetY: 0,
      targetZ: 1.2,
      hitRadius: 1.55,
      walls: [],
    }),
    true,
  );
});

test('3D vision awareness accounts for lighting, crouch, alcove hiding, and 3D box occlusion', () => {
  const walls = [
    {
      id: 'w1',
      x: 0,
      y: 1.8,
      z: 6,
      w: 4,
      h: 3.6,
      d: 0.6,
      material: 'concrete' as const,
      isWall: true,
    },
    {
      id: 'glass_wall',
      x: 12,
      y: 1.8,
      z: 6,
      w: 4,
      h: 3.6,
      d: 0.2,
      material: 'glass' as const,
      isWall: true,
      transparent: true,
    },
  ];

  // Clear sight along +Z (yaw = 0) when lit (1.55x range)
  const litRate = computeVisionAwarenessRate3D({
    enemyX: 0,
    enemyY: 0,
    enemyZ: 0,
    enemyYaw: 0,
    visionRange: 6,
    visionHalfAngleDeg: 32,
    targetX: 0,
    targetY: 0,
    targetZ: 8,
    targetLit: true,
    targetCrouching: false,
    targetHiding: false,
    walls: [],
  });
  assert.ok(litRate > 0.45, 'Lit target at 8m with base range 6*1.55=9.3 should be spotted');

  // Same 8m distance in dark crouching is unseen
  const darkCrouchRate = computeVisionAwarenessRate3D({
    enemyX: 0,
    enemyY: 0,
    enemyZ: 0,
    enemyYaw: 0,
    visionRange: 6,
    visionHalfAngleDeg: 32,
    targetX: 0,
    targetY: 0,
    targetZ: 8,
    targetLit: false,
    targetCrouching: true,
    targetHiding: false,
    walls: [],
  });
  assert.equal(darkCrouchRate, 0);

  // Hiding spot grants concealment
  const hideRate = computeVisionAwarenessRate3D({
    enemyX: 0,
    enemyY: 0,
    enemyZ: 0,
    enemyYaw: 0,
    visionRange: 10,
    visionHalfAngleDeg: 45,
    targetX: 0,
    targetY: 0,
    targetZ: 3,
    targetLit: true,
    targetCrouching: true,
    targetHiding: true,
    walls: [],
  });
  assert.equal(hideRate, 0);

  // Solid 3D wall blocks sight, transparent glass does not
  assert.equal(isOccludedByBox3D(0, 1.4, 2, 0, 1.4, 10, walls), true);
  assert.equal(isOccludedByBox3D(12, 1.4, 2, 12, 1.4, 10, walls), false);
});

test('3D noise awareness and FSM enforce stare pause and search decay', () => {
  const jump = computeNoiseAwarenessJump3D(0, 0, 0, 1.5, 0, 2, 8, 1.0);
  assert.ok(jump > 0.6, 'Sprint footsteps at 2.5m push enemy past investigate threshold');

  const s1 = stepAwareness(0, 'patrol', 0, 0, 0, jump, 0.016, 0);
  assert.equal(s1.state, 'investigate');
  assert.ok(s1.stareTimer > 1.0);

  const s2 = stepAwareness(0.92, 'investigate', 0, 0, 1.0, 0, 0.2, 0);
  assert.equal(s2.state, 'chase');

  const s3 = stepAwareness(0.18, 'suspicious', 0, 0, 0, 0, 1.0, 3.0);
  assert.equal(s3.awareness, 0);
  assert.equal(s3.state, 'patrol');
});

test('3x3 Power Router puzzle solves cleanly', () => {
  const grid = createPowerRouterGrid();
  assert.equal(validatePowerRouter(grid).solved, false);

  grid[1][0].rotation = 0;
  grid[1][1].kind = 'straight';
  grid[1][1].rotation = 0;
  grid[1][2].rotation = 0;
  assert.ok(getCellConnections(grid[1][0]).includes(3));
  assert.equal(validatePowerRouter(grid).solved, true);
});

test('Mote battery and multiplayer sync constraints enforce blueprint bounds', () => {
  assert.equal(stepBattery(10, 25, 1), 0);
  assert.equal(stepBattery(98, 0, 2), 100);

  assert.equal(normalizeRoomCode(' ab-12*cd '), 'AB12CD');
  assert.equal(isValidRoomCode('AB12CD'), true);
  assert.equal(isValidRoomCode('a1'), false);
  assert.equal(sanitizeDisplayName('   ', 'Operative'), 'Operative');

  const clamped = clampPlayerSync({
    uid: 'user_1',
    role: 'arin',
    x: 9999,
    y: -999,
    z: 12.34567,
    yaw: 1.23456,
    anim: 'walk',
    crouching: false,
    lampActive: true,
    battery: 150,
    health: -10,
    online: true,
    updatedAtMs: 1000,
  });
  assert.equal(clamped.x, 500);
  assert.equal(clamped.y, -50);
  assert.equal(clamped.z, 12.346);
  assert.equal(clamped.battery, 100);
  assert.equal(clamped.health, 0);
});

test('Selectable young survivors, objective progression, 12s auto-hint, and compass work cleanly', () => {
  assert.equal(CHARACTER_LIST.length, 3);
  for (const preset of CHARACTER_LIST) {
    assert.ok(preset.age >= 22 && preset.age <= 24);
  }
  assert.equal(CHARACTER_PRESETS.elena.name, 'Elena Cross');

  const ch1 = CHAPTERS[0];
  const step1 = computeNextObjectiveTarget(ch1, {}, 'arin');
  assert.equal(step1?.id, 'ch1_pod_escape');

  const step2 = computeNextObjectiveTarget(ch1, { ch1_pod_escaped: true }, 'arin');
  assert.equal(step2?.id, 'ch1_fuse');

  const ch7 = CHAPTERS[6];
  const finalSwitch = computeNextObjectiveTarget(ch7, {}, 'arin');
  assert.equal(finalSwitch?.kind, 'tower_master_switch');

  const beforeTimeout = stepTaskHintTimer(8, false, false, 2);
  assert.equal(beforeTimeout.hintActive, false);

  const atTimeout = stepTaskHintTimer(10, false, false, AUTO_HINT_TIMEOUT_SECONDS - 9);
  assert.equal(atTimeout.hintActive, true);

  const resetOnObjective = stepTaskHintTimer(15, false, true, 0.1);
  assert.equal(resetOnObjective.idleSeconds, 0);
  assert.equal(resetOnObjective.hintActive, false);

  const bearingStraightAhead = computeCompassBearingDeg(0, 10, 0, -10, 0);
  assert.ok(Math.abs(bearingStraightAhead) < 0.01);
});

test('Save serialization round-trips v2 with characterId and resolves endings', () => {
  const save = createInitialSave('ryn');
  save.chapterId = 5;
  save.keysCollected = ['Architect Key'];
  const loaded = deserializeSave(serializeSave(save));
  assert.ok(loaded);
  assert.equal(loaded.chapterId, 5);
  assert.equal(loaded.characterId, 'ryn');
  assert.deepEqual(loaded.keysCollected, ['Architect Key']);
  assert.equal(deserializeSave('{"version":1}'), null);

  const ending = resolveEnding('signal', true, 12, 13, 2, 1450);
  assert.equal(ending.title, 'THE LAST SIGNAL · TRUTH SENT');
  assert.ok(ending.yaraResolution.includes('last sleeper'));
});

