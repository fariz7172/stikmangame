import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('/draco/');
dracoLoader.preload();

export const gltfLoader = new GLTFLoader();
gltfLoader.setDRACOLoader(dracoLoader);

// Shared Asset Cache: every GLB URL is downloaded & decoded ONCE, then instanced via SkeletonUtils.clone()
// so multiple clones share 100% of GPU PBR textures & geometries (0 extra VRAM)!
const gltfAssetCache = new Map();

export function loadCachedGLTF(url, onProgress) {
  if (!gltfAssetCache.has(url)) {
    const promise = new Promise((resolve, reject) => {
      gltfLoader.load(
        url,
        (gltf) => {
          // Configure shared materials & shadow flags once on master asset
          gltf.scene.traverse((obj) => {
            if (obj.isMesh || obj.isSkinnedMesh) {
              obj.frustumCulled = false;
              const isFxOverlay = obj.name.startsWith('FX_');
              if (isFxOverlay) {
                obj.castShadow = false;
                obj.receiveShadow = false;
                const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
                mats.forEach((m) => {
                  if (!m) return;
                  if (m.transparent || obj.name.includes('RedFace') || obj.name.includes('Eyelids') || obj.name.includes('XEyes')) {
                    m.depthWrite = false;
                    obj.renderOrder = 6;
                  }
                });
              } else {
                obj.castShadow = true;
                obj.receiveShadow = true;
              }
            }
          });
          resolve({ scene: gltf.scene, animations: gltf.animations });
        },
        (xhr) => {
          if (onProgress && xhr.total > 0) onProgress(xhr.loaded / xhr.total);
        },
        reject
      );
    });
    gltfAssetCache.set(url, promise);
  }
  return gltfAssetCache.get(url);
}

export function disposeCharacterAssetCache() {
  for (const p of gltfAssetCache.values()) {
    p.then(({ scene }) => {
      scene.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (!m) continue;
            for (const key of Object.keys(m)) {
              const val = m[key];
              if (val && val.isTexture) val.dispose();
            }
            m.dispose();
          }
        }
      });
    }).catch(() => {});
  }
  gltfAssetCache.clear();
}

const WEAPON_URLS = {
  sword:   '/models/waepon/long_sword.glb',
  pistol:  '/models/waepon/pistol_ready.glb',
  shotgun: '/models/waepon/shotgun_ready.glb',
  ak43:    '/models/waepon/ak43_ready.glb',
  bow:     '/models/waepon/bow_ready.glb',
};

// CRITICAL: Blender Euler((x,y,z), 'XYZ') is EXTRINSIC XYZ (= Rz @ Ry @ Rx), which equals
// Three.js INTRINSIC 'ZYX'! Using 'ZYX' matches Blender calibration renders to 4 decimals!
const mkQ = (x, y, z) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, 'ZYX'));

let cachedArrowTemplate = null;

// Clone the real 3D feathered arrow from cached bow_ready.glb (0 extra GPU VRAM!).
// Returned THREE.Group has its origin centered on the shaft and arrowhead pointing along +Z!
export function createFlyingArrow3D() {
  if (!cachedArrowTemplate) return null;
  const grp = new THREE.Group();
  grp.name = 'FlyingArrow3D';
  const clone = cachedArrowTemplate.clone(true);
  clone.traverse((c) => {
    c.userData.sharedAsset = true;
    if (c.isMesh) {
      c.castShadow = true;
      c.receiveShadow = false;
      c.frustumCulled = false;
    }
  });
  // Recenter Nocked_Arrow from its bow-rest offset (-0.014, +0.014, +0.17) to (0, 0, 0) pointing +Z
  clone.position.set(0.014, -0.014, -0.17);
  clone.scale.setScalar(1.22);
  grp.add(clone);
  return grp;
}

