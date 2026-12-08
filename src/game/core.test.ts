import { describe, it, expect } from 'vitest';
import {
  GameCore,
  WORLD,
  speedForLevel,
  perfectPoints,
  perfectTolerance,
  hueFor,
} from './core';

/** Force the mover to an exact position, as if the player tapped there. */
function placeAt(core: GameCore, x: number) {
  core.mover!.x = x;
  return core.place();
}

describe('setup', () => {
  it('starts ready with a base block and no mover', () => {
    const core = new GameCore();
    expect(core.status).toBe('ready');
    expect(core.tower).toHaveLength(1);
    expect(core.tower[0].width).toBe(WORLD.baseWidth);
    expect(core.mover).toBeNull();
  });

  it('start() resets and spawns a mover at the world edge', () => {
    const core = new GameCore();
    core.start();
    expect(core.status).toBe('playing');
    expect(core.mover).not.toBeNull();
    const half = WORLD.width / 2;
    expect(core.mover!.x).toBeCloseTo(-half + core.mover!.width / 2, 6);
    expect(core.mover!.dir).toBe(1);
  });
});

describe('block collision', () => {
  it('exact placement keeps full width and centers on the block below', () => {
    const core = new GameCore();
    core.start();
    const ev = placeAt(core, 0);
    expect(ev!.type).toBe('perfect');
    const top = core.top;
    expect(top.width).toBe(WORLD.baseWidth);
    expect(top.x).toBeCloseTo(0, 6);
  });

  it('partial overlap keeps only the intersection and spawns debris', () => {
    const core = new GameCore();
    core.start();
    // Mover width 100, offset 20 → overlap 80, debris width 20 on the right.
    const ev = placeAt(core, 20);
    expect(ev!.type).toBe('normal');
    expect(core.top.width).toBeCloseTo(80, 6);
    expect(core.top.x).toBeCloseTo(10, 6); // intersection center: [−30..50] ∩ … → 10
    expect(core.debris).toHaveLength(1);
    expect(core.debris[0].width).toBeCloseTo(20, 6);
    expect(core.debris[0].vx).toBeGreaterThan(0);
  });

  it('left-side overhang mirrors the debris to the left', () => {
    const core = new GameCore();
    core.start();
    placeAt(core, -20);
    expect(core.top.width).toBeCloseTo(80, 6);
    expect(core.debris[0].width).toBeCloseTo(20, 6);
    expect(core.debris[0].vx).toBeLessThan(0);
  });

  it('shrinkage compounds: narrow blocks slice further', () => {
    const core = new GameCore();
    core.start();
    placeAt(core, 20); // width 80, center 10
    placeAt(core, 10 + 30); // offset 30 from center 10 → overlap 50
    expect(core.top.width).toBeCloseTo(50, 6);
  });

  it('no overlap at all ends the game and drops the block', () => {
    const core = new GameCore();
    core.start();
    const ev = placeAt(core, WORLD.baseWidth); // edges touch exactly → zero overlap
    expect(ev!.type).toBe('miss');
    expect(core.status).toBe('over');
    expect(core.debris).toHaveLength(1);
    expect(core.debris[0].width).toBe(WORLD.baseWidth);
    // No further placements possible.
    expect(core.place()).toBeNull();
  });

  it('debris pops up, falls with gravity, and is culled below the floor', () => {
    const core = new GameCore();
    core.start();
    placeAt(core, 20);
    const d = core.debris[0];
    const y0 = d.y;
    // Initial pop: rises briefly before gravity takes over.
    for (let i = 0; i < 5; i++) core.update(0.016);
    expect(d.y).toBeGreaterThan(y0);
    // Gravity dominates: falls back below the spawn point.
    for (let i = 0; i < 40; i++) core.update(0.016);
    expect(d.y).toBeLessThan(y0);
    // Eventually culled below the debris floor.
    for (let i = 0; i < 400; i++) core.update(0.05);
    expect(core.debris).toHaveLength(0);
  });
});

