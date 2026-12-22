/**
 * The sound of riding the selected train. A recording is looped while the train is drawn moving:
 * louder and slightly faster with speed, silent at stops. If it cannot be loaded, RideSound
 * synthesises a substitute from the same speed.
 */

export const RIDE_CLIP_URL = `${import.meta.env.BASE_URL}sounds/subway-ride.mp3`;
/** The clip's last seconds are blended into its first so the loop has no audible join. */
const LOOP_FADE_S = 1.5;
/** Skipped at each end of the file: encoder padding and the recording's own fade-out. */
const TRIM_START_S = 0.1;
const TRIM_END_S = 0.4;


/**
 * Metres from one wheel hitting a rail joint to the next: the two axles of a car's rear truck,
 * the two of the following car's front truck, then the long gap under that car. That is the
 * "clickety-clack, ... clickety-clack" rhythm; it speeds up with the train.
 */
const WHEEL_GAPS = [2.1, 3.6, 2.1, 10.6];
/** Hits are scheduled this far ahead so the rhythm stays even when frames are not. */
const LOOKAHEAD_S = 0.15;
const FULL_SPEED = 22; // m/s at which everything is at its loudest

export interface Mix {
  rumble: number;
  rumbleHz: number;
  roar: number;
  roarHz: number;
  whine: number;
  whineHz: number;
  squeal: number;
}

/** Levels and pitches for a speed (m/s) and acceleration (m/s², negative when braking). */
export function mixFor(v: number, accel: number): Mix {
  const x = Math.min(1, Math.max(0, v) / FULL_SPEED);
  const braking = Math.min(1, Math.max(0, -accel - 0.3));
  return {
    rumble: 0.02 + 0.38 * Math.sqrt(x),
    rumbleHz: 70 + 190 * x,
    roar: 0.004 + 0.13 * x ** 1.4,
    roarHz: 350 + 750 * x,
    // Traction motors are loudest under power, and sing again when braking regeneratively.
    whine: v < 0.3 ? 0 : 0.005 + 0.022 * Math.min(1, Math.abs(accel)) * (1 - 0.4 * x),
    whineHz: 80 + 34 * Math.max(0, v),
    // Shoes only squeal at the slow end of a stop.
    squeal: v > 0.3 && v < 7 ? 0.05 * braking * (1 - v / 9) : 0,
  };
}

export class RideSound {
  private readonly out: GainNode;
  private readonly noise: AudioBuffer;
  private readonly rumble: { filter: BiquadFilterNode; gain: GainNode };
  private readonly roar: { filter: BiquadFilterNode; gain: GainNode };
  private readonly squeal: { filter: BiquadFilterNode; gain: GainNode };
  private readonly whine: { osc: OscillatorNode[]; gain: GainNode };
  private last: { v: number; t: number } | null = null;
  private accel = 0;
  /** Metres until the next wheel hits a joint, and which wheel of the pattern it is. */
  private toHit = 1;
  private wheel = 0;
  private moving = false;

  constructor(private readonly ctx: BaseAudioContext, destination: AudioNode = ctx.destination) {
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    const limiter = ctx.createDynamicsCompressor();
    this.out.connect(limiter).connect(destination);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    this.rumble = this.noiseBand('lowpass', 80, 0.8);
    this.roar = this.noiseBand('bandpass', 400, 0.6);
    this.squeal = this.noiseBand('bandpass', 2700, 35);

    const gain = ctx.createGain();
    gain.gain.value = 0;
    const soften = ctx.createBiquadFilter();
    soften.type = 'lowpass';
    soften.frequency.value = 1400;
    soften.connect(gain).connect(this.out);
    const osc = [1, 2.01].map(() => {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.connect(soften);
      o.start();
      return o;
    });
    this.whine = { osc, gain };
  }

  /** Begins (or switches to) a train. A standing one chimes; a moving one is simply heard. */
  board(v: number, t = this.ctx.currentTime): void {
    this.last = { v, t };
    this.accel = 0;
    this.toHit = 1;
    this.wheel = 0;
    this.moving = v > 1;
    this.out.gain.setTargetAtTime(0.95, t, 0.25);
    if (!this.moving) this.chime(t + 0.05);
  }

