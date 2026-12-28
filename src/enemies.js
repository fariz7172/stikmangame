// ============================================================================
// STIKMAN ISLAND — LIVE GOBLIN ENEMY AI, JUMP-SLAM SHATTERED ROCK SKILL & HUD
// ============================================================================
// - Uses Shared GPU Asset Cache (loadCachedGLTF + SkeletonUtils.clone) so ALL Goblins
//   share 100% of GPU textures & meshes (0 extra VRAM per Goblin!).
// - Full AI state machine: Patrol -> Taunt -> Chase -> Club Attack / Jump-Slam Skill -> Hit -> Death -> Respawn.
// - Skill goblin_Skill_JumpSlam displays a ground Telegraph Warning Ring, leaps toward the player,
//   and triggers the glTF-native shattered rock crater + 16 flying boulders + AoE shockwave damage!

import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { loadCachedGLTF } from './character.js';
import { calcEnemyStats } from './rpg.js';

export const GOBLIN_MODEL_URL = '/models/enemy/goblin/goblin_animated.glb';
export const SLIME_MODEL_URL = '/models/enemy/slime/slime_animated.glb';

// 4 strategic spawn zones around Stikman Island (safe distance from central plaza & Rumah Heru!)
export const GOBLIN_SPAWN_ZONES = [
  { id: 'goblin_east',  baseLevel: 1, tier: 'scout',  pos: new THREE.Vector3(12.2, 0, -5.2),  patrolRadius: 3.4 },
  { id: 'goblin_north', baseLevel: 2, tier: 'raider', pos: new THREE.Vector3(-10.5, 0, -11.5), patrolRadius: 3.6 },
  { id: 'goblin_west',  baseLevel: 4, tier: 'elite',  pos: new THREE.Vector3(-14.2, 0, 7.6),   patrolRadius: 3.4 },
  { id: 'goblin_boss',  baseLevel: 6, tier: 'boss',   pos: new THREE.Vector3(13.0, 0, 11.4),   patrolRadius: 3.0 },
];

// 11 multi-biome Goblin packs across Grand Savana (1280m x 1280m, Y auto-resolved to real terrain height!)
export const SAVANA_GOBLIN_ZONES = [
  // Padang Savana (starter zone right ahead of spawn!)
  { id: 'sav_scout_1',       baseLevel: 1, tier: 'scout',  pos: new THREE.Vector3(14, 0, 210),    patrolRadius: 5.5 },
  { id: 'sav_scout_2',       baseLevel: 2, tier: 'scout',  pos: new THREE.Vector3(-16, 0, 204),   patrolRadius: 5.5 },
  { id: 'sav_raider_1',      baseLevel: 3, tier: 'raider', pos: new THREE.Vector3(6, 0, 174),     patrolRadius: 6.5 },
  // Jembatan & Tepi Sungai
  { id: 'sav_bridge_2',      baseLevel: 3, tier: 'raider', pos: new THREE.Vector3(32, 0, 122),    patrolRadius: 5.0 },
  { id: 'sav_bridge_3',      baseLevel: 4, tier: 'raider', pos: new THREE.Vector3(100, 0, -248),  patrolRadius: 5.5 },
  // Danau Besar & Pulau Oasis
  { id: 'sav_lake_scout',    baseLevel: 3, tier: 'scout',  pos: new THREE.Vector3(126, 0, -10),   patrolRadius: 5.0 },
  { id: 'sav_lake_elite',    baseLevel: 5, tier: 'elite',  pos: new THREE.Vector3(176, 0, -82),   patrolRadius: 5.0 },
  // Area Hutan
  { id: 'sav_forest_raider', baseLevel: 4, tier: 'raider', pos: new THREE.Vector3(-245, 0, 165),  patrolRadius: 7.0 },
  { id: 'sav_forest_elite',  baseLevel: 5, tier: 'elite',  pos: new THREE.Vector3(-315, 0, 205),  patrolRadius: 7.5 },
  // Area Tebing & Air Terjun
  { id: 'sav_cliff_elite',   baseLevel: 6, tier: 'elite',  pos: new THREE.Vector3(92, 0, -340),   patrolRadius: 6.5 },
  // Boss Penjaga Pintu Masuk Goa!
  { id: 'sav_cave_boss',     baseLevel: 7, tier: 'boss',   pos: new THREE.Vector3(-266, 0, -162), patrolRadius: 5.5 },
];

// 5 Slime spawn zones around Cliff & Waterfall + Boss Slime at Grand Lake & Pier!
export const SAVANA_SLIME_ZONES = [
  { id: 'sav_slime_cliff_w1',  species: 'slime', title: 'Slime Lembab',      baseLevel: 3, tier: 'scout',  scale: 1.05, pos: new THREE.Vector3(-22, 0, -396), patrolRadius: 5.5 },
  { id: 'sav_slime_cliff_e1',  species: 'slime', title: 'Slime Tebing',      baseLevel: 3, tier: 'scout',  scale: 1.15, pos: new THREE.Vector3(84, 0, -404),  patrolRadius: 5.5 },
  { id: 'sav_slime_wf_west',   species: 'slime', title: 'Slime Air Terjun',  baseLevel: 4, tier: 'raider', scale: 1.28, pos: new THREE.Vector3(-30, 0, -460), patrolRadius: 6.0 },
  { id: 'sav_slime_wf_east',   species: 'slime', title: 'Slime Air Terjun',  baseLevel: 4, tier: 'raider', scale: 1.25, pos: new THREE.Vector3(68, 0, -464),  patrolRadius: 6.0 },
  { id: 'sav_slime_upper',     species: 'slime', title: 'Slime Embun',       baseLevel: 4, tier: 'scout',  scale: 1.18, pos: new THREE.Vector3(-42, 0, -508), patrolRadius: 5.5 },
  // Boss Slime di area Danau Besar & Dermaga (Y auto-snapped ke dek dermaga = -0.42!)
  { id: 'sav_slime_lake_boss', species: 'slime', title: 'King Slime Danau',  baseLevel: 6, tier: 'boss',   scale: 6.2,  pos: new THREE.Vector3(143, 0, -9),   patrolRadius: 4.0 },
];

export class GoblinEnemyManager {
  constructor(scene, overlayContainer, options = {}) {
    this.scene = scene;
    this.overlayContainer = overlayContainer;
    this.spawnZones = options.spawnZones || GOBLIN_SPAWN_ZONES;
    this.isSavana = !!options.isSavana;
    this.maxBound = options.maxBound ?? 22.8;
    this.leashRange = options.leashRange ?? 16.5;
    this.aggroBonus = options.aggroBonus ?? 0;

    this.group = new THREE.Group();
    this.group.name = 'GoblinEnemiesGroup';
    this.scene.add(this.group);

    this.enemies = [];
    this.disposed = false;
    this.ready = false;

    // Shared geometries for ground Telegraph Warning Rings (disposed cleanly in dispose())
    this._teleOuterGeo = new THREE.RingGeometry(2.05, 2.32, 32);
    this._teleOuterGeo.rotateX(-Math.PI / 2);
    this._teleFillGeo = new THREE.CircleGeometry(2.05, 32);
    this._teleFillGeo.rotateX(-Math.PI / 2);

    // Shared geometries/materials for Slime Spit Globs & Boss Sticky Puddles
    this._slimeGlobGeo = new THREE.SphereGeometry(0.20, 10, 8);
    this._slimeGlobMat = new THREE.MeshStandardMaterial({
      color: 0x4ade80, emissive: 0x16a34a, emissiveIntensity: 0.45,
      roughness: 0.14, metalness: 0.05, transparent: true, opacity: 0.92,
    });
    this._slimePuddleGeo = new THREE.PlaneGeometry(2.3, 2.3);
    this._slimePuddleGeo.rotateX(-Math.PI / 2);
    this._slimeSwirlGeo = new THREE.PlaneGeometry(1.75, 1.75);
    this._slimeSwirlGeo.rotateX(-Math.PI / 2);
    this._slimePuddleRingGeo = new THREE.RingGeometry(0.88, 1.02, 32);
    this._slimePuddleRingGeo.rotateX(-Math.PI / 2);
    this._slimeBubbleGeo = new THREE.SphereGeometry(0.11, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.58);
    this._slimePuddleTex = this._createSlimePuddleTexture();
    this._slimeSwirlTex = this._createSlimeSwirlTexture();
    this._slimeProjectiles = [];
    this._slimePuddles = [];

    this._tmpProj = new THREE.Vector3();
    this._tmpFwd = new THREE.Vector3();
    this._tmpDir = new THREE.Vector3();
  }

  async init(playerLevel = 1, env = null) {
    const needsSlime = this.spawnZones.some((z) => z.species === 'slime');
    const [goblinAsset, slimeAsset] = await Promise.all([
      loadCachedGLTF(GOBLIN_MODEL_URL),
      needsSlime ? loadCachedGLTF(SLIME_MODEL_URL) : Promise.resolve(null),
    ]);
    if (this.disposed) return;

    this._asset = goblinAsset;
    this._assets = {
      goblin: goblinAsset,
      slime: slimeAsset,
    };
    for (const rawZone of this.spawnZones) {
      const zone = { ...rawZone, pos: rawZone.pos.clone() };
      if (env && typeof env.getGroundHeight === 'function') {
        zone.pos.y = env.getGroundHeight(zone.pos.x, zone.pos.z).y;
      }
      const en = this._createGoblinInstance(zone, playerLevel);
      this.enemies.push(en);
    }
    this.ready = true;
  }

