// Procedurele audio met de Web Audio API: geen bestanden, alles wordt live gesynthetiseerd.
// Muziek past zich aan de spanning aan; effecten geven elke gebeurtenis gewicht.

const NOTE = (n) => 440 * Math.pow(2, (n - 69) / 12); // MIDI → Hz

// Akkoorden (MIDI) voor een licht mysterieuze game-show groove: Dm9 – Bbmaj7 – Gm9 – A7sus
const PROGRESSION = [
  { bass: 38, chord: [62, 65, 69, 72, 76] },
  { bass: 34, chord: [62, 65, 69, 70, 74] },
  { bass: 31, chord: [62, 65, 67, 70, 74] },
  { bass: 33, chord: [61, 64, 67, 69, 76] },
];

class AudioEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.volume = 0.8;
    this.mode = 'off'; // off | lobby | game | silent
    this.tension = 0;
    this.step = 0;
    this.nextTime = 0;
    this.scribble = null;
    try {
      this.muted = localStorage.getItem('krabbel:muted') === '1';
      const v = parseFloat(localStorage.getItem('krabbel:volume'));
      if (Number.isFinite(v)) this.volume = v;
    } catch {}
  }

  /** Moet vanuit een gebruikersactie aangeroepen worden (autoplay-regels). */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = (this.ctx = new Ctx());

    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.volume;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);

    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this.impulse(2.6, 2.2);
    const wet = ctx.createGain();
    wet.gain.value = 0.32;
    this.reverb.connect(wet).connect(this.master);

    this.music = ctx.createGain();
    this.music.gain.value = 0.0;
    this.musicFilter = ctx.createBiquadFilter();
    this.musicFilter.type = 'lowpass';
    this.musicFilter.frequency.value = 1400;
    this.music.connect(this.musicFilter);
    this.musicFilter.connect(this.master);
    this.musicFilter.connect(this.reverb);

    this.sfx = ctx.createGain();
    this.sfx.gain.value = 0.9;
    this.sfx.connect(this.master);
    this.sfx.connect(this.reverb);

    this.noiseBuf = this.noiseBuffer(2);
    this.nextTime = ctx.currentTime + 0.1;
    this.scheduler = setInterval(() => this.schedule(), 25);
    this.initScribble();
    // Een modus die gekozen werd vóór het ontgrendelen nu alsnog toepassen.
    const pending = this.mode;
    this.mode = 'off';
    this.setMode(pending);
    this.setTension(this.tension);
  }

  impulse(seconds, decay) {
    const rate = this.ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buf = this.ctx.createBuffer(2, len, rate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }

  noiseBuffer(seconds) {
    const len = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  setMuted(m) {
    this.muted = m;
    try { localStorage.setItem('krabbel:muted', m ? '1' : '0'); } catch {}
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : this.volume, this.ctx.currentTime, 0.05);
  }

  /** 'lobby' = rustige pads, 'game' = groove die meegroeit met de spanning, 'silent' = stilte. */
  setMode(mode) {
    if (!this.ctx || this.mode === mode) {
      this.mode = mode;
      return;
    }
    this.mode = mode;
    const t = this.ctx.currentTime;
    const target = mode === 'lobby' ? 0.55 : mode === 'game' ? 0.6 : 0;
    this.music.gain.cancelScheduledValues(t);
    this.music.gain.setTargetAtTime(target, t, mode === 'silent' ? 0.15 : 0.8);
  }

  /** 0 = ontspannen, 1 = laatste seconden. */
  setTension(v) {
    this.tension = Math.max(0, Math.min(1, v));
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.musicFilter.frequency.setTargetAtTime(1200 + this.tension * 5200, t, 0.3);
  }

  // ───────────────────────── muziek-sequencer ─────────────────────────

  schedule() {
    const ctx = this.ctx;
    if (!ctx || this.mode === 'off') return;
    const bpm = this.mode === 'game' ? 100 + this.tension * 34 : 84;
    const sixteenth = 60 / bpm / 4;
    while (this.nextTime < ctx.currentTime + 0.12) {
      this.playStep(this.step, this.nextTime, sixteenth);
      this.nextTime += sixteenth;
      this.step = (this.step + 1) % 64;
    }
  }

  playStep(step, t, dur) {
    if (this.mode === 'silent') return;
    const bar = Math.floor(step / 16) % PROGRESSION.length;
    const { bass, chord } = PROGRESSION[bar];
    const inBar = step % 16;
    const game = this.mode === 'game';
    const T = this.tension;

    if (inBar === 0) this.pad(chord, t, dur * 16);
    if (game) {
      // Bas op 1, 4(and) en 3: een veerkrachtig 'denk na'-patroon
      if ([0, 6, 8, 11].includes(inBar)) this.bassNote(NOTE(bass + 12), t, dur * 1.6);
      if (inBar % 2 === 0) this.hat(t, inBar % 4 === 2 ? 0.05 : 0.025);
      if (T > 0.35 && inBar % 2 === 1) this.hat(t, 0.02 + T * 0.02);
      if (inBar % 4 === 0) this.kick(t, 0.25 + T * 0.45);
      if (T > 0.6 && inBar === 12) this.kick(t, 0.4);
      // Pluk-arpeggio dat dichter wordt bij spanning
      const density = T > 0.5 ? 2 : 4;
      if (inBar % density === 0) {
        const n = chord[(step / density) % chord.length | 0];
        this.pluck(NOTE(n + 12), t, 0.035 + T * 0.03);
      }
    } else if (inBar % 4 === 0) {
      const n = chord[(step / 4) % chord.length | 0];
      this.pluck(NOTE(n + 12), t, 0.025);
    }
  }

  pad(notes, t, len) {
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.035, t + 0.6);
    g.gain.setValueAtTime(0.035, t + len - 0.5);
    g.gain.linearRampToValueAtTime(0, t + len + 0.4);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 900;
    g.connect(f).connect(this.music);
    for (const n of notes.slice(0, 4)) {
      for (const detune of [-7, 7]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = NOTE(n);
        o.detune.value = detune;
        o.connect(g);
        o.start(t);
        o.stop(t + len + 0.5);
      }
    }
  }

  bassNote(freq, t, len) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = freq / 2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g).connect(this.music);
    o.start(t);
    o.stop(t + len + 0.05);
  }

  pluck(freq, t, vol) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = freq;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(3200, t);
    f.frequency.exponentialRampToValueAtTime(400, t + 0.25);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(f).connect(g).connect(this.music);
    o.start(t);
    o.stop(t + 0.32);
  }

  hat(t, vol) {
    const ctx = this.ctx;
    const s = ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 7000;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    s.connect(f).connect(g).connect(this.music);
    s.start(t, Math.random());
    s.stop(t + 0.06);
  }

  kick(t, vol, bus = this.music) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(130, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.14);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(g).connect(bus);
    o.start(t);
    o.stop(t + 0.32);
  }

  // ───────────────────────── effecten ─────────────────────────

  tone({ freq, type = 'sine', t = 0, len = 0.3, vol = 0.2, glide = 0, attack = 0.005, bus }) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const start = ctx.currentTime + t;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, start);
    if (glide) o.frequency.exponentialRampToValueAtTime(freq * glide, start + len);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(vol, start + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, start + len);
    o.connect(g).connect(bus || this.sfx);
    o.start(start);
    o.stop(start + len + 0.05);
  }

  noise({ t = 0, len = 0.4, vol = 0.2, type = 'bandpass', from = 400, to = 4000, q = 1 }) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const start = ctx.currentTime + t;
    const s = ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(from, start);
    f.frequency.exponentialRampToValueAtTime(to, start + len);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(vol, start + len * 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, start + len);
    s.connect(f).connect(g).connect(this.sfx);
    s.start(start, Math.random());
    s.stop(start + len + 0.05);
  }

  play(name, arg) {
    if (!this.ctx || this.muted) return;
    const fx = SFX[name];
    if (fx) fx(this, arg);
  }

  // Continu 'kras'-geluid van de stift: volume volgt de snelheid van de pen.
  initScribble() {
    const ctx = this.ctx;
    const s = ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    s.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 2400;
    f.Q.value = 0.9;
    const g = ctx.createGain();
    g.gain.value = 0;
    s.connect(f).connect(g).connect(this.sfx);
    s.start();
    this.scribble = { f, g };
  }

  /** speed: genormaliseerde pensnelheid per frame (0 = stil). */
  scribbleAt(speed) {
    if (!this.scribble || this.muted) return;
    const t = this.ctx.currentTime;
    const v = Math.min(0.12, speed * 3.2);
    this.scribble.g.gain.setTargetAtTime(v, t, 0.03);
    this.scribble.f.frequency.setTargetAtTime(1800 + Math.min(1, speed * 40) * 2600, t, 0.05);
  }
}

