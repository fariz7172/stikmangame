// ============================================================================
// STIKMAN ISLAND — RPG INVENTORY, DURABILITY & AMMO SYSTEM
// ============================================================================
// - Player starts UNARMED (no weapons unlocked until physically picked up on the island!)
// - Melee weapons (Long Sword) have finite Durability & can be repaired with 1 Wood (🪵) or replaced
// - Ranged weapons (Pistol, Shotgun, Bow) have Magazine + Reserve Ammo refilled from 3D Ammo Packs

export const WEAPON_META = {
  sword: {
    id: 'sword',
    name: 'Long Sword',
    shortName: 'Pedang',
    icon: '⚔️',
    hotkey: '1',
    category: 'melee',
    maxDurability: 25,
    desc: 'Pedang jarak dekat ber-durability (bisa diperbaiki dengan 1 Kayu 🪵).',
  },
  pistol: {
    id: 'pistol',
    name: 'Pistol Steampunk',
    shortName: 'Pistol',
    icon: '🔫',
    hotkey: '2',
    category: 'ranged',
    ammoKey: 'pistol',
    maxMag: 6,
    startMag: 6,
    startReserve: 6,
    desc: 'Pistol akurat 6 peluru/mag. Isi ulang dari Pack Amunisi Pistol.',
  },
  shotgun: {
    id: 'shotgun',
    name: 'Shotgun',
    shortName: 'Shotgun',
    icon: '💥',
    hotkey: '3',
    category: 'ranged',
    ammoKey: 'shotgun',
    maxMag: 2,
    startMag: 2,
    startReserve: 4,
    desc: 'Shotgun sebaran 5 peluru (2/mag). Isi ulang dari Pack Amunisi Shotgun.',
  },
  ak43: {
    id: 'ak43',
    name: 'AK-43 Rifle',
    shortName: 'AK-43',
    icon: '🔥',
    hotkey: '4',
    category: 'ranged',
    ammoKey: 'ak43',
    maxMag: 30,
    startMag: 30,
    startReserve: 30,
    desc: 'Senapan serbu full-auto 30 peluru/mag! Tahan Klik Kiri untuk tembakan beruntun.',
  },
  bow: {
    id: 'bow',
    name: 'Busur Panah',
    shortName: 'Panah',
    icon: '🏹',
    hotkey: '5',
    category: 'ranged',
    ammoKey: 'bow',
    directAmmo: true,
    startReserve: 8,
    desc: 'Busur kayu dengan anak panah 3D meluncur. Isi ulang dari Quiver Panah.',
  },
};

export const AMMO_META = {
  pistol:  { id: 'pistol',  name: 'Peluru Pistol',  icon: '🔹', max: 60,  packAmount: 12 },
  shotgun: { id: 'shotgun', name: 'Peluru Shotgun', icon: '🔸', max: 24,  packAmount: 6  },
  ak43:    { id: 'ak43',    name: 'Peluru AK-43',   icon: '🔥', max: 120, packAmount: 30 },
  bow:     { id: 'bow',     name: 'Anak Panah',     icon: '🏹', max: 40,  packAmount: 10 },
};

export const POTION_META = {
  hp_low:  { id: 'hp_low',  kind: 'hp', grade: 'LOW',  name: 'HP Potion (Low)',  amount: 25,  icon: '🧪', color: '#ef4444', max: 20 },
  hp_mid:  { id: 'hp_mid',  kind: 'hp', grade: 'MID',  name: 'HP Potion (Mid)',  amount: 75,  icon: '🧪', color: '#f97316', max: 15 },
  hp_high: { id: 'hp_high', kind: 'hp', grade: 'HIGH', name: 'HP Potion (High)', amount: 180, icon: '🧪', color: '#facc15', max: 10 },
  mp_low:  { id: 'mp_low',  kind: 'mp', grade: 'LOW',  name: 'MP Potion (Low)',  amount: 25,  icon: '💧', color: '#38bdf8', max: 20 },
  mp_mid:  { id: 'mp_mid',  kind: 'mp', grade: 'MID',  name: 'MP Potion (Mid)',  amount: 60,  icon: '💧', color: '#818cf8', max: 15 },
  mp_high: { id: 'mp_high', kind: 'mp', grade: 'HIGH', name: 'MP Potion (High)', amount: 120, icon: '💧', color: '#c084fc', max: 10 },
};

