// ============================================================================
// STIKMAN ISLAND — RPG SKILL TREE SYSTEM (PEDANG, SHOTGUN & SENJATA API/PANAH)
// ============================================================================
// - Every Level Up grants +1 Skill Point (SP).
// - 3 dedicated trees with prerequisite tiers (Tier 1 -> Tier 2 -> Tier 3 Active Skill [X]).
// - Supports free Reset Skill so players can experiment with Sword / Shotgun / Gun builds!

export const SKILL_BRANCHES = [
  { id: 'sword',   name: 'Pedang (Long Sword)', icon: '⚔️', accent: '#f59e0b' },
  { id: 'shotgun', name: 'Shotgun',             icon: '💥', accent: '#f43f5e' },
  { id: 'ranged',  name: 'Pistol, AK-43 & Panah', icon: '🎯', accent: '#38bdf8' },
];

export const SKILL_DEFS = {
  // ---------------- BRANCH 1: PEDANG (LONG SWORD) ----------------
  sword_dmg: {
    id: 'sword_dmg',
    branch: 'sword',
    tier: 1,
    icon: '🗡️',
    name: 'Tajam Mematikan',
    maxLevel: 3,
    requires: [],
    desc: (lv) => `+${(lv || 1) * 20}% Damage Pedang (+20%/lv)`,
    statSummary: (lv) => (lv > 0 ? `+${lv * 20}% Damage` : 'Belum dibuka'),
  },
  sword_dur: {
    id: 'sword_dur',
    branch: 'sword',
    tier: 1,
    icon: '🛡️',
    name: 'Tempaan Baja',
    maxLevel: 3,
    requires: [],
    desc: (lv) => `+${(lv || 1) * 10} Max Durability Pedang (+10/lv)`,
    statSummary: (lv) => (lv > 0 ? `+${lv * 10} Durability` : 'Belum dibuka'),
  },
  sword_cleave: {
    id: 'sword_cleave',
    branch: 'sword',
    tier: 2,
    icon: '🌊',
    name: 'Tebasan Luas',
    maxLevel: 2,
    requires: [{ id: 'sword_dmg', level: 1 }],
    desc: (lv) => `+${(lv || 1) * 25}% Jangkauan Area Tebasan (+25%/lv)`,
    statSummary: (lv) => (lv > 0 ? `+${lv * 25}% Jangkauan` : 'Butuh Tajam Lv.1'),
  },
  sword_aoe: {
    id: 'sword_aoe',
    branch: 'sword',
    tier: 3,
    isActiveSkill: true,
    icon: '🌪️',
    name: 'Skill: Tebasan Badai',
    maxLevel: 3,
    requires: [{ id: 'sword_cleave', level: 1 }, { id: 'sword_dur', level: 1 }],
    desc: (lv) => {
      const n = Math.max(1, lv);
      const mult = (1.7 + n * 0.5).toFixed(1);
      const rad = (3.2 + n * 0.8).toFixed(1);
      return `Skill Aktif [X]: Gelombang pedang 360° (${mult}× DMG, radius ${rad}m, CD 6.5 dtk)`;
    },
    statSummary: (lv) => (lv > 0 ? `Aktif [X] • ${(1.7 + lv * 0.5).toFixed(1)}× AoE` : 'Butuh Tebasan Luas & Baja'),
  },

  // ---------------- BRANCH 2: SHOTGUN ----------------
  sg_dmg: {
    id: 'sg_dmg',
    branch: 'shotgun',
    tier: 1,
    icon: '🔥',
    name: 'Peluru Berat',
    maxLevel: 3,
    requires: [],
    desc: (lv) => `+${(lv || 1) * 20}% Damage Shotgun (+1 pellet ekstra di Lv.3!)`,
    statSummary: (lv) => (lv > 0 ? `+${lv * 20}% DMG${lv >= 3 ? ' +1 Pellet' : ''}` : 'Belum dibuka'),
  },
  sg_reload: {
    id: 'sg_reload',
    branch: 'shotgun',
    tier: 1,
    icon: '⚡',
    name: 'Isi Ulang Kilat',
    maxLevel: 3,
    requires: [],
    desc: (lv) => {
      const pct = [0, 20, 38, 52][lv || 1];
      return `Mengurangi waktu reload Shotgun -${pct}% (-20/-38/-52%)`;
    },
    statSummary: (lv) => (lv > 0 ? `Reload -${[0, 20, 38, 52][lv]}%` : 'Belum dibuka'),
  },
  sg_mag: {
    id: 'sg_mag',
    branch: 'shotgun',
    tier: 2,
    icon: '📦',
    name: 'Slot Peluru Ekstra',
    maxLevel: 3,
    requires: [{ id: 'sg_reload', level: 1 }],
    desc: (lv) => `+${(lv || 1) * 2} Slot Magasin & +${(lv || 1) * 12} Max Cadangan Shotgun`,
    statSummary: (lv) => (lv > 0 ? `+${lv * 2} Mag • +${lv * 12} Max` : 'Butuh Isi Ulang Lv.1'),
  },
  sg_blast: {
    id: 'sg_blast',
    branch: 'shotgun',
    tier: 3,
    isActiveSkill: true,
    icon: '☄️',
    name: 'Skill: Super Shell',
    maxLevel: 2,
    requires: [{ id: 'sg_dmg', level: 1 }, { id: 'sg_mag', level: 1 }],
    desc: (lv) => {
      const n = Math.max(1, lv);
      return `Skill Aktif [X]: Ledakan 10 pellet api (${n === 1 ? '1.5×' : '2.0×'} DMG + knockback, CD 7 dtk)`;
    },
    statSummary: (lv) => (lv > 0 ? `Aktif [X] • 10 Pellet` : 'Butuh Peluru Berat & Slot'),
  },

  // ---------------- BRANCH 3: PISTOL, AK-43 & PANAH ----------------
  gun_dmg: {
    id: 'gun_dmg',
    branch: 'ranged',
    tier: 1,
    icon: '🎯',
    name: 'Bidikan Presisi',
    maxLevel: 3,
    requires: [],
    desc: (lv) => `+${(lv || 1) * 18}% Damage Pistol, AK-43 & Panah (+18%/lv)`,
    statSummary: (lv) => (lv > 0 ? `+${lv * 18}% Damage` : 'Belum dibuka'),
  },
  gun_reload: {
    id: 'gun_reload',
    branch: 'ranged',
    tier: 1,
    icon: '⚙️',
    name: 'Mekanik Cepat',
    maxLevel: 3,
    requires: [],
    desc: (lv) => `Reload Pistol/AK-43 -${[0, 18, 35, 50][lv || 1]}% & Panah +${(lv || 1) * 15}% kecepatan`,
    statSummary: (lv) => (lv > 0 ? `Reload -${[0, 18, 35, 50][lv]}%` : 'Belum dibuka'),
  },
  gun_mag: {
    id: 'gun_mag',
    branch: 'ranged',
    tier: 2,
    icon: '🔋',
    name: 'Magasin & Quiver Besar',
    maxLevel: 3,
    requires: [{ id: 'gun_reload', level: 1 }],
    desc: (lv) => `+${(lv || 1) * 2} Mag Pistol, +${(lv || 1) * 10} Mag AK-43, +${(lv || 1) * 15} Max Panah`,
    statSummary: (lv) => (lv > 0 ? `+${lv * 2}P / +${lv * 10}AK / +${lv * 15}🏹` : 'Butuh Mekanik Lv.1'),
  },
  gun_volley: {
    id: 'gun_volley',
    branch: 'ranged',
    tier: 3,
    isActiveSkill: true,
    icon: '⚡',
    name: 'Skill: Tembakan Kipas',
    maxLevel: 2,
    requires: [{ id: 'gun_dmg', level: 1 }, { id: 'gun_mag', level: 1 }],
    desc: (lv) => {
      const n = Math.max(1, lv);
      return `Skill Aktif [X]: 5 proyektil kipas jaminan CRIT (${n === 1 ? '1.4×' : '1.8×'} DMG, CD 6.5 dtk)`;
    },
    statSummary: (lv) => (lv > 0 ? `Aktif [X] • 5× CRIT` : 'Butuh Presisi & Magasin'),
  },
};

