import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { StikmanCharacter, disposeCharacterAssetCache } from './character.js';
import { StikmanWorld } from './world.js';
import { SavanaWorld } from './savanaWorld.js';
import { renderSavanaMaps, getSavanaLandmarks, canvasToWorldCoord } from './savanaMap.js';
import { HouseInteriorScene } from './houseInterior.js';
import { MultiplayerClient } from './multiplayer.js';
import { InventorySystem, WEAPON_META, AMMO_META, POTION_META } from './inventory.js';
import { PlayerProgression, SKILL_MP_COST } from './rpg.js';
import { SkillTreeSystem, SKILL_BRANCHES, SKILL_DEFS } from './skillTree.js';
import { GoblinEnemyManager, SAVANA_GOBLIN_ZONES, SAVANA_SLIME_ZONES } from './enemies.js';
import { HorseMount } from './horse.js';
import { sfx } from './audio.js';
import {
  buildSavePayload,
  saveToLocalStorage,
  loadFromLocalStorage,
  clearLocalSave,
  applyLoadedState,
} from './saveSystem.js';

// ============================================================================
// 1. RENDERER, SCENE, LIGHTING & ENVIRONMENT
// ============================================================================
const container = document.getElementById('game-container');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
const isCompactScreen = window.innerWidth < 900;
renderer.setPixelRatio(Math.min(window.devicePixelRatio, isCompactScreen ? 1.5 : 1.75));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.outputColorSpace = THREE.SRGBColorSpace;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xbde5ff, 0.0085);

// Studio/sky PMREM reflection so gold badges, visor & metallic trim gleam crisply!
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.65;

const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.1, 260);

// Warm sunlit directional light + cool sky hemisphere fill
const hemi = new THREE.HemisphereLight(0xdbeafe, 0x4d7c0f, 1.05);
scene.add(hemi);

const sun = new THREE.DirectionalLight(0xfffbeb, 2.25);
sun.position.set(16, 28, 14);
sun.castShadow = true;
sun.shadow.mapSize.set(isCompactScreen ? 1024 : 2048, isCompactScreen ? 1024 : 2048);
sun.shadow.camera.near = 2;
sun.shadow.camera.far = 75;
const sd = 26;
sun.shadow.camera.left = -sd;
sun.shadow.camera.right = sd;
sun.shadow.camera.top = sd;
sun.shadow.camera.bottom = -sd;
sun.shadow.bias = -0.0005;
scene.add(sun);
scene.add(sun.target);

// Build Stikman Island 3D world (managed cleanly by SceneManager: 'island' <-> 'house_heru' <-> 'savana')
let world = new StikmanWorld(scene);
let savana = null;
let interior = null;
let currentScene = 'island';
let sceneTransitioning = false;
let transitionWalkTarget = null;
let savanaPortalCooldown = 0;
let currentSavanaBiomeId = '';
let lastWeaponBeforeHouse = 'none';
let autoSaveTimer = 0;
let isResettingSave = false;
let hasRestoredSave = false;
const getOutdoorEnv = () => (currentScene === 'savana' ? savana : world);
const isCombatScene = () => currentScene === 'island' || currentScene === 'savana';

function persistSave() {
  if (isResettingSave || sceneTransitioning || !activeChar || !hasRestoredSave) return;
  const payload = buildSavePayload({
    charId: activeChar.id,
    currentWeapon,
    lastWeaponBeforeHouse,
    sceneName: currentScene,
    pos: activeChar.root.position,
    yaw: activeChar.facingAngle,
    stats,
    rpg,
    inventory,
    skillTree,
  });
  saveToLocalStorage(payload);
}

// ============================================================================
// 2. GAME STATE & DOM HOOKS
// ============================================================================
const ui = {
  loadingScreen: document.getElementById('loading-screen'),
  loadingStatus: document.getElementById('loading-status'),
  loaderBar: document.getElementById('loader-bar'),
  mpBadge: document.getElementById('mp-badge'),
  fpsBadge: document.getElementById('fps-badge'),
  chatLog: document.getElementById('chat-log'),
  chatForm: document.getElementById('chat-form'),
  chatInput: document.getElementById('chat-input'),
  statScore: document.getElementById('stat-score'),
  statKills: document.getElementById('stat-kills'),
  statWood: document.getElementById('stat-wood'),
  statCrop: document.getElementById('stat-crop'),
  statTargets: document.getElementById('stat-targets'),
  playerLvBadge: document.getElementById('player-lv-badge'),
  playerCharName: document.getElementById('player-char-name'),
  playerCharDot: document.getElementById('player-char-dot'),
  charNameToggle: document.getElementById('char-name-toggle'),
  playerAtkBadge: document.getElementById('player-atk-badge'),
  playerHpFill: document.getElementById('player-hp-fill'),
  playerHpText: document.getElementById('player-hp-text'),
  playerMpFill: document.getElementById('player-mp-fill'),
  playerMpText: document.getElementById('player-mp-text'),
  playerExpFill: document.getElementById('player-exp-fill'),
  playerExpText: document.getElementById('player-exp-text'),
  btnPotionHp: document.getElementById('btn-potion-hp'),
  btnPotionMp: document.getElementById('btn-potion-mp'),
  potHpCount: document.getElementById('pot-hp-count'),
  potMpCount: document.getElementById('pot-mp-count'),
  invPotionsGrid: document.getElementById('inv-potions-grid'),
  invSlotGrid: document.getElementById('inv-slot-grid'),
  invSlotSummary: document.getElementById('inv-slot-summary'),
  invQuickbar: document.getElementById('inv-quickbar'),
  invInspectPanel: document.getElementById('inv-inspect-panel'),
  invSearchInput: document.getElementById('inv-search-input'),
  btnInvSort: document.getElementById('btn-inv-sort'),
  invStatHp: document.getElementById('inv-stat-hp'),
  invStatMp: document.getElementById('inv-stat-mp'),
  invStatSlots: document.getElementById('inv-stat-slots'),
  invWeaponsCount: document.getElementById('inv-weapons-count'),
  invPotionsCount: document.getElementById('inv-potions-count'),
  invTabs: document.getElementById('inv-tabs'),
  btnSpPill: document.getElementById('btn-sp-pill'),
  btnQuickHeal: document.getElementById('btn-quick-heal'),
  btnSkillTree: document.getElementById('btn-skill-tree'),
  spCountBadge: document.getElementById('sp-count-badge'),
  skillModal: document.getElementById('skill-modal'),
  btnCloseSkill: document.getElementById('btn-close-skill'),
  btnResetSkills: document.getElementById('btn-reset-skills'),
  skillModalSp: document.getElementById('skill-modal-sp'),
  skillBranchesGrid: document.getElementById('skill-branches-grid'),
  worldOverlay: document.getElementById('world-overlay'),
  damageVignette: document.getElementById('damage-vignette'),
  activeAnimName: document.getElementById('active-anim-name'),
  sceneBadge: document.getElementById('scene-badge'),
  sceneFade: document.getElementById('scene-fade'),
  sceneFadeLabel: document.getElementById('scene-fade-label'),
  weaponBadge: document.getElementById('weapon-badge'),
  gpuMemText: document.getElementById('gpu-mem-text'),
  btnHeru: document.getElementById('btn-char-heru'),
  btnIqbal: document.getElementById('btn-char-iqbal'),
  btnInventory: document.getElementById('btn-inventory'),
  invCountBadge: document.getElementById('inv-count-badge'),
  invModal: document.getElementById('inventory-modal'),
  btnCloseInv: document.getElementById('btn-close-inv'),
  invWeaponsGrid: document.getElementById('inv-weapons-grid'),
  invItemsGrid: document.getElementById('inv-items-grid'),
  weaponSlotRow: document.getElementById('weapon-slot-row'),
  btnSpawnClone: document.getElementById('btn-spawn-clone'),
  btnSound: document.getElementById('btn-sound'),
  btnCamReset: document.getElementById('btn-camera-reset'),
  btnAnimDrawer: document.getElementById('btn-anim-drawer'),
  btnCloseDrawer: document.getElementById('btn-close-drawer'),
  animDrawer: document.getElementById('anim-drawer'),
  animGrid: document.getElementById('anim-grid'),
  btnHelp: document.getElementById('btn-help'),
  btnCloseHelp: document.getElementById('btn-close-help'),
  helpModal: document.getElementById('help-modal'),
  btnMap: document.getElementById('btn-map'),
  btnSummonHorse: document.getElementById('btn-summon-horse'),
  savanaMinimap: document.getElementById('savana-minimap'),
  savanaMinimapCanvas: document.getElementById('savana-minimap-canvas'),
  minimapBiomeLabel: document.getElementById('minimap-biome-label'),
  savanaMapModal: document.getElementById('savana-map-modal'),
  btnCloseMap: document.getElementById('btn-close-map'),
  savanaFullmapCanvas: document.getElementById('savana-fullmap-canvas'),
  mapCoordText: document.getElementById('map-coord-text'),
  mapFastTravel: document.getElementById('map-fast-travel'),
  btnEmoteToggle: document.getElementById('btn-emote-toggle'),
  emotePopover: document.getElementById('emote-popover'),
  btnResetSave: document.getElementById('btn-reset-save'),
  crosshair: document.getElementById('crosshair'),
  interactPrompt: document.getElementById('interact-prompt'),
  interactText: document.getElementById('interact-text'),
  toastContainer: document.getElementById('toast-container'),
};

const inventory = new InventorySystem();
const rpg = new PlayerProgression();
const skillTree = new SkillTreeSystem();
// Safe-zone switch: Pekarangan Rumah Heru stays peaceful (no Goblins spawned here during starter phase!)
const ENABLE_HOME_YARD_GOBLINS = false;
let enemyManager = null;
let playerHorse = null;
let slimeSlowTimer = 0;
let waterToastCooldown = 0;
let vignetteTimer = null;
const stats = { score: 0, wood: 0, crop: 0, targets: 0 };

let _lastRpgSig = '';
function syncRpgUI(force = false) {
  if (!ui.playerHpFill) return;
  const hpCur = Math.ceil(rpg.hp);
  const mpCur = Math.floor(rpg.mp);
  const hpPotTotal = inventory.getTotalPotions('hp');
  const mpPotTotal = inventory.getTotalPotions('mp');
  const canEat = !rpg.isDown && rpg.hp < rpg.maxHp - 0.5 && inventory.materials.crop > 0;
  const sig = `${rpg.level}|${hpCur}|${rpg.maxHp}|${mpCur}|${rpg.maxMp}|${rpg.exp}|${rpg.expToNext}|${rpg.kills}|${rpg.skillPoints}|${hpPotTotal}|${mpPotTotal}|${canEat ? 1 : 0}`;
  if (!force && sig === _lastRpgSig) return;
  _lastRpgSig = sig;

  const hpPct = Math.max(0, Math.min(100, (rpg.hp / Math.max(1, rpg.maxHp)) * 100));
  const mpPct = Math.max(0, Math.min(100, (rpg.mp / Math.max(1, rpg.maxMp)) * 100));
  const expPct = Math.max(0, Math.min(100, (rpg.exp / Math.max(1, rpg.expToNext)) * 100));

  if (ui.playerLvBadge) ui.playerLvBadge.textContent = `Lv. ${rpg.level}`;
  if (ui.playerAtkBadge) ui.playerAtkBadge.textContent = `⚔️ ${Math.round(rpg.getAtkMult() * 100)}%`;
  ui.playerHpFill.style.width = `${hpPct.toFixed(1)}%`;
  ui.playerHpFill.classList.toggle('low', hpPct <= 28);
  ui.playerHpFill.classList.toggle('mid', hpPct > 28 && hpPct <= 58);
  ui.playerHpText.textContent = `${hpCur}/${rpg.maxHp}`;
  if (ui.playerMpFill) ui.playerMpFill.style.width = `${mpPct.toFixed(1)}%`;
  if (ui.playerMpText) ui.playerMpText.textContent = `${mpCur}/${rpg.maxMp}`;
  if (ui.potHpCount) ui.potHpCount.textContent = String(hpPotTotal);
  if (ui.potMpCount) ui.potMpCount.textContent = String(mpPotTotal);
  if (ui.btnPotionHp) ui.btnPotionHp.classList.toggle('empty', hpPotTotal <= 0);
  if (ui.btnPotionMp) ui.btnPotionMp.classList.toggle('empty', mpPotTotal <= 0);
  ui.playerExpFill.style.width = `${expPct.toFixed(1)}%`;
  ui.playerExpText.textContent = `${rpg.exp}/${rpg.expToNext}`;
  if (ui.statKills) ui.statKills.textContent = String(rpg.kills);
  if (ui.btnSpPill) {
    ui.btnSpPill.textContent = `✨ ${rpg.skillPoints} SP`;
    ui.btnSpPill.classList.toggle('hidden', rpg.skillPoints <= 0);
  }
  if (ui.spCountBadge) {
    ui.spCountBadge.textContent = String(rpg.skillPoints);
    ui.spCountBadge.classList.toggle('hidden', rpg.skillPoints <= 0);
  }
  if (ui.btnQuickHeal) {
    ui.btnQuickHeal.classList.toggle('hidden', !canEat);
  }
}

function getSkillDamageMult(weaponId) {
  const mods = skillTree.getModifiers();
  if (weaponId === 'sword') return mods.swordDamageMult;
  if (weaponId === 'shotgun') return mods.shotgunDamageMult;
  if (weaponId === 'pistol' || weaponId === 'ak43' || weaponId === 'bow') return mods.rangedDamageMult;
  return 1.0;
}

function renderSkillTreeModal() {
  if (!ui.skillBranchesGrid) return;
  if (ui.skillModalSp) ui.skillModalSp.textContent = `✨ ${rpg.skillPoints} Skill Point`;
  if (ui.btnResetSkills) ui.btnResetSkills.disabled = skillTree.spentPoints <= 0;

  ui.skillBranchesGrid.innerHTML = '';
  for (const branch of SKILL_BRANCHES) {
    const col = document.createElement('div');
    col.className = 'skill-branch-col';

    const head = document.createElement('div');
    head.className = 'skill-branch-head';
    head.style.color = branch.accent;
    head.innerHTML = `<span>${branch.icon}</span><span>${branch.name}</span>`;
    col.appendChild(head);

    const branchSkills = skillTree.getBranchSkills(branch.id);
    const tier1 = branchSkills.filter((s) => s.tier === 1);
    const tier2 = branchSkills.filter((s) => s.tier === 2);
    const tier3 = branchSkills.filter((s) => s.tier === 3);

    const buildNode = (def) => {
      const lv = skillTree.getLevel(def.id);
      const check = skillTree.canUpgrade(def.id, rpg.skillPoints);
      const unlockedReq = skillTree.meetsRequirements(def.id);
      const isMax = lv >= def.maxLevel;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `skill-node${def.isActiveSkill ? ' ultimate' : ''}${isMax ? ' maxed' : check.ok ? ' can-buy' : lv > 0 ? ' active-lv' : !unlockedReq ? ' locked' : ''}`;

      const dotsHtml = Array.from({ length: def.maxLevel }, (_, i) =>
        `<span class="sn-dot${i < lv ? ' filled' : ''}"></span>`
      ).join('');

      let costLabel = '1 SP';
      let costCls = '';
      if (isMax) { costLabel = 'MAX'; costCls = 'maxed'; }
      else if (!unlockedReq) { costLabel = '🔒 Terkunci'; costCls = 'locked'; }
      else if (rpg.skillPoints < 1) { costLabel = 'Butuh 1 SP'; costCls = 'locked'; }

      btn.innerHTML = `
        <div class="sn-top">
          <span class="sn-ico">${def.icon}</span>
          <div class="sn-dots">${dotsHtml}</div>
        </div>
        <div class="sn-name">${def.name} <span style="opacity:0.7;font-weight:600">(${lv}/${def.maxLevel})</span></div>
        <div class="sn-desc">${def.desc(lv)}</div>
        <div class="sn-foot">
          <span class="sn-stat">${def.statSummary(lv)}</span>
          <span class="sn-cost ${costCls}">${costLabel}</span>
        </div>
      `;

      btn.addEventListener('click', () => {
        const res = skillTree.upgrade(def.id, rpg.skillPoints);
        if (!res.ok) {
          if (res.reason === 'no_points') showToast('✨ Belum ada Skill Point! Kalahkan Goblin untuk naik level (+1 SP)', 'hot');
          else if (res.reason === 'locked') showToast('🔒 Buka skill cabang sebelumnya terlebih dahulu!', 'hot');
          else if (res.reason === 'maxed') showToast('✅ Skill ini sudah level maksimal!');
          return;
        }
        rpg.skillPoints -= 1;
        inventory.applySkillBonuses(skillTree.getModifiers(), { grantBonusDelta: true });
        sfx.skillUnlock();
        syncRpgUI(true);
        renderInventoryUI();
        renderSkillTreeModal();
        showToast(`${def.icon} ${def.name} naik ke Lv.${res.newLevel}!`, 'gold');
      });
      return btn;
    };

    const row1 = document.createElement('div');
    row1.className = 'skill-tier-row';
    tier1.forEach((s) => row1.appendChild(buildNode(s)));
    col.appendChild(row1);

    const conn1 = document.createElement('div');
    const t2Lit = tier2.some((s) => skillTree.meetsRequirements(s.id));
    conn1.className = `skill-tier-connector${t2Lit ? ' lit' : ''}`;
    conn1.textContent = '▼';
    col.appendChild(conn1);

    const row2 = document.createElement('div');
    row2.className = 'skill-tier-row single';
    tier2.forEach((s) => row2.appendChild(buildNode(s)));
    col.appendChild(row2);

    const conn2 = document.createElement('div');
    const t3Lit = tier3.some((s) => skillTree.meetsRequirements(s.id));
    conn2.className = `skill-tier-connector${t3Lit ? ' lit' : ''}`;
    conn2.textContent = '▼ SKILL AKTIF [X] ▼';
    col.appendChild(conn2);

    const row3 = document.createElement('div');
    row3.className = 'skill-tier-row single';
    tier3.forEach((s) => row3.appendChild(buildNode(s)));
    col.appendChild(row3);

    ui.skillBranchesGrid.appendChild(col);
  }
}

function toggleSkillModal(forceState) {
  if (!ui.skillModal) return;
  const willOpen = typeof forceState === 'boolean'
    ? forceState
    : ui.skillModal.classList.contains('hidden');
  if (willOpen && ui.invModal) ui.invModal.classList.add('hidden');
  ui.skillModal.classList.toggle('hidden', !willOpen);
  if (willOpen) renderSkillTreeModal();
}

function syncStatsUI() {
  stats.wood = inventory.materials.wood;
  stats.crop = inventory.materials.crop;
  if (ui.statScore) ui.statScore.textContent = stats.score;
  if (ui.statWood) ui.statWood.textContent = stats.wood;
  if (ui.statCrop) ui.statCrop.textContent = stats.crop;
  if (ui.statTargets) ui.statTargets.textContent = stats.targets;
  syncRpgUI();
}

let mapDrawTimer = 0;

function syncSavanaMapVisibility() {
  const inSavana = currentScene === 'savana' && !!savana;
  if (ui.btnMap) ui.btnMap.classList.toggle('hidden', !inSavana);
  if (ui.savanaMinimap) ui.savanaMinimap.classList.toggle('hidden', !inSavana);
  if (!inSavana && ui.savanaMapModal) ui.savanaMapModal.classList.add('hidden');
}

function renderMapFastTravel() {
  if (!ui.mapFastTravel || !savana) return;
  ui.mapFastTravel.innerHTML = '';
  const landmarks = getSavanaLandmarks(savana.meta, savana.returnGate?.pos);
  for (const lm of landmarks) {
    const btn = document.createElement('button');
    btn.className = 'map-ft-btn';
    btn.textContent = `${lm.icon} ${lm.name}`;
    btn.addEventListener('click', () => {
      if (!savana || !activeChar) return;
      const y = savana.getGroundHeight(lm.x, lm.z).y;
      activeChar.root.position.set(lm.x, y, lm.z);
      camState.targetPos.set(lm.x, y + 1.0, lm.z);
      savanaPortalCooldown = 2.0;
      toggleSavanaMapModal(false);
      sfx.wave();
      showToast(`📍 Pindah ke ${lm.icon} ${lm.name}`, 'good');
    });
    ui.mapFastTravel.appendChild(btn);
  }
}

function toggleSavanaMapModal(force) {
  if (!ui.savanaMapModal || currentScene !== 'savana' || !savana) return;
  const open = typeof force === 'boolean' ? force : ui.savanaMapModal.classList.contains('hidden');
  ui.savanaMapModal.classList.toggle('hidden', !open);
  if (open) {
    renderMapFastTravel();
    refreshSavanaMaps(true);
  }
}

function refreshSavanaMaps(forceFull = false) {
  if (currentScene !== 'savana' || !savana || !activeChar) return;
  const isFullOpen = forceFull || (ui.savanaMapModal && !ui.savanaMapModal.classList.contains('hidden'));
  renderSavanaMaps({
    miniCanvas: ui.savanaMinimapCanvas,
    fullCanvas: ui.savanaFullmapCanvas,
    isFullOpen,
    meta: savana.meta,
    playerPos: activeChar.root.position,
    playerYaw: activeChar.facingAngle,
    returnGatePos: savana.returnGate?.pos,
    enemies: enemyManager ? enemyManager.getLivingEnemies() : [],
    pickups: savana.pickups || [],
  });
  if (isFullOpen && ui.mapCoordText) {
    const p = activeChar.root.position;
    const hoverStr = mapHoverCoord ? ` • Kursor: X ${mapHoverCoord.x}, Z ${mapHoverCoord.z}` : '';
    ui.mapCoordText.textContent = `Posisi: X ${Math.round(p.x)}, Y ${Math.round(p.y)}, Z ${Math.round(p.z)}${hoverStr}`;
  }
}

const _projTmp = new THREE.Vector3();
function spawnFloatingText(worldPos, text, cls = '') {
  if (!ui.worldOverlay || !worldPos) return;
  _projTmp.copy(worldPos).project(camera);
  if (_projTmp.z > 1.0) return;
  const sx = (_projTmp.x * 0.5 + 0.5) * window.innerWidth + (Math.random() - 0.5) * 26;
  const sy = (-_projTmp.y * 0.5 + 0.5) * window.innerHeight;
  const el = document.createElement('div');
  el.className = `dmg-float ${cls}`;
  el.textContent = text;
  el.style.left = `${sx.toFixed(1)}px`;
  el.style.top = `${sy.toFixed(1)}px`;
  ui.worldOverlay.appendChild(el);
  setTimeout(() => el.remove(), cls.includes('lvlup') ? 1550 : 980);
}