  /** Call every frame with the train's current speed. */
  update(v: number, t = this.ctx.currentTime): void {
    if (!this.last) return this.board(v, t);
    const dt = t - this.last.t;
    if (dt <= 0) return;
    const measured = Math.max(-2, Math.min(2, (v - this.last.v) / dt));
    this.accel += (measured - this.accel) * Math.min(1, dt / 0.4);
    this.last = { v, t };

    // Two thresholds, so a train creeping about at a stop does not chime repeatedly.
    if (!this.moving && v > 1) {
      this.moving = true;
      this.chime(t);
    } else if (this.moving && v < 0.2) {
      this.moving = false;
      this.burst(t, 0.9, 'highpass', 3200, 0.09, 0.04); // brakes releasing air
    }

    const m = mixFor(v, this.accel);
    const glide = 0.12;
    this.rumble.gain.gain.setTargetAtTime(m.rumble, t, glide);
    this.rumble.filter.frequency.setTargetAtTime(m.rumbleHz, t, glide);
    this.roar.gain.gain.setTargetAtTime(m.roar, t, glide);
    this.roar.filter.frequency.setTargetAtTime(m.roarHz, t, glide);
    this.squeal.gain.gain.setTargetAtTime(m.squeal * 6, t, glide); // narrow band: needs lifting
    this.whine.gain.gain.setTargetAtTime(m.whine, t, glide);
    this.whine.osc.forEach((o, i) => o.frequency.setTargetAtTime(m.whineHz * [1, 2.01][i], t, glide));

    this.toHit -= v * Math.min(dt, 0.5);
    while (v > 0.5 && this.toHit < v * LOOKAHEAD_S) {
      this.clack(t + Math.max(0, this.toHit) / v, 0.45 + 0.55 * Math.min(1, v / FULL_SPEED), this.wheel % 2 === 0);
      this.toHit = Math.max(0, this.toHit) + WHEEL_GAPS[this.wheel];
      this.wheel = (this.wheel + 1) % WHEEL_GAPS.length;
    }
  }

  /** Fades out; the next update boards again. */
  silence(t = this.ctx.currentTime): void {
    if (!this.last) return;
    this.last = null;
    this.out.gain.setTargetAtTime(0, t, 0.15);
  }

  private noiseBand(type: BiquadFilterType, freq: number, q: number) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(this.out);
    src.start();
    return { filter, gain };
  }

  private burst(at: number, length: number, type: BiquadFilterType, freq: number, peak: number, attack: number) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(peak, at + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    src.connect(filter).connect(gain).connect(this.out);
    src.start(at, Math.random() * 2, length);
  }

  /** One wheel over a joint: a sharp tick, a short ring of the rail and a thump below it. */
  private clack(at: number, level: number, first: boolean) {
    const vary = 0.96 + Math.random() * 0.08;
    // "Click" is higher and lighter than the "clack" that answers it.
    const pitch = (first ? 1.18 : 0.92) * vary;
    const loud = level * (first ? 0.8 : 1);
    this.burst(at, 0.045, 'bandpass', 2300 * pitch, loud * 1.1, 0.002);
    this.ring(at, 0.09, 620 * pitch, 560 * pitch, loud * 0.2, 'triangle');
    this.ring(at, 0.06, 1490 * pitch, 1430 * pitch, loud * 0.09, 'triangle');
    this.ring(at, 0.11, 150 * pitch, 70, loud * 0.5, 'sine');
  }

  private ring(at: number, length: number, from: number, to: number, peak: number, type: OscillatorType) {
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + length);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(peak, at + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(gain).connect(this.out);
    osc.start(at);
    osc.stop(at + length);
  }

  private chime(at: number) {
    [[659.25, 0, 0.55], [523.25, 0.38, 0.9]].forEach(([freq, delay, length]) => {
      const start = at + delay;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.22, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
      const osc = this.ctx.createOscillator();
      osc.frequency.value = freq;
      osc.connect(gain).connect(this.out);
      osc.start(start);
      osc.stop(start + length);
    });
  }
}

