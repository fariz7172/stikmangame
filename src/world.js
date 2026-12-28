import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { createFlyingArrow3D, loadCachedGLTF } from './character.js';

const worldDraco = new DRACOLoader();
worldDraco.setDecoderPath('/draco/');
const worldGltfLoader = new GLTFLoader();
worldGltfLoader.setDRACOLoader(worldDraco);

// Cache static GLB house asset so returning from interior to island is instantaneous!
let cachedHousePromise = null;
function loadCachedHouseGLB() {
  if (!cachedHousePromise) {
    cachedHousePromise = new Promise((resolve, reject) => {
      worldGltfLoader.load('/models/asset%20builder/rumah_heru.glb', resolve, undefined, reject);
    });
  }
  return cachedHousePromise;
}

function makeMat(color, roughness = 0.78, metalness = 0.05, extras = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extras });
}

export class StikmanWorld {
  constructor(scene) {
    this.scene = scene;
    // All island objects live inside this.group so scene switching can cleanly dispose 100% of exterior VRAM!
    this.group = new THREE.Group();
    this.group.name = 'StikmanIslandRoot';
    this.scene.add(this.group);

    this.trees = [];
    this.crops = [];
    this.targets = [];
    this.vehicles = [];
    this.pickups = [];
    this.clouds = [];
    this.dummy = null;
    this.bench = null;
    this.bed = null;
    this.campfireLight = null;
    this.ocean = null;
    this.stairsBounds = null;
    this.savanaGate = null;
    this.elapsed = 0;
    this.disposed = false;

    // Rumah Heru interactive state — CENTERPIECE of Pekarangan Rumah Heru (facing South +Z!)
    this.house = {
      pos: new THREE.Vector3(0.0, 0, -6.5),
      rotY: 0.0,
      group: null,
      frontDoor: null,
      doorOpen: false,
      doorAngle: 0,
      // Pre-computed world coordinates from exact Blender export measurements!
      doorLocal: new THREE.Vector3(-1.479, 0.524, 2.35),
      porchStandLocal: new THREE.Vector3(-1.479, 0.524, 3.15),
      doorWorldPos: new THREE.Vector3(),
      exitSpawnPos: new THREE.Vector3(),
      exitRotY: 0.0,
    };
    this._computeHouseWorldAnchors();

    // Shared zero-leak object pools & cached geometries/materials!
    this._sharedUnitBox = new THREE.BoxGeometry(1, 1, 1);
    this._sharedBulletGeo = new THREE.SphereGeometry(0.08, 8, 8);
    this._sharedArrowGeo = new THREE.CylinderGeometry(0.02, 0.02, 0.65, 6);
    this._sharedFlashCoreGeo = new THREE.SphereGeometry(0.095, 10, 8);
    this._sharedFlashSpikeGeo = new THREE.ConeGeometry(0.08, 0.34, 6);
    this._sharedFlashHaloGeo = new THREE.SphereGeometry(0.24, 12, 10);
    this._basicMatCache = new Map();
    this._particlePool = [];
    this._projectilePool = [];
    this._muzzleFlashPool = [];
    this._initPools();

    this.buildSkyAndWater();
    this.buildTerrain();
    this.buildYardDecor();
    this.buildSavanaPath();
    this.buildForest();
    this.buildFarm();
    this.buildShootingRange();
    this.buildTrainingDummy();
    this.buildRestZone();
    this.buildVehicles();
    this.buildWatchtower();
    this.buildHouseHeru();
    this.buildPickups();
  }

