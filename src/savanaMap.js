// ============================================================================
// GRAND SAVANA MINIMAP & FULLSCREEN INTERACTIVE MAP (1280m x 1280m)
// ============================================================================
// Renders exact biome shapes, winding river, 3 arched bridges, lake + oasis island,
// forest, cliffs/waterfall, cave entrance, camps, Return Gate, live Goblin dots,
// and exact player position + facing arrow!

const HALF = 640;
const SIZE = 1280;

function toMap(tx, tz, pxSize) {
  return [
    ((tx + HALF) / SIZE) * pxSize,
    ((tz + HALF) / SIZE) * pxSize,
  ];
}

function drawWorldCanvas(ctx, pxSize, opts) {
  const { meta, playerPos, playerYaw, returnGatePos, enemies = [], pickups = [], isFull = false } = opts;
  const s = pxSize;
  const sc = s / SIZE;

  ctx.clearRect(0, 0, s, s);

  // 1. Base Savana Plains gradient
  const bg = ctx.createLinearGradient(0, 0, 0, s);
  bg.addColorStop(0.0, '#7c3f26'); // Northern terracotta cliff highlands
  bg.addColorStop(0.22, '#a96c37');
  bg.addColorStop(0.32, '#c8a64b'); // Golden savana plains
  bg.addColorStop(1.0, '#b59a45');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, s, s);

  // Subtle contour grid + numeric X/Z coordinate axis labels on full map
  if (isFull) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1;
    for (let v = -480; v <= 480; v += 160) {
      const [gx] = toMap(v, 0, s);
      const [, gy] = toMap(0, v, s);
      ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, s); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(s, gy); ctx.stroke();
    }
  }

  // 2. Cliff Highlands ridge band (north: Blender by > 350 -> Three.js Z < -350)
  ctx.fillStyle = 'rgba(130, 56, 36, 0.58)';
  ctx.fillRect(0, 0, s, (290 / SIZE) * s);

  // 3. Lush Forest Biome ellipse (SW)
  if (meta?.biomes?.forest_biome) {
    const f = meta.biomes.forest_biome;
    const [fx, fy] = toMap(f.center_blender[0], -f.center_blender[1], s);
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(fx, fy, (f.radii?.[0] || 230) * sc, (f.radii?.[1] || 250) * sc, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(22, 101, 52, 0.72)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(74, 222, 128, 0.45)';
    ctx.lineWidth = isFull ? 2 : 1;
    ctx.stroke();
    ctx.restore();
  }

  // 4. Winding Blue River from meta.river_centerline_blender
  const line = meta?.river_centerline_blender;
  if (Array.isArray(line) && line.length > 1) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    line.forEach(([bx, by], idx) => {
      const [rx, ry] = toMap(bx, -by, s);
      if (idx === 0) ctx.moveTo(rx, ry);
      else ctx.lineTo(rx, ry);
    });
    ctx.strokeStyle = '#0ea5e9';
    ctx.lineWidth = Math.max(4, 34 * sc);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.55)';
    ctx.lineWidth = Math.max(1.5, 10 * sc);
    ctx.stroke();
    ctx.restore();
  }

  // 5. Grand Lake & Central Oasis Island
  if (meta?.biomes?.grand_lake) {
    const lk = meta.biomes.grand_lake;
    const [lx, ly] = toMap(lk.center_blender[0], -lk.center_blender[1], s);
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(lx, ly, (lk.radii?.[0] || 132) * sc, (lk.radii?.[1] || 104) * sc, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#0284c7';
    ctx.fill();
    ctx.strokeStyle = '#7dd3fc';
    ctx.lineWidth = isFull ? 2 : 1;
    ctx.stroke();
    if (lk.island_blender) {
      const [ix, iy] = toMap(lk.island_blender[0], -lk.island_blender[1], s);
      ctx.beginPath();
      ctx.arc(ix, iy, Math.max(3.5, 22 * sc), 0, Math.PI * 2);
      ctx.fillStyle = '#4ade80';
      ctx.fill();
    }
    ctx.restore();
  }

  // 6. Three Wooden Bridges
  if (Array.isArray(meta?.bridges_blender)) {
    for (const [bx, by] of meta.bridges_blender) {
      const [brx, bry] = toMap(bx, -by, s);
      ctx.save();
      ctx.fillStyle = '#78350f';
      ctx.strokeStyle = '#fde68a';
      ctx.lineWidth = isFull ? 1.5 : 1;
      const bw = Math.max(7, 46 * sc);
      const bh = Math.max(3.5, 14 * sc);
      ctx.fillRect(brx - bw / 2, bry - bh / 2, bw, bh);
      ctx.strokeRect(brx - bw / 2, bry - bh / 2, bw, bh);
      ctx.restore();
    }
  }

  // 7. Key Landmarks
  const landmarks = getSavanaLandmarks(meta, returnGatePos);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const lm of landmarks) {
    const [mx, my] = toMap(lm.x, lm.z, s);
    ctx.beginPath();
    ctx.arc(mx, my, isFull ? 12 : 7, 0, Math.PI * 2);
    ctx.fillStyle = lm.bg;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = isFull ? 1.8 : 1.2;
    ctx.stroke();

    ctx.font = `${isFull ? 13 : 9}px system-ui, "Segoe UI Emoji", sans-serif`;
    ctx.fillText(lm.icon, mx, my + 0.5);

    if (isFull) {
      ctx.font = '700 11.5px "Plus Jakarta Sans", sans-serif';
      const tw = ctx.measureText(lm.name).width + 10;
      const ly = my + 20;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
      ctx.fillRect(mx - tw / 2, ly - 8, tw, 16);
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(lm.name, mx, ly + 0.5);
    }
  }

  // 8a. Live Random Ammo Pack dots
  for (const pk of pickups) {
    if (!pk.available || !pk.pos) continue;
    const [ax, ay] = toMap(pk.pos.x, pk.pos.z, s);
    ctx.beginPath();
    ctx.arc(ax, ay, isFull ? 3.8 : 2.3, 0, Math.PI * 2);
    ctx.fillStyle = '#34d399';
    ctx.fill();
    ctx.strokeStyle = '#064e3b';
    ctx.lineWidth = isFull ? 1.1 : 0.7;
    ctx.stroke();
  }

  // 8b. Live Enemy dots (Goblin = red, Slime = lime green, Boss = gold)
  for (const en of enemies) {
    if (!en.alive) continue;
    const [ex, ey] = toMap(en.root.position.x, en.root.position.z, s);
    const isBoss = en.tier === 'boss';
    const isSlime = en.species === 'slime';
    ctx.beginPath();
    ctx.arc(ex, ey, isBoss ? (isFull ? 6.5 : 4.5) : (isFull ? 4 : 2.6), 0, Math.PI * 2);
    ctx.fillStyle = isBoss ? '#facc15' : (isSlime ? '#4ade80' : '#ef4444');
    ctx.fill();
    ctx.strokeStyle = isBoss ? '#7f1d1d' : (isSlime ? '#064e3b' : '#ffffff');
    ctx.lineWidth = isFull ? 1.4 : 0.9;
    ctx.stroke();
  }

  // 9. Live Player Directional Arrow
  if (playerPos) {
    const [px, py] = toMap(playerPos.x, playerPos.z, s);
    const ang = Math.atan2(Math.cos(playerYaw || 0), Math.sin(playerYaw || 0));
    const r = isFull ? 9.5 : 6.8;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(ang);
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.lineTo(-r * 0.8, -r * 0.65);
    ctx.lineTo(-r * 0.35, 0);
    ctx.lineTo(-r * 0.8, r * 0.65);
    ctx.closePath();
    ctx.fillStyle = '#38bdf8';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = isFull ? 2 : 1.4;
    ctx.stroke();
    ctx.restore();
  }

  // 10. Compass North Marker & live coordinate overlay
  ctx.font = `700 ${isFull ? 13 : 10}px "Plus Jakarta Sans", sans-serif`;
  ctx.fillStyle = 'rgba(254, 240, 138, 0.95)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('U', s / 2, isFull ? 16 : 11);

  if (isFull) {
    // Draw numeric X (bottom) & Z (left) coordinate ticks so every point on the map is readable
    ctx.font = '700 10.5px "Plus Jakarta Sans", sans-serif';
    for (let v = -480; v <= 480; v += 160) {
      const [gx] = toMap(v, 0, s);
      const [, gy] = toMap(0, v, s);
      const lblX = String(v);
      const twX = ctx.measureText(lblX).width + 6;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
      ctx.fillRect(gx - twX / 2, s - 16, twX, 13);
      ctx.fillStyle = '#fde68a';
      ctx.textAlign = 'center';
      ctx.fillText(lblX, gx, s - 9.5);

      const lblZ = String(v);
      const twZ = ctx.measureText(lblZ).width + 6;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
      ctx.fillRect(3, gy - 6.5, twZ, 13);
      ctx.fillStyle = '#bae6fd';
      ctx.textAlign = 'left';
      ctx.fillText(lblZ, 6, gy);
    }
    ctx.textAlign = 'center';
  }

  // Live player X/Z coordinate badge right inside minimap bottom corner!
  if (!isFull && playerPos) {
    const coordTxt = `X:${Math.round(playerPos.x)}  Z:${Math.round(playerPos.z)}`;
    ctx.font = '700 10px "Plus Jakarta Sans", sans-serif';
    const tw = ctx.measureText(coordTxt).width + 12;
    const bx = (s - tw) / 2;
    const by = s - 18;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.80)';
    ctx.fillRect(bx, by, tw, 15);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
    ctx.lineWidth = 1;
    ctx.strokeRect(bx, by, tw, 15);
    ctx.fillStyle = '#e0f2fe';
    ctx.textAlign = 'center';
    ctx.fillText(coordTxt, s / 2, by + 7.5);
  }
}