// Blender-verified bone-local grips & additive ready-stance arm poses for ALL 4 3D weapons!
// - Ready stance (Idle / Walk / Run / Jump / Climb_Stairs): natural bent/raised aiming posture.
// - Action clips (Slash / Shoot / Reload / Emotes): additive pose fades smoothly to 0 so the
//   full Blender animation plays cleanly with action-aligned weapon grip!
const WEAPON_GRIPS = {
  sword: {
    idlePos:   new THREE.Vector3(-0.006, 0.044, -0.016),
    idleQ:     mkQ(0.04, 0.24, 1.32),
    actionPos: new THREE.Vector3( 0.000, 0.050, -0.008),
    actionQ:   mkQ(0.70, 0.00, 0.00),
  },
  pistol: {
    idlePos:   new THREE.Vector3(-0.006, 0.044, -0.016),
    idleQ:     mkQ(-1.6908, 1.5708, 0.0),
    actionPos: new THREE.Vector3(-0.006, 0.044, -0.016),
    actionQ:   mkQ(-1.1508, 1.5708, 0.0),
  },
  shotgun: {
    idlePos:   new THREE.Vector3(-0.006, 0.042, -0.014),
    idleQ:     mkQ(-0.14, 1.7108, 1.5708),
    actionPos: new THREE.Vector3(-0.006, 0.042, -0.014),
    actionQ:   mkQ( 0.45, 1.7108, 1.5708),
  },
  ak43: {
    idlePos:   new THREE.Vector3(-0.006, 0.044, -0.015),
    idleQ:     mkQ(-0.14, 1.7108, 1.5708),
    actionPos: new THREE.Vector3(-0.006, 0.044, -0.015),
    actionQ:   mkQ( 0.45, 1.7108, 1.5708),
  },
  bow: {
    idlePos:        new THREE.Vector3(0.004, 0.044, -0.014),
    idleQ:          mkQ(-1.7908, -1.5708, 0.0),
    actionPos:      new THREE.Vector3(0.004, 0.044, -0.014),
    actionQ:        mkQ(-1.5508, -1.5708, 0.0),
    actionQIqbal:   mkQ( 1.1500, -1.7908, -1.5708),
  },
};

const WEAPON_ARM_DELTAS = {
  sword: {
    upperArmR: mkQ(0.12,  0.48,  0.30),
    forearmR:  mkQ(0.00,  0.00,  0.98),
    handR:     mkQ(0.00,  0.00,  0.10),
  },
  pistol: {
    upperArmR: mkQ(0.05,  0.12,  1.08),
    forearmR:  mkQ(0.00,  0.00,  0.36),
    handR:     mkQ(0.00,  0.00,  0.14),
  },
  shotgun: {
    upperArmR: mkQ(0.06,  0.12,  0.78),
    forearmR:  mkQ(0.00, -0.18,  0.78),
    handR:     mkQ(0.00,  0.00,  0.10),
    upperArmL: mkQ(0.12,  0.48, -0.82),
    forearmL:  mkQ(0.00,  0.00, -0.68),
  },
  ak43: {
    upperArmR: mkQ(0.06,  0.12,  0.78),
    forearmR:  mkQ(0.00, -0.18,  0.78),
    handR:     mkQ(0.00,  0.00,  0.10),
    upperArmL: mkQ(0.12,  0.48, -0.82),
    forearmL:  mkQ(0.00,  0.00, -0.68),
  },
  bow: {
    upperArmL: mkQ(0.00,  0.05, -1.36),
    forearmL:  mkQ(0.00,  0.00, -0.22),
    handL:     mkQ(0.00,  0.00, -0.10),
    upperArmR: mkQ(0.05, -0.25,  0.55),
    forearmR:  mkQ(0.00,  0.00,  0.88),
  },
};

const WEAPON_READY_ANIMS = new Set(['Idle', 'Walk', 'Run', 'Jump', 'Climb_Stairs']);
const WEAPON_KEYS = ['sword', 'pistol', 'shotgun', 'ak43', 'bow'];
const Q_IDENTITY = new THREE.Quaternion();
const Q_TMP = new THREE.Quaternion();