export class SkillTreeSystem {
  constructor() {
    this.levels = {};
    for (const id of Object.keys(SKILL_DEFS)) {
      this.levels[id] = 0;
    }
    this.spentPoints = 0;
    this.cooldowns = {
      sword: 0,
      shotgun: 0,
      ranged: 0,
    };
  }

  getLevel(id) {
    return this.levels[id] || 0;
  }

  getBranchSkills(branchId) {
    return Object.values(SKILL_DEFS).filter((s) => s.branch === branchId);
  }

  meetsRequirements(id) {
    const def = SKILL_DEFS[id];
    if (!def) return false;
    for (const req of def.requires) {
      if (this.getLevel(req.id) < req.level) return false;
    }
    return true;
  }

  canUpgrade(id, availablePoints) {
    const def = SKILL_DEFS[id];
    if (!def) return { ok: false, reason: 'invalid' };
    if (this.getLevel(id) >= def.maxLevel) return { ok: false, reason: 'maxed' };
    if (!this.meetsRequirements(id)) return { ok: false, reason: 'locked' };
    if (availablePoints < 1) return { ok: false, reason: 'no_points' };
    return { ok: true };
  }

  upgrade(id, availablePoints) {
    const check = this.canUpgrade(id, availablePoints);
    if (!check.ok) return check;
    this.levels[id] += 1;
    this.spentPoints += 1;
    return {
      ok: true,
      id,
      newLevel: this.levels[id],
      def: SKILL_DEFS[id],
    };
  }

  resetAll() {
    const refunded = this.spentPoints;
    for (const id of Object.keys(this.levels)) {
      this.levels[id] = 0;
    }
    this.spentPoints = 0;
    return refunded;
  }

