/**
 * Studio-Grade Multi-Section Drum, 808 & Melodic Beat Synthesizer
 * 100% Free, Zero-Click Stereo PCM Engine for Song & Rap Studio
 */

export type EngineGenre =
  | 'hiphop_rap'
  | 'epic_orchestral'
  | 'emotional_ballad'
  | 'upbeat_pop'
  | 'persian_traditional'
  | 'spoken_cinematic';

export type EngineRapStyle =
  | 'modern_trap'
  | 'boombap_90s'
  | 'drill_dark'
  | 'persian_hiphop';

export interface BeatSynthOptions {
  genre: EngineGenre;
  rapStyle?: EngineRapStyle;
  bpm: number;
  durationSec: number;
  seed?: number;
}

const SR = 44100;
const TWO_PI = Math.PI * 2;

function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export class StereoMixer {
  readonly len: number;
  readonly left: Float32Array;
  readonly right: Float32Array;
  private readonly rng: () => number;

  constructor(durationSec: number, seed = 1337) {
    this.len = Math.max(SR * 4, Math.floor(durationSec * SR));
    this.left = new Float32Array(this.len);
    this.right = new Float32Array(this.len);
    this.rng = createRng(seed);
  }

  private addPanSample(idx: number, sample: number, pan = 0): void {
    if (idx < 0 || idx >= this.len) return;
    const p = Math.max(-1, Math.min(1, pan));
    const gainL = Math.cos(((p + 1) * Math.PI) / 4);
    const gainR = Math.sin(((p + 1) * Math.PI) / 4);
    this.left[idx] += sample * gainL;
    this.right[idx] += sample * gainR;
  }

  /** Punchy TR-808 / Boom-Bap Kick with sub drop + transient beater click + saturation */
  addKick(timeSec: number, gain = 0.85, punchHz = 165, bodyHz = 46, decayRate = 9.5): void {
    const start = Math.floor(timeSec * SR);
    if (start >= this.len) return;
    const dur = Math.min(0.42, 4.2 / decayRate);
    const count = Math.floor(dur * SR);
    let phase = 0;
    let clickLp = 0;

    for (let i = 0; i < count; i++) {
      const idx = start + i;
      if (idx < 0 || idx >= this.len) continue;
      const t = i / SR;
      const env = (1 - Math.exp(-380 * t)) * Math.exp(-decayRate * t);
      const instFreq = bodyHz + (punchHz - bodyHz) * Math.exp(-44 * t);
      phase += (TWO_PI * instFreq) / SR;
      const subBody = Math.tanh(Math.sin(phase) * 1.55);

      // Tight beater transient (0..12ms)
      const clickEnv = t < 0.016 ? Math.exp(-260 * t) : 0;
      const rawClick = (this.rng() * 2 - 1) * 0.55 + Math.sin(TWO_PI * 1450 * t);
      clickLp = clickLp * 0.55 + rawClick * 0.45;

      const sample = gain * (subBody * env * 0.92 + clickLp * clickEnv * 0.28);
      this.left[idx] += sample * 0.72;
      this.right[idx] += sample * 0.72;
    }
  }

  /** Gliding 808 Sub-Bass with optional pitch slide & warm harmonic drive */
  add808Bass(
    timeSec: number,
    durSec: number,
    startMidi: number,
    endMidi: number,
    glideSec = 0.0,
    gain = 0.55,
    drive = 1.65
  ): void {
    const start = Math.floor(timeSec * SR);
    if (start >= this.len) return;
    const count = Math.max(256, Math.floor(durSec * SR));
    const startHz = midiToHz(startMidi);
    const endHz = midiToHz(endMidi);
    let phase = 0;
    const relSamples = Math.min(Math.floor(0.045 * SR), Math.floor(count * 0.3));

    for (let i = 0; i < count; i++) {
      const idx = start + i;
      if (idx < 0 || idx >= this.len) continue;
      const t = i / SR;
      const att = 1 - Math.exp(-220 * t);
      const decay = Math.exp(-2.1 * t);
      const rel = i > count - relSamples ? (count - i) / Math.max(1, relSamples) : 1;
      const env = att * decay * rel;

      let freq = endHz;
      if (glideSec > 0.002 && t < glideSec) {
        const ratio = t / glideSec;
        const smooth = ratio * ratio * (3 - 2 * ratio);
        freq = startHz + (endHz - startHz) * smooth;
      } else if (t < 0.025) {
        freq = endHz * (1 + 0.35 * Math.exp(-160 * t));
      }

      phase += (TWO_PI * freq) / SR;
      const fundamental = Math.sin(phase);
      const warmHarmonics = Math.tanh(fundamental * drive);
      const sample = gain * env * (0.68 * fundamental + 0.32 * warmHarmonics);
      this.left[idx] += sample * 0.72;
      this.right[idx] += sample * 0.72;
    }
  }

  /** Crisp Layered Acoustic/Hip-Hop Snare with real shaped wire noise */
  addSnare(timeSec: number, gain = 0.56, bright = 1.0, pan = 0.03): void {
    const start = Math.floor(timeSec * SR);
    if (start >= this.len) return;
    const count = Math.floor(0.24 * SR);
    let phase = 0;
    let prevNoise = 0;
    let hpNoise = 0;

    for (let i = 0; i < count; i++) {
      const idx = start + i;
      if (idx < 0 || idx >= this.len) continue;
      const t = i / SR;
      const shellFreq = 168 + 115 * Math.exp(-75 * t);
      phase += (TWO_PI * shellFreq) / SR;
      const shell = Math.sin(phase) * Math.exp(-21 * t);

      const white = this.rng() * 2 - 1;
      hpNoise = 0.78 * (hpNoise + white - prevNoise);
      prevNoise = white;

      const wireEnv = (1 - Math.exp(-500 * t)) * Math.exp(-(15.5 / bright) * t);
      const snap = Math.tanh(hpNoise * 1.35) * wireEnv;

      const sample = gain * (0.44 * shell + 0.66 * snap);
      this.addPanSample(idx, sample, pan);
    }
  }

  /** Multi-transient Wide Stereo Trap / Hip-Hop Clap */
  addClap(timeSec: number, gain = 0.48, pan = -0.04): void {
    const offsets = [0, 0.011, 0.021, 0.032];
    const start = Math.floor(timeSec * SR);
    if (start >= this.len) return;
    const count = Math.floor(0.26 * SR);
    let prevL = 0;
    let hpL = 0;
    let lpL = 0;
    let prevR = 0;
    let hpR = 0;
    let lpR = 0;

    for (let i = 0; i < count; i++) {
      const idx = start + i;
      if (idx < 0 || idx >= this.len) continue;
      const t = i / SR;

      let burstEnv = 0;
      for (let b = 0; b < offsets.length; b++) {
        const dt = t - offsets[b];
        if (dt >= 0) {
          const dRate = b === offsets.length - 1 ? 14.5 : 85;
          burstEnv += (b === offsets.length - 1 ? 0.65 : 0.42) * Math.exp(-dRate * dt);
        }
      }

      const wL = this.rng() * 2 - 1;
      const wR = this.rng() * 2 - 1;
      hpL = 0.84 * (hpL + wL - prevL);
      prevL = wL;
      lpL = lpL * 0.45 + hpL * 0.55;

      hpR = 0.84 * (hpR + wR - prevR);
      prevR = wR;
      lpR = lpR * 0.45 + hpR * 0.55;

      const centerBias = 0.14 * pan;
      this.left[idx] += gain * burstEnv * lpL * (0.76 - centerBias);
      this.right[idx] += gain * burstEnv * lpR * (0.76 + centerBias);
    }
  }

  /** Tight Woody Rimshot / Percussive Tick */
  addRimShot(timeSec: number, gain = 0.3, pan = 0.14): void {
    const start = Math.floor(timeSec * SR);
    if (start >= this.len) return;
    const count = Math.floor(0.065 * SR);
    let p1 = 0;
    let p2 = 0;
    for (let i = 0; i < count; i++) {
      const idx = start + i;
      if (idx < 0 || idx >= this.len) continue;
      const t = i / SR;
      p1 += (TWO_PI * (420 + 480 * Math.exp(-180 * t))) / SR;
      p2 += (TWO_PI * 1680) / SR;
      const env = (1 - Math.exp(-600 * t)) * Math.exp(-75 * t);
      const s = gain * env * (0.68 * Math.sin(p1) + 0.32 * Math.sin(p2));
      this.addPanSample(idx, s, pan);
    }
  }

  /** Crisp Closed / Open Hi-Hat (6-oscillator metallic core + HP white air) */
  addHiHat(timeSec: number, gain = 0.2, open = false, pitchShift = 1.0, pan = 0.15): void {
    const start = Math.floor(timeSec * SR);
    if (start >= this.len) return;
    const dur = open ? 0.28 : 0.065;
    const decay = open ? 11.5 : 58;
    const count = Math.floor(dur * SR);
    let prev = 0;
    let hp = 0;
    let hp2 = 0;
    let prevHp = 0;

    const ratios = [263, 400, 421, 474, 587, 845];
    for (let i = 0; i < count; i++) {
      const idx = start + i;
      if (idx < 0 || idx >= this.len) continue;
      const t = i / SR;
      let metal = 0;
      for (let k = 0; k < ratios.length; k++) {
        metal += Math.sin(TWO_PI * ratios[k] * pitchShift * 7.5 * t) > 0 ? 1 : -1;
      }
      metal /= ratios.length;

      const white = this.rng() * 2 - 1;
      const raw = 0.55 * white + 0.45 * metal;
      hp = 0.72 * (hp + raw - prev);
      prev = raw;
      hp2 = 0.68 * (hp2 + hp - prevHp);
      prevHp = hp;

      const env = (1 - Math.exp(-650 * t)) * Math.exp(-decay * t);
      this.addPanSample(idx, gain * env * hp2, pan);
    }
  }

  /** Rapid Hi-Hat Roll (16th-triplet or 32nd-note Trap stutter) */
  addHatRoll(
    timeSec: number,
    spanSec: number,
    hits: number,
    baseGain = 0.18,
    panStart = 0.22,
    panEnd = -0.22,
    pitchDown = true
  ): void {
    const step = spanSec / Math.max(1, hits);
    for (let h = 0; h < hits; h++) {
      const frac = hits > 1 ? h / (hits - 1) : 0;
      const g = baseGain * (0.58 + 0.52 * frac);
      const p = pitchDown ? 1.08 - 0.22 * frac : 0.94 + 0.18 * frac;
      const pan = panStart + (panEnd - panStart) * frac;
      this.addHiHat(timeSec + h * step, g, false, p, pan);
    }
  }

  /** Wide Crash Cymbal Hit for Section Drops */
  addCrash(timeSec: number, gain = 0.24, pan = -0.18): void {
    const start = Math.floor(timeSec * SR);
    if (start >= this.len) return;
    const count = Math.floor(1.35 * SR);
    let prevL = 0;
    let hpL = 0;
    let prevR = 0;
    let hpR = 0;

    for (let i = 0; i < count; i++) {
      const idx = start + i;
      if (idx < 0 || idx >= this.len) continue;
      const t = i / SR;
      const wL = this.rng() * 2 - 1;
      const wR = this.rng() * 2 - 1;
      hpL = 0.8 * (hpL + wL - prevL);
      prevL = wL;
      hpR = 0.8 * (hpR + wR - prevR);
      prevR = wR;

      const shimmer = 0.65 + 0.35 * Math.sin(TWO_PI * 5230 * t + 0.5 * Math.sin(TWO_PI * 780 * t));
      const env = (1 - Math.exp(-160 * t)) * Math.exp(-2.85 * t);
      const lMul = 0.72 - 0.12 * pan;
      const rMul = 0.72 + 0.12 * pan;
      this.left[idx] += gain * env * hpL * shimmer * lMul;
      this.right[idx] += gain * env * hpR * shimmer * rMul;
    }
  }

  /** Reverse Noise / Air Riser leading up to a Drop */
  addRiser(endTimeSec: number, durSec = 1.2, gain = 0.22): void {
    const start = Math.floor((endTimeSec - durSec) * SR);
    const count = Math.floor(durSec * SR);
    if (count <= 0) return;
    let prev = 0;
    let lp = 0;
    let hp = 0;
    for (let i = 0; i < count; i++) {
      const idx = start + i;
      if (idx < 0 || idx >= this.len) continue;
      const frac = i / count;
      const w = this.rng() * 2 - 1;
      hp = 0.82 * (hp + w - prev);
      prev = w;
      const cutoffAlpha = 0.04 + 0.55 * frac * frac;
      lp += cutoffAlpha * (hp - lp);
      const env = Math.pow(frac, 2.7);
      const stereoPan = Math.sin(frac * Math.PI * 2) * 0.45;
      this.addPanSample(idx, gain * env * lp, stereoPan);
    }
  }

  /** Dark Rap Piano / Rhodes Electric Key Voice (warm detuned harmonics) */
  addPianoKey(
    timeSec: number,
    durSec: number,
    midi: number,
    gain = 0.16,
    pan = 0,
    rhodesWarm = false
  ): void {
    const start = Math.floor(timeSec * SR);
    if (start >= this.len) return;
    const count = Math.floor((durSec + 0.35) * SR);
    const freq = midiToHz(midi);
    const relSamples = Math.floor(0.24 * SR);

    for (let i = 0; i < count; i++) {
      const idx = start + i;
      if (idx < 0 || idx >= this.len) continue;
      const t = i / SR;
      const att = 1 - Math.exp(-320 * t);
      const bodyDecay = rhodesWarm ? Math.exp(-1.9 * t) : Math.exp(-2.9 * t);
      const rel = i > count - relSamples ? (count - i) / Math.max(1, relSamples) : 1;
      const brightEnv = Math.exp(-9.5 * t);

      const h1 = Math.sin(TWO_PI * freq * t);
      const h2 = Math.sin(TWO_PI * (freq * 2.001) * t) * (rhodesWarm ? 0.24 : 0.38);
      const h3 = Math.sin(TWO_PI * (freq * 3.003) * t) * (rhodesWarm ? 0.12 : 0.22) * brightEnv;
      const h4 = Math.sin(TWO_PI * (freq * 4.0) * t) * 0.1 * Math.exp(-18 * t);
      const tine = rhodesWarm ? Math.sin(TWO_PI * (freq * 7.0) * t) * 0.08 * Math.exp(-26 * t) : 0;

      const sample = gain * att * bodyDecay * rel * (h1 + h2 + h3 + h4 + tine) * 0.72;
      this.addPanSample(idx, sample, pan);
    }
  }

  /** Haunting Glassy Trap Bell / Pluck with stereo delay echo */
  addBellPluck(timeSec: number, midi: number, gain = 0.15, pan = 0.22, echoBeatSec = 0.32): void {
    const renderHit = (tHit: number, gHit: number, pHit: number) => {
      const start = Math.floor(tHit * SR);
      if (start >= this.len) return;
      const count = Math.floor(0.75 * SR);
      const freq = midiToHz(midi);
      for (let i = 0; i < count; i++) {
        const idx = start + i;
        if (idx < 0 || idx >= this.len) continue;
        const t = i / SR;
        const att = 1 - Math.exp(-420 * t);
        const mod = 1.2 * Math.exp(-12 * t) * Math.sin(TWO_PI * (freq * 2.0) * t);
        const core = Math.sin(TWO_PI * freq * t + mod) * Math.exp(-5.4 * t);
        const shimmer = Math.sin(TWO_PI * (freq * 3.01) * t) * 0.18 * Math.exp(-13 * t);
        this.addPanSample(idx, gHit * att * (core + shimmer), pHit);
      }
    };
    renderHit(timeSec, gain, pan);
    renderHit(timeSec + echoBeatSec * 0.75, gain * 0.36, -pan);
    renderHit(timeSec + echoBeatSec * 1.5, gain * 0.15, pan * 0.7);
  }

  /** Persian Plucked String (Tar / Setar metallic double-course vibe) */
  addEasternPluck(timeSec: number, durSec: number, midi: number, gain = 0.16, pan = -0.15): void {
    const start = Math.floor(timeSec * SR);
    if (start >= this.len) return;
    const count = Math.floor(durSec * SR);
    const freq = midiToHz(midi);

    for (let i = 0; i < count; i++) {
      const idx = start + i;
      if (idx < 0 || idx >= this.len) continue;
      const t = i / SR;
      const vib = t > 0.08 ? 0.004 * Math.sin(TWO_PI * 5.6 * t) : 0;
      const f = freq * (1 + vib);
      const att = 1 - Math.exp(-520 * t);
      const decay = Math.exp(-3.6 * t);
      const twang =
        0.55 * Math.sin(TWO_PI * f * t) +
        0.3 * Math.sin(TWO_PI * f * 2.003 * t) * Math.exp(-4.5 * t) +
        0.2 * Math.sin(TWO_PI * f * 3.005 * t) * Math.exp(-8.5 * t) +
        0.12 * Math.sin(TWO_PI * f * 5.0 * t) * Math.exp(-16 * t);
      this.addPanSample(idx, gain * att * decay * twang, pan);
    }
  }

  /** Rich Warm Pad / Cinematic Brass Layer */
  addWarmPadChord(
    timeSec: number,
    durSec: number,
    midis: number[],
    gain = 0.085,
    brightSwelling = false
  ): void {
    const start = Math.floor(timeSec * SR);
    if (start >= this.len) return;
    const count = Math.floor(durSec * SR);
    const attRate = brightSwelling ? 2.4 : 4.2;
    const relSamples = Math.floor(0.28 * SR);

    for (let i = 0; i < count; i++) {
      const idx = start + i;
      if (idx < 0 || idx >= this.len) continue;
      const t = i / SR;
      const att = 1 - Math.exp(-attRate * t);
      const rel = i > count - relSamples ? (count - i) / Math.max(1, relSamples) : 1;
      const env = att * rel * gain;
      let sumL = 0;
      let sumR = 0;

      for (let m = 0; m < midis.length; m++) {
        const f = midiToHz(midis[m]);
        const lfo = 1 + 0.0018 * Math.sin(TWO_PI * (0.45 + m * 0.15) * t);
        const fL = f * lfo * 0.9985;
        const fR = f * lfo * 1.0015;
        const over = brightSwelling ? 0.22 * (1 - Math.exp(-3 * t)) : 0.1;
        sumL += Math.sin(TWO_PI * fL * t) + over * Math.sin(TWO_PI * fL * 2 * t);
        sumR += Math.sin(TWO_PI * fR * t) + over * Math.sin(TWO_PI * fR * 2 * t);
      }
      const norm = 1 / Math.max(1, midis.length);
      this.left[idx] += env * sumL * norm;
      this.right[idx] += env * sumR * norm;
    }
  }

  /** Subtle Lo-Fi Analog Vinyl / Tape Texture (for 90s Boom-Bap warmth) */
  addVinylAtmosphere(gain = 0.014): void {
    let popTimer = 0;
    let popAmp = 0;
    for (let i = 0; i < this.len; i++) {
      const dust = (this.rng() * 2 - 1) * gain * 0.45;
      if (popTimer <= 0 && this.rng() < 0.00018) {
        popTimer = 28;
        popAmp = (this.rng() > 0.5 ? 1 : -1) * gain * (2.5 + this.rng() * 3.0);
      }
      let pop = 0;
      if (popTimer > 0) {
        pop = popAmp * Math.exp(-(28 - popTimer) * 0.35);
        popTimer -= 1;
      }
      this.left[i] += dust + pop * 0.8;
      this.right[i] += dust * 0.9 + pop * 0.55;
    }
  }

  /** Export Clean 16-bit Stereo WAV Buffer with Soft Saturation Safety Limit */
  toWavBuffer(): Buffer {
    const numChannels = 2;
    const bytesPerSample = 2;
    const dataBytes = this.len * numChannels * bytesPerSample;
    const buf = Buffer.allocUnsafe(44 + dataBytes);

    buf.write('RIFF', 0);
    buf.writeUInt32LE(36 + dataBytes, 4);
    buf.write('WAVE', 8);
    buf.write('fmt ', 12);
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(numChannels, 22);
    buf.writeUInt32LE(SR, 24);
    buf.writeUInt32LE(SR * numChannels * bytesPerSample, 28);
    buf.writeUInt16LE(numChannels * bytesPerSample, 32);
    buf.writeUInt16LE(16, 34);
    buf.write('data', 36);
    buf.writeUInt32LE(dataBytes, 40);

    // Peak-normalize cleanly to -1.5 dBFS before gentle soft clip
    let peak = 0.001;
    for (let i = 0; i < this.len; i++) {
      const al = Math.abs(this.left[i]);
      const ar = Math.abs(this.right[i]);
      if (al > peak) peak = al;
      if (ar > peak) peak = ar;
    }
    const targetPeak = 0.88;
    const scale = peak > targetPeak ? targetPeak / peak : Math.min(1.35, targetPeak / peak);

    let offset = 44;
    for (let i = 0; i < this.len; i++) {
      const sL = Math.tanh(this.left[i] * scale * 1.05);
      const sR = Math.tanh(this.right[i] * scale * 1.05);
      const iL = Math.max(-32767, Math.min(32767, Math.round(sL * 32767)));
      const iR = Math.max(-32767, Math.min(32767, Math.round(sR * 32767)));
      buf.writeInt16LE(iL, offset);
      buf.writeInt16LE(iR, offset + 2);
      offset += 4;
    }
    return buf;
  }
}

