// Canvas renderer: tower, mover, debris, particles, popups, camera, background.

import { WORLD, hueFor } from './core';
import type { GameCore, PlaceEvent, Blueprint } from './core';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  hue: number;
  kind: 'spark' | 'ring' | 'dust' | 'face';
  w?: number;
}

interface Popup {
  text: string;
  life: number;
  maxLife: number;
  color: string;
  size: number;
  lane: number;
}

interface Star {
  x: number;
  y: number;
  r: number;
  ph: number;
  sp: number;
}

/** Deterministic PRNG so the starfield is stable across reloads. */
function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Sky zones by tower height; palettes lerp between anchors for a smooth climb. */
const ZONES = [
  { at: 0, top: [74, 144, 217], mid: [122, 184, 232], bot: [184, 220, 242], glowHue: 45 },
  { at: 20, top: [10, 18, 38], mid: [22, 50, 74], bot: [39, 75, 99], glowHue: 25 },
  { at: 40, top: [4, 7, 15], mid: [10, 21, 38], bot: [20, 38, 60], glowHue: 225 },
  { at: 58, top: [0, 0, 4], mid: [3, 6, 18], bot: [6, 10, 26], glowHue: 210 },
];

/** Floors between background landmark visits. */
const LANDMARK_STEP = 25;

/** Zone index for a floor level (window theme per floor). */
function zoneAtAlt(level: number): number {
  let zi = 0;
  for (let i = 0; i < ZONES.length; i++) if (level >= ZONES[i].at) zi = i;
  return zi;
}

