// ============================================================================
// STIKMAN ISLAND — ACTION-RPG PROGRESSION (PLAYER HP, EXP, LEVEL & ENEMY SCALING)
// ============================================================================

export const WEAPON_DAMAGE = {
  none:    { base: 12, finisher: 18, critChance: 0.10, critMult: 1.45, stagger: 0.35 },
  sword:   { base: 28, finisher: 42, critChance: 0.18, critMult: 1.50, stagger: 0.85 },
  pistol:  { base: 26, finisher: 26, critChance: 0.12, critMult: 1.50, stagger: 0.40 },
  shotgun: { base: 14, finisher: 14, critChance: 0.08, critMult: 1.45, stagger: 0.70 }, // x5 pellets = up to 70 close range!
  ak43:    { base: 18, finisher: 18, critChance: 0.10, critMult: 1.50, stagger: 0.28 },
  bow:     { base: 38, finisher: 38, critChance: 0.24, critMult: 1.55, stagger: 0.65 },
};

export const ENEMY_TIERS = {
  scout: {
    id: 'scout',
    title: 'Goblin Pengintai',
    badge: 'Normal',
    hpMult: 1.0,
    atkMult: 1.0,
    expMult: 1.0,
    scale: 1.05,
    speed: 3.35,
    slamCooldown: 9.0,
    aggroRange: 9.2,
  },
  raider: {
    id: 'raider',
    title: 'Goblin Perampok',
    badge: 'Petarung',
    hpMult: 1.25,
    atkMult: 1.15,
    expMult: 1.25,
    scale: 1.12,
    speed: 3.65,
    slamCooldown: 7.8,
    aggroRange: 10.0,
  },
  elite: {
    id: 'elite',
    title: 'Goblin Gada Elite',
    badge: 'Elite',
    hpMult: 1.60,
    atkMult: 1.32,
    expMult: 1.65,
    scale: 1.24,
    speed: 3.85,
    slamCooldown: 6.2,
    aggroRange: 10.8,
  },
  boss: {
    id: 'boss',
    title: 'Goblin Chief',
    badge: '👑 BOSS',
    hpMult: 47.0,
    atkMult: 1.55,
    expMult: 2.60,
    scale: 4.5,
    speed: 3.70,
    slamCooldown: 5.2,
    aggroRange: 16.0,
  },
};

export function calcExpToNext(level) {
  const lv = Math.max(1, Math.floor(level));
  return Math.round(100 * Math.pow(lv, 1.45));
}

export function calcPlayerMaxHp(level) {
  const lv = Math.max(1, Math.floor(level));
  return 100 + (lv - 1) * 20;
}

export function calcPlayerMaxMp(level) {
  const lv = Math.max(1, Math.floor(level));
  return 60 + (lv - 1) * 10;
}

export const SKILL_MP_COST = 20;

export function calcPlayerAtkMult(level) {
  const lv = Math.max(1, Math.floor(level));
  return 1 + (lv - 1) * 0.12;
}

export function calcEnemyStats(level = 1, tierId = 'scout') {
  const lv = Math.max(1, Math.floor(level));
  const tier = ENEMY_TIERS[tierId] || ENEMY_TIERS.scout;
  const maxHp = Math.round((55 + lv * 22 + lv * lv * 3.5) * tier.hpMult);
  const atk = Math.round((8 + lv * 2.6) * tier.atkMult);
  const slamAtk = Math.round(atk * 1.65);
  const expReward = Math.round((26 + lv * 14 + lv * lv * 2.2) * tier.expMult);
  const scoreReward = Math.round((30 + lv * 15) * tier.expMult);
  return {
    level: lv,
    tier: tier.id,
    title: tier.title,
    badge: tier.badge,
    maxHp,
    atk,
    slamAtk,
    expReward,
    scoreReward,
    scale: tier.scale,
    speed: tier.speed,
    slamCooldown: tier.slamCooldown,
    aggroRange: tier.aggroRange,
  };
}

export class PlayerProgression {
  constructor() {
    this.level = 1;
    this.exp = 0;
    this.expToNext = calcExpToNext(1);
    this.maxHp = calcPlayerMaxHp(1);
    this.hp = this.maxHp;
    this.maxMp = calcPlayerMaxMp(1);
    this.mp = this.maxMp;
    this.skillPoints = 0;
    this.kills = 0;
    this.invulnTimer = 0;
    this.outOfCombatTimer = 0;
    this.isDown = false;
    this.respawnTimer = 0;
  }