export class InventorySystem {
  constructor() {
    this.weapons = {
      sword:   { owned: false, durability: 0, maxDurability: WEAPON_META.sword.maxDurability },
      pistol:  { owned: false, mag: 0, maxMag: WEAPON_META.pistol.maxMag },
      shotgun: { owned: false, mag: 0, maxMag: WEAPON_META.shotgun.maxMag },
      ak43:    { owned: false, mag: 0, maxMag: WEAPON_META.ak43.maxMag },
      bow:     { owned: false },
    };
    this.ammo = {
      pistol: 0,
      shotgun: 0,
      ak43: 0,
      bow: 0,
    };
    this.ammoMax = {
      pistol: AMMO_META.pistol.max,
      shotgun: AMMO_META.shotgun.max,
      ak43: AMMO_META.ak43.max,
      bow: AMMO_META.bow.max,
    };
    this.materials = {
      wood: 0,
      crop: 0,
    };
    this.potions = {
      hp_low: 3,
      hp_mid: 0,
      hp_high: 0,
      mp_low: 3,
      mp_mid: 0,
      mp_high: 0,
    };
    // Baseline potion slot capacity (expandable later via the Defense Skill Tree!)
    this.maxPotionSlots = 2;
  }

  getOwnedPotions() {
    return Object.values(POTION_META).filter((meta) => (this.potions[meta.id] || 0) > 0);
  }

  addPotion(id, amount = 1) {
    const meta = POTION_META[id];
    if (!meta) return { ok: false, added: 0 };
    const cur = this.potions[id] || 0;
    const added = Math.min(amount, Math.max(0, meta.max - cur));
    if (added <= 0) return { ok: false, full: true, added: 0 };
    this.potions[id] = cur + added;
    return { ok: true, added, total: this.potions[id], meta };
  }

  usePotion(id) {
    const meta = POTION_META[id];
    if (!meta || (this.potions[id] || 0) <= 0) return { ok: false };
    this.potions[id] -= 1;
    return { ok: true, meta, remaining: this.potions[id] };
  }

  getBestAvailablePotion(kind) {
    const order = kind === 'mp'
      ? ['mp_low', 'mp_mid', 'mp_high']
      : ['hp_low', 'hp_mid', 'hp_high'];
    for (const id of order) {
      if ((this.potions[id] || 0) > 0) return POTION_META[id];
    }
    return null;
  }

  getTotalPotions(kind = null) {
    let sum = 0;
    for (const [id, qty] of Object.entries(this.potions)) {
      if (!kind || POTION_META[id]?.kind === kind) sum += qty || 0;
    }
    return sum;
  }

  getAmmoMax(ammoKey) {
    return this.ammoMax[ammoKey] ?? AMMO_META[ammoKey]?.max ?? 0;
  }

  // Apply dynamic Skill Tree bonuses (Sword Max Durability, Shotgun/Pistol/AK-43 Magazine Slots & Reserve Caps!)
  applySkillBonuses(mods, { grantBonusDelta = false } = {}) {
    const prevSwordMax = this.weapons.sword.maxDurability;
    const newSwordMax = WEAPON_META.sword.maxDurability + (mods.swordMaxDurabilityBonus || 0);
    this.weapons.sword.maxDurability = newSwordMax;
    if (this.weapons.sword.owned) {
      if (grantBonusDelta && newSwordMax > prevSwordMax) {
        this.weapons.sword.durability = Math.min(newSwordMax, this.weapons.sword.durability + (newSwordMax - prevSwordMax));
      } else {
        this.weapons.sword.durability = Math.min(newSwordMax, this.weapons.sword.durability);
      }
    }

    const magConfigs = [
      ['shotgun', mods.shotgunMagBonus || 0],
      ['pistol',  mods.pistolMagBonus || 0],
      ['ak43',    mods.ak43MagBonus || 0],
    ];
    for (const [id, bonus] of magConfigs) {
      const w = this.weapons[id];
      const prevMax = w.maxMag;
      const newMax = WEAPON_META[id].maxMag + bonus;
      w.maxMag = newMax;
      if (w.owned) {
        if (grantBonusDelta && newMax > prevMax) {
          w.mag = Math.min(newMax, w.mag + (newMax - prevMax));
        } else {
          w.mag = Math.min(newMax, w.mag);
        }
      }
    }

    this.ammoMax.shotgun = AMMO_META.shotgun.max + (mods.shotgunReserveBonus || 0);
    this.ammoMax.bow = AMMO_META.bow.max + (mods.bowReserveBonus || 0);
    this.ammoMax.pistol = AMMO_META.pistol.max + (mods.pistolMagBonus || 0) * 4;
    this.ammoMax.ak43 = AMMO_META.ak43.max + (mods.ak43MagBonus || 0) * 3;
    for (const k of Object.keys(this.ammo)) {
      this.ammo[k] = Math.min(this.ammoMax[k], this.ammo[k]);
    }
  }

