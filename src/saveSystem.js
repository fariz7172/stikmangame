// ============================================================================
// STIKMAN ISLAND — LOCAL STORAGE AUTO-SAVE SYSTEM (v1)
// ============================================================================
// Persists character, scene/position, weapons, ammo, durability, materials,
// RPG HP/EXP/Level/Kills, Skill Tree nodes, and score across browser refreshes.

const SAVE_KEY = 'stikman_island_save_v1';

export function buildSavePayload({
  charId,
  currentWeapon,
  lastWeaponBeforeHouse,
  sceneName,
  pos,
  yaw,
  stats,
  rpg,
  inventory,
  skillTree,
}) {
  return {
    v: 1,
    savedAt: Date.now(),
    charId: charId === 'iqbal' ? 'iqbal' : 'heru',
    currentWeapon: currentWeapon || 'none',
    lastWeaponBeforeHouse: lastWeaponBeforeHouse || 'none',
    sceneName: ['island', 'house_heru', 'savana'].includes(sceneName) ? sceneName : 'island',
    pos: pos ? { x: Number(pos.x.toFixed(2)), y: Number(pos.y.toFixed(2)), z: Number(pos.z.toFixed(2)) } : null,
    yaw: typeof yaw === 'number' ? Number(yaw.toFixed(3)) : Math.PI,
    stats: {
      score: stats?.score ?? 0,
      wood: stats?.wood ?? 0,
      crop: stats?.crop ?? 0,
      targets: stats?.targets ?? 0,
    },
    rpg: {
      level: rpg.level,
      exp: rpg.exp,
      expToNext: rpg.expToNext,
      maxHp: rpg.maxHp,
      hp: rpg.hp,
      maxMp: rpg.maxMp,
      mp: rpg.mp,
      skillPoints: rpg.skillPoints,
      kills: rpg.kills,
    },
    inventory: {
      weapons: JSON.parse(JSON.stringify(inventory.weapons)),
      ammo: { ...inventory.ammo },
      ammoMax: { ...inventory.ammoMax },
      materials: { ...inventory.materials },
      potions: { ...inventory.potions },
    },
    skillTree: {
      levels: { ...skillTree.levels },
      spentPoints: skillTree.spentPoints || 0,
    },
  };
}

export function saveToLocalStorage(payload) {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(payload));
    return true;
  } catch (err) {
    console.warn('Auto-save localStorage gagal:', err);
    return false;
  }
}

export function loadFromLocalStorage() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || data.v !== 1) return null;
    return data;
  } catch (err) {
    console.warn('Gagal membaca save localStorage:', err);
    return null;
  }
}

export function clearLocalSave() {
  try {
    localStorage.removeItem(SAVE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function applyLoadedState(data, { rpg, skillTree, inventory, stats }) {
  if (!data) return false;

  if (data.stats) {
    stats.score = Number(data.stats.score) || 0;
    stats.wood = Number(data.stats.wood) || 0;
    stats.crop = Number(data.stats.crop) || 0;
    stats.targets = Number(data.stats.targets) || 0;
  }

  if (data.rpg) {
    rpg.level = Math.max(1, Number(data.rpg.level) || 1);
    rpg.exp = Math.max(0, Number(data.rpg.exp) || 0);
    rpg.expToNext = Math.max(1, Number(data.rpg.expToNext) || 100);
    rpg.maxHp = Math.max(100, Number(data.rpg.maxHp) || 100);
    rpg.hp = Math.max(1, Math.min(rpg.maxHp, Number(data.rpg.hp) || rpg.maxHp));
    const defaultMaxMp = 60 + (rpg.level - 1) * 10;
    rpg.maxMp = Math.max(defaultMaxMp, Number(data.rpg.maxMp) || defaultMaxMp);
    rpg.mp = data.rpg.mp === undefined ? rpg.maxMp : Math.max(0, Math.min(rpg.maxMp, Number(data.rpg.mp) || 0));
    rpg.skillPoints = Math.max(0, Number(data.rpg.skillPoints) || 0);
    rpg.kills = Math.max(0, Number(data.rpg.kills) || 0);
    rpg.isDown = false;
  }

  if (data.skillTree?.levels) {
    for (const key of Object.keys(skillTree.levels)) {
      const val = Number(data.skillTree.levels[key]);
      if (Number.isFinite(val) && val >= 0) skillTree.levels[key] = val;
    }
    skillTree.spentPoints = Math.max(0, Number(data.skillTree.spentPoints) || 0);
  }

  if (data.inventory) {
    if (data.inventory.weapons) {
      for (const id of Object.keys(inventory.weapons)) {
        if (data.inventory.weapons[id]) {
          Object.assign(inventory.weapons[id], data.inventory.weapons[id]);
        }
      }
    }
    if (data.inventory.ammo) {
      for (const id of Object.keys(inventory.ammo)) {
        const v = Number(data.inventory.ammo[id]);
        if (Number.isFinite(v) && v >= 0) inventory.ammo[id] = v;
      }
    }
    if (data.inventory.ammoMax) {
      for (const id of Object.keys(inventory.ammoMax)) {
        const v = Number(data.inventory.ammoMax[id]);
        if (Number.isFinite(v) && v > 0) inventory.ammoMax[id] = v;
      }
    }
    if (data.inventory.materials) {
      for (const id of Object.keys(inventory.materials)) {
        const v = Number(data.inventory.materials[id]);
        if (Number.isFinite(v) && v >= 0) inventory.materials[id] = v;
      }
    }
    if (data.inventory.potions) {
      for (const id of Object.keys(inventory.potions)) {
        const v = Number(data.inventory.potions[id]);
        if (Number.isFinite(v) && v >= 0) inventory.potions[id] = v;
      }
    }
  }

  // Re-apply skill bonuses safely without duplicating bonus ammo
  inventory.applySkillBonuses(skillTree.getModifiers(), { grantBonusDelta: false });
  return true;
}