/** Deterministic 0..1 hash for per-floor window patterns. */
function hash01(a: number, b: number): number {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function ss(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

const TWO_PI = Math.PI * 2;

const easeOutBack = (t: number): number => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

export class Renderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private w = 0;
  private h = 0;
  private scale = 1;
  private baseScreenY = 0;
  private camY = 0;
  private cine: { t: number; dur: number; fromScale: number; fromCam: number; toScale: number; toCam: number } | null = null;
  private onCineDone: (() => void) | null = null;
  private shake = 0;
  private flash = 0;
  private particles: Particle[] = [];
  private popups: Popup[] = [];
  private time = 0;
  bestFloors = 0;
  private landAnim = new Map<number, number>();
  private swayA = 0;
  private swayV = 0;
  private leanK = 0;
  private reduceMotion = false;
  private bgPulse = 0;
  private stars: Star[] | null = null;
  private clouds: { x: number; alt: number; s: number; p: number; sp: number; a: number }[] | null = null;
  private cloudSprite: HTMLCanvasElement | null = null;
  private meteor: { x: number; y: number; vx: number; vy: number; life: number } | null = null;
  private meteorIn = 6;
  private zone = 0;
  private skyProg = 0;
  private event: { type: number; t: number; dir: number; yw: number } | null = null;
  private nextVisitor = LANDMARK_STEP;
  private towerArt: HTMLCanvasElement | null = null;
  private artBp: Blueprint | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
    this.resize();
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.w = Math.max(1, rect.width);
    this.h = Math.max(1, rect.height);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    // Zoom out without changing the mover's travel or placement timing.
    this.scale = this.playScale();
    this.baseScreenY = this.h * 0.9;
  }

  /** Default gameplay zoom (screen px per world unit). */
  private playScale(): number {
    return Math.min(Math.min(this.w / (WORLD.width + 10), this.h / 130) * 0.62, 2.1);
  }

  /** Clears per-run background state (landmark queue). */
  resetRun(): void {
    this.event = null;
    this.nextVisitor = LANDMARK_STEP;
    this.cine = null;
    this.onCineDone = null;
    this.scale = this.playScale();
    this.camY = 0;
  }

  private sx(x: number): number {
    return this.w / 2 + x * this.scale;
  }

  private sy(y: number): number {
    return this.baseScreenY - (y - this.camY) * this.scale;
  }

  // ---- effects triggered by game events ----

  onPlace(ev: Extract<PlaceEvent, { type: 'normal' }>, combo = 0): void {
    this.landAnim.set(ev.level, 0);
    const ck = Math.min(1, combo / 12);
    this.spawnDust(ev.x - ev.width / 2, ev.y, ev.hue, 4 + Math.round(3 * ck));
    this.spawnDust(ev.x + ev.width / 2, ev.y, ev.hue, 4 + Math.round(3 * ck));
    this.swayImpulse(ev.delta);
    this.spawnSparks(ev.x - ev.width / 2, ev.y + WORLD.blockHeight / 2, ev.hue, 5 + Math.round(6 * ck), 110 + 70 * ck);
    this.spawnSparks(ev.x + ev.width / 2, ev.y + WORLD.blockHeight / 2, ev.hue, 5 + Math.round(6 * ck), 110 + 70 * ck);
    this.particles.push({
      x: ev.x,
      y: ev.y + WORLD.blockHeight / 2,
      vx: 0,
      vy: 0,
      life: 0.34,
      maxLife: 0.34,
      size: 0,
      w: ev.width / 2,
      hue: ev.hue,
      kind: 'face',
    });
    // Near-miss (kept slice under 40% of the previous width): drama, no penalty.
    if (ev.width / (ev.width + Math.abs(ev.delta)) < 0.4) {
      this.spawnSparks(ev.x, ev.y + WORLD.blockHeight / 2, 45, 8, 160);
      this.pushPopup({
        text: '아슬아슬!',
        life: 1.1,
        maxLife: 1.1,
        color: '#ffd479',
        size: 12,
      });
    }
  }

  onPerfect(ev: Extract<PlaceEvent, { type: 'perfect' }>): void {
    this.landAnim.set(ev.level, 0);
    const ck = Math.min(1, ev.combo / 12);
    this.spawnDust(ev.x - ev.width / 2, ev.y, ev.hue, 5 + Math.round(3 * ck));
    this.spawnDust(ev.x + ev.width / 2, ev.y, ev.hue, 5 + Math.round(3 * ck));
    this.swayImpulse(ev.delta);
    this.particles.push({
      x: ev.x,
      y: ev.y + WORLD.blockHeight / 2,
      vx: 0,
      vy: 0,
      life: 0.34,
      maxLife: 0.34,
      size: 0,
      w: ev.width / 2,
      hue: ev.hue,
      kind: 'face',
    });
    this.spawnSparks(ev.x - ev.width / 2, ev.y + WORLD.blockHeight / 2, ev.hue, 8 + Math.round(7 * ck), 170 + 80 * ck);
    this.spawnSparks(ev.x + ev.width / 2, ev.y + WORLD.blockHeight / 2, ev.hue, 8 + Math.round(7 * ck), 170 + 80 * ck);
    this.spawnSparks(ev.x, ev.y + WORLD.blockHeight / 2, 45, 8 + Math.round(10 * ck), 210 + 90 * ck);
    const label = ev.combo > 1 ? `PERFECT ×${ev.combo}` : 'PERFECT';
    this.pushPopup({
      text: label,
      life: 1.1,
      maxLife: 1.1,
      color: `hsl(${ev.hue} 90% 72%)`,
      size: 20,
    });
    this.flash = 0.09 + 0.05 * Math.min(1, ev.combo / 12);
  }

  onMiss(ev: Extract<PlaceEvent, { type: 'miss' }>): void {
    this.shake = 5.5;
    this.spawnSparks(ev.x, ev.y + WORLD.blockHeight / 2, ev.hue, 14, 150);
  }

  /** Shield absorbed a miss: the block snaps back instead of falling. */
  onShield(ev: Extract<PlaceEvent, { type: 'shield' }>): void {
    this.landAnim.set(ev.level, 0);
    this.spawnDust(ev.x - ev.width / 2, ev.y, 45, 5);
    this.spawnDust(ev.x + ev.width / 2, ev.y, 45, 5);
    this.particles.push({
      x: ev.x,
      y: ev.y + WORLD.blockHeight / 2,
      vx: 0,
      vy: 0,
      life: 0.4,
      maxLife: 0.4,
      size: 0,
      w: ev.width / 2,
      hue: 45,
      kind: 'face',
    });
    this.pushPopup({
      text: 'SHIELD SAVE',
      life: 1.1,
      maxLife: 1.1,
      color: 'hsl(45 95% 70%)',
      size: 16,
    });
    this.flash = 0.07;
  }

  /** Height milestone: background pulse + banner popup at the tower top. */
  milestone(placed: number, x: number, y: number): void {
    this.bgPulse = 1;
    this.particles.push({ x, y, vx: 0, vy: 0, life: 0.6, maxLife: 0.6, size: 8, hue: 45, kind: 'ring' });
    this.pushPopup({
      text: `HEIGHT ${placed}`,
      life: 1.4,
      maxLife: 1.4,
      color: 'hsl(45 95% 70%)',
      size: 20,
    });
  }

  /** User setting: disables shake, flash, sway and aurora drift. */
  setReduceMotion(on: boolean): void {
    this.reduceMotion = on;
    if (on) {
      this.swayA = 0;
      this.swayV = 0;
    }
  }

  private spawnSparks(x: number, y: number, hue: number, count: number, speed: number): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * TWO_PI;
      const s = speed * (0.35 + Math.random() * 0.65);
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * s,
        vy: Math.abs(Math.sin(a)) * s * 0.9 + 30,
        life: 0.5 + Math.random() * 0.35,
        maxLife: 0.85,
        size: 1.6 + Math.random() * 2.4,
        hue: hue + (Math.random() * 30 - 15),
        kind: 'spark',
      });
    }
    if (this.particles.length > 140) this.particles.splice(0, this.particles.length - 140);
  }

  private spawnDust(x: number, y: number, hue: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const life = 0.35 + Math.random() * 0.25;
      this.particles.push({
        x,
        y,
        vx: (Math.random() - 0.5) * 70,
        vy: 20 + Math.random() * 60,
        life,
        maxLife: life,
        size: 1 + Math.random() * 1.6,
        hue,
        kind: 'dust',
      });
    }
    if (this.particles.length > 140) this.particles.splice(0, this.particles.length - 140);
  }

  /** Milestone dasher: pops from behind the tower, then dashes the foreground. */
  private drawEvent(ev: { type: number; t: number; dir: number; yw: number }, pop: boolean): void {
    if (pop !== ev.t < 0.25) return;
    const ctx = this.ctx;
    const t = ev.t;
    const s = t < 0.25 ? easeOutBack(t / 0.25) * 1.15 : 1;
    const x = this.w / 2 + ev.dir * 26 + (t < 0.25 ? 0 : ev.dir * (t - 0.25) * 430);
    const y = this.sy(ev.yw) - 26 + (t >= 0.25 ? Math.sin((t - 0.25) * 9) * 6 : 0);
    if (x < -160 || x > this.w + 160) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(ev.dir * s, s);
    ctx.shadowColor = 'rgba(255,220,120,0.45)';
    ctx.shadowBlur = 12;
    this.drawVisitor({ type: ev.type, x: 0, y: 0, vx: 0, alpha: 1 });
    ctx.restore();
    if (t >= 0.25) {
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1.5;
      for (let i = 1; i <= 3; i++) {
        const tx = x - ev.dir * (30 + i * 24);
        ctx.beginPath();
        ctx.moveTo(tx, y - 6 + i * 5);
        ctx.lineTo(tx - ev.dir * 18, y - 6 + i * 5);
        ctx.stroke();
      }
    }
  }

  private drawBestLine(): void {
    if (this.bestFloors <= 0) return;
    const y = this.sy(this.bestFloors * WORLD.blockHeight);
    if (y < -20 || y > this.h + 20) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.38)';
    ctx.setLineDash([5, 7]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(this.sx(-120), y);
    ctx.lineTo(this.sx(120), y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = '700 10px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`BEST ${this.bestFloors}F`, Math.min(this.sx(124), this.w - 64), y - 9);
    ctx.restore();
  }

  /** Popup queue with a hard cap so fast combos never stack a wall of text. */
  private pushPopup(p: Omit<Popup, 'lane'>): void {
    this.popups.push({ ...p, lane: Math.min(this.popups.length, 3) * 26 });
    if (this.popups.length > 4) this.popups.shift();
  }

  /** Landing error kicks the tower sway in the direction of the miss. */
  private swayImpulse(delta: number): void {
    if (this.reduceMotion) return;
    this.swayV += Math.max(-1, Math.min(1, delta / 50)) * 1.5;
  }

  /** Game-over showcase: zoom out to frame the whole run, then hand back. */
  startOverCinematic(core: GameCore, done: () => void): void {
    const top = core.placed * WORLD.blockHeight;
    const span = top + 80;
    const toScale = Math.min(this.playScale(), Math.min(this.w / (WORLD.width + 60), (this.h * 0.86) / span));
    const toCam = top / 2 - (this.baseScreenY - this.h / 2) / toScale;
    this.cine = { t: 0, dur: 1.8, fromScale: this.scale, fromCam: this.camY, toScale, toCam };
    this.onCineDone = done;
  }

  // ---- main draw ----

  render(core: GameCore, dt: number): void {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (!this.reduceMotion) this.time += dt;

    if (this.cine) {
      const c = this.cine;
      c.t += dt;
      const e = 1 - Math.pow(1 - Math.min(1, c.t / c.dur), 3);
      this.scale = c.fromScale + (c.toScale - c.fromScale) * e;
      this.camY = c.fromCam + (c.toCam - c.fromCam) * e;
      if (c.t >= c.dur) {
        this.cine = null;
        const done = this.onCineDone;
        this.onCineDone = null;
        if (done) done();
      }
    } else if (core.status !== 'over') {
      // Camera: keep the action around 48% screen height once the tower is tall.
      const camTarget = Math.max(0, core.towerTopY - (0.42 * this.h) / this.scale);
      this.camY += (camTarget - this.camY) * Math.min(1, dt * 3);
    }

    this.shake = Math.max(0, this.shake - dt * 22);
    this.flash = Math.max(0, this.flash - dt * 0.9);
    for (const [lv, t] of this.landAnim) {
      if (t + dt >= 0.18) this.landAnim.delete(lv);
      else this.landAnim.set(lv, t + dt);
    }
    this.bgPulse = Math.max(0, this.bgPulse - dt * 1.4);
    if (this.reduceMotion) {
      this.swayA = 0;
      this.swayV = 0;
    } else {
      const target = Math.max(-1, Math.min(1, core.top.x / (WORLD.baseWidth * 0.9)));
      this.swayV += ((target - this.swayA) * 30 - this.swayV * 5) * dt;
      this.swayA += this.swayV * dt;
    }
    this.leanK = this.swayA * 0.035 * this.scale;

    this.drawBackground(core, dt);
    // Combo >= 5: warm embers lift off the mover — visible streak heat.
    if (!this.reduceMotion && core.combo >= 5 && core.status === 'playing' && core.mover) {
      if (Math.random() < dt * 8) {
        this.particles.push({
          x: core.mover.x,
          y: core.towerTopY + WORLD.blockHeight,
          vx: (Math.random() - 0.5) * 24,
          vy: 70 + Math.random() * 40,
          life: 0.7,
          maxLife: 0.7,
          size: 1.6,
          hue: 45,
          kind: 'spark',
        });
      }
    }

    ctx.save();
    if (this.shake > 0.2 && !this.reduceMotion) {
      ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake);
    }

    this.drawPedestal(core.placed);
    if (this.event) this.drawEvent(this.event, true);
    if (this.artBp !== core.blueprint) this.buildTowerArt(core.blueprint);
    this.drawTower(core);
    this.drawBestLine();
    if (core.mover && core.status !== 'over') this.drawMover(core);
    this.drawDebris(core);
    if (this.event) this.drawEvent(this.event, false);
    this.updateAndDrawParticles(dt);
    this.updateAndDrawPopups(dt);

    ctx.restore();

    if (this.flash > 0.003 && !this.reduceMotion) {
      ctx.fillStyle = `rgba(255,255,255,${this.flash})`;
      ctx.fillRect(0, 0, this.w, this.h);
    }
  }

  private drawBackground(core: GameCore, dt: number): void {
    const ctx = this.ctx;
    // The sky glides toward the placed count right after a placement (~1s),
    // then holds exactly: smooth per block, perfectly still while idle, and
    // the resting value is still an exact measure of how far the tower reached.
    const skyDiff = core.placed - this.skyProg;
    this.skyProg = Math.abs(skyDiff) < 0.01 ? core.placed : this.skyProg + skyDiff * Math.min(1, dt * 2.5);
    const lvl = this.skyProg;

    // Zone palettes lerp between anchors: dusk -> night -> high -> space.
    let z = 0;
    while (z < ZONES.length - 2 && lvl >= ZONES[z + 1].at) z++;
    const t = Math.min(1, Math.max(0, (lvl - ZONES[z].at) / (ZONES[z + 1].at - ZONES[z].at)));
    const za = ZONES[z];
    const zb = ZONES[z + 1];
    const lerp3 = (a: number[], b: number[], f: number): string =>
      `rgb(${Math.round(a[0] + (b[0] - a[0]) * f)},${Math.round(a[1] + (b[1] - a[1]) * f)},${Math.round(a[2] + (b[2] - a[2]) * f)})`;
    const g = ctx.createLinearGradient(0, 0, 0, this.h);
    g.addColorStop(0, lerp3(za.top, zb.top, t));
    g.addColorStop(0.5, lerp3(za.mid, zb.mid, t));
    g.addColorStop(1, lerp3(za.bot, zb.bot, t));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);
    const glowHue = za.glowHue + (zb.glowHue - za.glowHue) * t;

    // Banner + pulse when a new altitude band is reached.
    const zi = z + (t >= 1 ? 1 : 0);
    if (zi > this.zone) {
      this.bgPulse = 1;
    }
    this.zone = zi;

    // The sun: high at dawn, sinking toward the horizon as the tower climbs.
    const sunF = 1 - ss(6, 16, lvl);
    if (sunF > 0.01) {
      const sxp = this.w * 0.74;
      const syp = this.h * (0.16 + 0.55 * ss(0, 16, lvl));
      const sr = this.h * 0.045;
      const halo = ctx.createRadialGradient(sxp, syp, 0, sxp, syp, sr * 6);
      halo.addColorStop(0, `rgba(255,244,214,${0.5 * sunF})`);
      halo.addColorStop(0.25, `rgba(255,226,160,${0.18 * sunF})`);
      halo.addColorStop(1, 'rgba(255,226,160,0)');
      ctx.fillStyle = halo;
      ctx.fillRect(sxp - sr * 6, syp - sr * 6, sr * 12, sr * 12);
      ctx.fillStyle = `rgba(255,250,232,${0.95 * sunF})`;
      ctx.beginPath();
      ctx.arc(sxp, syp, sr, 0, TWO_PI);
      ctx.fill();
    }

    if (!this.stars) {
      const rnd = mulberry32(20261208);
      this.stars = Array.from({ length: 140 }, () => ({
        x: rnd(),
        y: rnd() * 0.9,
        r: 0.8 + rnd() * 1.6,
        ph: rnd() * TWO_PI,
        sp: 0.6 + rnd() * 1.6,
      }));
    }
    // Starfield: quiet depth cue; the sky reads denser as the tower climbs.
    const sky = ss(10, 26, lvl) * 0.85 + (zi >= 3 ? 0.15 : 0);
    const drift = this.camY * this.scale * 0.12;
    ctx.fillStyle = '#dfe6ff';
    for (const s of this.stars) {
      const py = (((s.y * this.h + drift) % this.h) + this.h) % this.h;
      const tw = this.reduceMotion ? 0.65 : 0.45 + 0.55 * Math.sin(this.time * s.sp + s.ph);
      ctx.globalAlpha = sky * (0.25 + 0.5 * tw) * (s.r / 2.4);
      ctx.fillRect(s.x * this.w, py, s.r, s.r);
    }
    ctx.globalAlpha = 1;

    // Drifting cloud banks behind the tower; bold by day, gone in space.
    const nightF = ss(10, 26, lvl);
    const gate = 1 - ss(24, 40, lvl);
    const cloudK = 1 + 1.6 * (1 - nightF);
    if (gate > 0.01) {
      if (!this.clouds) {
        const rnd = mulberry32(99123);
        this.clouds = Array.from({ length: 12 }, () => ({
          x: rnd() * 1.4 - 0.2,
          alt: 16 + rnd() * 300,
          s: 0.7 + rnd() * 1.3,
          p: 0.3 + rnd() * 0.35,
          sp: 0.6 + rnd() * 1.4,
          a: 0.05 + rnd() * 0.07,
        }));
      }
      if (!this.cloudSprite) this.cloudSprite = this.makeCloudSprite();
      const spr = this.cloudSprite;
      for (const c of this.clouds) {
        if (!this.reduceMotion) {
          c.x += (c.sp * dt) / this.w;
          if (c.x > 1.25) c.x -= 1.45;
        }
        const cw = 85 * c.s * this.scale;
        const chh = cw * 0.5;
        const yS = this.baseScreenY - (c.alt - this.camY * c.p) * this.scale * 0.45;
        if (yS < -chh || yS > this.h + chh) continue;
        ctx.globalAlpha = Math.min(0.5, c.a * gate * cloudK);
        ctx.drawImage(spr, c.x * this.w - cw / 2, yS - chh / 2, cw, chh);
      }
      ctx.globalAlpha = 1;
    }

    // Rare meteor streaks once the sky is properly dark.
    if (lvl >= 10 && !this.reduceMotion) {
      if (this.meteor) {
        const m = this.meteor;
        m.life -= dt;
        m.x += m.vx * dt;
        m.y += m.vy * dt;
        if (m.life > 0) {
          const a = Math.min(1, m.life / 0.35) * 0.5;
          const tx = m.x - m.vx * 0.14;
          const ty = m.y - m.vy * 0.14;
          const lg = ctx.createLinearGradient(m.x, m.y, tx, ty);
          lg.addColorStop(0, `rgba(255,255,255,${a})`);
          lg.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.strokeStyle = lg;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(m.x, m.y);
          ctx.lineTo(tx, ty);
          ctx.stroke();
        } else {
          this.meteor = null;
        }
      } else {
        this.meteorIn -= dt;
        if (this.meteorIn <= 0) {
          this.meteorIn = 5 + Math.random() * 7;
          const ang = Math.PI * (0.72 + Math.random() * 0.12);
          const spd = 260 + Math.random() * 160;
          this.meteor = {
            x: this.w * (0.3 + Math.random() * 0.6),
            y: this.h * (0.08 + Math.random() * 0.25),
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd * 0.5,
            life: 0.7,
          };
        }
      }
    }

    // Milestone dasher every LANDMARK_STEP floors: pops out from behind the
    // tower edge, then rockets across the foreground.
    if (!this.event && core.placed >= this.nextVisitor) {
      this.nextVisitor += LANDMARK_STEP;
      const n = this.nextVisitor - LANDMARK_STEP;
      this.event = {
        type: Math.floor(n / LANDMARK_STEP) % 4,
        t: 0,
        dir: (n / LANDMARK_STEP) % 2 === 0 ? 1 : -1,
        yw: core.towerTopY,
      };
      this.shake = Math.max(this.shake, 3.5);
      this.bgPulse = 0.8;
      this.pushPopup({ text: `${n}F!`, life: 1.2, maxLife: 1.2, color: 'hsl(45 95% 70%)', size: 16 });
    }
    if (this.event) {
      this.event.t += dt;
      if (this.event.t > 2.3) this.event = null;
    }

    // High-altitude gusts: faint wind streaks while speed modulates.
    const gust = core.gustFactor() - 1;
    if (gust > 0.02 && !this.reduceMotion) {
      ctx.strokeStyle = `rgba(255,255,255,${0.05 + gust * 0.5})`;
      ctx.lineWidth = 1;
      for (const [yy, len] of [[0.22, 0.16], [0.4, 0.22], [0.63, 0.14]] as const) {
        const ph = (this.time * 0.25 + yy) % 1;
        const x0 = this.w * (ph * 1.4 - 0.2);
        ctx.beginPath();
        ctx.moveTo(x0, this.h * yy);
        ctx.lineTo(x0 + this.w * len, this.h * yy);
        ctx.stroke();
      }
    }
    // Horizon glow anchored behind the tower base; hue follows the zone.
    const hy = this.sy(0);
    const glow = ctx.createRadialGradient(this.w / 2, hy, 0, this.w / 2, hy, this.h * 0.5);
    glow.addColorStop(0, `hsla(${glowHue} 75% 55% / ${0.1 + this.bgPulse * 0.12})`);
    glow.addColorStop(1, 'hsla(0 0% 0% / 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, this.w, this.h);

    // Earth limb: in space the climb pays off with the planet's rim below.
    const earthF = ss(44, 56, lvl);
    if (earthF > 0.01) {
      const eg = ctx.createRadialGradient(this.w / 2, this.h * 1.42, this.h * 0.55, this.w / 2, this.h * 1.42, this.h * 1.05);
      eg.addColorStop(0, `rgba(90,150,230,${0.3 * earthF})`);
      eg.addColorStop(0.75, `rgba(50,100,190,${0.14 * earthF})`);
      eg.addColorStop(1, 'rgba(50,100,190,0)');
      ctx.fillStyle = eg;
      ctx.fillRect(0, this.h * 0.55, this.w, this.h * 0.45);
      ctx.strokeStyle = `rgba(160,205,255,${0.35 * earthF})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(this.w / 2, this.h * 1.42, this.h * 0.87, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    }

    // Vignette.
    const v = ctx.createRadialGradient(this.w / 2, this.h * 0.45, this.h * 0.35, this.w / 2, this.h * 0.5, this.h * 0.95);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,0.32)');
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, this.w, this.h);
  }

  /** Soft radial blob sprite drawn once, reused for every cloud. */
  private makeCloudSprite(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = 170;
    c.height = 85;
    const g = c.getContext('2d')!;
    const blob = (x: number, y: number, r: number): void => {
      const rg = g.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, 'rgba(255,255,255,0.9)');
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = rg;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    };
    blob(60, 52, 34);
    blob(95, 44, 40);
    blob(125, 55, 30);
    blob(40, 60, 24);
    return c;
  }

  /** Background silhouette visitor: blimp, satellite, island, or comet. */
  private drawVisitor(v: { type: number; x: number; y: number; vx: number; alpha: number }): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = v.alpha;
    ctx.fillStyle = 'rgba(9,13,27,0.92)';
    if (v.type === 0) {
      // Blimp.
      ctx.beginPath();
      ctx.ellipse(v.x, v.y, 52, 18, 0, 0, TWO_PI);
      ctx.fill();
      ctx.strokeStyle = 'rgba(170,200,255,0.3)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(v.x - 50, v.y);
      ctx.lineTo(v.x - 70, v.y - 12);
      ctx.lineTo(v.x - 70, v.y + 12);
      ctx.closePath();
      ctx.fill();
      ctx.fillRect(v.x - 11, v.y + 15, 22, 7);
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(v.x, v.y - 4, 40, 7, 0, Math.PI, TWO_PI);
      ctx.stroke();
      ctx.fillStyle = `rgba(255,90,90,${0.35 + 0.65 * Math.abs(Math.sin(this.time * 6))})`;
      ctx.beginPath();
      ctx.arc(v.x, v.y - 20, 3, 0, TWO_PI);
      ctx.fill();
    } else if (v.type === 1) {
      // Satellite with solar panels.
      ctx.fillRect(v.x - 10, v.y - 7, 20, 14);
      ctx.fillRect(v.x - 44, v.y - 4, 30, 9);
      ctx.fillRect(v.x + 14, v.y - 4, 30, 9);
      ctx.strokeStyle = 'rgba(170,200,255,0.3)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.3)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(v.x, v.y - 11, 7, Math.PI * 0.15, Math.PI * 0.85, true);
      ctx.stroke();
      ctx.fillStyle = `rgba(120,255,160,${0.4 + 0.6 * Math.abs(Math.sin(this.time * 5))})`;
      ctx.fillRect(v.x - 2, v.y - 9, 4, 3);
    } else if (v.type === 2) {
      // Floating island.
      ctx.beginPath();
      ctx.ellipse(v.x, v.y, 46, 13, 0, 0, TWO_PI);
      ctx.fill();
      ctx.strokeStyle = 'rgba(170,200,255,0.3)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(v.x - 40, v.y + 4);
      ctx.lineTo(v.x, v.y + 38);
      ctx.lineTo(v.x + 40, v.y + 4);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(170,200,255,0.3)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    } else {
      // Comet: bright head with a tail against travel direction.
      const t = v.vx > 0 ? -1 : 1;
      const grad = ctx.createLinearGradient(v.x, v.y, v.x + t * 95, v.y - 8);
      grad.addColorStop(0, 'rgba(220,235,255,0.7)');
      grad.addColorStop(1, 'rgba(220,235,255,0)');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(v.x, v.y);
      ctx.lineTo(v.x + t * 95, v.y - 8);
      ctx.stroke();
      ctx.fillStyle = 'rgba(235,245,255,0.9)';
      ctx.beginPath();
      ctx.arc(v.x, v.y, 6, 0, TWO_PI);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawPedestal(lvl: number): void {
    const ctx = this.ctx;
    const dayF = 1 - ss(8, 20, lvl);
    if (dayF > 0.01) {
      ctx.save();
      ctx.globalAlpha = dayF;
      // Hazy ridges behind the meadow, anchored to the world so they sink as we climb.
      this.drawRidge(36, 22, 'rgba(126,152,178,0.5)', 11);
      this.drawRidge(22, 11, 'rgba(94,122,148,0.7)', 29);
      // Meadow the tower stands on.
      const yTop = this.sy(2);
      const mw = Math.max(this.w * 1.2, 340 * this.scale);
      const mg = ctx.createLinearGradient(0, yTop, 0, yTop + 30);
      mg.addColorStop(0, 'rgba(104,176,98,0.95)');
      mg.addColorStop(1, 'rgba(52,110,66,0.9)');
      ctx.fillStyle = mg;
      ctx.fillRect(this.w / 2 - mw / 2, yTop, mw, 30);
      ctx.fillStyle = 'rgba(140,208,120,0.9)';
      const rnd = mulberry32(5);
      for (let i = 0; i < 60; i++) {
        const gx = this.w / 2 - mw / 2 + rnd() * mw;
        const gh = 3 + rnd() * 6;
        ctx.fillRect(gx, yTop - gh, 1.6, gh);
      }
      ctx.restore();
    }
    // Soft ground shade below the horizon; no hard platform box.
    const yTop = this.sy(0);
    const gg = ctx.createLinearGradient(0, yTop, 0, this.h);
    gg.addColorStop(0, `rgba(16,24,18,${0.35 + 0.25 * dayF})`);
    gg.addColorStop(1, 'rgba(16,24,18,0)');
    ctx.fillStyle = gg;
    ctx.fillRect(0, yTop, this.w, this.h - yTop);
  }

  /** Jagged mountain ridge in world heights, filled down to the ground line. */
  private drawRidge(hi: number, lo: number, color: string, seed: number): void {
    const ctx = this.ctx;
    const rnd = mulberry32(seed);
    ctx.beginPath();
    ctx.moveTo(-30, this.sy(-6));
    for (let x = -30; x <= this.w + 30; x += 30) {
      ctx.lineTo(x, this.sy(lo + rnd() * (hi - lo)));
    }
    ctx.lineTo(this.w + 30, this.sy(-6));
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  /** Paints the run's finished-tower illustration once; blocks sample slices of it. */
  private buildTowerArt(bp: Blueprint): void {
    const P = 4;
    const head = 8;
    const c = document.createElement('canvas');
    c.width = 120 * P;
    c.height = (bp.height * WORLD.blockHeight + head) * P;
    const g = c.getContext('2d');
    if (!g) return;
    const H = c.height;
    const wx = (x: number): number => (x + 60) * P;
    const wall = g.createLinearGradient(0, 0, 0, H);
    wall.addColorStop(0, '#4a5578');
    wall.addColorStop(0.5, '#39425f');
    wall.addColorStop(1, '#2b3349');
    g.fillStyle = wall;
    g.fillRect(0, 0, c.width, H);
    const rowH = WORLD.blockHeight * P;
    for (let lv = 0; lv < bp.height; lv++) {
      const y = H - (lv + 1) * rowH;
      const wB = bp.widths[lv];
      // Floor seam keeps the mural continuous across blocks.
      g.fillStyle = 'rgba(0,0,0,0.28)';
      g.fillRect(0, y, c.width, 1);
      // Window grid inside the silhouette width.
      for (let x = -36; x <= 36; x += 12) {
        if (Math.abs(x) > wB / 2 - 5) continue;
        g.fillStyle = hash01(lv, x) < 0.4 ? '#ffd9a0' : '#0e1626';
        g.fillRect(wx(x - 3), y + rowH * 0.3, 6 * P, rowH * 0.44);
      }
      // Pilasters trace the silhouette edges.
      g.fillStyle = '#6a76a0';
      g.fillRect(wx(-wB / 2), y, 2 * P, rowH);
      g.fillRect(wx(wB / 2 - 2), y, 2 * P, rowH);
      // Cornice ledge where the plan steps inward.
      if (lv > 0 && wB < bp.widths[lv - 1]) {
        g.fillStyle = '#8a96c0';
        g.fillRect(wx(-wB / 2 - 2), y, (wB + 4) * P, 3 * P);
      }
      // Podium entrance arches on the lowest floors.
      if (lv < 3) {
        g.fillStyle = '#101828';
        g.beginPath();
        g.arc(wx(0), y + rowH * 0.75, wB * 0.16 * P, Math.PI, 0);
        g.fill();
        g.fillRect(wx(-wB * 0.16), y + rowH * 0.75, wB * 0.32 * P, rowH * 0.25);
      }
    }
    // Crown: spire with a beacon above the top floor.
    const topW = bp.widths[bp.height - 1];
    g.fillStyle = '#c8d2f0';
    g.beginPath();
    g.moveTo(wx(-topW / 2), head * P);
    g.lineTo(wx(0), 2);
    g.lineTo(wx(topW / 2), head * P);
    g.closePath();
    g.fill();
    g.fillStyle = '#ff5a5a';
    g.beginPath();
    g.arc(wx(0), 3, 2.5, 0, TWO_PI);
    g.fill();
    this.towerArt = c;
    this.artBp = bp;
  }

  private drawBlockFace(xPx: number, yPx: number, wPx: number, hPx: number, hue: number, glow: boolean, level = -1, worldW = 0): void {
    const ctx = this.ctx;
    const r = Math.min(5, hPx * 0.22);
    const g = ctx.createLinearGradient(0, yPx, 0, yPx + hPx);
    g.addColorStop(0, `hsl(${hue} 62% 62%)`);
    g.addColorStop(1, `hsl(${hue} 56% 44%)`);
    if (glow) {
      ctx.save();
      ctx.shadowColor = `hsla(${hue} 90% 70% / 0.9)`;
      ctx.shadowBlur = 9;
    }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.roundRect(xPx, yPx, wPx, hPx, r);
    ctx.fill();
    if (glow) ctx.restore();

    // Slab finish: lit top lid, seam, and crisp opaque edges.
    const faceH = Math.max(2, hPx * 0.24);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(xPx, yPx, wPx, hPx, r);
    ctx.clip();
    // Lit top lid.
    const face = ctx.createLinearGradient(0, yPx, 0, yPx + faceH);
    face.addColorStop(0, `hsl(${hue} 68% 74%)`);
    face.addColorStop(1, `hsl(${hue} 62% 60%)`);
    ctx.fillStyle = face;
    ctx.fillRect(xPx, yPx, wPx, faceH);
    // Seam where lid meets front and side.
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(xPx, yPx + faceH, wPx, 1);
    // Crisp lit top edge.
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.fillRect(xPx, yPx + 0.5, wPx, 1.5);
    // Tower mural: the run's finished picture, sliced per floor in world space.
    if (level >= 0 && this.towerArt && worldW > 0) {
      const P = 4;
      const bp = this.artBp!;
      const head = 8;
      const sh = WORLD.blockHeight * P;
      const sy0 = Math.max(0, (bp.height * WORLD.blockHeight + head - (level + 1) * WORLD.blockHeight) * P);
      const sw = worldW * P;
      // Block-local center crop: the face never slides as the block moves.
      const sx0 = Math.max(0, Math.min(this.towerArt.width - sw, (60 - worldW / 2) * P));
      ctx.drawImage(this.towerArt, sx0, sy0, sw, sh, xPx, yPx, wPx, hPx);
      // Hue wash keeps the ramp identity over the monochrome mural.
      ctx.fillStyle = `hsla(${hue} 70% 62% / 0.3)`;
      ctx.beginPath();
      ctx.roundRect(xPx, yPx, wPx, hPx, r);
      ctx.fill();
      const zi = zoneAtAlt(level);
      const tint = zi === 2 ? 'rgba(10,16,40,0.35)' : zi === 3 ? 'rgba(4,8,20,0.45)' : zi === 1 ? 'rgba(255,150,90,0.1)' : null;
      if (tint) {
        ctx.fillStyle = tint;
        ctx.beginPath();
        ctx.roundRect(xPx, yPx, wPx, hPx, r);
        ctx.fill();
      }
    }
    // Left edge highlight, opaque.
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.fillRect(xPx + 0.5, yPx + faceH, 1.5, hPx - faceH);
    // Grounding shade at the bottom.
    ctx.fillStyle = 'rgba(0,0,0,0.14)';
    ctx.fillRect(xPx, yPx + hPx - Math.max(2, hPx * 0.16), wPx, Math.max(2, hPx * 0.16));
    ctx.restore();
  }

  private drawTower(core: GameCore): void {
    const ctx = this.ctx;
    const hPx = WORLD.blockHeight * this.scale;
    for (const b of core.tower) {
      const topY = (b.level + 1) * WORLD.blockHeight;
      const yPx = this.sy(topY);
      if (yPx > this.h + hPx || yPx + hPx < -hPx) continue;
      const dx = this.leanK * topY;
      let wPx = b.width * this.scale;
      let hB = hPx;
      const anim = this.landAnim.get(b.level);
      if (anim !== undefined && !this.reduceMotion) {
        // Landing squash: compressed then settled, anchored at the bottom edge.
        const k = (1 - Math.min(1, anim / 0.18)) ** 2;
        hB = hPx * (1 - 0.22 * k);
        wPx = b.width * this.scale * (1 + 0.14 * k);
      }
      this.drawBlockFace(this.sx(b.x) + dx - wPx / 2, yPx + (hPx - hB), wPx, hB, b.hue, false, b.level, b.width);
      // Contact shadow cast by the block above onto the overlap zone.
      const next = core.tower[b.level + 1];
      if (next) {
        const oL = Math.max(b.x - b.width / 2, next.x - next.width / 2);
        const oR = Math.min(b.x + b.width / 2, next.x + next.width / 2);
        if (oR > oL) {
          const ao = ctx.createLinearGradient(0, yPx, 0, yPx + hPx * 0.45);
          ao.addColorStop(0, 'rgba(0,0,0,0.32)');
          ao.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = ao;
          ctx.fillRect(this.sx(oL), yPx, (oR - oL) * this.scale, hPx * 0.45);
        }
      }
    }
  }

  private drawMover(core: GameCore): void {
    const m = core.mover;
    if (!m) return;
    const ctx = this.ctx;
    const hPx = WORLD.blockHeight * this.scale;
    const level = core.tower.length;
    const topY = (level + 1) * WORLD.blockHeight;
    const bob = this.reduceMotion ? 0 : Math.sin(this.time * 2.2) * 1.2 * this.scale;
    const yPx = this.sy(topY) - bob;
    const wPx = m.width * this.scale;
    const dx = this.leanK * topY;
    // Drop shadow on the tower top, clipped to the overlap so it never floats.
    const topB = core.top;
    const oL = Math.max(m.x - m.width / 2, topB.x - topB.width / 2);
    const oR = Math.min(m.x + m.width / 2, topB.x + topB.width / 2);
    if (oR > oL) {
      ctx.save();
      ctx.globalAlpha = 0.25;
      ctx.fillStyle = '#000';
      ctx.beginPath();
      ctx.ellipse(this.sx((oL + oR) / 2) + dx, this.sy(level * WORLD.blockHeight), (oR - oL) * this.scale * 0.42, Math.max(2, hPx * 0.12), 0, 0, TWO_PI);
      ctx.fill();
      ctx.restore();
    }
    let hue = hueFor(level);
    // Motion ghosts trailing the sweep: speed reads without clutter.
    if (!this.reduceMotion) {
      for (const [off, a] of [[16, 0.1], [32, 0.05]] as const) {
        ctx.globalAlpha = a;
        ctx.fillStyle = `hsl(${hue} 70% 60%)`;
        ctx.beginPath();
        ctx.roundRect(this.sx(m.x - m.dir * off) + dx - wPx / 2, yPx, wPx, hPx, Math.min(5, hPx * 0.22));
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    ctx.save();
    if (m.blip > 0) {
      // Fake-out warning: blink, or a steady amber tint when motion is reduced.
      if (this.reduceMotion) hue = 40;
      else ctx.globalAlpha = 0.55 + 0.45 * Math.abs(Math.sin(this.time * 26));
    }
    this.drawBlockFace(this.sx(m.x) + dx - wPx / 2, yPx, wPx, hPx, hue, true, level, m.width);
    ctx.restore();
  }

  private drawDebris(core: GameCore): void {
    const ctx = this.ctx;
    const hPx = WORLD.blockHeight * this.scale;
    for (const d of core.debris) {
      const yPx = this.sy(d.y + WORLD.blockHeight);
      if (yPx > this.h + hPx * 2) continue;
      ctx.save();
      ctx.globalAlpha = Math.max(0, d.alpha);
      ctx.translate(this.sx(d.x), yPx + hPx / 2);
      ctx.rotate(d.rot);
      this.drawBlockFace((-d.width * this.scale) / 2, -hPx / 2, d.width * this.scale, hPx, d.hue, false);
      ctx.restore();
    }
  }

  private updateAndDrawParticles(dt: number): void {
    const ctx = this.ctx;
    for (const p of this.particles) {
      p.life -= dt;
      if (p.kind !== 'ring' && p.kind !== 'face') {
        p.vy -= (p.kind === 'spark' ? 500 : 240) * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
    }
    this.particles = this.particles.filter((p) => p.life > 0);

    for (const p of this.particles) {
      const t = p.life / p.maxLife;
      const xPx = this.sx(p.x);
      const yPx = this.sy(p.y);
      if (p.kind === 'spark') {
        ctx.globalAlpha = Math.max(0, t);
        ctx.fillStyle = `hsl(${p.hue} 90% 70%)`;
        ctx.beginPath();
        ctx.arc(xPx, yPx, p.size * this.scale * 0.28 * (0.5 + t * 0.5), 0, TWO_PI);
        ctx.fill();
      } else if (p.kind === 'dust') {
        ctx.globalAlpha = Math.max(0, t) * 0.55;
        ctx.fillStyle = `hsl(${p.hue} 35% 82%)`;
        ctx.beginPath();
        ctx.arc(xPx, yPx, p.size * this.scale * 0.22, 0, TWO_PI);
        ctx.fill();
      } else if (p.kind === 'face') {
        const prog = 1 - t;
        const hw = (p.w ?? 8) * this.scale;
        const hh = WORLD.blockHeight * 0.5 * this.scale;
        const grow = (1 - (1 - prog) * (1 - prog)) * 3 * this.scale;
        ctx.globalAlpha = t * t * 0.35;
        ctx.fillStyle = `hsl(${p.hue} 90% 70%)`;
        ctx.beginPath();
        ctx.roundRect(xPx - hw, yPx - hh, hw * 2, hh * 2, 4);
        ctx.fill();
        ctx.globalAlpha = t * 0.9;
        ctx.strokeStyle = `hsl(${p.hue} 95% 75%)`;
        ctx.lineWidth = 2.5 * t + 0.5;
        ctx.beginPath();
        ctx.roundRect(xPx - hw - grow, yPx - hh - grow, (hw + grow) * 2, (hh + grow) * 2, 4);
        ctx.stroke();
      } else {
        // Expanding ring.
        const prog = 1 - t;
        ctx.globalAlpha = Math.max(0, t * 0.9);
        ctx.strokeStyle = `hsl(${p.hue} 95% 75%)`;
        ctx.lineWidth = 3 * t + 0.5;
        ctx.beginPath();
        const base = p.w !== undefined ? p.w * this.scale : 8 * this.scale * 0.28;
        ctx.arc(xPx, yPx, base + prog * 30 * this.scale * 0.28, 0, TWO_PI);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  private updateAndDrawPopups(dt: number): void {
    const ctx = this.ctx;
    for (const p of this.popups) {
      p.life -= dt;
    }
    this.popups = this.popups.filter((p) => p.life > 0);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const p of this.popups) {
      const t = p.life / p.maxLife;
      const pop = 1 + (1 - Math.min(1, (1 - t) * 6)) * 0.25;
      ctx.globalAlpha = Math.max(0, Math.min(1, t * 1.6));
      ctx.font = `800 ${Math.round(p.size * pop * Math.max(0.85, this.scale / 3))}px system-ui, -apple-system, "Segoe UI", sans-serif`;
      ctx.fillStyle = p.color;
      ctx.shadowColor = 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = 10;
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0,0,0,0.5)';
      const yPx = this.h * 0.3 - p.lane - (p.maxLife - p.life) * 30;
      ctx.strokeText(p.text, this.w / 2, yPx);
      ctx.fillText(p.text, this.w / 2, yPx);
    }
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }
}