function flashDamageVignette() {
  if (!ui.damageVignette) return;
  ui.damageVignette.classList.add('flash');
  if (vignetteTimer) clearTimeout(vignetteTimer);
  vignetteTimer = setTimeout(() => ui.damageVignette.classList.remove('flash'), 240);
}

function usePotionById(potionId) {
  if (rpg.isDown) return;
  const meta = POTION_META[potionId];
  if (!meta) return;
  if (meta.kind === 'hp' && rpg.hp >= rpg.maxHp - 0.5) {
    showToast('💚 HP sudah penuh!');
    return;
  }
  if (meta.kind === 'mp' && rpg.mp >= rpg.maxMp - 0.5) {
    showToast('💙 MP sudah penuh!');
    return;
  }
  const res = inventory.usePotion(potionId);
  if (!res.ok) {
    showToast(`${meta.icon} ${meta.name} habis!`, 'hot');
    return;
  }
  const envFx = getOutdoorEnv();
  if (meta.kind === 'hp') {
    const gained = rpg.heal(meta.amount);
    sfx.heal();
    if (activeChar) {
      spawnFloatingText(activeChar.root.position.clone().add(new THREE.Vector3(0, 1.35, 0)), `+${gained} HP`, 'heal');
      if (envFx) envFx.spawnParticles(activeChar.root.position.clone().add(new THREE.Vector3(0, 0.7, 0)), 0x4ade80, 14, 3.2, 0.08);
    }
    showToast(`🧪 ${meta.name}! Pulih +${gained} HP (sisa ${res.remaining})`, 'good');
  } else {
    const gained = rpg.restoreMp(meta.amount);
    sfx.skillUnlock();
    if (activeChar) {
      spawnFloatingText(activeChar.root.position.clone().add(new THREE.Vector3(0, 1.35, 0)), `+${gained} MP`, 'exp');
      if (envFx) envFx.spawnParticles(activeChar.root.position.clone().add(new THREE.Vector3(0, 0.7, 0)), 0x38bdf8, 14, 3.2, 0.08);
    }
    showToast(`💧 ${meta.name}! Pulih +${gained} MP (sisa ${res.remaining})`, 'good');
  }
  syncRpgUI(true);
  renderInventoryUI();
  persistSave();
}

function useQuickPotion(kind) {
  if (rpg.isDown) return;
  const best = inventory.getBestAvailablePotion(kind);
  if (best) {
    usePotionById(best.id);
    return;
  }
  if (kind === 'hp' && inventory.materials.crop > 0) {
    useCropHeal();
    return;
  }
  showToast(
    kind === 'hp'
      ? '🧪 HP Potion habis! Kalahkan Goblin/Slime untuk drop potion.'
      : '💧 MP Potion habis! Kalahkan Goblin/Slime untuk drop potion.',
    'hot'
  );
}

function useCropHeal() {
  if (rpg.isDown) return;
  if (rpg.hp >= rpg.maxHp - 0.5) {
    showToast('💚 HP sudah penuh!');
    return;
  }
  if (inventory.materials.crop < 1) {
    showToast('🌾 Belum punya Hasil Panen! Panen gandum/berry dulu (tekan E)', 'hot');
    return;
  }
  inventory.materials.crop -= 1;
  const healed = rpg.heal(35);
  sfx.heal();
  if (activeChar) {
    spawnFloatingText(activeChar.root.position.clone().add(new THREE.Vector3(0, 1.35, 0)), `+${healed} HP`, 'heal');
    if (world) world.spawnParticles(activeChar.root.position.clone().add(new THREE.Vector3(0, 0.7, 0)), 0x4ade80, 14, 3.2, 0.08);
  }
  syncStatsUI();
  renderInventoryUI();
  showToast(`🌾 Makan hasil panen! Pulih +${healed} HP`, 'good');
}

function handleEnemyDamage(enemy, weaponId, isFinisher, hitWorldPos, knockDir, extraMult = 1.0, forceCrit = false) {
  if (!enemyManager || !enemy || !enemy.alive) return;
  const skillMult = getSkillDamageMult(weaponId) * extraMult;
  const { damage, isCrit, stagger } = rpg.computeWeaponDamage(weaponId, isFinisher, Math.random, skillMult, forceCrit);
  const res = enemyManager.hitEnemy(enemy, damage, knockDir, isCrit, stagger * (extraMult > 1.2 ? 1.5 : 1.0));
  if (!res) return;

  const fxPos = hitWorldPos || enemyManager.getHitCenter(enemy);
  const envFx = getOutdoorEnv();
  if (envFx) {
    envFx.spawnParticles(fxPos, isCrit ? 0xfde047 : 0xf97316, isCrit ? 16 : 9, isCrit ? 4.8 : 3.5, 0.085);
  }
  spawnFloatingText(
    enemy.root.position.clone().add(new THREE.Vector3(0, 1.05 * enemy.scale, 0)),
    isCrit ? `-${res.damage} CRIT!` : `-${res.damage}`,
    isCrit ? 'crit' : ''
  );

  if (res.killed) {
    rpg.kills += 1;
    sfx.goblinDeath();
    combat.camShake = Math.max(combat.camShake, 0.11);
    const expRes = rpg.gainExp(res.expReward);
    stats.score += res.scoreReward;

    setTimeout(() => {
      spawnFloatingText(
        enemy.root.position.clone().add(new THREE.Vector3(0, 1.25 * enemy.scale, 0)),
        `+${res.expReward} EXP`,
        'exp'
      );
    }, 120);

    let lootMsg = '';
    if (res.dropLoot) {
      const parts = [];
      if (res.dropLoot.ammoKey) {
        const aRes = inventory.pickupAmmo(res.dropLoot.ammoKey, res.dropLoot.amount);
        if (aRes.ok) {
          parts.push(`+${aRes.added} Peluru ${res.dropLoot.ammoKey.toUpperCase()}`);
          syncBowArrowVisuals();
        }
      }
      if (res.dropLoot.potionId) {
        const pRes = inventory.addPotion(res.dropLoot.potionId, res.dropLoot.amount || 1);
        if (pRes.ok) parts.push(`${pRes.meta.icon} +${pRes.added} ${pRes.meta.name}`);
      }
      if (Array.isArray(res.dropLoot.potions)) {
        for (const pd of res.dropLoot.potions) {
          const pRes = inventory.addPotion(pd.id, pd.amount || 1);
          if (pRes.ok) parts.push(`${pRes.meta.icon} +${pRes.added} ${pRes.meta.name}`);
        }
      }
      if (res.dropLoot.material === 'wood') {
        inventory.materials.wood += res.dropLoot.amount;
        parts.push(res.dropLoot.label);
      }
      if (parts.length > 0) lootMsg = ` • Loot: ${parts.join(', ')}`;
      syncRpgUI(true);
      renderInventoryUI();
    }

    showToast(`👹 ${enemy.title} (Lv.${enemy.level}) kalah! +${res.expReward} EXP${lootMsg}`, 'gold');

    if (expRes.leveledUp) {
      sfx.levelUp();
      if (activeChar) {
        spawnFloatingText(
          activeChar.root.position.clone().add(new THREE.Vector3(0, 1.55, 0)),
          `⭐ LEVEL UP! Lv.${expRes.level}`,
          'lvlup'
        );
        const envLvl = getOutdoorEnv();
        if (envLvl) {
          envLvl.spawnParticles(activeChar.root.position.clone().add(new THREE.Vector3(0, 0.8, 0)), 0xfde047, 26, 5.2, 0.11, 5.5);
        }
      }
      showToast(`⭐ LEVEL UP! Lv.${expRes.level} (+${expRes.levelsGained} Skill Point ✨ • Tekan K untuk buka Skill Tree!)`, 'gold');
      if (ui.skillModal && !ui.skillModal.classList.contains('hidden')) renderSkillTreeModal();
    }
    syncStatsUI();
  } else {
    sfx.goblinHit();
  }
}

function handlePlayerTakeDamage(attacker, rawDmg, isSlam = false, sourcePos = null) {
  if (!activeChar || activeChar.inVehicle || sceneTransitioning) return;
  const res = rpg.takeDamage(rawDmg);
  if (res.blocked) return;

  sfx.playerHurt();
  flashDamageVignette();
  combat.camShake = Math.max(combat.camShake, isSlam ? 0.24 : 0.12);
  spawnFloatingText(
    activeChar.root.position.clone().add(new THREE.Vector3(0, 1.32, 0)),
    isSlam ? `-${res.applied} SLAM!` : `-${res.applied}`,
    'hurt'
  );

  // Subtle knockback away from Goblin impact point
  if (sourcePos) {
    const push = activeChar.root.position.clone().sub(sourcePos);
    push.y = 0;
    if (push.lengthSq() > 0.001) {
      push.normalize();
      activeChar.root.position.addScaledVector(push, isSlam ? 0.85 : 0.35);
    }
  }

  if (res.died) {
    resetCombatState();
    manualPreviewLock = false;
    activeChar.isDead = true;
    activeChar.setProp('none');
    sfx.death();
    activeChar.play('Death', { loop: false, forceRestart: true, clampWhenFinished: true });
    showToast(`💀 Kamu tumbang terkena ${isSlam ? 'Jump-Slam' : 'gada'} ${attacker.title}! Bangkit di plaza dalam 3 detik...`, 'hot');
  } else if (!combat.active && activeChar.onGround) {
    activeChar.play('Hit', {
      loop: false,
      forceRestart: true,
      fade: 0.06,
      onComplete: () => {
        if (!activeChar.isDead) activeChar.play('Idle', { fade: 0.1 });
      },
    });
  }
  syncRpgUI();
}

function mountIslandEnemies() {
  if (!ENABLE_HOME_YARD_GOBLINS) return;
  if (enemyManager) enemyManager.dispose();
  enemyManager = new GoblinEnemyManager(scene, ui.worldOverlay);
  enemyManager.init(rpg.level, world).catch((err) => console.warn('Gagal memuat Goblin AI:', err));
}

function mountSavanaEnemies() {
  if (enemyManager) enemyManager.dispose();
  if (!savana) return;
  enemyManager = new GoblinEnemyManager(scene, ui.worldOverlay, {
    spawnZones: [...SAVANA_GOBLIN_ZONES, ...SAVANA_SLIME_ZONES],
    isSavana: true,
    maxBound: 590,
    leashRange: 28,
    aggroBonus: 4,
  });
  enemyManager.init(rpg.level, savana).catch((err) => console.warn('Gagal memuat Goblin Savana:', err));
}

function unmountIslandEnemies() {
  if (enemyManager) {
    enemyManager.dispose();
    enemyManager = null;
  }
}
function addScore(pts, msg, tone = 'good') {
  stats.score += pts;
  syncStatsUI();
  if (msg) showToast(msg, tone);
}

function showToast(msg, tone = '') {
  const el = document.createElement('div');
  el.className = `toast ${tone}`;
  el.textContent = msg;
  ui.toastContainer.appendChild(el);
  setTimeout(() => el.remove(), 2500);
}

const WEAPON_LABELS = {
  none: 'Tangan Kosong',
  sword: 'Pedang',
  pistol: 'Pistol',
  shotgun: 'Shotgun',
  ak43: 'AK-43',
  bow: 'Panah',
};

let characters = {};
let clonedNpcs = [];
let activeChar = null;
let companionChar = null;
let mp = null;
let mpOnlineCount = 1;
let currentWeapon = 'none';

function appendChatLine(sender, text) {
  const row = document.createElement('div');
  row.className = 'chat-line';
  const strong = document.createElement('strong');
  strong.textContent = `${sender}: `;
  row.appendChild(strong);
  row.appendChild(document.createTextNode(text));
  ui.chatLog.appendChild(row);
  while (ui.chatLog.children.length > 6) ui.chatLog.removeChild(ui.chatLog.firstChild);
  ui.chatLog.scrollTop = ui.chatLog.scrollHeight;
}

function syncCompanionVisibility() {
  if (!companionChar) return;
  // Hide offline AI companion when inside house or when 2+ real players are online
  companionChar.root.visible = currentScene === 'island' && mpOnlineCount <= 1;
}

const waitMs = (ms) => new Promise((res) => setTimeout(res, ms));

async function enterHouseHeru(instantRestore = false) {
  if (sceneTransitioning || currentScene !== 'island' || !world || !activeChar) return;
  sceneTransitioning = true;
  exitVehicleIfAny();
  manualPreviewLock = false;
  activeChar.isSitting = false;
  activeChar.isSleeping = false;
  activeChar.isDead = false;
  ui.interactPrompt.classList.add('hidden');

  // 1. Swing 3D oak Front_Door open + walk character smoothly into the glowing doorway!
  resetCombatState();
  if (!instantRestore) {
    sfx.doorOpen();
    world.setHouseDoorOpen(true);
    const doorPt = world.house.doorWorldPos.clone();
    activeChar.facingAngle = Math.atan2(
      doorPt.x - activeChar.root.position.x,
      doorPt.z - activeChar.root.position.z
    );
    activeChar.root.rotation.y = activeChar.facingAngle;
    activeChar.play('Walk', { loop: true, fade: 0.1 });
    transitionWalkTarget = doorPt;
    await waitMs(650);

    // 2. Smooth cinematic fade to black
    ui.sceneFadeLabel.textContent = '🏠 Memasuki Rumah Heru...';
    ui.sceneFade.classList.add('active');
    await waitMs(420);
    transitionWalkTarget = null;
  }

  // 3. TRUE VRAM CLEANUP: dispose exterior island, Goblin enemies & cloned exterior NPCs!
  unmountIslandEnemies();
  for (const c of clonedNpcs) c.dispose();
  clonedNpcs = [];
  if (ui.btnSpawnClone) ui.btnSpawnClone.textContent = '👥 +NPC (0/6)';
  world.dispose();
  world = null;

  // 4. Mount Cozy Rumah Heru Interior Scene!
  interior = new HouseInteriorScene(scene);
  currentScene = 'house_heru';
  scene.background = new THREE.Color(0x1c140e);
  scene.fog = null;
  sun.intensity = 0.28;
  hemi.intensity = 0.72;
  if (!instantRestore) lastWeaponBeforeHouse = currentWeapon;
  setWeapon('none', true);

  activeChar.root.position.copy(interior.spawnPos);
  activeChar.facingAngle = interior.spawnRotY;
  activeChar.root.rotation.y = interior.spawnRotY;
  activeChar.play('Idle', { loop: true, fade: 0 });
  syncCompanionVisibility();

  camState.yaw = 0.0;
  camState.pitch = 0.28;
  camState.distance = 3.5;
  camState.targetPos.copy(activeChar.root.position).add(new THREE.Vector3(0, 0.85, 0));

  if (ui.sceneBadge) ui.sceneBadge.textContent = '🏠 Rumah Heru';
  if (playerHorse) playerHorse.hide();
  syncSavanaMapVisibility();
  if (mp) {
    mp.setRoom('house_heru');
    mp.sendState(activeChar, currentWeapon);
  }
  if (!instantRestore) {
    sfx.doorClose();
    await waitMs(180);
  }
  ui.sceneFade.classList.remove('active');
  sceneTransitioning = false;
  persistSave();
  if (!instantRestore) {
    showToast('🏠 Selamat datang di dalam Rumah Heru! (Memori Pulau telah dibersihkan)', 'gold');
  }
}

async function exitHouseHeru() {
  if (sceneTransitioning || currentScene !== 'house_heru' || !interior || !activeChar) return;
  sceneTransitioning = true;
  manualPreviewLock = false;
  activeChar.isSitting = false;
  activeChar.isSleeping = false;
  activeChar.isDead = false;
  ui.interactPrompt.classList.add('hidden');

  // 1. Swing interior wooden door open revealing bright daylight + walk through!
  resetCombatState();
  sfx.doorOpen();
  interior.setDoorOpen(true);
  const doorPt = interior.exitDoorPos.clone();
  activeChar.facingAngle = Math.atan2(
    doorPt.x - activeChar.root.position.x,
    doorPt.z - activeChar.root.position.z
  );
  activeChar.root.rotation.y = activeChar.facingAngle;
  activeChar.play('Walk', { loop: true, fade: 0.1 });
  transitionWalkTarget = doorPt;
  await waitMs(580);

  // 2. Smooth fade to black
  ui.sceneFadeLabel.textContent = '🏡 Keluar ke Pekarangan Rumah Heru...';
  ui.sceneFade.classList.add('active');
  await waitMs(420);
  transitionWalkTarget = null;

  // 3. TRUE VRAM CLEANUP: dispose 100% of House Interior geometries, materials & floor texture!
  interior.dispose();
  interior = null;

  // 4. Rebuild sunlit Stikman Island (cached rumah_heru & goblin_animated GLB load instantaneously!)
  world = new StikmanWorld(scene);
  world.syncPickupsWithInventory(inventory);
  mountIslandEnemies();
  currentScene = 'island';
  scene.background = null;
  scene.fog = new THREE.FogExp2(0xbde5ff, 0.0085);
  sun.intensity = 2.25;
  hemi.intensity = 1.05;

  activeChar.root.position.copy(world.house.exitSpawnPos);
  activeChar.facingAngle = world.house.exitRotY;
  activeChar.root.rotation.y = world.house.exitRotY;
  activeChar.play('Idle', { loop: true, fade: 0 });
  if (
    lastWeaponBeforeHouse !== 'none'
    && inventory.hasWeapon(lastWeaponBeforeHouse)
    && inventory.isWeaponUsable(lastWeaponBeforeHouse)
  ) {
    setWeapon(lastWeaponBeforeHouse, true);
  }
  syncCompanionVisibility();

  camState.yaw = world.house.exitRotY + Math.PI;
  camState.pitch = 0.34;
  camState.distance = 4.4;
  camState.targetPos.copy(activeChar.root.position).add(new THREE.Vector3(0, 0.85, 0));

  if (ui.sceneBadge) ui.sceneBadge.textContent = '🏡 Pekarangan Heru';
  if (playerHorse && playerHorse.ready) {
    playerHorse.placeAt(-4.6, 0, 10.2, Math.PI * 0.65);
  }
  syncSavanaMapVisibility();
  if (mp) {
    mp.setRoom('island');
    mp.sendState(activeChar, currentWeapon);
  }
  sfx.doorClose();

  await waitMs(180);
  ui.sceneFade.classList.remove('active');
  sceneTransitioning = false;
  persistSave();
  showToast('🏡 Kembali ke Pekarangan Rumah Heru! (Memori Interior telah dibersihkan)', 'good');
}
async function enterSavanaFromIsland(instantRestore = false) {
  if (sceneTransitioning || currentScene !== 'island' || !world || !activeChar) return;
  sceneTransitioning = true;
  exitVehicleIfAny();
  manualPreviewLock = false;
  activeChar.isSitting = false;
  activeChar.isSleeping = false;
  activeChar.isDead = false;
  ui.interactPrompt.classList.add('hidden');

  // 1. Walk smoothly South through the glowing Savana Travel Gate!
  resetCombatState();
  if (!instantRestore) {
    sfx.doorOpen();
    const gatePt = world.savanaGate ? world.savanaGate.pos.clone() : new THREE.Vector3(0, 0, 23.0);
    activeChar.facingAngle = Math.atan2(
      gatePt.x - activeChar.root.position.x,
      gatePt.z - activeChar.root.position.z
    );
    activeChar.root.rotation.y = activeChar.facingAngle;
    activeChar.play('Walk', { loop: true, fade: 0.1 });
    transitionWalkTarget = gatePt;
    await waitMs(460);

    // 2. Smooth cinematic fade while decoding Grand Savana Draco GLB
    ui.sceneFadeLabel.textContent = '🌿 Memasuki Padang Savana (1.28 km²)...';
    ui.sceneFade.classList.add('active');
    await waitMs(380);
    transitionWalkTarget = null;
  }

  // 3. TRUE VRAM CLEANUP: dispose Pekarangan Rumah Heru, enemies & clones
  unmountIslandEnemies();
  for (const c of clonedNpcs) c.dispose();
  clonedNpcs = [];
  if (ui.btnSpawnClone) ui.btnSpawnClone.textContent = '👥 +NPC (0/6)';
  world.dispose();
  world = null;

  // 4. Mount Grand Savana Open World (1280m x 1280m, 5 biomes + animated flowing water)
  savana = new SavanaWorld(scene);
  try {
    await savana.init();
  } catch (err) {
    console.error('Gagal memuat Savana:', err);
    savana.dispose();
    savana = null;
    world = new StikmanWorld(scene);
    world.syncPickupsWithInventory(inventory);
    mountIslandEnemies();
    activeChar.root.position.copy(world.savanaGate.returnSpawnPos);
    activeChar.facingAngle = Math.PI;
    activeChar.root.rotation.y = Math.PI;
    ui.sceneFade.classList.remove('active');
    sceneTransitioning = false;
    savanaPortalCooldown = 2.5;
    showToast(`❌ Gagal memuat Padang Savana: ${err.message}`, 'hot');
    return;
  }

  currentScene = 'savana';
  currentSavanaBiomeId = 'savana_plains';
  scene.background = null;
  scene.fog = new THREE.FogExp2(0xdcf0ff, 0.00085);
  camera.far = 1800;
  camera.updateProjectionMatrix();
  sun.intensity = 2.45;
  hemi.intensity = 1.12;
  const sDist = 42;
  sun.shadow.camera.left = -sDist;
  sun.shadow.camera.right = sDist;
  sun.shadow.camera.top = sDist;
  sun.shadow.camera.bottom = -sDist;
  sun.shadow.camera.far = 190;
  sun.shadow.camera.updateProjectionMatrix();

  activeChar.root.position.copy(savana.spawnPos);
  activeChar.facingAngle = savana.spawnRotY;
  activeChar.root.rotation.y = savana.spawnRotY;
  activeChar.play('Idle', { loop: true, fade: 0 });
  // Explicitly preserve equipped weapon prop, crosshair & hotbar state across scene switch!
  activeChar.setProp(currentWeapon === 'none' ? 'none' : currentWeapon);
  syncBowArrowVisuals();
  renderInventoryUI();
  const rangedSav = isRangedWeapon(currentWeapon);
  ui.crosshair.classList.toggle('hidden', !rangedSav);
  renderer.domElement.classList.toggle('aiming', rangedSav);
  laserLine.visible = rangedSav;
  aimDot.visible = rangedSav;
  mountSavanaEnemies();
  sun.target.position.copy(activeChar.root.position);
  sun.position.copy(activeChar.root.position).add(new THREE.Vector3(55, 92, 48));
  syncCompanionVisibility();

  camState.yaw = 0.0;
  camState.pitch = 0.28;
  camState.distance = 5.4;
  camState.targetPos.copy(activeChar.root.position).add(new THREE.Vector3(0, 1.0, 0));

  if (ui.sceneBadge) ui.sceneBadge.textContent = '🌾 Padang Savana';
  if (ui.minimapBiomeLabel) ui.minimapBiomeLabel.textContent = '🌾 Padang Savana';
  if (playerHorse) playerHorse.hide();
  syncSavanaMapVisibility();
  refreshSavanaMaps(false);
  if (mp) {
    mp.setRoom('savana');
    mp.sendState(activeChar, currentWeapon);
  }
  savanaPortalCooldown = 2.2;
  if (!instantRestore) {
    sfx.wave();
    await waitMs(180);
  }
  ui.sceneFade.classList.remove('active');
  sceneTransitioning = false;
  persistSave();
  if (!instantRestore) {
    showToast('🌾 Selamat datang di Grand Savana (1.28 km²)! Tekan E di Gapura untuk pulang • Shift untuk lari cepat!', 'good');
  }
}