  updateCooldowns(dt) {
    for (const k of Object.keys(this.cooldowns)) {
      if (this.cooldowns[k] > 0) {
        this.cooldowns[k] = Math.max(0, this.cooldowns[k] - dt);
      }
    }
  }

  // Compute live combat & inventory modifiers from current skill tree allocations!
  getModifiers() {
    const swDmgLv = this.getLevel('sword_dmg');
    const swDurLv = this.getLevel('sword_dur');
    const swClvLv = this.getLevel('sword_cleave');
    const swAoeLv = this.getLevel('sword_aoe');

    const sgDmgLv = this.getLevel('sg_dmg');
    const sgRelLv = this.getLevel('sg_reload');
    const sgMagLv = this.getLevel('sg_mag');
    const sgBlsLv = this.getLevel('sg_blast');

    const gnDmgLv = this.getLevel('gun_dmg');
    const gnRelLv = this.getLevel('gun_reload');
    const gnMagLv = this.getLevel('gun_mag');
    const gnVolLv = this.getLevel('gun_volley');

    // Reload timeScale multipliers: higher = faster animation & shorter reload time!
    const sgReloadSpeedMult = [1.0, 1.25, 1.62, 2.08][sgRelLv]; // -20% / -38% / -52% duration
    const gunReloadSpeedMult = [1.0, 1.22, 1.54, 2.00][gnRelLv]; // -18% / -35% / -50% duration

    return {
      // Sword
      swordDamageMult: 1 + swDmgLv * 0.20,
      swordMaxDurabilityBonus: swDurLv * 10,
      swordReachMult: 1 + swClvLv * 0.25,
      swordAoeLevel: swAoeLv,
      swordAoeRadius: swAoeLv > 0 ? 3.2 + swAoeLv * 0.8 : 0,
      swordAoeDamageMult: swAoeLv > 0 ? 1.7 + swAoeLv * 0.5 : 0,
      swordAoeCooldown: 6.5,

      // Shotgun
      shotgunDamageMult: 1 + sgDmgLv * 0.20,
      shotgunExtraPellets: sgDmgLv >= 3 ? 1 : 0,
      shotgunReloadSpeedMult: sgReloadSpeedMult,
      shotgunMagBonus: sgMagLv * 2,
      shotgunReserveBonus: sgMagLv * 12,
      shotgunBlastLevel: sgBlsLv,
      shotgunBlastDamageMult: sgBlsLv > 0 ? (sgBlsLv === 1 ? 1.5 : 2.0) : 0,
      shotgunBlastPellets: 10,
      shotgunBlastCooldown: 7.0,

      // Pistol / AK-43 / Bow
      rangedDamageMult: 1 + gnDmgLv * 0.18,
      rangedReloadSpeedMult: gunReloadSpeedMult,
      bowFireSpeedMult: 1 + gnRelLv * 0.15,
      pistolMagBonus: gnMagLv * 2,
      ak43MagBonus: gnMagLv * 10,
      bowReserveBonus: gnMagLv * 15,
      gunVolleyLevel: gnVolLv,
      gunVolleyDamageMult: gnVolLv > 0 ? (gnVolLv === 1 ? 1.4 : 1.8) : 0,
      gunVolleyCount: 5,
      gunVolleyCooldown: 6.5,
    };
  }

  // Helper returning active skill metadata for the currently equipped weapon (or null if locked)
  getActiveSkillForWeapon(weaponId) {
    const m = this.getModifiers();
    if (weaponId === 'sword' && m.swordAoeLevel > 0) {
      return {
        key: 'sword',
        id: 'sword_aoe',
        icon: '🌪️',
        shortName: 'Badai',
        title: `Tebasan Badai Lv.${m.swordAoeLevel} (Radius ${m.swordAoeRadius.toFixed(1)}m • [X])`,
        cooldown: this.cooldowns.sword,
        maxCooldown: m.swordAoeCooldown,
      };
    }
    if (weaponId === 'shotgun' && m.shotgunBlastLevel > 0) {
      return {
        key: 'shotgun',
        id: 'sg_blast',
        icon: '☄️',
        shortName: 'Super',
        title: `Super Shell Lv.${m.shotgunBlastLevel} (10 Pellet Api • [X])`,
        cooldown: this.cooldowns.shotgun,
        maxCooldown: m.shotgunBlastCooldown,
      };
    }
    if ((weaponId === 'pistol' || weaponId === 'ak43' || weaponId === 'bow') && m.gunVolleyLevel > 0) {
      return {
        key: 'ranged',
        id: 'gun_volley',
        icon: '⚡',
        shortName: 'Volley',
        title: `Tembakan Kipas Lv.${m.gunVolleyLevel} (5× CRIT • [X])`,
        cooldown: this.cooldowns.ranged,
        maxCooldown: m.gunVolleyCooldown,
      };
    }
    return null;
  }
}
