// Lightweight Web Audio API Synthesizer (zero external audio files needed)
class SoundFX {
  constructor() {
    this.ctx = null;
    this.enabled = true;
  }

  ensureCtx() {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  tone(freq, dur = 0.12, type = 'sine', vol = 0.14, freqEnd = null) {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (freqEnd !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + dur);
    }
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  noise(dur = 0.1, vol = 0.15, filterFreq = 1200) {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const bufLen = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufLen; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / bufLen);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const flt = ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(filterFreq, now);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(flt);
    flt.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
  }

  step() { this.noise(0.045, 0.045, 520); }
  jump() { this.tone(240, 0.16, 'triangle', 0.12, 540); }
  chop() { this.noise(0.09, 0.18, 700); this.tone(130, 0.1, 'square', 0.09, 65); }
  harvest() {
    this.tone(523, 0.1, 'sine', 0.11);
    setTimeout(() => this.tone(659, 0.12, 'sine', 0.11), 70);
    setTimeout(() => this.tone(784, 0.16, 'sine', 0.12), 140);
  }
  punch() { this.noise(0.08, 0.18, 800); this.tone(170, 0.09, 'triangle', 0.14, 55); }
  slash() { this.noise(0.12, 0.14, 2800); this.tone(620, 0.11, 'sawtooth', 0.06, 220); }
  pistol() { this.noise(0.11, 0.24, 2400); this.tone(260, 0.07, 'square', 0.11, 60); }
  shotgun() { this.noise(0.22, 0.34, 1500); this.tone(140, 0.16, 'sawtooth', 0.16, 42); }
  ak43() { this.noise(0.085, 0.25, 2900); this.tone(195, 0.065, 'sawtooth', 0.13, 52); }
  bow() { this.tone(360, 0.12, 'triangle', 0.12, 680); this.noise(0.06, 0.08, 2200); }
  reload() {
    this.tone(420, 0.05, 'square', 0.07);
    setTimeout(() => this.tone(620, 0.07, 'square', 0.08), 110);
  }
  targetHit() {
    this.tone(880, 0.12, 'sine', 0.15, 1180);
    setTimeout(() => this.tone(1320, 0.18, 'triangle', 0.13), 75);
  }
  angry() {
    this.tone(220, 0.14, 'sawtooth', 0.12, 160);
    setTimeout(() => this.tone(310, 0.2, 'sawtooth', 0.13, 180), 90);
  }
  sad() {
    this.tone(440, 0.22, 'sine', 0.11, 370);
    setTimeout(() => this.tone(350, 0.28, 'sine', 0.11, 290), 210);
  }
  wave() {
    this.tone(520, 0.09, 'sine', 0.1, 680);
    setTimeout(() => this.tone(680, 0.12, 'sine', 0.1, 780), 90);
  }
  surprised() { this.tone(340, 0.18, 'triangle', 0.13, 860); }
  death() { this.tone(260, 0.35, 'sawtooth', 0.12, 65); }
  charSwitch() { this.tone(440, 0.08, 'triangle', 0.11, 660); }
  vehicleHop() { this.tone(180, 0.15, 'sawtooth', 0.1, 290); }
  doorOpen() {
    // Wooden latch click + gentle warm door creak
    this.noise(0.05, 0.16, 1200);
    setTimeout(() => this.tone(175, 0.24, 'sawtooth', 0.07, 255), 45);
    setTimeout(() => this.tone(265, 0.18, 'triangle', 0.06, 210), 210);
  }
  doorClose() {
    this.tone(160, 0.12, 'triangle', 0.11, 75);
    setTimeout(() => this.noise(0.08, 0.2, 650), 50);
  }
  goblinTaunt() {
    this.tone(420, 0.08, 'sawtooth', 0.09, 590);
    setTimeout(() => this.tone(540, 0.11, 'sawtooth', 0.09, 320), 75);
  }
  goblinHit() {
    this.noise(0.07, 0.18, 1100);
    this.tone(240, 0.08, 'triangle', 0.12, 110);
  }
  goblinDeath() {
    this.tone(360, 0.14, 'sawtooth', 0.11, 140);
    setTimeout(() => this.tone(180, 0.24, 'triangle', 0.11, 68), 110);
  }
  groundSlam() {
    // Deep earth-shattering sub-bass impact + rock fracture rumble!
    this.tone(115, 0.34, 'sine', 0.28, 32);
    this.tone(165, 0.22, 'sawtooth', 0.15, 48);
    this.noise(0.32, 0.36, 950);
    setTimeout(() => this.noise(0.18, 0.20, 1600), 90);
  }
  playerHurt() {
    this.noise(0.09, 0.22, 700);
    this.tone(190, 0.14, 'sawtooth', 0.15, 72);
  }
  levelUp() {
    const notes = [523, 659, 784, 1046];
    notes.forEach((n, idx) => {
      setTimeout(() => this.tone(n, 0.18, 'triangle', 0.14), idx * 85);
    });
  }
  heal() {
    this.tone(587, 0.12, 'sine', 0.12, 784);
    setTimeout(() => this.tone(880, 0.18, 'sine', 0.11), 85);
  }
  skillUnlock() {
    this.tone(660, 0.09, 'triangle', 0.12, 880);
    setTimeout(() => this.tone(990, 0.16, 'sine', 0.13, 1320), 70);
  }
  slashWave() {
    // Sweeping golden whirlwind blade roar!
    this.noise(0.28, 0.28, 3200);
    this.tone(420, 0.24, 'sawtooth', 0.13, 120);
    setTimeout(() => this.tone(720, 0.18, 'triangle', 0.11, 260), 65);
  }
  superShell() {
    // Thunderous 10-pellet Super Shotgun boom!
    this.noise(0.32, 0.42, 1800);
    this.tone(110, 0.26, 'sawtooth', 0.22, 34);
  }
}

export const sfx = new SoundFX();