async function exitSavanaToIsland() {
  if (sceneTransitioning || currentScene !== 'savana' || !savana || !activeChar) return;
  sceneTransitioning = true;
  manualPreviewLock = false;
  activeChar.isSitting = false;
  activeChar.isSleeping = false;
  activeChar.isDead = false;
  ui.interactPrompt.classList.add('hidden');

  resetCombatState();
  sfx.doorOpen();
  const gatePt = savana.returnGate ? savana.returnGate.pos.clone() : activeChar.root.position.clone();
  activeChar.facingAngle = Math.atan2(
    gatePt.x - activeChar.root.position.x,
    gatePt.z - activeChar.root.position.z
  );
  activeChar.root.rotation.y = activeChar.facingAngle;
  activeChar.play('Walk', { loop: true, fade: 0.1 });
  transitionWalkTarget = gatePt;
  await waitMs(440);

  ui.sceneFadeLabel.textContent = '🏡 Kembali ke Pekarangan Rumah Heru...';
  ui.sceneFade.classList.add('active');
  await waitMs(380);
  transitionWalkTarget = null;

  // TRUE VRAM CLEANUP: dispose Grand Savana scene wrappers, enemies & cloned textures
  unmountIslandEnemies();
  savana.dispose();
  savana = null;

  // Rebuild sunlit Pekarangan Rumah Heru
  world = new StikmanWorld(scene);
  world.syncPickupsWithInventory(inventory);
  mountIslandEnemies();
  currentScene = 'island';
  currentSavanaBiomeId = '';
  scene.background = null;
  scene.fog = new THREE.FogExp2(0xbde5ff, 0.0085);
  camera.far = 260;
  camera.updateProjectionMatrix();
  sun.intensity = 2.25;
  hemi.intensity = 1.05;
  const sdBack = 26;
  sun.shadow.camera.left = -sdBack;
  sun.shadow.camera.right = sdBack;
  sun.shadow.camera.top = sdBack;
  sun.shadow.camera.bottom = -sdBack;
  sun.shadow.camera.far = 75;
  sun.shadow.camera.updateProjectionMatrix();
  sun.target.position.set(0, 0, 0);
  sun.position.set(16, 28, 14);

  const spawn = world.savanaGate ? world.savanaGate.returnSpawnPos : new THREE.Vector3(0, 0, 20.3);
  const rotY = world.savanaGate ? world.savanaGate.returnSpawnRotY : Math.PI;
  activeChar.root.position.copy(spawn);
  activeChar.facingAngle = rotY;
  activeChar.root.rotation.y = rotY;
  activeChar.play('Idle', { loop: true, fade: 0 });
  activeChar.setProp(currentWeapon === 'none' ? 'none' : currentWeapon);
  syncBowArrowVisuals();
  renderInventoryUI();
  const rangedRet = isRangedWeapon(currentWeapon);
  ui.crosshair.classList.toggle('hidden', !rangedRet);
  renderer.domElement.classList.toggle('aiming', rangedRet);
  laserLine.visible = rangedRet;
  aimDot.visible = rangedRet;
  syncCompanionVisibility();

  camState.yaw = 0.0;
  camState.pitch = 0.34;
  camState.distance = 4.1;
  camState.targetPos.copy(activeChar.root.position).add(new THREE.Vector3(0, 0.85, 0));

  if (ui.sceneBadge) ui.sceneBadge.textContent = '🏡 Pekarangan Heru';
  if (playerHorse && playerHorse.ready) {
    playerHorse.placeAt(-4.6, 0, 10.2, Math.PI * 0.65);
  }
  syncSavanaMapVisibility();
  if (mp) {
    mp.setRoom('island');
    mp.sendState(activeChar, currentWeapon);
  }
  savanaPortalCooldown = 2.2;
  sfx.doorClose();

  await waitMs(180);
  ui.sceneFade.classList.remove('active');
  sceneTransitioning = false;
  persistSave();
  showToast('🏡 Kembali ke Pekarangan Rumah Heru! (Memori Savana telah dibersihkan)', 'good');
}
let manualPreviewLock = false;
let currentInteractable = null;

// ============================================================================
// ACTION COMBAT STATE MACHINE (Action Lock + Input Buffering + Combo + Hit Frames)
// ============================================================================
const COMBAT_SPECS = {
  Punch:          { type: 'melee',  isSword: false, timeScale: 1.35, hitTimes: [0.30],       bufferStart: 0.42, cancelAt: 0.76, moveCancelAt: 0.78, nextCombo: 1 },
  Punch_Combo:    { type: 'melee',  isSword: false, timeScale: 1.35, hitTimes: [0.24, 0.56], bufferStart: 0.54, cancelAt: 0.86, moveCancelAt: 0.86, nextCombo: 0 },
  Slash:          { type: 'melee',  isSword: true,  timeScale: 1.35, hitTimes: [0.34],       bufferStart: 0.44, cancelAt: 0.78, moveCancelAt: 0.80, nextCombo: 1 },
  Slash_Combo:    { type: 'melee',  isSword: true,  timeScale: 1.35, hitTimes: [0.26, 0.58], bufferStart: 0.54, cancelAt: 0.86, moveCancelAt: 0.86, nextCombo: 0 },
  Pistol_Shoot:   { type: 'ranged', weapon: 'pistol',  timeScale: 1.45, bufferStart: 0.30, cancelAt: 0.54, moveCancelAt: 0.60 },
  Shotgun_Shoot:  { type: 'ranged', weapon: 'shotgun', timeScale: 1.25, bufferStart: 0.46, cancelAt: 0.74, moveCancelAt: 0.74 },
  AK43_Shoot:     { type: 'ranged', weapon: 'ak43',    animClip: 'Shotgun_Shoot', timeScale: 2.35, bufferStart: 0.14, cancelAt: 0.25, moveCancelAt: 0.30 },
  Bow_Shoot:      { type: 'ranged', weapon: 'bow',     timeScale: 1.35, bufferStart: 0.42, cancelAt: 0.68, moveCancelAt: 0.72 },
  Pistol_Reload:  { type: 'reload', weapon: 'pistol',  timeScale: 1.25, bufferStart: 0.72, cancelAt: 0.96, moveCancelAt: 0.92 },
  Shotgun_Reload: { type: 'reload', weapon: 'shotgun', timeScale: 1.20, bufferStart: 0.72, cancelAt: 0.96, moveCancelAt: 0.92 },
  AK43_Reload:    { type: 'reload', weapon: 'ak43',    animClip: 'Shotgun_Reload', timeScale: 1.30, bufferStart: 0.72, cancelAt: 0.96, moveCancelAt: 0.92 },
};

let autoFireHeld = false;

const combat = {
  active: false,
  seqId: 0,
  clip: null,
  spec: null,
  elapsed: 0,
  duration: 0,
  hitFired: [],
  bufferedAttack: false,
  comboStep: 0,
  comboResetTimer: 0,
  camShake: 0,
};

function resetCombatState() {
  combat.active = false;
  combat.seqId += 1;
  combat.clip = null;
  combat.spec = null;
  combat.elapsed = 0;
  combat.duration = 0;
  combat.hitFired = [];
  combat.bufferedAttack = false;
  combat.comboStep = 0;
  combat.comboResetTimer = 0;
}

// Aiming & Raycast state (for Pistol, Shotgun, Bow)
const raycaster = new THREE.Raycaster();
const aimState = {
  mouseNdc: new THREE.Vector2(0, 0),
  mousePx: { x: window.innerWidth / 2, y: window.innerHeight / 2 },
  point: new THREE.Vector3(0, 1.2, -10),
  locked: false,
  shoulderShift: 0,
};

// 3D Laser Sight Line + Glowing Target Dot (visible when aiming Pistol/Shotgun/Bow)
const laserGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 1, -5)]);
const laserMat = new THREE.LineBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: 0.65 });
const laserLine = new THREE.Line(laserGeo, laserMat);
laserLine.visible = false;
laserLine.frustumCulled = false;
scene.add(laserLine);

const aimDotMat = new THREE.MeshBasicMaterial({ color: 0xf43f5e });
const aimDot = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 10), aimDotMat);
aimDot.visible = false;
scene.add(aimDot);

function isRangedWeapon(w = currentWeapon) {
  return w === 'pistol' || w === 'shotgun' || w === 'ak43' || w === 'bow';
}

// Compute exact 3D point under mouse crosshair (with magnetic lock onto targets & dummy!)
function computeAimTarget(ndc = aimState.mouseNdc) {
  raycaster.setFromCamera(ndc, camera);
  const ray = raycaster.ray;
  const closestPt = new THREE.Vector3();

  // 0. Highest Combat Priority: Magnetic crosshair lock onto living Goblin enemies (Island & Savana)!
  if (enemyManager && isCombatScene()) {
    let bestEnemyPt = null;
    let bestDist = Infinity;
    const ec = new THREE.Vector3();
    for (const en of enemyManager.getLivingEnemies()) {
      enemyManager.getHitCenter(en, ec);
      ray.closestPointToPoint(ec, closestPt);
      const dToRay = closestPt.distanceTo(ec);
      const dFromCam = camera.position.distanceTo(ec);
      if (dToRay < 0.82 * en.scale && dFromCam < bestDist) {
        bestDist = dFromCam;
        bestEnemyPt = ec.clone();
      }
    }
    if (bestEnemyPt) return { point: bestEnemyPt, locked: true };
  }

  // 1. Check upright shooting targets first (only when exterior world is active)
  if (world) {
    let bestTargetPt = null;
    let bestDist = Infinity;
    for (const tg of world.targets) {
      if (tg.down) continue;
      ray.closestPointToPoint(tg.hitCenter, closestPt);
      const dToRay = closestPt.distanceTo(tg.hitCenter);
      const dFromCam = camera.position.distanceTo(tg.hitCenter);
      if (dToRay < 0.92 && dFromCam < bestDist) {
        bestDist = dFromCam;
        bestTargetPt = tg.hitCenter.clone();
      }
    }
    if (bestTargetPt) return { point: bestTargetPt, locked: true };

    // 2. Check training dummy
    if (world.dummy) {
      const dc = world.dummy.pos.clone().add(new THREE.Vector3(0, 1.0, 0));
      ray.closestPointToPoint(dc, closestPt);
      if (closestPt.distanceTo(dc) < 0.8) {
        return { point: dc, locked: true };
      }
    }
  }

  // 3. Check companion NPC
  if (companionChar) {
    const nc = companionChar.root.position.clone().add(new THREE.Vector3(0, 0.72, 0));
    ray.closestPointToPoint(nc, closestPt);
    if (closestPt.distanceTo(nc) < 0.72) {
      return { point: nc, locked: true };
    }
  }

  // 4. Intersect ground plane (y = 0) if pointing downward, else point 35m along camera ray
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hitGround = new THREE.Vector3();
  if (ray.intersectPlane(groundPlane, hitGround) && camera.position.distanceTo(hitGround) < 55) {
    // Keep aim point slightly above ground unless aimed right down at feet
    hitGround.y = Math.max(0.18, hitGround.y);
    return { point: hitGround, locked: false };
  }
  return { point: ray.origin.clone().addScaledVector(ray.direction, 35), locked: false };
}

// Orbital camera state (starts in front yard looking straight at Rumah Heru!)
const camState = {
  yaw: 0.08,       // radians around character (0 = looking straight North toward Rumah Heru!)
  pitch: 0.30,     // vertical tilt
  distance: 4.8,
  targetPos: new THREE.Vector3(-1.4, 0.85, 2.2),
  dragging: false,
  lastX: 0,
  lastY: 0,
};

// ============================================================================
// 3. LOAD BOTH DRACO GLB CHARACTERS (Heru & Kapten Iqbal)
// ============================================================================
async function initCharacters() {
  const heru = new StikmanCharacter('heru', 'Heru', '/models/karakter/heru.glb', 'heru_');
  const iqbal = new StikmanCharacter('iqbal', 'Kapten Iqbal', '/models/karakter/kapten_iqbal.glb', 'iqbal_');

  ui.loadingStatus.textContent = 'Memuat Heru (2.07 MB Draco GLB)...';
  await heru.load((p) => { ui.loaderBar.style.width = `${Math.round(10 + p * 42)}%`; });

  ui.loadingStatus.textContent = 'Memuat Kapten Iqbal (2.20 MB Draco GLB)...';
  await iqbal.load((p) => { ui.loaderBar.style.width = `${Math.round(52 + p * 46)}%`; });

  ui.loaderBar.style.width = '100%';
  ui.loadingStatus.textContent = 'Siap bermain!';

  // Place Heru & Kapten Iqbal in the cozy front courtyard of Pekarangan Rumah Heru!
  heru.root.position.set(-1.4, 0, 2.2);
  heru.facingAngle = Math.PI;
  heru.root.rotation.y = heru.facingAngle;

  iqbal.root.position.set(1.8, 0, 1.8);
  iqbal.facingAngle = -0.65;
  iqbal.root.rotation.y = iqbal.facingAngle;

  scene.add(heru.root, iqbal.root);
  characters = { heru, iqbal };
  setActiveCharacter('heru', true);
  populateAnimDrawer();
  mountIslandEnemies();

  // Initialize White Horse Mount (Draco + WebP + 6 animations) grazing in Rumah Heru yard!
  playerHorse = new HorseMount(scene);
  playerHorse.load().then(() => {
    if (currentScene === 'island') {
      playerHorse.placeAt(-4.6, 0, 10.2, Math.PI * 0.65);
    }
  }).catch((err) => console.warn('Gagal memuat Kuda Putih:', err));

  // Restore saved progress from localStorage if available!
  const saved = loadFromLocalStorage();
  const hasLoadedSave = !!saved;
  if (saved) {
    applyLoadedState(saved, { rpg, skillTree, inventory, stats });
    lastWeaponBeforeHouse = saved.lastWeaponBeforeHouse || 'none';
    setActiveCharacter(saved.charId || 'heru', true);
    if (world) world.syncPickupsWithInventory(inventory);
    if (saved.currentWeapon && saved.currentWeapon !== 'none' && inventory.hasWeapon(saved.currentWeapon) && inventory.isWeaponUsable(saved.currentWeapon)) {
      setWeapon(saved.currentWeapon, true);
    }
    syncBowArrowVisuals();
    renderInventoryUI();
    syncStatsUI();
    syncRpgUI(true);

    if (saved.sceneName === 'savana') {
      await enterSavanaFromIsland(true);
      if (savana && saved.pos) {
        const sx = Math.max(-590, Math.min(590, Number(saved.pos.x) || 0));
        const sz = Math.max(-590, Math.min(590, Number(saved.pos.z) || 232));
        const sy = savana.getGroundHeight(sx, sz).y;
        activeChar.root.position.set(sx, sy, sz);
        activeChar.facingAngle = Number(saved.yaw) || Math.PI;
        activeChar.root.rotation.y = activeChar.facingAngle;
        camState.targetPos.set(sx, sy + 1.0, sz);
        sun.target.position.copy(activeChar.root.position);
        sun.position.copy(activeChar.root.position).add(new THREE.Vector3(55, 92, 48));
        refreshSavanaMaps(false);
      }
    } else if (saved.sceneName === 'house_heru') {
      await enterHouseHeru(true);
      if (interior && saved.pos) {
        const hx = Number(saved.pos.x) || interior.spawnPos.x;
        const hz = Number(saved.pos.z) || interior.spawnPos.z;
        activeChar.root.position.set(hx, 0, hz);
        interior.clampPosition(activeChar.root.position);
        activeChar.facingAngle = Number(saved.yaw) || interior.spawnRotY;
        activeChar.root.rotation.y = activeChar.facingAngle;
        camState.targetPos.copy(activeChar.root.position).add(new THREE.Vector3(0, 0.85, 0));
      }
    } else if (saved.sceneName === 'island' && saved.pos && world) {
      let ix = Number(saved.pos.x) || -1.4;
      let iz = Number(saved.pos.z) || 2.2;
      const dist = Math.hypot(ix, iz);
      if (dist > 22.5 && !(Math.abs(ix) < 2.2 && iz > 18 && iz < 24)) {
        ix *= 22.5 / dist;
        iz *= 22.5 / dist;
      }
      const iy = world.getGroundHeight(ix, iz).y;
      activeChar.root.position.set(ix, iy, iz);
      activeChar.facingAngle = Number(saved.yaw) || Math.PI;
      activeChar.root.rotation.y = activeChar.facingAngle;
      camState.targetPos.set(ix, iy + 0.85, iz);
    }
    showToast(`💾 Progress dimuat! (Lv.${rpg.level} • ${activeChar.displayName})`, 'good');
  } else {
    syncRpgUI();
  }
  hasRestoredSave = true;

  // Connect real-time WebSocket multiplayer!
  mp = new MultiplayerClient(scene, {
    onStatus(connected, count) {
      mpOnlineCount = count;
      if (ui.mpBadge) {
        ui.mpBadge.classList.toggle('mp-offline', !connected);
        ui.mpBadge.textContent = connected ? `🟢 Online • ${count} Pemain` : '⚪ Offline (Solo)';
      }
      syncCompanionVisibility();
    },
    onWelcome(myState) {
      if (!hasLoadedSave) {
        // Fresh session: auto-select assigned default character (Player 1 = Heru, Player 2 = Kapten Iqbal) & spawn!
        setActiveCharacter(myState.char, true);
        activeChar.root.position.set(myState.x, myState.y, myState.z);
        activeChar.facingAngle = myState.ry;
        activeChar.root.rotation.y = myState.ry;
      }
      mp.setRoom(currentScene);
      mp.sendState(activeChar, currentWeapon);
      syncCompanionVisibility();
      if (mp.onlineCount > 1) {
        showToast(`🟢 Terhubung sebagai ${myState.name} (${activeChar.displayName}) • ${mp.onlineCount} pemain online!`, 'gold');
      }
    },
    onPlayerJoin(remoteState) {
      const charTitle = remoteState.char === 'iqbal' ? 'Kapten Iqbal' : 'Heru';
      sfx.wave();
      showToast(`🟢 ${remoteState.name} (${charTitle}) bergabung!`, 'good');
      appendChatLine('Sistem', `${remoteState.name} (${charTitle}) bergabung ke pulau.`);
    },
    onPlayerLeave(remoteName) {
      showToast(`⚪ ${remoteName} keluar dari pulau`);
      appendChatLine('Sistem', `${remoteName} meninggalkan pulau.`);
    },
    onRemoteAction(msg) {
      if (msg.room && msg.room !== currentScene) return;
      const env = getOutdoorEnv();
      if (msg.action === 'shoot' && env && currentScene !== 'house_heru' && msg.payload.origin && msg.payload.dir) {
        const orig = new THREE.Vector3(...msg.payload.origin);
        const dir = new THREE.Vector3(...msg.payload.dir);
        const w = msg.payload.weapon || 'pistol';
        if (w === 'shotgun') sfx.shotgun();
        else if (w === 'ak43') sfx.ak43();
        else if (w === 'bow') sfx.bow();
        else sfx.pistol();
        env.spawnProjectile(orig, dir, w, () => sfx.targetHit(), () => sfx.punch(), null);
        env.spawnMuzzleFlash(orig, dir, w);
        env.spawnParticles(orig, 0xfef08a, w === 'shotgun' ? 8 : 4, 2.2, 0.06, 2);
      } else if (msg.action === 'anim' && msg.payload.suffix) {
        playSoundForAnim(msg.payload.suffix);
      }
    },
    onChat(msg) {
      appendChatLine(msg.name, msg.text);
      if (msg.id !== mp.myId) sfx.wave();
    },
  });
  mp.connect();

  setTimeout(() => {
    ui.loadingScreen.classList.add('fade-out');
    setTimeout(() => ui.loadingScreen.classList.add('hidden'), 500);
    if (!hasLoadedSave) {
      showToast('🏡 Selamat datang di Pekarangan Rumah Heru! Ambil senjata di kanopi kanan (E) atau masuk rumah!', 'gold');
    }
  }, 260);
  syncBowArrowVisuals();
  renderInventoryUI();
}

function setActiveCharacter(id, silent = false) {
  if (!characters[id]) return;
  const prevPos = activeChar ? activeChar.root.position.clone() : null;
  const prevAng = activeChar ? activeChar.facingAngle : null;

  activeChar = characters[id];
  companionChar = id === 'heru' ? characters.iqbal : characters.heru;
  activeChar.root.visible = true;
  manualPreviewLock = false;
  resetCombatState();

  // In online multiplayer mode, swap character cleanly right in place!
  if (mpOnlineCount > 1 && prevPos) {
    activeChar.root.position.copy(prevPos);
    activeChar.facingAngle = prevAng;
    activeChar.root.rotation.y = prevAng;
  }
  syncCompanionVisibility();

  if (ui.btnHeru) ui.btnHeru.classList.toggle('active', id === 'heru');
  if (ui.btnIqbal) ui.btnIqbal.classList.toggle('active', id === 'iqbal');
  if (ui.playerCharName) ui.playerCharName.textContent = activeChar.displayName;
  if (ui.playerCharDot) {
    ui.playerCharDot.classList.toggle('heru-dot', id === 'heru');
    ui.playerCharDot.classList.toggle('iqbal-dot', id === 'iqbal');
  }

  // Re-apply active weapon prop to newly selected character
  activeChar.setProp(currentWeapon === 'none' ? 'none' : currentWeapon);
  companionChar.setProp('none');
  populateAnimDrawer();
  if (mp) mp.sendState(activeChar, currentWeapon);

  if (!silent) {
    sfx.charSwitch();
    showToast(`Mengendalikan ${activeChar.displayName}`, 'gold');
  }
}

function syncBowArrowVisuals() {
  const hasArrows = inventory.ammo.bow > 0;
  if (characters.heru) characters.heru.setHasBowArrows(hasArrows);
  if (characters.iqbal) characters.iqbal.setHasBowArrows(hasArrows);
}

function getDurabilityColor(ratio) {
  if (ratio > 0.5) return '#34d399';
  if (ratio > 0.2) return '#fbbf24';
  return '#f43f5e';
}