  getAtkMult() {
    return calcPlayerAtkMult(this.level);
  }

  computeWeaponDamage(weaponId, isFinisher = false, rng = Math.random, skillDamageMult = 1.0, forceCrit = false) {
    const spec = WEAPON_DAMAGE[weaponId] || WEAPON_DAMAGE.none;
    const base = isFinisher ? spec.finisher : spec.base;
    const isCrit = forceCrit || rng() < spec.critChance;
    const variance = 0.92 + rng() * 0.16;
    const scaled = base * this.getAtkMult() * skillDamageMult * (isCrit ? spec.critMult : 1.0) * variance;
    return {
      damage: Math.max(1, Math.round(scaled)),
      isCrit,
      stagger: spec.stagger * (isFinisher ? 1.35 : 1.0),
    };
  }

  takeDamage(rawAmount, ignoreInvuln = false) {
    if (this.isDown) return { applied: 0, died: false, blocked: true };
    if (!ignoreInvuln && this.invulnTimer > 0) {
      return { applied: 0, died: false, blocked: true };
    }
    const dmg = Math.max(1, Math.round(rawAmount));
    this.hp = Math.max(0, this.hp - dmg);
    this.invulnTimer = 0.65;
    this.outOfCombatTimer = 0;

    if (this.hp <= 0) {
      this.isDown = true;
      this.respawnTimer = 3.2;
      return { applied: dmg, died: true, blocked: false };
    }
    return { applied: dmg, died: false, blocked: false };
  }

  heal(amount) {
    if (this.isDown) return 0;
    const before = this.hp;
    this.hp = Math.min(this.maxHp, this.hp + Math.max(0, Math.round(amount)));
    return this.hp - before;
  }

  restoreMp(amount) {
    if (this.isDown) return 0;
    const before = this.mp;
    this.mp = Math.min(this.maxMp, this.mp + Math.max(0, Math.round(amount)));
    return this.mp - before;
  }

  spendMp(amount) {
    const cost = Math.max(0, Math.round(amount));
    if (this.mp < cost) return { ok: false, missing: cost - Math.floor(this.mp) };
    this.mp = Math.max(0, this.mp - cost);
    this.outOfCombatTimer = 0;
    return { ok: true, remaining: this.mp };
  }

  fullRestore() {
    this.isDown = false;
    this.respawnTimer = 0;
    this.invulnTimer = 1.2;
    this.outOfCombatTimer = 0;
    this.hp = this.maxHp;
    this.mp = this.maxMp;
  }

  gainExp(amount) {
    const gained = Math.max(0, Math.round(amount));
    this.exp += gained;
    let levelsGained = 0;
    while (this.exp >= this.expToNext) {
      this.exp -= this.expToNext;
      this.level += 1;
      levelsGained += 1;
      this.skillPoints += 1;
      this.expToNext = calcExpToNext(this.level);
      this.maxHp = calcPlayerMaxHp(this.level);
      this.hp = this.maxHp; // Full heal on Level Up!
      this.maxMp = calcPlayerMaxMp(this.level);
      this.mp = this.maxMp; // Full MP restore on Level Up!
    }
    return {
      gained,
      leveledUp: levelsGained > 0,
      levelsGained,
      level: this.level,
      skillPoints: this.skillPoints,
      exp: this.exp,
      expToNext: this.expToNext,
      maxHp: this.maxHp,
    };
  }

  update(dt) {
    if (this.invulnTimer > 0) {
      this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    }
    if (this.isDown) {
      this.respawnTimer -= dt;
      if (this.respawnTimer <= 0) {
        this.fullRestore();
        return { respawned: true };
      }
      return { respawned: false };
    }

    // Very slow baseline out-of-combat HP regen (leaves room for future Defense Skill Tree!)
    this.outOfCombatTimer += dt;
    if (this.outOfCombatTimer >= 15.0 && this.hp < this.maxHp) {
      this.hp = Math.min(this.maxHp, this.hp + 0.6 * dt);
    }
    if (this.outOfCombatTimer >= 5.0 && this.mp < this.maxMp) {
      this.mp = Math.min(this.maxMp, this.mp + 2.2 * dt);
    }
    return { respawned: false };
  }
}
