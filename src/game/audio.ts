/** 100% Procedural Web Audio API synthesizer — zero external audio files */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private riverGain: GainNode | null = null;
  private riverFilter: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private unlocked = false;
  private chirpTimer = 0;

  constructor() {
    const saved = localStorage.getItem('flappy_canyon_muted');
    this.muted = saved === '1';
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    localStorage.setItem('flappy_canyon_muted', this.muted ? '1' : '0');
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.72, this.ctx.currentTime, 0.06);
    }
    return this.muted;
  }

  public unlock(): void {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.72;
    this.masterGain.connect(this.ctx.destination);

    // Pre-generate 2.5s pink-ish noise buffer for river, waterfalls, wind & wing whooshes
    const sr = this.ctx.sampleRate;
    const len = Math.floor(sr * 2.5);
    const buf = this.ctx.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.065;
      b6 = white * 0.115926;
    }
    this.noiseBuffer = buf;

    // Looping canyon river & waterfall bed
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    this.riverFilter = this.ctx.createBiquadFilter();
    this.riverFilter.type = 'bandpass';
    this.riverFilter.frequency.value = 520;
    this.riverFilter.Q.value = 0.45;

    this.riverGain = this.ctx.createGain();
    this.riverGain.gain.value = 0.22;

    src.connect(this.riverFilter);
    this.riverFilter.connect(this.riverGain);
    this.riverGain.connect(this.masterGain);
    src.start();

    this.unlocked = true;
    this.chirpTimer = 1.8 + Math.random() * 2.5;
  }

  /** Modulate rushing river/wind ambiance smoothly with altitude & speed */
  public updateAmbiance(dt: number, speedNorm: number, altitudeNorm: number, isPlaying: boolean): void {
    if (!this.ctx || !this.riverGain || !this.riverFilter || this.muted) return;
    const t = this.ctx.currentTime;
    const targetVol = isPlaying ? 0.18 + speedNorm * 0.18 + (1 - altitudeNorm) * 0.1 : 0.14;
    const targetFreq = 420 + speedNorm * 680 + (1 - altitudeNorm) * 180;
    this.riverGain.gain.setTargetAtTime(targetVol, t, 0.15);
    this.riverFilter.frequency.setTargetAtTime(targetFreq, t, 0.15);

    this.chirpTimer -= dt;
    if (this.chirpTimer <= 0) {
      this.chirpTimer = 3.2 + Math.random() * 4.5;
      this.playDistantBirdChirp();
    }
  }

  private playDistantBirdChirp(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = 2 + Math.floor(Math.random() * 2);
    const base = 1650 + Math.random() * 700;
    for (let i = 0; i < notes; i++) {
      const start = now + i * 0.14;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(base * (0.9 + Math.random() * 0.15), start);
      osc.frequency.exponentialRampToValueAtTime(base * (1.28 + Math.random() * 0.25), start + 0.055);
      osc.frequency.exponentialRampToValueAtTime(base * 0.96, start + 0.115);

      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(0.025, start + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, start + 0.12);

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + 0.13);
    }
  }

  /** Tactile feathery wing flap whoosh */
  public playFlap(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const pitchVar = 0.9 + Math.random() * 0.2;

    // Air displacement whoosh
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(280 * pitchVar, now);
    filter.frequency.exponentialRampToValueAtTime(980 * pitchVar, now + 0.06);
    filter.frequency.exponentialRampToValueAtTime(240 * pitchVar, now + 0.16);
    filter.Q.value = 1.6;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.36, now + 0.025);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.17);

    noise.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    noise.start(now, Math.random() * 1.4, 0.2);

    // Subtle soft chest thump impulse
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(145 * pitchVar, now);
    osc.frequency.exponentialRampToValueAtTime(72 * pitchVar, now + 0.085);
    og.gain.setValueAtTime(0.11, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    osc.connect(og);
    og.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  /** Crystalline ascending marimba/glass chime when passing an iron pipe gate */
  public playScore(score: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const scale = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5]; // C major pentatonic
    const note = scale[score % scale.length];
    const octaveLift = score >= 20 ? 1.122 : 1.0;

    // Warm main harmonic
    const osc1 = this.ctx.createOscillator();
    const g1 = this.ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(note * octaveLift, now);
    g1.gain.setValueAtTime(0.001, now);
    g1.gain.linearRampToValueAtTime(0.19, now + 0.01);
    g1.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    osc1.connect(g1);
    g1.connect(this.masterGain);
    osc1.start(now);
    osc1.stop(now + 0.44);

    // Sparkling fifth overtone
    const osc2 = this.ctx.createOscillator();
    const g2 = this.ctx.createGain();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(note * 1.5 * octaveLift, now + 0.045);
    g2.gain.setValueAtTime(0.001, now + 0.045);
    g2.gain.linearRampToValueAtTime(0.1, now + 0.06);
    g2.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    osc2.connect(g2);
    g2.connect(this.masterGain);
    osc2.start(now + 0.045);
    osc2.stop(now + 0.4);
  }

  /** Subtle airy metallic rush on ultra-tight near-miss passes */
  public playNearMiss(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.setValueAtTime(900, now);
    f.frequency.exponentialRampToValueAtTime(2400, now + 0.08);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.16, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    src.connect(f);
    f.connect(g);
    g.connect(this.masterGain);
    src.start(now, Math.random() * 1.2, 0.26);
  }

  /** Heavy hollow cast-iron pipe clang! */
  public playPipeCrash(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    // Inharmonic metallic pipe resonances
    const freqs = [184, 412, 688, 1140];
    freqs.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = idx % 2 === 0 ? 'square' : 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.86, now + 0.38);

      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2200, now);
      lp.frequency.exponentialRampToValueAtTime(340, now + 0.42);

      const amp = 0.14 / (idx + 1);
      g.gain.setValueAtTime(amp, now);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.45 - idx * 0.06);

      osc.connect(lp);
      lp.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.48);
    });

    // Low impact punch
    const thump = this.ctx.createOscillator();
    const tg = this.ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(115, now);
    thump.frequency.exponentialRampToValueAtTime(34, now + 0.18);
    tg.gain.setValueAtTime(0.38, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    thump.connect(tg);
    tg.connect(this.masterGain);
    thump.start(now);
    thump.stop(now + 0.24);
  }

  /** Splash into the turquoise canyon river */
  public playSplash(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(1350, now);
    f.frequency.exponentialRampToValueAtTime(280, now + 0.55);
    f.Q.value = 0.9;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.55, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
    src.connect(f);
    f.connect(g);
    g.connect(this.masterGain);
    src.start(now, 0.2, 0.65);
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