function renderWeaponHotbar() {
  const row = ui.weaponSlotRow;
  if (!row) return;
  row.innerHTML = '';

  // 1. Always available: Unarmed / Punch (0)
  const fistBtn = document.createElement('button');
  fistBtn.className = `slot-btn${currentWeapon === 'none' ? ' active' : ''}`;
  fistBtn.dataset.weapon = 'none';
  fistBtn.title = 'Tangan Kosong / Tinju';
  fistBtn.innerHTML = `<span class="slot-key">0</span><span class="slot-ico">👊</span><span class="slot-txt">Tinju</span>`;
  fistBtn.addEventListener('click', () => setWeapon('none'));
  row.appendChild(fistBtn);

  // 2. Dynamically render ONLY owned weapons collected from the island!
  const owned = inventory.getOwnedWeaponIds();
  let ownsFirearm = false;
  for (const id of owned) {
    const meta = WEAPON_META[id];
    const w = inventory.weapons[id];
    const btn = document.createElement('button');
    const isBroken = id === 'sword' && w.durability <= 0;
    const isEmptyAmmo = meta.category === 'ranged' && (
      meta.directAmmo ? inventory.ammo[meta.ammoKey] <= 0 : (w.mag <= 0 && inventory.ammo[meta.ammoKey] <= 0)
    );
    if (id === 'pistol' || id === 'shotgun' || id === 'ak43') ownsFirearm = true;

    btn.className = `slot-btn has-meta${currentWeapon === id ? ' active' : ''}${isBroken ? ' broken' : ''}${isEmptyAmmo ? ' empty-ammo' : ''}`;
    btn.dataset.weapon = id;
    btn.title = `${meta.name} (${meta.hotkey})`;

    let extraHtml = `<span class="slot-sub">${inventory.getSlotSubText(id)}</span>`;
    if (id === 'sword') {
      const pct = Math.round((w.durability / w.maxDurability) * 100);
      extraHtml += `<div class="slot-dur-track"><div class="slot-dur-fill" style="width:${pct}%;background:${getDurabilityColor(pct / 100)}"></div></div>`;
    }
    btn.innerHTML = `<span class="slot-key">${meta.hotkey}</span><span class="slot-ico">${meta.icon}</span><span class="slot-txt">${meta.shortName}</span>${extraHtml}`;
    btn.addEventListener('click', () => setWeapon(id));
    row.appendChild(btn);
  }

  // 3. Active Ultimate Skill [X] button (when unlocked in Skill Tree for the equipped weapon!)
  const activeSkill = skillTree.getActiveSkillForWeapon(currentWeapon);
  if (activeSkill) {
    const skBtn = document.createElement('button');
    const onCd = activeSkill.cooldown > 0.05;
    skBtn.id = 'btn-weapon-skill';
    skBtn.className = `slot-btn has-meta skill-slot${onCd ? ' on-cd' : ''}`;
    skBtn.title = activeSkill.title;
    skBtn.innerHTML = `<span class="slot-key">X</span><span class="slot-ico">${activeSkill.icon}</span><span class="slot-txt">${activeSkill.shortName}</span><span id="skill-cd-txt" class="slot-sub">${onCd ? `${activeSkill.cooldown.toFixed(1)}s` : 'SIAP'}</span>`;
    skBtn.addEventListener('click', performWeaponSkill);
    row.appendChild(skBtn);
  }

  // 4. Reload button ONLY appears once player owns Pistol, Shotgun, or AK-43!
  if (ownsFirearm) {
    const relBtn = document.createElement('button');
    relBtn.className = 'slot-btn';
    relBtn.id = 'btn-reload';
    relBtn.title = 'Reload Senjata (R)';
    relBtn.innerHTML = `<span class="slot-key">R</span><span class="slot-ico">🔄</span><span class="slot-txt">Reload</span>`;
    relBtn.addEventListener('click', performReload);
    row.appendChild(relBtn);
  }

  // 4. Helpful hint chip when player hasn't picked up any weapon yet!
  if (owned.length === 0) {
    const hint = document.createElement('div');
    hint.className = 'hotbar-hint';
    hint.textContent = '🗺️ Ambil senjata di pulau (E)';
    row.appendChild(hint);
  }

  // 5. Quick Tas / Inventory button right on the hotbar
  const bagBtn = document.createElement('button');
  bagBtn.className = `slot-btn${!ui.invModal.classList.contains('hidden') ? ' active' : ''}`;
  bagBtn.title = 'Buka Tas Inventory (I)';
  bagBtn.innerHTML = `<span class="slot-key">I</span><span class="slot-ico">🎒</span><span class="slot-txt">Tas</span>`;
  bagBtn.addEventListener('click', toggleInventoryModal);
  row.appendChild(bagBtn);
}

let invActiveTab = 'all';
let invSearchQuery = '';
let invSortMode = 'category'; // category | qty | name
let invSelectedKey = null;

function buildInventoryEntries() {
  const entries = [];
  // 1. Owned Weapons
  for (const id of inventory.getOwnedWeaponIds()) {
    const meta = WEAPON_META[id];
    const w = inventory.weapons[id];
    const isSword = id === 'sword';
    const isBroken = isSword && w.durability <= 0;
    const isEq = currentWeapon === id;
    const pct = isSword
      ? Math.round((w.durability / Math.max(1, w.maxDurability)) * 100)
      : meta.directAmmo
        ? Math.round((inventory.ammo[meta.ammoKey] / Math.max(1, inventory.getAmmoMax(meta.ammoKey))) * 100)
        : Math.round((w.mag / Math.max(1, w.maxMag)) * 100);
    const barColor = isSword ? getDurabilityColor(pct / 100) : (meta.directAmmo ? '#34d399' : '#38bdf8');
    entries.push({
      key: `weapon:${id}`,
      tab: 'weapons',
      kind: 'weapon',
      id,
      icon: meta.icon,
      name: meta.name,
      rarity: isEq ? 'legend' : (id === 'ak43' || id === 'shotgun' ? 'rare' : 'uncommon'),
      rarityLabel: isBroken ? 'RUSAK' : (isEq ? 'DIPAKAI' : (meta.category === 'melee' ? 'MELEE' : 'RANGED')),
      qtyText: isSword ? '' : (meta.directAmmo ? `×${inventory.ammo[meta.ammoKey]}` : `${w.mag}/${w.maxMag}`),
      qtyNum: isSword ? w.durability : (meta.directAmmo ? inventory.ammo[meta.ammoKey] : w.mag + inventory.ammo[meta.ammoKey]),
      hotkey: meta.hotkey,
      equipped: isEq,
      broken: isBroken,
      barPct: pct,
      barColor,
      catLabel: isSword ? 'Senjata Jarak Dekat' : 'Senjata Jarak Jauh',
      desc: meta.desc,
      stats: isSword
        ? [
            ['Durability', `${w.durability} / ${w.maxDurability}`],
            ['Shortcut', `[${meta.hotkey}]`],
            ['Perbaikan', '1 Kayu 🪵'],
          ]
        : meta.directAmmo
          ? [
              ['Anak Panah', `${inventory.ammo[meta.ammoKey]} / ${inventory.getAmmoMax(meta.ammoKey)}`],
              ['Shortcut', `[${meta.hotkey}]`],
            ]
          : [
              ['Magasin', `${w.mag} / ${w.maxMag}`],
              ['Cadangan', `${inventory.ammo[meta.ammoKey]} / ${inventory.getAmmoMax(meta.ammoKey)}`],
              ['Shortcut', `[${meta.hotkey}] • [R] Reload`],
            ],
    });
  }

  // 2. Owned-only graded potions (MID & HIGH appear ONLY once obtained!)
  for (const meta of inventory.getOwnedPotions()) {
    const qty = inventory.potions[meta.id] || 0;
    const rarity = meta.grade === 'HIGH' ? 'legend' : meta.grade === 'MID' ? 'epic' : (meta.kind === 'hp' ? 'uncommon' : 'rare');
    entries.push({
      key: `potion:${meta.id}`,
      tab: 'potions',
      kind: 'potion',
      id: meta.id,
      icon: meta.icon,
      name: meta.name,
      rarity,
      rarityLabel: `GRADE ${meta.grade}`,
      qtyText: `×${qty}`,
      qtyNum: qty,
      hotkey: meta.kind === 'hp' ? 'H' : 'J',
      equipped: false,
      broken: false,
      catLabel: meta.kind === 'hp' ? 'Ramuan Pemulih HP' : 'Ramuan Pemulih MP',
      desc: `Memulihkan +${meta.amount} ${meta.kind.toUpperCase()} secara instan. Grade lebih tinggi akan terbuka & ditemukan di area selanjutnya.`,
      stats: [
        ['Pemulihan', `+${meta.amount} ${meta.kind.toUpperCase()}`],
        ['Grade', meta.grade],
        ['Stok', `${qty} / ${meta.max}`],
        ['Shortcut', meta.kind === 'hp' ? '[H]' : '[J]'],
      ],
    });
  }

  // 3. Ammo stacks (only shown if > 0)
  for (const [k, meta] of Object.entries(AMMO_META)) {
    const qty = inventory.ammo[k] || 0;
    if (qty <= 0) continue;
    entries.push({
      key: `ammo:${k}`,
      tab: 'items',
      kind: 'ammo',
      id: k,
      icon: meta.icon,
      name: meta.name,
      rarity: 'common',
      rarityLabel: 'AMUNISI',
      qtyText: `×${qty}`,
      qtyNum: qty,
      catLabel: 'Amunisi',
      desc: `Amunisi untuk senjata ${k.toUpperCase()}. Ambil pack bercahaya di pulau atau kalahkan musuh untuk mengisi ulang.`,
      stats: [
        ['Jumlah', `${qty}`],
        ['Kapasitas', `${inventory.getAmmoMax(k)}`],
        ['Per Pack', `+${meta.packAmount}`],
      ],
    });
  }

  // 4. Materials (Wood & Crop)
  if (inventory.materials.wood > 0) {
    entries.push({
      key: 'mat:wood',
      tab: 'items',
      kind: 'material',
      id: 'wood',
      icon: '🪵',
      name: 'Kayu',
      rarity: 'common',
      rarityLabel: 'BAHAN',
      qtyText: `×${inventory.materials.wood}`,
      qtyNum: inventory.materials.wood,
      catLabel: 'Material Kerajinan',
      desc: 'Didapat dengan menebang pohon di pekarangan (E). Digunakan untuk memperbaiki Long Sword.',
      stats: [['Jumlah', `${inventory.materials.wood}`], ['Fungsi', 'Perbaiki Pedang']],
    });
  }
  if (inventory.materials.crop > 0) {
    entries.push({
      key: 'mat:crop',
      tab: 'items',
      kind: 'crop',
      id: 'crop',
      icon: '🌾',
      name: 'Hasil Panen',
      rarity: 'uncommon',
      rarityLabel: 'CONSUMABLE',
      qtyText: `×${inventory.materials.crop}`,
      qtyNum: inventory.materials.crop,
      catLabel: 'Makanan Kebun',
      desc: 'Gandum/berry segar dari kebun samping Rumah Heru. Dapat dimakan untuk memulihkan +35 HP.',
      stats: [['Jumlah', `${inventory.materials.crop}`], ['Pemulihan', '+35 HP']],
    });
  }

  return entries;
}

function renderInventoryModal() {
  if (!ui.invSlotGrid || !ui.invInspectPanel) return;

  const allEntries = buildInventoryEntries();
  const TOTAL_SLOTS = 24;
  if (ui.invSlotSummary) ui.invSlotSummary.textContent = `${allEntries.length} / ${TOTAL_SLOTS} Slots`;
  if (ui.invStatHp) ui.invStatHp.textContent = `❤️ ${Math.ceil(rpg.hp)}/${rpg.maxHp}`;
  if (ui.invStatMp) ui.invStatMp.textContent = `💧 ${Math.floor(rpg.mp)}/${rpg.maxMp}`;

  // Filter by tab & search
  const q = invSearchQuery.trim().toLowerCase();
  let filtered = allEntries.filter((it) => {
    if (invActiveTab !== 'all' && it.tab !== invActiveTab) return false;
    if (q && !it.name.toLowerCase().includes(q) && !it.catLabel.toLowerCase().includes(q)) return false;
    return true;
  });

  if (invSortMode === 'qty') filtered.sort((a, b) => b.qtyNum - a.qtyNum);
  else if (invSortMode === 'name') filtered.sort((a, b) => a.name.localeCompare(b.name));

  // Ensure a valid item stays selected for the right Inspection panel
  if (!filtered.some((e) => e.key === invSelectedKey)) {
    invSelectedKey = filtered[0]?.key || null;
  }

  // Render 6×4 square beveled slot grid
  ui.invSlotGrid.innerHTML = '';
  for (let i = 0; i < TOTAL_SLOTS; i++) {
    const it = filtered[i];
    if (it) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `rpg-slot filled rarity-${it.rarity}${it.key === invSelectedKey ? ' selected' : ''}${it.broken ? ' broken' : ''}`;
      btn.title = `${it.name} (${it.rarityLabel})`;
      btn.innerHTML = `
        ${it.equipped ? '<span class="rpg-slot-eq">EQ</span>' : ''}
        ${it.hotkey ? `<span class="rpg-slot-key">${it.hotkey}</span>` : ''}
        <span class="rpg-slot-ico">${it.icon}</span>
        ${it.qtyText ? `<span class="rpg-slot-qty">${it.qtyText}</span>` : ''}
        ${typeof it.barPct === 'number' ? `<span class="rpg-slot-dur"><i style="width:${Math.max(0, Math.min(100, it.barPct))}%;background:${it.barColor}"></i></span>` : ''}
      `;
      btn.addEventListener('click', () => {
        invSelectedKey = it.key;
        renderInventoryModal();
      });
      ui.invSlotGrid.appendChild(btn);
    } else if (i === filtered.length && (invActiveTab === 'all' || invActiveTab === 'potions')) {
      // One subtle reserved Defense Skill Tree potion slot preview!
      const lock = document.createElement('div');
      lock.className = 'rpg-slot defense-lock';
      lock.title = 'Slot Potion tambahan untuk Grade Medium & High — akan dibuka lewat Skill Tree Defense!';
      lock.innerHTML = `<span>🛡️</span><small>DEF</small>`;
      ui.invSlotGrid.appendChild(lock);
    } else {
      const empty = document.createElement('div');
      empty.className = 'rpg-slot empty';
      ui.invSlotGrid.appendChild(empty);
    }
  }

  // Render Quickbar / Hotbar preview strip at bottom of backpack
  if (ui.invQuickbar) {
    const qbSlots = [
      { key: '0', ico: '👊', active: currentWeapon === 'none', locked: false, action: () => setWeapon('none') },
      { key: '1', ico: '⚔️', active: currentWeapon === 'sword', locked: !inventory.hasWeapon('sword'), action: () => setWeapon('sword') },
      { key: '2', ico: '🔫', active: currentWeapon === 'pistol', locked: !inventory.hasWeapon('pistol'), action: () => setWeapon('pistol') },
      { key: '3', ico: '💥', active: currentWeapon === 'shotgun', locked: !inventory.hasWeapon('shotgun'), action: () => setWeapon('shotgun') },
      { key: '4', ico: '🔥', active: currentWeapon === 'ak43', locked: !inventory.hasWeapon('ak43'), action: () => setWeapon('ak43') },
      { key: '5', ico: '🏹', active: currentWeapon === 'bow', locked: !inventory.hasWeapon('bow'), action: () => setWeapon('bow') },
      { key: 'H', ico: '🧪', cnt: inventory.getTotalPotions('hp'), active: false, locked: inventory.getTotalPotions('hp') <= 0, action: () => useQuickPotion('hp') },
      { key: 'J', ico: '💧', cnt: inventory.getTotalPotions('mp'), active: false, locked: inventory.getTotalPotions('mp') <= 0, action: () => useQuickPotion('mp') },
    ];
    ui.invQuickbar.innerHTML = '';
    for (const s of qbSlots) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `rpg-qb-slot${s.active ? ' active' : ''}${s.locked ? ' locked' : ''}`;
      b.innerHTML = `<span class="qb-key">${s.key}</span><span>${s.ico}</span>${s.cnt !== undefined ? `<span class="qb-cnt">×${s.cnt}</span>` : ''}`;
      b.addEventListener('click', () => {
        if (!s.locked) {
          s.action();
          renderInventoryModal();
        }
      });
      ui.invQuickbar.appendChild(b);
    }
  }

  // Render Right Panel: ITEM INSPECTION / DETAILS
  const sel = filtered.find((e) => e.key === invSelectedKey);
  if (!sel) {
    ui.invInspectPanel.innerHTML = `<div class="rpg-ins-empty">🎒 Tas kosong di kategori ini.<br/><br/>Kalahkan musuh atau ambil item bercahaya di pulau (<b>E</b>).</div>`;
    return;
  }

  ui.invInspectPanel.innerHTML = `
    <h3 class="rpg-ins-name">${sel.name}</h3>
    <div class="rpg-ins-rarity">${sel.rarityLabel}</div>
    <div class="rpg-ins-showcase">${sel.icon}</div>
    <div class="rpg-ins-cat">${sel.catLabel}</div>
    <div class="rpg-ins-stats">
      ${sel.stats.map(([k, v]) => `<div class="rpg-ins-stat-row"><span>${k}</span><strong>${v}</strong></div>`).join('')}
    </div>
    <div class="rpg-ins-badge">${sel.rarityLabel}</div>
    <p class="rpg-ins-desc">${sel.desc}</p>
    <div class="rpg-ins-actions"></div>
  `;

  const acts = ui.invInspectPanel.querySelector('.rpg-ins-actions');
  if (sel.kind === 'weapon') {
    const eqBtn = document.createElement('button');
    eqBtn.type = 'button';
    eqBtn.className = `rpg-act-btn ${sel.equipped ? 'danger' : 'gold'}`;
    eqBtn.textContent = sel.equipped ? 'LEPAS SENJATA' : 'PAKAI SENJATA';
    eqBtn.disabled = sel.broken;
    eqBtn.addEventListener('click', () => {
      setWeapon(sel.equipped ? 'none' : sel.id);
      renderInventoryModal();
    });
    acts.appendChild(eqBtn);

    if (sel.id === 'sword' && inventory.weapons.sword.durability < inventory.weapons.sword.maxDurability) {
      const repBtn = document.createElement('button');
      repBtn.type = 'button';
      repBtn.className = 'rpg-act-btn primary';
      repBtn.textContent = '🛠️ PERBAIKI (1 KAYU)';
      repBtn.disabled = inventory.materials.wood < 1;
      repBtn.addEventListener('click', () => {
        const r = inventory.repairSword();
        showToast(r.message, r.ok ? 'gold' : 'hot');
        if (r.ok) {
          sfx.harvest();
          syncStatsUI();
          renderInventoryUI();
        }
      });
      acts.appendChild(repBtn);
    }
  } else if (sel.kind === 'potion') {
    const drinkBtn = document.createElement('button');
    drinkBtn.type = 'button';
    drinkBtn.className = 'rpg-act-btn heal';
    drinkBtn.textContent = `MINUM (${sel.stats[0][1]})`;
    drinkBtn.addEventListener('click', () => {
      usePotionById(sel.id);
      renderInventoryModal();
    });
    acts.appendChild(drinkBtn);
  } else if (sel.kind === 'crop') {
    const eatBtn = document.createElement('button');
    eatBtn.type = 'button';
    eatBtn.className = 'rpg-act-btn heal';
    eatBtn.textContent = 'MAKAN (+35 HP)';
    eatBtn.addEventListener('click', () => {
      useCropHeal();
      renderInventoryModal();
    });
    acts.appendChild(eatBtn);
  } else {
    const infoBtn = document.createElement('button');
    infoBtn.type = 'button';
    infoBtn.className = 'rpg-act-btn';
    infoBtn.disabled = true;
    infoBtn.textContent = 'TERSIMPAN DI TAS';
    acts.appendChild(infoBtn);
  }
}

function renderInventoryUI() {
  if (ui.invCountBadge) ui.invCountBadge.textContent = String(inventory.getTotalItemCount());
  if (ui.weaponBadge) ui.weaponBadge.textContent = inventory.getWeaponStatusText(currentWeapon);
  renderWeaponHotbar();
  if (ui.invModal && !ui.invModal.classList.contains('hidden')) {
    renderInventoryModal();
  }
}

function toggleInventoryModal(forceState) {
  if (!ui.invModal) return;
  const willOpen = typeof forceState === 'boolean'
    ? forceState
    : ui.invModal.classList.contains('hidden');
  if (willOpen && ui.skillModal) ui.skillModal.classList.add('hidden');
  ui.invModal.classList.toggle('hidden', !willOpen);
  if (willOpen) {
    renderInventoryModal();
  }
  renderWeaponHotbar();
}

function setWeapon(weapon, silent = false) {
  if (weapon !== 'none') {
    if (!inventory.hasWeapon(weapon)) {
      const meta = WEAPON_META[weapon];
      if (!silent) showToast(`🔒 Belum punya ${meta?.name || weapon}! Ambil dulu di pulau (tekan E)`, 'hot');
      return false;
    }
    if (!inventory.isWeaponUsable(weapon)) {
      if (!silent) showToast('💔 Long Sword rusak! Perbaiki dengan 1 🪵 di Tas (I) atau ambil pedang baru di pulau!', 'hot');
      return false;
    }
  }
  if (currentWeapon !== weapon) resetCombatState();
  currentWeapon = weapon;
  const ranged = isRangedWeapon(weapon);
  ui.crosshair.classList.toggle('hidden', !ranged);
  renderer.domElement.classList.toggle('aiming', ranged);
  laserLine.visible = ranged;
  aimDot.visible = ranged;
  if (activeChar && !activeChar.inVehicle) {
    activeChar.setProp(weapon === 'none' ? 'none' : weapon);
    syncBowArrowVisuals();
    if (mp) mp.sendState(activeChar, currentWeapon);
  }
  renderInventoryUI();
  if (!silent) {
    if (ranged) {
      showToast(`🎯 ${WEAPON_LABELS[weapon]} siap! (${inventory.getWeaponStatusText(weapon)}) • Klik Kiri tembak`, 'gold');
    } else if (weapon === 'sword') {
      showToast(`⚔️ Long Sword siap! (Durability ${inventory.weapons.sword.durability}/${inventory.weapons.sword.maxDurability})`, 'gold');
    }
  }
  return true;
}

function populateAnimDrawer() {
  if (!activeChar || !ui.animGrid) return;
  ui.animGrid.innerHTML = '';
  for (const item of activeChar.clipNames) {
    const btn = document.createElement('button');
    btn.className = 'anim-pill-btn';
    btn.dataset.suffix = item.suffix;
    btn.textContent = item.suffix.replace(/_/g, ' ');
    btn.title = item.fullName;
    btn.addEventListener('click', () => triggerDirectAnim(item.suffix));
    ui.animGrid.appendChild(btn);
  }
}