/** Samples that loop seamlessly: the final `fade` samples are cross-faded into the opening. */
export function loopSamples(data: Float32Array, fade: number): Float32Array {
  const length = data.length - fade;
  const out = data.slice(0, length);
  for (let i = 0; i < fade; i++) {
    const a = ((i / fade) * Math.PI) / 2; // equal power, so the blend does not dip in volume
    out[i] = data[i] * Math.sin(a) + data[length + i] * Math.cos(a);
  }
  return out;
}

/** Volume and playback rate of the recording at a speed in m/s. */
export function clipMix(v: number): { gain: number; rate: number } {
  const x = Math.min(1, Math.max(0, v) / FULL_SPEED);
  return { gain: v < 0.3 ? 0 : 0.3 + 0.7 * Math.sqrt(x), rate: 0.8 + 0.25 * x };
}

/** Plays the recording for as long as the train moves. */
export class ClipRide {
  private readonly source: AudioBufferSourceNode;
  private readonly gain: GainNode;

  constructor(private readonly ctx: BaseAudioContext, clip: AudioBuffer) {
    const from = Math.floor(TRIM_START_S * clip.sampleRate);
    const to = clip.length - Math.floor(TRIM_END_S * clip.sampleRate);
    const fade = Math.floor(LOOP_FADE_S * clip.sampleRate);
    const loop = ctx.createBuffer(clip.numberOfChannels, to - from - fade, clip.sampleRate);
    for (let c = 0; c < clip.numberOfChannels; c++) {
      loop.getChannelData(c).set(loopSamples(clip.getChannelData(c).subarray(from, to), fade));
    }
    this.source = ctx.createBufferSource();
    this.source.buffer = loop;
    this.source.loop = true;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.source.connect(this.gain).connect(ctx.destination);
    this.source.start();
  }

  board(v: number, t = this.ctx.currentTime): void {
    this.update(v, t);
  }

  update(v: number, t = this.ctx.currentTime): void {
    const { gain, rate } = clipMix(v);
    this.gain.gain.setTargetAtTime(gain, t, 0.25);
    this.source.playbackRate.setTargetAtTime(rate, t, 0.25);
  }

  silence(t = this.ctx.currentTime): void {
    this.gain.gain.setTargetAtTime(0, t, 0.15);
  }
}

async function createRide(ctx: AudioContext): Promise<ClipRide | RideSound> {
  try {
    const res = await fetch(RIDE_CLIP_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return new ClipRide(ctx, await ctx.decodeAudioData(await res.arrayBuffer()));
  } catch (e) {
    console.warn('subway recording unavailable, using the generated sound', e);
    return new RideSound(ctx);
  }
}

let context: AudioContext | null = null;
let ride: ClipRide | RideSound | null = null;
let riding: string | null = null;

function openContext(): AudioContext {
  const ctx = new AudioContext();
  void createRide(ctx).then((r) => {
    ride = r;
  });
  // Animation stops in a hidden tab, so the sound would otherwise freeze on one note.
  document.addEventListener('visibilitychange', () => {
    void (document.hidden ? ctx.suspend() : ctx.resume());
  });
  return ctx;
}

/** Call from a tap handler: iOS only starts audio from inside one, never from an animation frame. */
export function unlockSound(): void {
  try {
    context ??= openContext();
    if (context.state !== 'running') void context.resume().catch(() => undefined);
  } catch {
    /* no audio device or Web Audio unavailable */
  }
}

/** Per-frame entry point: the selected train and its speed, or null for silence. */
export function rideAlong(train: { id: string; v: number } | null): void {
  if (!train) {
    if (riding !== null) ride?.silence();
    riding = null;
    return;
  }
  try {
    if (!context) {
      // Browsers only allow sound after a click or key press.
      if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
      context = openContext();
    }
    if (context.state === 'suspended' && !document.hidden) void context.resume();
    if (!ride) return; // still loading; boards on a later frame
    if (riding !== train.id) {
      riding = train.id;
      ride.board(train.v);
    } else {
      ride.update(train.v);
    }
  } catch {
    /* no audio device or Web Audio unavailable: the map works without sound */
  }
}
