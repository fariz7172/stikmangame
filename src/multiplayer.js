import * as THREE from 'three';
import { StikmanCharacter } from './character.js';

function createLabelSprite(text, bgColor = 'rgba(15, 23, 42, 0.85)', borderColor = '#38bdf8') {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  const draw = (label, chatLine = '') => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Optional chat bubble on top half
    if (chatLine) {
      ctx.font = 'bold 26px "Plus Jakarta Sans", sans-serif';
      const cw = Math.min(480, ctx.measureText(chatLine).width + 38);
      const cx = (canvas.width - cw) / 2;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
      ctx.strokeStyle = '#0ea5e9';
      ctx.lineWidth = 4;
      roundRect(ctx, cx, 6, cw, 48, 22);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(chatLine, canvas.width / 2, 31, cw - 24);
    }

    // Player nameplate pill on bottom half
    ctx.font = 'bold 28px "Plus Jakarta Sans", sans-serif';
    const w = Math.min(460, ctx.measureText(label).width + 42);
    const x = (canvas.width - w) / 2;
    ctx.fillStyle = bgColor;
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 4;
    roundRect(ctx, x, 66, w, 50, 24);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, canvas.width / 2, 91, w - 24);
  };

  draw(text);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.65, 0.41, 1);
  sprite.renderOrder = 20;

  return {
    sprite,
    update(label, chatLine = '') {
      draw(label, chatLine);
      tex.needsUpdate = true;
    },
    dispose() {
      tex.dispose();
      mat.dispose();
    },
  };
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const LOOP_ANIMS = new Set([
  'Idle', 'Walk', 'Run', 'Sit_Idle', 'Sleep', 'Push',
  'Climb_Stairs', 'Climb_Ladder', 'Carry_Idle', 'Carry_Walk',
  'Ride_Horse', 'Ride_Motorcycle', 'Drive_Car',
]);

export class MultiplayerClient {
  constructor(scene, callbacks = {}) {
    this.scene = scene;
    this.cb = callbacks;
    this.ws = null;
    this.connected = false;
    this.myId = null;
    this.myName = 'Kamu';
    this.myRoom = 'island';
    this.onlineCount = 1;
    this.remotes = new Map(); // id -> { state, charObj, targetPos, targetRy, label, chatTimer, loadingChar }
    this.sendTimer = 0;
    this.reconnectTimer = null;
    this.localBubble = createLabelSprite('Kamu', 'rgba(14, 165, 233, 0.85)', '#fde68a');
    this.localBubble.sprite.visible = false;
    this.localChatTimer = 0;
    this.scene.add(this.localBubble.sprite);
  }