function highlightDrawerAnim(suffix) {
  if (!ui.animGrid) return;
  ui.animGrid.querySelectorAll('.anim-pill-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.suffix === suffix);
  });
}

function triggerDirectAnim(suffix) {
  if (!activeChar) return;
  resetCombatState();
  exitVehicleIfAny();
  activeChar.isSitting = false;
  activeChar.isSleeping = suffix === 'Sleep';
  activeChar.isDead = suffix === 'Death';
  manualPreviewLock = true;

  const loopingSet = new Set([
    'Idle', 'Walk', 'Run', 'Sit_Idle', 'Sleep', 'Push',
    'Climb_Stairs', 'Climb_Ladder', 'Carry_Idle', 'Carry_Walk',
    'Ride_Horse', 'Ride_Motorcycle', 'Drive_Car',
  ]);
  const isLoop = loopingSet.has(suffix);
  const clampEnd = suffix === 'Death' || suffix === 'Sit';

  // Auto-show matching hand prop for preview
  if (suffix.startsWith('Pistol')) activeChar.setProp('pistol');
  else if (suffix.startsWith('Shotgun')) activeChar.setProp('shotgun');
  else if (suffix.startsWith('Bow')) activeChar.setProp('bow');
  else if (suffix.startsWith('Slash')) activeChar.setProp('sword');
  else if (suffix === 'Chop_Tree' || suffix === 'Hoe') activeChar.setProp('axe');
  else activeChar.setProp('none');

  playSoundForAnim(suffix);
  if (mp) mp.sendAction('anim', { suffix });
  activeChar.play(suffix, {
    loop: isLoop,
    forceRestart: true,
    clampWhenFinished: clampEnd,
    onComplete: () => {
      if (!clampEnd) {
        manualPreviewLock = false;
        activeChar.setProp(currentWeapon === 'none' ? 'none' : currentWeapon);
        activeChar.play('Idle');
      }
    },
  });

  if (suffix === 'Wave' && companionChar) {
    companionReact('Wave', `${companionChar.displayName} melambai balik! 👋`);
  }
}

function playSoundForAnim(suffix) {
  if (suffix === 'Angry') sfx.angry();
  else if (suffix === 'Sad') sfx.sad();
  else if (suffix === 'Wave') sfx.wave();
  else if (suffix === 'Surprised') sfx.surprised();
  else if (suffix === 'Death') sfx.death();
  else if (suffix === 'Pistol_Shoot') sfx.pistol();
  else if (suffix === 'Shotgun_Shoot') sfx.shotgun();
  else if (suffix === 'Bow_Shoot') sfx.bow();
  else if (suffix.includes('Reload')) sfx.reload();
  else if (suffix.startsWith('Punch')) sfx.punch();
  else if (suffix.startsWith('Slash')) sfx.slash();
  else if (suffix === 'Chop_Tree' || suffix === 'Hoe') sfx.chop();
}

function companionReact(suffix, toastMsg = '') {
  if (!companionChar || companionChar.inVehicle) return;
  const dx = activeChar.root.position.x - companionChar.root.position.x;
  const dz = activeChar.root.position.z - companionChar.root.position.z;
  companionChar.facingAngle = Math.atan2(dx, dz);
  companionChar.root.rotation.y = companionChar.facingAngle;
  companionChar.npcReactionTimer = 2.6;
  companionChar.play(suffix, {
    loop: false,
    forceRestart: true,
    onComplete: () => companionChar.play('Idle'),
  });
  if (toastMsg) showToast(toastMsg, suffix === 'Angry' ? 'hot' : 'gold');
}

// ============================================================================
// 4. COMBAT, SHOOTING, EMOTES & CONTEXTUAL WORLD INTERACTIONS
// ============================================================================
function applyMeleeHit(isSword, hitIndex) {
  if (!activeChar) return;
  const forward = new THREE.Vector3(Math.sin(activeChar.facingAngle), 0, Math.cos(activeChar.facingAngle));
  const isFinisher = hitIndex > 0;
  let connected = false;

  // Check melee hit (Punch / Long Sword cleave) on ALL living Goblin enemies in front arc!
  if (enemyManager && isCombatScene()) {
    const mods = skillTree.getModifiers();
    const reach = isSword ? 2.55 * mods.swordReachMult : 2.05;
    const minDot = (isSword && mods.swordReachMult > 1.0) ? -0.45 : -0.15;
    for (const en of enemyManager.getLivingEnemies()) {
      const toEn = en.root.position.clone().sub(activeChar.root.position);
      toEn.y = 0;
      const dist = toEn.length();
      if (dist <= reach * (0.9 + en.scale * 0.15)) {
        const dot = dist > 0.01 ? toEn.clone().divideScalar(dist).dot(forward) : 1.0;
        if (dot > minDot) {
          connected = true;
          handleEnemyDamage(
            en,
            isSword ? 'sword' : 'none',
            isFinisher,
            enemyManager.getHitCenter(en),
            toEn.lengthSq() > 0.001 ? toEn.normalize() : forward
          );
          if (!isSword) break; // Punch hits single target; Long Sword cleaves multiple Goblins!
        }
      }
    }
  }

  // Check melee hit on Training Dummy at the exact Active Hit Frame!
  if (world && world.dummy) {
    const dist = activeChar.root.position.distanceTo(world.dummy.pos);
    if (dist < 2.35) {
      connected = true;
      world.dummy.wobbleAxis.copy(forward);
      const force = (isSword ? 11.5 : 8.5) * (isFinisher ? 1.28 : 1.0);
      world.dummy.wobbleVel = force;
      world.spawnParticles(
        world.dummy.pos.clone().add(new THREE.Vector3(0, 0.95, 0)),
        isFinisher ? 0xf97316 : 0xfbbf24,
        isFinisher ? 16 : 11,
        isFinisher ? 4.4 : 3.6,
        0.09
      );
      if (isSword && isFinisher) {
        addScore(20, '⚔️ Kombo Tebasan! +20', 'gold');
      } else if (!isSword && isFinisher) {
        addScore(15, '👊 Kombo Pukulan! +15', 'gold');
      } else {
        addScore(isSword ? 15 : 10, isSword ? '⚔️ Tebasan mantap! +15' : '👊 Pukulan telak! +10', 'good');
      }
    }
  }

  // Fun melee reaction if attacking right next to companion!
  if (companionChar && companionChar.root.visible && activeChar.root.position.distanceTo(companionChar.root.position) < 2.15) {
    connected = true;
    sfx.angry();
    companionReact('Angry', `💢 ${companionChar.displayName} marah! Wajah memerah & tanda !`);
  }

  // Crisp impact audio + subtle camera punch on hit frame!
  if (connected) {
    sfx.punch();
    combat.camShake = Math.max(combat.camShake, isFinisher ? 0.10 : 0.065);
    // Extra durability wear when blade strikes solid target!
    if (isSword && currentWeapon === 'sword') {
      handleSwordDurabilityWear(1);
    }
  }
}

function handleSwordDurabilityWear(cost = 1) {
  const res = inventory.consumeSwordDurability(cost);
  renderInventoryUI();
  if (res.lowWarning) {
    showToast(`⚠️ Long Sword hampir rusak (${res.durability}/${res.maxDurability})! Siapkan 1 🪵 untuk perbaikan di Tas (I)`, 'hot');
  } else if (res.broken) {
    sfx.death();
    if (world && activeChar) {
      world.spawnParticles(activeChar.root.position.clone().add(new THREE.Vector3(0, 0.72, 0)), 0xf43f5e, 18, 4.2, 0.09);
      world.syncPickupsWithInventory(inventory);
    }
    resetCombatState();
    setWeapon('none', true);
    showToast('💔 Long Sword rusak (0/25)! Perbaiki dengan 1 🪵 di Tas (I) atau ambil pedang baru di pulau!', 'hot');
  }
}

function startCombatAction(specKey) {
  const spec = COMBAT_SPECS[specKey];
  if (!spec || !activeChar) return;
  const animClip = spec.animClip || specKey;
  const act = activeChar.actions.get(animClip);
  const rawDur = act ? act.getClip().duration : 1.0;

  // Apply Skill Tree Reload Speed & Bow Fire Speed bonuses!
  const mods = skillTree.getModifiers();
  let effTimeScale = spec.timeScale;
  if (specKey === 'Shotgun_Reload') effTimeScale *= mods.shotgunReloadSpeedMult;
  else if (specKey === 'Pistol_Reload' || specKey === 'AK43_Reload') effTimeScale *= mods.rangedReloadSpeedMult;
  else if (specKey === 'Bow_Shoot') effTimeScale *= mods.bowFireSpeedMult;

  combat.active = true;
  combat.seqId += 1;
  const mySeq = combat.seqId;
  combat.clip = specKey;
  combat.spec = spec;
  combat.elapsed = 0;
  combat.duration = Math.max(0.22, rawDur / effTimeScale);
  combat.hitFired = (spec.hitTimes || []).map(() => false);
  combat.bufferedAttack = false;
  if (spec.type === 'melee') {
    combat.comboStep = spec.nextCombo;
    combat.comboResetTimer = 0.85;
  }

  activeChar.play(animClip, {
    loop: false,
    forceRestart: true,
    fade: specKey === 'AK43_Shoot' ? 0.03 : 0.07,
    timeScale: effTimeScale,
    onComplete: () => {
      if (combat.seqId !== mySeq) return;
      combat.active = false;
      combat.clip = null;
      combat.spec = null;
      if (combat.bufferedAttack) {
        combat.bufferedAttack = false;
        performPrimaryAttack(true);
        return;
      }
      if (spec.type === 'reload') {
        const loaded = inventory.finishReload(spec.weapon);
        activeChar.setProp(currentWeapon === 'none' ? 'none' : currentWeapon);
        renderInventoryUI();
        if (loaded > 0) {
          showToast(`🔄 Reload selesai! (+${loaded} peluru • ${inventory.getWeaponStatusText(spec.weapon)})`, 'good');
        }
      }
      activeChar.play('Idle', { fade: 0.12 });
    },
  });
}

function updateCombat(dt) {
  if (combat.camShake > 0) {
    combat.camShake = Math.max(0, combat.camShake - dt * 0.55);
  }
  if (!combat.active) {
    if (combat.comboResetTimer > 0) {
      combat.comboResetTimer -= dt;
      if (combat.comboResetTimer <= 0) {
        combat.comboResetTimer = 0;
        combat.comboStep = 0;
      }
    }
    return;
  }

  combat.elapsed += dt;
  const progress = combat.duration > 0 ? combat.elapsed / combat.duration : 1;
  const spec = combat.spec;

  // 1. Trigger Active Hit Frames at exact punch / sword-apex timestamps!
  if (spec.type === 'melee' && spec.hitTimes) {
    for (let i = 0; i < spec.hitTimes.length; i++) {
      if (!combat.hitFired[i] && progress >= spec.hitTimes[i]) {
        combat.hitFired[i] = true;
        if (i > 0) playSoundForAnim(combat.clip); // second swing swoosh on combo hit #2
        applyMeleeHit(spec.isSword, i);
      }
    }
  }

  // 2. Consume buffered follow-up attack (or AK-43 full-auto hold!) seamlessly at Cancel Window!
  const akAutoContinue = currentWeapon === 'ak43'
    && (autoFireHeld || keys.has('KeyF'))
    && spec.type === 'ranged'
    && ui.invModal.classList.contains('hidden');
  if ((combat.bufferedAttack || akAutoContinue) && progress >= spec.cancelAt) {
    combat.bufferedAttack = false;
    combat.active = false;
    performPrimaryAttack(true);
    return;
  }

  // 3. Safety completion guard in case mixer timing lags slightly
  if (progress >= 1.02) {
    combat.active = false;
    combat.clip = null;
    combat.spec = null;
    if (activeChar && !activeChar.isDead) activeChar.play('Idle', { fade: 0.12 });
  }
}

function performPrimaryAttack(fromBuffer = false) {
  if (!activeChar || activeChar.inVehicle || activeChar.isDead || sceneTransitioning) return;

  // ACTION LOCK + INPUT BUFFERING:
  // Never cut off or restart an ongoing attack from frame 0!
  // If clicked near the back half (>= bufferStart), queue 1 follow-up combo/shot cleanly.
  if (combat.active && !fromBuffer) {
    const progress = combat.duration > 0 ? combat.elapsed / combat.duration : 0;
    if (combat.spec && progress >= combat.spec.bufferStart) {
      combat.bufferedAttack = true;
    }
    return;
  }

  // Check weapon ownership, durability & ammo limits before attacking!
  const check = inventory.canAttack(currentWeapon);
  if (!check.ok) {
    if (check.reason === 'need_reload') {
      performReload();
    } else if (check.reason === 'no_ammo') {
      sfx.step();
      showToast(
        currentWeapon === 'bow'
          ? '⚠️ Anak panah habis! Ambil Quiver Panah 🏹 di pulau (E)'
          : '⚠️ Amunisi habis! Ambil Pack Amunisi 📦 di pulau (E)',
        'hot'
      );
    } else if (check.reason === 'broken') {
      showToast('💔 Long Sword rusak! Perbaiki dengan 1 🪵 di Tas (I) atau ambil pedang baru!', 'hot');
    } else {
      showToast('🔒 Ambil senjata terlebih dahulu di pulau (tekan E)!', 'hot');
    }
    return;
  }

  manualPreviewLock = false;
  activeChar.isSitting = false;
  activeChar.isSleeping = false;

  const forward = new THREE.Vector3(Math.sin(activeChar.facingAngle), 0, Math.cos(activeChar.facingAngle));

  if (isRangedWeapon()) {
    inventory.consumeAmmo(currentWeapon);
    syncBowArrowVisuals();
    renderInventoryUI();
    // Raycast directly to exact cursor/crosshair 3D aim point (works at ANY distance & height!)
    const { point: targetPt } = computeAimTarget(aimState.mouseNdc);
    const flatAim = new THREE.Vector3(
      targetPt.x - activeChar.root.position.x,
      0,
      targetPt.z - activeChar.root.position.z
    );
    if (flatAim.lengthSq() > 0.001) {
      flatAim.normalize();
      activeChar.facingAngle = Math.atan2(flatAim.x, flatAim.z);
      activeChar.root.rotation.y = activeChar.facingAngle;
    } else {
      flatAim.copy(forward);
    }

    const specMap = { pistol: 'Pistol_Shoot', shotgun: 'Shotgun_Shoot', ak43: 'AK43_Shoot', bow: 'Bow_Shoot' };
    const specKey = specMap[currentWeapon];
    const animClip = COMBAT_SPECS[specKey].animClip || specKey;
    activeChar.setProp(currentWeapon);
    if (currentWeapon === 'bow') activeChar.hideNockedArrow(0.35);
    if (currentWeapon === 'ak43') sfx.ak43();
    else playSoundForAnim(animClip);
    startCombatAction(specKey);

    const defaultMuzzle = activeChar.root.position.clone()
      .add(new THREE.Vector3(0, 0.74, 0))
      .addScaledVector(flatAim, 0.45);
    const muzzle = activeChar.getWeaponMuzzleWorldPos(currentWeapon, defaultMuzzle);
    const exactShotDir = targetPt.clone().sub(muzzle).normalize();

    const mods = skillTree.getModifiers();
    const pellets = currentWeapon === 'shotgun' ? (5 + mods.shotgunExtraPellets) : 1;
    for (let i = 0; i < pellets; i++) {
      const spread = currentWeapon === 'shotgun'
        ? (i === 0 ? 0.0 : 0.085)
        : (currentWeapon === 'ak43' ? 0.022 : 0.0);
      const dir = exactShotDir.clone();
      if (spread > 0) {
        dir.x += (Math.random() - 0.5) * spread;
        dir.y += (Math.random() - 0.5) * spread * 0.6;
        dir.z += (Math.random() - 0.5) * spread;
        dir.normalize();
      }
      const envShot = getOutdoorEnv();
      if (envShot) {
        const shotWeapon = currentWeapon;
        envShot.spawnProjectile(
          muzzle,
          dir,
          shotWeapon,
          () => {
            stats.targets += 1;
            sfx.targetHit();
            addScore(20, '🎯 Target kena! +20 Skor', 'gold');
          },
          () => {
            sfx.punch();
            addScore(10, '💥 Boneka latihan terkena! +10 Skor', 'good');
          },
          () => {
            sfx.angry();
            companionReact('Angry', `💢 ${companionChar.displayName} marah ditembak!`);
          },
          (en, hitPos, shotVel) => {
            handleEnemyDamage(en, shotWeapon, false, hitPos, shotVel);
          }
        );
      }
    }
    if (getOutdoorEnv()) {
      const env = getOutdoorEnv();
      env.spawnMuzzleFlash(muzzle, exactShotDir, currentWeapon);
      env.spawnParticles(muzzle, 0xfde047, currentWeapon === 'shotgun' ? 11 : (currentWeapon === 'ak43' ? 6 : 5), 2.5, 0.06, 2.5);
    }
    if (currentWeapon === 'shotgun') combat.camShake = Math.max(combat.camShake, 0.08);
    else if (currentWeapon === 'ak43') combat.camShake = Math.max(combat.camShake, 0.032);
    if (mp) {
      mp.sendAction('shoot', {
        weapon: currentWeapon,
        origin: [muzzle.x, muzzle.y, muzzle.z],
        dir: [exactShotDir.x, exactShotDir.y, exactShotDir.z],
      });
      mp.sendAction('anim', { suffix: animClip });
    }
    return;
  }

  // Melee: Combo Chain (Punch -> Punch_Combo, Slash -> Slash_Combo) with timed Hit Frames!
  const isSword = currentWeapon === 'sword';
  const clip = isSword
    ? (combat.comboStep === 0 ? 'Slash' : 'Slash_Combo')
    : (combat.comboStep === 0 ? 'Punch' : 'Punch_Combo');
  activeChar.setProp(isSword ? 'sword' : 'none');
  playSoundForAnim(clip);
  if (mp) mp.sendAction('anim', { suffix: clip });
  startCombatAction(clip);
  if (isSword) {
    handleSwordDurabilityWear(1);
  }
}

function performReload() {
  if (!activeChar || activeChar.inVehicle || activeChar.isDead || sceneTransitioning) return;
  if (combat.active) return; // Don't cancel an active shot or reload mid-animation
  const rCheck = inventory.canReload(currentWeapon);
  if (!rCheck.ok) {
    if (rCheck.reason === 'mag_full') {
      showToast('✅ Magasin sudah penuh!');
    } else if (rCheck.reason === 'no_reserve') {
      showToast('⚠️ Cadangan peluru kosong! Ambil Pack Amunisi 📦 di pulau (E)', 'hot');
    } else {
      showToast('ℹ️ Reload hanya untuk Pistol, Shotgun, atau AK-43');
    }
    return;
  }
  const reloadSpec = currentWeapon === 'ak43'
    ? 'AK43_Reload'
    : (currentWeapon === 'shotgun' ? 'Shotgun_Reload' : 'Pistol_Reload');
  activeChar.setProp(currentWeapon);
  sfx.reload();
  startCombatAction(reloadSpec);
}