function cloneCachedWeapon(template) {
  const mesh = template.clone(true);
  mesh.traverse((c) => {
    c.userData.sharedAsset = true;
    if (c.isMesh) {
      c.castShadow = true;
      c.receiveShadow = true;
      c.frustumCulled = false;
    }
  });
  return mesh;
}

// Build 3D hand props attached to HandR / HandL bones!
// Sword, Pistol, Shotgun & Bow use shared cached Draco GLBs (0 extra GPU VRAM per clone).
function createHandProps(templates = {}) {
  const props = {};

  // 1. Long Sword (public/models/waepon/long_sword.glb)
  const sword = new THREE.Group();
  sword.name = 'Prop_LongSword';
  if (templates.sword) {
    sword.add(cloneCachedWeapon(templates.sword));
  } else {
    const blade = new THREE.Mesh(
      new THREE.BoxGeometry(0.032, 0.56, 0.012),
      new THREE.MeshStandardMaterial({ color: 0xdbeafe, metalness: 0.85, roughness: 0.2 })
    );
    blade.position.y = 0.32;
    const guard = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.025, 0.035),
      new THREE.MeshStandardMaterial({ color: 0xfbbf24, metalness: 0.8, roughness: 0.3 })
    );
    guard.position.y = 0.04;
    const grip = new THREE.Mesh(
      new THREE.CylinderGeometry(0.016, 0.018, 0.12, 8),
      new THREE.MeshStandardMaterial({ color: 0x451a03, roughness: 0.85 })
    );
    grip.position.y = -0.02;
    sword.add(blade, guard, grip);
  }
  sword.position.copy(WEAPON_GRIPS.sword.idlePos);
  sword.quaternion.copy(WEAPON_GRIPS.sword.idleQ);
  sword.visible = false;
  props.sword = sword;

  // 2. Steampunk Pistol (public/models/waepon/pistol_ready.glb)
  const pistol = new THREE.Group();
  pistol.name = 'Prop_Pistol';
  if (templates.pistol) {
    pistol.add(cloneCachedWeapon(templates.pistol));
  } else {
    const pMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.7, roughness: 0.35 });
    const pSlide = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.052, 0.22), pMat);
    pSlide.position.set(0, 0.03, 0.07);
    const pGrip = new THREE.Mesh(
      new THREE.BoxGeometry(0.032, 0.11, 0.046),
      new THREE.MeshStandardMaterial({ color: 0x3f2e22, roughness: 0.8 })
    );
    pGrip.position.set(0, -0.03, -0.01);
    pGrip.rotation.x = 0.22;
    pistol.add(pSlide, pGrip);
  }
  pistol.position.copy(WEAPON_GRIPS.pistol.idlePos);
  pistol.quaternion.copy(WEAPON_GRIPS.pistol.idleQ);
  pistol.visible = false;
  props.pistol = pistol;

  // 3. Steampunk Pump Shotgun (public/models/waepon/shotgun_ready.glb)
  const shotgun = new THREE.Group();
  shotgun.name = 'Prop_Shotgun';
  if (templates.shotgun) {
    shotgun.add(cloneCachedWeapon(templates.shotgun));
  } else {
    const sgBarrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.018, 0.02, 0.56, 10),
      new THREE.MeshStandardMaterial({ color: 0x1f2937, metalness: 0.8, roughness: 0.3 })
    );
    sgBarrel.rotation.x = Math.PI / 2;
    sgBarrel.position.set(0, 0.03, 0.24);
    const sgStock = new THREE.Mesh(
      new THREE.BoxGeometry(0.04, 0.075, 0.26),
      new THREE.MeshStandardMaterial({ color: 0x7c2d12, roughness: 0.75 })
    );
    sgStock.position.set(0, -0.005, -0.08);
    const sgPump = new THREE.Mesh(
      new THREE.BoxGeometry(0.046, 0.046, 0.15),
      new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.7 })
    );
    sgPump.position.set(0, 0.008, 0.24);
    shotgun.add(sgBarrel, sgStock, sgPump);
  }
  shotgun.position.copy(WEAPON_GRIPS.shotgun.idlePos);
  shotgun.quaternion.copy(WEAPON_GRIPS.shotgun.idleQ);
  shotgun.visible = false;
  props.shotgun = shotgun;

  // 4. Steampunk AK-43 Rifle (public/models/waepon/ak43_ready.glb)
  const ak43 = new THREE.Group();
  ak43.name = 'Prop_AK43';
  if (templates.ak43) {
    ak43.add(cloneCachedWeapon(templates.ak43));
  } else {
    const akBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.04, 0.07, 0.56),
      new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.75, roughness: 0.3 })
    );
    akBody.position.set(0, 0.03, 0.14);
    ak43.add(akBody);
  }
  ak43.position.copy(WEAPON_GRIPS.ak43.idlePos);
  ak43.quaternion.copy(WEAPON_GRIPS.ak43.idleQ);
  ak43.visible = false;
  props.ak43 = ak43;

  // 5. Recurve Bow + Nocked Arrow (public/models/waepon/bow_ready.glb — attaches to HandL!)
  const bow = new THREE.Group();
  bow.name = 'Prop_Bow';
  if (templates.bow) {
    bow.add(cloneCachedWeapon(templates.bow));
  } else {
    const bowArc = new THREE.Mesh(
      new THREE.TorusGeometry(0.28, 0.016, 8, 20, Math.PI),
      new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.75 })
    );
    bowArc.rotation.z = -Math.PI / 2;
    const bowString = new THREE.Mesh(
      new THREE.CylinderGeometry(0.003, 0.003, 0.55, 6),
      new THREE.MeshBasicMaterial({ color: 0xfef3c7 })
    );
    bowString.position.x = -0.02;
    bow.add(bowArc, bowString);
  }
  bow.position.copy(WEAPON_GRIPS.bow.idlePos);
  bow.quaternion.copy(WEAPON_GRIPS.bow.idleQ);
  bow.visible = false;
  props.bow = bow;

  // 5. Axe (Kapak — shown during Chop_Tree / Hoe)
  const axe = new THREE.Group();
  const axeHandle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.016, 0.018, 0.54, 8),
    new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.85 })
  );
  axeHandle.position.y = 0.22;
  const axeHead = new THREE.Mesh(
    new THREE.BoxGeometry(0.14, 0.11, 0.024),
    new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.85, roughness: 0.25 })
  );
  axeHead.position.set(0.04, 0.44, 0);
  axe.add(axeHandle, axeHead);
  axe.position.set(0.0, 0.06, -0.02);
  axe.rotation.set(Math.PI * 0.45, 0, 0);
  axe.visible = false;
  props.axe = axe;

  return props;
}