  _computeSpawnLevel(zone, playerLevel) {
    // Keep low-level zones approachable while Boss & Elite scale softly with player progression!
    if (zone.tier === 'scout') return Math.max(1, Math.min(3, Math.floor((playerLevel + 1) / 2)));
    if (zone.tier === 'raider') return Math.max(zone.baseLevel, playerLevel);
    if (zone.tier === 'elite') return Math.max(zone.baseLevel, playerLevel + 1);
    return Math.max(zone.baseLevel, playerLevel + 2); // Boss always 2 levels ahead (min Lv.6)
  }

  _computeStatsForZone(zone, playerLevel) {
    const lv = this._computeSpawnLevel(zone, playerLevel);
    const stats = calcEnemyStats(lv, zone.tier);
    if (zone.title) stats.title = zone.title;
    if (zone.scale) stats.scale = zone.scale;
    if (zone.species === 'slime') {
      stats.speed = Math.max(2.6, stats.speed * 0.86);
      stats.slamCooldown = Math.max(5.5, stats.slamCooldown - 0.8);
    }
    return stats;
  }

  _createGoblinInstance(zone, playerLevel) {
    const species = zone.species === 'slime' ? 'slime' : 'goblin';
    const isSlime = species === 'slime';
    const asset = (this._assets && this._assets[species]) || this._asset;
    const stats = this._computeStatsForZone(zone, playerLevel);

    const root = new THREE.Group();
    root.name = `Enemy_${zone.id}`;
    const model = SkeletonUtils.clone(asset.scene);

    // Clone ONLY the body material so each enemy can flash independently on hit,
    // while sharing 100% of club/FX materials & GPU textures (huge memory + shader compile win!).
    const flashMaterials = [];
    model.traverse((obj) => {
      if (obj.isMesh || obj.isSkinnedMesh) {
        const isRockFx = obj.name.includes('RockFX');
        const isClub = obj.name.includes('Club');
        obj.frustumCulled = !isRockFx;
        obj.castShadow = !isRockFx && !isClub;
        obj.receiveShadow = !isRockFx;
        if (!isRockFx && !isClub && obj.material) {
          if (Array.isArray(obj.material)) {
            obj.material = obj.material.map((m) => {
              const c = m.clone();
              c.userData.clonedMat = true;
              flashMaterials.push(c);
              return c;
            });
          } else {
            const c = obj.material.clone();
            c.userData.clonedMat = true;
            obj.material = c;
            flashMaterials.push(c);
          }
        }
      }
    });

    model.scale.setScalar(stats.scale);
    root.add(model);
    root.position.copy(zone.pos);
    this.group.add(root);

    // AnimationMixer + all goblin_* / slime_* actions
    const clipPrefix = isSlime ? 'slime_' : 'goblin_';
    const mixer = new THREE.AnimationMixer(model);
    const actions = new Map();
    for (const clip of asset.animations) {
      const shortName = clip.name.startsWith(clipPrefix) ? clip.name.slice(clipPrefix.length) : clip.name;
      actions.set(shortName, mixer.clipAction(clip));
    }

    // Ground Telegraph Warning Ring for Jump-Slam!
    const teleGroup = new THREE.Group();
    const teleOuterMat = new THREE.MeshBasicMaterial({
      color: isSlime ? 0x22c55e : 0xef4444, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false,
    });
    const teleFillMat = new THREE.MeshBasicMaterial({
      color: isSlime ? 0x38bdf8 : 0xf97316, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false,
    });
    const teleOuter = new THREE.Mesh(this._teleOuterGeo, teleOuterMat);
    const teleFill = new THREE.Mesh(this._teleFillGeo, teleFillMat);
    teleFill.scale.setScalar(0.05);
    teleGroup.add(teleOuter, teleFill);
    teleGroup.position.set(zone.pos.x, zone.pos.y + 0.06, zone.pos.z);
    teleGroup.visible = false;
    this.group.add(teleGroup);

    // Lightweight 2D projected overhead nameplate (Lv + Name + HP Bar + Skill Warning)
    const uiEl = document.createElement('div');
    uiEl.className = `enemy-plate tier-${stats.tier}${isSlime ? ' species-slime' : ''}`;
    uiEl.innerHTML = `
      <div class="ep-head">
        <span class="ep-lv">Lv.${stats.level}</span>
        <span class="ep-name">${stats.title}</span>
      </div>
      <div class="ep-bar-track"><div class="ep-bar-fill" style="width:100%"></div></div>
      <div class="ep-skill-tag hidden">${isSlime ? '⚠️ SLIME SLAM!' : '⚠️ JUMP SLAM!'}</div>
    `;
    if (this.overlayContainer) this.overlayContainer.appendChild(uiEl);

    const enemy = {
      id: zone.id,
      species,
      zone,
      root,
      model,
      mixer,
      actions,
      flashMaterials,
      teleGroup,
      teleOuterMat,
      teleFill,
      teleFillMat,
      uiEl,
      uiLv: uiEl.querySelector('.ep-lv'),
      uiName: uiEl.querySelector('.ep-name'),
      uiBar: uiEl.querySelector('.ep-bar-fill'),
      uiSkill: uiEl.querySelector('.ep-skill-tag'),

      // Live stats
      ...stats,
      aggroRange: stats.aggroRange + this.aggroBonus,
      hp: stats.maxHp,
      alive: true,
      facingAngle: Math.random() * Math.PI * 2,
      currentAnim: null,
      activeAction: null,

      // AI state machine
      state: 'patrol', // patrol | taunt | chase | attack | jump_slam | boss_shockwave | boss_summon | hit | death | respawn_wait
      stateTimer: 0,
      patrolTarget: zone.pos.clone(),
      patrolWait: 0.8 + Math.random() * 1.5,
      tauntCooldown: 0,
      attackCooldown: 0.5,
      slamCooldownTimer: 2.2 + Math.random() * 2.5,
      shockwaveCooldown: 7.5,
      spitCooldown: 2.0 + Math.random() * 2.2,
      spitShotsFired: 0,
      sprayCooldown: 4.0,
      sprayTimer: 0,
      puddleCooldown: 6.2,
      phase2: false,
      summonedMinions: false,
      isMinion: !!zone.isMinion,
      hitFired: false,
      slamLeapStart: new THREE.Vector3(),
      slamLeapTarget: new THREE.Vector3(),
      slamImpactPos: new THREE.Vector3(),
      slamDuration: 2.0,
      hitFlashTimer: 0,
      knockVel: new THREE.Vector3(),
      respawnTimer: 0,
      showBarTimer: 0,
      outOfCombatTimer: 0,
      regenFxTimer: 0,
      stuckTimer: 0,
      baseSpeed: stats.speed,
      lodAccum: 0,
      lodTick: Math.floor(Math.random() * 3),
      lastGroundX: zone.pos.x,
      lastGroundZ: zone.pos.z,
    };

    root.rotation.y = enemy.facingAngle;
    this._playAnim(enemy, 'Idle', { loop: true, fade: 0 });
    return enemy;
  }

  _playAnim(enemy, name, { loop = true, fade = 0.14, forceRestart = false, timeScale = 1.0, clampWhenFinished = false } = {}) {
    if (!forceRestart && enemy.currentAnim === name) return;
    const next = enemy.actions.get(name);
    if (!next) return;

    const prev = enemy.activeAction;

    // Unconditionally stop every other action (MUST NOT guard with act.isRunning()!
    // In Three.js, clamped LoopOnce actions like Taunt/Death have isRunning() === false
    // while still enabled at weight 1.0 — skipping them freezes/tilts all later animations!)
    for (const act of enemy.actions.values()) {
      if (act !== next && act !== prev) {
        act.stop();
        act.enabled = false;
        act.setEffectiveWeight(0);
      }
    }

    next.reset();
    next.enabled = true;
    next.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    next.clampWhenFinished = !loop && clampWhenFinished;
    next.setEffectiveTimeScale(timeScale);
    next.setEffectiveWeight(1.0);
    next.play();

    if (prev && prev !== next) {
      if (fade > 0 && prev.enabled && prev.getEffectiveWeight() > 0.01) {
        prev.crossFadeTo(next, fade, false);
      } else {
        prev.stop();
        prev.enabled = false;
        prev.setEffectiveWeight(0);
      }
    }

    enemy.activeAction = next;
    enemy.currentAnim = name;
  }

  _syncEnemyUI(enemy) {
    if (!enemy.uiEl) return;
    const pct = Math.max(0, Math.min(100, (enemy.hp / Math.max(1, enemy.maxHp)) * 100));
    enemy.uiBar.style.width = `${pct.toFixed(1)}%`;
    enemy.uiLv.textContent = `Lv.${enemy.level}`;
    enemy.uiName.textContent = enemy.phase2 ? `🔥 ${enemy.title}` : enemy.title;
    const showSkill = (
      (enemy.state === 'jump_slam' && !enemy.hitFired)
      || (enemy.state === 'boss_shockwave' && !enemy.hitFired)
      || enemy.state === 'boss_summon'
      || enemy.state === 'slime_spit3'
      || enemy.state === 'boss_slime_spray'
      || enemy.state === 'boss_slime_puddle'
    );
    if (enemy.state === 'boss_shockwave') enemy.uiSkill.textContent = '⚠️ SHOCKWAVE 360°!';
    else if (enemy.state === 'boss_summon') enemy.uiSkill.textContent = '👑 MEMANGGIL PASUKAN!';
    else if (enemy.state === 'slime_spit3') enemy.uiSkill.textContent = '💦 LEMPAR SLIME ×3!';
    else if (enemy.state === 'boss_slime_spray') enemy.uiSkill.textContent = '🌊 SEMBURAN SLIME!';
    else if (enemy.state === 'boss_slime_puddle') enemy.uiSkill.textContent = '🟢 CAIRAN LENGKET!';
    else enemy.uiSkill.textContent = enemy.species === 'slime' ? '⚠️ SLIME SLAM!' : '⚠️ JUMP SLAM!';
    enemy.uiSkill.classList.toggle('hidden', !showSkill);
  }

