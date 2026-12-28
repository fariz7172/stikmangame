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
    this._tmpProj = new THREE.Vector3();
    this._tmpFwd = new THREE.Vector3();
    this._tmpDir = new THREE.Vector3();
  }

  async init(playerLevel = 1, env = null) {
    const asset = await loadCachedGLTF(GOBLIN_MODEL_URL);
    if (this.disposed) return;

    this._asset = asset;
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

  _createGoblinInstance(zone, playerLevel) {
    const lv = this._computeSpawnLevel(zone, playerLevel);
    const stats = calcEnemyStats(lv, zone.tier);

    const root = new THREE.Group();
    root.name = `Enemy_${zone.id}`;
    const model = SkeletonUtils.clone(this._asset.scene);

    // Clone ONLY the Goblin body material so each Goblin can flash red independently on hit,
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

    // AnimationMixer + all 11 goblin_* actions
    const mixer = new THREE.AnimationMixer(model);
    const actions = new Map();
    for (const clip of this._asset.animations) {
      const shortName = clip.name.startsWith('goblin_') ? clip.name.slice('goblin_'.length) : clip.name;
      actions.set(shortName, mixer.clipAction(clip));
    }

    // Ground Telegraph Warning Ring for goblin_Skill_JumpSlam!
    const teleGroup = new THREE.Group();
    const teleOuterMat = new THREE.MeshBasicMaterial({
      color: 0xef4444, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false,
    });
    const teleFillMat = new THREE.MeshBasicMaterial({
      color: 0xf97316, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false,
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
    uiEl.className = `enemy-plate tier-${stats.tier}`;
    uiEl.innerHTML = `
      <div class="ep-head">
        <span class="ep-lv">Lv.${stats.level}</span>
        <span class="ep-name">${stats.title}</span>
      </div>
      <div class="ep-bar-track"><div class="ep-bar-fill" style="width:100%"></div></div>
      <div class="ep-skill-tag hidden">⚠️ JUMP SLAM!</div>
    `;
    if (this.overlayContainer) this.overlayContainer.appendChild(uiEl);

    const enemy = {
      id: zone.id,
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

    // Safely stop all other stale/fading actions so rapid state changes (Taunt -> Chase -> Walk)
    // can NEVER freeze blend weights at 0 or lock the Goblin in a Taunt pose!
    for (const act of enemy.actions.values()) {
      if (act !== next && act.isRunning()) {
        if (fade > 0 && act === enemy.activeAction) {
          act.fadeOut(fade);
        } else {
          act.stop();
        }
      }
    }

    next.reset();
    next.enabled = true;
    next.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    next.clampWhenFinished = !loop && clampWhenFinished;
    next.setEffectiveTimeScale(timeScale);
    next.setEffectiveWeight(1.0);
    if (fade > 0 && enemy.activeAction && enemy.activeAction !== next) {
      next.fadeIn(fade);
    }
    next.play();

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
    );
    if (enemy.state === 'boss_shockwave') enemy.uiSkill.textContent = '⚠️ SHOCKWAVE 360°!';
    else if (enemy.state === 'boss_summon') enemy.uiSkill.textContent = '👑 MEMANGGIL PASUKAN!';
    else enemy.uiSkill.textContent = '⚠️ JUMP SLAM!';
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
    this._syncEnemyUI(enemy);

    if (knockDir) {
      const kScale = enemy.tier === 'boss' ? 1.8 : 3.2;
      enemy.knockVel.copy(knockDir).setY(0).normalize().multiplyScalar(kScale);
    }

    // Wake up patrolling Goblin immediately when shot from afar!
    if (enemy.state === 'patrol' || enemy.state === 'taunt') {
      enemy.state = 'chase';
      enemy.stateTimer = 0;
      this._playAnim(enemy, 'Run', { loop: true, fade: 0.1 });
    }

    if (enemy.hp <= 0) {
      enemy.alive = false;
      enemy.state = 'death';
      enemy.stateTimer = 0;
      enemy.teleGroup.visible = false;
      this._syncEnemyUI(enemy);
      this._playAnim(enemy, 'Death', { loop: false, forceRestart: true, fade: 0.08, clampWhenFinished: true });

      // Roll bonus loot drop (ammo or wood)!
      let dropLoot = null;
      const roll = Math.random();
      if (enemy.tier === 'boss') {
        dropLoot = { ammoKey: 'ak43', amount: 15, label: '+15 Peluru AK-43 🔥' };
      } else if (roll < 0.30) {
        dropLoot = { ammoKey: 'pistol', amount: 6, label: '+6 Peluru Pistol 🔹' };
      } else if (roll < 0.52) {
        dropLoot = { ammoKey: 'bow', amount: 4, label: '+4 Anak Panah 🏹' };
      } else if (roll < 0.68) {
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
    const lv = this._computeSpawnLevel(enemy.zone, playerLevel);
    const stats = calcEnemyStats(lv, enemy.zone.tier);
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

      // Update brief red-white hit flash emissive on Goblin body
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

      // Subtle crimson-gold Phase 2 rage pulse on Goblin Chief!
      if (en.phase2 && en.alive && en.hitFlashTimer <= 0) {
        const pulse = 0.25 + 0.15 * Math.sin(performance.now() * 0.009);
        for (const m of en.flashMaterials) {
          if (m.emissive) {
            m.emissive.setRGB(0.95 * pulse, 0.22 * pulse, 0.08 * pulse);
            m.emissiveIntensity = 1.0;
          }
        }
      }

      // Apply decaying knockback impulse
      if (en.knockVel.lengthSq() > 0.01 && en.alive && en.state !== 'jump_slam' && en.state !== 'boss_shockwave' && en.state !== 'boss_summon') {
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
            // Summoned Boss minions disappear cleanly once killed instead of respawning forever!
            en.state = 'gone';
            if (en.uiEl && en.uiEl.parentNode) en.uiEl.parentNode.removeChild(en.uiEl);
            en.uiEl = null;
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
        this._syncEnemyUI(en);
        if (world) {
          world.spawnSlashWave(en.root.position, 5.2, 0xef4444);
          world.spawnParticles(en.root.position.clone().add(new THREE.Vector3(0, 0.9, 0)), 0xf97316, 22, 5.0, 0.11);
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
          const hitReach = en.tier === 'boss' ? 4.8 : 1.95 * en.scale;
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

        // IMPACT FRAME (frame 27 / 48 = 0.5625) — Club smashes ground & glTF 3D rocks shatter outward!
        if (!en.hitFired && progress >= 0.5625) {
          en.hitFired = true;
          en.teleGroup.visible = false;
          this._syncEnemyUI(en);

          const fwd = this._tmpFwd.set(Math.sin(en.facingAngle), 0, Math.cos(en.facingAngle));
          const impactPt = en.root.position.clone().addScaledVector(fwd, 1.0 * en.scale);
          impactPt.y = (world ? world.getGroundHeight(impactPt.x, impactPt.z).y : 0) + 0.08;

          // Spawn extra dust/pebble sparks around the glTF-native 3D crater & 16 flying rocks!
          if (world) {
            world.spawnParticles(impactPt, 0x78716c, 22, 5.4, 0.12, 11.0);
            world.spawnParticles(impactPt, 0xf97316, 12, 4.2, 0.09, 8.0);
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
      // State: CHASE
      else if (en.state === 'chase') {
        if (!playerTargetable || !playerPos || distToPlayer > this.leashRange + 4.0 || distFromHome > this.leashRange) {
          en.state = 'patrol';
          en.stateTimer = 0;
          en.patrolTarget.copy(en.zone.pos);
          this._playAnim(en, 'Walk', { loop: true, fade: 0.18 });
        } else {
          this._rotateToward(en, playerPos.x, playerPos.z, dt, 10.0);

          // Trigger Boss Phase 2 Minion Summon (≤ 50% HP, once!)
          if (en.tier === 'boss' && en.phase2 && !en.summonedMinions && en.hp <= en.maxHp * 0.50 && distToPlayer <= 14.0) {
            en.state = 'boss_summon';
            en.stateTimer = 0;
            en.hitFired = false;
            this._syncEnemyUI(en);
            this._playAnim(en, 'Taunt', { loop: false, forceRestart: true, fade: 0.08, timeScale: 1.05, clampWhenFinished: true });
            if (callbacks.onEnemyAggro) callbacks.onEnemyAggro(en);
          }
          // Trigger Boss 360° Ground Shockwave!
          else if (en.tier === 'boss' && en.phase2 && en.shockwaveCooldown <= 0 && distToPlayer <= 8.0) {
            en.state = 'boss_shockwave';
            en.stateTimer = 0;
            en.hitFired = false;
            this._syncEnemyUI(en);
            this._playAnim(en, 'Taunt', { loop: false, forceRestart: true, fade: 0.08, timeScale: 0.9, clampWhenFinished: true });
            if (callbacks.onEnemyStartSlam) callbacks.onEnemyStartSlam(en);
          }
          // Trigger signature JUMP-SLAM SKILL at medium range when off cooldown!
          else if (en.slamCooldownTimer <= 0 && distToPlayer >= 2.1 && distToPlayer <= 6.2) {
            en.state = 'jump_slam';
            en.stateTimer = 0;
            en.hitFired = false;
            en.slamLeapStart.copy(en.root.position);
            const clip = en.actions.get('Skill_JumpSlam')?.getClip();
            en.slamDuration = clip ? clip.duration : 2.0;
            this._syncEnemyUI(en);
            this._playAnim(en, 'Skill_JumpSlam', { loop: false, forceRestart: true, fade: 0.08 });
            if (callbacks.onEnemyStartSlam) callbacks.onEnemyStartSlam(en);
          }
          // Close-range wooden club smash!
          else if (distToPlayer <= (en.tier === 'boss' ? 4.2 : 1.65 * en.scale) && en.attackCooldown <= 0) {
            en.state = 'attack';
            en.stateTimer = 0;
            en.hitFired = false;
            const useCombo = Math.random() < 0.35;
            this._playAnim(en, useCombo ? 'Attack_Combo' : 'Attack', { loop: false, forceRestart: true, fade: 0.08, timeScale: 1.15 });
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
          if (en.tauntCooldown <= 0) {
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
        const gxDiff = en.root.position.x - en.lastGroundX;
        const gzDiff = en.root.position.z - en.lastGroundZ;
        if (gxDiff * gxDiff + gzDiff * gzDiff > 0.12) {
          en.root.position.y = world.getGroundHeight(en.root.position.x, en.root.position.z).y;
          en.lastGroundX = en.root.position.x;
          en.lastGroundZ = en.root.position.z;
        }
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

  // Full zero-leak GPU & DOM cleanup on entering Rumah Heru or unloading page!
  dispose() {
    this.disposed = true;
    for (const en of this.enemies) {
      en.mixer.stopAllAction();
      en.mixer.uncacheRoot(en.model);
      for (const m of en.flashMaterials) m.dispose();
      en.teleOuterMat.dispose();
      en.teleFillMat.dispose();
      if (en.uiEl && en.uiEl.parentNode) en.uiEl.parentNode.removeChild(en.uiEl);
    }
    this.enemies = [];
    this._teleOuterGeo.dispose();
    this._teleFillGeo.dispose();
    if (this.group.parent) this.group.parent.remove(this.group);
    this.group.clear();
  }
}