function renderHipHopArrangement(
  mix: StereoMixer,
  rapStyle: EngineRapStyle,
  bpm: number,
  totalDur: number,
  seed: number
): void {
  const rng = createRng(seed + 77);
  const beat = 60 / bpm;
  const bar = beat * 4;
  const step16 = beat / 4;
  const totalBars = Math.ceil(totalDur / bar);

  // Chord progressions (MIDI notes: [bass, root, third, fifth, tension])
  const progressions: Record<EngineRapStyle, number[][]> = {
    // Cm -> Ab -> Fm -> G7 (Iconic dark minor Trap)
    modern_trap: [
      [36, 60, 63, 67, 70],
      [32, 56, 60, 63, 68],
      [41, 53, 56, 60, 65],
      [31, 55, 59, 62, 67],
    ],
    // Fm9 -> DbMaj7 -> Bbm7 -> C7#9 (Warm 90s East Coast Boom-Bap)
    boombap_90s: [
      [41, 53, 56, 60, 63],
      [37, 53, 56, 61, 65],
      [34, 58, 61, 65, 68],
      [36, 55, 58, 64, 67],
    ],
    // Ebm -> B -> C# -> A#m (Cold NY/UK Drill)
    drill_dark: [
      [39, 63, 66, 70, 75],
      [35, 59, 63, 66, 71],
      [37, 61, 65, 68, 73],
      [34, 58, 61, 65, 70],
    ],
    // Dm (Hijaz) -> Eb -> Gm -> A7 (Persian Contemporary Hip-Hop)
    persian_hiphop: [
      [38, 62, 66, 69, 74],
      [39, 63, 67, 70, 75],
      [43, 55, 58, 62, 67],
      [33, 57, 61, 64, 69],
    ],
  };

  const prog = progressions[rapStyle] || progressions.modern_trap;
  const swingAmount = rapStyle === 'boombap_90s' ? step16 * 0.24 : rapStyle === 'persian_hiphop' ? step16 * 0.14 : step16 * 0.04;

  const stepTime = (barStart: number, stepIdx: number) => {
    const isOffSixteenth = stepIdx % 2 === 1;
    const humanize = (rng() - 0.5) * 0.004;
    return barStart + stepIdx * step16 + (isOffSixteenth ? swingAmount : 0) + humanize;
  };

  if (rapStyle === 'boombap_90s') {
    mix.addVinylAtmosphere(0.011);
  }

  for (let b = 0; b < totalBars; b++) {
    const barStart = b * bar;
    if (barStart >= totalDur - 0.25) break;

    const cycle16 = b % 16;
    const isIntro = b === 0; // First bar = atmospheric intro tease + riser into drop!
    const isChorus = (cycle16 >= 5 && cycle16 <= 8) || cycle16 >= 13;
    const isBreakdownStop = cycle16 === 9; // Bar 10 beat 1-2 dramatic stop-and-drop!
    const isTurnaroundBar = b % 4 === 3;

    const chord = prog[b % 4];
    const nextChord = prog[(b + 1) % 4];
    const [bassRoot, nRoot, nThird, nFifth, nTop] = chord;

    // 1. Section Transition Risers & Crash Drops
    if (b === 0) {
      mix.addRiser(bar, Math.min(bar * 0.78, 1.35), 0.24);
    } else if (cycle16 === 5 || cycle16 === 13) {
      mix.addCrash(barStart, 0.22, -0.22);
    } else if (cycle16 === 4 || cycle16 === 12) {
      mix.addRiser(barStart + bar, Math.min(beat * 2.2, 1.2), 0.18);
    }

    // 2. Melodic Harmonic Loop (Piano/Rhodes/Tar/Bells)
    if (rapStyle === 'boombap_90s') {
      // Classic Rhodes chord stabs with human strum + soulful top note
      const stabSteps = isIntro ? [0, 8] : [0, 6, 10, 14];
      for (let sIdx = 0; sIdx < stabSteps.length; sIdx++) {
        const st = stabSteps[sIdx];
        const tHit = stepTime(barStart, st);
        const dur = st === 0 ? beat * 1.4 : beat * 0.75;
        const vel = st === 0 ? 0.16 : 0.12;
        [nRoot, nThird, nFifth, nTop].forEach((m, ni) => {
          mix.addPianoKey(tHit + ni * 0.012, dur, m, vel, -0.25 + ni * 0.16, true);
        });
      }
      if (isChorus || b % 2 === 1) {
        mix.addBellPluck(stepTime(barStart, 4), nTop + 12, 0.08, 0.3, beat);
        mix.addBellPluck(stepTime(barStart, 12), nFifth + 12, 0.075, -0.28, beat);
      }
    } else if (rapStyle === 'persian_hiphop') {
      // Dark pad sustain + Eastern Hijaz Tar/Setar rhythmic riff
      mix.addWarmPadChord(barStart, bar * 0.96, [nRoot - 12, nThird, nFifth], isChorus ? 0.085 : 0.055, isChorus);
      const easternRiff =
        b % 2 === 0
          ? [
              [0, nTop],
              [3, nFifth],
              [6, nThird],
              [8, nRoot + 12],
              [11, nFifth],
              [14, nThird],
            ]
          : [
              [0, nRoot + 12],
              [2, nTop],
              [6, nFifth],
              [10, nThird],
              [12, nFifth],
              [14, nextChord[3]],
            ];
      for (const [st, noteMidi] of easternRiff) {
        mix.addEasternPluck(stepTime(barStart, st), beat * 0.85, noteMidi, isChorus ? 0.17 : 0.14, st % 4 === 0 ? -0.25 : 0.25);
      }
      if (isChorus) {
        [nRoot, nThird, nFifth].forEach((m, ni) =>
          mix.addPianoKey(stepTime(barStart, 0) + ni * 0.008, beat * 1.6, m, 0.11, -0.15 + ni * 0.15, false)
        );
      }
    } else if (rapStyle === 'drill_dark') {
      // Menacing staccato dark piano octaves + haunting bell counter-melody
      const darkHits = [0, 3, 6, 10, 13];
      for (const st of darkHits) {
        const midiA = st === 6 ? nThird : st === 13 ? nextChord[1] : nRoot;
        mix.addPianoKey(stepTime(barStart, st), beat * 0.7, midiA, 0.15, -0.18, false);
        mix.addPianoKey(stepTime(barStart, st), beat * 0.7, midiA - 12, 0.13, 0.18, false);
      }
      if (isChorus || !isIntro) {
        mix.addWarmPadChord(barStart, bar * 0.95, [nRoot, nThird, nFifth], isChorus ? 0.08 : 0.045, isChorus);
      }
      if (isChorus) {
        mix.addBellPluck(stepTime(barStart, 2), nTop + 12, 0.13, 0.34, beat * 0.75);
        mix.addBellPluck(stepTime(barStart, 8), nFifth + 12, 0.12, -0.32, beat * 0.75);
      }
    } else {
      // modern_trap: Iconic dark minor piano stabs + haunting bell arpeggio + chorus brass/pad lift
      mix.addPianoKey(stepTime(barStart, 0), beat * 1.8, nRoot - 12, 0.15, -0.16, false);
      mix.addPianoKey(stepTime(barStart, 0) + 0.008, beat * 1.8, nThird, 0.14, 0.16, false);
      mix.addPianoKey(stepTime(barStart, 0) + 0.015, beat * 1.8, nFifth, 0.13, -0.05, false);
      mix.addPianoKey(stepTime(barStart, 8), beat * 1.4, nRoot, 0.13, 0.18, false);
      mix.addPianoKey(stepTime(barStart, 8) + 0.01, beat * 1.4, nTop, 0.12, -0.18, false);

      // Syncopated melodic hook (varies bar A vs bar B)
      const motif =
        b % 2 === 0
          ? [
              [0, nTop + 12],
              [3, nFifth + 12],
              [6, nThird + 12],
              [10, nTop + 12],
              [14, nFifth + 12],
            ]
          : [
              [0, nTop + 12],
              [4, nThird + 12],
              [8, nFifth + 12],
              [12, nRoot + 12],
              [14, nextChord[4] + 12],
            ];
      for (const [st, mNote] of motif) {
        mix.addBellPluck(stepTime(barStart, st), mNote, isChorus ? 0.14 : 0.11, st % 6 === 0 ? 0.28 : -0.26, beat);
      }
      if (isChorus) {
        mix.addWarmPadChord(barStart, bar * 0.96, [nRoot, nThird, nFifth, nTop], 0.09, true);
      }
    }

    // Intro bar plays minimal percussion buildup only
    if (isIntro) {
      mix.addRimShot(stepTime(barStart, 4), 0.22, 0.2);
      mix.addRimShot(stepTime(barStart, 12), 0.28, -0.2);
      // Pre-drop snare fill on beat 4
      mix.addSnare(stepTime(barStart, 12), 0.34, 1.0, 0);
      mix.addSnare(stepTime(barStart, 14), 0.42, 1.1, -0.1);
      mix.addSnare(stepTime(barStart, 15), 0.52, 1.15, 0.1);
      continue;
    }

    // Dramatic Verse 2 stop-and-drop (first 2 beats silent of drums, then slam back in!)
    if (isBreakdownStop) {
      mix.add808Bass(barStart, beat * 1.8, bassRoot, bassRoot, 0, 0.56, 1.8);
      mix.addCrash(barStart, 0.18, 0.2);
      mix.addSnare(stepTime(barStart, 6), 0.44, 1.05, 0);
      mix.addKick(stepTime(barStart, 8), 0.95);
      mix.add808Bass(stepTime(barStart, 8), beat * 1.5, bassRoot + 12, bassRoot, 0.12, 0.58, 1.85);
      mix.addClap(stepTime(barStart, 12), 0.54, 0);
      mix.addSnare(stepTime(barStart, 12), 0.5, 1.1, 0);
      mix.addHatRoll(stepTime(barStart, 14), step16 * 2, 4, 0.2, 0.3, -0.3, true);
      continue;
    }

    // 3. Kicks & Gliding 808 Sub-Bass Patterns
    if (rapStyle === 'drill_dark') {
      // Drill syncopated kicks + iconic octave 808 glides
      const drillKicks = isTurnaroundBar ? [0, 7, 10, 14] : [0, 7, 10];
      for (const st of drillKicks) {
        mix.addKick(stepTime(barStart, st), st === 0 ? 0.95 : 0.84, 175, 48, 11);
      }
      mix.add808Bass(stepTime(barStart, 0), beat * 1.65, bassRoot, bassRoot, 0, 0.6, 1.85);
      mix.add808Bass(stepTime(barStart, 7), beat * 0.72, bassRoot, bassRoot + 12, 0.16, 0.55, 2.0);
      mix.add808Bass(
        stepTime(barStart, 10),
        beat * 1.1,
        bassRoot + 12,
        isTurnaroundBar ? nextChord[0] : bassRoot + 7,
        0.18,
        0.58,
        1.95
      );
      if (isTurnaroundBar) {
        mix.add808Bass(stepTime(barStart, 14), beat * 0.48, bassRoot + 7, nextChord[0] + 12, 0.12, 0.52, 2.1);
      }
    } else if (rapStyle === 'boombap_90s') {
      const bbKicks = isTurnaroundBar
        ? [0, 3, 6, 10, 14, 15]
        : b % 2 === 0
          ? [0, 3, 10]
          : [0, 6, 10, 11];
      for (const st of bbKicks) {
        const g = st === 0 ? 0.94 : st === 3 || st === 11 ? 0.72 : 0.86;
        mix.addKick(stepTime(barStart, st), g, 150, 50, 9.5);
        mix.add808Bass(stepTime(barStart, st), beat * 0.85, bassRoot, bassRoot, 0, g * 0.52, 1.35);
      }
    } else if (rapStyle === 'persian_hiphop') {
      const phKicks = isTurnaroundBar ? [0, 3, 6, 10, 13, 15] : [0, 3, 6, 10];
      for (const st of phKicks) {
        const g = st === 0 ? 0.94 : 0.82;
        mix.addKick(stepTime(barStart, st), g, 165, 48, 10);
      }
      mix.add808Bass(stepTime(barStart, 0), beat * 1.4, bassRoot, bassRoot, 0, 0.56, 1.65);
      mix.add808Bass(stepTime(barStart, 6), beat * 0.9, bassRoot, bassRoot + 7, 0.08, 0.5, 1.7);
      mix.add808Bass(stepTime(barStart, 10), beat * 1.3, bassRoot, isTurnaroundBar ? nextChord[0] : bassRoot, 0.1, 0.54, 1.7);
    } else {
      // modern_trap
      const trapKicks = isTurnaroundBar
        ? [0, 6, 10, 13, 15]
        : b % 2 === 0
          ? [0, 6, 10]
          : [0, 3, 10, 14];
      for (const st of trapKicks) {
        const vel = st === 0 ? 0.96 : st === 15 ? 0.75 : 0.88;
        mix.addKick(stepTime(barStart, st), vel, 180, 44, 10.2);
      }
      mix.add808Bass(stepTime(barStart, 0), beat * 1.45, bassRoot, bassRoot, 0, 0.62, 1.85);
      mix.add808Bass(stepTime(barStart, 6), beat * 0.95, bassRoot, bassRoot, 0, 0.54, 1.8);
      if (isTurnaroundBar) {
        mix.add808Bass(stepTime(barStart, 10), beat * 0.75, bassRoot, bassRoot + 12, 0.14, 0.56, 2.0);
        mix.add808Bass(stepTime(barStart, 13), beat * 0.72, bassRoot + 12, nextChord[0], 0.14, 0.56, 1.9);
      } else {
        mix.add808Bass(stepTime(barStart, 10), beat * 1.35, bassRoot, bassRoot + (b % 2 === 1 ? 7 : 0), 0.11, 0.58, 1.85);
      }
    }

    // 4. Snare / Clap Backbeat & Ghost Grooves
    if (rapStyle === 'drill_dark') {
      // Signature Drill snare placement: beat 2 (step 4) + syncopated '& of 4' (step 14) on alternating bars
      const secondSnareStep = b % 2 === 0 ? 14 : 12;
      mix.addSnare(stepTime(barStart, 4), 0.58, 1.15, 0.02);
      mix.addClap(stepTime(barStart, 4), 0.44, -0.04);
      mix.addSnare(stepTime(barStart, secondSnareStep), 0.62, 1.18, -0.02);
      mix.addClap(stepTime(barStart, secondSnareStep), 0.46, 0.04);
      mix.addRimShot(stepTime(barStart, 9), 0.2, 0.25);
      if (isTurnaroundBar) {
        mix.addSnare(stepTime(barStart, 15), 0.36, 1.2, 0.12);
      }
    } else {
      // Standard Backbeat on Beats 2 (step 4) & 4 (step 12) + ghost notes & turnarounds
      const clapGain = rapStyle === 'boombap_90s' ? 0.18 : isChorus ? 0.5 : 0.38;
      const snareGain = rapStyle === 'boombap_90s' ? 0.62 : 0.52;
      mix.addSnare(stepTime(barStart, 4), snareGain, 1.05, 0.03);
      mix.addClap(stepTime(barStart, 4), clapGain, -0.05);
      mix.addSnare(stepTime(barStart, 12), snareGain * 1.04, 1.08, -0.03);
      mix.addClap(stepTime(barStart, 12), clapGain * 1.05, 0.05);

      // Hip-hop ghost notes / rim groove
      if (rapStyle === 'boombap_90s') {
        mix.addSnare(stepTime(barStart, 7), 0.14, 0.8, 0.14);
        mix.addSnare(stepTime(barStart, 9), 0.16, 0.85, -0.14);
      } else {
        mix.addRimShot(stepTime(barStart, 2), 0.18, 0.22);
        mix.addRimShot(stepTime(barStart, 11), 0.2, -0.22);
      }

      if (isTurnaroundBar) {
        mix.addSnare(stepTime(barStart, 14), 0.28, 1.1, 0.16);
        mix.addSnare(stepTime(barStart, 15), 0.38, 1.18, -0.16);
      }
    }

    // 5. Hi-Hat Grooves, Open Hats & Signature Trap/Drill Rolls
    if (rapStyle === 'drill_dark') {
      // Classic Drill 3-note stutter skip (x . x x . x x . x . x x)
      const drillHatSteps = [0, 3, 4, 6, 7, 9, 12, 14];
      for (const st of drillHatSteps) {
        mix.addHiHat(stepTime(barStart, st), st % 4 === 0 ? 0.2 : 0.14, false, 1.05, st % 2 === 0 ? 0.18 : -0.18);
      }
      mix.addHatRoll(stepTime(barStart, 10), step16 * 2, 3, 0.17, -0.25, 0.25, true);
      if (isTurnaroundBar) {
        mix.addHatRoll(stepTime(barStart, 15), step16, 3, 0.2, 0.2, -0.2, true);
      }
    } else if (rapStyle === 'boombap_90s') {
      // Swung 8th-note hats with selective 16th pickups & classic open hat on '& of 4'
      for (let st = 0; st < 16; st += 2) {
        const isOpen = st === 14 && b % 2 === 1;
        const accent = st % 4 === 0 ? 0.2 : 0.13;
        mix.addHiHat(stepTime(barStart, st), accent, isOpen, 0.92, 0.16);
      }
      if (b % 2 === 1) {
        mix.addHiHat(stepTime(barStart, 7), 0.1, false, 0.96, -0.12);
      }
    } else {
      // modern_trap / persian_hiphop: 8th base + 16th pickups + 32nd & triplet Trap Rolls!
      for (let st = 0; st < 16; st += 2) {
        const accent = st % 4 === 0 ? 0.21 : 0.14;
        const isOpen = st === 14 && !isTurnaroundBar && b % 2 === 1;
        mix.addHiHat(stepTime(barStart, st), accent, isOpen, 1.04, st % 4 === 0 ? 0.16 : -0.12);
      }
      // Signature rapid Trap rolls
      if (b % 2 === 0) {
        mix.addHatRoll(stepTime(barStart, 6), step16 * 2, 4, 0.18, 0.28, -0.28, true);
      } else {
        mix.addHatRoll(stepTime(barStart, 10), step16 * 2, 3, 0.17, -0.25, 0.25, false);
      }
      if (isTurnaroundBar || isChorus) {
        mix.addHatRoll(stepTime(barStart, 14), step16 * 2, 6, 0.2, 0.32, -0.32, true);
      }
    }
  }
}

