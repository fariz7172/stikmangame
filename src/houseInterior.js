import * as THREE from 'three';

function makeMat(color, roughness = 0.8, metalness = 0.05, extras = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extras });
}

// Cozy Fairytale Interior Scene for Rumah Heru (with full .dispose() GPU memory cleanup!)
export class HouseInteriorScene {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'HouseInteriorRoot';
    this.scene.add(this.group);

    this.elapsed = 0;
    this.doorOpen = false;
    this.doorAngle = 0;
    this.exitDoorPivot = null;
    this.fireFlame = null;
    this.fireLight = null;
    this.ceilingLight = null;

    // Room playable bounds (m)
    this.bounds = { minX: -4.05, maxX: 4.05, minZ: -3.25, maxZ: 3.35 };
    this.spawnPos = new THREE.Vector3(0, 0, 2.55);
    this.spawnRotY = Math.PI; // Facing North into the cozy room

    this.bed = {
      pos: new THREE.Vector3(-2.85, 0, -1.85),
      sleepPos: new THREE.Vector3(-2.85, 0.52, -1.85),
      sleepRotY: Math.PI * 0.5,
    };
    this.sofa = {
      pos: new THREE.Vector3(2.45, 0, -0.35),
      seatPos: new THREE.Vector3(2.35, 0.14, -0.35),
      seatRotY: -Math.PI * 0.5,
    };
    this.exitDoorPos = new THREE.Vector3(0, 0, 3.65);