export class StikmanCharacter {
  constructor(id, displayName, url, prefix) {
    this.id = id;
    this.displayName = displayName;
    this.url = url;
    this.prefix = prefix; // "heru_" or "iqbal_"
    this.root = new THREE.Group();
    this.model = null;
    this.mixer = null;
    this.actions = new Map(); // suffix -> THREE.AnimationAction
    this.clipNames = [];      // full clip names
    this.currentSuffix = null;
    this.currentAction = null;
    this.isOneShot = false;
    this.onOneShotComplete = null;
    this.props = null;
    this.activeProp = 'none';
    this.nockedArrow = null;
    this.arrowHideTimer = 0;
    this.hasBowArrows = true;
    this.armBones = {
      upperArmR: null, forearmR: null, handR: null,
      upperArmL: null, forearmL: null, handL: null,
    };
    this.legBones = {
      thighL: null, shinL: null, footL: null,
      thighR: null, shinR: null, footR: null,
    };
    this.legRestPos = {
      thighL: null, thighR: null,
    };
    this.rideHorseWeight = 0;
    this.weaponArmWeights = { sword: 0, pistol: 0, shotgun: 0, ak43: 0, bow: 0 };

    // Kinematics state
    this.velocity = new THREE.Vector3();
    this.onGround = true;
    this.facingAngle = 0;
    this.inVehicle = null;
    this.isSitting = false;
    this.isSleeping = false;
    this.isDead = false;
    this.stepTimer = 0;

    // NPC companion state
    this.npcReactionTimer = 0;
  }