const SFX = {
  click: (a) => a.tone({ freq: 880, type: 'triangle', len: 0.06, vol: 0.08 }),
  pop: (a) => a.tone({ freq: 520, type: 'sine', len: 0.18, vol: 0.2, glide: 2.2 }),
  leave: (a) => a.tone({ freq: 600, type: 'sine', len: 0.25, vol: 0.15, glide: 0.4 }),
  whoosh: (a) => a.noise({ len: 0.6, vol: 0.25, from: 300, to: 5000, q: 0.7 }),
  flip: (a) => {
    a.noise({ len: 0.12, vol: 0.2, type: 'highpass', from: 2000, to: 6000 });
    a.tone({ freq: 300, type: 'triangle', len: 0.08, vol: 0.1, glide: 1.8 });
  },
  tick: (a, urgent) => {
    a.tone({ freq: urgent ? 1560 : 1180, type: 'square', len: 0.035, vol: urgent ? 0.11 : 0.06 });
    a.tone({ freq: urgent ? 780 : 590, type: 'sine', len: 0.08, vol: 0.12 });
  },
  heartbeat: (a, strength = 1) => {
    a.kick(a.ctx.currentTime, 0.55 * strength, a.sfx);
    a.kick(a.ctx.currentTime + 0.17, 0.35 * strength, a.sfx);
  },
  drumroll: (a, seconds = 2) => {
    for (let i = 0; i < seconds * 22; i++) {
      const t = i / 22;
      a.noise({ t, len: 0.07, vol: 0.05 + (t / seconds) * 0.08, type: 'bandpass', from: 900, to: 700, q: 2 });
    }
  },
  correct: (a) => {
    [72, 76, 79, 84].forEach((n, i) => a.tone({ freq: NOTE(n), type: 'triangle', t: i * 0.06, len: 0.5, vol: 0.12 }));
  },
  myCorrect: (a) => {
    [67, 72, 76, 79, 84, 88].forEach((n, i) => a.tone({ freq: NOTE(n), type: 'triangle', t: i * 0.055, len: 0.7, vol: 0.16 }));
    a.noise({ t: 0.2, len: 1.2, vol: 0.06, type: 'highpass', from: 6000, to: 9000 });
  },
  close: (a) => {
    a.tone({ freq: NOTE(64), type: 'sine', len: 0.18, vol: 0.14 });
    a.tone({ freq: NOTE(66), type: 'sine', t: 0.14, len: 0.3, vol: 0.14 });
  },
  hint: (a) => {
    a.tone({ freq: NOTE(91), type: 'sine', len: 0.4, vol: 0.08 });
    a.tone({ freq: NOTE(96), type: 'sine', t: 0.07, len: 0.5, vol: 0.06 });
  },
  shrink: (a) => {
    a.tone({ freq: 220, type: 'sawtooth', len: 0.9, vol: 0.09, glide: 2.4 });
    a.noise({ len: 0.9, vol: 0.12, from: 200, to: 3000, q: 3 });
  },
  timeUp: (a) => {
    a.tone({ freq: 110, type: 'sawtooth', len: 1.1, vol: 0.18, glide: 0.7 });
    a.tone({ freq: 116, type: 'square', len: 1.1, vol: 0.08, glide: 0.7 });
    a.noise({ len: 1.4, vol: 0.18, type: 'lowpass', from: 1500, to: 200 });
  },
  reveal: (a, good) => {
    const notes = good ? [60, 64, 67, 72] : [60, 63, 66];
    notes.forEach((n, i) => a.tone({ freq: NOTE(n), type: 'triangle', t: 0.1 + i * 0.09, len: 0.9, vol: 0.12 }));
    a.kick(a.ctx.currentTime, 0.6, a.sfx);
  },
  yourTurn: (a) => {
    [60, 67, 72].forEach((n, i) => a.tone({ freq: NOTE(n), type: 'square', t: i * 0.1, len: 0.25, vol: 0.06 }));
    a.noise({ len: 0.5, vol: 0.15, from: 500, to: 6000 });
  },
  round: (a, golden) => {
    a.noise({ len: 0.8, vol: 0.2, from: 200, to: 6000, q: 0.6 });
    const base = golden ? [67, 71, 74, 79, 83] : [60, 64, 67];
    base.forEach((n, i) => a.tone({ freq: NOTE(n), type: golden ? 'sawtooth' : 'triangle', t: 0.25 + i * 0.1, len: 0.8, vol: golden ? 0.07 : 0.1 }));
  },
  fanfare: (a) => {
    const seq = [[60, 0], [64, 0.15], [67, 0.3], [72, 0.45], [67, 0.7], [72, 0.85], [76, 1.0], [79, 1.25]];
    seq.forEach(([n, t]) => {
      a.tone({ freq: NOTE(n), type: 'sawtooth', t, len: 0.5, vol: 0.06 });
      a.tone({ freq: NOTE(n - 12), type: 'triangle', t, len: 0.5, vol: 0.1 });
    });
    a.noise({ t: 1.25, len: 2, vol: 0.08, type: 'highpass', from: 5000, to: 9000 });
  },
  react: (a) => a.tone({ freq: 700 + Math.random() * 500, type: 'sine', len: 0.12, vol: 0.06, glide: 1.5 }),
  undo: (a) => a.tone({ freq: 500, type: 'triangle', len: 0.1, vol: 0.08, glide: 0.6 }),
  wipe: (a) => a.noise({ len: 0.5, vol: 0.18, from: 3000, to: 600, q: 0.5 }),
  fill: (a) => a.tone({ freq: 300, type: 'sine', len: 0.25, vol: 0.14, glide: 2 }),
};

export const audio = new AudioEngine();