describe('perfect judgment', () => {
  it('tiny offset within tolerance counts as perfect and snaps', () => {
    const core = new GameCore();
    core.start();
    const tol = perfectTolerance(WORLD.baseWidth);
    const ev = placeAt(core, tol * 0.9);
    expect(ev!.type).toBe('perfect');
    expect(core.top.x).toBeCloseTo(0, 6); // snapped, not kept at offset
    expect(core.top.width).toBe(WORLD.baseWidth);
  });

  it('offset beyond tolerance is a normal slice', () => {
    const core = new GameCore();
    core.start();
    const tol = perfectTolerance(WORLD.baseWidth);
    const ev = placeAt(core, tol * 1.5 + 0.01);
    expect(ev!.type).toBe('normal');
    expect(core.top.width).toBeLessThan(WORLD.baseWidth);
  });

  it('tolerance shrinks for thin blocks', () => {
    expect(perfectTolerance(10)).toBeCloseTo(0.6, 6);
    expect(perfectTolerance(WORLD.baseWidth)).toBe(WORLD.perfectEps);
  });

  it('perfect regrows toward the blueprint, capped at target and base width', () => {
    const core = new GameCore();
    core.start();
    placeAt(core, 20); // slice → width 80
    placeAt(core, core.top.x); // perfect → 83
    expect(core.top.width).toBeCloseTo(80 + WORLD.perfectRegrow, 6);
    for (let i = 0; i < 10; i++) placeAt(core, core.top.x);
    // Regrow stops once the blueprint target is reached; perfects never trim.
    expect(core.top.width).toBe(80 + 6 * WORLD.perfectRegrow);
    expect(core.top.width).toBeLessThanOrEqual(WORLD.baseWidth);
  });
});

describe('scoring & combo', () => {
  it('normal placement gives +1 and resets combo', () => {
    const core = new GameCore();
    core.start();
    placeAt(core, 0); // perfect
    placeAt(core, 20); // normal
    expect(core.score).toBe(perfectPoints(1) + 1);
    expect(core.combo).toBe(0);
  });

  it('consecutive perfects build combo with capped bonus', () => {
    const core = new GameCore();
    core.start();
    let expected = 0;
    for (let i = 0; i < 6; i++) {
      const ev = placeAt(core, core.top.x); // always exact
      expect(ev!.type).toBe('perfect');
      expected += perfectPoints(i + 1);
      expect(core.score).toBe(expected);
      expect(core.combo).toBe(i + 1);
    }
    // Bonus caps at +3: points sequence 2,3,4,5,5,5
    expect(perfectPoints(1)).toBe(2);
    expect(perfectPoints(4)).toBe(5);
    expect(perfectPoints(99)).toBe(5);
    expect(core.bestCombo).toBe(6);
  });

  it('a miss resets combo and awards nothing', () => {
    const core = new GameCore();
    core.start();
    placeAt(core, 0);
    placeAt(core, 0);
    expect(core.combo).toBe(2);
    const scoreBefore = core.score;
    placeAt(core, WORLD.baseWidth); // miss
    expect(core.combo).toBe(0);
    expect(core.score).toBe(scoreBefore);
  });
});

describe('difficulty curve', () => {
  it('speed grows with level and caps at maxSpeed', () => {
    expect(speedForLevel(0)).toBe(WORLD.baseSpeed);
    expect(speedForLevel(5)).toBeGreaterThan(speedForLevel(0));
    expect(speedForLevel(1000)).toBe(WORLD.maxSpeed);
  });

  it('the live mover accelerates as the tower grows', () => {
    const core = new GameCore();
    core.start();
    const s0 = core.mover!.speed;
    for (let i = 0; i < 10; i++) placeAt(core, core.top.x);
    expect(core.mover!.speed).toBeGreaterThan(s0);
    expect(core.mover!.speed).toBe(speedForLevel(10));
  });

  it('mover ping-pongs inside the world bounds', () => {
    const core = new GameCore();
    core.start();
    const limit = WORLD.width / 2 - core.mover!.width / 2;
    for (let i = 0; i < 2000; i++) core.update(0.016);
    expect(core.mover!.x).toBeGreaterThanOrEqual(-limit - 1e-9);
    expect(core.mover!.x).toBeLessThanOrEqual(limit + 1e-9);
  });
});

