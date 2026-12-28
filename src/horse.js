// ============================================================================
// STIKMAN ISLAND — WHITE HORSE MOUNT (Draco + WebP + 6 Animations + Summon!)
// ============================================================================
import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { loadCachedGLTF } from './character.js';

export const HORSE_MODEL_URL = '/models/animal/white_horse_animated.glb';

export class HorseMount {
  constructor(scene) {
    this.scene = scene;
    this.root = new THREE.Group();
    this.root.name = 'WhiteHorseMount';
    this.root.visible = false;
    this.scene.add(this.root);

    this.model = null;
    this.mixer = null;
    this.actions = new Map();
    this.activeAction = null;
    this.currentAnim = null;
    this.ready = false;
    this.summoned = false;
    this.rearingTimer = 0;

    // Compatible with activeChar.inVehicle contract in main.js!
    // Base starter speeds (Lv.1) — lowered to leave clear headroom for future Horse Upgrade tiers.
    this.upgradeLevel = 1;
    this.baseMaxSpeed = 6.8;
    this.baseSprintSpeed = 9.8;
    this.vehicle = {
      id: 'horse',
      label: 'Naik Kuda Putih',
      anim: 'Ride_Horse',
      group: this.root,
      wheels: [],
      horseMount: this,
      seatOffset: new THREE.Vector3(0, 0.74, -0.02),
      speed: 0,
      maxSpeed: this.baseMaxSpeed,
      sprintSpeed: this.baseSprintSpeed,
      turnSpeed: 2.55,
      velY: 0,
      onGround: true,
    };
  }

  async load() {
    if (this.ready) return this;
    const asset = await loadCachedGLTF(HORSE_MODEL_URL);
    this.model = SkeletonUtils.clone(asset.scene);
    this.model.traverse((obj) => {
      if (obj.isMesh || obj.isSkinnedMesh) {
        obj.frustumCulled = false;
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });
    this.root.add(this.model);

    this.mixer = new THREE.AnimationMixer(this.model);
    for (const clip of asset.animations) {
      const shortName = clip.name.startsWith('horse_') ? clip.name.slice('horse_'.length) : clip.name;
      this.actions.set(shortName, this.mixer.clipAction(clip));
    }
    this.ready = true;
    this.play('Idle', { loop: true, fade: 0 });
    return this;
  }

  play(name, { loop = true, fade = 0.14, forceRestart = false, timeScale = 1.0, clampWhenFinished = false } = {}) {
    if (!forceRestart && this.currentAnim === name) return;
    const next = this.actions.get(name);
    if (!next) return;

    const prev = this.activeAction;
    for (const act of this.actions.values()) {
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
    this.activeAction = next;
    this.currentAnim = name;
  }

  placeAt(x, y, z, yaw = Math.PI * 0.65) {
    this.root.position.set(x, y, z);
    this.root.rotation.y = yaw;
    this.vehicle.speed = 0;
    this.vehicle.velY = 0;
    this.vehicle.onGround = true;
    this.summoned = true;
    this.root.visible = true;
  }

  summonNear(playerPos, playerYaw, env = null) {
    if (!this.ready || !playerPos) return false;
    // Try spawning to the player's right/front on dry ground (never inside lake!)
    const offsets = [
      [Math.cos(playerYaw) * 2.2, -Math.sin(playerYaw) * 2.2],
      [-Math.cos(playerYaw) * 2.2, Math.sin(playerYaw) * 2.2],
      [Math.sin(playerYaw) * 2.5, Math.cos(playerYaw) * 2.5],
      [0, 0],
    ];
    let sx = playerPos.x;
    let sz = playerPos.z;
    for (const [ox, oz] of offsets) {
      const tx = playerPos.x + ox;
      const tz = playerPos.z + oz;
      if (!env || !env.isWaterBlocked || !env.isWaterBlocked(tx, tz)) {
        sx = tx;
        sz = tz;
        break;
      }
    }
    const gInfo = env
      ? (env.getExactGroundHeight ? env.getExactGroundHeight(sx, sz) : env.getGroundHeight(sx, sz))
      : { y: playerPos.y };
    this.placeAt(sx, gInfo.y, sz, playerYaw);
    this.rearingTimer = 1.38;
    this.play('Rear', { loop: false, forceRestart: true, fade: 0.08, timeScale: 1.05, clampWhenFinished: true });
    if (env && env.spawnParticles) {
      env.spawnParticles(new THREE.Vector3(sx, gInfo.y + 0.45, sz), 0xfef08a, 18, 4.0, 0.09, 5.5);
    }
    return true;
  }

  hide() {
    this.vehicle.speed = 0;
    this.root.visible = false;
  }

  update(dt, { isRidden = false, speed = 0, sprinting = false, onGround = true } = {}) {
    if (!this.ready || !this.root.visible) return;
    if (this.mixer) this.mixer.update(dt);

    if (this.rearingTimer > 0) {
      this.rearingTimer = Math.max(0, this.rearingTimer - dt);
      if (this.rearingTimer <= 0 && !isRidden) {
        this.play('Idle', { loop: true, fade: 0.16 });
      }
      if (!isRidden) return;
    }

    if (!isRidden) {
      this.play('Idle', { loop: true, fade: 0.18 });
      return;
    }

    const absSpd = Math.abs(speed);
    if (!onGround) {
      this.play('Jump', { loop: false, fade: 0.06, timeScale: 1.48, clampWhenFinished: true });
    } else if (absSpd > 6.4 || (sprinting && absSpd > 2.2)) {
      this.play('Gallop', { loop: true, fade: 0.12, timeScale: Math.max(0.85, Math.min(1.45, absSpd / 8.8)) });
    } else if (absSpd > 3.2) {
      this.play('Trot', { loop: true, fade: 0.14, timeScale: Math.max(0.85, Math.min(1.35, absSpd / 5.0)) });
    } else if (absSpd > 0.25) {
      this.play('Walk', { loop: true, fade: 0.14, timeScale: Math.max(0.75, Math.min(1.25, absSpd / 2.4)) });
    } else {
      this.play('Idle', { loop: true, fade: 0.16 });
    }
  }

  dispose() {
    if (this.mixer) {
      this.mixer.stopAllAction();
      if (this.model) this.mixer.uncacheRoot(this.model);
    }
    if (this.root.parent) this.root.parent.remove(this.root);
    this.root.clear();
  }
}