  async load(onProgress) {
    const [asset, swordAsset, pistolAsset, shotgunAsset, ak43Asset, bowAsset] = await Promise.all([
      loadCachedGLTF(this.url, onProgress),
      loadCachedGLTF(WEAPON_URLS.sword).catch(() => null),
      loadCachedGLTF(WEAPON_URLS.pistol).catch(() => null),
      loadCachedGLTF(WEAPON_URLS.shotgun).catch(() => null),
      loadCachedGLTF(WEAPON_URLS.ak43).catch(() => null),
      loadCachedGLTF(WEAPON_URLS.bow).catch(() => null),
    ]);
    // Clone skinned hierarchy while SHARING all GPU geometries, materials & textures!
    this.model = SkeletonUtils.clone(asset.scene);
    this.root.add(this.model);

    let handR = null;
    let handL = null;

    this.model.traverse((obj) => {
      if (obj.isMesh || obj.isSkinnedMesh) {
        obj.frustumCulled = false;
        if (obj.name.startsWith('FX_')) {
          obj.castShadow = false;
          obj.receiveShadow = false;
          if (obj.name.includes('RedFace') || obj.name.includes('Eyelids') || obj.name.includes('XEyes')) {
            obj.renderOrder = 6;
          }
        } else {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      }
      if (obj.isBone) {
        // NOTE: Three.js GLTFLoader sanitizes Blender bone names by stripping dots ("Hand.R" -> "HandR")!
        const normName = obj.name.replace(/[._\-\s]/g, '').toLowerCase();
        if (normName === 'upperarmr') this.armBones.upperArmR = obj;
        if (normName === 'forearmr') this.armBones.forearmR = obj;
        if (normName === 'handr' || normName === 'righthand') {
          handR = obj;
          this.armBones.handR = obj;
        }
        if (normName === 'upperarml') this.armBones.upperArmL = obj;
        if (normName === 'forearml') this.armBones.forearmL = obj;
        if (normName === 'handl' || normName === 'lefthand') {
          handL = obj;
          this.armBones.handL = obj;
        }
        if (normName === 'thighl') {
          this.legBones.thighL = obj;
          this.legRestPos.thighL = obj.position.clone();
        }
        if (normName === 'shinl') this.legBones.shinL = obj;
        if (normName === 'footl') this.legBones.footL = obj;
        if (normName === 'thighr') {
          this.legBones.thighR = obj;
          this.legRestPos.thighR = obj.position.clone();
        }
        if (normName === 'shinr') this.legBones.shinR = obj;
        if (normName === 'footr') this.legBones.footR = obj;
      }
    });

    // Attach cached 3D weapons & hand props cleanly to HandR / HandL bones
    this.props = createHandProps({
      sword:   swordAsset?.scene || null,
      pistol:  pistolAsset?.scene || null,
      shotgun: shotgunAsset?.scene || null,
      ak43:    ak43Asset?.scene || null,
      bow:     bowAsset?.scene || null,
    });
    // Locate Nocked_Arrow child mesh inside bow_ready.glb for crisp release feedback & flying arrows!
    this.nockedArrow = null;
    this.props.bow.traverse((c) => {
      if (c.isMesh && c.name.includes('Nocked_Arrow')) {
        this.nockedArrow = c;
        if (!cachedArrowTemplate) cachedArrowTemplate = c;
      }
    });
    if (handR) {
      handR.add(this.props.sword, this.props.pistol, this.props.shotgun, this.props.ak43, this.props.axe);
    } else {
      console.warn(`[StikmanCharacter] Hand.R / HandR bone not found on ${this.id}!`);
    }
    if (handL) {
      handL.add(this.props.bow);
    }

    // Build AnimationMixer & index all 35 clips by clean suffix!
    this.mixer = new THREE.AnimationMixer(this.model);
    this.mixer.addEventListener('finished', (ev) => {
      // Only trigger completion for the currently active one-shot (ignore interrupted/stale fades!)
      if (this.isOneShot && ev.action === this.currentAction) {
        const cb = this.onOneShotComplete;
        this.isOneShot = false;
        this.onOneShotComplete = null;
        if (cb) cb();
      }
    });

    for (const clip of asset.animations) {
      const suffix = clip.name.startsWith(this.prefix)
        ? clip.name.slice(this.prefix.length)
        : clip.name;
      const act = this.mixer.clipAction(clip);
      this.actions.set(suffix, act);
      this.clipNames.push({ suffix, fullName: clip.name });
    }
    this.clipNames.sort((a, b) => (a.suffix === 'Idle' ? -1 : b.suffix === 'Idle' ? 1 : a.suffix.localeCompare(b.suffix)));

    this.play('Idle', { fade: 0 });
    return this;
  }

  dispose() {
    if (this.mixer) {
      this.mixer.stopAllAction();
      if (this.model) this.mixer.uncacheRoot(this.model);
    }
    if (this.props) {
      for (const grp of Object.values(this.props)) {
        grp.traverse((c) => {
          // NEVER dispose GPU buffers/materials owned by gltfAssetCache (shared across all characters!)
          if (c.userData?.sharedAsset) return;
          if (c.geometry) c.geometry.dispose();
          if (c.material) {
            const mats = Array.isArray(c.material) ? c.material : [c.material];
            for (const m of mats) m?.dispose();
          }
        });
      }
      this.props = null;
    }
    if (this.root.parent) this.root.parent.remove(this.root);
  }

  _isWeaponActionAnim(weaponKey) {
    const s = this.currentSuffix || '';
    if (weaponKey === 'sword')   return s === 'Slash' || s === 'Slash_Combo';
    if (weaponKey === 'pistol')  return s.startsWith('Pistol');
    if (weaponKey === 'shotgun') return s.startsWith('Shotgun');
    if (weaponKey === 'ak43')    return s.startsWith('Shotgun');
    if (weaponKey === 'bow')     return s.startsWith('Bow');
    return false;
  }

  _getWeaponTargetTransform(weaponKey) {
    const cfg = WEAPON_GRIPS[weaponKey];
    const inAction = this._isWeaponActionAnim(weaponKey);
    if (!inAction) return { pos: cfg.idlePos, quat: cfg.idleQ, inAction: false };
    const q = (weaponKey === 'bow' && this.id === 'iqbal' && cfg.actionQIqbal)
      ? cfg.actionQIqbal
      : cfg.actionQ;
    return { pos: cfg.actionPos, quat: q, inAction: true };
  }

  hideNockedArrow(durationSec = 0.32) {
    if (!this.nockedArrow) return;
    this.arrowHideTimer = Math.max(this.arrowHideTimer, durationSec);
    this.nockedArrow.visible = false;
  }

  setHasBowArrows(hasArrows) {
    this.hasBowArrows = !!hasArrows;
    if (this.nockedArrow) {
      this.nockedArrow.visible = this.hasBowArrows && this.arrowHideTimer <= 0;
    }
  }

  getBowArrowWorldPos(fallback) {
    if (this.props && this.props.bow && this.props.bow.visible) {
      this.root.updateMatrixWorld(true);
      // Launch right from the front half of the nocked arrow resting on the bowstring!
      return new THREE.Vector3(-0.014, 0.014, 0.14).applyMatrix4(this.props.bow.matrixWorld);
    }
    return fallback ? fallback.clone() : this.root.position.clone().add(new THREE.Vector3(0, 0.72, 0));
  }

  // Exact 3D world position of the active firearm's barrel tip (for Muzzle Flash + bullets + laser!)
  getWeaponMuzzleWorldPos(weaponId, fallback) {
    if (weaponId === 'bow') return this.getBowArrowWorldPos(fallback);
    const prop = this.props?.[weaponId];
    if (prop && prop.visible) {
      this.root.updateMatrixWorld(true);
      const localTip = weaponId === 'pistol'
        ? new THREE.Vector3(0.0, 0.088, 0.268)
        : weaponId === 'shotgun'
          ? new THREE.Vector3(0.0, 0.048, 0.392)
          : weaponId === 'ak43'
            ? new THREE.Vector3(0.0, 0.046, 0.422)
            : new THREE.Vector3(0.0, 0.05, 0.30);
      return localTip.applyMatrix4(prop.matrixWorld);
    }
    return fallback ? fallback.clone() : this.root.position.clone().add(new THREE.Vector3(0, 0.74, 0));
  }

  setProp(propName) {
    if (!this.props) return;
    this.activeProp = propName;
    for (const [k, obj] of Object.entries(this.props)) {
      obj.visible = k === propName;
    }
    if (WEAPON_GRIPS[propName] && this.props[propName]) {
      const { pos, quat } = this._getWeaponTargetTransform(propName);
      this.props[propName].position.copy(pos);
      this.props[propName].quaternion.copy(quat);
    }
    if (propName === 'bow' && this.nockedArrow) {
      this.nockedArrow.visible = this.hasBowArrows && this.arrowHideTimer <= 0;
    }
  }

  play(suffix, { loop = true, fade = 0.14, forceRestart = false, clampWhenFinished = false, timeScale = 1.0, onComplete = null } = {}) {
    const next = this.actions.get(suffix);
    if (!next) return false;
    if (this.currentSuffix === suffix && !forceRestart && loop) return true;

    const prev = this.currentAction;

    // Cleanly stop any stale third actions from rapid-fire clicking so total blend weight never dips below 1.0
    for (const act of this.actions.values()) {
      if (act !== next && act !== prev) {
        act.stop();
      }
    }

    next.reset();
    next.enabled = true;
    next.setEffectiveTimeScale(timeScale);
    next.setEffectiveWeight(1.0);

    if (loop) {
      next.setLoop(THREE.LoopRepeat, Infinity);
      next.clampWhenFinished = false;
      this.isOneShot = false;
      this.onOneShotComplete = null;
    } else {
      next.setLoop(THREE.LoopOnce, 1);
      // CRITICAL: Always hold final frame on LoopOnce so crossFadeTo(Idle) blends from 1.0 -> 0.0
      // instead of dropping to weight 0 (which causes a brief T-pose flash in Three.js)!
      next.clampWhenFinished = true;
      this.isOneShot = true;
      this.onOneShotComplete = onComplete;
    }

    next.play();

    if (prev && prev !== next) {
      if (fade > 0 && prev.enabled && prev.getEffectiveWeight() > 0.01) {
        prev.crossFadeTo(next, fade, false);
      } else {
        prev.stop();
      }
    }

    this.currentAction = next;
    this.currentSuffix = suffix;
    return true;
  }

  getFullAnimName() {
    return `${this.prefix}${this.currentSuffix || 'Idle'}`;
  }

  update(dt) {
    if (this.mixer) this.mixer.update(dt);

    // Re-show nocked arrow on bowstring right after shot follow-through (only if quiver still has arrows!)
    if (this.arrowHideTimer > 0) {
      this.arrowHideTimer -= dt;
      if (this.arrowHideTimer <= 0 && this.nockedArrow) {
        this.arrowHideTimer = 0;
        this.nockedArrow.visible = this.hasBowArrows;
      }
    }

    const activeKey = WEAPON_GRIPS[this.activeProp] && this.props?.[this.activeProp]?.visible
      ? this.activeProp
      : null;
    const readyPoseKey = (activeKey && !this._isWeaponActionAnim(activeKey) && WEAPON_READY_ANIMS.has(this.currentSuffix))
      ? activeKey
      : null;

    // Smoothly blend additive ready-stance arm poses across Sword, Pistol, Shotgun & Bow!
    for (const k of WEAPON_KEYS) {
      const targetW = k === readyPoseKey ? 1.0 : 0.0;
      const rate = targetW > 0 ? 14 : 22;
      let w = this.weaponArmWeights[k];
      w += (targetW - w) * Math.min(1, 1 - Math.exp(-rate * dt));
      if (w < 0.001) w = 0;
      this.weaponArmWeights[k] = w;
      if (w > 0) {
        const deltas = WEAPON_ARM_DELTAS[k];
        for (const [boneKey, qDelta] of Object.entries(deltas)) {
          const bone = this.armBones[boneKey];
          if (!bone) continue;
          Q_TMP.copy(Q_IDENTITY).slerp(qDelta, w);
          bone.quaternion.multiply(Q_TMP);
        }
      }
    }

    // Smoothly widen legs into a horse-hugging astride pose when riding White Horse!
    // Keeps knees & boots clearly OUTSIDE the horse's ±0.34m saddle/ribcage!
    const wantRide = (this.inVehicle?.id === 'horse' || this.currentSuffix === 'Ride_Horse') ? 1.0 : 0.0;
    this.rideHorseWeight += (wantRide - this.rideHorseWeight) * Math.min(1, 1 - Math.exp(-16 * dt));
    if (this.rideHorseWeight < 0.001) this.rideHorseWeight = 0;
    if (this.rideHorseWeight > 0 && this.legBones.thighL && this.legBones.thighR) {
      const rw = this.rideHorseWeight;
      const tL = this.legBones.thighL;
      const tR = this.legBones.thighR;
      const sL = this.legBones.shinL;
      const sR = this.legBones.shinR;

      // Gently widen hip spread onto top saddle flaps without distorting pants
      if (this.legRestPos.thighL) {
        tL.position.x = THREE.MathUtils.lerp(tL.position.x, this.legRestPos.thighL.x + 0.095, rw);
      }
      if (this.legRestPos.thighR) {
        tR.position.x = THREE.MathUtils.lerp(tR.position.x, this.legRestPos.thighR.x - 0.095, rw);
      }

      // Splay thighs outward & slightly forward so knees hug outside ±0.31m saddle flaps!
      const qThighL = mkQ(0.32, -0.35, -2.02);
      const qThighR = mkQ(0.32,  0.35,  2.02);
      const qShinL  = mkQ(-0.88, 0.0, -0.45);
      const qShinR  = mkQ(-0.88, 0.0,  0.45);
      tL.quaternion.slerp(qThighL, rw);
      tR.quaternion.slerp(qThighR, rw);
      if (sL) sL.quaternion.slerp(qShinL, rw);
      if (sR) sR.quaternion.slerp(qShinR, rw);
    } else if (this.legBones.thighL && this.legRestPos.thighL) {
      this.legBones.thighL.position.x = this.legRestPos.thighL.x;
      if (this.legBones.thighR && this.legRestPos.thighR) {
        this.legBones.thighR.position.x = this.legRestPos.thighR.x;
      }
    }

    // Smoothly interpolate active 3D weapon grip between ready stance & combat/shoot animation
    if (activeKey && this.props[activeKey]) {
      const { pos, quat, inAction } = this._getWeaponTargetTransform(activeKey);
      const gripAlpha = Math.min(1, 1 - Math.exp(-(inAction ? 26 : 14) * dt));
      this.props[activeKey].position.lerp(pos, gripAlpha);
      this.props[activeKey].quaternion.slerp(quat, gripAlpha);
    }
  }
}