// ============================================================================
// ACTIVE ULTIMATE WEAPON SKILLS [X] (Unlocked via Tier 3 Skill Tree!)
// ============================================================================
function performWeaponSkill() {
  if (!activeChar || activeChar.inVehicle || activeChar.isDead || rpg.isDown || sceneTransitioning) return;
  const sk = skillTree.getActiveSkillForWeapon(currentWeapon);
  if (!sk) {
    showToast('🌳 Buka Skill Ultimate Tier 3 untuk senjata ini di Skill Tree (tekan K)!', 'gold');
    return;
  }
  if (sk.cooldown > 0.05) {
    showToast(`⏳ ${sk.shortName} masih cooldown (${sk.cooldown.toFixed(1)} detik)!`);
    return;
  }
  if (rpg.mp < SKILL_MP_COST) {
    showToast(`💙 Mana tidak cukup (butuh ${SKILL_MP_COST} MP)! Tekan J untuk MP Potion (Low)`, 'hot');
    return;
  }
  rpg.spendMp(SKILL_MP_COST);
  syncRpgUI(true);

  const mods = skillTree.getModifiers();

  // 1. SWORD ULTIMATE [X]: Tebasan Badai 360° (Area Slash Wave hitting ALL surrounding Goblins!)
  if (sk.id === 'sword_aoe') {
    const check = inventory.canAttack('sword');
    if (!check.ok) {
      showToast('💔 Long Sword rusak! Perbaiki dengan 1 🪵 di Tas (I)!', 'hot');
      return;
    }
    skillTree.cooldowns.sword = mods.swordAoeCooldown;
    resetCombatState();
    activeChar.setProp('sword');
    sfx.slashWave();
    combat.camShake = Math.max(combat.camShake, 0.20);
    activeChar.play('Slash_Combo', {
      loop: false,
      forceRestart: true,
      fade: 0.06,
      timeScale: 1.55,
      onComplete: () => {
        if (!activeChar.isDead) activeChar.play('Idle', { fade: 0.12 });
      },
    });

    const center = activeChar.root.position.clone();
    const envSkill = getOutdoorEnv();
    if (envSkill) {
      envSkill.spawnSlashWave(center, mods.swordAoeRadius, 0xfbbf24);
      envSkill.spawnParticles(center.clone().add(new THREE.Vector3(0, 0.65, 0)), 0xfde047, 24, 5.8, 0.10, 6.0);
    }

    let hitCount = 0;
    if (enemyManager && isCombatScene()) {
      for (const en of enemyManager.getLivingEnemies()) {
        const toEn = en.root.position.clone().sub(center);
        toEn.y = 0;
        const dist = toEn.length();
        if (dist <= mods.swordAoeRadius + 0.55 * en.scale) {
          hitCount += 1;
          const kDir = dist > 0.01 ? toEn.divideScalar(dist) : new THREE.Vector3(0, 0, 1);
          handleEnemyDamage(en, 'sword', true, enemyManager.getHitCenter(en), kDir, mods.swordAoeDamageMult, true);
        }
      }
    }
    handleSwordDurabilityWear(2);
    showToast(`🌪️ TEBASAN BADAI AREA! (${hitCount} Goblin terkena • Radius ${mods.swordAoeRadius.toFixed(1)}m)`, 'gold');
    renderWeaponHotbar();
    return;
  }

  // 2. SHOTGUN ULTIMATE [X]: Super Shell (10 Blazing Pellets + Massive Knockback!)
  if (sk.id === 'sg_blast') {
    const check = inventory.canAttack('shotgun');
    if (!check.ok) {
      if (check.reason === 'need_reload') performReload();
      else showToast('⚠️ Amunisi Shotgun habis! Ambil Pack Shotgun di pulau (E)', 'hot');
      return;
    }
    inventory.consumeAmmo('shotgun');
    renderInventoryUI();
    skillTree.cooldowns.shotgun = mods.shotgunBlastCooldown;

    const { point: targetPt } = computeAimTarget(aimState.mouseNdc);
    const flatAim = new THREE.Vector3(targetPt.x - activeChar.root.position.x, 0, targetPt.z - activeChar.root.position.z);
    if (flatAim.lengthSq() > 0.001) {
      flatAim.normalize();
      activeChar.facingAngle = Math.atan2(flatAim.x, flatAim.z);
      activeChar.root.rotation.y = activeChar.facingAngle;
    }
    activeChar.setProp('shotgun');
    sfx.superShell();
    combat.camShake = Math.max(combat.camShake, 0.22);
    startCombatAction('Shotgun_Shoot');

    const fallbackMuzzle = activeChar.root.position.clone().add(new THREE.Vector3(0, 0.74, 0)).addScaledVector(flatAim, 0.45);
    const muzzle = activeChar.getWeaponMuzzleWorldPos('shotgun', fallbackMuzzle);
    const exactShotDir = targetPt.clone().sub(muzzle).normalize();

    for (let i = 0; i < mods.shotgunBlastPellets; i++) {
      const dir = exactShotDir.clone();
      const spread = i === 0 ? 0.0 : 0.13;
      if (spread > 0) {
        dir.x += (Math.random() - 0.5) * spread;
        dir.y += (Math.random() - 0.5) * spread * 0.55;
        dir.z += (Math.random() - 0.5) * spread;
        dir.normalize();
      }
      const envSg = getOutdoorEnv();
      if (envSg) {
        envSg.spawnProjectile(
          muzzle, dir, 'shotgun',
          () => { stats.targets += 1; sfx.targetHit(); addScore(20); },
          () => sfx.punch(),
          null,
          (en, hitPos, shotVel) => {
            handleEnemyDamage(en, 'shotgun', true, hitPos, shotVel, mods.shotgunBlastDamageMult, false);
          }
        );
      }
    }
    const envSgFx = getOutdoorEnv();
    if (envSgFx) {
      envSgFx.spawnMuzzleFlash(muzzle, exactShotDir, 'shotgun');
      envSgFx.spawnParticles(muzzle, 0xf97316, 22, 4.8, 0.085, 3.0);
    }
    showToast('☄️ SUPER SHELL! 10 Pellet Api diluncurkan!', 'gold');
    renderWeaponHotbar();
    return;
  }

  // 3. RANGED ULTIMATE [X]: Tembakan Kipas (5× Guaranteed CRIT Volley for Pistol / AK-43 / Bow!)
  if (sk.id === 'gun_volley') {
    const check = inventory.canAttack(currentWeapon);
    if (!check.ok) {
      if (check.reason === 'need_reload') performReload();
      else showToast('⚠️ Amunisi habis! Ambil Pack Amunisi di pulau (E)', 'hot');
      return;
    }
    const shotWeapon = currentWeapon;
    inventory.consumeAmmo(shotWeapon);
    syncBowArrowVisuals();
    renderInventoryUI();
    skillTree.cooldowns.ranged = mods.gunVolleyCooldown;

    const { point: targetPt } = computeAimTarget(aimState.mouseNdc);
    const flatAim = new THREE.Vector3(targetPt.x - activeChar.root.position.x, 0, targetPt.z - activeChar.root.position.z);
    if (flatAim.lengthSq() > 0.001) {
      flatAim.normalize();
      activeChar.facingAngle = Math.atan2(flatAim.x, flatAim.z);
      activeChar.root.rotation.y = activeChar.facingAngle;
    }
    const specMap = { pistol: 'Pistol_Shoot', ak43: 'AK43_Shoot', bow: 'Bow_Shoot' };
    activeChar.setProp(shotWeapon);
    if (shotWeapon === 'bow') { activeChar.hideNockedArrow(0.35); sfx.bow(); }
    else if (shotWeapon === 'ak43') sfx.ak43();
    else sfx.pistol();
    combat.camShake = Math.max(combat.camShake, 0.14);
    startCombatAction(specMap[shotWeapon]);

    const fallbackMuzzle = activeChar.root.position.clone().add(new THREE.Vector3(0, 0.74, 0)).addScaledVector(flatAim, 0.45);
    const muzzle = activeChar.getWeaponMuzzleWorldPos(shotWeapon, fallbackMuzzle);
    const baseDir = targetPt.clone().sub(muzzle).normalize();
    const upAxis = new THREE.Vector3(0, 1, 0);

    const count = mods.gunVolleyCount;
    for (let i = 0; i < count; i++) {
      const fanAng = ((i - (count - 1) / 2) * 0.085);
      const dir = baseDir.clone().applyAxisAngle(upAxis, fanAng).normalize();
      const envFan = getOutdoorEnv();
      if (envFan) {
        envFan.spawnProjectile(
          muzzle, dir, shotWeapon,
          () => { stats.targets += 1; sfx.targetHit(); addScore(20); },
          () => sfx.punch(),
          null,
          (en, hitPos, shotVel) => {
            handleEnemyDamage(en, shotWeapon, true, hitPos, shotVel, mods.gunVolleyDamageMult, true);
          }
        );
      }
    }
    const envFanFx = getOutdoorEnv();
    if (envFanFx) {
      envFanFx.spawnMuzzleFlash(muzzle, baseDir, shotWeapon);
      envFanFx.spawnParticles(muzzle, 0xfde047, 16, 4.0, 0.08, 2.5);
    }
    showToast(`⚡ TEMBAKAN KIPAS! 5× CRIT diluncurkan!`, 'gold');
    renderWeaponHotbar();
  }
}

function summonHorse() {
  if (!activeChar || sceneTransitioning || rpg.isDown) return;
  if (currentScene === 'house_heru') {
    showToast('🐎 Tidak bisa memanggil kuda di dalam rumah! Keluar dulu (E).', 'hot');
    return;
  }
  if (!playerHorse || !playerHorse.ready) {
    showToast('🐎 Sedang menyiapkan Kuda Putih...');
    return;
  }
  if (activeChar.inVehicle?.id === 'horse') {
    playerHorse.rearingTimer = 1.38;
    playerHorse.play('Rear', { loop: false, forceRestart: true, fade: 0.08, timeScale: 1.05, clampWhenFinished: true });
    sfx.vehicleHop();
    showToast('🐎 Hiyaa! Kuda Putih siap berlari!', 'gold');
    return;
  }
  if (activeChar.inVehicle) exitVehicleIfAny();
  const env = getOutdoorEnv();
  const ok = playerHorse.summonNear(activeChar.root.position, activeChar.facingAngle, env);
  if (ok) {
    sfx.wave();
    setTimeout(() => sfx.vehicleHop(), 140);
    showToast('🐎 Kuda Putih dipanggil! Tekan E di dekatnya untuk menunggangi!', 'gold');
  }
}

function exitVehicleIfAny() {
  if (!activeChar || !activeChar.inVehicle) return;
  const v = activeChar.inVehicle;
  v.speed = 0;
  activeChar.inVehicle = null;
  const side = new THREE.Vector3(Math.cos(v.group.rotation.y) * 1.45, 0, -Math.sin(v.group.rotation.y) * 1.45);
  activeChar.root.position.copy(v.group.position).add(side);
  const env = getOutdoorEnv();
  if (env) {
    const gInfo = env.getExactGroundHeight
      ? env.getExactGroundHeight(activeChar.root.position.x, activeChar.root.position.z)
      : env.getGroundHeight(activeChar.root.position.x, activeChar.root.position.z);
    activeChar.root.position.y = gInfo.y;
  }
  activeChar.setProp(currentWeapon === 'none' ? 'none' : currentWeapon);
  activeChar.play('Idle');
  sfx.vehicleHop();
  showToast(`Turun dari ${v.label.replace('Naik ', '')}`);
}

function findNearestInteractable() {
  if (!activeChar || sceneTransitioning) return null;
  if (activeChar.inVehicle) {
    return { type: 'exit_vehicle', label: `Turun dari ${activeChar.inVehicle.label.replace('Naik ', '')}` };
  }
  const p = activeChar.root.position;
  let best = null;
  let bestD = 999;

  // Interior Rumah Heru Interactions!
  if (currentScene === 'house_heru' && interior) {
    const dExit = p.distanceTo(interior.exitDoorPos);
    if (dExit < 2.2 && dExit < bestD) {
      bestD = dExit;
      best = { type: 'exit_house', label: 'Buka Pintu & Keluar ke Pekarangan 🏡' };
    }
    const dBed = p.distanceTo(interior.bed.pos);
    if (dBed < 2.2 && dBed < bestD) {
      bestD = dBed;
      best = { type: 'house_bed', label: activeChar.isSleeping ? 'Bangun dari Kasur' : 'Tidur di Kasur Heru 😴' };
    }
    const dSofa = p.distanceTo(interior.sofa.pos);
    if (dSofa < 2.1 && dSofa < bestD) {
      bestD = dSofa;
      best = { type: 'house_sofa', label: activeChar.isSitting ? 'Berdiri dari Sofa' : 'Duduk di Sofa 🪑' };
    }
    return best;
  }

  // Grand Savana Open-World Interactions (Random Ammo Packs & Hometown Return Gate!)
  if (currentScene === 'savana' && savana) {
    for (const pk of savana.pickups) {
      if (!pk.available) continue;
      const d = Math.hypot(p.x - pk.pos.x, p.z - pk.pos.z);
      if (d < 2.65 && d < bestD) {
        bestD = d;
        best = { type: 'pickup', target: pk, label: pk.label };
      }
    }
    if (best && best.type === 'pickup') return best;

    if (savana.returnGate) {
      const g = savana.returnGate.pos;
      const dGate = Math.hypot(p.x - g.x, p.z - g.z);
      if (dGate < 3.6) {
        return { type: 'exit_savana', label: 'Kembali ke Pekarangan Rumah Heru 🏡' };
      }
    }
    if (playerHorse && playerHorse.ready && playerHorse.root.visible) {
      const dH = p.distanceTo(playerHorse.root.position);
      if (dH < 2.8) {
        return { type: 'vehicle', target: playerHorse.vehicle, label: playerHorse.vehicle.label };
      }
    }
    return null;
  }

  if (!world) return null;

  // Priority: Collectible 3D Weapons & Ammo Packs on the island!
  for (const pk of world.pickups) {
    if (!pk.available) continue;
    const d = p.distanceTo(pk.pos);
    if (d < 2.25 && d < bestD) {
      bestD = d;
      best = { type: 'pickup', target: pk, label: pk.label };
    }
  }
  if (best && best.type === 'pickup') return best;

  // Priority: South Path Travel Gate & Signpost -> Grand Savana (1.28 km²)!
  if (world.savanaGate) {
    const dGate = Math.hypot(p.x - world.savanaGate.pos.x, p.z - world.savanaGate.pos.z);
    const dSign = Math.hypot(p.x - world.savanaGate.signPos.x, p.z - world.savanaGate.signPos.z);
    if (dGate < 3.6 || dSign < 2.3) {
      return { type: 'enter_savana', label: 'Pergi ke Padang Savana & Danau 🌿' };
    }
  }

  // Priority: Rumah Heru Front Porch Doorway!
  if (world.house) {
    const dHouse = Math.hypot(p.x - world.house.doorWorldPos.x, p.z - world.house.doorWorldPos.z);
    if (dHouse < 2.65) {
      return { type: 'enter_house', label: 'Buka Pintu & Masuk Rumah Heru 🏠' };
    }
  }

  // Trees
  for (const tr of world.trees) {
    if (tr.felled) continue;
    const d = p.distanceTo(tr.pos);
    if (d < 2.35 && d < bestD) {
      bestD = d;
      best = { type: 'tree', target: tr, label: `Tebang Pohon (${tr.hp}/${tr.maxHp})` };
    }
  }
  // Crops
  for (const cr of world.crops) {
    if (!cr.ready) continue;
    const d = p.distanceTo(cr.pos);
    if (d < 2.3 && d < bestD) {
      bestD = d;
      best = { type: 'crop', target: cr, label: cr.type === 'hoe' ? 'Cangkul & Panen Gandum' : 'Petik Buah Berry' };
    }
  }
  // Vehicles (including summoned/grazing White Horse!)
  for (const vh of world.vehicles) {
    const d = p.distanceTo(vh.group.position);
    if (d < 2.5 && d < bestD) {
      bestD = d;
      best = { type: 'vehicle', target: vh, label: vh.label };
    }
  }
  if (playerHorse && playerHorse.ready && playerHorse.root.visible) {
    const dH = p.distanceTo(playerHorse.root.position);
    if (dH < 2.8 && dH < bestD) {
      bestD = dH;
      best = { type: 'vehicle', target: playerHorse.vehicle, label: playerHorse.vehicle.label };
    }
  }
  // Park Bench
  if (world.bench) {
    const d = p.distanceTo(world.bench.pos);
    if (d < 2.1 && d < bestD) {
      bestD = d;
      best = { type: 'bench', label: activeChar.isSitting ? 'Berdiri dari Bangku' : 'Duduk di Bangku Taman' };
    }
  }
  // Camp Bed
  if (world.bed) {
    const d = p.distanceTo(world.bed.pos);
    if (d < 2.1 && d < bestD) {
      bestD = d;
      best = { type: 'bed', label: activeChar.isSleeping ? 'Bangun Tidur' : 'Tidur di Kasur Kemah' };
    }
  }
  // Companion NPC
  if (companionChar && companionChar.root.visible && !companionChar.inVehicle) {
    const d = p.distanceTo(companionChar.root.position);
    if (d < 2.4 && d < bestD) {
      bestD = d;
      best = { type: 'npc', label: `Sapa ${companionChar.displayName}` };
    }
  }
  return best;
}

function triggerInteract() {
  const it = findNearestInteractable();
  if (!it || !activeChar) return;
  manualPreviewLock = false;
  activeChar.isDead = false;

  if (it.type === 'exit_vehicle') {
    exitVehicleIfAny();
    return;
  }

  if (it.type === 'enter_house') {
    enterHouseHeru();
    return;
  }

  if (it.type === 'exit_house') {
    exitHouseHeru();
    return;
  }

  if (it.type === 'enter_savana') {
    enterSavanaFromIsland();
    return;
  }

  if (it.type === 'exit_savana') {
    exitSavanaToIsland();
    return;
  }

  if (it.type === 'house_bed' && interior) {
    if (activeChar.isSleeping) {
      activeChar.isSleeping = false;
      activeChar.root.position.set(-1.35, 0, -1.85);
      activeChar.play('Idle');
    } else {
      activeChar.isSleeping = true;
      activeChar.isSitting = false;
      activeChar.setProp('none');
      activeChar.root.position.copy(interior.bed.sleepPos);
      activeChar.facingAngle = interior.bed.sleepRotY;
      activeChar.root.rotation.y = activeChar.facingAngle;
      activeChar.play('Sleep', { loop: true, forceRestart: true });
      const healed = rpg.heal(rpg.maxHp);
      syncRpgUI();
      if (healed > 0) {
        sfx.heal();
        showToast(`😴 Tidur nyenyak di Rumah Heru! HP pulih penuh (+${healed} HP)`, 'good');
      } else {
        showToast('😴 Tidur nyenyak di kasur Rumah Heru!', 'good');
      }
    }
    return;
  }

  if (it.type === 'house_sofa' && interior) {
    if (activeChar.isSitting) {
      activeChar.isSitting = false;
      activeChar.root.position.set(1.5, 0, -0.35);
      activeChar.play('Idle');
    } else {
      activeChar.isSitting = true;
      activeChar.isSleeping = false;
      activeChar.setProp('none');
      activeChar.root.position.copy(interior.sofa.seatPos);
      activeChar.facingAngle = interior.sofa.seatRotY;
      activeChar.root.rotation.y = activeChar.facingAngle;
      activeChar.play('Sit', {
        loop: false,
        forceRestart: true,
        onComplete: () => {
          if (activeChar.isSitting) activeChar.play('Sit_Idle', { loop: true });
        },
      });
      showToast('🪑 Duduk santai di sofa ruang tamu!');
    }
    return;
  }

  const pickupEnv = getOutdoorEnv();
  if (it.type === 'pickup' && pickupEnv) {
    const pk = it.target;
    resetCombatState();
    activeChar.facingAngle = Math.atan2(pk.pos.x - activeChar.root.position.x, pk.pos.z - activeChar.root.position.z);
    activeChar.root.rotation.y = activeChar.facingAngle;

    let res;
    if (pk.kind === 'weapon') {
      res = inventory.pickupWeapon(pk.weaponId);
      if (res.ok) {
        pickupEnv.collectPickup(pk);
        pickupEnv.spawnParticles(pk.pos.clone().add(new THREE.Vector3(0, 0.55, 0)), pk.color, 18, 4.0, 0.09);
        sfx.harvest();
        syncBowArrowVisuals();
        addScore(25, res.message, 'gold');
        // Auto-equip newly picked-up weapon if currently unarmed (or if just replaced broken sword!)
        if (currentWeapon === 'none' || res.repaired) {
          setWeapon(pk.weaponId, true);
        } else {
          renderInventoryUI();
        }
      }
    } else if (pk.kind === 'ammo') {
      res = inventory.pickupAmmo(pk.ammoKey, pk.amount);
      if (res.ok) {
        pickupEnv.collectPickup(pk);
        pickupEnv.spawnParticles(pk.pos.clone().add(new THREE.Vector3(0, 0.45, 0)), pk.color, 14, 3.6, 0.08);
        sfx.reload();
        syncBowArrowVisuals();
        addScore(10, res.message, 'good');
        renderInventoryUI();
      } else {
        showToast(res.message, 'hot');
        return;
      }
    }

    activeChar.play('Pick_Ground', {
      loop: false,
      forceRestart: true,
      fade: 0.08,
      timeScale: 1.45,
      onComplete: () => {
        activeChar.setProp(currentWeapon === 'none' ? 'none' : currentWeapon);
        syncBowArrowVisuals();
        activeChar.play('Idle', { fade: 0.12 });
      },
    });
    return;
  }

  if (it.type === 'tree') {
    const tr = it.target;
    activeChar.facingAngle = Math.atan2(tr.pos.x - activeChar.root.position.x, tr.pos.z - activeChar.root.position.z);
    activeChar.root.rotation.y = activeChar.facingAngle;
    activeChar.setProp('axe');
    sfx.chop();
    tr.hp -= 1;
    tr.shakeTime = 0.35;
    world.spawnParticles(tr.pos.clone().add(new THREE.Vector3(0, 0.9, 0)), 0xb45309, 10, 3.2, 0.1);
    if (tr.hp <= 0) {
      tr.felled = true;
      tr.regrowTimer = 12;
      inventory.materials.wood += 1;
      addScore(15, '🪵 Pohon tumbang! +1 Kayu (+15 Skor)', 'good');
      renderInventoryUI();
    } else {
      showToast(`🪓 Menebang pohon... (${tr.hp}x lagi)`);
    }
    activeChar.play('Chop_Tree', {
      loop: false,
      forceRestart: true,
      onComplete: () => {
        activeChar.setProp(currentWeapon === 'none' ? 'none' : currentWeapon);
        activeChar.play('Idle');
      },
    });
    return;
  }

  if (it.type === 'crop') {
    const cr = it.target;
    activeChar.facingAngle = Math.atan2(cr.pos.x - activeChar.root.position.x, cr.pos.z - activeChar.root.position.z);
    activeChar.root.rotation.y = activeChar.facingAngle;
    const isHoe = cr.type === 'hoe';
    activeChar.setProp(isHoe ? 'axe' : 'none');
    sfx.harvest();
    cr.ready = false;
    cr.regrowTimer = 10;
    cr.plants.scale.setScalar(0.05);
    inventory.materials.crop += 1;
    world.spawnParticles(cr.pos.clone().add(new THREE.Vector3(0, 0.5, 0)), 0xfde047, 14, 3.4, 0.09);
    addScore(12, '🌾 Panen berhasil! +1 Panen (+12 Skor)', 'gold');
    renderInventoryUI();
    activeChar.play(isHoe ? 'Hoe' : 'Pick_Ground', {
      loop: false,
      forceRestart: true,
      onComplete: () => {
        activeChar.setProp(currentWeapon === 'none' ? 'none' : currentWeapon);
        activeChar.play('Idle');
      },
    });
    return;
  }

  if (it.type === 'vehicle') {
    const vh = it.target;
    resetCombatState();
    activeChar.isSitting = false;
    activeChar.isSleeping = false;
    activeChar.inVehicle = vh;
    activeChar.setProp('none');
    activeChar.play(vh.anim, { loop: true, fade: 0.15 });
    sfx.vehicleHop();
    showToast(`🚀 ${vh.label}! Gunakan WASD untuk berkendara (E untuk turun)`, 'gold');
    return;
  }

  if (it.type === 'bench') {
    if (activeChar.isSitting) {
      activeChar.isSitting = false;
      activeChar.play('Idle');
    } else {
      activeChar.isSitting = true;
      activeChar.isSleeping = false;
      activeChar.setProp('none');
      activeChar.root.position.copy(world.bench.seatPos);
      activeChar.facingAngle = world.bench.seatRotY;
      activeChar.root.rotation.y = activeChar.facingAngle;
      activeChar.play('Sit', {
        loop: false,
        forceRestart: true,
        onComplete: () => {
          if (activeChar.isSitting) activeChar.play('Sit_Idle', { loop: true });
        },
      });
      showToast('🪑 Duduk santai di bangku taman');
    }
    return;
  }

  if (it.type === 'bed') {
    if (activeChar.isSleeping) {
      activeChar.isSleeping = false;
      activeChar.root.position.y = 0;
      activeChar.play('Idle');
    } else {
      activeChar.isSleeping = true;
      activeChar.isSitting = false;
      activeChar.setProp('none');
      activeChar.root.position.copy(world.bed.sleepPos);
      activeChar.facingAngle = world.bed.sleepRotY;
      activeChar.root.rotation.y = activeChar.facingAngle;
      activeChar.play('Sleep', { loop: true, forceRestart: true });
      const healed = rpg.heal(rpg.maxHp);
      syncRpgUI();
      if (healed > 0) {
        sfx.heal();
        showToast(`😴 Istirahat di kasur kemah! HP pulih penuh (+${healed} HP)`, 'good');
      } else {
        showToast('😴 Selamat tidur! (Mata terpejam ◡ ◡)', 'good');
      }
    }
    return;
  }

  if (it.type === 'npc') {
    activeChar.facingAngle = Math.atan2(
      companionChar.root.position.x - activeChar.root.position.x,
      companionChar.root.position.z - activeChar.root.position.z
    );
    activeChar.root.rotation.y = activeChar.facingAngle;
    sfx.wave();
    activeChar.play('Wave', { loop: false, forceRestart: true, onComplete: () => activeChar.play('Idle') });
    companionReact('Wave', `👋 ${companionChar.displayName} menyapa balik!`);
  }
}