  hasWeapon(id) {
    if (id === 'none') return true;
    return !!this.weapons[id]?.owned;
  }

  isWeaponUsable(id) {
    if (id === 'none') return true;
    const w = this.weapons[id];
    if (!w || !w.owned) return false;
    if (id === 'sword') return w.durability > 0;
    return true;
  }

  getOwnedWeaponIds() {
    return ['sword', 'pistol', 'shotgun', 'ak43', 'bow'].filter((id) => this.weapons[id].owned);
  }

  getTotalItemCount() {
    const wCount = this.getOwnedWeaponIds().length;
    const ammoStacks = Object.values(this.ammo).filter((v) => v > 0).length;
    const potionStacks = Object.values(this.potions).filter((v) => v > 0).length;
    const matStacks = (this.materials.wood > 0 ? 1 : 0) + (this.materials.crop > 0 ? 1 : 0);
    return wCount + ammoStacks + potionStacks + matStacks;
  }

  // Pick up a 3D weapon from the world!
  pickupWeapon(id) {
    const meta = WEAPON_META[id];
    const w = this.weapons[id];
    if (!meta || !w) return { ok: false };

    if (id === 'sword') {
      const wasOwned = w.owned;
      const wasBroken = w.owned && w.durability <= 0;
      w.owned = true;
      w.durability = w.maxDurability;
      return {
        ok: true,
        firstTime: !wasOwned,
        repaired: wasBroken || wasOwned,
        message: wasBroken
          ? `⚔️ Long Sword baru diambil! Durability penuh (${w.durability}/${w.maxDurability})`
          : wasOwned
            ? `⚔️ Durability Long Sword pulih penuh (${w.durability}/${w.maxDurability})!`
            : `⚔️ Long Sword diambil! Tekan 1 untuk memakai (Durability ${w.durability}/${w.maxDurability})`,
      };
    }

    const firstTime = !w.owned;
    w.owned = true;
    const ammoKey = meta.ammoKey;
    const ammoMax = this.getAmmoMax(ammoKey);

    if (meta.directAmmo) {
      const added = Math.min(meta.startReserve, ammoMax - this.ammo[ammoKey]);
      this.ammo[ammoKey] += added;
      return {
        ok: true,
        firstTime,
        message: firstTime
          ? `🏹 Busur Panah diambil! (+${added} Anak Panah • Tekan 5)`
          : `🏹 Quiver diisi +${added} Anak Panah (Total ${this.ammo[ammoKey]})`,
      };
    }

    if (firstTime) {
      w.mag = w.maxMag;
      const addedRes = Math.min(meta.startReserve, ammoMax - this.ammo[ammoKey]);
      this.ammo[ammoKey] += addedRes;
      return {
        ok: true,
        firstTime: true,
        message: `${meta.icon} ${meta.name} diambil! (${w.mag}/${this.ammo[ammoKey]} peluru • Tekan ${meta.hotkey})`,
      };
    }

    const bonus = Math.min(w.maxMag, ammoMax - this.ammo[ammoKey]);
    this.ammo[ammoKey] += bonus;
    return {
      ok: true,
      firstTime: false,
      message: `${meta.icon} Cadangan +${bonus} ${AMMO_META[ammoKey].name}!`,
    };
  }

  // Pick up an Ammo Pack (pistol / shotgun / ak43 / bow)
  pickupAmmo(ammoKey, amount) {
    const meta = AMMO_META[ammoKey];
    if (!meta) return { ok: false, added: 0 };
    const cur = this.ammo[ammoKey] || 0;
    const maxCap = this.getAmmoMax(ammoKey);
    const space = maxCap - cur;
    if (space <= 0) {
      return {
        ok: false,
        full: true,
        added: 0,
        message: `${meta.icon} ${meta.name} sudah penuh (${cur}/${maxCap})!`,
      };
    }
    const added = Math.min(amount || meta.packAmount, space);
    this.ammo[ammoKey] = cur + added;
    return {
      ok: true,
      full: false,
      added,
      total: this.ammo[ammoKey],
      message: `${meta.icon} +${added} ${meta.name} diambil! (Total: ${this.ammo[ammoKey]}/${maxCap})`,
    };
  }