function renderNonRapArrangement(
  mix: StereoMixer,
  genre: Exclude<EngineGenre, 'hiphop_rap'>,
  bpm: number,
  totalDur: number,
  seed: number
): void {
  const rng = createRng(seed + 19);
  const beat = 60 / bpm;
  const bar = beat * 4;
  const step16 = beat / 4;
  const totalBars = Math.ceil(totalDur / bar);

  const chordMap: Record<Exclude<EngineGenre, 'hiphop_rap'>, number[][]> = {
    // Dm -> Bb -> F -> C
    epic_orchestral: [
      [38, 62, 65, 69, 74],
      [34, 58, 62, 65, 70],
      [41, 53, 57, 60, 65],
      [36, 60, 64, 67, 72],
    ],
    // Am -> F -> C -> G
    emotional_ballad: [
      [45, 57, 60, 64, 69],
      [41, 53, 57, 60, 65],
      [36, 60, 64, 67, 72],
      [43, 55, 59, 62, 67],
    ],
    // Am -> F -> C -> G
    upbeat_pop: [
      [45, 57, 60, 64, 69],
      [41, 53, 57, 60, 65],
      [36, 60, 64, 67, 72],
      [43, 55, 59, 62, 67],
    ],
    // D Hijaz -> Eb -> C -> Dm (Persian Traditional)
    persian_traditional: [
      [38, 62, 66, 69, 74],
      [39, 63, 67, 70, 75],
      [36, 60, 64, 67, 72],
      [38, 62, 65, 69, 74],
    ],
    // Fm -> Db -> Bbm -> C (Dark Documentary)
    spoken_cinematic: [
      [41, 53, 56, 60, 65],
      [37, 53, 56, 61, 65],
      [34, 58, 61, 65, 70],
      [36, 55, 60, 64, 67],
    ],
  };

  const prog = chordMap[genre];
  for (let b = 0; b < totalBars; b++) {
    const barStart = b * bar;
    if (barStart >= totalDur - 0.25) break;
    const isIntro = b === 0;
    const isChorus = b % 8 >= 4;
    const isTurnaround = b % 4 === 3;
    const [bassRoot, nRoot, nThird, nFifth, nTop] = prog[b % 4];

    if (b === 1 || (b > 1 && b % 4 === 0)) {
      mix.addCrash(barStart, 0.16, -0.15);
    }

    // Pad & Chord Foundation
    mix.addWarmPadChord(
      barStart,
      bar * 0.97,
      [nRoot, nThird, nFifth],
      genre === 'epic_orchestral' || genre === 'spoken_cinematic' ? 0.11 : 0.075,
      genre === 'epic_orchestral' && isChorus
    );

    if (genre === 'persian_traditional') {
      // Rhythmic Santur/Tar arpeggio + Tombak/Daf accents
      const arp = [nRoot, nThird, nFifth, nTop, nFifth, nThird, nRoot + 12, nFifth];
      for (let i = 0; i < 8; i++) {
        mix.addEasternPluck(barStart + i * step16 * 2, beat * 0.9, arp[i], 0.15, i % 2 === 0 ? -0.22 : 0.22);
      }
      if (!isIntro) {
        [0, 6, 8, 12].forEach((st) => mix.addKick(barStart + st * step16, st === 0 ? 0.78 : 0.62, 130, 56, 11));
        [4, 10, 14].forEach((st) => mix.addRimShot(barStart + st * step16, 0.28, 0.16));
      }
      mix.add808Bass(barStart, bar * 0.85, bassRoot, bassRoot, 0, 0.4, 1.25);
    } else if (genre === 'emotional_ballad') {
      const arp = [nRoot - 12, nRoot, nThird, nFifth, nTop, nFifth, nThird, nRoot];
      for (let i = 0; i < 8; i++) {
        mix.addPianoKey(barStart + i * step16 * 2 + (rng() - 0.5) * 0.004, beat * 1.6, arp[i], 0.13, -0.2 + i * 0.05, true);
      }
      mix.add808Bass(barStart, bar * 0.9, bassRoot, bassRoot, 0, 0.36, 1.15);
      if (!isIntro) {
        mix.addKick(barStart, 0.56, 115, 48, 11);
        mix.addKick(barStart + beat * 2.5, 0.45, 115, 48, 11);
        mix.addRimShot(barStart + beat, 0.18, 0.15);
        mix.addRimShot(barStart + beat * 3, 0.2, -0.15);
      }
    } else if (genre === 'upbeat_pop') {
      // 4-on-floor kicks + groovy octave pop bass + bright piano/bell stabs
      [0, 4, 8, 12].forEach((st) => {
        mix.addKick(barStart + st * step16, 0.84, 160, 48, 11);
        mix.add808Bass(barStart + (st + 2) * step16, step16 * 1.9, bassRoot + 12, bassRoot, 0.04, 0.44, 1.45);
      });
      mix.add808Bass(barStart, beat * 0.45, bassRoot, bassRoot, 0, 0.48, 1.45);
      if (!isIntro) {
        mix.addClap(barStart + beat, 0.42, 0.04);
        mix.addSnare(barStart + beat, 0.34, 1.1, -0.04);
        mix.addClap(barStart + beat * 3, 0.44, -0.04);
        mix.addSnare(barStart + beat * 3, 0.36, 1.1, 0.04);
        for (let st = 2; st < 16; st += 4) {
          mix.addHiHat(barStart + st * step16, 0.18, st === 14 && isTurnaround, 1.05, 0.15);
        }
      }
      [0, 3, 6, 10, 14].forEach((st) => {
        [nRoot, nThird, nFifth].forEach((m, ni) =>
          mix.addPianoKey(barStart + st * step16, beat * 0.45, m, 0.1, -0.18 + ni * 0.18, true)
        );
      });
    } else {
      // epic_orchestral / spoken_cinematic
      const pulseSteps = genre === 'epic_orchestral' ? [0, 3, 6, 8, 12, 14] : [0, 8];
      for (const st of pulseSteps) {
        mix.addKick(barStart + st * step16, st === 0 ? 0.85 : 0.66, 130, 44, 8.5);
      }
      mix.add808Bass(barStart, bar * 0.92, bassRoot, bassRoot, 0, 0.48, 1.5);
      if (!isIntro) {
        mix.addSnare(barStart + beat * 2, 0.46, 0.85, 0);
        if (isTurnaround) {
          mix.addSnare(barStart + beat * 3, 0.38, 0.9, -0.1);
          mix.addSnare(barStart + beat * 3.5, 0.46, 0.95, 0.1);
        }
      }
      [0, 4, 8, 12].forEach((st, idx) => {
        const note = idx % 2 === 0 ? nTop : nFifth;
        mix.addPianoKey(barStart + st * step16, beat * 1.1, note, 0.12, idx % 2 === 0 ? -0.25 : 0.25, false);
      });
      if (isChorus && genre === 'epic_orchestral') {
        mix.addBellPluck(barStart + beat, nTop + 12, 0.11, 0.25, beat);
      }
    }
  }
}

export function synthesizeStudioBeatWav(options: BeatSynthOptions): {
  wavBuffer: Buffer;
  rapStyleUsed?: EngineRapStyle;
} {
  const seed = options.seed ?? Math.floor(Math.random() * 900000) + 1000;
  const mixer = new StereoMixer(options.durationSec, seed);
  let rapStyleUsed: EngineRapStyle | undefined;

  if (options.genre === 'hiphop_rap') {
    rapStyleUsed = options.rapStyle || 'modern_trap';
    renderHipHopArrangement(mixer, rapStyleUsed, options.bpm, options.durationSec, seed);
  } else {
    renderNonRapArrangement(mixer, options.genre, options.bpm, options.durationSec, seed);
  }

  return {
    wavBuffer: mixer.toWavBuffer(),
    rapStyleUsed,
  };
}