// ============================================================================
// 5. INPUT LISTENERS (Keyboard + Mouse + HUD Buttons)
// ============================================================================
const keys = new Set();

window.addEventListener('keydown', (e) => {
  // Pause game hotkeys while typing in multiplayer chat input!
  if (document.activeElement === ui.chatInput) {
    if (e.code === 'Escape') ui.chatInput.blur();
    return;
  }
  if (e.code === 'Enter') {
    e.preventDefault();
    ui.chatInput.focus();
    return;
  }

  const code = e.code;
  if (['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(code)) {
    e.preventDefault();
  }
  keys.add(code);

  if (e.repeat) return;
  if (code === 'Escape') {
    if (!ui.invModal.classList.contains('hidden')) toggleInventoryModal(false);
    if (ui.skillModal && !ui.skillModal.classList.contains('hidden')) toggleSkillModal(false);
    if (ui.savanaMapModal && !ui.savanaMapModal.classList.contains('hidden')) toggleSavanaMapModal(false);
    if (ui.emotePopover && !ui.emotePopover.classList.contains('hidden')) {
      ui.emotePopover.classList.add('hidden');
      if (ui.btnEmoteToggle) ui.btnEmoteToggle.classList.remove('open');
    }
    if (!ui.helpModal.classList.contains('hidden')) ui.helpModal.classList.add('hidden');
    return;
  }
  if (code === 'KeyM') {
    toggleSavanaMapModal();
    return;
  }
  if (code === 'KeyI' || code === 'KeyB') {
    toggleInventoryModal();
    return;
  }
  if (code === 'KeyK') {
    toggleSkillModal();
    return;
  }
  if (!ui.invModal.classList.contains('hidden')) return;
  if (ui.skillModal && !ui.skillModal.classList.contains('hidden')) return;
  if (ui.savanaMapModal && !ui.savanaMapModal.classList.contains('hidden')) return;
  if (code === 'Tab') {
    setActiveCharacter(activeChar?.id === 'heru' ? 'iqbal' : 'heru');
  } else if (code === 'KeyE') {
    triggerInteract();
  } else if (code === 'KeyH') {
    useQuickPotion('hp');
  } else if (code === 'KeyJ') {
    useQuickPotion('mp');
  } else if (code === 'KeyX') {
    performWeaponSkill();
  } else if (code === 'KeyF') {
    performPrimaryAttack();
  } else if (code === 'KeyR') {
    performReload();
  } else if (code === 'Digit0') {
    setWeapon('none');
  } else if (code === 'Digit1') {
    setWeapon('sword');
  } else if (code === 'Digit2') {
    setWeapon('pistol');
  } else if (code === 'Digit3') {
    setWeapon('shotgun');
  } else if (code === 'Digit4') {
    setWeapon('ak43');
  } else if (code === 'Digit5') {
    setWeapon('bow');
  } else if (code === 'Digit6') {
    triggerDirectAnim('Wave');
  } else if (code === 'Digit7') {
    triggerDirectAnim('Angry');
    showToast('💢 Marah! Wajah memerah + tanda !', 'hot');
  } else if (code === 'Digit8') {
    triggerDirectAnim('Sad');
    showToast('😢 Sedih! Air mata 3D aktif');
  } else if (code === 'Digit9') {
    triggerDirectAnim('Surprised');
  } else if (code === 'KeyG') {
    triggerDirectAnim('Sleep');
    showToast('😴 Mode tidur (Kelopak mata ◡ ◡)');
  } else if (code === 'KeyQ') {
    triggerDirectAnim('Death');
    showToast('💀 KO! Mata X X aktif (gerak WASD untuk bangkit)', 'hot');
  } else if (code === 'KeyV') {
    summonHorse();
  } else if (code === 'Space' && activeChar && activeChar.inVehicle?.id === 'horse' && activeChar.inVehicle.onGround && !rpg.isDown) {
    activeChar.inVehicle.onGround = false;
    activeChar.inVehicle.velY = 6.8;
    sfx.jump();
  } else if (code === 'Space' && activeChar && activeChar.onGround && !activeChar.inVehicle && !rpg.isDown) {
    manualPreviewLock = false;
    resetCombatState();
    activeChar.isSitting = false;
    activeChar.isSleeping = false;
    activeChar.isDead = false;
    activeChar.onGround = false;
    activeChar.velocity.y = 6.2;
    sfx.jump();
    const envJump = getOutdoorEnv();
    if (envJump) envJump.spawnParticles(activeChar.root.position.clone().add(new THREE.Vector3(0, 0.08, 0)), 0xe2e8f0, 7, 1.8, 0.08, 2);
    activeChar.play('Jump', { loop: false, forceRestart: true, fade: 0.07 });
  }
});

window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => { autoFireHeld = false; keys.clear(); });

// Mouse orbit, live aim reticle tracking & click-to-shoot on canvas
let pointerDownPos = { x: 0, y: 0 };
let pointerDownBtn = -1;

function updateMouseCoords(e) {
  aimState.mousePx.x = e.clientX;
  aimState.mousePx.y = e.clientY;
  aimState.mouseNdc.x = (e.clientX / window.innerWidth) * 2 - 1;
  aimState.mouseNdc.y = -(e.clientY / window.innerHeight) * 2 + 1;
  if (isRangedWeapon()) {
    ui.crosshair.style.left = `${e.clientX}px`;
    ui.crosshair.style.top = `${e.clientY}px`;
  }
}

renderer.domElement.addEventListener('pointerdown', (e) => {
  updateMouseCoords(e);
  pointerDownBtn = e.button;
  pointerDownPos = { x: e.clientX, y: e.clientY };
  // When holding a ranged weapon: Left-Click shoots immediately on release, Right/Middle-Click orbits camera!
  if (!isRangedWeapon() || e.button === 2 || e.button === 1) {
    camState.dragging = true;
    camState.lastX = e.clientX;
    camState.lastY = e.clientY;
  } else if (e.button === 0 && isRangedWeapon()) {
    autoFireHeld = true;
    // Instant crisp shot on Left-Click press while aiming (hold for AK-43 full-auto!)
    performPrimaryAttack();
  }
});

window.addEventListener('pointermove', (e) => {
  updateMouseCoords(e);
  if (!camState.dragging) return;
  const dx = e.clientX - camState.lastX;
  const dy = e.clientY - camState.lastY;
  camState.lastX = e.clientX;
  camState.lastY = e.clientY;
  camState.yaw -= dx * 0.0065;
  camState.pitch = Math.max(-0.08, Math.min(1.15, camState.pitch + dy * 0.0055));
});

window.addEventListener('pointerup', (e) => {
  if (e.button === 0) autoFireHeld = false;
  const wasDragging = camState.dragging;
  camState.dragging = false;
  const moved = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
  // For unarmed / sword: short Left-Click triggers punch/slash
  if (wasDragging && !isRangedWeapon() && moved < 6 && pointerDownBtn === 0 && e.target === renderer.domElement) {
    performPrimaryAttack();
  }
  pointerDownBtn = -1;
});
renderer.domElement.addEventListener('wheel', (e) => {
  camState.distance = Math.max(2.1, Math.min(11.5, camState.distance + e.deltaY * 0.0035));
}, { passive: true });
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());

// HUD button bindings
if (ui.mpBadge) ui.mpBadge.addEventListener('click', () => {
  if (navigator.clipboard) {
    navigator.clipboard.writeText(window.location.href).catch(() => {});
  }
  showToast('🔗 Link disalin! Buka tab baru atau akses dari HP/PC lain di Wi-Fi sama', 'gold');
});
ui.chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const txt = ui.chatInput.value.trim();
  if (txt && mp) mp.sendChat(txt);
  ui.chatInput.value = '';
  ui.chatInput.blur();
});
if (ui.btnHeru) ui.btnHeru.addEventListener('click', () => setActiveCharacter('heru'));
if (ui.btnIqbal) ui.btnIqbal.addEventListener('click', () => setActiveCharacter('iqbal'));
if (ui.charNameToggle) {
  ui.charNameToggle.addEventListener('click', () => setActiveCharacter(activeChar?.id === 'heru' ? 'iqbal' : 'heru'));
}
let mapHoverCoord = null;
if (ui.savanaFullmapCanvas) {
  ui.savanaFullmapCanvas.addEventListener('pointermove', (e) => {
    const rect = ui.savanaFullmapCanvas.getBoundingClientRect();
    mapHoverCoord = canvasToWorldCoord(e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height);
    if (ui.mapCoordText && activeChar) {
      const p = activeChar.root.position;
      ui.mapCoordText.textContent = `Posisi: X ${Math.round(p.x)}, Y ${Math.round(p.y)}, Z ${Math.round(p.z)} • Kursor: X ${mapHoverCoord.x}, Z ${mapHoverCoord.z}`;
    }
  });
  ui.savanaFullmapCanvas.addEventListener('pointerleave', () => {
    mapHoverCoord = null;
    if (ui.mapCoordText && activeChar) {
      const p = activeChar.root.position;
      ui.mapCoordText.textContent = `Posisi: X ${Math.round(p.x)}, Y ${Math.round(p.y)}, Z ${Math.round(p.z)}`;
    }
  });
}
if (ui.btnMap) ui.btnMap.addEventListener('click', () => toggleSavanaMapModal());
if (ui.btnSummonHorse) ui.btnSummonHorse.addEventListener('click', () => summonHorse());
if (ui.savanaMinimap) ui.savanaMinimap.addEventListener('click', () => toggleSavanaMapModal(true));
if (ui.btnCloseMap) ui.btnCloseMap.addEventListener('click', () => toggleSavanaMapModal(false));
if (ui.savanaMapModal) {
  ui.savanaMapModal.addEventListener('click', (e) => {
    if (e.target === ui.savanaMapModal) toggleSavanaMapModal(false);
  });
}
if (ui.btnSpawnClone) ui.btnSpawnClone.addEventListener('click', async () => {
  if (clonedNpcs.length >= 6) {
    // Cleanly dispose all cloned NPCs!
    for (const c of clonedNpcs) c.dispose();
    clonedNpcs = [];
    if (ui.btnSpawnClone) ui.btnSpawnClone.textContent = '👥 +NPC (0/6)';
    showToast('🧹 Semua NPC clone dibersihkan (.dispose())!', 'good');
    return;
  }
  const idx = clonedNpcs.length;
  const isIqbal = idx % 2 === 1;
  const clone = new StikmanCharacter(
    `clone_${idx}`,
    isIqbal ? 'Kapten Iqbal' : 'Heru',
    isIqbal ? '/models/karakter/kapten_iqbal.glb' : '/models/karakter/heru.glb',
    isIqbal ? 'iqbal_' : 'heru_'
  );
  await clone.load();
  const ang = (idx / 6) * Math.PI * 2 + 0.5;
  const rad = 3.2 + (idx % 2) * 0.8;
  clone.root.position.set(Math.cos(ang) * rad, 0, Math.sin(ang) * rad);
  clone.facingAngle = Math.atan2(-Math.cos(ang), -Math.sin(ang));
  clone.root.rotation.y = clone.facingAngle;
  scene.add(clone.root);
  const demoAnims = ['Wave', 'Idle', 'Punch', 'Angry', 'Walk', 'Sad'];
  clone.play(demoAnims[idx % demoAnims.length], { loop: true, fade: 0 });
  clonedNpcs.push(clone);
  ui.btnSpawnClone.textContent = clonedNpcs.length >= 6 ? '🧹 Hapus NPC (6/6)' : `👥 +NPC (${clonedNpcs.length}/6)`;
  sfx.wave();
  showToast(`👥 NPC Clone #${clonedNpcs.length} (Shared VRAM — 0 tekstur baru!)`, 'gold');
});
if (ui.btnSound) ui.btnSound.addEventListener('click', () => {
  sfx.enabled = !sfx.enabled;
  ui.btnSound.textContent = sfx.enabled ? '🔊 Suara' : '🔇 Bisu';
  ui.btnSound.classList.toggle('active', sfx.enabled);
});
if (ui.btnCamReset) ui.btnCamReset.addEventListener('click', () => {
  camState.yaw = activeChar ? activeChar.facingAngle + Math.PI : 0.25;
  camState.pitch = 0.34;
  camState.distance = 4.4;
});
ui.btnInventory.addEventListener('click', () => toggleInventoryModal());
if (ui.btnPotionHp) ui.btnPotionHp.addEventListener('click', () => useQuickPotion('hp'));
if (ui.btnPotionMp) ui.btnPotionMp.addEventListener('click', () => useQuickPotion('mp'));
if (ui.btnQuickHeal) ui.btnQuickHeal.addEventListener('click', () => useQuickPotion('hp'));
if (ui.btnSkillTree) ui.btnSkillTree.addEventListener('click', () => toggleSkillModal());
if (ui.btnSpPill) ui.btnSpPill.addEventListener('click', () => toggleSkillModal(true));
if (ui.btnCloseSkill) ui.btnCloseSkill.addEventListener('click', () => toggleSkillModal(false));
if (ui.skillModal) {
  ui.skillModal.addEventListener('click', (e) => {
    if (e.target === ui.skillModal) toggleSkillModal(false);
  });
}
if (ui.btnResetSkills) {
  ui.btnResetSkills.addEventListener('click', () => {
    const refunded = skillTree.resetAll();
    if (refunded <= 0) return;
    rpg.skillPoints += refunded;
    inventory.applySkillBonuses(skillTree.getModifiers(), { grantBonusDelta: false });
    sfx.reload();
    syncRpgUI(true);
    renderInventoryUI();
    renderSkillTreeModal();
    showToast(`🔄 Skill Tree di-reset! +${refunded} Skill Point dikembalikan`, 'gold');
  });
}
ui.btnCloseInv.addEventListener('click', () => toggleInventoryModal(false));
if (ui.invTabs) {
  ui.invTabs.querySelectorAll('.rpg-bp-tab').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      invActiveTab = tabBtn.dataset.tab || 'all';
      ui.invTabs.querySelectorAll('.rpg-bp-tab').forEach((b) => b.classList.toggle('active', b === tabBtn));
      renderInventoryModal();
    });
  });
}
if (ui.invSearchInput) {
  ui.invSearchInput.addEventListener('input', () => {
    invSearchQuery = ui.invSearchInput.value || '';
    renderInventoryModal();
  });
}
if (ui.btnInvSort) {
  ui.btnInvSort.addEventListener('click', () => {
    const order = ['category', 'qty', 'name'];
    const labels = { category: '⇅ SORT', qty: '⇅ QTY', name: '⇅ A-Z' };
    invSortMode = order[(order.indexOf(invSortMode) + 1) % order.length];
    ui.btnInvSort.textContent = labels[invSortMode];
    renderInventoryModal();
  });
}
ui.invModal.addEventListener('click', (e) => {
  if (e.target === ui.invModal) toggleInventoryModal(false);
});
if (ui.btnAnimDrawer) ui.btnAnimDrawer.addEventListener('click', () => ui.animDrawer && ui.animDrawer.classList.toggle('hidden'));
if (ui.btnCloseDrawer) ui.btnCloseDrawer.addEventListener('click', () => ui.animDrawer && ui.animDrawer.classList.add('hidden'));
if (ui.btnResetSave) {
  ui.btnResetSave.addEventListener('click', () => {
    if (!confirm('Hapus semua data save & mulai permainan dari awal?')) return;
    isResettingSave = true;
    clearLocalSave();
    location.reload();
  });
}
if (ui.btnHelp) ui.btnHelp.addEventListener('click', () => ui.helpModal.classList.toggle('hidden'));
ui.btnCloseHelp.addEventListener('click', () => ui.helpModal.classList.add('hidden'));
ui.helpModal.addEventListener('click', (e) => {
  if (e.target === ui.helpModal) ui.helpModal.classList.add('hidden');
});
renderInventoryUI();
if (ui.btnEmoteToggle && ui.emotePopover) {
  ui.btnEmoteToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    const isHidden = ui.emotePopover.classList.toggle('hidden');
    ui.btnEmoteToggle.classList.toggle('open', !isHidden);
    if (!isHidden) {
      // Anchor popup cleanly right above the Emote button on any viewport width!
      const rect = ui.btnEmoteToggle.getBoundingClientRect();
      const popW = ui.emotePopover.offsetWidth || 216;
      const desiredLeft = Math.max(12, Math.min(window.innerWidth - popW - 12, rect.right - popW));
      ui.emotePopover.style.left = `${Math.round(desiredLeft)}px`;
      ui.emotePopover.style.transform = 'none';
      ui.emotePopover.style.bottom = `${Math.round(window.innerHeight - rect.top + 14)}px`;
    }
  });
  document.addEventListener('click', (e) => {
    if (
      !ui.emotePopover.classList.contains('hidden')
      && !ui.emotePopover.contains(e.target)
      && !ui.btnEmoteToggle.contains(e.target)
    ) {
      ui.emotePopover.classList.add('hidden');
      ui.btnEmoteToggle.classList.remove('open');
    }
  });
}
document.querySelectorAll('.emote-btn[data-emote]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const em = btn.dataset.emote;
    triggerDirectAnim(em);
    if (ui.emotePopover) ui.emotePopover.classList.add('hidden');
    if (ui.btnEmoteToggle) ui.btnEmoteToggle.classList.remove('open');
    if (em === 'Angry') showToast('💢 Marah! Wajah memerah + tanda !', 'hot');
    else if (em === 'Sad') showToast('😢 Sedih! Air mata 3D aktif');
    else if (em === 'Sleep') showToast('😴 Tidur (Kelopak mata ◡ ◡)');
    else if (em === 'Death') showToast('💀 KO! Mata X X aktif', 'hot');
  });
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ============================================================================
// 6. MAIN SIMULATION LOOP (60 FPS smooth physics, vehicles, NPC & camera)
// ============================================================================
const clock = new THREE.Clock();
let fpsFrames = 0;
let fpsAcc = 0;

