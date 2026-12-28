// ============================================================================
// GRAND SAVANA OPEN WORLD (1280m x 1280m, 5 Biomes, Flowing Water & Return Gate)
// ============================================================================
// - Loads & caches savana_landscape.glb (Draco + WebP) and savana_meta.json once!
// - Animates flowing water UV scrolling (River, Upper Pool, Lake, Waterfall) + pulsing foam.
// - Accurate downward raycast ground/bridge/pier/cave collision with smart caching.
// - Places a cozy Hometown Return Gate (Gapura Kembali ke Rumah Heru) + 5-biome Signpost
//   flush on the Savana Plains facing the river, lake, forest, cave & waterfall cliffs!
// - Full .dispose() GPU VRAM cleanup when traveling back to Hometown (keeps cached GLB template).

import * as THREE from 'three';
import { createFlyingArrow3D, gltfLoader, loadCachedGLTF } from './character.js';

const SAVANA_GLB_URL = '/models/asset%20builder/savana_landscape.glb';
const SAVANA_META_URL = '/models/asset%20builder/savana_meta.json';

let cachedSavanaGltfPromise = null;
let cachedSavanaMetaPromise = null;

function loadCachedSavanaGLB() {
  if (!cachedSavanaGltfPromise) {
    cachedSavanaGltfPromise = new Promise((resolve, reject) => {
      gltfLoader.load(SAVANA_GLB_URL, resolve, undefined, reject);
    });
  }
  return cachedSavanaGltfPromise;
}