  getLivingEnemies() {
    return this.enemies.filter((e) => e.alive);
  }

  // Returns enemy center point for magnetic crosshair lock or hit testing
  getHitCenter(enemy, out = new THREE.Vector3()) {
    return out.set(enemy.root.position.x, enemy.root.position.y + 0.56 * enemy.scale, enemy.root.position.z);
  }

  hitEnemy(enemy, damage, knockDir = null, isCrit = false, staggerPower = 0.5) {
    if (!enemy || !enemy.alive) return null;

    enemy.hp = Math.max(0, enemy.hp - damage);
    enemy.hitFlashTimer = 0.16;
    enemy.showBarTimer = 7.0;
    enemy.outOfCombatTimer = 0;
    enemy.stuckTimer = 0;
    this._syncEnemyUI(enemy);

    if (knockDir) {
      const kScale = enemy.tier === 'boss' ? 1.8 : 3.2;
      enemy.knockVel.copy(knockDir).setY(0).normalize().multiplyScalar(kScale);
    }

    // Wake up patrolling Goblin immediately when shot from afar!
    if (enemy.state === 'patrol' || enemy.state === 'taunt') {
      enemy.state = 'chase';
      enemy.stateTimer = 0;
      this._playAnim(enemy, 'Run', { loop: true, fade: 0.1, forceRestart: true });
    }

    if (enemy.hp <= 0) {
      enemy.alive = false;
      enemy.state = 'death';
      enemy.stateTimer = 0;
      enemy.teleGroup.visible = false;
      this._syncEnemyUI(enemy);
      this._playAnim(enemy, 'Death', { loop: false, forceRestart: true, fade: 0.08, clampWhenFinished: true });

      // Roll bonus loot drop (potions, ammo, or wood)!
      let dropLoot = null;
      const roll = Math.random();
      if (enemy.tier === 'boss') {
        dropLoot = {
          ammoKey: 'ak43',
          amount: 15,
          potions: [
            { id: 'hp_low', amount: 2 },
            { id: 'mp_low', amount: 2 },
          ],
          label: '+15 Peluru AK-43 🔥, +2 HP & +2 MP Potion (Low)',
        };
      } else if (roll < 0.24) {
        dropLoot = { potionId: 'hp_low', amount: 1, label: '+1 HP Potion (Low) 🧪' };
      } else if (roll < 0.44) {
        dropLoot = { potionId: 'mp_low', amount: 1, label: '+1 MP Potion (Low) 💧' };
      } else if (roll < 0.66) {
        dropLoot = { ammoKey: 'pistol', amount: 6, label: '+6 Peluru Pistol 🔹' };
      } else if (roll < 0.82) {
        dropLoot = { ammoKey: 'bow', amount: 4, label: '+4 Anak Panah 🏹' };
      } else if (roll < 0.92) {
        dropLoot = { material: 'wood', amount: 1, label: '+1 Kayu 🪵' };
      }

      return {
        killed: true,
        enemy,
        damage,
        isCrit,
        expReward: enemy.expReward,
        scoreReward: enemy.scoreReward,
        dropLoot,
      };
    }

    // Heavy hits interrupt Patrol/Chase/Attack (but Jump-Slam mid-air has RPG Boss Super-Armor!)
    const canStagger = enemy.state !== 'jump_slam' && (staggerPower >= 0.65 || isCrit);
    if (canStagger) {
      enemy.state = 'hit';
      enemy.stateTimer = 0;
      enemy.hitFired = false;
      this._playAnim(enemy, 'Hit', { loop: false, forceRestart: true, fade: 0.06, timeScale: 1.25 });
    }

    return {
      killed: false,
      enemy,
      damage,
      isCrit,
      expReward: 0,
      scoreReward: 0,
      dropLoot: null,
    };
  }

  _respawnGoblin(enemy, playerLevel) {
    const stats = this._computeStatsForZone(enemy.zone, playerLevel);
    Object.assign(enemy, stats);
    enemy.aggroRange = stats.aggroRange + this.aggroBonus;
    enemy.hp = stats.maxHp;
    enemy.alive = true;
    enemy.state = 'patrol';
    enemy.stateTimer = 0;
    enemy.patrolWait = 1.0;
    enemy.hitFired = false;
    enemy.tauntCooldown = 0;
    enemy.attackCooldown = 0.8;
    enemy.slamCooldownTimer = 2.8 + Math.random() * 2.5;
    enemy.shockwaveCooldown = 7.5;
    enemy.spitCooldown = 2.4 + Math.random() * 2.0;
    enemy.spitShotsFired = 0;
    enemy.sprayCooldown = 4.2;
    enemy.sprayTimer = 0;
    enemy.puddleCooldown = 6.5;
    enemy.phase2 = false;
    enemy.summonedMinions = false;
    enemy.knockVel.set(0, 0, 0);
    enemy.model.scale.setScalar(stats.scale);
    enemy.root.position.copy(enemy.zone.pos);
    enemy.root.visible = true;
    enemy.teleGroup.visible = false;
    this._syncEnemyUI(enemy);
    this._playAnim(enemy, 'Idle', { loop: true, forceRestart: true, fade: 0 });
  }

  _rotateToward(enemy, targetX, targetZ, dt, turnRate = 9.0) {
    const dx = targetX - enemy.root.position.x;
    const dz = targetZ - enemy.root.position.z;
    if (dx * dx + dz * dz < 0.0004) return;
    const targetAng = Math.atan2(dx, dz);
    let diff = targetAng - enemy.facingAngle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    enemy.facingAngle += diff * Math.min(1, dt * turnRate);
    enemy.root.rotation.y = enemy.facingAngle;
  }

