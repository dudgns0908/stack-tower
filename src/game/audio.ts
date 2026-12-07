// Web Audio API sound effects. All sounds are synthesized — no assets, no paid services.

type Ctor = typeof AudioContext;

export class Sfx {
  private ctx: AudioContext | null = null;
  muted: boolean;

  constructor(muted: boolean) {
    this.muted = muted;
  }

  private ensure(): AudioContext | null {
    if (this.muted) return null;
    try {
      if (!this.ctx) {
        const w = window as unknown as { AudioContext?: Ctor; webkitAudioContext?: Ctor };
        const AC = w.AudioContext ?? w.webkitAudioContext;
        if (!AC) return null;
        this.ctx = new AC();
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return this.ctx;
    } catch {
      return null;
    }
  }

  /** Call from a user gesture so mobile browsers allow audio. */
  unlock(): void {
    this.ensure();
  }

  private tone(
    freq: number,
    dur: number,
    type: OscillatorType,
    gain: number,
    delay = 0,
    sweepTo?: number,
  ): void {
    const ctx = this.ensure();
    if (!ctx) return;
    try {
      const t0 = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (sweepTo !== undefined) osc.frequency.exponentialRampToValueAtTime(sweepTo, t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.05);
    } catch {
      /* ignore */
    }
  }

  /** Block placed (normal). Pitch rises slightly with the tower. */
  place(level: number): void {
    const f = 190 + Math.min(level, 24) * 6;
    this.tone(f, 0.09, 'square', 0.12);
    this.tone(f * 2, 0.06, 'sine', 0.06);
  }

  /** Perfect placement. Two-note chime; higher with combo. */
  perfect(combo: number): void {
    const base = 520 + Math.min(combo, 8) * 40;
    this.tone(base, 0.12, 'sine', 0.14);
    this.tone(base * 1.5, 0.16, 'sine', 0.12, 0.06);
  }

  /** Shield absorbed a miss: warm resolving chord. */
  shield(): void {
    this.tone(392, 0.1, 'sine', 0.12);
    this.tone(523, 0.14, 'sine', 0.12, 0.07);
    this.tone(659, 0.18, 'sine', 0.1, 0.14);
  }

  /** Height milestone: quick rising arpeggio. */
  milestone(): void {
    this.tone(523, 0.09, 'sine', 0.1);
    this.tone(659, 0.09, 'sine', 0.1, 0.08);
    this.tone(784, 0.09, 'sine', 0.1, 0.16);
    this.tone(1046, 0.16, 'sine', 0.12, 0.24);
  }

  /** Game over: descending sweep + low thud. */
  over(): void {
    this.tone(300, 0.5, 'sawtooth', 0.1, 0, 70);
    this.tone(90, 0.35, 'triangle', 0.16, 0.05);
  }

  /** New best record fanfare. */
  record(): void {
    this.tone(523, 0.12, 'sine', 0.12);
    this.tone(659, 0.12, 'sine', 0.12, 0.1);
    this.tone(784, 0.2, 'sine', 0.14, 0.2);
  }

  /** UI click. */
  click(): void {
    this.tone(480, 0.05, 'sine', 0.08);
  }
}