function loadCachedSavanaMeta() {
  if (!cachedSavanaMetaPromise) {
    cachedSavanaMetaPromise = fetch(SAVANA_META_URL).then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status} loading savana_meta.json`);
      return res.json();
    });
  }
  return cachedSavanaMetaPromise;
}

function makeMat(color, roughness = 0.8, metalness = 0.05, extras = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extras });
}

function makeSignTex(title, sub, bg = '#451a03', border = '#f59e0b', fg = '#fef3c7') {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 160;
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 160);
  ctx.strokeStyle = border;
  ctx.lineWidth = 10;
  ctx.strokeRect(10, 10, 492, 140);
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 42px "Fredoka", "Plus Jakarta Sans", sans-serif';
  ctx.fillText(title, 256, 62);
  ctx.fillStyle = '#fde68a';
  ctx.font = 'bold 26px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(sub, 256, 114);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Convert Blender Z-up (bx, by, bz) -> Three.js Y-up (bx, bz, -by)
function b2t(bx, by, bz = 0) {
  return new THREE.Vector3(bx, bz, -by);
}

const NO_SHADOW_CAST = new Set([
  'Savana_Terrain',
  'Savana_Terrain_Skirt',
  'River_Water',
  'River_UpperPool',
  'Lake_Water',
  'River_Waterfall',
  'River_Foam',
  'Savana_Grass_Reeds',
]);

const WALKABLE_NAMES = new Set([
  'Savana_Terrain',
  'Savana_Bridges_Pier',
  'Savana_Camps',
  'Cave_Entrance_Mesh',
]);

export class SavanaWorld {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'GrandSavanaRoot';
    this.scene.add(this.group);

    this.meta = null;
    this.waterY = -2.2;
    this.upperPoolY = 26.0;
    this.elapsed = 0;
    this.disposed = false;

    // Empty arrays kept compatible with generic world checks in main.js
    this.trees = [];
    this.crops = [];
    this.targets = [];
    this.vehicles = [];
    this.pickups = [];
    this.house = null;
    this.bench = null;
    this.bed = null;

    this.walkableMeshes = [];
    this.terrainMeshes = [];
    this.bridgeDeckMeshes = [];
    this.treeColliders = [];
    this.bridgeZones = [];
    this.uvScrollers = [];
    this.foamMats = [];
    this.clonedMats = [];
    this.clonedTextures = [];
    this.ownedObjects = [];

    this.returnGate = null;
    this.spawnPos = new THREE.Vector3(0, 8, 232);
    this.spawnRotY = Math.PI; // Facing North (-Z) toward river, bridge, lake, forest, cave & cliffs!

    this._raycaster = new THREE.Raycaster();
    this._rayOrigin = new THREE.Vector3();
    this._rayDown = new THREE.Vector3(0, -1, 0);
    this._heightCache = { x: 1e9, z: 1e9, y: 0, valid: false };
    this._spatialHeightCache = new Map();
    this._lastBiome = 'savana_plains';

    // Shared compact particle pool for footsteps / attacks in Savana!
    this._sharedUnitBox = new THREE.BoxGeometry(1, 1, 1);
    this._basicMatCache = new Map();
    this._particlePool = [];
    this._initParticles();

    // Shared compact muzzle flash pool
    this._sharedFlashCoreGeo = new THREE.SphereGeometry(0.095, 10, 8);
    this._sharedFlashSpikeGeo = new THREE.ConeGeometry(0.08, 0.34, 6);
    this._sharedFlashHaloGeo = new THREE.SphereGeometry(0.24, 12, 10);
    this._muzzleFlashPool = [];
    this._initMuzzleFlashes();

    // Shared pooled projectiles (bullets + real 3D arrows) & 360° Sword Slash Wave!
    this._sharedBulletGeo = new THREE.SphereGeometry(0.08, 8, 8);
    this._sharedArrowGeo = new THREE.CylinderGeometry(0.02, 0.02, 0.65, 6);
    this._projectilePool = [];
    const bMat = this._getBasicMat(0xfffbeb);
    for (let i = 0; i < 32; i++) {
      const m = new THREE.Mesh(this._sharedBulletGeo, bMat);
      m.visible = false;
      this.group.add(m);
      this._projectilePool.push({
        mesh: m, arrow3d: null, isArrow: false, stuck: false, trailTimer: 0,
        vel: new THREE.Vector3(), life: 0, active: false,
        onHitTarget: null, onHitDummy: null, onNearNpc: null, onHitEnemy: null,
      });
    }

    this._slashWavePool = [];
    this._sharedSlashRingGeo = new THREE.RingGeometry(0.55, 1.0, 36);
    this._sharedSlashRingGeo.rotateX(-Math.PI / 2);
    this._sharedSlashArcGeo = new THREE.TorusGeometry(0.82, 0.065, 8, 36);
    this._sharedSlashArcGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 3; i++) {
      const grp = new THREE.Group();
      grp.visible = false;
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xfbbf24, transparent: true, opacity: 0.85,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const arcMat = new THREE.MeshBasicMaterial({
        color: 0xfff7ed, transparent: true, opacity: 0.95,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const ring = new THREE.Mesh(this._sharedSlashRingGeo, ringMat);
      ring.renderOrder = 10;
      const arc = new THREE.Mesh(this._sharedSlashArcGeo, arcMat);
      arc.position.y = 0.22;
      arc.renderOrder = 11;
      grp.add(ring, arc);
      this.group.add(grp);
      this._slashWavePool.push({ group: grp, ringMat, arcMat, active: false, life: 0, maxLife: 0.45, maxRadius: 4.0 });
    }

    this.buildSkyDome();
  }

  _initParticles() {
    const defaultMat = this._getBasicMat(0xfbbf24);
    for (let i = 0; i < 64; i++) {
      const m = new THREE.Mesh(this._sharedUnitBox, defaultMat);
      m.visible = false;
      this.group.add(m);
      this._particlePool.push({ mesh: m, vel: new THREE.Vector3(), life: 0, maxLife: 1, baseSize: 0.1, gravity: 9, active: false });
    }
  }

  _initMuzzleFlashes() {
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xfffbeb, transparent: true, opacity: 0.98, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const spikeMat = new THREE.MeshBasicMaterial({
      color: 0xfde047, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this._flashMats = [coreMat, spikeMat];
    for (let i = 0; i < 3; i++) {
      const grp = new THREE.Group();
      grp.visible = false;
      const core = new THREE.Mesh(this._sharedFlashCoreGeo, coreMat);
      const jet = new THREE.Mesh(this._sharedFlashSpikeGeo, spikeMat);
      jet.rotation.x = Math.PI / 2;
      jet.position.z = 0.17;
      const haloMat = new THREE.MeshBasicMaterial({
        color: 0xfef08a, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const halo = new THREE.Mesh(this._sharedFlashHaloGeo, haloMat);
      halo.position.z = 0.06;
      const light = new THREE.PointLight(0xffd54f, 0, 8.5, 1.5);
      grp.add(core, jet, halo, light);
      this.group.add(grp);
      this._muzzleFlashPool.push({ group: grp, light, haloMat, life: 0, maxLife: 0.08, baseScale: 1, peakLight: 6, active: false });
    }
  }

  _getBasicMat(colorHex) {
    let m = this._basicMatCache.get(colorHex);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ color: colorHex });
      this._basicMatCache.set(colorHex, m);
    }
    return m;
  }

  buildSkyDome() {
    const c = document.createElement('canvas');
    c.width = 4;
    c.height = 256;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0.0, '#1e5aa8');
    grad.addColorStop(0.42, '#5fb8f5');
    grad.addColorStop(0.72, '#d9f0ff');
    grad.addColorStop(0.92, '#fef0c7');
    grad.addColorStop(1.0, '#f5d08a');
    g.fillStyle = grad;
    g.fillRect(0, 0, 4, 256);
    const skyTex = new THREE.CanvasTexture(c);
    skyTex.colorSpace = THREE.SRGBColorSpace;
    const skyMat = new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, depthWrite: false, fog: false });
    const skyGeo = new THREE.SphereGeometry(1250, 24, 16);
    const sky = new THREE.Mesh(skyGeo, skyMat);
    sky.name = 'SavanaSkyDome';
    this.group.add(sky);
    this.ownedObjects.push(sky);
  }

  async init() {
    const [gltf, meta] = await Promise.all([loadCachedSavanaGLB(), loadCachedSavanaMeta()]);
    if (this.disposed) return;

    this.meta = meta;
    this.waterY = meta.water_level_y_threejs ?? -2.2;
    this.upperPoolY = meta.upper_pool_y_threejs ?? 26.0;

    const scrollMap = meta.uv_scroll_meshes || {};
    const root = gltf.scene.clone(true);
    root.name = 'SavanaLandscapeModel';
    root.updateMatrixWorld(true);

    root.traverse((obj) => {
      if (!obj.isMesh) return;
      const objName = obj.name || obj.parent?.name || '';
      const isNoCast = NO_SHADOW_CAST.has(objName);
      obj.castShadow = !isNoCast;
      obj.receiveShadow = objName !== 'River_Foam';
      obj.frustumCulled = true;

      const parentName = obj.parent?.name || '';
      const isBridgePart = objName === 'Savana_Bridges_Pier' || parentName === 'Savana_Bridges_Pier';
      if (isBridgePart) {
        // CRITICAL: Only the wooden deck planks (Mat_Bridge_Wood) are walkable!
        // Excluding railings/ropes/posts/lanterns stops characters from snapping onto handrails or glitching!
        const matName = obj.material?.name || '';
        if (matName.includes('Bridge_Wood')) {
          this.bridgeDeckMeshes.push(obj);
          this.walkableMeshes.push(obj);
        }
      } else if (WALKABLE_NAMES.has(objName) || WALKABLE_NAMES.has(parentName)) {
        this.terrainMeshes.push(obj);
        this.walkableMeshes.push(obj);
      }

      // Build exact solid trunk colliders for every Savana Acacia & Forest Pine tree!
      // Sample ONLY lower 30% vertices of Mat_Acacia_Bark so you walk freely under the shade
      // of the wide canopy and collide cleanly with the solid trunk base!
      const isTreeObj = objName.includes('Acacia') || objName.includes('Forest_Tree')
        || parentName.includes('Acacia') || parentName.includes('Forest_Tree');
      if (isTreeObj && obj.material && (obj.material.name || '').includes('Bark') && obj.geometry?.attributes?.position) {
        const posAttr = obj.geometry.attributes.position;
        const wm = obj.matrixWorld;
        let minY = Infinity, maxY = -Infinity;
        const vTmp = new THREE.Vector3();
        for (let i = 0; i < posAttr.count; i++) {
          vTmp.fromBufferAttribute(posAttr, i).applyMatrix4(wm);
          if (vTmp.y < minY) minY = vTmp.y;
          if (vTmp.y > maxY) maxY = vTmp.y;
        }
        const yCut = minY + Math.max(0.8, (maxY - minY) * 0.28);
        let sx = 0, sz = 0, cnt = 0;
        let tMinX = Infinity, tMaxX = -Infinity, tMinZ = Infinity, tMaxZ = -Infinity;
        for (let i = 0; i < posAttr.count; i++) {
          vTmp.fromBufferAttribute(posAttr, i).applyMatrix4(wm);
          if (vTmp.y <= yCut) {
            sx += vTmp.x;
            sz += vTmp.z;
            cnt++;
            if (vTmp.x < tMinX) tMinX = vTmp.x;
            if (vTmp.x > tMaxX) tMaxX = vTmp.x;
            if (vTmp.z < tMinZ) tMinZ = vTmp.z;
            if (vTmp.z > tMaxZ) tMaxZ = vTmp.z;
          }
        }
        if (cnt > 0) {
          const cx = sx / cnt;
          const cz = sz / cnt;
          const rawR = Math.max((tMaxX - tMinX) * 0.5, (tMaxZ - tMinZ) * 0.5);
          const r = Math.max(0.65, Math.min(2.6, rawR * 0.92));
          this.treeColliders.push({ x: cx, z: cz, r, minY, maxY });
        }
      }

      // Match animated UV scroll water layers from savana_meta.json
      const scrollKey = scrollMap[objName] ? objName : (scrollMap[obj.parent?.name] ? obj.parent.name : null);
      if (scrollKey && obj.material) {
        const cfg = scrollMap[scrollKey];
        const mat = obj.material.clone();
        mat.userData.savanaOwned = true;
        this.clonedMats.push(mat);
        if (mat.map) {
          const tex = mat.map.clone();
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.RepeatWrapping;
          tex.needsUpdate = true;
          mat.map = tex;
          this.clonedTextures.push(tex);
          this.uvScrollers.push({ tex, axis: cfg.axis || 'v', speed: cfg.speed ?? -0.6 });
        }
        obj.material = mat;
      }

      // Soft pulsing whitewater foam at waterfall base & rapids
      if ((objName === 'River_Foam' || obj.parent?.name === 'River_Foam') && obj.material) {
        const mat = obj.material.clone();
        mat.transparent = true;
        mat.depthWrite = false;
        this.clonedMats.push(mat);
        this.foamMats.push(mat);
        obj.material = mat;
      }
    });

    this.group.add(root);
    this.landscapeRoot = root;
    root.updateMatrixWorld(true);

    // Precompute bridge/pier proximity zones so 99% of terrain queries skip bridge raycasts completely!
    this.bridgeZones = [];
    if (Array.isArray(meta.bridges_blender)) {
      for (const [bx, by] of meta.bridges_blender) {
        this.bridgeZones.push({ x: bx, z: -by, rSq: 44 * 44 });
      }
    }
    if (meta.biomes?.grand_lake?.pier_blender) {
      const [px, py] = meta.biomes.grand_lake.pier_blender;
      // Generous radius covers the entire wooden lake pier & T-dock out over the lake!
      this.bridgeZones.push({ x: px, z: -py, rSq: 75 * 75 });
    }

    // Find a clean, flat, dry Savana Plains spawn right in front of the Return Gate!
    this._placeReturnGateAndSpawn();

    // Spawn 14 random glowing 3D ammo packs across all 5 Savana biomes!
    this._buildRandomAmmoPickups();
  }

  _rollAmmoSpec() {
    const types = [
      {
        ammoKey: 'pistol', amount: 12,
        label: 'Ambil 🔹 Pack Amunisi Pistol (+12)',
        url: '/models/waepon/pack/pistol_pack.glb',
        targetSize: 0.56, floatY: 0.38, tiltZ: 0.0, color: 0x38bdf8,
      },
      {
        ammoKey: 'shotgun', amount: 6,
        label: 'Ambil 🔸 Pack Amunisi Shotgun (+6)',
        url: '/models/waepon/pack/shotgun_pack.glb',
        targetSize: 0.66, floatY: 0.40, tiltZ: 0.0, color: 0xf97316,
      },
      {
        ammoKey: 'ak43', amount: 30,
        label: 'Ambil 🔥 Pack Amunisi AK-43 (+30)',
        url: '/models/waepon/pack/shotgun_pack.glb',
        targetSize: 0.62, floatY: 0.39, tiltZ: 0.0, color: 0xa855f7,
      },
      {
        ammoKey: 'bow', amount: 10,
        label: 'Ambil 🏹 Quiver Anak Panah (+10)',
        url: '/models/waepon/pack/panah.glb',
        targetSize: 0.78, floatY: 0.46, tiltZ: 0.12, color: 0x10b981,
      },
    ];
    return types[Math.floor(Math.random() * types.length)];
  }

  _pickRandomDrySpot(excludeId = null) {
    // Wide random spread across all 5 Savana biomes — strictly away from the Return Gate & spaced apart!
    const zones = [
      { cx: -65, cz: 360, r: 120 },   // Far South-West Savana
      { cx: 140, cz: 310, r: 130 },   // Far South-East Savana
      { cx: 290, cz: 190, r: 120 },   // East Savana plains
      { cx: 45, cz: 105, r: 95 },     // Central Savana near Bridge 2
      { cx: 155, cz: -15, r: 85 },    // Lake shore & pier area
      { cx: 175, cz: -83, r: 22 },    // Lake Oasis Island
      { cx: 340, cz: -160, r: 110 },  // Far East Highlands
      { cx: -270, cz: 190, r: 145 },  // Forest Biome
      { cx: -410, cz: 60, r: 110 },   // West Forest edge
      { cx: -245, cz: -145, r: 85 },  // Cave Approach
      { cx: -110, cz: -280, r: 115 }, // North-West Valley
      { cx: 115, cz: -310, r: 95 },   // Waterfall & Cliffs approach
    ];
    const gatePos = this.returnGate?.pos || this.spawnPos;
    const minGateDist = 60;

    for (let pass = 0; pass < 2; pass++) {
      const minSpacing = pass === 0 ? 90 : 52;
      for (let attempt = 0; attempt < 36; attempt++) {
        const z = zones[Math.floor(Math.random() * zones.length)];
        const ang = Math.random() * Math.PI * 2;
        const rad = Math.sqrt(Math.random()) * z.r;
        const x = Math.max(-560, Math.min(560, z.cx + Math.cos(ang) * rad));
        const pz = Math.max(-560, Math.min(560, z.cz + Math.sin(ang) * rad));

        // Keep strictly away from Return Gate & initial spawn!
        if (Math.hypot(x - gatePos.x, pz - gatePos.z) < minGateDist) continue;
        if (Math.hypot(x - this.spawnPos.x, pz - this.spawnPos.z) < minGateDist) continue;

        // Enforce wide spacing from every other active ammo pack!
        let tooClose = false;
        for (let k = 0; k < this.pickups.length; k++) {
          const other = this.pickups[k];
          if (!other.available || other.id === excludeId) continue;
          if (Math.hypot(x - other.pos.x, pz - other.pos.z) < minSpacing) {
            tooClose = true;
            break;
          }
        }
        if (tooClose) continue;

        const y = this.getGroundHeight(x, pz).y;
        if (y > this.waterY + 0.55 && y < 65) {
          return new THREE.Vector3(x, y, pz);
        }
      }
    }
    // Safe fallback far from gate
    return new THREE.Vector3(-190 + (Math.random() - 0.5) * 160, 12, 120 + (Math.random() - 0.5) * 160);
  }

  _buildRandomAmmoPickups() {
    this._ammoRingGeo = new THREE.RingGeometry(0.46, 0.66, 20);
    this._ammoPlinthGeo = new THREE.CylinderGeometry(0.40, 0.48, 0.10, 12);
    this._ammoPlinthMat = makeMat(0x78350f, 0.85);

    // Spawn 12 widely spaced random ammo packs across all 5 biomes (never near the Return Gate!)
    for (let i = 0; i < 12; i++) {
      const spec = this._rollAmmoSpec();
      const pos = this._pickRandomDrySpot(`sav_ammo_${i}`);
      const root = new THREE.Group();
      root.position.copy(pos);

      const plinth = new THREE.Mesh(this._ammoPlinthGeo, this._ammoPlinthMat);
      plinth.position.y = 0.05;
      plinth.receiveShadow = true;
      root.add(plinth);

      const ringMat = new THREE.MeshBasicMaterial({
        color: spec.color, transparent: true, opacity: 0.78, side: THREE.DoubleSide,
      });
      const ring = new THREE.Mesh(this._ammoRingGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.03;
      root.add(ring);

      const spinner = new THREE.Group();
      spinner.position.y = spec.floatY;
      root.add(spinner);

      this.group.add(root);

      const entry = {
        id: `sav_ammo_${i}`,
        kind: 'ammo',
        ...spec,
        root,
        spinner,
        ring,
        ringMat,
        pos,
        available: true,
        respawnTimer: 0,
        respawnSec: 18 + Math.random() * 8,
        phase: Math.random() * Math.PI * 2,
      };
      this.pickups.push(entry);
      this._attachAmmoMesh(entry);
    }
  }

  _attachAmmoMesh(entry) {
    // Clear previous spinner mesh if respawning as a new ammo type
    while (entry.spinner.children.length > 0) {
      entry.spinner.remove(entry.spinner.children[0]);
    }
    loadCachedGLTF(entry.url)
      .then(({ scene }) => {
        if (this.disposed) return;
        const clone = scene.clone(true);
        clone.traverse((c) => {
          c.userData.sharedAsset = true;
          if (c.isMesh) {
            c.castShadow = false;
            c.receiveShadow = true;
            c.frustumCulled = true;
          }
        });
        const box = new THREE.Box3().setFromObject(clone);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);
        const maxDim = Math.max(size.x, size.y, size.z, 0.01);
        const sc = entry.targetSize / maxDim;
        clone.scale.setScalar(sc);
        clone.position.set(-center.x * sc, -center.y * sc, -center.z * sc);
        if (entry.tiltZ) clone.rotation.z = entry.tiltZ;
        entry.spinner.add(clone);
      })
      .catch((err) => console.warn(`Gagal memuat ammo pack ${entry.id}:`, err));
  }

  collectPickup(pk) {
    if (!pk || !pk.available) return;
    pk.available = false;
    pk.root.visible = false;
    pk.respawnTimer = pk.respawnSec || 20;
  }

  _rawRaycastY(x, z, fromY = 260) {
    if (this.walkableMeshes.length === 0) return null;
    this._rayOrigin.set(x, fromY, z);
    this._raycaster.set(this._rayOrigin, this._rayDown);
    this._raycaster.far = 360;
    const hits = this._raycaster.intersectObjects(this.walkableMeshes, false);
    if (hits.length > 0) return hits[0].point.y;
    return null;
  }

  _placeReturnGateAndSpawn() {
    const center = this.meta?.biomes?.savana_plains?.center_blender || [0, -240];
    const basePos = b2t(center[0], center[1], 0); // Three.js (0, 0, +240)

    // Probe candidate dry spots near Savana Plains overlooking river, lake, forest, cave & cliffs!
    const offsets = [
      [0, 0], [8, -8], [-8, -10], [16, -20], [-14, -22], [24, -10], [0, -24],
    ];
    let bestX = basePos.x;
    let bestZ = basePos.z;
    let bestY = this._rawRaycastY(basePos.x, basePos.z) ?? 12.0;
    for (const [ox, oz] of offsets) {
      const tx = basePos.x + ox;
      const tz = basePos.z + oz;
      const ty = this._rawRaycastY(tx, tz);
      if (ty !== null && ty > this.waterY + 1.2 && ty < 28) {
        bestX = tx;
        bestZ = tz;
        bestY = ty;
        break;
      }
    }

    // Place the Return Gate well south of player spawn so arrival camera (z = bestZ + 5.2) is never occluded!
    const gateX = bestX;
    const gateZ = bestZ + 8.4;
    const gateY = this._rawRaycastY(gateX, gateZ) ?? bestY;

    this.spawnPos.set(bestX, bestY, bestZ);
    this.spawnRotY = Math.PI; // Facing North (-Z) toward the iconic 5-biome panorama!

    // Build cozy Hometown Return Gate (Gapura Kembali ke Rumah Heru) + stone landing pad
    const gate = new THREE.Group();
    gate.name = 'Savana_Return_Gate';
    gate.position.set(gateX, gateY, gateZ);

    const woodDark = makeMat(0x78350f, 0.86);
    const roofTile = makeMat(0xb91c1c, 0.72); // Terracotta red matching Rumah Heru!
    const stoneMat = makeMat(0x94a3b8, 0.90);
    const pathMat = makeMat(0xd9ccb8, 0.92);
    const glowLampMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });

    // Sandstone landing pad connecting gate straight toward the savanna meadow
    const pad = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.16, 9.8), pathMat);
    pad.position.set(0, -0.02, -4.4);
    pad.receiveShadow = true;
    gate.add(pad);

    for (const gx of [-2.25, 2.25]) {
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.68, 1.35, 0.68), stoneMat);
      base.position.set(gx, -0.18, 0);
      base.castShadow = true;
      base.receiveShadow = true;
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.38, 3.45, 0.38), woodDark);
      pillar.position.set(gx, 1.72, 0);
      pillar.castShadow = true;
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.30, 0.24), glowLampMat);
      lamp.position.set(gx * 0.80, 2.55, -0.26);
      gate.add(base, pillar, lamp);
    }

    const beam = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.32, 0.42), woodDark);
    beam.position.set(0, 3.25, 0);
    beam.castShadow = true;
    const roofL = new THREE.Mesh(new THREE.BoxGeometry(6.1, 0.16, 1.05), roofTile);
    roofL.position.set(0, 3.68, -0.35);
    roofL.rotation.x = -0.38;
    roofL.castShadow = true;
    const roofR = new THREE.Mesh(new THREE.BoxGeometry(6.1, 0.16, 1.05), roofTile);
    roofR.position.set(0, 3.68, 0.35);
    roofR.rotation.x = 0.38;
    roofR.castShadow = true;

    const signTex = makeSignTex('RUMAH HERU ↓', 'Tekan [E] atau Lewati Gapura', '#451a03', '#fbbf24', '#fffbeb');
    const signMat = [woodDark, woodDark, woodDark, woodDark, makeMat(0xffffff, 0.55, 0.05, { map: signTex }), makeMat(0xffffff, 0.55, 0.05, { map: signTex })];
    const sign = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.86, 0.12), signMat);
    sign.position.set(0, 2.74, 0);
    sign.castShadow = true;
    gate.add(beam, roofL, roofR, sign);

    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b, transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.15, 1.52, 32), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(0, 0.08, -0.6);
    gate.add(ring);

    const beaconMat = new THREE.MeshStandardMaterial({
      color: 0xfbbf24, emissive: 0xd97706, emissiveIntensity: 0.85, roughness: 0.2, metalness: 0.35,
    });
    const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), beaconMat);
    beacon.position.set(0, 2.0, -0.1);
    gate.add(beacon);

    const light = new THREE.PointLight(0xfbbf24, 2.6, 14);
    light.position.set(0, 2.2, -0.6);
    gate.add(light);

    this.group.add(gate);
    this.ownedObjects.push(gate);

    // 5-Biome Explorer Guide Signpost beside spawn landing pad
    // Pole stops cleanly underneath the board so both faces read without clipping!
    const guide = new THREE.Group();
    const gx = bestX + 3.2;
    const gz = bestZ - 1.2;
    const gy = this._rawRaycastY(gx, gz) ?? bestY;
    guide.position.set(gx, gy, gz);
    const gp = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.10, 1.52, 8), woodDark);
    gp.position.y = 0.76;
    gp.castShadow = true;
    const gpCap = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.08, 0.16), woodDark);
    gpCap.position.y = 1.52;
    const gbTex = makeSignTex('↑ TEBING & AIR TERJUN', '← Hutan/Goa   •   Danau →', '#064e3b', '#34d399', '#fef9c3');
    const gbMat = [woodDark, woodDark, woodDark, woodDark, makeMat(0xffffff, 0.6, 0.05, { map: gbTex }), makeMat(0xffffff, 0.6, 0.05, { map: gbTex })];
    const gb = new THREE.Mesh(new THREE.BoxGeometry(2.40, 0.70, 0.10), gbMat);
    gb.position.y = 1.88;
    gb.castShadow = true;
    guide.add(gp, gpCap, gb);
    this.group.add(guide);
    this.ownedObjects.push(guide);

    this.returnGate = {
      pos: new THREE.Vector3(gateX, gateY, gateZ),
      triggerZ: gateZ + 1.8,
      ring,
      ringMat,
      beacon,
    };
  }

  _isNearBridge(x, z) {
    for (let i = 0; i < this.bridgeZones.length; i++) {
      const bz = this.bridgeZones[i];
      const dx = x - bz.x;
      const dz = z - bz.z;
      if (dx * dx + dz * dz <= bz.rSq) return true;
    }
    return false;
  }

  _rawTerrainY(x, z, fromY = 260) {
    const target = this.terrainMeshes.length > 0 ? this.terrainMeshes : this.walkableMeshes;
    if (target.length === 0) return null;
    this._rayOrigin.set(x, fromY, z);
    this._raycaster.set(this._rayOrigin, this._rayDown);
    this._raycaster.far = 360;
    const hits = this._raycaster.intersectObjects(target, false);
    if (hits.length > 0) return hits[0].point.y;
    return null;
  }

  _sampleBridgeDeckY(x, z, fromY = 24) {
    if (this.bridgeDeckMeshes.length === 0 || !this._isNearBridge(x, z)) return null;
    const probeOffsets = [[0, 0], [0.38, 0], [-0.38, 0], [0, 0.38], [0, -0.38]];
    let bestY = null;
    for (const [ox, oz] of probeOffsets) {
      this._rayOrigin.set(x + ox, fromY, z + oz);
      this._raycaster.set(this._rayOrigin, this._rayDown);
      // Reach from +24 down to -10 so low lake piers & bridge ramps are ALWAYS hit!
      this._raycaster.far = 34;
      const hits = this._raycaster.intersectObjects(this.bridgeDeckMeshes, false);
      if (hits.length > 0) {
        const y = hits[0].point.y;
        if (bestY === null || y > bestY) bestY = y;
        if (ox === 0 && oz === 0) return y;
      }
    }
    return bestY;
  }

  // Exact uncached ground/bridge/pier height (used for the local player — 1 raycast/frame, zero sinking on slopes!)
  getExactGroundHeight(x, z) {
    if (this._isNearBridge(x, z)) {
      const bridgeY = this._sampleBridgeDeckY(x, z, 24);
      if (bridgeY !== null && bridgeY > this.waterY - 0.5) {
        return { y: bridgeY, onStairs: false, onBridge: true };
      }
    }
    const hitY = this._rawTerrainY(x, z, 260);
    let y = hitY !== null ? hitY : this._heightCache.y;
    if (y < this.waterY) y = this.waterY;
    return { y, onStairs: false, onBridge: false };
  }

  // True when (x, z) is deep lake/river water with NO bridge or pier deck above it!
  isWaterBlocked(x, z) {
    // 1. Always allow walking on the 3 arched bridges & the Grand Lake wooden pier!
    if (this._isNearBridge(x, z)) {
      const bridgeY = this._sampleBridgeDeckY(x, z, 24);
      if (bridgeY !== null && bridgeY > this.waterY - 0.25) {
        return false;
      }
    }
    // 2. Check real underlying terrain height against water level (-2.2m)
    const rawY = this._rawTerrainY(x, z, 260);
    if (rawY !== null && rawY < this.waterY + 0.08) {
      return true;
    }
    return false;
  }

  getGroundHeight(x, z) {
    // Fast spatial cell cache (0.25m cells, stride 8192) for enemies & pickups
    const cx = Math.round(x * 4);
    const cz = Math.round(z * 4);
    const key = cx * 8192 + cz;
    const cached = this._spatialHeightCache.get(key);
    if (cached !== undefined) {
      return { y: cached, onStairs: false };
    }

    // 1. Check bridge & lake pier deck planks ONLY when actually near one of the 3 bridges or fishing pier!
    const nearBridge = this._isNearBridge(x, z);
    if (nearBridge) {
      const bridgeY = this._sampleBridgeDeckY(x, z, 24);
      if (bridgeY !== null && bridgeY > this.waterY - 0.5) {
        if (this._spatialHeightCache.size > 3000) this._spatialHeightCache.clear();
        this._spatialHeightCache.set(key, bridgeY);
        this._heightCache.y = bridgeY;
        this._heightCache.valid = true;
        return { y: bridgeY, onStairs: false };
      }
    }

    // 2. Normal terrain / camp / cave floor raycast
    const hitY = this._rawTerrainY(x, z, 260);
    let y = hitY !== null ? hitY : this._heightCache.y;
    if (y < this.waterY) y = this.waterY;
    if (this._spatialHeightCache.size > 3000) this._spatialHeightCache.clear();
    this._spatialHeightCache.set(key, y);
    this._heightCache.x = x;
    this._heightCache.z = z;
    this._heightCache.y = y;
    this._heightCache.valid = true;
    return { y, onStairs: false };
  }

  // Smooth radial trunk collision so characters & enemies slide around Savana trees instead of clipping through!
  resolveObstacleCollision(pos, entityRadius = 0.45) {
    const list = this.treeColliders;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (pos.y > c.maxY || pos.y + 1.8 < c.minY) continue;
      const dx = pos.x - c.x;
      const dz = pos.z - c.z;
      const minD = c.r + entityRadius;
      if (Math.abs(dx) > minD || Math.abs(dz) > minD) continue;
      const dSq = dx * dx + dz * dz;
      if (dSq < minD * minD) {
        if (dSq > 1e-6) {
          const d = Math.sqrt(dSq);
          const push = (minD - d) / d;
          pos.x += dx * push;
          pos.z += dz * push;
        } else {
          pos.x += minD;
        }
      }
    }
  }

  detectBiome(x, z) {
    // Convert Three.js (x, z) back to Blender (x, -z) for exact meta comparison
    const bx = x;
    const by = -z;
    const biomes = this.meta?.biomes;
    if (!biomes) return { id: 'savana_plains', label: '🌾 Padang Savana' };

    // Cave mouth proximity
    if (biomes.cave_entrance?.mouth_blender) {
      const [cx, cy] = biomes.cave_entrance.mouth_blender;
      if (Math.hypot(bx - cx, by - cy) < 95) {
        return { id: 'cave_entrance', label: '🕳️ Pintu Masuk Goa' };
      }
    }
    // Cliff & Waterfall highlands
    if (biomes.cliff_waterfall?.waterfall_blender) {
      const [wx, wy] = biomes.cliff_waterfall.waterfall_blender;
      if (Math.hypot(bx - wx, by - wy) < 160 || by > 370) {
        return { id: 'cliff_waterfall', label: '🪨 Tebing & Air Terjun' };
      }
    }
    // Grand Lake
    if (biomes.grand_lake?.center_blender) {
      const [lx, ly] = biomes.grand_lake.center_blender;
      const [rx, ry] = biomes.grand_lake.radii || [132, 104];
      const norm = ((bx - lx) / (rx * 1.18)) ** 2 + ((by - ly) / (ry * 1.18)) ** 2;
      if (norm <= 1.0) {
        return { id: 'grand_lake', label: '🌊 Danau Besar & Dermaga' };
      }
    }
    // Lush Forest Biome
    if (biomes.forest_biome?.center_blender) {
      const [fx, fy] = biomes.forest_biome.center_blender;
      const [rx, ry] = biomes.forest_biome.radii || [230, 250];
      const norm = ((bx - fx) / rx) ** 2 + ((by - fy) / ry) ** 2;
      if (norm <= 1.0) {
        return { id: 'forest_biome', label: '🌲 Area Hutan' };
      }
    }
    return { id: 'savana_plains', label: '🌾 Padang Savana' };
  }

  spawnParticles(pos, color, count = 8, speed = 2.8, size = 0.09, gravity = 9.0) {
    const mat = this._getBasicMat(color);
    let spawned = 0;
    for (let i = 0; i < this._particlePool.length && spawned < count; i++) {
      const pt = this._particlePool[i];
      if (pt.active) continue;
      pt.active = true;
      pt.mesh.material = mat;
      pt.mesh.position.copy(pos);
      pt.mesh.scale.setScalar(size);
      pt.mesh.visible = true;
      const ang = Math.random() * Math.PI * 2;
      const spd = speed * (0.4 + Math.random() * 0.8);
      pt.vel.set(Math.cos(ang) * spd, speed * (0.5 + Math.random() * 0.7), Math.sin(ang) * spd);
      pt.baseSize = size;
      pt.maxLife = 0.4 + Math.random() * 0.35;
      pt.life = pt.maxLife;
      pt.gravity = gravity;
      spawned++;
    }
  }

  spawnMuzzleFlash(origin, dir, weaponType = 'pistol') {
    if (weaponType === 'bow') return;
    const slot = this._muzzleFlashPool.find((f) => !f.active) || this._muzzleFlashPool[0];
    const normDir = dir.clone().normalize();
    slot.active = true;
    slot.maxLife = weaponType === 'shotgun' ? 0.105 : 0.075;
    slot.life = slot.maxLife;
    slot.baseScale = weaponType === 'shotgun' ? 1.5 : 1.05;
    slot.peakLight = weaponType === 'shotgun' ? 10 : 6.5;
    slot.group.position.copy(origin);
    slot.group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normDir);
    slot.group.scale.setScalar(slot.baseScale);
    slot.haloMat.opacity = 0.55;
    slot.light.intensity = slot.peakLight;
    slot.group.visible = true;
  }

  spawnSlashWave(pos, maxRadius = 4.0, color = 0xfbbf24) {
    const slot = this._slashWavePool.find((w) => !w.active) || this._slashWavePool[0];
    slot.active = true;
    slot.maxLife = 0.44;
    slot.life = slot.maxLife;
    slot.maxRadius = maxRadius;
    slot.ringMat.color.setHex(color);
    slot.ringMat.opacity = 0.85;
    slot.arcMat.opacity = 0.95;
    slot.group.position.set(pos.x, pos.y + 0.52, pos.z);
    slot.group.scale.set(0.35, 1.0, 0.35);
    slot.group.rotation.y = Math.random() * Math.PI * 2;
    slot.group.visible = true;
  }

  spawnProjectile(origin, dir, weaponType, onHitTarget, onHitDummy, onNearNpc, onHitEnemy = null) {
    const slot = this._projectilePool.find((p) => !p.active);
    if (!slot) return;
    const isArrow = weaponType === 'bow';
    const normDir = dir.clone().normalize();
    slot.active = true;
    slot.isArrow = isArrow;
    slot.stuck = false;
    slot.trailTimer = 0;

    if (isArrow) {
      if (!slot.arrow3d) {
        slot.arrow3d = createFlyingArrow3D();
        if (slot.arrow3d) {
          slot.arrow3d.visible = false;
          this.group.add(slot.arrow3d);
        }
      }
      if (slot.arrow3d) {
        slot.mesh.visible = false;
        slot.arrow3d.position.copy(origin);
        slot.arrow3d.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normDir);
        slot.arrow3d.visible = true;
      } else {
        slot.mesh.geometry = this._sharedArrowGeo;
        slot.mesh.material = this._getBasicMat(0xfbbf24);
        slot.mesh.scale.setScalar(1.0);
        slot.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), normDir);
        slot.mesh.position.copy(origin);
        slot.mesh.visible = true;
      }
      slot.vel.copy(normDir).multiplyScalar(32);
      slot.life = 2.6;
    } else {
      if (slot.arrow3d) slot.arrow3d.visible = false;
      slot.mesh.geometry = this._sharedBulletGeo;
      slot.mesh.material = this._getBasicMat(0xfffbeb);
      slot.mesh.scale.setScalar(weaponType === 'shotgun' ? 0.85 : 1.0);
      slot.mesh.quaternion.identity();
      slot.mesh.position.copy(origin);
      slot.mesh.visible = true;
      slot.vel.copy(normDir).multiplyScalar(42);
      slot.life = 1.6;
    }
    slot.onHitTarget = onHitTarget;
    slot.onHitDummy = onHitDummy;
    slot.onNearNpc = onNearNpc;
    slot.onHitEnemy = onHitEnemy;
  }

  resolveHouseCollision() {}

  update(dt, _npcPos = null, enemies = null, playerPos = null) {
    this.elapsed += dt;

    // Animate & respawn random 3D ammo packs across Savana (distance-culled > 125m for 60 FPS!)
    for (let i = 0; i < this.pickups.length; i++) {
      const pk = this.pickups[i];
      if (!pk.available) {
        pk.respawnTimer -= dt;
        if (pk.respawnTimer <= 0) {
          const nextSpec = this._rollAmmoSpec();
          const nextPos = this._pickRandomDrySpot(pk.id);
          Object.assign(pk, nextSpec);
          pk.pos.copy(nextPos);
          pk.root.position.copy(nextPos);
          pk.ringMat.color.setHex(nextSpec.color);
          pk.spinner.position.y = nextSpec.floatY;
          pk.available = true;
          pk.root.visible = true;
          pk.respawnSec = 18 + Math.random() * 8;
          this._attachAmmoMesh(pk);
        }
        continue;
      }
      if (playerPos) {
        const dx = pk.pos.x - playerPos.x;
        const dz = pk.pos.z - playerPos.z;
        const near = dx * dx + dz * dz < 125 * 125;
        if (pk.root.visible !== near) pk.root.visible = near;
        if (!near) continue;
      }
      pk.spinner.rotation.y += dt * 1.4;
      pk.spinner.position.y = pk.floatY + Math.sin(this.elapsed * 2.6 + pk.phase) * 0.07;
      pk.ring.scale.setScalar(1.0 + Math.sin(this.elapsed * 3.0 + pk.phase) * 0.09);
    }

    // Animate flowing water UV scroll (River, Upper Pool, Lake, Waterfall)!
    for (const sc of this.uvScrollers) {
      if (sc.axis === 'u') sc.tex.offset.x = (sc.tex.offset.x + sc.speed * dt) % 1;
      else sc.tex.offset.y = (sc.tex.offset.y + sc.speed * dt) % 1;
    }

    // Pulse whitewater river & waterfall foam gently
    if (this.foamMats.length > 0) {
      const op = 0.72 + Math.sin(this.elapsed * 3.8) * 0.16;
      for (const fm of this.foamMats) fm.opacity = op;
    }

    // Pulse Hometown Return Gate beacon & waypoint ring
    if (this.returnGate) {
      const s = 1.0 + Math.sin(this.elapsed * 2.8) * 0.07;
      this.returnGate.ring.scale.setScalar(s);
      this.returnGate.ringMat.opacity = 0.56 + Math.sin(this.elapsed * 3.1) * 0.18;
      this.returnGate.beacon.rotation.y += dt * 1.8;
      this.returnGate.beacon.position.y = 2.0 + Math.sin(this.elapsed * 2.4) * 0.10;
    }

    for (const fl of this._muzzleFlashPool) {
      if (!fl.active) continue;
      fl.life -= dt;
      if (fl.life <= 0) {
        fl.active = false;
        fl.light.intensity = 0;
        fl.group.visible = false;
        continue;
      }
      const t = fl.life / fl.maxLife;
      fl.group.scale.setScalar(fl.baseScale * (0.65 + 0.55 * Math.sin(t * Math.PI)));
      fl.haloMat.opacity = 0.55 * t;
      fl.light.intensity = fl.peakLight * t * t;
    }

    // Update pooled bullets & 3D feathered arrows against Savana Goblins & terrain!
    const tmpVec = this._tmpVec || (this._tmpVec = new THREE.Vector3());
    const tmpDir = this._tmpDir || (this._tmpDir = new THREE.Vector3());
    const fwdZ = this._fwdZ || (this._fwdZ = new THREE.Vector3(0, 0, 1));
    const upY = this._upY || (this._upY = new THREE.Vector3(0, 1, 0));
    for (let i = 0; i < this._projectilePool.length; i++) {
      const pr = this._projectilePool[i];
      if (!pr.active) continue;
      pr.life -= dt;
      const obj = (pr.isArrow && pr.arrow3d) ? pr.arrow3d : pr.mesh;
      if (pr.stuck) {
        if (pr.life <= 0) { pr.active = false; pr.stuck = false; obj.visible = false; }
        continue;
      }
      if (pr.isArrow) {
        pr.vel.y -= 1.4 * dt;
        obj.position.addScaledVector(pr.vel, dt);
        if (pr.vel.lengthSq() > 0.01) {
          tmpDir.copy(pr.vel).normalize();
          obj.quaternion.setFromUnitVectors(pr.arrow3d ? fwdZ : upY, tmpDir);
        }
        pr.trailTimer -= dt;
        if (pr.trailTimer <= 0) {
          pr.trailTimer = 0.032;
          this.spawnParticles(obj.position, 0xfef08a, 1, 0.35, 0.045, 0.5);
        }
      } else {
        obj.position.addScaledVector(pr.vel, dt);
      }

      let hit = false;
      if (enemies && enemies.length > 0) {
        for (const en of enemies) {
          if (!en.alive) continue;
          const sc = en.scale || 1.0;
          tmpVec.set(en.root.position.x, en.root.position.y + 0.56 * sc, en.root.position.z);
          const dx = obj.position.x - tmpVec.x;
          const dz = obj.position.z - tmpVec.z;
          const dy = Math.abs(obj.position.y - tmpVec.y);
          if (Math.hypot(dx, dz) < 0.72 * sc && dy < 0.85 * sc) {
            if (pr.onHitEnemy) pr.onHitEnemy(en, obj.position.clone(), pr.vel.clone());
            hit = true;
            break;
          }
        }
      }
      if (hit || pr.life <= 0 || obj.position.y < this.waterY - 2) {
        pr.active = false;
        pr.stuck = false;
        obj.visible = false;
        pr.onHitTarget = null; pr.onHitDummy = null; pr.onNearNpc = null; pr.onHitEnemy = null;
      }
    }

    for (const sw of this._slashWavePool) {
      if (!sw.active) continue;
      sw.life -= dt;
      if (sw.life <= 0) { sw.active = false; sw.group.visible = false; continue; }
      const u = 1 - sw.life / sw.maxLife;
      const ease = 1 - Math.pow(1 - u, 2.5);
      const rad = 0.4 + ease * sw.maxRadius;
      sw.group.scale.set(rad, 1.0 + u * 0.4, rad);
      sw.group.rotation.y += dt * 14.0;
      const fade = 1 - u;
      sw.ringMat.opacity = 0.85 * fade;
      sw.arcMat.opacity = 0.95 * fade * fade;
    }

    for (const pt of this._particlePool) {
      if (!pt.active) continue;
      pt.life -= dt;
      pt.vel.y -= pt.gravity * dt;
      pt.mesh.position.addScaledVector(pt.vel, dt);
      pt.mesh.scale.setScalar(Math.max(0.01, (pt.life / pt.maxLife) * pt.baseSize));
      if (pt.life <= 0) { pt.active = false; pt.mesh.visible = false; }
    }
  }

  dispose() {
    this.disposed = true;
    const disposedTex = new Set();
    const disposedMat = new Set();
    for (const obj of this.ownedObjects) {
      obj.traverse((c) => {
        if (c.geometry) c.geometry.dispose();
        if (c.material) {
          const mats = Array.isArray(c.material) ? c.material : [c.material];
          for (const m of mats) {
            if (!m || disposedMat.has(m)) continue;
            disposedMat.add(m);
            if (m.map && m.map.isTexture && !disposedTex.has(m.map)) {
              disposedTex.add(m.map);
              m.map.dispose();
            }
            m.dispose();
          }
        }
      });
    }
    for (const t of this.clonedTextures) t.dispose();
    for (const m of this.clonedMats) m.dispose();
    for (const m of this._basicMatCache.values()) m.dispose();
    this._basicMatCache.clear();
    if (this._flashMats) for (const m of this._flashMats) m.dispose();
    if (this._ammoRingGeo) this._ammoRingGeo.dispose();
    if (this._ammoPlinthGeo) this._ammoPlinthGeo.dispose();
    if (this._ammoPlinthMat) this._ammoPlinthMat.dispose();
    for (const pk of this.pickups) {
      if (pk.ringMat) pk.ringMat.dispose();
    }
    this._sharedUnitBox.dispose();
    this._sharedBulletGeo.dispose();
    this._sharedArrowGeo.dispose();
    this._sharedSlashRingGeo.dispose();
    this._sharedSlashArcGeo.dispose();
    for (const sw of this._slashWavePool) { sw.ringMat.dispose(); sw.arcMat.dispose(); }
    this._sharedFlashCoreGeo.dispose();
    this._sharedFlashSpikeGeo.dispose();
    this._sharedFlashHaloGeo.dispose();
    if (this.group.parent) this.group.parent.remove(this.group);
    this.group.clear();
  }
}