  update(dt, playerPos, playerTargetable, playerLevel, world, callbacks = {}) {
    if (this.disposed || !this.ready) return;

    for (const en of this.enemies) {
      const distToPlayer = playerPos ? Math.hypot(playerPos.x - en.root.position.x, playerPos.z - en.root.position.z) : 999;

      // Aggressive Distance Culling in 1.28km Savana: distant Goblins skip draw, shadows, AI & mixer updates!
      if (this.isSavana && en.alive && en.state === 'patrol') {
        if (distToPlayer > 115) {
          if (en.root.visible) en.root.visible = false;
          continue;
        }
        if (!en.root.visible) en.root.visible = true;
      }

      if (this.isSavana && distToPlayer > 60 && en.state === 'patrol') {
        en.lodAccum += dt;
        en.lodTick = (en.lodTick + 1) % 3;
        if (en.lodTick !== 0) continue;
        en.mixer.update(en.lodAccum);
        en.lodAccum = 0;
      } else {
        en.mixer.update(dt + en.lodAccum);
        en.lodAccum = 0;
      }

      // Update mixer cleanly (and safety watchdog: never let a living enemy freeze with zero active clips!)
      if (en.alive && en.state !== 'death' && en.state !== 'respawn_wait' && en.state !== 'gone') {
        const act = en.activeAction;
        if (!act || (!act.isRunning() && !act.paused)) {
          if (en.state === 'chase') this._playAnim(en, 'Run', { loop: true, fade: 0.1, forceRestart: true });
          else if (en.state === 'patrol') this._playAnim(en, 'Walk', { loop: true, fade: 0.1, forceRestart: true });
          else this._playAnim(en, 'Idle', { loop: true, fade: 0.1, forceRestart: true });
        }
      }

      // Track out-of-combat timer (resets during any active combat state)
      if (en.state === 'patrol') {
        en.outOfCombatTimer += dt;
      } else {
        en.outOfCombatTimer = 0;
        en.stuckTimer = 0;
      }

      // Boss Pit Regeneration: when a Boss returns to its pit/patrol area, gradually recover HP!
      if (en.tier === 'boss' && en.alive && en.state === 'patrol' && en.hp < en.maxHp && en.outOfCombatTimer >= 1.5) {
        const healAmt = en.maxHp * 0.045 * dt; // ~22s from 1 HP to full!
        en.hp = Math.min(en.maxHp, en.hp + healAmt);
        en.regenFxTimer -= dt;
        if (en.regenFxTimer <= 0 && world) {
          en.regenFxTimer = 0.42;
          world.spawnParticles(
            en.root.position.clone().add(new THREE.Vector3((Math.random() - 0.5) * 1.4, 0.8 + Math.random() * 0.8, (Math.random() - 0.5) * 1.4)),
            en.species === 'slime' ? 0x4ade80 : 0xfacc15,
            3,
            1.6,
            0.09,
            -2.5
          );
        }
        if (en.hp >= en.maxHp) {
          en.phase2 = false;
          en.summonedMinions = false;
          en.speed = en.baseSpeed;
        }
        this._syncEnemyUI(en);
      }

      // Update brief red-white hit flash emissive on body
      if (en.hitFlashTimer > 0) {
        en.hitFlashTimer = Math.max(0, en.hitFlashTimer - dt);
        const f = en.hitFlashTimer / 0.16;
        for (const m of en.flashMaterials) {
          if (m.emissive) {
            m.emissive.setRGB(0.85 * f, 0.18 * f, 0.14 * f);
            m.emissiveIntensity = 1.0;
          }
        }
      }

      if (en.showBarTimer > 0) en.showBarTimer = Math.max(0, en.showBarTimer - dt);
      if (en.tauntCooldown > 0) en.tauntCooldown = Math.max(0, en.tauntCooldown - dt);
      if (en.attackCooldown > 0) en.attackCooldown = Math.max(0, en.attackCooldown - dt);
      if (en.slamCooldownTimer > 0) en.slamCooldownTimer = Math.max(0, en.slamCooldownTimer - dt);
      if (en.shockwaveCooldown > 0) en.shockwaveCooldown = Math.max(0, en.shockwaveCooldown - dt);
      if (en.spitCooldown > 0) en.spitCooldown = Math.max(0, en.spitCooldown - dt);
      if (en.sprayCooldown > 0) en.sprayCooldown = Math.max(0, en.sprayCooldown - dt);
      if (en.puddleCooldown > 0) en.puddleCooldown = Math.max(0, en.puddleCooldown - dt);

      // Subtle Phase 2 rage pulse on Boss (emerald-cyan for King Slime, crimson-gold for Goblin Chief!)
      if (en.phase2 && en.alive && en.hitFlashTimer <= 0) {
        const pulse = 0.25 + 0.15 * Math.sin(performance.now() * 0.009);
        for (const m of en.flashMaterials) {
          if (m.emissive) {
            if (en.species === 'slime') m.emissive.setRGB(0.14 * pulse, 0.95 * pulse, 0.55 * pulse);
            else m.emissive.setRGB(0.95 * pulse, 0.22 * pulse, 0.08 * pulse);
            m.emissiveIntensity = 1.0;
          }
        }
      }

      // Apply decaying knockback impulse
      if (en.knockVel.lengthSq() > 0.01 && en.alive && en.state !== 'jump_slam' && en.state !== 'boss_shockwave' && en.state !== 'boss_summon' && en.state !== 'boss_slime_spray' && en.state !== 'boss_slime_puddle') {
        en.root.position.addScaledVector(en.knockVel, dt);
        en.knockVel.multiplyScalar(Math.max(0, 1 - dt * 8.5));
      }

      // Death & Respawn lifecycle
      if (en.state === 'death') {
        en.stateTimer += dt;
        if (en.stateTimer >= 2.8) {
          if (world) {
            world.spawnParticles(en.root.position.clone().add(new THREE.Vector3(0, 0.45, 0)), 0x94a3b8, 12, 2.8, 0.09);
          }
          en.root.visible = false;
          if (en.isMinion) {
            // Summoned Boss minions are disposed & removed from array cleanly once killed!
            en.state = 'gone';
            this._disposeEnemyResources(en);
          } else {
            en.state = 'respawn_wait';
            en.respawnTimer = en.tier === 'boss' ? 24.0 : 16.0;
          }
        }
        continue;
      }

      if (en.state === 'gone') continue;

      if (en.state === 'respawn_wait') {
        en.respawnTimer -= dt;
        if (en.respawnTimer <= 0) {
          this._respawnGoblin(en, playerLevel);
          if (world) {
            world.spawnParticles(en.root.position.clone().add(new THREE.Vector3(0, 0.6, 0)), 0x4ade80, 14, 3.2, 0.09);
          }
        }
        continue;
      }

      const distFromHome = Math.hypot(en.root.position.x - en.zone.pos.x, en.root.position.z - en.zone.pos.z);

      // Independent Boss Phase 2 Rage trigger (≤ 60% HP) — kept ABOVE the state chain so it never breaks else-if!
      if (en.tier === 'boss' && en.alive && !en.phase2 && en.hp <= en.maxHp * 0.60) {
        en.phase2 = true;
        en.speed *= 1.15;
        en.shockwaveCooldown = 1.5;
        en.sprayCooldown = Math.min(en.sprayCooldown, 1.0);
        en.puddleCooldown = Math.min(en.puddleCooldown, 2.2);
        this._syncEnemyUI(en);
        if (world) {
          const isSlimeBoss = en.species === 'slime';
          world.spawnSlashWave(en.root.position, 5.2, isSlimeBoss ? 0x22c55e : 0xef4444);
          world.spawnParticles(en.root.position.clone().add(new THREE.Vector3(0, 0.9, 0)), isSlimeBoss ? 0x4ade80 : 0xf97316, 22, 5.0, 0.11);
        }
        if (callbacks.onBossPhase2) callbacks.onBossPhase2(en);
      }

      // State: HIT STAGGER (unbroken if / else if / else chain!)
      if (en.state === 'hit') {
        en.stateTimer += dt;
        if (en.stateTimer >= 0.42) {
          en.state = playerTargetable && distToPlayer < en.aggroRange + 4.0 ? 'chase' : 'patrol';
          en.stateTimer = 0;
          this._playAnim(en, en.state === 'chase' ? 'Run' : 'Walk', { loop: true, fade: 0.10, forceRestart: true });
        }
      }
      // State: TAUNT (brief battle cry before charging — guaranteed clean exit!)
      else if (en.state === 'taunt') {
        if (!en.root.visible) en.root.visible = true;
        en.stateTimer += dt;
        if (playerPos) this._rotateToward(en, playerPos.x, playerPos.z, dt, 10.0);
        if (en.stateTimer >= 0.72) {
          en.stateTimer = 0;
          if (playerTargetable && playerPos && distToPlayer < en.aggroRange + 6.0) {
            en.state = 'chase';
            this._playAnim(en, 'Run', { loop: true, fade: 0.10, forceRestart: true });
          } else {
            en.state = 'patrol';
            en.patrolTarget.copy(en.zone.pos);
            this._playAnim(en, 'Walk', { loop: true, fade: 0.12, forceRestart: true });
          }
        }
      }
      // State: BOSS SKILL #1 — 360° GROUND SHOCKWAVE!
      else if (en.state === 'boss_shockwave') {
        en.stateTimer += dt;
        const impactAt = 1.05;
        const totalDur = 1.55;
        const fillU = Math.min(1.0, en.stateTimer / impactAt);
        en.teleGroup.position.set(en.root.position.x, en.root.position.y + 0.08, en.root.position.z);
        en.teleGroup.scale.setScalar(2.9); // ~6.6m Boss Shockwave radius!
        en.teleGroup.visible = !en.hitFired;
        en.teleFill.scale.setScalar(Math.max(0.08, fillU));
        en.teleOuterMat.opacity = 0.65 + Math.sin(en.stateTimer * 26) * 0.3;
        en.teleFillMat.opacity = 0.16 + fillU * 0.34;

        if (!en.hitFired && en.stateTimer >= impactAt) {
          en.hitFired = true;
          en.teleGroup.visible = false;
          en.teleGroup.scale.setScalar(1.0);
          this._syncEnemyUI(en);

          const waveRadius = 6.6;
          if (world) {
            world.spawnSlashWave(en.root.position, waveRadius, 0xef4444);
            world.spawnParticles(en.root.position.clone().add(new THREE.Vector3(0, 0.3, 0)), 0xf97316, 26, 6.2, 0.12, 9.0);
          }
          const hitPlayer = playerTargetable && playerPos && distToPlayer <= waveRadius && (playerPos.y - en.root.position.y < 1.15);
          if (callbacks.onBossShockwaveImpact) {
            callbacks.onBossShockwaveImpact(en, en.root.position.clone(), hitPlayer);
          }
        }
        if (en.stateTimer >= totalDur) {
          en.state = 'chase';
          en.stateTimer = 0;
          en.hitFired = false;
          en.teleGroup.visible = false;
          en.teleGroup.scale.setScalar(1.0);
          en.shockwaveCooldown = 8.5;
          en.attackCooldown = 0.9;
          this._syncEnemyUI(en);
          this._playAnim(en, 'Run', { loop: true, fade: 0.12, forceRestart: true });
        }
      }
      // State: BOSS SKILL #2 — SUMMON 2 GOBLIN MINIONS (≤ 50% HP, once per fight!)
      else if (en.state === 'boss_summon') {
        en.stateTimer += dt;
        if (!en.hitFired && en.stateTimer >= 0.75) {
          en.hitFired = true;
          en.summonedMinions = true;
          this._syncEnemyUI(en);
          if (world) {
            world.spawnParticles(en.root.position.clone().add(new THREE.Vector3(0, 0.8, 0)), 0x4ade80, 22, 4.8, 0.11);
          }
          for (const side of [-1, 1]) {
            const ang = en.facingAngle + side * (Math.PI * 0.45);
            const sx = en.root.position.x + Math.sin(ang) * 3.4;
            const sz = en.root.position.z + Math.cos(ang) * 3.4;
            const sy = world ? world.getGroundHeight(sx, sz).y : en.root.position.y;
            const minionZone = {
              id: `${en.id}_minion_${Date.now()}_${side > 0 ? 'r' : 'l'}`,
              baseLevel: Math.max(1, en.level - 2),
              tier: 'scout',
              pos: new THREE.Vector3(sx, sy, sz),
              patrolRadius: 5.0,
              isMinion: true,
            };
            const minion = this._createGoblinInstance(minionZone, Math.max(1, playerLevel - 1));
            minion.state = 'chase';
            this._playAnim(minion, 'Run', { loop: true, fade: 0 });
            if (world) world.spawnParticles(minionZone.pos.clone().add(new THREE.Vector3(0, 0.5, 0)), 0x4ade80, 14, 3.2, 0.09);
            this.enemies.push(minion);
          }
          if (callbacks.onBossSummon) callbacks.onBossSummon(en);
        }
        if (en.stateTimer >= 1.25) {
          en.state = 'chase';
          en.stateTimer = 0;
          en.hitFired = false;
          this._syncEnemyUI(en);
          this._playAnim(en, 'Run', { loop: true, fade: 0.12, forceRestart: true });
        }
      }
      // State: CLUB MELEE ATTACK
      else if (en.state === 'attack') {
        en.stateTimer += dt;
        if (playerPos && en.stateTimer < 0.35) this._rotateToward(en, playerPos.x, playerPos.z, dt, 8.0);

        const hitAt = 0.44;
        if (!en.hitFired && en.stateTimer >= hitAt) {
          en.hitFired = true;
          const hitReach = en.tier === 'boss' ? (en.species === 'slime' ? 5.8 : 4.8) : 1.95 * en.scale;
          if (playerTargetable && playerPos && distToPlayer < hitReach) {
            if (callbacks.onEnemyHitPlayer) {
              callbacks.onEnemyHitPlayer(en, en.atk, false, en.root.position);
            }
          }
        }
        if (en.stateTimer >= 0.96) {
          en.state = 'chase';
          en.stateTimer = 0;
          en.attackCooldown = en.tier === 'boss' ? 0.65 : 0.95;
          this._playAnim(en, 'Run', { loop: true, fade: 0.12 });
        }
      }
      // State: BOSS/SIGNATURE SKILL — JUMP SLAM WITH SHATTERED ROCK IMPACT!
      else if (en.state === 'jump_slam') {
        en.stateTimer += dt;
        const progress = en.stateTimer / en.slamDuration; // 48 frames / 24 fps = 2.0s (impact @ f=27 -> 0.5625)

        // Track player slightly during crouch anticipation (0..0.18), then lock leap arc!
        if (progress < 0.18 && playerPos) {
          this._rotateToward(en, playerPos.x, playerPos.z, dt, 10.0);
          en.slamLeapStart.copy(en.root.position);
          const fwd = this._tmpFwd.set(Math.sin(en.facingAngle), 0, Math.cos(en.facingAngle));
          // Leap forward up to 2.6m so the club head (+1.0 * scale in front of goblin) lands RIGHT on the player!
          const desiredTravel = Math.max(0.4, Math.min(2.8, distToPlayer - 1.0 * en.scale));
          en.slamLeapTarget.copy(en.root.position).addScaledVector(fwd, desiredTravel);
          en.slamImpactPos.copy(en.slamLeapTarget).addScaledVector(fwd, 1.0 * en.scale);
          const impactFloor = world ? world.getGroundHeight(en.slamImpactPos.x, en.slamImpactPos.z).y : 0;
          en.teleGroup.position.set(en.slamImpactPos.x, impactFloor + 0.06, en.slamImpactPos.z);
        }

        // Smooth forward airborne glide during frames 9..27 (progress 0.1875 .. 0.5625)
        if (progress >= 0.1875 && progress <= 0.5625) {
          const leapU = (progress - 0.1875) / (0.5625 - 0.1875);
          en.root.position.x = THREE.MathUtils.lerp(en.slamLeapStart.x, en.slamLeapTarget.x, leapU);
          en.root.position.z = THREE.MathUtils.lerp(en.slamLeapStart.z, en.slamLeapTarget.z, leapU);
        }

        // Animate Telegraph Warning Ring filling up until impact!
        if (!en.hitFired) {
          en.teleGroup.visible = true;
          const fillU = Math.min(1.0, progress / 0.5625);
          en.teleFill.scale.setScalar(Math.max(0.08, fillU));
          en.teleOuterMat.opacity = 0.55 + Math.sin(en.stateTimer * 22) * 0.35;
          en.teleFillMat.opacity = 0.18 + fillU * 0.28;
        }

        // IMPACT FRAME — Club smashes rocks / Slime splats green & water droplets!
        if (!en.hitFired && progress >= (en.species === 'slime' ? 0.60 : 0.5625)) {
          en.hitFired = true;
          en.teleGroup.visible = false;
          this._syncEnemyUI(en);

          const isSlime = en.species === 'slime';
          const fwd = this._tmpFwd.set(Math.sin(en.facingAngle), 0, Math.cos(en.facingAngle));
          const impactPt = isSlime
            ? en.root.position.clone()
            : en.root.position.clone().addScaledVector(fwd, 1.0 * en.scale);
          impactPt.y = (world ? world.getGroundHeight(impactPt.x, impactPt.z).y : 0) + 0.08;

          if (world) {
            if (isSlime) {
              world.spawnParticles(impactPt, 0x4ade80, 20, 4.8, 0.11, 10.0);
              world.spawnParticles(impactPt, 0x38bdf8, 14, 4.0, 0.09, 8.5);
            } else {
              world.spawnParticles(impactPt, 0x78716c, 22, 5.4, 0.12, 11.0);
              world.spawnParticles(impactPt, 0xf97316, 12, 4.2, 0.09, 8.0);
            }
          }

          const distImpact = playerPos ? Math.hypot(playerPos.x - impactPt.x, playerPos.z - impactPt.z) : 999;
          const aoeRadius = 2.35 * (0.9 + en.scale * 0.12);
          if (callbacks.onEnemyJumpSlamImpact) {
            callbacks.onEnemyJumpSlamImpact(en, impactPt, distImpact <= aoeRadius && playerTargetable, aoeRadius);
          }
        }

        if (en.stateTimer >= en.slamDuration) {
          en.state = 'chase';
          en.stateTimer = 0;
          en.hitFired = false;
          en.teleGroup.visible = false;
          en.slamCooldownTimer = en.slamCooldown;
          en.attackCooldown = 1.0;
          this._syncEnemyUI(en);
          this._playAnim(en, 'Run', { loop: true, fade: 0.14 });
        }
      }
      // State: REGULAR SLIME SKILL — Throw slime liquid 3× toward player!
      else if (en.state === 'slime_spit3') {
        en.stateTimer += dt;
        if (playerPos) this._rotateToward(en, playerPos.x, playerPos.z, dt, 10.0);
        const shotTimes = [0.22, 0.58, 0.94];
        if (en.spitShotsFired < shotTimes.length && en.stateTimer >= shotTimes[en.spitShotsFired]) {
          en.spitShotsFired += 1;
          this._playAnim(en, 'Attack', { loop: false, forceRestart: true, fade: 0.05, timeScale: 2.0, clampWhenFinished: true });
          if (playerPos) {
            const origin = new THREE.Vector3(en.root.position.x, en.root.position.y + 0.52 * en.scale, en.root.position.z);
            const target = new THREE.Vector3(playerPos.x, playerPos.y + 0.55, playerPos.z);
            this._spawnSlimeGlob(origin, target, 0.72, Math.max(4, Math.round(en.atk * 0.65)), en, 2.4, 0.95);
            if (world) world.spawnParticles(origin, 0x4ade80, 6, 2.4, 0.07, 6.0);
            if (callbacks.onSlimeSpitCast) callbacks.onSlimeSpitCast(en);
          }
        }
        if (en.stateTimer >= 1.28) {
          en.state = 'chase';
          en.stateTimer = 0;
          en.spitShotsFired = 0;
          en.spitCooldown = 5.8 + Math.random() * 2.0;
          this._syncEnemyUI(en);
          this._playAnim(en, 'Run', { loop: true, fade: 0.12, forceRestart: true });
        }
      }
      // State: BOSS SLIME SKILL #1 — Continuous spraying fan of slime globs!
      else if (en.state === 'boss_slime_spray') {
        en.stateTimer += dt;
        if (playerPos) this._rotateToward(en, playerPos.x, playerPos.z, dt, 8.5);
        const chargeEnd = 0.45;
        const sprayEnd = 1.45;
        if (en.stateTimer >= chargeEnd && en.stateTimer <= sprayEnd) {
          if (en.currentAnim !== 'Attack') {
            this._playAnim(en, 'Attack', { loop: true, forceRestart: true, fade: 0.08, timeScale: en.phase2 ? 2.1 : 1.75 });
          }
          en.sprayTimer -= dt;
          if (en.sprayTimer <= 0 && playerPos) {
            en.sprayTimer = en.phase2 ? 0.08 : 0.105;
            const origin = new THREE.Vector3(en.root.position.x, en.root.position.y + 0.62 * en.scale, en.root.position.z);
            const baseAng = Math.atan2(playerPos.x - origin.x, playerPos.z - origin.z);
            const sweep = Math.sin((en.stateTimer - chargeEnd) * 7.5) * 0.56;
            const dist = Math.max(6.0, Math.min(18.0, distToPlayer + 1.8));
            const targetAng = baseAng + sweep + (Math.random() - 0.5) * 0.14;
            const tx = origin.x + Math.sin(targetAng) * dist;
            const tz = origin.z + Math.cos(targetAng) * dist;
            const ty = (world ? world.getGroundHeight(tx, tz).y : playerPos.y) + 0.4;
            this._spawnSlimeGlob(origin, new THREE.Vector3(tx, ty, tz), 0.78, Math.max(6, Math.round(en.atk * 0.55)), en, 2.2 + Math.random() * 1.2, 1.35);
            if (world) world.spawnParticles(origin, 0x38bdf8, 5, 3.0, 0.08, 6.0);
            if (callbacks.onSlimeSpitCast) callbacks.onSlimeSpitCast(en);
          }
        }
        if (en.stateTimer >= sprayEnd + 0.25) {
          en.state = 'chase';
          en.stateTimer = 0;
          en.sprayTimer = 0;
          en.sprayCooldown = en.phase2 ? 5.8 : 7.8;
          this._syncEnemyUI(en);
          this._playAnim(en, 'Run', { loop: true, fade: 0.12, forceRestart: true });
        }
      }
      // State: BOSS SLIME SKILL #2 — Area Sticky Slime Puddles (slow + periodic damage)!
      else if (en.state === 'boss_slime_puddle') {
        en.stateTimer += dt;
        const castAt = 0.68;
        const fillU = Math.min(1.0, en.stateTimer / castAt);
        en.teleGroup.position.set(en.root.position.x, en.root.position.y + 0.08, en.root.position.z);
        en.teleGroup.scale.setScalar(2.6);
        en.teleGroup.visible = !en.hitFired;
        en.teleFill.scale.setScalar(Math.max(0.08, fillU));
        en.teleOuterMat.opacity = 0.6 + Math.sin(en.stateTimer * 22) * 0.28;
        en.teleFillMat.opacity = 0.16 + fillU * 0.3;

        if (!en.hitFired && en.stateTimer >= castAt) {
          en.hitFired = true;
          en.teleGroup.visible = false;
          en.teleGroup.scale.setScalar(1.0);
          this._syncEnemyUI(en);

          const puddleDur = en.phase2 ? 9.5 : 8.0;
          const bossOrigin = new THREE.Vector3(en.root.position.x, en.root.position.y + 0.55 * en.scale, en.root.position.z);
          // 1 large organic sticky puddle directly around King Slime
          this._spawnStickyPuddle(en.root.position, Math.max(4.0, en.scale * 0.92), puddleDur, en, world);
          // 4 surrounding puddles + arcing slime splash globs flying out to feed each pool!
          for (let k = 0; k < 4; k++) {
            const ang = en.facingAngle + (k / 4) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
            const rad = 5.2 + Math.random() * 2.8;
            const px = en.root.position.x + Math.sin(ang) * rad;
            const pz = en.root.position.z + Math.cos(ang) * rad;
            const py = world ? world.getGroundHeight(px, pz).y : en.root.position.y;
            const targetPool = new THREE.Vector3(px, py + 0.15, pz);
            this._spawnStickyPuddle(new THREE.Vector3(px, py, pz), 2.75, puddleDur, en, world);
            this._spawnSlimeGlob(bossOrigin, targetPool, 0.50 + Math.random() * 0.15, Math.max(4, Math.round(en.atk * 0.35)), en, 3.4, 1.15);
            // Extra decorative side droplet
            const ang2 = ang + (Math.random() - 0.5) * 0.55;
            const rad2 = rad * (0.65 + Math.random() * 0.45);
            const sx = en.root.position.x + Math.sin(ang2) * rad2;
            const sz = en.root.position.z + Math.cos(ang2) * rad2;
            const sy = world ? world.getGroundHeight(sx, sz).y : en.root.position.y;
            this._spawnSlimeGlob(bossOrigin, new THREE.Vector3(sx, sy + 0.1, sz), 0.42 + Math.random() * 0.18, 0, en, 2.8, 0.72);
          }
          if (world) {
            world.spawnSlashWave(en.root.position, 6.4, 0x4ade80);
            world.spawnParticles(en.root.position.clone().add(new THREE.Vector3(0, 0.4, 0)), 0x4ade80, 26, 6.2, 0.12, 9.0);
            world.spawnParticles(en.root.position.clone().add(new THREE.Vector3(0, 0.5, 0)), 0x2dd4bf, 16, 5.2, 0.10, 7.5);
          }
          if (callbacks.onSlimePuddleCast) callbacks.onSlimePuddleCast(en);
        }
        if (en.stateTimer >= castAt + 0.55) {
          en.state = 'chase';
          en.stateTimer = 0;
          en.hitFired = false;
          en.teleGroup.visible = false;
          en.teleGroup.scale.setScalar(1.0);
          en.puddleCooldown = en.phase2 ? 8.8 : 11.2;
          this._syncEnemyUI(en);
          this._playAnim(en, 'Run', { loop: true, fade: 0.12, forceRestart: true });
        }
      }
      // State: CHASE
      else if (en.state === 'chase') {
        const tooFarVertically = Math.abs(en.root.position.y - en.zone.pos.y) > 12.0;
        if (!playerTargetable || !playerPos || distToPlayer > this.leashRange + 4.0 || distFromHome > this.leashRange || tooFarVertically) {
          en.state = 'patrol';
          en.stateTimer = 0;
          en.patrolTarget.copy(en.zone.pos);
          this._playAnim(en, 'Walk', { loop: true, fade: 0.18 });
        } else {
          this._rotateToward(en, playerPos.x, playerPos.z, dt, 10.0);

          // ---- BOSS SLIME SKILLS ----
          if (en.species === 'slime' && en.tier === 'boss' && en.puddleCooldown <= 0 && distToPlayer <= 15.5) {
            en.state = 'boss_slime_puddle';
            en.stateTimer = 0;
            en.hitFired = false;
            this._syncEnemyUI(en);
            this._playAnim(en, 'JumpSlam', { loop: false, forceRestart: true, fade: 0.08, timeScale: 1.25 });
          } else if (en.species === 'slime' && en.tier === 'boss' && en.sprayCooldown <= 0 && distToPlayer <= 16.5) {
            en.state = 'boss_slime_spray';
            en.stateTimer = 0;
            en.sprayTimer = 0;
            this._syncEnemyUI(en);
            this._playAnim(en, 'Idle', { loop: true, forceRestart: true, fade: 0.08 });
            if (callbacks.onSlimeSprayStart) callbacks.onSlimeSprayStart(en);
          }
          // ---- REGULAR SLIME SKILL: 3× LIQUID THROW ----
          else if (en.species === 'slime' && en.tier !== 'boss' && en.spitCooldown <= 0 && distToPlayer >= 3.8 && distToPlayer <= 15.0) {
            en.state = 'slime_spit3';
            en.stateTimer = 0;
            en.spitShotsFired = 0;
            this._syncEnemyUI(en);
            this._playAnim(en, 'Idle', { loop: true, fade: 0.08 });
          }
          // ---- BOSS GOBLIN SKILLS ----
          // Trigger Boss Phase 2 Minion Summon (≤ 50% HP, once!)
          else if (en.species !== 'slime' && en.tier === 'boss' && en.phase2 && !en.summonedMinions && en.hp <= en.maxHp * 0.50 && distToPlayer <= 14.0) {
            en.state = 'boss_summon';
            en.stateTimer = 0;
            en.hitFired = false;
            this._syncEnemyUI(en);
            this._playAnim(en, 'Taunt', { loop: false, forceRestart: true, fade: 0.08, timeScale: 1.05, clampWhenFinished: true });
            if (callbacks.onEnemyAggro) callbacks.onEnemyAggro(en);
          }
          // Trigger Boss 360° Ground Shockwave!
          else if (en.species !== 'slime' && en.tier === 'boss' && en.phase2 && en.shockwaveCooldown <= 0 && distToPlayer <= 8.0) {
            en.state = 'boss_shockwave';
            en.stateTimer = 0;
            en.hitFired = false;
            this._syncEnemyUI(en);
            this._playAnim(en, 'Taunt', { loop: false, forceRestart: true, fade: 0.08, timeScale: 0.9, clampWhenFinished: true });
            if (callbacks.onEnemyStartSlam) callbacks.onEnemyStartSlam(en);
          }
          // Trigger signature JUMP-SLAM SKILL at medium range when off cooldown!
          else if (en.slamCooldownTimer <= 0 && distToPlayer >= 2.1 && distToPlayer <= 6.2) {
            const slamKey = en.actions.has('Skill_JumpSlam') ? 'Skill_JumpSlam' : 'JumpSlam';
            en.state = 'jump_slam';
            en.stateTimer = 0;
            en.hitFired = false;
            en.slamLeapStart.copy(en.root.position);
            const clip = en.actions.get(slamKey)?.getClip();
            en.slamDuration = clip ? clip.duration : (en.species === 'slime' ? 1.67 : 2.0);
            this._syncEnemyUI(en);
            this._playAnim(en, slamKey, { loop: false, forceRestart: true, fade: 0.08 });
            if (callbacks.onEnemyStartSlam) callbacks.onEnemyStartSlam(en);
          }
          // Close-range melee smash / slime headbutt!
          else if (distToPlayer <= (en.tier === 'boss' ? (en.species === 'slime' ? 5.2 : 4.2) : 1.65 * en.scale) && en.attackCooldown <= 0) {
            en.state = 'attack';
            en.stateTimer = 0;
            en.hitFired = false;
            const useCombo = en.actions.has('Attack_Combo') && Math.random() < 0.35;
            const atkKey = useCombo ? 'Attack_Combo' : 'Attack';
            const atkClip = en.actions.get(atkKey)?.getClip();
            const atkSpeed = atkClip ? Math.max(0.95, atkClip.duration / 0.96) : 1.15;
            this._playAnim(en, atkKey, { loop: false, forceRestart: true, fade: 0.08, timeScale: atkSpeed, clampWhenFinished: true });
          } else if (distToPlayer > (en.tier === 'boss' ? 3.2 : 1.35 * en.scale)) {
            const dir = this._tmpDir.set(playerPos.x - en.root.position.x, 0, playerPos.z - en.root.position.z).normalize();
            en.root.position.addScaledVector(dir, en.speed * dt);
            this._playAnim(en, 'Run', { loop: true, fade: 0.14 });
          } else {
            this._playAnim(en, 'Idle', { loop: true, fade: 0.14 });
          }
        }
      }
      // State: PATROL
      else {
        if (playerTargetable && playerPos && distToPlayer < en.aggroRange) {
          en.showBarTimer = 6.0;
          en.stateTimer = 0;
          if (en.tauntCooldown <= 0 && en.actions.has('Taunt')) {
            en.state = 'taunt';
            en.tauntCooldown = 12.0; // Never spam/loop Taunt back-to-back!
            this._playAnim(en, 'Taunt', { loop: false, forceRestart: true, fade: 0.08, timeScale: 1.35, clampWhenFinished: true });
            if (callbacks.onEnemyAggro) callbacks.onEnemyAggro(en);
          } else {
            en.state = 'chase';
            this._playAnim(en, 'Run', { loop: true, fade: 0.10, forceRestart: true });
          }
        } else {
          const toTarget = this._tmpDir.set(en.patrolTarget.x - en.root.position.x, 0, en.patrolTarget.z - en.root.position.z);
          const dPat = toTarget.length();
          if (dPat < 0.45) {
            this._playAnim(en, 'Idle', { loop: true, fade: 0.18 });
            en.patrolWait -= dt;
            if (en.patrolWait <= 0) {
              const ang = Math.random() * Math.PI * 2;
              const rad = Math.random() * en.zone.patrolRadius;
              en.patrolTarget.set(en.zone.pos.x + Math.cos(ang) * rad, 0, en.zone.pos.z + Math.sin(ang) * rad);
              en.patrolWait = 1.6 + Math.random() * 2.2;
            }
          } else {
            toTarget.divideScalar(dPat);
            this._rotateToward(en, en.patrolTarget.x, en.patrolTarget.z, dt, 6.0);
            en.root.position.addScaledVector(toTarget, 1.55 * dt);
            this._playAnim(en, 'Walk', { loop: true, fade: 0.16 });
          }

          // Anti-stuck safeguard: if an enemy falls under a cliff/hill while returning home, return it to spawn!
          const heightDiffHome = Math.abs(en.root.position.y - en.zone.pos.y);
          if ((heightDiffHome > 8.0 && distFromHome > 6.0) || distFromHome > en.zone.patrolRadius + 8.0) {
            en.stuckTimer += dt;
            if (en.stuckTimer >= (heightDiffHome > 8.0 ? 2.5 : 4.5)) {
              en.stuckTimer = 0;
              en.root.position.copy(en.zone.pos);
              en.patrolTarget.copy(en.zone.pos);
              en.lastGroundX = en.zone.pos.x;
              en.lastGroundZ = en.zone.pos.z;
              if (world) {
                world.spawnParticles(en.zone.pos.clone().add(new THREE.Vector3(0, 0.7, 0)), 0x4ade80, 12, 3.0, 0.09);
              }
            }
          } else {
            en.stuckTimer = 0;
          }
        }
      }

      // Clamp Goblin safely inside active world bounds & outside Rumah Heru walls
      if (this.isSavana) {
        en.root.position.x = Math.max(-this.maxBound, Math.min(this.maxBound, en.root.position.x));
        en.root.position.z = Math.max(-this.maxBound, Math.min(this.maxBound, en.root.position.z));
      } else {
        const rIsland = Math.hypot(en.root.position.x, en.root.position.z);
        if (rIsland > this.maxBound) {
          en.root.position.x *= this.maxBound / rIsland;
          en.root.position.z *= this.maxBound / rIsland;
        }
      }
      if (world) {
        world.resolveHouseCollision(en.root.position, false);
        if (world.resolveObstacleCollision) {
          world.resolveObstacleCollision(en.root.position, 0.35 * (en.scale || 1));
        }
        const gxDiff = en.root.position.x - en.lastGroundX;
        const gzDiff = en.root.position.z - en.lastGroundZ;
        if (gxDiff * gxDiff + gzDiff * gzDiff > 0.12) {
          en.root.position.y = world.getGroundHeight(en.root.position.x, en.root.position.z).y;
          en.lastGroundX = en.root.position.x;
          en.lastGroundZ = en.root.position.z;
        }
      }
    }

    // Prune fully disposed boss minions so this.enemies never grows unboundedly
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      if (this.enemies[i].state === 'gone') {
        this.enemies.splice(i, 1);
      }
    }