  // Check if active weapon can fire / swing right now
  canAttack(id) {
    if (id === 'none') return { ok: true };
    const meta = WEAPON_META[id];
    const w = this.weapons[id];
    if (!meta || !w || !w.owned) return { ok: false, reason: 'not_owned' };

    if (id === 'sword') {
      if (w.durability <= 0) return { ok: false, reason: 'broken' };
      return { ok: true };
    }
    if (meta.directAmmo) {
      if (this.ammo[meta.ammoKey] <= 0) return { ok: false, reason: 'no_ammo' };
      return { ok: true };
    }
    if (w.mag > 0) return { ok: true };
    if (this.ammo[meta.ammoKey] > 0) return { ok: false, reason: 'need_reload' };
    return { ok: false, reason: 'no_ammo' };
  }

  // Consume 1 bullet / shell / arrow on shot
  consumeAmmo(id) {
    const meta = WEAPON_META[id];
    const w = this.weapons[id];
    if (!meta || !w || !w.owned) return;
    if (meta.directAmmo) {
      this.ammo[meta.ammoKey] = Math.max(0, this.ammo[meta.ammoKey] - 1);
    } else {
      w.mag = Math.max(0, w.mag - 1);
    }
  }

  // Consume Long Sword durability on swing / hit
  consumeSwordDurability(cost = 1) {
    const w = this.weapons.sword;
    if (!w.owned || w.durability <= 0) {
      return { durability: 0, maxDurability: w.maxDurability, broken: true, lowWarning: false };
    }
    const prev = w.durability;
    w.durability = Math.max(0, w.durability - cost);
    const broken = w.durability === 0;
    const lowWarning = !broken && prev > 5 && w.durability <= 5;
    return { durability: w.durability, maxDurability: w.maxDurability, broken, lowWarning };
  }

  // Repair Long Sword using 1 Wood (🪵)
  repairSword() {
    const w = this.weapons.sword;
    if (!w.owned) return { ok: false, message: 'Kamu belum memiliki Long Sword!' };
    if (w.durability >= w.maxDurability) return { ok: false, message: 'Durability Long Sword sudah penuh!' };
    if (this.materials.wood < 1) return { ok: false, message: 'Butuh 1 Kayu 🪵 (tebang pohon dulu dengan E)!' };
    this.materials.wood -= 1;
    w.durability = w.maxDurability;
    return { ok: true, message: `🛠️ Long Sword diperbaiki penuh (${w.durability}/${w.maxDurability})!` };
  }

  canReload(id) {
    const meta = WEAPON_META[id];
    const w = this.weapons[id];
    if (!meta || !w || !w.owned || meta.category !== 'ranged' || meta.directAmmo) {
      return { ok: false, reason: 'not_reloadable' };
    }
    if (w.mag >= w.maxMag) return { ok: false, reason: 'mag_full' };
    if (this.ammo[meta.ammoKey] <= 0) return { ok: false, reason: 'no_reserve' };
    return { ok: true };
  }

  finishReload(id) {
    const meta = WEAPON_META[id];
    const w = this.weapons[id];
    if (!meta || !w || !w.owned || meta.directAmmo) return 0;
    const needed = w.maxMag - w.mag;
    const avail = this.ammo[meta.ammoKey] || 0;
    const loaded = Math.min(needed, avail);
    w.mag += loaded;
    this.ammo[meta.ammoKey] -= loaded;
    return loaded;
  }

  // Short display badge text for HUD hotbar & status pill
  getWeaponStatusText(id) {
    if (id === 'none') return 'Tangan Kosong';
    const meta = WEAPON_META[id];
    const w = this.weapons[id];
    if (!meta || !w || !w.owned) return 'Terkunci';
    if (id === 'sword') {
      return w.durability > 0 ? `⚔️ ${w.durability}/${w.maxDurability}` : '⚔️ Rusak';
    }
    if (meta.directAmmo) {
      return `🏹 ${this.ammo.bow}`;
    }
    return `${meta.icon} ${w.mag} / ${this.ammo[meta.ammoKey]}`;
  }

  getSlotSubText(id) {
    const meta = WEAPON_META[id];
    const w = this.weapons[id];
    if (!meta || !w || !w.owned) return '';
    if (id === 'sword') return w.durability > 0 ? `${w.durability}/${w.maxDurability}` : 'RUSAK';
    if (meta.directAmmo) return `${this.ammo.bow}`;
    return `${w.mag}/${this.ammo[meta.ammoKey]}`;
  }
}
