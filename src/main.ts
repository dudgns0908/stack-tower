import './style.css';
import { GameCore, WORLD } from './game/core';
import { Renderer } from './game/renderer';
import { Sfx } from './game/audio';
import { safeLocalStore, loadBest, saveBest, loadMuted, saveMuted, loadMotion, saveMotion, loadHaptics, saveHaptics } from './game/storage';

const store = safeLocalStore();
const core = new GameCore();
const canvas = document.getElementById('game') as HTMLCanvasElement;
const renderer = new Renderer(canvas);
const sfx = new Sfx(loadMuted(store));

let best = loadBest(store);
let newRecord = false;
let overScreenAt = 0;
let overModalShown = false;
const reduceMotionDefault = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let reduceMotion = loadMotion(store, reduceMotionDefault);
let haptics = loadHaptics(store, true);
renderer.setReduceMotion(reduceMotion);

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const scoreEl = $('score');
const bestEl = $('best');
const comboEl = $('combo');
const hudButtons = $('hud-buttons');
const btnMute = $('btn-mute');
const btnPause = $('btn-pause');
const hudEl = $('hud');
const btnSettings = $('btn-settings');
const settingsPanel = $('settings');
const setMotion = $('set-motion') as HTMLInputElement;
const setHaptics = $('set-haptics') as HTMLInputElement;
const shieldsEl = $('shields');
const statBlocksEl = $('stat-blocks');
const statPerfectEl = $('stat-perfect');
const statComboEl = $('stat-combo');
const screenStart = $('screen-start');
const screenPause = $('screen-pause');
const screenOver = $('screen-over');
const finalScoreEl = $('final-score');
const finalBestEl = $('final-best');
const recordEl = $('record-badge');
const startBestEl = $('start-best');

function setScreen(el: HTMLElement | null): void {
  for (const s of [screenStart, screenPause, screenOver]) s.classList.toggle('hidden', s !== el);
  hudEl.classList.toggle('hidden', el !== null);
  hudButtons.classList.toggle('dimmed', el === screenStart);
}

function updateHud(): void {
  if (scoreEl.textContent !== String(core.score)) {
    scoreEl.textContent = String(core.score);
    scoreEl.classList.remove('pop');
    void scoreEl.offsetWidth; // restart CSS animation
    scoreEl.classList.add('pop');
  }
  bestEl.textContent = `BEST ${best}`;
  if (core.combo >= 2) {
    comboEl.textContent = `COMBO ×${core.combo}`;
    comboEl.classList.remove('hidden');
    comboEl.classList.remove('pulse');
    void comboEl.offsetWidth;
    comboEl.classList.add('pulse');
  } else {
    comboEl.classList.add('hidden');
  }
  shieldsEl.textContent = '🛡️'.repeat(core.shields);
  shieldsEl.classList.toggle('hidden', core.shields === 0);
}

/** Haptic feedback when enabled and supported. */
function buzz(pattern: number | number[]): void {
  if (!haptics) return;
  if (navigator.vibrate) navigator.vibrate(pattern);
}

function startGame(): void {
  core.start();
  renderer.resetRun();
  newRecord = false;
  overModalShown = false;
  setScreen(null);
  updateHud();
  sfx.unlock();
  sfx.click();
}

function endGame(): void {
  if (core.score > best) {
    best = core.score;
    saveBest(store, best);
    newRecord = true;
  }
  updateHud();
  overModalShown = false;
  renderer.startOverCinematic(core, () => {
    finalScoreEl.textContent = String(core.score);
    finalBestEl.textContent = String(best);
    recordEl.classList.toggle('hidden', !newRecord);
    statBlocksEl.textContent = String(core.placed);
    statPerfectEl.textContent = core.placed > 0 ? `${Math.round((core.perfects / core.placed) * 100)}%` : '0%';
    statComboEl.textContent = String(core.bestCombo);
    drawTowerCard();
    setScreen(screenOver);
    overScreenAt = performance.now();
    overModalShown = true;
    if (newRecord) sfx.record();
  });
}