  _computeHouseWorldAnchors() {
    const h = this.house;
    h.doorWorldPos.copy(h.doorLocal)
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), h.rotY)
      .add(h.pos);
    h.exitSpawnPos.copy(h.porchStandLocal)
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), h.rotY)
      .add(h.pos);
    h.exitRotY = h.rotY;
  }

  _worldToHouseLocal(x, z) {
    const dx = x - this.house.pos.x;
    const dz = z - this.house.pos.z;
    const c = Math.cos(-this.house.rotY);
    const s = Math.sin(-this.house.rotY);
    return { lx: dx * c + dz * s, lz: -dx * s + dz * c };
  }

  _houseLocalToWorld(lx, lz) {
    const c = Math.cos(this.house.rotY);
    const s = Math.sin(this.house.rotY);
    return { x: this.house.pos.x + lx * c + lz * s, z: this.house.pos.z - lx * s + lz * c };
  }

  buildHouseHeru() {
    const holder = new THREE.Group();
    holder.position.copy(this.house.pos);
    holder.rotation.y = this.house.rotY;
    this.group.add(holder);
    this.house.group = holder;

    // Warm porch lantern light
    const lantern = new THREE.PointLight(0xffb74d, 2.1, 8.5);
    lantern.position.set(-2.6, 1.9, 3.3);
    holder.add(lantern);

    // Stepping stone walkway straight from Rumah Heru front steps down into the courtyard
    const pathMat = makeMat(0xe7e5e4, 0.88);
    for (let i = 0; i < 4; i++) {
      const st = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.035, 0.72), pathMat);
      st.position.set(-1.48, 0.015, 4.75 + i * 0.92);
      st.receiveShadow = true;
      holder.add(st);
    }

    loadCachedHouseGLB().then((gltf) => {
      if (this.disposed) return;
      const model = gltf.scene.clone(true);
      model.traverse((obj) => {
        if (obj.isMesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
        if (obj.name === 'Front_Door') {
          this.house.frontDoor = obj;
          obj.rotation.y = 0;
        }
      });
      holder.add(model);
    }).catch((err) => {
      console.error('Gagal memuat rumah_heru.glb:', err);
    });
  }

  setHouseDoorOpen(open) {
    this.house.doorOpen = open;
  }

  // Keep player cleanly outside solid cottage walls (while allowing porch & doorway entry!)
  resolveHouseCollision(pos, ignoreDoorway = false) {
    const { lx, lz } = this._worldToHouseLocal(pos.x, pos.z);
    // Main solid house volume behind porch: lx in [-3.85, 3.85], lz in [-4.15, 2.38]
    const minX = -3.85, maxX = 3.85, minZ = -4.15, maxZ = 2.38;
    if (ignoreDoorway && Math.abs(lx - (-1.48)) < 0.72 && lz > 1.0) {
      return;
    }
    if (lx > minX && lx < maxX && lz > minZ && lz < maxZ) {
      const dLeft = lx - minX;
      const dRight = maxX - lx;
      const dBack = lz - minZ;
      const dFront = maxZ - lz;
      const m = Math.min(dLeft, dRight, dBack, dFront);
      let nlx = lx, nlz = lz;
      if (m === dFront) nlz = maxZ;
      else if (m === dBack) nlz = minZ;
      else if (m === dLeft) nlx = minX;
      else nlx = maxX;
      const w = this._houseLocalToWorld(nlx, nlz);
      pos.x = w.x;
      pos.z = w.z;
    }
  }

  buildSkyAndWater() {
    const skyCanvas = document.createElement('canvas');
    skyCanvas.width = 4;
    skyCanvas.height = 256;
    const g = skyCanvas.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0.0, '#1e64b8');
    grad.addColorStop(0.45, '#59b5f7');
    grad.addColorStop(0.75, '#bde5ff');
    grad.addColorStop(1.0, '#fef3c7');
    g.fillStyle = grad;
    g.fillRect(0, 0, 4, 256);
    const skyTex = new THREE.CanvasTexture(skyCanvas);
    skyTex.colorSpace = THREE.SRGBColorSpace;
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(140, 24, 16),
      new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, depthWrite: false })
    );
    this.group.add(sky);

    const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 });
    for (let i = 0; i < 11; i++) {
      const cg = new THREE.Group();
      const puffs = 3 + (i % 3);
      for (let p = 0; p < puffs; p++) {
        const m = new THREE.Mesh(new THREE.DodecahedronGeometry(1.4 + (p === 1 ? 0.6 : 0), 1), cloudMat);
        m.position.set((p - 1) * 1.4, (p % 2) * 0.35, (p % 3 - 1) * 0.4);
        m.scale.set(1.2, 0.72, 1.0);
        cg.add(m);
      }
      const ang = (i / 11) * Math.PI * 2;
      const rad = 26 + (i % 4) * 10;
      cg.position.set(Math.cos(ang) * rad, 16 + (i % 3) * 3.5, Math.sin(ang) * rad);
      cg.userData = { ang, rad, speed: 0.012 + (i % 4) * 0.004 };
      this.group.add(cg);
      this.clouds.push(cg);
    }

    this.ocean = new THREE.Mesh(
      new THREE.CircleGeometry(135, 48),
      new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.22, metalness: 0.15 })
    );
    this.ocean.rotation.x = -Math.PI / 2;
    this.ocean.position.y = -0.35;
    this.ocean.receiveShadow = true;
    this.group.add(this.ocean);
  }

  buildTerrain() {
    // Soft sandy shoreline & lush green Pekarangan Rumah Heru lawn
    const beach = new THREE.Mesh(new THREE.CylinderGeometry(28.5, 31.0, 0.6, 48), makeMat(0xfde68a, 0.92));
    beach.position.y = -0.31;
    beach.receiveShadow = true;
    this.group.add(beach);

    const lawn = new THREE.Mesh(new THREE.CylinderGeometry(25.2, 26.2, 0.36, 48), makeMat(0x52c459, 0.88));
    lawn.position.y = -0.18;
    lawn.receiveShadow = true;
    this.group.add(lawn);

    // Subtle organic darker grass patches around garden & orchard
    const patchMat = makeMat(0x2fb344, 0.92);
    for (const [x, z, r] of [[-11.0, -4.0, 5.2], [11.0, -12.0, 5.5], [13.5, 1.5, 4.8], [-12.0, 8.0, 4.6], [0, -14.5, 5.2]]) {
      const p = new THREE.Mesh(new THREE.CircleGeometry(r, 20), patchMat);
      p.rotation.x = -Math.PI / 2;
      p.position.set(x, 0.004, z);
      p.receiveShadow = true;
      this.group.add(p);
    }

    // Warm sandstone courtyard (Halaman Depan Rumah Heru!)
    const yardPad = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.035, 7.6), makeMat(0xe7dfd3, 0.88));
    yardPad.position.set(0.0, 0.004, 1.6);
    yardPad.receiveShadow = true;
    this.group.add(yardPad);

    const yardTrim = new THREE.Mesh(new THREE.BoxGeometry(10.0, 0.024, 8.0), makeMat(0xc7b79e, 0.9));
    yardTrim.position.set(0.0, 0.001, 1.6);
    yardTrim.receiveShadow = true;
    this.group.add(yardTrim);

    // Main front walkway from courtyard south through the wooden Pekarangan Gate
    const mainPath = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.028, 13.5), makeMat(0xd9ccb8, 0.9));
    mainPath.position.set(0.0, 0.003, 12.1);
    mainPath.receiveShadow = true;
    this.group.add(mainPath);

    // Gravel driveway / carport pad (Southeast front yard for Jeep & Motorcycle!)
    const carportPad = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.025, 4.6), makeMat(0xb8b2a6, 0.92));
    carportPad.position.set(6.0, 0.003, 10.1);
    carportPad.receiveShadow = true;
    this.group.add(carportPad);

    // Stepping stones from front courtyard west to Kebun Sayur & east to Rak Senjata!
    const stoneMat = makeMat(0xd6d3d1, 0.88);
    for (let i = 0; i < 5; i++) {
      const sW = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.50, 0.03, 8), stoneMat);
      sW.position.set(-5.2 - i * 0.95, 0.006, -1.0 + (i % 2 ? 0.14 : -0.14));
      sW.receiveShadow = true;
      this.group.add(sW);
    }
    for (let i = 0; i < 4; i++) {
      const sE = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.50, 0.03, 8), stoneMat);
      sE.position.set(5.2 + i * 1.15, 0.006, 1.4 + (i % 2 ? 0.12 : -0.12));
      sE.receiveShadow = true;
      this.group.add(sE);
    }

    // Connected perimeter wooden fence posts + rails around the outer homestead
    // (Leaves a wide open gateway on the South road leading out to Grand Savana!)
    const postMat = makeMat(0x92400e, 0.85);
    const railMat = makeMat(0xb45309, 0.85);
    const numPosts = 40;
    const fenceR = 24.3;
    const inSouthGate = (px, pz) => pz > 21.5 && Math.abs(px) < 3.1;
    for (let i = 0; i < numPosts; i++) {
      const a = (i / numPosts) * Math.PI * 2;
      const x1 = Math.cos(a) * fenceR;
      const z1 = Math.sin(a) * fenceR;
      if (!inSouthGate(x1, z1)) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.95, 6), postMat);
        post.position.set(x1, 0.475, z1);
        post.castShadow = true;
        this.group.add(post);
      }

      const an = ((i + 1) / numPosts) * Math.PI * 2;
      const x2 = Math.cos(an) * fenceR;
      const z2 = Math.sin(an) * fenceR;
      if (inSouthGate(x1, z1) || inSouthGate(x2, z2)) continue;
      const mx = (x1 + x2) * 0.5;
      const mz = (z1 + z2) * 0.5;
      const segLen = Math.hypot(x2 - x1, z2 - z1);
      const segAng = Math.atan2(x2 - x1, z2 - z1);
      for (const ry of [0.34, 0.72]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.09, segLen), railMat);
        rail.position.set(mx, ry, mz);
        rail.rotation.y = segAng;
        rail.castShadow = true;
        this.group.add(rail);
      }
    }
  }

  // Build the Hometown -> Grand Savana departure road, signpost, glowing portal arch & causeway pier!
  buildSavanaPath() {
    const woodDark = makeMat(0x78350f, 0.86);
    const woodWarm = makeMat(0xb45309, 0.82);
    const plankMat = makeMat(0xa16207, 0.84);
    const roofTile = makeMat(0x0f766e, 0.72); // Teal-emerald accent roof to distinguish the world travel gate!
    const stoneMat = makeMat(0x94a3b8, 0.90);
    const pathExtMat = makeMat(0xd9ccb8, 0.9);
    const borderStoneMat = makeMat(0xc7b79e, 0.92);
    const glowLampMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });

    const makeSignTex = (title, sub, bg = '#451a03', border = '#f59e0b', fg = '#fef3c7') => {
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
      ctx.font = 'bold 48px "Fredoka", "Plus Jakarta Sans", sans-serif';
      ctx.fillText(title, 256, 62);
      ctx.fillStyle = '#6ee7b7';
      ctx.font = 'bold 28px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(sub, 256, 114);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    };

    // 1. Extended sandstone road from Gapura (z=18.8) straight to open South fence (z=24.6)
    const extRoad = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.032, 6.0), pathExtMat);
    extRoad.position.set(0, 0.004, 21.7);
    extRoad.receiveShadow = true;
    this.group.add(extRoad);

    // Stepping stones & low stone curb edging guiding player eyes straight South!
    for (let z = 19.2; z <= 24.1; z += 0.98) {
      for (const side of [-1, 1]) {
        const curb = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.12, 0.72), borderStoneMat);
        curb.position.set(side * 1.72, 0.06, z);
        curb.castShadow = true;
        curb.receiveShadow = true;
        this.group.add(curb);
      }
    }

    // 2. Wooden departure pier/causeway bridging over the shoreline out toward the horizon (z=24.4..32.0)
    const pierGroup = new THREE.Group();
    const pierStart = 24.4;
    const pierEnd = 32.0;
    for (let z = pierStart; z <= pierEnd; z += 0.56) {
      const plank = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.12, 0.48), plankMat);
      plank.position.set(0, -0.02, z);
      plank.receiveShadow = true;
      plank.castShadow = true;
      pierGroup.add(plank);
    }
    for (let z = 25.0; z <= 31.8; z += 2.25) {
      for (const side of [-1, 1]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.12, 1.85, 7), woodDark);
        post.position.set(side * 1.66, 0.18, z);
        post.castShadow = true;
        pierGroup.add(post);
        if (z > 29.0) {
          const cap = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.16, 6), roofTile);
          cap.position.set(side * 1.66, 1.38, z);
          const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.22, 0.16), glowLampMat);
          bulb.position.set(side * 1.66, 1.20, z);
          pierGroup.add(cap, bulb);
        }
      }
    }
    for (const side of [-1, 1]) {
      for (const ry of [0.56, 0.92]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 7.2), woodWarm);
        rail.position.set(side * 1.66, ry, 28.2);
        rail.castShadow = true;
        pierGroup.add(rail);
      }
    }
    this.group.add(pierGroup);

    // 3. Roadside Direction Signpost beside the main South path at (2.4, 0, 18.2)
    // Pole ends cleanly beneath the sign board so zero clipping occurs on either face!
    const signGroup = new THREE.Group();
    signGroup.position.set(2.4, 0, 18.2);
    const sPost = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.09, 1.40, 8), woodDark);
    sPost.position.y = 0.70;
    sPost.castShadow = true;
    const sCap = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.08, 0.16), woodDark);
    sCap.position.y = 1.40;
    sCap.rotation.y = -0.35;
    const sBase = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.30, 0.22, 8), stoneMat);
    sBase.position.y = 0.11;
    const sTex = makeSignTex('PADANG SAVANA ↓', 'DANAU • GOA • TEBING • HUTAN', '#0f3f3a', '#34d399', '#fef9c3');
    const sBoardMat = [woodDark, woodDark, woodDark, woodDark, makeMat(0xffffff, 0.65, 0.05, { map: sTex }), makeMat(0xffffff, 0.65, 0.05, { map: sTex })];
    const sBoard = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.62, 0.10), sBoardMat);
    sBoard.position.set(0, 1.72, 0);
    sBoard.rotation.y = -0.35;
    sBoard.castShadow = true;
    signGroup.add(sBase, sPost, sCap, sBoard);
    this.group.add(signGroup);

    // 4. Grand Glowing Savana Travel Gate Arch right before the open South fence at (0, 0, 23.0)
    const portal = new THREE.Group();
    portal.name = 'Savana_Exit_Gate';
    portal.position.set(0, 0, 23.0);

    for (const gx of [-2.25, 2.25]) {
      const baseStone = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.48, 0.62), stoneMat);
      baseStone.position.set(gx, 0.24, 0);
      baseStone.castShadow = true;
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.38, 3.35, 0.38), woodDark);
      pillar.position.set(gx, 1.675, 0);
      pillar.castShadow = true;
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.30, 0.24), glowLampMat);
      lamp.position.set(gx * 0.80, 2.55, -0.26);
      const lampBack = lamp.clone();
      lampBack.position.z = 0.26;
      portal.add(baseStone, pillar, lamp, lampBack);
    }

    const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.32, 0.42), woodDark);
    crossBeam.position.set(0, 3.22, 0);
    crossBeam.castShadow = true;
    const roofL = new THREE.Mesh(new THREE.BoxGeometry(6.1, 0.16, 1.05), roofTile);
    roofL.position.set(0, 3.64, -0.35);
    roofL.rotation.x = -0.38;
    roofL.castShadow = true;
    const roofR = new THREE.Mesh(new THREE.BoxGeometry(6.1, 0.16, 1.05), roofTile);
    roofR.position.set(0, 3.64, 0.35);
    roofR.rotation.x = 0.38;
    roofR.castShadow = true;

    const gateTex = makeSignTex('MENUJU PADANG SAVANA', 'Tekan [E] atau Jalan Terus ↓', '#064e3b', '#fbbf24', '#fffbeb');
    const gateSignMat = [woodDark, woodDark, woodDark, woodDark, makeMat(0xffffff, 0.55, 0.05, { map: gateTex }), makeMat(0xffffff, 0.55, 0.05, { map: gateTex })];
    const gateSign = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.86, 0.12), gateSignMat);
    gateSign.position.set(0, 2.74, 0);
    gateSign.castShadow = true;
    portal.add(crossBeam, roofL, roofR, gateSign);

    // Subtle warm emerald-gold ground waypoint ring on the path!
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x10b981,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.15, 1.52, 32), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(0, 0.036, 0.65);
    portal.add(ring);

    // Floating emerald-gold travel crystal beacon suspended under the arch
    const beaconMat = new THREE.MeshStandardMaterial({
      color: 0x34d399,
      emissive: 0x10b981,
      emissiveIntensity: 0.85,
      roughness: 0.2,
      metalness: 0.35,
    });
    const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), beaconMat);
    beacon.position.set(0, 1.98, 0.2);
    portal.add(beacon);

    // Soft inviting emerald lantern glow lighting the road
    const portalLight = new THREE.PointLight(0x34d399, 2.8, 12);
    portalLight.position.set(0, 2.1, -0.3);
    portal.add(portalLight);

    // Warm path guide lanterns flanking the walkway between Gapura (14.8) and Portal (23.0)
    for (const [lx, lz] of [[-2.1, 18.8], [2.1, 18.8]]) {
      const lp = new THREE.Group();
      lp.position.set(lx, 0, lz);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.075, 1.9, 7), woodDark);
      pole.position.y = 0.95;
      pole.castShadow = true;
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.18, 6), roofTile);
      cap.position.y = 2.08;
      const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, 0.18), glowLampMat);
      bulb.position.y = 1.88;
      lp.add(pole, cap, bulb);
      this.group.add(lp);
    }

    this.group.add(portal);
    this.savanaGate = {
      pos: new THREE.Vector3(0, 0, 23.0),
      signPos: new THREE.Vector3(2.4, 0, 18.2),
      triggerZ: 25.0,
      returnSpawnPos: new THREE.Vector3(0, 0, 18.2),
      returnSpawnRotY: Math.PI,
      ring,
      ringMat,
      beacon,
    };
  }

  // Cozy Indonesian Homestead Details: Front Gate (Gapura), Flowerbeds, Stone Well, Lanterns & Firewood!
  buildYardDecor() {
    const woodDark = makeMat(0x78350f, 0.86);
    const woodWarm = makeMat(0xb45309, 0.82);
    const roofTile = makeMat(0xb91c1c, 0.72);
    const stoneMat = makeMat(0x94a3b8, 0.90);
    const hedgeMat = makeMat(0x16a34a, 0.85);
    const glowMat  = new THREE.MeshBasicMaterial({ color: 0xfef08a });

    // 1. Wooden Front Yard Gate (Gapura Pekarangan Rumah Heru) at South entrance (0, 0, 14.8)!
    const makeGapuraTex = (title, sub) => {
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 128;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#5c260a';
      ctx.fillRect(0, 0, 512, 128);
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 8;
      ctx.strokeRect(8, 8, 496, 112);
      ctx.fillStyle = '#fef3c7';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 38px "Fredoka", "Plus Jakarta Sans", sans-serif';
      ctx.fillText(title, 256, 48);
      ctx.fillStyle = '#fde68a';
      ctx.font = 'bold 23px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(sub, 256, 92);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    };
    const gapuraNorthTex = makeGapuraTex('RUMAH HERU', 'Keluar Selatan ↓ Padang Savana');
    const gapuraSouthTex = makeGapuraTex('SELAMAT DATANG', 'Pekarangan Rumah Heru');
    const ironMat = makeMat(0x1f2937, 0.55, 0.7);

    const gate = new THREE.Group();
    gate.position.set(0, 0, 14.8);
    for (const gx of [-2.3, 2.3]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.36, 3.1, 0.36), woodDark);
      pillar.position.set(gx, 1.55, 0);
      pillar.castShadow = true;
      const baseStone = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.42, 0.54), stoneMat);
      baseStone.position.set(gx, 0.21, 0);
      baseStone.castShadow = true;
      gate.add(pillar, baseStone);

      // Gate hanging lanterns with visible iron bracket & hanging cord
      const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.06, 0.06), ironMat);
      bracket.position.set(gx * 0.90, 2.74, 0.20);
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.30, 6), ironMat);
      cord.position.set(gx * 0.82, 2.60, 0.25);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.12, 6), ironMat);
      cap.position.set(gx * 0.82, 2.49, 0.25);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.28, 0.22), glowMat);
      lamp.position.set(gx * 0.82, 2.31, 0.25);
      gate.add(bracket, cord, cap, lamp);
    }
    const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.28, 0.34), woodDark);
    crossBeam.position.set(0, 2.95, 0);
    crossBeam.castShadow = true;
    const gateRoofL = new THREE.Mesh(new THREE.BoxGeometry(6.0, 0.14, 0.95), roofTile);
    gateRoofL.position.set(0, 3.35, -0.32); gateRoofL.rotation.x = -0.36; gateRoofL.castShadow = true;
    const gateRoofR = new THREE.Mesh(new THREE.BoxGeometry(6.0, 0.14, 0.95), roofTile);
    gateRoofR.position.set(0, 3.35, 0.32);  gateRoofR.rotation.x = 0.36;  gateRoofR.castShadow = true;
    const signBoardMat = [
      woodDark, woodDark, woodDark, woodDark,
      makeMat(0xffffff, 0.6, 0.05, { map: gapuraSouthTex }), // +Z south face (returning home)
      makeMat(0xffffff, 0.6, 0.05, { map: gapuraNorthTex }), // -Z north face (heading to Savana)
    ];
    const signBoard = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.56, 0.10), signBoardMat);
    signBoard.position.set(0, 2.58, 0.0);
    gate.add(crossBeam, gateRoofL, gateRoofR, signBoard);

    // Short front wooden picket fence wings flanking the Gapura gate (leaving wide side paths!)
    for (const dir of [-1, 1]) {
      for (let i = 1; i <= 4; i++) {
        const fx = dir * (2.3 + i * 1.15);
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.95, 0.14), woodDark);
        post.position.set(fx, 0.475, 0); post.castShadow = true;
        gate.add(post);
      }
      for (const ry of [0.32, 0.72]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.08, 0.07), woodWarm);
        rail.position.set(dir * 4.6, ry, 0); rail.castShadow = true;
        gate.add(rail);
      }
    }
    this.group.add(gate);

    // 2. Colorful Front Flowerbeds flanking Rumah Heru's porch & courtyard!
    const flowerColors = [0xf43f5e, 0xfacc15, 0xec4899, 0x38bdf8, 0xfb923c];
    const flowerMats = flowerColors.map((c) => makeMat(c, 0.65));
    const bedSpots = [
      [-4.6, -2.8, 2.1, 1.1],
      [ 3.2, -2.8, 2.4, 1.1],
      [-5.1,  5.3, 2.4, 1.0],
      [ 4.2,  5.3, 2.4, 1.0],
    ];
    bedSpots.forEach(([bx, bz, bw, bd], bIdx) => {
      const fb = new THREE.Group();
      fb.position.set(bx, 0, bz);
      const border = new THREE.Mesh(new THREE.BoxGeometry(bw, 0.22, bd), stoneMat);
      border.position.y = 0.11; border.castShadow = true; border.receiveShadow = true;
      const soil = new THREE.Mesh(new THREE.BoxGeometry(bw - 0.22, 0.24, bd - 0.22), makeMat(0x5c3a21, 0.95));
      soil.position.y = 0.12;
      fb.add(border, soil);
      for (let i = 0; i < 6; i++) {
        const fx = ((i % 3) - 1) * (bw * 0.28);
        const fz = (i < 3 ? -0.22 : 0.22);
        const bush = new THREE.Mesh(new THREE.DodecahedronGeometry(0.24, 0), hedgeMat);
        bush.position.set(fx, 0.34, fz); bush.castShadow = true;
        const bloom = new THREE.Mesh(new THREE.SphereGeometry(0.11, 7, 6), flowerMats[(i + bIdx) % flowerMats.length]);
        bloom.position.set(fx, 0.54, fz);
        fb.add(bush, bloom);
      }
      this.group.add(fb);
    });

    // 3. Classic Village Stone Well (Sumur Timba) in the East Front Lawn at (6.4, 0, -2.2)
    const well = new THREE.Group();
    well.position.set(6.4, 0, -2.2);
    const wellBase = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.80, 0.78, 12), stoneMat);
    wellBase.position.y = 0.39; wellBase.castShadow = true; wellBase.receiveShadow = true;
    const wellWater = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.56, 0.05, 12), makeMat(0x0ea5e9, 0.2, 0.2));
    wellWater.position.y = 0.66;
    well.add(wellBase, wellWater);
    for (const wx of [-0.62, 0.62]) {
      const wp = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 1.55, 6), woodDark);
      wp.position.set(wx, 1.48, 0); wp.castShadow = true;
      well.add(wp);
    }
    const wellRoofL = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.10, 0.82), roofTile);
    wellRoofL.position.set(0, 2.38, -0.32); wellRoofL.rotation.x = -0.46; wellRoofL.castShadow = true;
    const wellRoofR = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.10, 0.82), roofTile);
    wellRoofR.position.set(0, 2.38, 0.32);  wellRoofR.rotation.x = 0.46;  wellRoofR.castShadow = true;
    const roller = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.35, 8), woodWarm);
    roller.rotation.z = Math.PI / 2; roller.position.y = 1.65;
    well.add(wellRoofL, wellRoofR, roller);
    this.group.add(well);

    // 4. Stacked Firewood & Water Barrel neatly beside Rumah Heru's East Wall (4.65, 0, -6.4)
    const woodPile = new THREE.Group();
    woodPile.position.set(4.65, 0, -6.4);
    const logMat = makeMat(0x7c2d12, 0.9);
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3 - row; col++) {
        const log = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.85, 7), logMat);
        log.rotation.x = Math.PI / 2;
        log.position.set((col - (2 - row) * 0.5) * 0.24, 0.11 + row * 0.19, 0);
        log.castShadow = true;
        woodPile.add(log);
      }
    }
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.30, 0.78, 10), woodWarm);
    barrel.position.set(0.05, 0.39, -1.15); barrel.castShadow = true;
    woodPile.add(barrel);
    this.group.add(woodPile);

    // 5. Cozy Garden Lantern Posts lighting the front courtyard walkway!
    for (const [lx, lz] of [[-2.4, 5.2], [2.4, 5.2]]) {
      const lp = new THREE.Group();
      lp.position.set(lx, 0, lz);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 2.05, 8), woodDark);
      pole.position.y = 1.025; pole.castShadow = true;
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.2, 6), roofTile);
      cap.position.y = 2.26;
      const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.24, 0.20), glowMat);
      bulb.position.y = 2.04;
      lp.add(pole, cap, bulb);
      this.group.add(lp);
    }

    // 6. Rustic Wooden Canopy over the Backyard Weapon Rack (East Side Yard at x=9.0, z=2.6)!
    const canopy = new THREE.Group();
    canopy.position.set(9.0, 0, 2.6);
    for (const [px, pz] of [[-3.7, -0.85], [3.7, -0.85], [-3.7, 0.85], [3.7, 0.85]]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.10, 2.35, 8), woodDark);
      p.position.set(px, 1.175, pz); p.castShadow = true;
      canopy.add(p);
    }
    const awning = new THREE.Mesh(new THREE.BoxGeometry(8.0, 0.12, 2.25), woodWarm);
    awning.position.set(0, 2.38, 0); awning.rotation.x = 0.10; awning.castShadow = true;
    canopy.add(awning);
    this.group.add(canopy);
  }

  buildForest() {
    // Lush shade & orchard trees framing the back & sides of Pekarangan Rumah Heru (all choppable!)
    const spots = [
      [-7.2, -13.5], [0.2, -15.6], [5.4, -13.2],
      [15.4, -2.8], [15.0, 4.2],
      [-16.4, -5.2], [-15.8, 1.6],
    ];
    const trunkMat = makeMat(0x78350f, 0.9);
    const leafMats = [makeMat(0x16a34a, 0.82), makeMat(0x15803d, 0.82), makeMat(0x22c55e, 0.8)];

    spots.forEach(([x, z], idx) => {
      const group = new THREE.Group();
      group.position.set(x, 0, z);
      const pivot = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.34, 1.8, 8), trunkMat);
      trunk.position.y = 0.9; trunk.castShadow = true; trunk.receiveShadow = true;
      pivot.add(trunk);
      const c1 = new THREE.Mesh(new THREE.ConeGeometry(1.45, 1.9, 8), leafMats[idx % 3]);
      c1.position.y = 2.35; c1.castShadow = true;
      const c2 = new THREE.Mesh(new THREE.ConeGeometry(1.1, 1.55, 8), leafMats[(idx + 1) % 3]);
      c2.position.y = 3.35; c2.castShadow = true;
      const c3 = new THREE.Mesh(new THREE.ConeGeometry(0.7, 1.1, 8), leafMats[(idx + 2) % 3]);
      c3.position.y = 4.15; c3.castShadow = true;
      pivot.add(c1, c2, c3);
      const stump = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 0.32, 8), trunkMat);
      stump.position.y = 0.16; stump.castShadow = true;
      group.add(stump, pivot);
      this.group.add(group);
      this.trees.push({ group, pivot, pos: new THREE.Vector3(x, 0, z), hp: 3, maxHp: 3, shakeTime: 0, felled: false, regrowTimer: 0 });
    });
  }

  buildFarm() {
    // Tidy 2x2 Homestead Kitchen Garden on the West Side Yard of Rumah Heru!
    const spots = [[-9.0, -5.8], [-9.0, -2.4], [-12.6, -5.8], [-12.6, -2.4]];
    const borderMat = makeMat(0x92400e, 0.85);
    const soilMat = makeMat(0x5c3a21, 0.95);
    const cropMat = makeMat(0xfacc15, 0.7);
    const berryMat = makeMat(0xef4444, 0.55);

    spots.forEach(([x, z], idx) => {
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.18, 2.2), borderMat);
      frame.position.y = 0.09; frame.receiveShadow = true; frame.castShadow = true;
      const soil = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.2, 1.9), soilMat);
      soil.position.y = 0.1; soil.receiveShadow = true;
      g.add(frame, soil);
      const plants = new THREE.Group();
      for (let ix = -1; ix <= 1; ix++) {
        for (let iz = -1; iz <= 1; iz++) {
          const isBerry = idx % 2 === 1;
          const p = new THREE.Mesh(
            isBerry ? new THREE.DodecahedronGeometry(0.24, 0) : new THREE.ConeGeometry(0.18, 0.65, 6),
            isBerry ? makeMat(0x16a34a, 0.8) : cropMat
          );
          p.position.set(ix * 0.65, isBerry ? 0.36 : 0.48, iz * 0.55);
          p.castShadow = true;
          if (isBerry) {
            const b = new THREE.Mesh(new THREE.SphereGeometry(0.08, 6, 6), berryMat);
            b.position.set(0.12, 0.1, 0.12);
            p.add(b);
          }
          plants.add(p);
        }
      }
      g.add(plants);
      this.group.add(g);
      this.crops.push({ group: g, plants, pos: new THREE.Vector3(x, 0, z), type: idx % 2 === 0 ? 'hoe' : 'pick', ready: true, regrowTimer: 0 });
    });
  }

  buildShootingRange() {
    // Backyard Target Practice Range in the Northeast corner behind Rumah Heru!
    const barrier = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.85, 0.35), makeMat(0x92400e, 0.85));
    barrier.position.set(11.0, 0.425, -8.5);
    barrier.castShadow = true; barrier.receiveShadow = true;
    this.group.add(barrier);

    const positions = [[8.0, -13.2], [9.5, -14.3], [11.0, -15.2], [12.5, -14.3], [14.0, -13.2]];
    const postMat = makeMat(0x78350f, 0.88);
    const whiteMat = makeMat(0xf8fafc, 0.6);
    const redMat = makeMat(0xef4444, 0.55);

    positions.forEach(([x, z]) => {
      const base = new THREE.Group();
      base.position.set(x, 0, z);
      const stand = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.25, 0.5), postMat);
      stand.position.y = 0.125; stand.castShadow = true;
      base.add(stand);
      const hinge = new THREE.Group();
      hinge.position.y = 0.25;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.05, 8), postMat);
      pole.position.y = 0.52; pole.castShadow = true;
      const outer = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.56, 0.1, 20), redMat);
      outer.rotation.x = Math.PI / 2; outer.position.y = 1.15; outer.castShadow = true;
      const mid = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.11, 20), whiteMat);
      mid.rotation.x = Math.PI / 2; mid.position.y = 1.15;
      const bull = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.12, 16), redMat);
      bull.rotation.x = Math.PI / 2; bull.position.y = 1.15;
      hinge.add(pole, outer, mid, bull);
      base.add(hinge);
      this.group.add(base);
      this.targets.push({ base, hinge, hitCenter: new THREE.Vector3(x, 1.4, z), down: false, resetTimer: 0 });
    });
  }

  buildTrainingDummy() {
    const g = new THREE.Group();
    g.position.set(5.8, 0, 5.2);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.6, 0.22, 12), makeMat(0x78350f, 0.88));
    base.position.y = 0.11; base.castShadow = true;
    g.add(base);
    const pivot = new THREE.Group();
    pivot.position.y = 0.22;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 1.25, 8), makeMat(0x92400e, 0.85));
    pole.position.y = 0.62;
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.2, 0.65, 10), makeMat(0xd97706, 0.85));
    torso.position.y = 0.85; torso.castShadow = true;
    const arms = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.05, 8), makeMat(0x92400e, 0.85));
    arms.rotation.z = Math.PI / 2; arms.position.y = 1.02; arms.castShadow = true;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.21, 12, 10), makeMat(0xfde68a, 0.8));
    head.position.y = 1.38; head.castShadow = true;
    pivot.add(pole, torso, arms, head);
    g.add(pivot);
    this.group.add(g);
    this.dummy = { group: g, pivot, pos: new THREE.Vector3(5.8, 0, 5.2), wobbleVel: 0, wobbleAngle: 0, wobbleAxis: new THREE.Vector3(1, 0, 0) };
  }

  buildRestZone() {
    // Cozy Wooden Yard Bench on the West edge of the front courtyard facing Rumah Heru
    const bench = new THREE.Group();
    bench.position.set(-5.6, 0, 2.2);
    bench.rotation.y = Math.PI * 0.42;
    const wood = makeMat(0xb45309, 0.8);
    const iron = makeMat(0x334155, 0.5, 0.7);
    const seat = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.1, 0.55), wood);
    seat.position.y = 0.42; seat.castShadow = true; seat.receiveShadow = true;
    const back = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.45, 0.08), wood);
    back.position.set(0, 0.72, -0.24); back.rotation.x = -0.14; back.castShadow = true;
    for (const lx of [-0.75, 0.75]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.42, 0.48), iron);
      leg.position.set(lx, 0.21, 0); leg.castShadow = true;
      bench.add(leg);
    }
    bench.add(seat, back);
    this.group.add(bench);
    this.bench = { group: bench, pos: bench.position.clone(), seatPos: new THREE.Vector3(-5.6, 0.08, 2.2), seatRotY: bench.rotation.y };

    // Backyard Campfire & Tent lounge in the Southwest yard
    const camp = new THREE.Group();
    camp.position.set(-11.4, 0, 7.6);
    const tent = new THREE.Mesh(new THREE.ConeGeometry(2.0, 2.2, 4), makeMat(0x0284c7, 0.82));
    tent.position.set(-1.8, 1.1, -0.8); tent.rotation.y = Math.PI / 4; tent.castShadow = true;
    camp.add(tent);
    const matBase = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.12, 2.0), makeMat(0xef4444, 0.85));
    matBase.position.set(0.8, 0.06, 0.2); matBase.receiveShadow = true;
    const pillow = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.16, 0.42), makeMat(0xf8fafc, 0.88));
    pillow.position.set(0.8, 0.15, -0.58);
    camp.add(matBase, pillow);

    const stoneMat = makeMat(0x64748b, 0.9);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const st = new THREE.Mesh(new THREE.DodecahedronGeometry(0.18, 0), stoneMat);
      st.position.set(2.8 + Math.cos(a) * 0.55, 0.12, 1.1 + Math.sin(a) * 0.55);
      camp.add(st);
    }
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.65, 6), new THREE.MeshBasicMaterial({ color: 0xf97316 }));
    flame.position.set(2.8, 0.35, 1.1);
    camp.add(flame);
    this.campfireFlame = flame;
    const fireLight = new THREE.PointLight(0xfb923c, 2.4, 9);
    fireLight.position.set(2.8, 0.9, 1.1);
    camp.add(fireLight);
    this.campfireLight = fireLight;
    this.group.add(camp);
    this.bed = { pos: new THREE.Vector3(-10.6, 0, 7.8), sleepPos: new THREE.Vector3(-10.6, 0.12, 7.8), sleepRotY: 0 };
  }

  buildVehicles() {
    const wheelMat = makeMat(0x111827, 0.85);
    const rimMat = makeMat(0xe2e8f0, 0.3, 0.7);

    // 1. Yellow Jeep parked neatly on the Southeast front carport pad!
    const car = new THREE.Group();
    car.position.set(7.4, 0, 10.2); car.rotation.y = -Math.PI * 0.5;
    const carBody = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.58, 2.5), makeMat(0xfacc15, 0.4, 0.25));
    carBody.position.y = 0.56; carBody.castShadow = true;
    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.3, 0.9), makeMat(0xeab308, 0.4, 0.25));
    hood.position.set(0, 0.9, 0.72); hood.castShadow = true;
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.48, 0.08), makeMat(0xbae6fd, 0.15, 0.2, { transparent: true, opacity: 0.65 }));
    windshield.position.set(0, 1.18, 0.34); windshield.rotation.x = -0.22;
    const seat = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.24, 0.65), makeMat(0x334155, 0.85));
    seat.position.set(0, 0.55, -0.35);
    const carWheels = [];
    for (const [wx, wz] of [[-0.8, 0.82], [0.8, 0.82], [-0.8, -0.82], [0.8, -0.82]]) {
      const wg = new THREE.Group(); wg.position.set(wx, 0.32, wz);
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.24, 14), wheelMat);
      tire.rotation.z = Math.PI / 2; tire.castShadow = true;
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.26, 8), rimMat);
      rim.rotation.z = Math.PI / 2;
      wg.add(tire, rim); car.add(wg); carWheels.push(wg);
    }
    const hlMat = new THREE.MeshBasicMaterial({ color: 0xfef9c3 });
    for (const hx of [-0.46, 0.46]) {
      const hl = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), hlMat);
      hl.position.set(hx, 0.72, 1.26); car.add(hl);
    }
    car.add(carBody, hood, windshield, seat);
    this.group.add(car);
    this.vehicles.push({ id: 'car', label: 'Naik Mobil Jeep', anim: 'Drive_Car', group: car, wheels: carWheels, seatOffset: new THREE.Vector3(0, 0.14, -0.15), speed: 0, maxSpeed: 10.5, turnSpeed: 2.3 });

    // 2. Red Motorcycle parked beside the Jeep in the front yard carport
    const moto = new THREE.Group();
    moto.position.set(4.1, 0, 10.0); moto.rotation.y = -Math.PI * 0.75;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.42, 1.35), makeMat(0xef4444, 0.35, 0.35));
    frame.position.set(0, 0.56, 0); frame.castShadow = true;
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.75, 8), rimMat);
    handle.rotation.z = Math.PI / 2; handle.position.set(0, 0.88, 0.48);
    const mWheels = [];
    for (const wz of [0.68, -0.68]) {
      const wg = new THREE.Group(); wg.position.set(0, 0.3, wz);
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.18, 14), wheelMat);
      tire.rotation.z = Math.PI / 2; tire.castShadow = true;
      wg.add(tire); moto.add(wg); mWheels.push(wg);
    }
    moto.add(frame, handle);
    this.group.add(moto);
    this.vehicles.push({ id: 'moto', label: 'Naik Motor Merah', anim: 'Ride_Motorcycle', group: moto, wheels: mWheels, seatOffset: new THREE.Vector3(0, 0.18, -0.05), speed: 0, maxSpeed: 13.0, turnSpeed: 2.8 });

    // 3. Cute Cartoon Horse grazing beside the front-west yard path
    const horse = new THREE.Group();
    horse.position.set(-4.6, 0, 10.2); horse.rotation.y = Math.PI * 0.65;
    const coat = makeMat(0x92400e, 0.85);
    const mane = makeMat(0x451a03, 0.9);
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.55, 1.32), coat); body.position.set(0, 0.85, 0); body.castShadow = true;
    const neck = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.62, 0.32), coat); neck.position.set(0, 1.24, 0.56); neck.rotation.x = 0.35; neck.castShadow = true;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.3, 0.55), coat); head.position.set(0, 1.48, 0.82); head.rotation.x = 0.2; head.castShadow = true;
    const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.12, 0.5), makeMat(0x7c2d12, 0.7)); saddle.position.set(0, 1.14, 0);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.55, 0.14), mane); tail.position.set(0, 0.82, -0.72); tail.rotation.x = -0.3;
    const horseLegs = [];
    for (const [lx, lz] of [[-0.2, 0.46], [0.2, 0.46], [-0.2, -0.46], [0.2, -0.46]]) {
      const lg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.65, 0.16), coat);
      lg.position.set(lx, 0.33, lz); lg.castShadow = true; horse.add(lg); horseLegs.push(lg);
    }
    horse.add(body, neck, head, saddle, tail);
    this.group.add(horse);
    this.vehicles.push({ id: 'horse', label: 'Naik Kuda', anim: 'Ride_Horse', group: horse, wheels: [], horseLegs, seatOffset: new THREE.Vector3(0, 0.56, 0.02), speed: 0, maxSpeed: 9.5, turnSpeed: 2.6 });
  }

  buildWatchtower() {
    const g = new THREE.Group();
    const deckX = -14.6, deckZ = -13.8, deckH = 1.9;
    const wood = makeMat(0xa16207, 0.85);
    const darkWood = makeMat(0x713f12, 0.88);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.2, 3.4), wood);
    deck.position.set(deckX, deckH - 0.1, deckZ); deck.castShadow = true; deck.receiveShadow = true;
    g.add(deck);
    for (const [px, pz] of [[-1.5, -1.5], [1.5, -1.5], [-1.5, 1.5], [1.5, 1.5]]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, deckH, 8), darkWood);
      post.position.set(deckX + px, deckH / 2, deckZ + pz); post.castShadow = true;
      g.add(post);
    }
    const nSteps = 9;
    for (let i = 0; i < nSteps; i++) {
      const t = (i + 1) / nSteps;
      const step = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.22, 0.44), wood);
      step.position.set(deckX, t * deckH - 0.11, deckZ + 1.7 + (1 - t) * 3.5);
      step.castShadow = true; step.receiveShadow = true;
      g.add(step);
    }
    this.group.add(g);
    this.stairsBounds = { deckX, deckZ, deckH, deckHalf: 1.7, rampZStart: deckZ + 5.2, rampZEnd: deckZ + 1.7, rampHalfX: 0.95 };
  }

  // Build glowing 3D collectible Weapons & Ammo Packs neatly under the East Yard Weapon Canopy!
  buildPickups() {
    const specs = [
      // 5 Collectible 3D Weapons lined cleanly under the Pekarangan Weapon Canopy (x=5.8..12.2, z=2.6)
      {
        id: 'pickup_sword', kind: 'weapon', weaponId: 'sword',
        label: 'Ambil ⚔️ Long Sword',
        url: '/models/waepon/long_sword.glb',
        pos: new THREE.Vector3(5.8, 0, 2.6),
        targetSize: 0.92, floatY: 0.56, tiltZ: 0.35, color: 0xfbbf24, respawnSec: 18,
      },
      {
        id: 'pickup_pistol', kind: 'weapon', weaponId: 'pistol',
        label: 'Ambil 🔫 Pistol Steampunk',
        url: '/models/waepon/pistol_ready.glb',
        pos: new THREE.Vector3(7.4, 0, 2.6),
        targetSize: 0.52, floatY: 0.50, tiltZ: 0.12, color: 0x38bdf8, respawnSec: 0,
      },
      {
        id: 'pickup_shotgun', kind: 'weapon', weaponId: 'shotgun',
        label: 'Ambil 💥 Shotgun',
        url: '/models/waepon/shotgun_ready.glb',
        pos: new THREE.Vector3(9.0, 0, 2.6),
        targetSize: 0.82, floatY: 0.52, tiltZ: 0.10, color: 0xf43f5e, respawnSec: 0,
      },
      {
        id: 'pickup_ak43', kind: 'weapon', weaponId: 'ak43',
        label: 'Ambil 🔥 AK-43 Rifle (30 Mag)',
        url: '/models/waepon/ak43_ready.glb',
        pos: new THREE.Vector3(10.6, 0, 2.6),
        targetSize: 0.86, floatY: 0.54, tiltZ: 0.12, color: 0xa855f7, respawnSec: 0,
      },
      {
        id: 'pickup_bow', kind: 'weapon', weaponId: 'bow',
        label: 'Ambil 🏹 Busur Panah',
        url: '/models/waepon/bow_ready.glb',
        pos: new THREE.Vector3(12.2, 0, 2.6),
        targetSize: 0.90, floatY: 0.58, tiltZ: 0.18, color: 0x34d399, respawnSec: 0,
      },
      // 4 Respawning 3D Ammo Packs right in front of the Weapon Rack (z=4.5)
      {
        id: 'pack_pistol', kind: 'ammo', ammoKey: 'pistol', amount: 12,
        label: 'Ambil 🔹 Pack Amunisi Pistol (+12)',
        url: '/models/waepon/pack/shotgun_pack.glb',
        pos: new THREE.Vector3(7.4, 0, 4.5),
        targetSize: 0.50, floatY: 0.34, tiltZ: 0.0, color: 0x38bdf8, respawnSec: 15,
      },
      {
        id: 'pack_shotgun', kind: 'ammo', ammoKey: 'shotgun', amount: 6,
        label: 'Ambil 🔸 Pack Amunisi Shotgun (+6)',
        url: '/models/waepon/pack/shotgun_pack.glb',
        pos: new THREE.Vector3(9.0, 0, 4.5),
        targetSize: 0.62, floatY: 0.36, tiltZ: 0.0, color: 0xf97316, respawnSec: 15,
      },
      {
        id: 'pack_ak43', kind: 'ammo', ammoKey: 'ak43', amount: 30,
        label: 'Ambil 🔥 Pack Amunisi AK-43 (+30)',
        url: '/models/waepon/pack/shotgun_pack.glb',
        pos: new THREE.Vector3(10.6, 0, 4.5),
        targetSize: 0.58, floatY: 0.35, tiltZ: 0.0, color: 0xa855f7, respawnSec: 15,
      },
      {
        id: 'pack_bow', kind: 'ammo', ammoKey: 'bow', amount: 10,
        label: 'Ambil 🏹 Quiver Anak Panah (+10)',
        url: '/models/waepon/pack/panah.glb',
        pos: new THREE.Vector3(12.2, 0, 4.5),
        targetSize: 0.72, floatY: 0.44, tiltZ: 0.12, color: 0x10b981, respawnSec: 15,
      },
    ];

    const pedMat = makeMat(0x78350f, 0.85);
    for (const s of specs) {
      const root = new THREE.Group();
      root.position.copy(s.pos);

      // Subtle low timber display ring + glowing RPG loot beacon ring on ground
      const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 0.10, 14), pedMat);
      plinth.position.y = 0.05;
      plinth.receiveShadow = true;
      plinth.castShadow = true;
      root.add(plinth);

      const ringMat = new THREE.MeshBasicMaterial({
        color: s.color,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
      });
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.44, 0.60, 24), ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.025;
      root.add(ring);

      const spinner = new THREE.Group();
      spinner.position.y = s.floatY;
      root.add(spinner);

      this.group.add(root);

      const entry = {
        ...s,
        root,
        spinner,
        ring,
        available: true,
        respawnTimer: 0,
        phase: Math.random() * Math.PI * 2,
      };
      this.pickups.push(entry);

      // Load real cached 3D GLB mesh (0 extra VRAM!), auto-centered & scaled cleanly!
      loadCachedGLTF(s.url)
        .then(({ scene }) => {
          if (this.disposed) return;
          const clone = scene.clone(true);
          clone.traverse((c) => {
            c.userData.sharedAsset = true;
            if (c.isMesh) {
              c.castShadow = true;
              c.receiveShadow = true;
              c.frustumCulled = false;
            }
          });
          // Auto-center & normalize visual display size cleanly using Box3
          const box = new THREE.Box3().setFromObject(clone);
          const size = new THREE.Vector3();
          const center = new THREE.Vector3();
          box.getSize(size);
          box.getCenter(center);
          const maxDim = Math.max(size.x, size.y, size.z, 0.01);
          const sc = s.targetSize / maxDim;
          clone.scale.setScalar(sc);
          clone.position.set(-center.x * sc, -center.y * sc, -center.z * sc);
          if (s.tiltZ) clone.rotation.z = s.tiltZ;
          spinner.add(clone);
        })
        .catch((err) => console.warn(`Gagal memuat pickup ${s.id}:`, err));
    }
  }

  collectPickup(pk) {
    if (!pk || !pk.available) return;
    pk.available = false;
    pk.spinner.visible = false;
    pk.ring.visible = false;
    pk.respawnTimer = pk.respawnSec || 0;
  }

  // Sync world pickups with player's inventory (used after returning from Rumah Heru or when sword breaks!)
  syncPickupsWithInventory(inv) {
    if (!inv) return;
    for (const pk of this.pickups) {
      if (pk.kind === 'weapon') {
        const owned = inv.hasWeapon(pk.weaponId);
        // If Long Sword broke (durability === 0), ensure a fresh Long Sword is available on the island!
        const shouldShow = pk.weaponId === 'sword'
          ? (!owned || inv.weapons.sword.durability <= 0)
          : !owned;
        pk.available = shouldShow;
        pk.spinner.visible = shouldShow;
        pk.ring.visible = shouldShow;
        pk.respawnTimer = 0;
      }
    }
  }

  // Ground height handles flat meadow, watchtower stairs, AND Rumah Heru wooden front porch & steps!
  getGroundHeight(x, z) {
    // 1. Check Rumah Heru wooden front porch & steps
    const { lx, lz } = this._worldToHouseLocal(x, z);
    if (lx >= -3.05 && lx <= 0.1 && lz >= 1.6 && lz <= 4.35) {
      if (lz <= 3.62) {
        return { y: 0.52, onStairs: false };
      }
      // Porch steps ramp (z = 4.35 -> 3.62)
      const t = Math.max(0, Math.min(1, (4.35 - lz) / (4.35 - 3.62)));
      return { y: t * 0.52, onStairs: t > 0.1 && t < 0.92 };
    }

    // 2. Check Watchtower stairs & deck
    const s = this.stairsBounds;
    if (s) {
      if (Math.abs(x - s.deckX) <= s.deckHalf && Math.abs(z - s.deckZ) <= s.deckHalf) {
        return { y: s.deckH, onStairs: false };
      }
      if (Math.abs(x - s.deckX) <= s.rampHalfX && z >= s.rampZEnd && z <= s.rampZStart) {
        const t = 1 - (z - s.rampZEnd) / (s.rampZStart - s.rampZEnd);
        return { y: Math.max(0, Math.min(s.deckH, t * s.deckH)), onStairs: true };
      }
    }
    return { y: 0, onStairs: false };
  }

  _getBasicMat(colorHex) {
    let m = this._basicMatCache.get(colorHex);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ color: colorHex });
      this._basicMatCache.set(colorHex, m);
    }
    return m;
  }

  _initPools() {
    const defaultMat = this._getBasicMat(0xfbbf24);
    for (let i = 0; i < 120; i++) {
      const m = new THREE.Mesh(this._sharedUnitBox, defaultMat);
      m.visible = false;
      this.group.add(m);
      this._particlePool.push({ mesh: m, vel: new THREE.Vector3(), life: 0, maxLife: 1, baseSize: 0.1, gravity: 9, active: false });
    }
    const bMat = this._getBasicMat(0xfffbeb);
    for (let i = 0; i < 32; i++) {
      const m = new THREE.Mesh(this._sharedBulletGeo, bMat);
      m.visible = false;
      this.group.add(m);
      this._projectilePool.push({
        mesh: m,
        arrow3d: null,
        isArrow: false,
        stuck: false,
        trailTimer: 0,
        vel: new THREE.Vector3(),
        life: 0,
        active: false,
        onHitTarget: null,
        onHitDummy: null,
        onNearNpc: null,
      });
    }

    // Pooled 3D Yellow Muzzle Flash Starburst + Real Dynamic PointLight (Zero-Leak!)
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xfffbeb,
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const spikeMat = new THREE.MeshBasicMaterial({
      color: 0xfde047,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sideMat = new THREE.MeshBasicMaterial({
      color: 0xfb923c,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this._flashSharedMats = [coreMat, spikeMat, sideMat];

    for (let i = 0; i < 4; i++) {
      const grp = new THREE.Group();
      grp.visible = false;

      // Bright white-yellow core sphere
      const core = new THREE.Mesh(this._sharedFlashCoreGeo, coreMat);
      core.renderOrder = 12;
      grp.add(core);

      // Forward-blasting yellow flame jet along +Z
      const jet = new THREE.Mesh(this._sharedFlashSpikeGeo, spikeMat);
      jet.rotation.x = Math.PI / 2;
      jet.position.z = 0.17;
      jet.renderOrder = 12;
      grp.add(jet);

      // 4 radial golden-orange star flare fins perpendicular to barrel (visible from EVERY angle!)
      for (let k = 0; k < 4; k++) {
        const ang = (k / 4) * Math.PI * 2;
        const fin = new THREE.Mesh(this._sharedFlashSpikeGeo, k % 2 === 0 ? spikeMat : sideMat);
        fin.scale.set(0.75, 0.78, 0.75);
        fin.rotation.z = ang;
        fin.position.set(-Math.sin(ang) * 0.10, Math.cos(ang) * 0.10, 0.04);
        fin.renderOrder = 12;
        grp.add(fin);
      }

      // Soft additive yellow glow halo around barrel tip
      const haloMat = new THREE.MeshBasicMaterial({
        color: 0xfef08a,
        transparent: true,
        opacity: 0.5,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const halo = new THREE.Mesh(this._sharedFlashHaloGeo, haloMat);
      halo.position.z = 0.06;
      halo.renderOrder = 11;
      grp.add(halo);

      // Dynamic warm yellow-orange PointLight illuminating character face, gun & ground!
      const light = new THREE.PointLight(0xffd54f, 0, 8.5, 1.5);
      light.position.z = 0.12;
      grp.add(light);

      this.group.add(grp);
      this._muzzleFlashPool.push({
        group: grp,
        light,
        haloMat,
        life: 0,
        maxLife: 0.08,
        baseScale: 1.0,
        peakLight: 6.5,
        active: false,
      });
    }

    // Pooled 3D Area Slash Shockwave Ring (for Sword Ultimate Skill: Tebasan Badai [X]!)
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
      this._slashWavePool.push({
        group: grp,
        ringMat,
        arcMat,
        active: false,
        life: 0,
        maxLife: 0.45,
        maxRadius: 4.0,
      });
    }
  }

  // Spawn dramatic 360° golden whirlwind sword slash wave on the ground!
  spawnSlashWave(pos, maxRadius = 4.0, color = 0xfbbf24) {
    let slot = this._slashWavePool.find((w) => !w.active) || this._slashWavePool[0];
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

  // Spawn bright 3D yellow muzzle flash + dynamic light flash at barrel tip!
  spawnMuzzleFlash(origin, dir, weaponType = 'pistol') {
    if (weaponType === 'bow') return; // Bow uses golden wind sparks, not gunpowder fire
    let slot = this._muzzleFlashPool.find((f) => !f.active);
    if (!slot) {
      // Recycle oldest flash during ultra-rapid fire
      slot = this._muzzleFlashPool.reduce((a, b) => (a.life < b.life ? a : b));
    }
    const normDir = dir.clone().normalize();
    const isShotgun = weaponType === 'shotgun';
    const isAk = weaponType === 'ak43';

    slot.active = true;
    slot.maxLife = isShotgun ? 0.105 : (isAk ? 0.068 : 0.078);
    slot.life = slot.maxLife;
    slot.baseScale = (isShotgun ? 1.55 : (isAk ? 1.15 : 0.95)) * (0.9 + Math.random() * 0.22);
    slot.peakLight = isShotgun ? 11.5 : (isAk ? 7.8 : 5.8);

    slot.group.position.copy(origin);
    slot.group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normDir);
    // Random spin around barrel axis so rapid AK-43 bursts flicker dynamically!
    slot.group.rotateZ(Math.random() * Math.PI * 2);
    slot.group.scale.setScalar(slot.baseScale);
    slot.haloMat.opacity = 0.55;
    slot.light.intensity = slot.peakLight;
    slot.group.visible = true;
  }

  spawnParticles(pos, color, count = 10, speed = 3.2, size = 0.11, gravity = 9.0) {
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
      pt.maxLife = 0.45 + Math.random() * 0.45;
      pt.life = pt.maxLife;
      pt.gravity = gravity;
      spawned++;
    }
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
      // Lazy-create pooled real 3D feathered arrow from cached bow_ready.glb (0 extra GPU VRAM!)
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
      slot.vel.copy(normDir).multiplyScalar(28);
      slot.life = 2.4;
    } else {
      if (slot.arrow3d) slot.arrow3d.visible = false;
      slot.mesh.geometry = this._sharedBulletGeo;
      slot.mesh.material = this._getBasicMat(0xfffbeb);
      slot.mesh.scale.setScalar(weaponType === 'shotgun' ? 0.82 : 1.0);
      slot.mesh.quaternion.identity();
      slot.mesh.position.copy(origin);
      slot.mesh.visible = true;
      slot.vel.copy(normDir).multiplyScalar(34);
      slot.life = 1.4;
    }
    slot.onHitTarget = onHitTarget;
    slot.onHitDummy = onHitDummy;
    slot.onNearNpc = onNearNpc;
    slot.onHitEnemy = onHitEnemy;
  }

  // Full explicit WebGL VRAM cleanup on scene switch (keeps cached rumah_heru GLB template intact!)
  dispose() {
    this.disposed = true;
    const houseModel = this.house.group;
    this.group.traverse((obj) => {
      // Skip shared cached GLB assets (rumah_heru & flying 3D arrows from bow_ready.glb)!
      if (obj.userData?.sharedAsset) return;
      let p = obj;
      while (p) {
        if (p === houseModel && obj !== houseModel && obj.name !== '') return;
        p = p.parent;
      }
      if (
        obj.geometry
        && obj.geometry !== this._sharedUnitBox
        && obj.geometry !== this._sharedBulletGeo
        && obj.geometry !== this._sharedArrowGeo
        && obj.geometry !== this._sharedFlashCoreGeo
        && obj.geometry !== this._sharedFlashSpikeGeo
        && obj.geometry !== this._sharedFlashHaloGeo
        && obj.geometry !== this._sharedSlashRingGeo
        && obj.geometry !== this._sharedSlashArcGeo
      ) {
        obj.geometry.dispose();
      }
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!m) continue;
          for (const v of Object.values(m)) {
            if (v && v.isTexture) v.dispose();
          }
          m.dispose();
        }
      }
    });
    this._sharedUnitBox.dispose();
    this._sharedBulletGeo.dispose();
    this._sharedArrowGeo.dispose();
    this._sharedFlashCoreGeo.dispose();
    this._sharedFlashSpikeGeo.dispose();
    this._sharedFlashHaloGeo.dispose();
    if (this._sharedSlashRingGeo) this._sharedSlashRingGeo.dispose();
    if (this._sharedSlashArcGeo) this._sharedSlashArcGeo.dispose();
    if (this._flashSharedMats) {
      for (const m of this._flashSharedMats) m.dispose();
    }
    for (const m of this._basicMatCache.values()) m.dispose();
    this._basicMatCache.clear();
    if (this.group.parent) this.group.parent.remove(this.group);
    this.group.clear();
  }

  update(dt, npcPos, enemies = null) {
    this.elapsed += dt;

    // Smoothly swing Rumah Heru 3D Front_Door open/closed!
    if (this.house.frontDoor) {
      const targetAngle = this.house.doorOpen ? 1.65 : 0.0;
      this.house.doorAngle = THREE.MathUtils.lerp(this.house.doorAngle, targetAngle, Math.min(1, dt * 6.8));
      this.house.frontDoor.rotation.y = this.house.doorAngle;
    }

    for (const c of this.clouds) {
      c.userData.ang += c.userData.speed * dt;
      c.position.x = Math.cos(c.userData.ang) * c.userData.rad;
      c.position.z = Math.sin(c.userData.ang) * c.userData.rad;
    }

    if (this.savanaGate) {
      const s = 1.0 + Math.sin(this.elapsed * 2.8) * 0.07;
      this.savanaGate.ring.scale.setScalar(s);
      this.savanaGate.ringMat.opacity = 0.56 + Math.sin(this.elapsed * 3.1) * 0.18;
      this.savanaGate.beacon.rotation.y += dt * 1.8;
      this.savanaGate.beacon.position.y = 1.98 + Math.sin(this.elapsed * 2.4) * 0.10;
    }

    if (this.campfireLight && this.campfireFlame) {
      const f = 0.85 + Math.sin(this.elapsed * 14) * 0.15 + Math.cos(this.elapsed * 23) * 0.08;
      this.campfireLight.intensity = 2.4 * f;
      this.campfireFlame.scale.set(1, f, 1);
    }

    for (const tr of this.trees) {
      if (tr.shakeTime > 0) {
        tr.shakeTime = Math.max(0, tr.shakeTime - dt);
        tr.pivot.rotation.z = Math.sin(tr.shakeTime * 42) * 0.14 * (tr.shakeTime / 0.35);
      } else if (!tr.felled) {
        tr.pivot.rotation.z *= 0.85;
      }
      if (tr.felled) {
        tr.pivot.rotation.z = THREE.MathUtils.lerp(tr.pivot.rotation.z, Math.PI * 0.48, dt * 4.5);
        tr.pivot.scale.setScalar(Math.max(0.01, THREE.MathUtils.lerp(tr.pivot.scale.x, 0.01, dt * 1.4)));
        tr.regrowTimer -= dt;
        if (tr.regrowTimer <= 0) {
          tr.felled = false; tr.hp = tr.maxHp; tr.pivot.rotation.z = 0; tr.pivot.scale.setScalar(0.1);
        }
      } else if (tr.pivot.scale.x < 1.0) {
        tr.pivot.scale.setScalar(Math.min(1.0, tr.pivot.scale.x + dt * 1.8));
      }
    }

    for (const cr of this.crops) {
      if (!cr.ready) {
        cr.regrowTimer -= dt;
        cr.plants.scale.setScalar(Math.max(0.05, 1 - cr.regrowTimer / 10));
        if (cr.regrowTimer <= 0) { cr.ready = true; cr.plants.scale.setScalar(1); }
      }
    }

    for (const tg of this.targets) {
      tg.hinge.rotation.x = THREE.MathUtils.lerp(tg.hinge.rotation.x, tg.down ? -Math.PI * 0.48 : 0, dt * 10);
      if (tg.down) { tg.resetTimer -= dt; if (tg.resetTimer <= 0) tg.down = false; }
    }

    // Animate floating & spinning 3D weapon / ammo pickups + handle respawns!
    for (const pk of this.pickups) {
      if (pk.available) {
        pk.spinner.rotation.y += dt * 1.35;
        pk.spinner.position.y = pk.floatY + Math.sin(this.elapsed * 2.6 + pk.phase) * 0.065;
        const pulse = 1.0 + Math.sin(this.elapsed * 3.2 + pk.phase) * 0.08;
        pk.ring.scale.setScalar(pulse);
      } else if (pk.respawnTimer > 0) {
        pk.respawnTimer -= dt;
        if (pk.respawnTimer <= 0) {
          pk.respawnTimer = 0;
          pk.available = true;
          pk.spinner.visible = true;
          pk.ring.visible = true;
        }
      }
    }

    if (this.dummy) {
      const d = this.dummy;
      d.wobbleVel += (-55 * d.wobbleAngle - 5.5 * d.wobbleVel) * dt;
      d.wobbleAngle += d.wobbleVel * dt;
      d.pivot.rotation.set(d.wobbleAxis.z * d.wobbleAngle, 0, -d.wobbleAxis.x * d.wobbleAngle);
    }

    const tmpVec = this._tmpVec || (this._tmpVec = new THREE.Vector3());
    const tmpDir = this._tmpDir || (this._tmpDir = new THREE.Vector3());
    const fwdZ = this._fwdZ || (this._fwdZ = new THREE.Vector3(0, 0, 1));
    const upY  = this._upY  || (this._upY  = new THREE.Vector3(0, 1, 0));
    for (let i = 0; i < this._projectilePool.length; i++) {
      const pr = this._projectilePool[i];
      if (!pr.active) continue;
      pr.life -= dt;
      const obj = (pr.isArrow && pr.arrow3d) ? pr.arrow3d : pr.mesh;

      // Sticking arrows stay embedded in the ground / target for a few seconds before pooling!
      if (pr.stuck) {
        if (pr.life <= 0) {
          pr.active = false;
          pr.stuck = false;
          obj.visible = false;
        }
        continue;
      }

      // Realistic gentle aerodynamic arc & velocity-aligned flight for 3D arrows (accurate on crosshair!)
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
          if (Math.hypot(dx, dz) < 0.62 * sc && dy < 0.68 * sc) {
            if (pr.onHitEnemy) pr.onHitEnemy(en, obj.position.clone(), pr.vel.clone());
            hit = true;
            break;
          }
        }
      }
      if (!hit) {
        for (const tg of this.targets) {
          if (!tg.down && obj.position.distanceTo(tg.hitCenter) < 0.72) {
            tg.down = true; tg.resetTimer = 4.0;
            this.spawnParticles(tg.hitCenter, 0xfbbf24, 14, 4.5, 0.09);
            if (pr.onHitTarget) pr.onHitTarget(tg);
            hit = true; break;
          }
        }
      }
      if (!hit && this.dummy) {
        tmpVec.copy(this.dummy.pos).add(new THREE.Vector3(0, 1.0, 0));
        if (obj.position.distanceTo(tmpVec) < 0.62) {
          this.dummy.wobbleAxis.copy(pr.vel).setY(0).normalize();
          this.dummy.wobbleVel = 7.5;
          this.spawnParticles(tmpVec, 0xf97316, 10, 3.5, 0.09);
          if (pr.onHitDummy) pr.onHitDummy();
          hit = true;
        }
      }
      if (!hit && npcPos) {
        tmpVec.copy(npcPos).add(new THREE.Vector3(0, 0.7, 0));
        if (obj.position.distanceTo(tmpVec) < 0.65) {
          if (pr.onNearNpc) pr.onNearNpc();
          hit = true;
        }
      }

      // If a real 3D arrow hits the ground, stick it into the grass for 3.5 seconds!
      if (!hit && pr.isArrow && pr.arrow3d && obj.position.y <= 0.06) {
        obj.position.y = 0.06;
        pr.stuck = true;
        pr.life = 3.5;
        pr.vel.set(0, 0, 0);
        this.spawnParticles(obj.position, 0xd6d3d1, 4, 1.4, 0.05, 5);
        pr.onHitTarget = null; pr.onHitDummy = null; pr.onNearNpc = null; pr.onHitEnemy = null;
        continue;
      }

      if (hit || pr.life <= 0 || obj.position.y < 0) {
        pr.active = false;
        pr.stuck = false;
        obj.visible = false;
        pr.onHitTarget = null; pr.onHitDummy = null; pr.onNearNpc = null; pr.onHitEnemy = null;
      }
    }

    for (let i = 0; i < this._muzzleFlashPool.length; i++) {
      const fl = this._muzzleFlashPool[i];
      if (!fl.active) continue;
      fl.life -= dt;
      if (fl.life <= 0) {
        fl.active = false;
        fl.light.intensity = 0;
        fl.group.visible = false;
        continue;
      }
      const t = fl.life / fl.maxLife;
      const pop = 0.65 + 0.55 * Math.sin(t * Math.PI);
      fl.group.scale.setScalar(fl.baseScale * pop);
      fl.haloMat.opacity = 0.55 * t;
      fl.light.intensity = fl.peakLight * t * t;
    }

    if (this._slashWavePool) {
      for (let i = 0; i < this._slashWavePool.length; i++) {
        const sw = this._slashWavePool[i];
        if (!sw.active) continue;
        sw.life -= dt;
        if (sw.life <= 0) {
          sw.active = false;
          sw.group.visible = false;
          continue;
        }
        const u = 1 - sw.life / sw.maxLife;
        const ease = 1 - Math.pow(1 - u, 2.5);
        const rad = 0.4 + ease * sw.maxRadius;
        sw.group.scale.set(rad, 1.0 + u * 0.4, rad);
        sw.group.rotation.y += dt * 14.0;
        const fade = 1 - u;
        sw.ringMat.opacity = 0.85 * fade;
        sw.arcMat.opacity = 0.95 * fade * fade;
      }
    }

    for (let i = 0; i < this._particlePool.length; i++) {
      const pt = this._particlePool[i];
      if (!pt.active) continue;
      pt.life -= dt;
      pt.vel.y -= pt.gravity * dt;
      pt.mesh.position.addScaledVector(pt.vel, dt);
      pt.mesh.rotation.x += dt * 6;
      pt.mesh.rotation.y += dt * 5;
      pt.mesh.scale.setScalar(Math.max(0.01, (pt.life / pt.maxLife) * pt.baseSize));
      if (pt.life <= 0) { pt.active = false; pt.mesh.visible = false; }
    }
  }
}
