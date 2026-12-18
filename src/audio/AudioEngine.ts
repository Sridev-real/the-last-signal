import type { EnemyState, SettingsData, SurfaceMaterial } from '../game/types';

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private ambienceGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private enemyGain: GainNode | null = null;

  private bedGain: GainNode | null = null;
  private tensionGain: GainNode | null = null;
  private chaseGain: GainNode | null = null;
  private rainGain: GainNode | null = null;

  private started = false;
  private muted = false;
  private silenceTimer = 0;
  private pulsePhase = 0;
  private nextPulseTime = 0;
  private breathTimer = 0;
  private settings: SettingsData | null = null;

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.setupGraph();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    if (!this.started && this.ctx) {
      this.started = true;
      this.startBedAndAmbience();
    }
  }

  private setupGraph(): void {
    if (!this.ctx) return;
    const limiter = this.ctx.createDynamicsCompressor();
    limiter.threshold.value = -4;
    limiter.ratio.value = 12;
    limiter.connect(this.ctx.destination);

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0.85;
    this.masterGain.connect(limiter);

    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = 0.75;
    this.musicGain.connect(this.masterGain);

    this.ambienceGain = this.ctx.createGain();
    this.ambienceGain.gain.value = 0.8;
    this.ambienceGain.connect(this.masterGain);

    this.sfxGain = this.ctx.createGain();
    this.sfxGain.gain.value = 0.9;
    this.sfxGain.connect(this.masterGain);

    this.enemyGain = this.ctx.createGain();
    this.enemyGain.gain.value = 0.85;
    this.enemyGain.connect(this.masterGain);

    this.bedGain = this.ctx.createGain();
    this.bedGain.gain.value = 0.45;
    this.bedGain.connect(this.musicGain);

    this.tensionGain = this.ctx.createGain();
    this.tensionGain.gain.value = 0.0;
    this.tensionGain.connect(this.musicGain);

    this.chaseGain = this.ctx.createGain();
    this.chaseGain.gain.value = 0.0;
    this.chaseGain.connect(this.musicGain);

    if (this.settings) {
      this.applySettings(this.settings);
    }
  }

  private startBedAndAmbience(): void {
    if (!this.ctx || !this.bedGain || !this.ambienceGain) return;
    const now = this.ctx.currentTime;

    const subOsc = this.ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(46, now);

    const subFilter = this.ctx.createBiquadFilter();
    subFilter.type = 'lowpass';
    subFilter.frequency.setValueAtTime(105, now);

    const lfo = this.ctx.createOscillator();
    lfo.frequency.setValueAtTime(0.11, now);
    const lfoGain = this.ctx.createGain();
    lfoGain.gain.setValueAtTime(32, now);
    lfo.connect(lfoGain);
    lfoGain.connect(subFilter.frequency);

    const droneGain = this.ctx.createGain();
    droneGain.gain.setValueAtTime(0.28, now);
    subOsc.connect(subFilter);
    subFilter.connect(droneGain);
    droneGain.connect(this.bedGain);

    subOsc.start(now);
    lfo.start(now);

    const bufferSize = this.ctx.sampleRate * 2;
    const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const output = noiseBuffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      output[i] = (lastOut + 0.02 * white) / 1.02;
      lastOut = output[i];
      output[i] *= 2.2;
    }

    const noiseSrc = this.ctx.createBufferSource();
    noiseSrc.buffer = noiseBuffer;
    noiseSrc.loop = true;

    const airFilter = this.ctx.createBiquadFilter();
    airFilter.type = 'bandpass';
    airFilter.frequency.setValueAtTime(195, now);
    airFilter.Q.setValueAtTime(0.9, now);

    const airGain = this.ctx.createGain();
    airGain.gain.setValueAtTime(0.16, now);
    noiseSrc.connect(airFilter);
    airFilter.connect(airGain);
    airGain.connect(this.ambienceGain);
    noiseSrc.start(now);

    const rainSrc = this.ctx.createBufferSource();
    rainSrc.buffer = noiseBuffer;
    rainSrc.loop = true;
    const rainFilter = this.ctx.createBiquadFilter();
    rainFilter.type = 'highpass';
    rainFilter.frequency.setValueAtTime(1150, now);
    this.rainGain = this.ctx.createGain();
    this.rainGain.gain.setValueAtTime(0, now);
    rainSrc.connect(rainFilter);
    rainFilter.connect(this.rainGain);
    this.rainGain.connect(this.ambienceGain);
    rainSrc.start(now);
  }

  public setRainActive(active: boolean): void {
    if (!this.ctx || !this.rainGain) return;
    this.rainGain.gain.setTargetAtTime(active ? 0.14 : 0, this.ctx.currentTime, 0.3);
  }

  public applySettings(settings: SettingsData): void {
    this.settings = settings;
    if (
      !this.ctx ||
      !this.masterGain ||
      !this.musicGain ||
      !this.ambienceGain ||
      !this.sfxGain ||
      !this.enemyGain
    ) {
      return;
    }
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(this.muted ? 0 : settings.masterVolume, now, 0.05);
    this.musicGain.gain.setTargetAtTime(settings.musicVolume, now, 0.05);
    this.ambienceGain.gain.setTargetAtTime(settings.ambienceVolume, now, 0.05);
    this.sfxGain.gain.setTargetAtTime(settings.sfxVolume, now, 0.05);
    this.enemyGain.gain.setTargetAtTime(settings.sfxVolume, now, 0.05);
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.masterGain) {
      const target = muted ? 0 : (this.settings?.masterVolume ?? 0.85);
      this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.04);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public forceSilence(seconds: number): void {
    this.silenceTimer = Math.max(this.silenceTimer, seconds);
  }

  public updateMusicAndBreathing(
    awareness: number,
    enemyState: EnemyState,
    stamina: number,
    health: number,
    dt: number,
    paused: boolean,
  ): void {
    if (!this.ctx || !this.bedGain || !this.tensionGain || !this.chaseGain) return;
    const now = this.ctx.currentTime;

    if (paused) {
      this.bedGain.gain.setTargetAtTime(0.14, now, 0.2);
      this.tensionGain.gain.setTargetAtTime(0, now, 0.15);
      this.chaseGain.gain.setTargetAtTime(0, now, 0.15);
      return;
    }

    if (this.silenceTimer > 0) {
      this.silenceTimer = Math.max(0, this.silenceTimer - dt);
      this.bedGain.gain.setTargetAtTime(0.02, now, 0.25);
      this.tensionGain.gain.setTargetAtTime(0, now, 0.15);
      this.chaseGain.gain.setTargetAtTime(0, now, 0.15);
      return;
    }

    const tensionTarget = awareness > 0.25 ? Math.min(0.5, (awareness - 0.2) * 0.6) : 0;
    const chaseTarget = enemyState === 'chase' ? 0.6 : 0;

    this.bedGain.gain.setTargetAtTime(0.45, now, 0.6);
    this.tensionGain.gain.setTargetAtTime(tensionTarget, now, 0.4);
    this.chaseGain.gain.setTargetAtTime(chaseTarget, now, 0.25);

    if ((tensionTarget > 0.05 || chaseTarget > 0.05) && now >= this.nextPulseTime) {
      const interval = chaseTarget > 0.1 ? 0.34 : 0.72;
      this.nextPulseTime = now + interval;
      this.triggerTensionPulse(chaseTarget > 0.1);
    }

    if (stamina < 32 || health < 45) {
      this.breathTimer -= dt;
      if (this.breathTimer <= 0) {
        this.breathTimer = health < 45 ? 1.15 : 1.55;
        this.playBreath();
      }
    }
  }

  private playBreath(): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.linearRampToValueAtTime(125, now + 0.38);
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(520, now);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.032, now + 0.14);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    osc.connect(filter);
    filter.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.48);
  }

  private triggerTensionPulse(isChase: boolean): void {
    if (!this.ctx || !this.tensionGain || !this.chaseGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const scale = [73.42, 82.41, 87.31, 110, 98];
    const note = scale[this.pulsePhase % scale.length];
    this.pulsePhase++;

    osc.type = isChase ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(note, now);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(isChase ? 420 : 220, now);

    g.gain.setValueAtTime(0.001, now);
    g.gain.exponentialRampToValueAtTime(isChase ? 0.14 : 0.08, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, now + (isChase ? 0.24 : 0.48));

    osc.connect(filter);
    filter.connect(g);
    g.connect(isChase ? this.chaseGain : this.tensionGain);
    osc.start(now);
    osc.stop(now + 0.55);
  }

  public playUiClick(): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(740, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.045);
    g.gain.setValueAtTime(0.06, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  public playFootstep(surface: SurfaceMaterial, crouch: boolean): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const pitchJitter = 0.92 + Math.random() * 0.16;
    const vol = crouch ? 0.045 : 0.11;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = surface === 'metal' || surface === 'grate' ? 'triangle' : 'sine';
    const baseFreq =
      surface === 'metal' || surface === 'grate'
        ? 195
        : surface === 'asphalt'
          ? 240
          : surface === 'glass'
            ? 520
            : 120;
    osc.frequency.setValueAtTime(baseFreq * pitchJitter, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.075);

    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  public playJump(land = false): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(land ? 110 : 145, now);
    osc.frequency.exponentialRampToValueAtTime(land ? 38 : 75, now + 0.12);
    g.gain.setValueAtTime(land ? 0.18 : 0.1, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  public playGlassPodBreak(): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    // Crystalline glass crack + high pressurized cryo hiss
    for (let i = 0; i < 4; i++) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.035;
      osc.frequency.setValueAtTime(1600 + i * 480, t);
      osc.frequency.exponentialRampToValueAtTime(340, t + 0.14);
      g.gain.setValueAtTime(0.14, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.16);
    }

    // Pressurized hiss noise burst
    const len = Math.floor(this.ctx.sampleRate * 0.7);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
    const noise = this.ctx.createBufferSource();
    noise.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(2200, now);
    const hg = this.ctx.createGain();
    hg.gain.setValueAtTime(0.18, now);
    hg.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
    noise.connect(filter);
    filter.connect(hg);
    hg.connect(this.sfxGain);
    noise.start(now);
  }

  public playHintSonar(): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.exponentialRampToValueAtTime(1320, now + 0.22);
    g.gain.setValueAtTime(0.08, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.46);
  }

  public playLeviathanStep(): void {
    if (!this.ctx || !this.enemyGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(72, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 0.28);
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    osc.connect(g);
    g.connect(this.enemyGain);
    osc.start(now);
    osc.stop(now + 0.34);
  }

  public playLeviathanRoar(): void {
    if (!this.ctx || !this.enemyGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc2.type = 'square';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.85);
    osc2.frequency.setValueAtTime(178, now);
    osc2.frequency.exponentialRampToValueAtTime(64, now + 0.85);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(520, now);
    g.gain.setValueAtTime(0.01, now);
    g.gain.linearRampToValueAtTime(0.22, now + 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
    osc.connect(filter);
    osc2.connect(filter);
    filter.connect(g);
    g.connect(this.enemyGain);
    osc.start(now);
    osc2.start(now);
    osc.stop(now + 0.92);
    osc2.stop(now + 0.92);
  }

  public playTowerMasterShutdown(): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    // Heavy breaker throw + descending AI turbine + bright warm liberation chord
    const sub = this.ctx.createOscillator();
    const subG = this.ctx.createGain();
    sub.type = 'sawtooth';
    sub.frequency.setValueAtTime(140, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + 1.4);
    subG.gain.setValueAtTime(0.22, now);
    subG.gain.exponentialRampToValueAtTime(0.001, now + 1.45);
    sub.connect(subG);
    subG.connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + 1.5);

    const chord = [261.63, 329.63, 392.0, 523.25];
    chord.forEach((freq, idx) => {
      if (!this.ctx || !this.musicGain) return;
      const o = this.ctx.createOscillator();
      const cg = this.ctx.createGain();
      o.type = 'triangle';
      const t = now + 0.45 + idx * 0.08;
      o.frequency.setValueAtTime(freq, t);
      cg.gain.setValueAtTime(0.001, t);
      cg.gain.linearRampToValueAtTime(0.08, t + 0.25);
      cg.gain.exponentialRampToValueAtTime(0.001, t + 2.6);
      o.connect(cg);
      cg.connect(this.musicGain);
      o.start(t);
      o.stop(t + 2.65);
    });
  }

  public playDoorHydraulic(): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(95, now);
    osc.frequency.linearRampToValueAtTime(62, now + 0.55);
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(320, now);
    g.gain.setValueAtTime(0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
    osc.connect(filter);
    filter.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.62);
  }

  public playElectricalZap(): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.setValueAtTime(440, now + 0.05);
    osc.frequency.setValueAtTime(160, now + 0.1);
    g.gain.setValueAtTime(0.09, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  public playMoteChirp(kind: 'scan' | 'hack' | 'wake'): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = kind === 'hack' ? 'sawtooth' : 'sine';
    if (kind === 'scan') {
      osc.frequency.setValueAtTime(660, now);
      osc.frequency.exponentialRampToValueAtTime(1180, now + 0.16);
    } else if (kind === 'hack') {
      osc.frequency.setValueAtTime(420, now);
      osc.frequency.linearRampToValueAtTime(840, now + 0.12);
      osc.frequency.linearRampToValueAtTime(320, now + 0.25);
    } else {
      osc.frequency.setValueAtTime(380, now);
      osc.frequency.exponentialRampToValueAtTime(760, now + 0.28);
    }
    g.gain.setValueAtTime(0.09, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  public playTerminalVoice(state: EnemyState): void {
    if (!this.ctx || !this.enemyGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = state === 'chase' ? 'sawtooth' : 'square';

    if (state === 'suspicious') {
      osc.frequency.setValueAtTime(280, now);
      osc.frequency.linearRampToValueAtTime(360, now + 0.18);
    } else if (state === 'investigate') {
      osc.frequency.setValueAtTime(210, now);
      osc.frequency.linearRampToValueAtTime(520, now + 0.35);
    } else {
      osc.frequency.setValueAtTime(620, now);
      osc.frequency.exponentialRampToValueAtTime(190, now + 0.42);
    }

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(850, now);
    filter.Q.setValueAtTime(3.0, now);

    g.gain.setValueAtTime(0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.44);

    osc.connect(filter);
    filter.connect(g);
    g.connect(this.enemyGain);
    osc.start(now);
    osc.stop(now + 0.46);
  }

  public playInteractChime(isSuccess = true): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isSuccess ? 523.25 : 220, now);
    osc.frequency.exponentialRampToValueAtTime(isSuccess ? 659.25 : 165, now + 0.18);
    g.gain.setValueAtTime(0.1, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  public playSignalLost(): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(180, now);
    osc.frequency.exponentialRampToValueAtTime(36, now + 0.75);
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.8);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.85);
  }
}
