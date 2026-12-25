// Procedural Web Audio API synthesizer — zero external assets.
window.PRISM = window.PRISM || {};

(function () {
  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.master = null;
      this.filter = null;
      this.muted = false;
      this.slowMoAmount = 0;
      this.noiseBuffer = null;
    }

    init() {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') {
          this.ctx.resume().catch(() => {});
        }
        return;
      }
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();

      this.filter = this.ctx.createBiquadFilter();
      this.filter.type = 'lowpass';
      this.filter.frequency.value = 18000;
      this.filter.Q.value = 1.2;

      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.42;

      this.filter.connect(this.master);
      this.master.connect(this.ctx.destination);

      // Pre-generate white noise buffer for dashes, shatters, and bursts
      const len = Math.floor(this.ctx.sampleRate * 0.6);
      this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
    }

    setMuted(muted) {
      this.muted = !!muted;
      if (this.master && this.ctx) {
        this.master.gain.setTargetAtTime(this.muted ? 0 : 0.42, this.ctx.currentTime, 0.02);
      }
    }

    // Smooth low-pass dip when entering aiming slow-mo
    setSlowMo(amount) {
      this.slowMoAmount = amount;
      if (!this.filter || !this.ctx) return;
      const targetFreq = 18000 * Math.pow(0.055, amount);
      this.filter.frequency.setTargetAtTime(targetFreq, this.ctx.currentTime, 0.03);
    }

    playAimEnter() {
      if (!this.ctx || this.muted) return;
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(340, t);
      osc.frequency.exponentialRampToValueAtTime(140, t + 0.14);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.11, t + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      osc.connect(gain);
      gain.connect(this.master); // bypass lowpass so cue stays crisp
      osc.start(t);
      osc.stop(t + 0.17);
    }

    playDash(combo) {
      if (!this.ctx || this.muted) return;
      const t = this.ctx.currentTime;

      // Crisp sub punch
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      const base = 240 + Math.min(combo, 8) * 18;
      osc.frequency.setValueAtTime(base, t);
      osc.frequency.exponentialRampToValueAtTime(75, t + 0.13);
      g.gain.setValueAtTime(0.28, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
      osc.connect(g);
      g.connect(this.filter);
      osc.start(t);
      osc.stop(t + 0.16);

      // Filtered air whoosh
      if (this.noiseBuffer) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(900, t);
        bp.frequency.exponentialRampToValueAtTime(2800, t + 0.09);
        bp.Q.value = 1.6;
        const ng = this.ctx.createGain();
        ng.gain.setValueAtTime(0.16, t);
        ng.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
        src.connect(bp);
        bp.connect(ng);
        ng.connect(this.filter);
        src.start(t);
        src.stop(t + 0.14);
      }
    }

    playBounce(colorIndex, bounceCount) {
      if (!this.ctx || this.muted) return;
      const t = this.ctx.currentTime;
      const notes = [523.25, 659.25, 783.99]; // C5, E5, G5 mapped to colors
      const pitch = notes[colorIndex % notes.length] * (1 + Math.min(bounceCount, 6) * 0.03);

      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(pitch, t);
      osc.frequency.exponentialRampToValueAtTime(pitch * 0.92, t + 0.09);
      g.gain.setValueAtTime(0.2, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
      osc.connect(g);
      g.connect(this.filter);
      osc.start(t);
      osc.stop(t + 0.12);
    }

    playKill(combo, isBank) {
      if (!this.ctx || this.muted) return;
      const t = this.ctx.currentTime;
      // Pentatonic crystalline climb with combo!
      const scale = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];
      const idx = Math.min(scale.length - 1, Math.max(0, combo - 1));
      const root = scale[idx] * 1.5;

      // Primary crystal chime
      const o1 = this.ctx.createOscillator();
      const o2 = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o1.type = 'triangle';
      o2.type = 'sine';
      o1.frequency.setValueAtTime(root, t);
      o2.frequency.setValueAtTime(root * (isBank ? 1.5 : 2.0), t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.28, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      o1.connect(g);
      o2.connect(g);
      g.connect(this.master);
      o1.start(t);
      o2.start(t);
      o1.stop(t + 0.26);
      o2.stop(t + 0.26);

      // Slice snap noise
      if (this.noiseBuffer) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const hp = this.ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 1800;
        const ng = this.ctx.createGain();
        ng.gain.setValueAtTime(0.18, t);
        ng.gain.exponentialRampToValueAtTime(0.001, t + 0.075);
        src.connect(hp);
        hp.connect(ng);
        ng.connect(this.master);
        src.start(t);
        src.stop(t + 0.08);
      }
    }

    playMismatch() {
      if (!this.ctx || this.muted) return;
      const t = this.ctx.currentTime;
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(160, t);
      o.frequency.exponentialRampToValueAtTime(110, t + 0.11);
      g.gain.setValueAtTime(0.14, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
      o.connect(g);
      g.connect(this.filter);
      o.start(t);
      o.stop(t + 0.13);
    }

    playShatter() {
      if (!this.ctx || this.muted) return;
      const t = this.ctx.currentTime;

      // Sub drop
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(185, t);
      o.frequency.exponentialRampToValueAtTime(38, t + 0.22);
      g.gain.setValueAtTime(0.28, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      o.connect(g);
      g.connect(this.master);
      o.start(t);
      o.stop(t + 0.25);

      // Glass crunch noise
      if (this.noiseBuffer) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1600, t);
        bp.Q.value = 0.8;
        const ng = this.ctx.createGain();
        ng.gain.setValueAtTime(0.32, t);
        ng.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
        src.connect(bp);
        bp.connect(ng);
        ng.connect(this.master);
        src.start(t);
        src.stop(t + 0.23);
      }
    }

    playWaveClear() {
      if (!this.ctx || this.muted) return;
      const t = this.ctx.currentTime;
      const chord = [523.25, 659.25, 783.99, 1046.5];
      chord.forEach((freq, i) => {
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = 'sine';
        const start = t + i * 0.045;
        o.frequency.setValueAtTime(freq, start);
        g.gain.setValueAtTime(0.001, start);
        g.gain.linearRampToValueAtTime(0.14, start + 0.015);
        g.gain.exponentialRampToValueAtTime(0.001, start + 0.36);
        o.connect(g);
        g.connect(this.master);
        o.start(start);
        o.stop(start + 0.38);
      });
    }

    playBossHit(remaining) {
      if (!this.ctx || this.muted) return;
      const t = this.ctx.currentTime;
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'sawtooth';
      const pitch = 180 + (6 - Math.min(remaining, 6)) * 38;
      o.frequency.setValueAtTime(pitch, t);
      o.frequency.exponentialRampToValueAtTime(55, t + 0.28);
      g.gain.setValueAtTime(0.3, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
      o.connect(g);
      g.connect(this.master);
      o.start(t);
      o.stop(t + 0.32);

      this.playKill(8 - Math.min(remaining, 6), true);
    }

    playBossKill() {
      if (!this.ctx || this.muted) return;
      const t = this.ctx.currentTime;
      const chord = [130.81, 261.63, 329.63, 392.0, 523.25, 783.99];
      chord.forEach((f, i) => {
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = i < 2 ? 'sawtooth' : 'triangle';
        const s = t + i * 0.04;
        o.frequency.setValueAtTime(f, s);
        o.frequency.exponentialRampToValueAtTime(f * (i === 0 ? 0.5 : 1.02), s + 0.85);
        g.gain.setValueAtTime(0.001, s);
        g.gain.linearRampToValueAtTime(i < 2 ? 0.14 : 0.12, s + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, s + 0.9);
        o.connect(g);
        g.connect(this.master);
        o.start(s);
        o.stop(s + 0.95);
      });
    }

    playShrink() {
      if (!this.ctx || this.muted) return;
      const t = this.ctx.currentTime;
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(92, t);
      o.frequency.linearRampToValueAtTime(58, t + 0.28);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.09, t + 0.05);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
      o.connect(g);
      g.connect(this.filter);
      o.start(t);
      o.stop(t + 0.34);
    }
  }

  window.PRISM.SoundEngine = SoundEngine;
})();