/** Draws the run's tower as a silhouette card on the game-over panel. */
function drawTowerCard(): void {
  const cv = $('tower-card') as HTMLCanvasElement;
  const ctx = cv.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, cv.width, cv.height);
  const totalH = (core.tower.length + 1) * WORLD.blockHeight;
  const s = Math.min((cv.height - 20) / totalH, (cv.width - 40) / WORLD.baseWidth, 2.4);
  const cx = cv.width / 2;
  const bottom = cv.height - 8;
  ctx.fillStyle = 'rgba(15,20,34,0.85)';
  ctx.fillRect(cx - WORLD.baseWidth * s * 0.62, bottom - 4, WORLD.baseWidth * s * 1.24, 4);
  // Blueprint outline: the picture the blocks were meant to assemble.
  ctx.strokeStyle = 'rgba(170,200,255,0.35)';
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  for (let lv = 0; lv < core.blueprint.height; lv++) {
    const w = core.blueprint.widths[Math.min(lv, core.blueprint.widths.length - 1)] * s;
    const h = Math.max(1.5, WORLD.blockHeight * s);
    ctx.strokeRect(cx - w / 2, bottom - 4 - (lv + 1) * h, w, h);
  }
  ctx.setLineDash([]);
  for (const b of core.tower) {
    const w = Math.max(2, b.width * s);
    const h = Math.max(1.5, WORLD.blockHeight * s);
    ctx.fillStyle = `hsl(${b.hue} 65% 55%)`;
    ctx.beginPath();
    ctx.roundRect(cx + b.x * s - w / 2, bottom - 4 - (b.level + 1) * h, w, h, Math.min(2, h * 0.3));
    ctx.fill();
  }
  $('card-caption').textContent = `${core.blueprint.name} · ${core.matched}/${core.blueprint.height}단 일치`;
}

function handlePlace(): void {
  if (core.status !== 'playing') return;
  const ev = core.place();
  if (!ev) return;
  if (ev.type === 'miss') {
    renderer.onMiss(ev);
    sfx.over();
    buzz([30, 40, 60]);
    endGame();
  } else if (ev.type === 'shield') {
    renderer.onShield(ev);
    sfx.shield();
    buzz(25);
  } else if (ev.type === 'perfect') {
    renderer.onPerfect(ev);
    sfx.perfect(ev.combo);
    buzz(12);
  } else {
    renderer.onPlace(ev);
    sfx.place(ev.level);
  }
  if (core.placed > 0 && core.placed % 25 === 0) {
    renderer.milestone(core.placed, core.top.x, core.towerTopY);
    sfx.milestone();
    buzz(15);
  }
  updateHud();
}

/** Single action entry point: start → place → (after game over) restart. */
function handleAction(): void {
  sfx.unlock();
  switch (core.status) {
    case 'ready':
      startGame();
      break;
    case 'playing':
      handlePlace();
      break;
    case 'over':
      if (overModalShown && performance.now() - overScreenAt > 450) startGame();
      break;
    case 'paused':
      core.togglePause();
      setScreen(null);
      break;
  }
}

function togglePause(): void {
  if (core.status === 'playing') {
    core.togglePause();
    setScreen(screenPause);
    sfx.click();
  } else if (core.status === 'paused') {
    core.togglePause();
    setScreen(null);
    sfx.click();
  }
}

function toggleMute(): void {
  sfx.muted = !sfx.muted;
  saveMuted(store, sfx.muted);
  btnMute.textContent = sfx.muted ? '🔇' : '🔊';
  btnMute.setAttribute('aria-label', sfx.muted ? '소리 켜기' : '소리 끄기');
  if (!sfx.muted) sfx.click();
}

// ---- input ----

canvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  settingsPanel.classList.add('hidden');
  handleAction();
});

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' || e.code === 'Enter') {
    e.preventDefault();
    if (e.repeat) return;
    handleAction();
  } else if (e.code === 'KeyP' || e.code === 'Escape') {
    e.preventDefault();
    togglePause();
  } else if (e.code === 'KeyM') {
    toggleMute();
  }
});

// Buttons: stop pointer events from reaching the canvas action handler.
for (const el of document.querySelectorAll('button')) {
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
}

$('btn-start').addEventListener('click', startGame);
$('btn-resume').addEventListener('click', togglePause);
$('btn-restart-pause').addEventListener('click', () => {
  sfx.click();
  startGame();
});
$('btn-retry').addEventListener('click', () => {
  sfx.click();
  startGame();
});
$('btn-home').addEventListener('click', () => {
  sfx.click();
  core.reset();
  updateHud();
  startBestEl.textContent = String(best);
  setScreen(screenStart);
});
btnPause.addEventListener('click', togglePause);
btnMute.addEventListener('click', toggleMute);
btnSettings.addEventListener('click', () => {
  sfx.click();
  settingsPanel.classList.toggle('hidden');
});
setMotion.addEventListener('change', () => {
  reduceMotion = setMotion.checked;
  saveMotion(store, reduceMotion);
  renderer.setReduceMotion(reduceMotion);
});
setHaptics.addEventListener('change', () => {
  haptics = setHaptics.checked;
  saveHaptics(store, haptics);
  if (haptics) buzz(10);
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && core.status === 'playing') togglePause();
});

window.addEventListener('resize', () => renderer.resize());

// ---- boot ----

btnMute.textContent = sfx.muted ? '🔇' : '🔊';
startBestEl.textContent = String(best);
bestEl.textContent = `BEST ${best}`;
setScreen(screenStart);
setMotion.checked = reduceMotion;
setHaptics.checked = haptics;

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  core.update(dt);
  renderer.render(core, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Dev-only handle for browser automation and debugging; stripped from prod builds.
if (import.meta.env.DEV) {
  Object.assign(window, { __stack: { core, renderer } });
}