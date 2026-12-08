// Entry point, fixed-step loop, screen state machine, and screenshot runner for Striker Cup.

import { CLOCK, GOAL, SHOOT, TEAM } from './config.js';
import { createRandom } from './random.js';
import {
  createWorld,
  EVENT_GOAL,
  EVENT_KICK,
  EVENT_WHISTLE,
  EVENT_FULLTIME,
  EVENT_SAVE,
} from './world.js';
import {
  createRenderer,
  SCREEN_TITLE,
  SCREEN_PLAY,
  SCREEN_PAUSED,
  SCREEN_OVER,
} from './render.js';
import {
  createInput,
  ACTION_CONFIRM,
  ACTION_PAUSE,
  ACTION_RESTART,
  ACTION_PASS,
} from './input.js';
import { createAudio } from './audio.js';
import { stageShot } from './shots.js';

const STEP = CLOCK.fixedDt || 1 / 60;
const MAX_FRAME = 0.25;
const BEST_KEY = 'striker-cup.best';

function parseSeed(raw, fallback) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

function loadBest() {
  try {
    const raw = window.localStorage.getItem(BEST_KEY);
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

function saveBest(value) {
  try {
    window.localStorage.setItem(BEST_KEY, String(value));
  } catch {
    // Ignore storage errors (private mode / quota).
  }
}

function announce(statusEl, message) {
  if (statusEl) {
    statusEl.textContent = message;
  }
}

function runShot(name, seed, canvas, statusEl) {
  const world = createWorld(createRandom(seed));
  const renderer = createRenderer(canvas);
  const { screen, best } = stageShot(name, world);

  announce(statusEl, `Screenshot scene: ${name}`);

  requestAnimationFrame(() => {
    renderer.draw(world.state, screen, best);
    requestAnimationFrame(() => {
      renderer.draw(world.state, screen, best);
      window.__shotReady = true;
    });
  });
}

function runGame(seed, canvas, statusEl) {
  const world = createWorld(createRandom(seed));
  const renderer = createRenderer(canvas);
  const input = createInput(canvas);
  const audio = createAudio();

  let screen = SCREEN_TITLE;
  let best = loadBest();
  let accumulator = 0;
  let lastTime = performance.now();

  world.reset();
  announce(statusEl, 'Striker Cup title screen. Press Space or click to kick off.');

  function startMatch() {
    world.reset();
    input.clearCharge();
    accumulator = 0;
    screen = SCREEN_PLAY;
    audio.whistle('short');
    announce(statusEl, 'Match started. Blue versus Red, 2 minutes on the clock.');
  }

  function pauseMatch() {
    if (screen !== SCREEN_PLAY) return;
    screen = SCREEN_PAUSED;
    input.clearCharge();
    accumulator = 0;
    audio.click();
    announce(statusEl, 'Match paused. Press P, Escape, or Space to resume.');
  }

  function resumeMatch() {
    if (screen !== SCREEN_PAUSED) return;
    screen = SCREEN_PLAY;
    input.clearCharge();
    accumulator = 0;
    audio.click();
    announce(statusEl, 'Match resumed.');
  }

  function handleVisibilityChange() {
    if (document.hidden && screen === SCREEN_PLAY) {
      screen = SCREEN_PAUSED;
      input.clearCharge();
      accumulator = 0;
      announce(statusEl, 'Match paused.');
    }
  }

  document.addEventListener('visibilitychange', handleVisibilityChange);

  function handleEvents(events, kickPower) {
    if (!events) return;

    if (events & EVENT_KICK) {
      audio.kick(kickPower);
    }

    if (events & EVENT_SAVE) {
      audio.save();
    }

    if (events & EVENT_GOAL) {
      audio.cheer();
      const s = world.state;
      announce(
        statusEl,
        `${s.goalText} ${s.scorerName ? `Scored by ${s.scorerName}. ` : ''}Score: Blue ${s.scoreBlue}, Red ${s.scoreRed}.`
      );
    }

    if (events & EVENT_FULLTIME) {
      screen = SCREEN_OVER;
      input.clearCharge();
      accumulator = 0;
      const s = world.state;
      if (s.scoreBlue > best) {
        best = s.scoreBlue;
        saveBest(best);
      }
      audio.whistle('fulltime');
      const result =
        s.scoreBlue > s.scoreRed
          ? 'Blue wins'
          : s.scoreRed > s.scoreBlue
            ? 'Red wins'
            : 'Match draw';
      announce(
        statusEl,
        `Full time! ${result}, Blue ${s.scoreBlue} to Red ${s.scoreRed}. Best Blue goals: ${best}. Press Space or R to play again.`
      );
    } else if (events & EVENT_WHISTLE) {
      audio.whistle(events & EVENT_GOAL ? 'long' : 'short');
    }
  }

  function frame(now) {
    const rawDt = (now - lastTime) / 1000;
    lastTime = now;
    const frameDt = Math.min(MAX_FRAME, Math.max(0, rawDt));

    const actions = input.takeActions();
    let shootReleased = input.takeShootRelease();
    let passPressed = input.takePass() || Boolean(actions & ACTION_PASS);
    const releaseChargeSec = input.lastShootChargeTime();

    if (actions & ACTION_RESTART) {
      startMatch();
      shootReleased = false;
      passPressed = false;
    } else if (screen === SCREEN_TITLE) {
      if (actions & ACTION_CONFIRM) {
        startMatch();
        shootReleased = false;
        passPressed = false;
      }
    } else if (screen === SCREEN_PAUSED) {
      if ((actions & ACTION_PAUSE) || (actions & ACTION_CONFIRM)) {
        resumeMatch();
        shootReleased = false;
        passPressed = false;
      }
    } else if (screen === SCREEN_OVER) {
      if (actions & ACTION_CONFIRM) {
        startMatch();
        shootReleased = false;
        passPressed = false;
      }
    } else if (screen === SCREEN_PLAY) {
      if (actions & ACTION_PAUSE) {
        pauseMatch();
        shootReleased = false;
        passPressed = false;
      }
    }

    const mouse = input.mouseTarget();

    if (screen === SCREEN_PLAY) {
      accumulator += frameDt;
      const moveDir = input.move();
      const sprinting = input.sprint();
      const spaceHeld = input.shootHeld();
      const releasePower = Math.min(1, releaseChargeSec / SHOOT.chargeTime);

      while (accumulator >= STEP && screen === SCREEN_PLAY) {
        accumulator -= STEP;

        const ownsBall =
          world.state.phase === 'play' &&
          world.state.ball.owner === TEAM.blueStrikerIndex;

        const firingShot = shootReleased && ownsBall;
        const stepInput = {
          mx: moveDir.x,
          my: moveDir.y,
          sprint: sprinting,
          shootHeld: spaceHeld && ownsBall,
          shootReleased: firingShot,
          shootPower: firingShot ? releasePower : 0,
          targetX: mouse ? mouse.x : GOAL.rightX,
          targetY: mouse ? mouse.y : GOAL.centerY,
          passPressed: passPressed && ownsBall,
        };

        shootReleased = false;
        passPressed = false;

        const events = world.step(STEP, stepInput);
        handleEvents(events, firingShot ? releasePower : 0.55);
      }
    } else {
      accumulator = 0;
    }

    const ownsBallNow =
      screen === SCREEN_PLAY &&
      world.state.phase === 'play' &&
      world.state.ball.owner === TEAM.blueStrikerIndex;
    const shotCharge =
      ownsBallNow && input.shootHeld()
        ? Math.min(1, input.chargeTime() / SHOOT.chargeTime)
        : 0;

    renderer.draw(world.state, screen, best, {
      shotCharge,
      aimTarget: mouse,
    });

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}

export function boot() {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  const canvas = document.getElementById('game');
  if (!canvas) return;
  const statusEl = document.getElementById('status');

  const params = new URLSearchParams(window.location.search);
  const shot = params.get('shot');
  const defaultSeed = shot ? 1 : ((Date.now() ^ 0x5f3759df) >>> 0);
  const seed = parseSeed(params.get('seed'), defaultSeed);

  if (shot === 'start' || shot === 'play' || shot === 'end') {
    runShot(shot, seed, canvas, statusEl);
  } else {
    runGame(seed, canvas, statusEl);
  }
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  boot();
}