describe('pause & restart', () => {
  it('pause freezes the mover and place() is rejected', () => {
    const core = new GameCore();
    core.start();
    core.togglePause();
    expect(core.status).toBe('paused');
    const x = core.mover!.x;
    for (let i = 0; i < 50; i++) core.update(0.016);
    expect(core.mover!.x).toBe(x);
    expect(core.place()).toBeNull();
    core.togglePause();
    expect(core.status).toBe('playing');
  });

  it('restart fully resets score, tower and status', () => {
    const core = new GameCore();
    core.start();
    for (let i = 0; i < 5; i++) placeAt(core, core.top.x);
    expect(core.score).toBeGreaterThan(0);
    core.start();
    expect(core.status).toBe('playing');
    expect(core.score).toBe(0);
    expect(core.combo).toBe(0);
    expect(core.tower).toHaveLength(1);
    expect(core.debris).toHaveLength(0);
    expect(core.mover).not.toBeNull();
  });
});

describe('misc', () => {
  it('hueFor cycles within 0..360', () => {
    for (let i = 0; i < 100; i++) {
      const h = hueFor(i);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(360);
    }
  });

  it('hue ramp stays inside the curated palette band', () => {
    for (let i = 0; i < 60; i++) {
      const h = hueFor(i);
      expect(h).toBeGreaterThanOrEqual(195);
      expect(h).toBeLessThanOrEqual(340);
    }
  });

  it('update() during game over still settles debris', () => {
    const core = new GameCore();
    core.start();
    placeAt(core, WORLD.baseWidth); // miss
    expect(core.status).toBe('over');
    expect(core.debris).toHaveLength(1);
    for (let i = 0; i < 400; i++) core.update(0.05);
    expect(core.debris).toHaveLength(0);
  });
});

describe('shield save', () => {
  it('five straight perfects earn one shield charge', () => {
    const core = new GameCore();
    core.start();
    for (let i = 0; i < WORLD.shieldEvery - 1; i++) placeAt(core, core.top.x);
    expect(core.shields).toBe(0);
    placeAt(core, core.top.x);
    expect(core.shields).toBe(1);
  });

  it('charges cap at maxShields', () => {
    const core = new GameCore();
    core.start();
    for (let i = 0; i < WORLD.maxShields * WORLD.shieldEvery + 2; i++) placeAt(core, core.top.x);
    expect(core.shields).toBe(WORLD.maxShields);
  });

  it('a miss with a charge snaps the block back and keeps playing', () => {
    const core = new GameCore();
    core.start();
    for (let i = 0; i < WORLD.shieldEvery; i++) placeAt(core, core.top.x);
    const before = core.score;
    const ev = placeAt(core, WORLD.baseWidth); // no overlap at all
    expect(ev!.type).toBe('shield');
    expect(core.status).toBe('playing');
    expect(core.shields).toBe(0);
    expect(core.score).toBe(before + 1);
    expect(core.combo).toBe(0);
    expect(core.top.x).toBeCloseTo(0, 6);
    expect(core.tower).toHaveLength(core.placed + 1);
  });

  it('a miss without a charge still ends the game', () => {
    const core = new GameCore();
    core.start();
    const ev = placeAt(core, WORLD.baseWidth);
    expect(ev!.type).toBe('miss');
    expect(core.status).toBe('over');
  });
});

describe('fake-out', () => {
  it('never arms before fakeoutFrom', () => {
    const core = new GameCore();
    core.start();
    expect(core.mover!.fake).toBeNull();
    for (let i = 0; i < 25; i++) placeAt(core, core.top.x);
    expect(core.mover!.fake).toBeNull(); // level 26 is not a multiple of fakeoutEvery
  });

  it('arms a deterministic mid-sweep reversal that fires once', () => {
    const core = new GameCore();
    core.start();
    for (let i = 0; i < 26; i++) placeAt(core, core.top.x);
    const m = core.mover!;
    expect(m.fake).not.toBeNull();
    const dir0 = m.dir;
    let flipped = false;
    for (let i = 0; i < 2000 && !flipped; i++) {
      core.update(0.016);
      if (core.mover!.dir !== dir0) flipped = true;
    }
    expect(flipped).toBe(true);
    expect(core.mover!.fake).toBeNull();
    expect(core.mover!.blip).toBeGreaterThan(0);
  });
});