export function canvasToWorldCoord(offsetX, offsetY, rectWidth, rectHeight) {
  const u = Math.max(0, Math.min(1, offsetX / Math.max(1, rectWidth)));
  const v = Math.max(0, Math.min(1, offsetY / Math.max(1, rectHeight)));
  return {
    x: Math.round(u * SIZE - HALF),
    z: Math.round(v * SIZE - HALF),
  };
}

export function getSavanaLandmarks(meta, returnGatePos) {
  const list = [];
  if (returnGatePos) {
    list.push({
      id: 'home', icon: '🏠', name: 'Gapura Pulang', bg: '#b45309',
      x: returnGatePos.x, z: returnGatePos.z - 6,
    });
  } else {
    list.push({ id: 'home', icon: '🏠', name: 'Gapura Pulang', bg: '#b45309', x: 0, z: 232 });
  }
  if (meta?.biomes?.cliff_waterfall?.waterfall_blender) {
    const [bx, by] = meta.biomes.cliff_waterfall.waterfall_blender;
    list.push({ id: 'waterfall', icon: '💧', name: 'Air Terjun', bg: '#0369a1', x: bx, z: -by });
  }
  if (meta?.biomes?.cave_entrance?.mouth_blender) {
    const [bx, by] = meta.biomes.cave_entrance.mouth_blender;
    list.push({ id: 'cave', icon: '🕳️', name: 'Pintu Goa', bg: '#4c1d95', x: bx, z: -by });
  }
  if (meta?.biomes?.grand_lake?.island_blender) {
    const [bx, by] = meta.biomes.grand_lake.island_blender;
    list.push({ id: 'lake', icon: '🏝️', name: 'Danau Besar', bg: '#0d9488', x: bx, z: -by });
  }
  if (meta?.biomes?.forest_biome?.center_blender) {
    const [bx, by] = meta.biomes.forest_biome.center_blender;
    list.push({ id: 'forest', icon: '🌲', name: 'Area Hutan', bg: '#15803d', x: bx, z: -by });
  }
  return list;
}

export function renderSavanaMaps({ miniCanvas, fullCanvas, isFullOpen, meta, playerPos, playerYaw, returnGatePos, enemies, pickups }) {
  const opts = { meta, playerPos, playerYaw, returnGatePos, enemies, pickups };
  if (miniCanvas) {
    const ctx = miniCanvas.getContext('2d');
    if (ctx) drawWorldCanvas(ctx, miniCanvas.width, { ...opts, isFull: false });
  }
  if (fullCanvas && isFullOpen) {
    const ctx = fullCanvas.getContext('2d');
    if (ctx) drawWorldCanvas(ctx, fullCanvas.width, { ...opts, isFull: true });
  }
}