    this.buildRoomShell();
    this.buildFireplace();
    this.buildBedAndBedroom();
    this.buildLivingArea();
    this.buildWorkspace();
    this.buildExitDoor();
    this.buildLighting();
  }

  buildRoomShell() {
    const W = 9.2;
    const D = 8.0;
    const H = 3.9;

    // Warm wooden plank floor with procedural canvas wood texture
    const floorCanvas = document.createElement('canvas');
    floorCanvas.width = 256;
    floorCanvas.height = 256;
    const ctx = floorCanvas.getContext('2d');
    ctx.fillStyle = '#8b5a2b';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#966131' : '#805127';
      ctx.fillRect(0, i * 32, 256, 30);
      ctx.fillStyle = '#5c3616';
      ctx.fillRect(0, i * 32 + 30, 256, 2);
      // Plank joints
      const jx = ((i * 83) % 200) + 28;
      ctx.fillRect(jx, i * 32, 2, 32);
    }
    const floorTex = new THREE.CanvasTexture(floorCanvas);
    floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
    floorTex.repeat.set(4, 4);
    floorTex.colorSpace = THREE.SRGBColorSpace;

    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(W, 0.2, D),
      new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.78 })
    );
    floor.position.y = -0.1;
    floor.receiveShadow = true;
    this.group.add(floor);

    // Cozy woven central rug
    const rugOuter = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.03, 3.0), makeMat(0x0f766e, 0.94));
    rugOuter.position.set(0.1, 0.015, -0.3);
    rugOuter.receiveShadow = true;
    const rugInner = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.034, 2.4), makeMat(0xf59e0b, 0.92));
    rugInner.position.set(0.1, 0.016, -0.3);
    rugInner.receiveShadow = true;
    const rugCore = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.038, 1.7), makeMat(0x115e59, 0.94));
    rugCore.position.set(0.1, 0.017, -0.3);
    rugCore.receiveShadow = true;
    this.group.add(rugOuter, rugInner, rugCore);

    // Cream cottage plaster walls + dark oak timber beams
    const wallMat = makeMat(0xf5ead6, 0.88);
    const beamMat = makeMat(0x5c361a, 0.84);
    const ceilingMat = makeMat(0x7c4a24, 0.88);

    // North wall (back)
    const wallN = new THREE.Mesh(new THREE.BoxGeometry(W, H, 0.24), wallMat);
    wallN.position.set(0, H / 2, -D / 2);
    wallN.receiveShadow = true;
    // West & East walls
    const wallW = new THREE.Mesh(new THREE.BoxGeometry(0.24, H, D), wallMat);
    wallW.position.set(-W / 2, H / 2, 0);
    wallW.receiveShadow = true;
    const wallE = new THREE.Mesh(new THREE.BoxGeometry(0.24, H, D), wallMat);
    wallE.position.set(W / 2, H / 2, 0);
    wallE.receiveShadow = true;
    // South wall (split left/right + transom around exit doorway!)
    const wallSL = new THREE.Mesh(new THREE.BoxGeometry(3.85, H, 0.24), wallMat);
    wallSL.position.set(-2.675, H / 2, D / 2);
    const wallSR = new THREE.Mesh(new THREE.BoxGeometry(3.85, H, 0.24), wallMat);
    wallSR.position.set(2.675, H / 2, D / 2);
    const wallSTop = new THREE.Mesh(new THREE.BoxGeometry(1.5, H - 1.95, 0.24), wallMat);
    wallSTop.position.set(0, 1.95 + (H - 1.95) / 2, D / 2);

    // Ceiling + exposed cottage rafters
    const ceiling = new THREE.Mesh(new THREE.BoxGeometry(W + 0.3, 0.2, D + 0.3), ceilingMat);
    ceiling.position.y = H + 0.1;
    this.group.add(wallN, wallW, wallE, wallSL, wallSR, wallSTop, ceiling);

    // Timber corner posts & ceiling rafters
    for (const [px, pz] of [[-4.46, -3.86], [4.46, -3.86], [-4.46, 3.86], [4.46, 3.86], [-4.46, 0], [4.46, 0]]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, H, 0.22), beamMat);
      post.position.set(px, H / 2, pz);
      this.group.add(post);
    }
    for (let z = -3.0; z <= 3.0; z += 1.5) {
      const rafter = new THREE.Mesh(new THREE.BoxGeometry(W, 0.18, 0.2), beamMat);
      rafter.position.set(0, H - 0.09, z);
      this.group.add(rafter);
    }

    // Sunlit cottage windows on West & East walls
    const glassMat = new THREE.MeshBasicMaterial({ color: 0xbde5ff });
    for (const side of [-1, 1]) {
      const wg = new THREE.Group();
      wg.position.set(side * (W / 2 - 0.12), 2.15, -0.4);
      wg.rotation.y = side * (Math.PI / 2);
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(1.55, 1.25), glassMat);
      const fTop = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.12, 0.12), beamMat);
      fTop.position.y = 0.65;
      const fBot = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.14, 0.2), beamMat);
      fBot.position.y = -0.65;
      const fL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.35, 0.12), beamMat);
      fL.position.x = -0.8;
      const fR = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.35, 0.12), beamMat);
      fR.position.x = 0.8;
      const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.25, 0.08), beamMat);
      const crossH = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.06, 0.08), beamMat);
      wg.add(pane, fTop, fBot, fL, fR, crossV, crossH);
      this.group.add(wg);
    }
  }

  buildFireplace() {
    // Stone hearth fireplace on North wall matching exterior twin stone chimneys!
    const fp = new THREE.Group();
    fp.position.set(0, 0, -3.55);
    const stoneMat = makeMat(0x78716c, 0.92);
    const darkMat = makeMat(0x1c1917, 0.95);
    const woodMat = makeMat(0x5c361a, 0.8);

    const hearth = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.18, 0.95), stoneMat);
    hearth.position.y = 0.09;
    hearth.receiveShadow = true;
    const pillarL = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.55, 0.72), stoneMat);
    pillarL.position.set(-0.78, 0.86, 0);
    pillarL.castShadow = true;
    const pillarR = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.55, 0.72), stoneMat);
    pillarR.position.set(0.78, 0.86, 0);
    pillarR.castShadow = true;
    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.75, 2.1, 0.68), stoneMat);
    hood.position.set(0, 2.75, -0.02);
    const mantle = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.16, 0.86), woodMat);
    mantle.position.set(0, 1.66, 0.04);
    mantle.castShadow = true;
    const firebox = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.35, 0.52), darkMat);
    firebox.position.set(0, 0.84, -0.06);

    // Logs + animated bright flame
    const log1 = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.75, 8), makeMat(0x451a03, 0.95));
    log1.rotation.z = Math.PI / 2;
    log1.rotation.y = 0.25;
    log1.position.set(0, 0.27, 0.06);
    const log2 = log1.clone();
    log2.rotation.y = -0.35;
    log2.position.set(0, 0.32, 0.04);

    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.24, 0.56, 7),
      new THREE.MeshBasicMaterial({ color: 0xf97316 })
    );
    flame.position.set(0, 0.56, 0.08);
    const innerFlame = new THREE.Mesh(
      new THREE.ConeGeometry(0.13, 0.34, 6),
      new THREE.MeshBasicMaterial({ color: 0xfef08a })
    );
    innerFlame.position.y = -0.05;
    flame.add(innerFlame);
    this.fireFlame = flame;

    // Golden trophy & framed photo on fireplace mantle
    const trophy = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.06, 0.26, 10), makeMat(0xfbbf24, 0.25, 0.85));
    trophy.position.set(-0.65, 1.87, 0.1);
    const photoFrame = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.52, 0.05), woodMat);
    photoFrame.position.set(0, 2.28, 0.34);
    const photoArt = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.4), new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
    photoArt.position.set(0, 2.28, 0.37);

    fp.add(hearth, pillarL, pillarR, hood, mantle, firebox, log1, log2, flame, trophy, photoFrame, photoArt);
    this.group.add(fp);
  }

  buildBedAndBedroom() {
    // Cozy Bed on West-North corner (-2.85, 0, -1.85)
    const bed = new THREE.Group();
    bed.position.set(-2.85, 0, -1.85);
    const wood = makeMat(0x78350f, 0.8);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.32, 1.4), wood);
    frame.position.y = 0.22;
    frame.castShadow = true;
    const headboard = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.05, 1.44), wood);
    headboard.position.set(-1.05, 0.52, 0);
    headboard.castShadow = true;
    const mattress = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.24, 1.28), makeMat(0xf8fafc, 0.9));
    mattress.position.set(0.02, 0.44, 0);
    const blanket = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.27, 1.31), makeMat(0x2563eb, 0.88));
    blanket.position.set(0.32, 0.45, 0);
    blanket.castShadow = true;
    const pillow = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 0.88), makeMat(0xfef3c7, 0.9));
    pillow.position.set(-0.68, 0.62, 0);
    bed.add(frame, headboard, mattress, blanket, pillow);

    // Nightstand + warm glowing bedside lamp
    const stand = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.55, 0.55), wood);
    stand.position.set(-0.8, 0.275, 1.08);
    stand.castShadow = true;
    const lampBase = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 0.18, 8), makeMat(0xfbbf24, 0.35, 0.7));
    lampBase.position.set(-0.8, 0.64, 1.08);
    const lampShade = new THREE.Mesh(
      new THREE.ConeGeometry(0.2, 0.24, 10),
      makeMat(0xfef08a, 0.6, 0.0, { emissive: 0xf59e0b, emissiveIntensity: 0.65 })
    );
    lampShade.position.set(-0.8, 0.84, 1.08);
    bed.add(stand, lampBase, lampShade);
    this.group.add(bed);
  }

  buildLivingArea() {
    // Cozy Sofa + Coffee Table on East side
    const sofa = new THREE.Group();
    sofa.position.set(2.85, 0, -0.35);
    const fabric = makeMat(0xb91c1c, 0.9);
    const cushion = makeMat(0xdc2626, 0.88);
    const wood = makeMat(0x5c361a, 0.82);

    const base = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.36, 2.25), fabric);
    base.position.y = 0.22;
    base.castShadow = true;
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.75, 2.25), fabric);
    back.position.set(0.38, 0.64, 0);
    back.castShadow = true;
    for (const az of [-1.05, 1.05]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.56, 0.2), fabric);
      arm.position.set(0, 0.34, az);
      arm.castShadow = true;
      sofa.add(arm);
    }
    const seatPad = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.16, 1.9), cushion);
    seatPad.position.set(-0.06, 0.44, 0);
    sofa.add(base, back, seatPad);

    // Coffee table + warm mug
    const tableTop = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.09, 1.35), wood);
    tableTop.position.set(-1.35, 0.46, 0);
    tableTop.castShadow = true;
    tableTop.receiveShadow = true;
    for (const [lx, lz] of [[-1.65, -0.56], [-1.05, -0.56], [-1.65, 0.56], [-1.05, 0.56]]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.45, 0.08), wood);
      leg.position.set(lx, 0.225, lz);
      sofa.add(leg);
    }
    const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.06, 0.14, 10), makeMat(0xf8fafc, 0.3));
    mug.position.set(-1.32, 0.57, 0.18);
    sofa.add(tableTop, mug);
    this.group.add(sofa);

    // Potted indoor fern in NE corner
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.18, 0.42, 10), makeMat(0xb45309, 0.85));
    pot.position.set(3.6, 0.21, -3.0);
    pot.castShadow = true;
    const bush = new THREE.Mesh(new THREE.DodecahedronGeometry(0.45, 1), makeMat(0x16a34a, 0.8));
    bush.position.set(3.6, 0.72, -3.0);
    bush.castShadow = true;
    this.group.add(pot, bush);
  }

  buildWorkspace() {
    // Bookshelf + Gaming/Captain Desk on West-South side
    const wood = makeMat(0x78350f, 0.8);
    const desk = new THREE.Group();
    desk.position.set(-3.4, 0, 1.85);
    const top = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.08, 1.65), wood);
    top.position.y = 0.74;
    top.castShadow = true;
    for (const [lx, lz] of [[-0.4, -0.74], [0.4, -0.74], [-0.4, 0.74], [0.4, 0.74]]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.72, 0.08), wood);
      leg.position.set(lx, 0.36, lz);
      desk.add(leg);
    }
    // Cute retro monitor glowing cyan!
    const monitor = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.46, 0.72), makeMat(0x1e293b, 0.4, 0.5));
    monitor.position.set(-0.18, 1.06, 0);
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.62, 0.36),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
    );
    screen.rotation.y = Math.PI / 2;
    screen.position.set(-0.125, 1.06, 0);
    desk.add(top, monitor, screen);
    this.group.add(desk);

    // Bookshelf on East-South wall
    const shelf = new THREE.Group();
    shelf.position.set(3.95, 0, 2.35);
    const caseMesh = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.9, 1.25), wood);
    caseMesh.position.y = 0.95;
    caseMesh.castShadow = true;
    shelf.add(caseMesh);
    const bookCols = [0xef4444, 0x3b82f6, 0x22c55e, 0xf59e0b, 0xa855f7];
    for (let row = 0; row < 3; row++) {
      for (let b = 0; b < 5; b++) {
        const bk = new THREE.Mesh(
          new THREE.BoxGeometry(0.32, 0.28 + (b % 2) * 0.05, 0.14),
          makeMat(bookCols[(row + b) % bookCols.length], 0.7)
        );
        bk.position.set(-0.12, 0.42 + row * 0.52, -0.38 + b * 0.19);
        shelf.add(bk);
      }
    }
    this.group.add(shelf);
  }

  buildExitDoor() {
    // Hinged Wooden Exit Door on South wall (Z = +3.95) matching exterior arch style!
    const frameMat = makeMat(0x451a03, 0.85);
    const doorMat = makeMat(0x7c3f1c, 0.75);
    const brassMat = makeMat(0xfbbf24, 0.3, 0.85);
    const exitGlow = new THREE.MeshBasicMaterial({ color: 0xbae6fd });

    // Doorway outer bright sky backdrop behind the door so swinging it open reveals daylight outside!
    const daylight = new THREE.Mesh(new THREE.PlaneGeometry(1.38, 1.92), exitGlow);
    daylight.rotation.y = Math.PI;
    daylight.position.set(0, 0.96, 4.12);
    this.group.add(daylight);

    // Door frame posts + lintel
    const fL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.02, 0.34), frameMat);
    fL.position.set(-0.74, 1.01, 3.92);
    const fR = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.02, 0.34), frameMat);
    fR.position.set(0.74, 1.01, 3.92);
    const fTop = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.16, 0.36), frameMat);
    fTop.position.set(0, 2.02, 3.92);
    this.group.add(fL, fR, fTop);

    // Welcome mat inside exit door
    const matMesh = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.03, 0.78), makeMat(0xd97706, 0.95));
    matMesh.position.set(0, 0.015, 3.25);
    matMesh.receiveShadow = true;
    this.group.add(matMesh);

    // Hinged door leaf pivoted cleanly on right hinge (-X side when facing +Z)
    this.exitDoorPivot = new THREE.Group();
    this.exitDoorPivot.position.set(-0.67, 0, 3.88);
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(1.34, 1.92, 0.09), doorMat);
    leaf.position.set(0.67, 0.96, 0);
    leaf.castShadow = true;
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.065, 10, 10), brassMat);
    knob.position.set(1.14, 0.92, -0.08);
    this.exitDoorPivot.add(leaf, knob);
    this.group.add(this.exitDoorPivot);
  }

  buildLighting() {
    // Cozy warm ceiling chandelier + flickering hearth firelight
    const lampCord = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.7, 6), makeMat(0x27272a, 0.6));
    lampCord.position.set(0, 3.55, -0.2);
    const lampBulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 12, 10),
      makeMat(0xfef9c3, 0.3, 0, { emissive: 0xfde68a, emissiveIntensity: 1.4 })
    );
    lampBulb.position.set(0, 3.15, -0.2);
    this.group.add(lampCord, lampBulb);

    this.ceilingLight = new THREE.PointLight(0xfff1d0, 2.6, 16, 1.2);
    this.ceilingLight.position.set(0, 3.0, -0.2);
    this.ceilingLight.castShadow = true;
    this.ceilingLight.shadow.mapSize.set(1024, 1024);
    this.group.add(this.ceilingLight);

    this.fireLight = new THREE.PointLight(0xfb923c, 3.0, 10, 1.4);
    this.fireLight.position.set(0, 0.95, -3.1);
    this.group.add(this.fireLight);
  }

  setDoorOpen(open) {
    this.doorOpen = open;
  }

  clampPosition(pos) {
    pos.x = Math.max(this.bounds.minX, Math.min(this.bounds.maxX, pos.x));
    pos.z = Math.max(this.bounds.minZ, Math.min(this.bounds.maxZ, pos.z));
  }

  update(dt) {
    this.elapsed += dt;
    if (this.fireFlame && this.fireLight) {
      const f = 0.86 + Math.sin(this.elapsed * 15) * 0.14 + Math.cos(this.elapsed * 26) * 0.07;
      this.fireLight.intensity = 2.9 * f;
      this.fireFlame.scale.set(1, f, 1);
    }
    if (this.exitDoorPivot) {
      const target = this.doorOpen ? -1.55 : 0; // Swings cleanly inward/outward!
      this.doorAngle = THREE.MathUtils.lerp(this.doorAngle, target, Math.min(1, dt * 7.5));
      this.exitDoorPivot.rotation.y = this.doorAngle;
    }
  }

  // Full explicit WebGL VRAM cleanup on scene exit!
  dispose() {
    this.group.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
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
    if (this.group.parent) this.group.parent.remove(this.group);
    this.group.clear();
  }
}