function updatePlayer(dt) {
  if (!activeChar) return;

  // Automatic smooth walk-in during door-open scene transition!
  if (sceneTransitioning) {
    if (transitionWalkTarget) {
      const toDoor = transitionWalkTarget.clone().sub(activeChar.root.position);
      toDoor.y = 0;
      if (toDoor.length() > 0.12) {
        toDoor.normalize();
        activeChar.root.position.addScaledVector(toDoor, 2.2 * dt);
      }
    }
    return;
  }

  const moveF = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
  const moveR = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
  const isMoving = moveF !== 0 || moveR !== 0;

  // Vehicle Driving / Riding Mode!
  if (activeChar.inVehicle) {
    const vh = activeChar.inVehicle;
    const sprinting = keys.has('ShiftLeft') || keys.has('ShiftRight');
    const effMax = (vh.id === 'horse' && sprinting && vh.sprintSpeed) ? vh.sprintSpeed : vh.maxSpeed;
    const accel = moveF * (vh.id === 'horse' ? (sprinting ? 14.5 : 10.5) : 18.0);
    if (moveF !== 0) {
      vh.speed = THREE.MathUtils.clamp(vh.speed + accel * dt, -effMax * 0.45, effMax);
    } else {
      vh.speed *= Math.max(0, 1 - dt * 5.2);
      if (Math.abs(vh.speed) < 0.05) vh.speed = 0;
    }

    if (moveR !== 0 && (Math.abs(vh.speed) > 0.25 || vh.id === 'horse')) {
      const steerDir = vh.speed >= -0.05 ? 1 : -1;
      vh.group.rotation.y -= moveR * vh.turnSpeed * dt * steerDir;
    }

    const fwd = new THREE.Vector3(Math.sin(vh.group.rotation.y), 0, Math.cos(vh.group.rotation.y));
    const prevX = vh.group.position.x;
    const prevZ = vh.group.position.z;
    const nextX = prevX + fwd.x * vh.speed * dt;
    const nextZ = prevZ + fwd.z * vh.speed * dt;

    const isSav = currentScene === 'savana' && !!savana;
    if (isSav) {
      if (!savana.isWaterBlocked(nextX, nextZ) || savana.isWaterBlocked(prevX, prevZ)) {
        vh.group.position.x = nextX;
        vh.group.position.z = nextZ;
      } else {
        vh.speed *= 0.25;
      }
      vh.group.position.x = Math.max(-592, Math.min(592, vh.group.position.x));
      vh.group.position.z = Math.max(-592, Math.min(592, vh.group.position.z));
      if (savana.resolveObstacleCollision) savana.resolveObstacleCollision(vh.group.position, 0.75);
    } else if (world) {
      vh.group.position.x = nextX;
      vh.group.position.z = nextZ;
      const r = Math.hypot(vh.group.position.x, vh.group.position.z);
      if (r > 22.8) {
        vh.group.position.x *= 22.8 / r;
        vh.group.position.z *= 22.8 / r;
        vh.speed *= 0.3;
      }
      world.resolveHouseCollision(vh.group.position, false);
      if (world.resolveObstacleCollision) world.resolveObstacleCollision(vh.group.position, 0.65);
    }

    // Track exact ground height & jump gravity for White Horse!
    const envRide = getOutdoorEnv();
    const gRide = envRide
      ? (envRide.getExactGroundHeight ? envRide.getExactGroundHeight(vh.group.position.x, vh.group.position.z) : envRide.getGroundHeight(vh.group.position.x, vh.group.position.z))
      : { y: 0 };
    if (vh.id === 'horse') {
      if (!vh.onGround) {
        vh.velY -= 17.5 * dt;
        vh.group.position.y += vh.velY * dt;
        if (vh.group.position.y <= gRide.y) {
          vh.group.position.y = gRide.y;
          vh.velY = 0;
          vh.onGround = true;
        }
      } else {
        if (gRide.y >= vh.group.position.y) vh.group.position.y = gRide.y;
        else vh.group.position.y = THREE.MathUtils.lerp(vh.group.position.y, gRide.y, Math.min(1, dt * 20));
      }
    }

    // Spin wheels (car / motorcycle)
    for (const w of vh.wheels) w.rotation.x += vh.speed * dt * 2.8;

    // Mount character cleanly onto vehicle saddle/seat!
    const seatWorld = vh.seatOffset.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), vh.group.rotation.y);
    activeChar.root.position.copy(vh.group.position).add(seatWorld);
    activeChar.facingAngle = vh.group.rotation.y;
    activeChar.root.rotation.y = activeChar.facingAngle;
    return;
  }

  // On-foot Movement! (Lock movement while KO waiting for RPG respawn)
  if (rpg.isDown) return;
  if (isMoving) {
    manualPreviewLock = false;
    activeChar.isSitting = false;
    activeChar.isSleeping = false;
    activeChar.isDead = false;
    const desiredProp = currentWeapon === 'none' ? 'none' : currentWeapon;
    if (activeChar.activeProp !== desiredProp) activeChar.setProp(desiredProp);

    // Recovery move-cancel: once past moveCancelAt with no buffered follow-up, moving exits recovery smoothly!
    let moveSpeedMult = 1.0;
    if (combat.active && combat.spec) {
      const progress = combat.duration > 0 ? combat.elapsed / combat.duration : 1;
      if (!combat.bufferedAttack && progress >= combat.spec.moveCancelAt) {
        combat.active = false;
        combat.clip = null;
        combat.spec = null;
        activeChar.isOneShot = false;
        activeChar.onOneShotComplete = null;
      } else if (combat.spec.type === 'melee') {
        moveSpeedMult = 0.35; // Committed footwork step during Startup & Active frames
      }
    }

    // Camera-relative planar forward & right (camFwd x Up = (-camFwd.z, 0, camFwd.x))
    const camFwd = new THREE.Vector3(-Math.sin(camState.yaw), 0, -Math.cos(camState.yaw)).normalize();
    const camRight = new THREE.Vector3(-camFwd.z, 0, camFwd.x).normalize();
    const moveDir = new THREE.Vector3()
      .addScaledVector(camFwd, moveF)
      .addScaledVector(camRight, moveR)
      .normalize();

    const sprinting = keys.has('ShiftLeft') || keys.has('ShiftRight');
    const isSavana = currentScene === 'savana';
    const puddleSlow = (enemyManager && isCombatScene())
      ? enemyManager.getStickySlowFactor(activeChar.root.position)
      : 1.0;
    const slimeSlow = slimeSlowTimer > 0 ? Math.min(puddleSlow, 0.55) : puddleSlow;
    const speed = (isSavana ? (sprinting ? 12.5 : 5.0) : (sprinting ? 6.4 : 3.2)) * moveSpeedMult * slimeSlow;
    const prevX = activeChar.root.position.x;
    const prevZ = activeChar.root.position.z;
    const nextX = prevX + moveDir.x * speed * dt;
    const nextZ = prevZ + moveDir.z * speed * dt;

    if (isSavana && savana) {
      // Prevent walking from dry land/pier into deep lake/river water (allow walking cleanly on bridges & pier,
      // and allow escaping back to shore if an older save started in water!)
      const alreadyInWater = savana.isWaterBlocked(prevX, prevZ);
      if (alreadyInWater || !savana.isWaterBlocked(nextX, nextZ)) {
        activeChar.root.position.x = nextX;
        activeChar.root.position.z = nextZ;
      } else if (!savana.isWaterBlocked(nextX, prevZ)) {
        activeChar.root.position.x = nextX;
      } else if (!savana.isWaterBlocked(prevX, nextZ)) {
        activeChar.root.position.z = nextZ;
      } else if (waterToastCooldown <= 0) {
        waterToastCooldown = 2.6;
        showToast('🌊 Air danau/sungai terlalu dalam! Gunakan jembatan atau dermaga.');
      }
    } else {
      activeChar.root.position.x = nextX;
      activeChar.root.position.z = nextZ;
    }

    // Keep inside active scene boundaries (Island fence w/ South Savana corridor vs House vs 1.28km Savana)
    if (currentScene === 'house_heru' && interior) {
      interior.clampPosition(activeChar.root.position);
    } else if (isSavana && savana) {
      const bound = 595;
      activeChar.root.position.x = Math.max(-bound, Math.min(bound, activeChar.root.position.x));
      activeChar.root.position.z = Math.max(-bound, Math.min(bound, activeChar.root.position.z));
      if (savana.resolveObstacleCollision) {
        savana.resolveObstacleCollision(activeChar.root.position, 0.45);
      }
      if (
        savanaPortalCooldown <= 0
        && savana.returnGate
        && Math.abs(activeChar.root.position.x - savana.returnGate.pos.x) < 2.25
        && activeChar.root.position.z >= savana.returnGate.triggerZ
      ) {
        exitSavanaToIsland();
        return;
      }
    } else if (world) {
      const px = activeChar.root.position.x;
      const pz = activeChar.root.position.z;
      const inExitCorridor = Math.abs(px) < 2.2 && pz > 18.0;
      if (inExitCorridor) {
        activeChar.root.position.z = Math.min(26.6, pz);
        if (savanaPortalCooldown <= 0 && world.savanaGate && activeChar.root.position.z >= world.savanaGate.triggerZ) {
          enterSavanaFromIsland();
          return;
        }
      } else {
        const dist = Math.hypot(px, pz);
        if (dist > 23.6) {
          activeChar.root.position.x *= 23.6 / dist;
          activeChar.root.position.z *= 23.6 / dist;
        }
      }
      world.resolveHouseCollision(activeChar.root.position, false);
      if (world.resolveObstacleCollision) {
        world.resolveObstacleCollision(activeChar.root.position, 0.42);
      }
    }

    // Smooth shortest-angle yaw rotation toward movement direction (+Z forward!)
    const targetAng = Math.atan2(moveDir.x, moveDir.z);
    let diff = targetAng - activeChar.facingAngle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    activeChar.facingAngle += diff * Math.min(1, dt * 13);
    activeChar.root.rotation.y = activeChar.facingAngle;

    const env = getOutdoorEnv();
    const gInfo = env
      ? (env.getExactGroundHeight ? env.getExactGroundHeight(activeChar.root.position.x, activeChar.root.position.z) : env.getGroundHeight(activeChar.root.position.x, activeChar.root.position.z))
      : { y: 0, onStairs: false };
    if (activeChar.onGround && !activeChar.isOneShot) {
      if (gInfo.onStairs) {
        activeChar.play('Climb_Stairs', { loop: true, fade: 0.12 });
      } else {
        activeChar.play(sprinting ? 'Run' : 'Walk', { loop: true, fade: 0.12 });
      }
      activeChar.stepTimer -= dt;
      if (activeChar.stepTimer <= 0) {
        sfx.step();
        activeChar.stepTimer = sprinting ? 0.25 : 0.42;
        if (sprinting && env) {
          env.spawnParticles(activeChar.root.position.clone().add(new THREE.Vector3(0, 0.05, 0)), 0xd6d3d1, 2, 1.0, 0.06, 2);
        }
      }
    }
  } else if (activeChar.onGround && !activeChar.isOneShot && !manualPreviewLock && !activeChar.isSitting && !activeChar.isSleeping && !activeChar.isDead) {
    activeChar.play('Idle', { loop: true, fade: 0.16 });
  }

  // Vertical jump gravity + stair/porch/terrain height tracking (exact raycast for Savana so feet never sink!)
  const envFloor = getOutdoorEnv();
  const gInfo = envFloor
    ? (envFloor.getExactGroundHeight ? envFloor.getExactGroundHeight(activeChar.root.position.x, activeChar.root.position.z) : envFloor.getGroundHeight(activeChar.root.position.x, activeChar.root.position.z))
    : { y: 0, onStairs: false };
  let floorY = gInfo.y;
  if (activeChar.isSleeping) {
    floorY = (currentScene === 'house_heru' && interior) ? interior.bed.sleepPos.y : (world ? world.bed.sleepPos.y : 0.12);
  } else if (activeChar.isSitting) {
    floorY = (currentScene === 'house_heru' && interior) ? interior.sofa.seatPos.y : (world ? world.bench.seatPos.y : 0.08);
  }
  if (!activeChar.onGround) {
    activeChar.velocity.y -= 17.5 * dt;
    activeChar.root.position.y += activeChar.velocity.y * dt;
    if (activeChar.root.position.y <= floorY) {
      activeChar.root.position.y = floorY;
      activeChar.velocity.y = 0;
      activeChar.onGround = true;
      activeChar.isOneShot = false;
      activeChar.play(isMoving ? 'Walk' : 'Idle', { fade: 0.1 });
    }
  } else {
    // Snap upward immediately so feet NEVER clip inside rising sand/hills, lerp smoothly downhill!
    if (floorY >= activeChar.root.position.y) {
      activeChar.root.position.y = floorY;
    } else {
      activeChar.root.position.y = THREE.MathUtils.lerp(activeChar.root.position.y, floorY, Math.min(1, dt * 20));
    }
  }
}

function updateCompanion(dt) {
  if (!companionChar) return;
  if (companionChar.npcReactionTimer > 0) {
    companionChar.npcReactionTimer -= dt;
  } else if (activeChar && companionChar.currentSuffix === 'Idle') {
    // Gently turn to watch player when nearby
    const d = activeChar.root.position.distanceTo(companionChar.root.position);
    if (d < 6.0) {
      const targetAng = Math.atan2(
        activeChar.root.position.x - companionChar.root.position.x,
        activeChar.root.position.z - companionChar.root.position.z
      );
      let diff = targetAng - companionChar.facingAngle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      companionChar.facingAngle += diff * Math.min(1, dt * 3.5);
      companionChar.root.rotation.y = companionChar.facingAngle;
    }
  }
}

function updateCamera(dt) {
  if (!activeChar) return;
  const ranged = isRangedWeapon() && !activeChar.inVehicle;
  const targetShoulder = ranged ? 0.62 : 0.0;
  aimState.shoulderShift = THREE.MathUtils.lerp(aimState.shoulderShift, targetShoulder, Math.min(1, dt * 8));

  const focusY = activeChar.inVehicle ? 1.15 : (ranged ? 0.98 : 0.85);
  const camFwd = new THREE.Vector3(-Math.sin(camState.yaw), 0, -Math.cos(camState.yaw)).normalize();
  const camRight = new THREE.Vector3(-camFwd.z, 0, camFwd.x).normalize();

  const desiredTarget = activeChar.root.position.clone()
    .add(new THREE.Vector3(0, focusY, 0))
    .addScaledVector(camRight, aimState.shoulderShift);
  camState.targetPos.lerp(desiredTarget, Math.min(1, dt * 10));

  const effDist = currentScene === 'house_heru'
    ? Math.min(camState.distance, 3.8)
    : (ranged ? Math.min(camState.distance, 3.85) : camState.distance);
  let cx = camState.targetPos.x + Math.sin(camState.yaw) * Math.cos(camState.pitch) * effDist;
  let cy = Math.max(0.45, camState.targetPos.y + Math.sin(camState.pitch) * effDist);
  let cz = camState.targetPos.z + Math.cos(camState.yaw) * Math.cos(camState.pitch) * effDist;
  if (currentScene === 'house_heru') {
    cx = Math.max(-4.2, Math.min(4.2, cx));
    cy = Math.max(0.65, Math.min(3.55, cy));
    cz = Math.max(-3.6, Math.min(3.6, cz));
  }
  if (combat.camShake > 0.002) {
    cx += (Math.random() - 0.5) * combat.camShake;
    cy += (Math.random() - 0.5) * combat.camShake * 0.7;
  }
  camera.position.set(cx, cy, cz);
  camera.lookAt(camState.targetPos);
}

function updateAimVisuals(dt) {
  const show = activeChar && isRangedWeapon() && !activeChar.inVehicle && !activeChar.isDead && !activeChar.isSleeping;
  laserLine.visible = !!show;
  aimDot.visible = !!show;
  ui.crosshair.classList.toggle('hidden', !show);
  if (!show) return;

  const { point, locked } = computeAimTarget(aimState.mouseNdc);
  aimState.point.copy(point);
  aimState.locked = locked;
  ui.crosshair.classList.toggle('locked', locked);

  // Smoothly turn character toward cursor aim point when standing still!
  const isWalking = keys.has('KeyW') || keys.has('KeyA') || keys.has('KeyS') || keys.has('KeyD')
    || keys.has('ArrowUp') || keys.has('ArrowDown') || keys.has('ArrowLeft') || keys.has('ArrowRight');
  if (!isWalking && !manualPreviewLock) {
    const dx = point.x - activeChar.root.position.x;
    const dz = point.z - activeChar.root.position.z;
    if (dx * dx + dz * dz > 0.05) {
      const targetAng = Math.atan2(dx, dz);
      let diff = targetAng - activeChar.facingAngle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      activeChar.facingAngle += diff * Math.min(1, dt * 12);
      activeChar.root.rotation.y = activeChar.facingAngle;
    }
  }

  const fwd = new THREE.Vector3(Math.sin(activeChar.facingAngle), 0, Math.cos(activeChar.facingAngle));
  const fallbackMuzzle = activeChar.root.position.clone().add(new THREE.Vector3(0, 0.74, 0)).addScaledVector(fwd, 0.42);
  const muzzle = activeChar.getWeaponMuzzleWorldPos(currentWeapon, fallbackMuzzle);
  const posAttr = laserLine.geometry.attributes.position;
  posAttr.setXYZ(0, muzzle.x, muzzle.y, muzzle.z);
  posAttr.setXYZ(1, point.x, point.y, point.z);
  posAttr.needsUpdate = true;

  const col = locked ? 0x34d399 : (currentWeapon === 'bow' ? 0xfbbf24 : 0xf43f5e);
  laserMat.color.setHex(col);
  aimDotMat.color.setHex(col);
  aimDot.position.copy(point);
  aimDot.scale.setScalar(locked ? 1.35 : 0.9);
}

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, clock.getDelta());
  if (savanaPortalCooldown > 0) savanaPortalCooldown = Math.max(0, savanaPortalCooldown - dt);

  skillTree.updateCooldowns(dt);
  const skBtn = document.getElementById('btn-weapon-skill');
  if (skBtn) {
    const sk = skillTree.getActiveSkillForWeapon(currentWeapon);
    const cdEl = document.getElementById('skill-cd-txt');
    if (sk && cdEl) {
      const onCd = sk.cooldown > 0.05;
      skBtn.classList.toggle('on-cd', onCd);
      const nextTxt = onCd ? `${sk.cooldown.toFixed(1)}s` : 'SIAP';
      if (cdEl.textContent !== nextTxt) cdEl.textContent = nextTxt;
    }
  }

  const rpgTick = rpg.update(dt);
  if (rpgTick.respawned && activeChar) {
    activeChar.isDead = false;
    if (currentScene === 'island') {
      activeChar.root.position.set(-1.4, 0, 2.2);
    }
    activeChar.setProp(currentWeapon === 'none' ? 'none' : currentWeapon);
    activeChar.play('Idle', { loop: true, forceRestart: true });
    sfx.heal();
    if (world) world.spawnParticles(activeChar.root.position.clone().add(new THREE.Vector3(0, 0.8, 0)), 0x4ade80, 18, 3.8, 0.09);
    showToast('✨ Bangkit kembali di plaza dengan HP penuh!', 'good');
  }
  syncRpgUI();

  updateCombat(dt);
  updatePlayer(dt);
  updateCompanion(dt);
  if (characters.heru) characters.heru.update(dt);
  if (characters.iqbal) characters.iqbal.update(dt);
  for (const c of clonedNpcs) c.update(dt);
  if (mp) mp.update(dt, activeChar, currentWeapon);
  if (slimeSlowTimer > 0) slimeSlowTimer = Math.max(0, slimeSlowTimer - dt);
  if (waterToastCooldown > 0) waterToastCooldown = Math.max(0, waterToastCooldown - dt);
  if (enemyManager && isCombatScene()) {
    const canTargetPlayer = !!(activeChar && !rpg.isDown && !activeChar.inVehicle && !sceneTransitioning);
    const activeEnv = getOutdoorEnv();
    enemyManager.update(dt, activeChar?.root.position, canTargetPlayer, rpg.level, activeEnv, {
      onEnemyAggro: () => sfx.goblinTaunt(),
      onEnemyStartSlam: (en) => {
        if (en.species !== 'slime') sfx.goblinTaunt();
        else sfx.jump();
        if (en.tier === 'boss' || en.tier === 'elite') {
          showToast(`⚠️ ${en.title} melompat siap ${en.species === 'slime' ? 'SLIME SLAM' : 'JUMP-SLAM'}! Menghindar!`, 'hot');
        }
      },
      onSlimeSpitCast: () => sfx.bow(),
      onSlimeSpitHit: (en, dmg, pos) => {
        slimeSlowTimer = Math.max(slimeSlowTimer, 1.35);
        handlePlayerTakeDamage(en, dmg, false, pos);
      },
      onSlimeSprayStart: (en) => {
        sfx.goblinTaunt();
        showToast(`🌊 ${en.title} menyemburkan slime! Menghindar!`, 'hot');
      },
      onSlimePuddleCast: (en) => {
        sfx.groundSlam();
        combat.camShake = Math.max(combat.camShake, 0.22);
        showToast(`🟢 ${en.title} menyebarkan cairan slime lengket! Gerakan melambat!`, 'hot');
      },
      onSlimePuddleTick: (en, dmg, pos) => {
        slimeSlowTimer = Math.max(slimeSlowTimer, 0.85);
        handlePlayerTakeDamage(en, dmg, false, pos);
      },
      onEnemyHitPlayer: (en, dmg, isSlam, srcPos) => {
        handlePlayerTakeDamage(en, dmg, isSlam, srcPos);
      },
      onEnemyJumpSlamImpact: (en, impactPt, hitPlayer) => {
        sfx.groundSlam();
        const distCam = activeChar ? activeChar.root.position.distanceTo(impactPt) : 12;
        if (distCam < 14) {
          const shakeStrength = Math.max(0.06, 0.28 * (1 - distCam / 14));
          combat.camShake = Math.max(combat.camShake, shakeStrength);
        }
        if (hitPlayer) {
          handlePlayerTakeDamage(en, en.slamAtk, true, impactPt);
        }
      },
      onBossPhase2: (en) => {
        sfx.goblinTaunt();
        combat.camShake = Math.max(combat.camShake, 0.22);
        showToast(
          en.species === 'slime'
            ? `👑🟢 ${en.title} MURKA (FASE 2)! Semburan & cairan lengket makin ganas!`
            : `👑🔥 ${en.title} MURKA (FASE 2)! Hati-hati Shockwave 360° & Pasukan!`,
          'hot'
        );
      },
      onBossShockwaveImpact: (en, impactPt, hitPlayer) => {
        sfx.groundSlam();
        combat.camShake = Math.max(combat.camShake, 0.34);
        if (hitPlayer) {
          handlePlayerTakeDamage(en, Math.round(en.atk * 1.8), true, impactPt);
        }
      },
      onBossSummon: () => {
        sfx.goblinTaunt();
        showToast('👑 Goblin Chief memanggil 2 Goblin Pengintai!', 'hot');
      },
    });
  }
  if (world) {
    world.update(
      dt,
      (companionChar && companionChar.root.visible) ? companionChar.root.position : null,
      enemyManager ? enemyManager.getLivingEnemies() : null
    );
  }
  if (savana) {
    savana.update(dt, null, enemyManager ? enemyManager.getLivingEnemies() : null, activeChar ? activeChar.root.position : null);
    if (activeChar && currentScene === 'savana') {
      // Keep crisp dynamic directional shadows tracking player across the 1.28 km world (snapped every 2m to avoid jitter!)
      if (activeChar.root.position.distanceToSquared(sun.target.position) > 4.0) {
        sun.target.position.copy(activeChar.root.position);
        sun.position.copy(activeChar.root.position).add(new THREE.Vector3(55, 92, 48));
      }
      const bio = savana.detectBiome(activeChar.root.position.x, activeChar.root.position.z);
      if (bio.id !== currentSavanaBiomeId) {
        currentSavanaBiomeId = bio.id;
        if (ui.sceneBadge) ui.sceneBadge.textContent = bio.label;
        if (ui.minimapBiomeLabel) ui.minimapBiomeLabel.textContent = bio.label;
        showToast(`Memasuki area: ${bio.label}`, 'good');
      }
      mapDrawTimer += dt;
      if (mapDrawTimer >= 0.12) {
        mapDrawTimer = 0;
        refreshSavanaMaps(false);
      }
    }
  }
  if (playerHorse) {
    const ridingHorse = !!(activeChar && activeChar.inVehicle?.id === 'horse');
    playerHorse.update(dt, {
      isRidden: ridingHorse,
      speed: playerHorse.vehicle.speed,
      sprinting: keys.has('ShiftLeft') || keys.has('ShiftRight'),
      onGround: playerHorse.vehicle.onGround,
    });
  }
  if (interior) interior.update(dt);
  updateCamera(dt);
  if (enemyManager && isCombatScene()) {
    enemyManager.updateScreenUI(camera, activeChar?.root.position);
  }
  updateAimVisuals(dt);

  // Update contextual interaction prompt & HUD active animation readout
  if (activeChar) {
    const it = findNearestInteractable();
    currentInteractable = it;
    if (it) {
      ui.interactText.textContent = it.label;
      ui.interactPrompt.classList.remove('hidden');
    } else {
      ui.interactPrompt.classList.add('hidden');
    }

    const fullAnim = activeChar.getFullAnimName();
    if (ui.activeAnimName && ui.activeAnimName.textContent !== fullAnim) {
      ui.activeAnimName.textContent = fullAnim;
      highlightDrawerAnim(activeChar.currentSuffix);
    }
  }

  // FPS + Real-Time WebGL GPU Memory Telemetry (when shown)
  fpsFrames++;
  fpsAcc += dt;
  if (fpsAcc >= 0.5) {
    if (ui.fpsBadge) ui.fpsBadge.textContent = `${Math.round(fpsFrames / fpsAcc)} FPS`;
    if (ui.gpuMemText) {
      const mem = renderer.info.memory;
      const ren = renderer.info.render;
      const heapMb = performance.memory ? ` • JS ${Math.round(performance.memory.usedJSHeapSize / 1048576)}MB` : '';
      ui.gpuMemText.textContent = `Geo: ${mem.geometries} • Tex: ${mem.textures} • Calls: ${ren.calls}${heapMb}`;
    }
    fpsFrames = 0;
    fpsAcc = 0;
  }

  autoSaveTimer += dt;
  if (autoSaveTimer >= 4.0) {
    autoSaveTimer = 0;
    persistSave();
  }

  renderer.render(scene, camera);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') persistSave();
});

// Clean GPU teardown on page unload
window.addEventListener('beforeunload', () => {
  persistSave();
  if (mp) mp.dispose();
  unmountIslandEnemies();
  for (const c of clonedNpcs) c.dispose();
  if (playerHorse) playerHorse.dispose();
  if (characters.heru) characters.heru.dispose();
  if (characters.iqbal) characters.iqbal.dispose();
  disposeCharacterAssetCache();
  if (world) world.dispose();
  if (savana) savana.dispose();
  if (interior) interior.dispose();
  pmrem.dispose();
  renderer.dispose();
});

initCharacters().catch((err) => {
  console.error(err);
  ui.loadingStatus.textContent = `Gagal memuat model: ${err.message}`;
});
animate();
