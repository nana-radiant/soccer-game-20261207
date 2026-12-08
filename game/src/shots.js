// Deterministic screenshot scene staging for Striker Cup (?shot=start|play|end).

import { CLOCK, GOAL, PITCH, TEAM } from './config.js';
import { SCREEN_TITLE, SCREEN_PLAY, SCREEN_OVER } from './render.js';

const STEP = CLOCK.fixedDt || 1 / 60;
const CHARGE_STEPS = Math.round(0.5 / STEP);

function createAutopilot() {
  let chargeSteps = 0;

  return function computeInput(state) {
    const input = {
      mx: 0,
      my: 0,
      sprint: false,
      shootHeld: false,
      shootReleased: false,
      shootPower: 0,
      targetX: null,
      targetY: null,
      passPressed: false,
    };

    if (state.phase !== 'play') {
      chargeSteps = 0;
      return input;
    }

    const p = state.players[TEAM.blueStrikerIndex];
    const ball = state.ball;

    if (ball.owner === TEAM.blueStrikerIndex) {
      const redGk = state.players[5];
      const aimY = redGk.y > GOAL.centerY ? GOAL.topY + 26 : GOAL.bottomY - 26;
      const dxGoal = GOAL.rightX - p.x;
      const dyGoal = GOAL.centerY - p.y;
      const distGoal = Math.hypot(dxGoal, dyGoal);

      if (distGoal <= 300 || chargeSteps > 0) {
        // Keep sprinting and sidestepping close defenders while charging ~0.5s, then fire at 0.8 power.
        let moveX = dxGoal;
        let moveY = aimY - p.y;
        for (let i = 5; i < 10; i++) {
          const opp = state.players[i];
          const ox = p.x - opp.x;
          const oy = p.y - opp.y;
          const d = Math.hypot(ox, oy);
          if (d > 1 && d < 95) {
            const push = (95 - d) * 3.0;
            moveX += (ox / d) * push * 0.5;
            moveY += (oy / d) * push * 1.4;
          }
        }
        const len = Math.max(1e-5, Math.hypot(moveX, moveY));
        input.mx = moveX / len;
        input.my = moveY / len;
        input.sprint = p.stamina > 0.22;
        input.targetX = GOAL.rightX;
        input.targetY = aimY;

        chargeSteps += 1;
        if (chargeSteps >= CHARGE_STEPS) {
          input.shootReleased = true;
          input.shootPower = 0.8;
          chargeSteps = 0;
        } else {
          input.shootHeld = true;
        }
        return input;
      }

      // Dribble toward opponent goal via the open wing, sidestepping Red defenders.
      chargeSteps = 0;
      const topThreat = state.players[6].y;
      const botThreat = state.players[8].y;
      const preferredWingY =
        Math.abs(p.y - PITCH.top) < Math.abs(PITCH.bottom - p.y)
          ? Math.max(PITCH.top + 85, topThreat - 70)
          : Math.min(PITCH.bottom - 85, botThreat + 70);

      let tx = GOAL.rightX - 180;
      let ty = p.x < PITCH.centerX + 220 ? preferredWingY : GOAL.centerY;

      for (let i = 5; i < 10; i++) {
        const opp = state.players[i];
        const ox = p.x - opp.x;
        const oy = p.y - opp.y;
        const d = Math.hypot(ox, oy);
        if (d > 1 && d < 120) {
          const push = (120 - d) * 2.4;
          tx += (ox / d) * push * 0.35;
          ty += (oy / d) * push * 1.3;
        }
      }

      tx = Math.max(PITCH.left + 30, Math.min(PITCH.right - 30, tx));
      ty = Math.max(PITCH.top + 40, Math.min(PITCH.bottom - 40, ty));

      const dx = tx - p.x;
      const dy = ty - p.y;
      const len = Math.hypot(dx, dy);
      if (len > 1) {
        input.mx = dx / len;
        input.my = dy / len;
      }
      input.sprint = p.stamina > 0.25;
      return input;
    }

    // Do not own the ball: steer toward the ball (or open attacking lane if a Blue teammate owns it).
    chargeSteps = 0;
    let tx = ball.x + ball.vx * 0.1;
    let ty = ball.y + ball.vy * 0.1;

    if (ball.owner >= 0 && state.players[ball.owner].team === 0) {
      tx = Math.min(PITCH.right - 140, ball.x + 150);
      ty = ball.y > GOAL.centerY ? GOAL.centerY - 85 : GOAL.centerY + 85;
    }

    const dx = tx - p.x;
    const dy = ty - p.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 4) {
      input.mx = dx / dist;
      input.my = dy / dist;
      input.sprint = dist > 55 && p.stamina > 0.3;
    }

    return input;
  };
}

export function stageShot(name, world) {
  world.reset();

  if (name === 'start') {
    return { screen: SCREEN_TITLE, best: 0 };
  }

  const autopilot = createAutopilot();

  if (name === 'play') {
    const firstLimitSteps = Math.round(30 / STEP);
    const maxTotalSteps = Math.round(75 / STEP);

    let steps = 0;
    for (; steps < firstLimitSteps; steps++) {
      const inp = autopilot(world.state);
      world.step(STEP, inp);
      if (world.state.scoreBlue >= 1 && world.state.scoreRed === 0) {
        break;
      }
      if (world.state.phase === 'fulltime') {
        break;
      }
    }

    // If no goal happened in the first 30s, continue up to 75s total or until a goal happens.
    if (world.state.scoreBlue === 0 && world.state.scoreRed === 0) {
      for (; steps < maxTotalSteps; steps++) {
        const inp = autopilot(world.state);
        world.step(STEP, inp);
        if (world.state.scoreBlue > 0 || world.state.scoreRed > 0) {
          break;
        }
        if (world.state.phase === 'fulltime') {
          break;
        }
      }
    }

    return { screen: SCREEN_PLAY, best: 0 };
  }

  if (name === 'end') {
    const capSteps = Math.round(150 / STEP);
    for (let i = 0; i < capSteps; i++) {
      const inp = autopilot(world.state);
      world.step(STEP, inp);
      if (world.state.phase === 'fulltime') {
        break;
      }
    }
    return { screen: SCREEN_OVER, best: world.state.scoreBlue };
  }

  return { screen: SCREEN_TITLE, best: 0 };
}