  connect() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws`;
    try {
      this.ws = new WebSocket(url);
    } catch {
      this._scheduleReconnect();
      return;
    }

    this.ws.addEventListener('open', () => {
      this.connected = true;
      if (this.cb.onStatus) this.cb.onStatus(true, this.onlineCount);
    });

    this.ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      this._handleMessage(msg);
    });

    this.ws.addEventListener('close', () => {
      this.connected = false;
      this.onlineCount = 1;
      this.clearAllRemotes();
      if (this.cb.onStatus) this.cb.onStatus(false, 1);
      this._scheduleReconnect();
    });

    this.ws.addEventListener('error', () => {
      // Handled by close
    });
  }

  _scheduleReconnect() {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, 2500);
  }

  _handleMessage(msg) {
    if (msg.type === 'welcome') {
      this.myId = msg.id;
      this.myName = msg.state.name;
      this.onlineCount = msg.onlineCount || 1;
      if (this.cb.onWelcome) this.cb.onWelcome(msg.state);
      for (const p of msg.players || []) {
        this._spawnOrUpdateRemote(p);
      }
      if (this.cb.onStatus) this.cb.onStatus(true, this.onlineCount);
      return;
    }

    if (msg.type === 'player_join') {
      this.onlineCount = msg.onlineCount || (this.remotes.size + 2);
      this._spawnOrUpdateRemote(msg.state);
      if (this.cb.onStatus) this.cb.onStatus(true, this.onlineCount);
      if (this.cb.onPlayerJoin) this.cb.onPlayerJoin(msg.state);
      return;
    }

    if (msg.type === 'player_leave') {
      this.onlineCount = msg.onlineCount || Math.max(1, this.remotes.size);
      this._removeRemote(msg.id);
      if (this.cb.onStatus) this.cb.onStatus(true, this.onlineCount);
      if (this.cb.onPlayerLeave) this.cb.onPlayerLeave(msg.name || msg.id);
      return;
    }

    if (msg.type === 'state') {
      if (msg.id === this.myId) return;
      this._spawnOrUpdateRemote(msg.state);
      return;
    }

    if (msg.type === 'action') {
      if (msg.id === this.myId) return;
      if (msg.room && msg.room !== this.myRoom) return;
      const r = this.remotes.get(msg.id);
      if (r && r.charObj && msg.action === 'anim') {
        const suf = msg.payload.suffix;
        const clamp = suf === 'Death' || suf === 'Sit';
        r.charObj.play(suf, {
          loop: LOOP_ANIMS.has(suf),
          forceRestart: true,
          clampWhenFinished: clamp,
          onComplete: () => {
            if (!clamp && r.charObj) r.charObj.play('Idle');
          },
        });
      }
      if (this.cb.onRemoteAction) this.cb.onRemoteAction(msg);
      return;
    }

    if (msg.type === 'chat') {
      if (msg.id === this.myId) {
        this.localBubble.update(this.myName, msg.text);
        this.localBubble.sprite.visible = true;
        this.localChatTimer = 4.5;
      } else {
        const r = this.remotes.get(msg.id);
        if (r) {
          r.chatText = msg.text;
          r.chatTimer = 4.5;
          const charTitle = r.state.char === 'iqbal' ? 'Kapten Iqbal' : 'Heru';
          r.label.update(`${r.state.name} • ${charTitle}`, msg.text);
        }
      }
      if (this.cb.onChat) this.cb.onChat(msg);
    }
  }

  async _spawnOrUpdateRemote(state) {
    let entry = this.remotes.get(state.id);
    if (!entry) {
      const charTitle = state.char === 'iqbal' ? 'Kapten Iqbal' : 'Heru';
      const label = createLabelSprite(
        `${state.name} • ${charTitle}`,
        'rgba(15, 23, 42, 0.84)',
        state.char === 'iqbal' ? '#fbbf24' : '#38bdf8'
      );
      this.scene.add(label.sprite);

      entry = {
        state: { ...state },
        charObj: null,
        loadedCharType: null,
        loading: false,
        targetPos: new THREE.Vector3(state.x, state.y, state.z),
        targetRy: state.ry || 0,
        label,
        chatText: '',
        chatTimer: 0,
      };
      this.remotes.set(state.id, entry);
      await this._ensureRemoteModel(entry, state.char);
      if (entry.charObj) {
        entry.charObj.root.position.copy(entry.targetPos);
        entry.charObj.root.rotation.y = entry.targetRy;
      }
      return;
    }

    const prevChar = entry.state.char;
    const prevAnim = entry.state.anim;
    entry.state = { ...state };
    entry.targetPos.set(state.x, state.y, state.z);
    entry.targetRy = state.ry || 0;

    if (prevChar !== state.char && !entry.loading) {
      const charTitle = state.char === 'iqbal' ? 'Kapten Iqbal' : 'Heru';
      entry.label.update(`${state.name} • ${charTitle}`, entry.chatText);
      await this._ensureRemoteModel(entry, state.char);
    }

    if (entry.charObj) {
      entry.charObj.setProp(state.prop || 'none');
      if (state.anim && state.anim !== prevAnim) {
        const isLoop = LOOP_ANIMS.has(state.anim);
        const clamp = state.anim === 'Death' || state.anim === 'Sit';
        entry.charObj.play(state.anim, {
          loop: isLoop,
          forceRestart: !isLoop,
          clampWhenFinished: clamp,
          fade: 0.1,
        });
      }
    }
  }

  async _ensureRemoteModel(entry, charType) {
    if (entry.loading || entry.loadedCharType === charType) return;
    entry.loading = true;
    const oldObj = entry.charObj;
    const prevPos = oldObj ? oldObj.root.position.clone() : entry.targetPos.clone();
    const prevRot = oldObj ? oldObj.root.rotation.y : entry.targetRy;

    const isIqbal = charType === 'iqbal';
    const nextChar = new StikmanCharacter(
      `remote_${entry.state.id}`,
      isIqbal ? 'Kapten Iqbal' : 'Heru',
      isIqbal ? '/models/karakter/kapten_iqbal.glb' : '/models/karakter/heru.glb',
      isIqbal ? 'iqbal_' : 'heru_'
    );
    await nextChar.load();
    // Guard against player leaving while async load finished
    if (!this.remotes.has(entry.state.id)) {
      nextChar.dispose();
      return;
    }
    if (oldObj) oldObj.dispose();
    nextChar.root.position.copy(prevPos);
    nextChar.root.rotation.y = prevRot;
    nextChar.setProp(entry.state.prop || 'none');
    if (entry.state.anim) {
      nextChar.play(entry.state.anim, { loop: LOOP_ANIMS.has(entry.state.anim), fade: 0 });
    }
    this.scene.add(nextChar.root);
    entry.charObj = nextChar;
    entry.loadedCharType = charType;
    entry.loading = false;
  }

  _removeRemote(id) {
    const entry = this.remotes.get(id);
    if (!entry) return;
    if (entry.charObj) entry.charObj.dispose();
    if (entry.label) {
      this.scene.remove(entry.label.sprite);
      entry.label.dispose();
    }
    this.remotes.delete(id);
  }

  clearAllRemotes() {
    for (const id of Array.from(this.remotes.keys())) {
      this._removeRemote(id);
    }
  }

  setRoom(room) {
    this.myRoom = room;
    for (const entry of this.remotes.values()) {
      const sameRoom = (entry.state.room || 'island') === this.myRoom;
      if (entry.charObj) entry.charObj.root.visible = sameRoom;
      if (entry.label) entry.label.sprite.visible = sameRoom;
    }
  }

  sendState(activeChar, weapon) {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN || !activeChar) return;
    this.ws.send(JSON.stringify({
      type: 'state',
      char: activeChar.id,
      x: Number(activeChar.root.position.x.toFixed(3)),
      y: Number(activeChar.root.position.y.toFixed(3)),
      z: Number(activeChar.root.position.z.toFixed(3)),
      ry: Number(activeChar.facingAngle.toFixed(3)),
      anim: activeChar.currentSuffix || 'Idle',
      weapon,
      prop: activeChar.activeProp || 'none',
      inVehicle: activeChar.inVehicle ? activeChar.inVehicle.id : null,
      room: this.myRoom,
    }));
  }

  sendAction(action, payload = {}) {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'action', action, payload }));
  }

  sendChat(text) {
    const clean = String(text || '').trim();
    if (!clean) return;
    if (this.connected && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'chat', text: clean }));
    } else {
      // Offline solo fallback bubble
      this.localBubble.update(this.myName, clean);
      this.localBubble.sprite.visible = true;
      this.localChatTimer = 4.0;
    }
  }

  getRemoteList() {
    return Array.from(this.remotes.values()).filter((r) => r.charObj);
  }

  update(dt, activeChar, currentWeapon) {
    // 20 Hz state sync (every 50ms) -> ~2 KB/s per player!
    this.sendTimer += dt;
    if (this.sendTimer >= 0.05) {
      this.sendTimer = 0;
      this.sendState(activeChar, currentWeapon);
    }

    // Update local player floating speech bubble
    if (this.localChatTimer > 0 && activeChar) {
      this.localChatTimer -= dt;
      this.localBubble.sprite.position.set(
        activeChar.root.position.x,
        activeChar.root.position.y + 1.56,
        activeChar.root.position.z
      );
      if (this.localChatTimer <= 0) {
        this.localBubble.sprite.visible = false;
      }
    }

    // Smoothly interpolate all remote players at 60 FPS
    const alpha = Math.min(1, dt * 14);
    for (const entry of this.remotes.values()) {
      if (!entry.charObj) continue;
      const sameRoom = (entry.state.room || 'island') === this.myRoom;
      entry.charObj.root.visible = sameRoom;
      entry.label.sprite.visible = sameRoom;
      if (!sameRoom) continue;

      entry.charObj.root.position.lerp(entry.targetPos, alpha);
      let diff = entry.targetRy - entry.charObj.root.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      entry.charObj.root.rotation.y += diff * alpha;
      entry.charObj.update(dt);

      // Position nameplate right above remote player's head/cap
      entry.label.sprite.position.set(
        entry.charObj.root.position.x,
        entry.charObj.root.position.y + 1.52,
        entry.charObj.root.position.z
      );

      if (entry.chatTimer > 0) {
        entry.chatTimer -= dt;
        if (entry.chatTimer <= 0) {
          entry.chatText = '';
          const charTitle = entry.state.char === 'iqbal' ? 'Kapten Iqbal' : 'Heru';
          entry.label.update(`${entry.state.name} • ${charTitle}`, '');
        }
      }
    }
  }

  dispose() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.ws) this.ws.close();
    this.clearAllRemotes();
    this.scene.remove(this.localBubble.sprite);
    this.localBubble.dispose();
  }
}
