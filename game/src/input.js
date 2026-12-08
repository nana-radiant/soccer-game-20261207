// Keyboard and pointer input handler for Striker Cup.
// Logical coordinate space is FIELD.width x FIELD.height (1280x720).

import { FIELD } from './config.js';

export const ACTION_CONFIRM = 1;
export const ACTION_PAUSE = 2;
export const ACTION_RESTART = 4;
export const ACTION_PASS = 8;

const GAME_KEYS = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
  'ShiftLeft',
  'ShiftRight',
  'KeyX',
  'KeyP',
  'KeyR',
  'Escape',
  'Enter',
]);

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function createInput(canvas) {
  const held = new Set();
  let actions = 0;
  let passPending = false;

  let spaceDown = false;
  let spaceDownMs = 0;
  let shootReleased = false;
  let lastReleaseSec = 0;

  let hasMouse = false;
  const pointer = { x: 0, y: 0 };

  function updatePointerFromEvent(e) {
    if (!canvas || typeof canvas.getBoundingClientRect !== 'function') return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const scale = Math.min(rect.width / FIELD.width, rect.height / FIELD.height);
    if (scale <= 0) return;

    const drawW = FIELD.width * scale;
    const drawH = FIELD.height * scale;
    const offsetX = (rect.width - drawW) * 0.5;
    const offsetY = (rect.height - drawH) * 0.5;

    const lx = (e.clientX - rect.left - offsetX) / scale;
    const ly = (e.clientY - rect.top - offsetY) / scale;

    pointer.x = Math.max(0, Math.min(FIELD.width, lx));
    pointer.y = Math.max(0, Math.min(FIELD.height, ly));
    hasMouse = true;
  }

  function onKeyDown(e) {
    const code = e.code;
    if (GAME_KEYS.has(code)) {
      e.preventDefault();
    }

    const isRepeat = Boolean(e.repeat);
    held.add(code);

    if (isRepeat) return;

    if (code === 'Space') {
      actions |= ACTION_CONFIRM;
      if (!spaceDown) {
        spaceDown = true;
        spaceDownMs = nowMs();
        shootReleased = false;
      }
    } else if (code === 'Enter') {
      actions |= ACTION_CONFIRM;
    } else if (code === 'KeyP' || code === 'Escape') {
      actions |= ACTION_PAUSE;
    } else if (code === 'KeyR') {
      actions |= ACTION_RESTART;
    } else if (code === 'KeyX') {
      actions |= ACTION_PASS;
      passPending = true;
    }
  }

  function onKeyUp(e) {
    const code = e.code;
    if (GAME_KEYS.has(code)) {
      e.preventDefault();
    }
    held.delete(code);

    if (code === 'Space' && spaceDown) {
      lastReleaseSec = Math.max(0, (nowMs() - spaceDownMs) / 1000);
      spaceDown = false;
      shootReleased = true;
    }
  }

  function onBlur() {
    held.clear();
    spaceDown = false;
    shootReleased = false;
    lastReleaseSec = 0;
  }

  function onPointerMove(e) {
    updatePointerFromEvent(e);
  }

  function onPointerDown(e) {
    if (e.button !== undefined && e.button !== 0) return;
    updatePointerFromEvent(e);
    actions |= ACTION_CONFIRM;
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onKeyDown, { passive: false });
    window.addEventListener('keyup', onKeyUp, { passive: false });
    window.addEventListener('blur', onBlur);
  }

  if (canvas && typeof canvas.addEventListener === 'function') {
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerdown', onPointerDown);
  }

  function move() {
    const left = held.has('KeyA') || held.has('ArrowLeft');
    const right = held.has('KeyD') || held.has('ArrowRight');
    const up = held.has('KeyW') || held.has('ArrowUp');
    const down = held.has('KeyS') || held.has('ArrowDown');

    let x = (right ? 1 : 0) - (left ? 1 : 0);
    let y = (down ? 1 : 0) - (up ? 1 : 0);

    if (x !== 0 && y !== 0) {
      x *= Math.SQRT1_2;
      y *= Math.SQRT1_2;
    }
    return { x, y };
  }

  function sprint() {
    return held.has('ShiftLeft') || held.has('ShiftRight');
  }

  function shootHeld() {
    return spaceDown;
  }

  function chargeTime() {
    if (spaceDown) {
      return Math.max(0, (nowMs() - spaceDownMs) / 1000);
    }
    if (shootReleased) {
      return lastReleaseSec;
    }
    return 0;
  }

  function takeActions() {
    const out = actions;
    actions = 0;
    return out;
  }

  function takeShootRelease() {
    const wasReleased = shootReleased;
    shootReleased = false;
    return wasReleased;
  }

  function lastShootChargeTime() {
    return lastReleaseSec;
  }

  function clearCharge() {
    spaceDown = false;
    shootReleased = false;
    lastReleaseSec = 0;
  }

  function mouseTarget() {
    return hasMouse ? { x: pointer.x, y: pointer.y } : null;
  }

  function takePass() {
    const wasPressed = passPending;
    passPending = false;
    return wasPressed;
  }

  function destroy() {
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    }
    if (canvas && typeof canvas.removeEventListener === 'function') {
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerdown', onPointerDown);
    }
    held.clear();
  }

  return {
    move,
    sprint,
    shootHeld,
    chargeTime,
    lastShootChargeTime,
    clearCharge,
    takeActions,
    takeShootRelease,
    mouseTarget,
    takePass,
    destroy,
  };
}