    // Soft separation between living Goblins so they never stack on the exact same pixel!
    for (let i = 0; i < this.enemies.length; i++) {
      const a = this.enemies[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < this.enemies.length; j++) {
        const b = this.enemies[j];
        if (!b.alive) continue;
        const dx = b.root.position.x - a.root.position.x;
        const dz = b.root.position.z - a.root.position.z;
        const dist = Math.hypot(dx, dz);
        const minSep = 0.85 * (a.scale + b.scale) * 0.5;
        if (dist > 0.001 && dist < minSep) {
          const push = (minSep - dist) * 0.5;
          const nx = dx / dist;
          const nz = dz / dist;
          a.root.position.x -= nx * push;
          a.root.position.z -= nz * push;
          b.root.position.x += nx * push;
          b.root.position.z += nz * push;
        }
      }
    }

    // Update arcing slime liquid projectiles & bubbling sticky ground puddles!
    this._updateSlimeFX(dt, playerPos, playerTargetable, world, callbacks);
  }

  _spawnSlimeGlob(origin, targetPos, flightTime, damage, attacker, arcLift = 2.4, scale = 1.0) {
    const mesh = new THREE.Mesh(this._slimeGlobGeo, this._slimeGlobMat);
    mesh.position.copy(origin);
    mesh.scale.setScalar(scale);
    this.group.add(mesh);

    const gravity = 14.0;
    const t = Math.max(0.35, flightTime);
    const vx = (targetPos.x - origin.x) / t;
    const vz = (targetPos.z - origin.z) / t;
    const vy = (targetPos.y - origin.y + 0.5 * gravity * t * t) / t + arcLift * 0.12;

    this._slimeProjectiles.push({
      mesh,
      vel: new THREE.Vector3(vx, vy, vz),
      gravity,
      life: t + 1.2,
      damage,
      attacker,
      trailTimer: 0,
    });
  }

  _createSlimePuddleTexture() {
    const size = 256;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    const cx = size / 2;
    const cy = size / 2;

    // Draw organic multi-lobed viscous splatter silhouette (no rigid circle!)
    const traceBlob = (scale, phase) => {
      ctx.beginPath();
      const steps = 64;
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const wobble = 1.0
          + 0.13 * Math.sin(a * 5 + phase)
          + 0.08 * Math.cos(a * 8 - phase * 1.3)
          + 0.05 * Math.sin(a * 11 + phase * 0.7);
        const r = (size * 0.38) * scale * wobble;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    };

    // Dark viscous outer rim
    traceBlob(1.06, 0.4);
    ctx.fillStyle = 'rgba(6, 78, 59, 0.85)';
    ctx.fill();

    // Rich toxic emerald-to-lime-to-turquoise liquid core
    traceBlob(0.98, 0.4);
    const grad = ctx.createRadialGradient(cx - 14, cy - 16, 12, cx, cy, size * 0.43);
    grad.addColorStop(0.0, 'rgba(134, 239, 172, 0.96)');
    grad.addColorStop(0.38, 'rgba(34, 197, 94, 0.92)');
    grad.addColorStop(0.75, 'rgba(13, 148, 136, 0.88)');
    grad.addColorStop(1.0, 'rgba(6, 95, 70, 0.78)');
    ctx.fillStyle = grad;
    ctx.fill();

    // Organic satellite droplets around the splatter
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + 0.3;
      const dist = size * (0.40 + (i % 3) * 0.035);
      const r = 6 + (i % 4) * 3.2;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a) * dist, cy + Math.sin(a) * dist, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(52, 211, 153, 0.82)';
      ctx.fill();
    }

    // Wet glossy specular sheen streaks
    ctx.save();
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = '#dcfce7';
    ctx.beginPath();
    ctx.ellipse(cx - 32, cy - 30, 34, 12, -0.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx + 36, cy + 28, 22, 8, -0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  _createSlimeSwirlTexture() {
    const size = 256;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    const cx = size / 2;
    const cy = size / 2;
    ctx.lineCap = 'round';

    for (let arm = 0; arm < 3; arm++) {
      const base = (arm / 3) * Math.PI * 2;
      ctx.beginPath();
      for (let t = 0; t <= 28; t++) {
        const u = t / 28;
        const a = base + u * Math.PI * 1.15;
        const r = 18 + u * 72;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (t === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = arm % 2 === 0 ? 'rgba(187, 247, 208, 0.65)' : 'rgba(94, 234, 212, 0.55)';
      ctx.lineWidth = 7;
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  _spawnStickyPuddle(pos, radius, duration, attacker, world) {
    const y = (world ? world.getGroundHeight(pos.x, pos.z).y : pos.y) + 0.08;
    const grp = new THREE.Group();
    grp.position.set(pos.x, y, pos.z);
    grp.rotation.y = Math.random() * Math.PI * 2;

    const fillMat = new THREE.MeshBasicMaterial({
      map: this._slimePuddleTex, transparent: true, opacity: 0.90,
      side: THREE.DoubleSide, depthWrite: false,
    });
    const swirlMat = new THREE.MeshBasicMaterial({
      map: this._slimeSwirlTex, transparent: true, opacity: 0.52,
      side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x6ee7b7, transparent: true, opacity: 0.55,
      side: THREE.DoubleSide, depthWrite: false,
    });

    const fill = new THREE.Mesh(this._slimePuddleGeo, fillMat);
    const swirl = new THREE.Mesh(this._slimeSwirlGeo, swirlMat);
    swirl.position.y = 0.015;
    const ring = new THREE.Mesh(this._slimePuddleRingGeo, ringMat);
    ring.position.y = 0.008;
    grp.add(fill, swirl, ring);

    // 4 glossy 3D rising & popping slime dome bubbles inside each puddle!
    const bubbleMat = new THREE.MeshStandardMaterial({
      color: 0x86efac, emissive: 0x10b981, emissiveIntensity: 0.35,
      roughness: 0.10, metalness: 0.05, transparent: true, opacity: 0.86,
    });
    const bubbles = [];
    for (let b = 0; b < 4; b++) {
      const bm = new THREE.Mesh(this._slimeBubbleGeo, bubbleMat);
      const ba = Math.random() * Math.PI * 2;
      const br = 0.18 + Math.random() * 0.58;
      bm.position.set(Math.cos(ba) * br, 0.01, Math.sin(ba) * br);
      grp.add(bm);
      bubbles.push({
        mesh: bm,
        phase: Math.random(),
        speed: 0.55 + Math.random() * 0.45,
        maxScale: 0.65 + Math.random() * 0.85,
      });
    }

    grp.scale.setScalar(0.15);
    this.group.add(grp);

    // Keep max 12 active puddles so GPU cost stays negligible
    if (this._slimePuddles.length >= 12) {
      const oldest = this._slimePuddles.shift();
      this._removeStickyPuddle(oldest);
    }

    this._slimePuddles.push({
      group: grp,
      swirl,
      ring,
      fillMat,
      swirlMat,
      ringMat,
      bubbleMat,
      bubbles,
      radius,
      life: duration,
      maxLife: duration,
      tickTimer: 0.35,
      bubbleTimer: 0.15,
      attacker,
    });
  }

  _removeStickyPuddle(p) {
    p.fillMat.dispose();
    p.swirlMat.dispose();
    p.ringMat.dispose();
    p.bubbleMat.dispose();
    if (p.group.parent) p.group.parent.remove(p.group);
  }

  getStickySlowFactor(playerPos) {
    if (!playerPos || this._slimePuddles.length === 0) return 1.0;
    for (let i = 0; i < this._slimePuddles.length; i++) {
      const p = this._slimePuddles[i];
      const dx = playerPos.x - p.group.position.x;
      const dz = playerPos.z - p.group.position.z;
      if (dx * dx + dz * dz <= p.radius * p.radius && Math.abs(playerPos.y - p.group.position.y) < 1.5) {
        return 0.48; // 52% slow while standing in sticky slime!
      }
    }
    return 1.0;
  }

  _updateSlimeFX(dt, playerPos, playerTargetable, world, callbacks) {
    // 1. Arcing slime liquid projectiles
    for (let i = this._slimeProjectiles.length - 1; i >= 0; i--) {
      const g = this._slimeProjectiles[i];
      g.life -= dt;
      g.vel.y -= g.gravity * dt;
      g.mesh.position.addScaledVector(g.vel, dt);

      g.trailTimer -= dt;
      if (g.trailTimer <= 0 && world) {
        g.trailTimer = 0.06;
        world.spawnParticles(g.mesh.position, 0x4ade80, 1, 0.5, 0.055, 2.0);
      }

      let hit = false;
      if (playerTargetable && playerPos) {
        const dx = g.mesh.position.x - playerPos.x;
        const dz = g.mesh.position.z - playerPos.z;
        const dy = g.mesh.position.y - (playerPos.y + 0.65);
        if (dx * dx + dz * dz < 0.85 * 0.85 && Math.abs(dy) < 0.95) {
          hit = true;
          if (world) world.spawnParticles(g.mesh.position, 0x4ade80, 10, 3.2, 0.08, 7.0);
          if (callbacks.onSlimeSpitHit && g.damage > 0) {
            callbacks.onSlimeSpitHit(g.attacker, g.damage, g.mesh.position.clone());
          }
        }
      }

      const groundY = world ? world.getGroundHeight(g.mesh.position.x, g.mesh.position.z).y : 0;
      if (hit || g.life <= 0 || g.mesh.position.y <= groundY + 0.05) {
        if (!hit && world && g.mesh.position.y <= groundY + 0.15) {
          world.spawnParticles(new THREE.Vector3(g.mesh.position.x, groundY + 0.1, g.mesh.position.z), 0x4ade80, 6, 2.2, 0.07, 6.0);
        }
        if (g.mesh.parent) g.mesh.parent.remove(g.mesh);
        this._slimeProjectiles.splice(i, 1);
      }
    }

    // 2. Bubbling sticky ground puddles
    for (let i = this._slimePuddles.length - 1; i >= 0; i--) {
      const p = this._slimePuddles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this._removeStickyPuddle(p);
        this._slimePuddles.splice(i, 1);
        continue;
      }
      const age = p.maxLife - p.life;
      const grow = Math.min(1.0, age / 0.35);
      const ease = 1 - Math.pow(1 - grow, 3);
      const pulse = 1.0 + Math.sin(age * 3.8) * 0.03;
      p.group.scale.set(p.radius * ease * pulse, 1.0, p.radius * ease * (1.0 - Math.sin(age * 3.8) * 0.025));

      // Rotate inner viscous swirl & pulse glowing border
      p.swirl.rotation.y += dt * 0.68;
      p.ring.scale.setScalar(0.95 + Math.sin(age * 4.5) * 0.06);

      const fade = p.life < 1.6 ? Math.max(0, p.life / 1.6) : 1.0;
      p.fillMat.opacity = 0.90 * fade;
      p.swirlMat.opacity = 0.52 * fade;
      p.ringMat.opacity = (0.45 + Math.sin(age * 4.5) * 0.15) * fade;
      p.bubbleMat.opacity = 0.86 * fade;

      // Animate 3D rising/popping glossy jelly bubbles on top of the puddle!
      for (const b of p.bubbles) {
        b.phase += dt * b.speed;
        if (b.phase >= 1.0) {
          b.phase = 0;
          const ba = Math.random() * Math.PI * 2;
          const br = 0.15 + Math.random() * 0.62;
          b.mesh.position.set(Math.cos(ba) * br, 0.01, Math.sin(ba) * br);
          if (world && fade > 0.3) {
            const wp = new THREE.Vector3(
              p.group.position.x + b.mesh.position.x * p.radius * 0.85,
              p.group.position.y + 0.14,
              p.group.position.z + b.mesh.position.z * p.radius * 0.85
            );
            world.spawnParticles(wp, 0x86efac, 2, 1.4, 0.055, 4.5);
          }
        }
        const u = b.phase;
        const s = Math.sin(u * Math.PI * 0.92) * b.maxScale;
        const scXZ = Math.max(0.01, s / Math.max(0.6, p.radius * 0.35));
        b.mesh.scale.set(scXZ, Math.max(0.01, s * 1.15), scXZ);
      }

      p.bubbleTimer -= dt;
      if (p.bubbleTimer <= 0 && world) {
        p.bubbleTimer = 0.38 + Math.random() * 0.35;
        const a = Math.random() * Math.PI * 2;
        const r = Math.random() * p.radius * 0.85;
        const bp = new THREE.Vector3(p.group.position.x + Math.cos(a) * r, p.group.position.y + 0.08, p.group.position.z + Math.sin(a) * r);
        world.spawnParticles(bp, 0x86efac, 1, 1.3, 0.07, 4.0);
      }

      if (playerTargetable && playerPos) {
        const dx = playerPos.x - p.group.position.x;
        const dz = playerPos.z - p.group.position.z;
        if (dx * dx + dz * dz <= p.radius * p.radius && Math.abs(playerPos.y - p.group.position.y) < 1.5) {
          p.tickTimer -= dt;
          if (p.tickTimer <= 0) {
            p.tickTimer = 0.95;
            if (callbacks.onSlimePuddleTick) {
              callbacks.onSlimePuddleTick(p.attacker, Math.max(4, Math.round((p.attacker?.atk || 12) * 0.32)), p.group.position.clone());
            }
          }
        }
      }
    }
  }

  // Project lightweight 2D HTML overhead HP/Level plates above each visible Goblin
  updateScreenUI(camera, playerPos) {
    if (this.disposed) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    for (const en of this.enemies) {
      if (!en.uiEl) continue;
      if (!en.alive) {
        en.uiEl.style.display = 'none';
        continue;
      }
      const distPlayer = playerPos ? en.root.position.distanceTo(playerPos) : 0;
      const plateRange = this.isSavana ? 38.0 : 16.5;
      const bossRange = this.isSavana ? 58.0 : 999.0;
      const shouldShow = distPlayer < plateRange || en.showBarTimer > 0 || (en.tier === 'boss' && distPlayer < bossRange);
      if (!shouldShow) {
        en.uiEl.style.display = 'none';
        continue;
      }
      this._tmpProj.set(en.root.position.x, en.root.position.y + 1.18 * en.scale, en.root.position.z);
      this._tmpProj.project(camera);
      if (this._tmpProj.z > 1.0) {
        en.uiEl.style.display = 'none';
        continue;
      }
      const sx = (this._tmpProj.x * 0.5 + 0.5) * w;
      const sy = (-this._tmpProj.y * 0.5 + 0.5) * h;
      if (sx < -80 || sx > w + 80 || sy < -60 || sy > h + 60) {
        en.uiEl.style.display = 'none';
        continue;
      }
      en.uiEl.style.display = 'flex';
      en.uiEl.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
    }
  }

  _disposeEnemyResources(en) {
    en.mixer.stopAllAction();
    en.mixer.uncacheRoot(en.model);
    for (const m of en.flashMaterials) m.dispose();
    en.teleOuterMat.dispose();
    en.teleFillMat.dispose();
    if (en.root.parent) en.root.parent.remove(en.root);
    if (en.teleGroup.parent) en.teleGroup.parent.remove(en.teleGroup);
    if (en.uiEl && en.uiEl.parentNode) en.uiEl.parentNode.removeChild(en.uiEl);
    en.uiEl = null;
  }

  // Full zero-leak GPU & DOM cleanup on entering Rumah Heru or unloading page!
  dispose() {
    this.disposed = true;
    for (const en of this.enemies) {
      this._disposeEnemyResources(en);
    }
    this.enemies = [];
    for (const g of this._slimeProjectiles) {
      if (g.mesh.parent) g.mesh.parent.remove(g.mesh);
    }
    this._slimeProjectiles = [];
    for (const p of this._slimePuddles) {
      this._removeStickyPuddle(p);
    }
    this._slimePuddles = [];
    this._slimeGlobGeo.dispose();
    this._slimeGlobMat.dispose();
    this._slimePuddleGeo.dispose();
    this._slimeSwirlGeo.dispose();
    this._slimePuddleRingGeo.dispose();
    this._slimeBubbleGeo.dispose();
    this._slimePuddleTex.dispose();
    this._slimeSwirlTex.dispose();
    this._teleOuterGeo.dispose();
    this._teleFillGeo.dispose();
    if (this.group.parent) this.group.parent.remove(this.group);
    this.group.clear();
  }
}
