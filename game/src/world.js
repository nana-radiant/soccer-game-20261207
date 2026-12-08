// Pure 5v5 top-down soccer simulation. No rendering, no browser APIs, fully deterministic.

import {
  PITCH,
  GOAL,
  KICKOFF,
  CLOCK,
  TEAM,
  PLAYER,
  BALL,
  SHOOT,
  AI,
} from './config.js';
import { createRandom } from './random.js';

export const EVENT_GOAL = 1;
export const EVENT_KICK = 2;
export const EVENT_WHISTLE = 4;
export const EVENT_FULLTIME = 8;
export const EVENT_SAVE = 16;

export const TEAM_BLUE = 0;
export const TEAM_RED = 1;

const EMPTY_INPUT = Object.freeze({
  mx: 0,
  my: 0,
  sprint: false,
  shootHeld: false,
  shootReleased: false,
  shootPower: 0,
  targetX: null,
  targetY: null,
  passPressed: false,
});

// 10-player roster template: indices 0..4 Blue (attacks right), 5..9 Red (attacks left).
// Index 0 & 5 are GKs (num 1). Index 2 is the human-controlled Blue striker (num 9).
const ROSTER = [
  { team: TEAM_BLUE, role: 'gk', num: 1, homeX: 92, homeY: 360, controlled: false },
  { team: TEAM_BLUE, role: 'df', num: 2, homeX: 290, homeY: 270, controlled: false },
  { team: TEAM_BLUE, role: 'fw', num: 9, homeX: 540, homeY: 370, controlled: true },
  { team: TEAM_BLUE, role: 'df', num: 4, homeX: 290, homeY: 470, controlled: false },
  { team: TEAM_BLUE, role: 'fw', num: 5, homeX: 470, homeY: 235, controlled: false },
  { team: TEAM_RED, role: 'gk', num: 1, homeX: 1188, homeY: 360, controlled: false },
  { team: TEAM_RED, role: 'df', num: 2, homeX: 990, homeY: 270, controlled: false },
  { team: TEAM_RED, role: 'fw', num: 9, homeX: 740, homeY: 370, controlled: false },
  { team: TEAM_RED, role: 'df', num: 4, homeX: 990, homeY: 470, controlled: false },
  { team: TEAM_RED, role: 'fw', num: 5, homeX: 810, homeY: 505, controlled: false },
];

const POSTS_X = [GOAL.leftX, GOAL.leftX, GOAL.rightX, GOAL.rightX];
const POSTS_Y = [GOAL.topY, GOAL.bottomY, GOAL.topY, GOAL.bottomY];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

// Minimum squared distance from point (px, py) to segment (ax, ay)-(bx, by).
function pointToSegmentDistSq(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const apx = px - ax;
  const apy = py - ay;
  const abLenSq = abx * abx + aby * aby;
  if (abLenSq <= 1e-6) {
    return apx * apx + apy * apy;
  }
  const t = clamp((apx * abx + apy * aby) / abLenSq, 0, 1);
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

export function createWorld(random) {
  const rng = typeof random === 'function' ? random : createRandom(1);

  const players = new Array(10);
  for (let i = 0; i < 10; i++) {
    const r = ROSTER[i];
    players[i] = {
      team: r.team,
      role: r.role,
      num: r.num,
      x: r.homeX,
      y: r.homeY,
      vx: 0,
      vy: 0,
      stamina: 1,
      controlled: r.controlled,
      homeX: r.homeX,
      homeY: r.homeY,
      facing: r.team === TEAM_BLUE ? 0 : Math.PI,
      kickCooldown: 0,
    };
  }

  // Public state: ball.owner and ball.lastTouch are player indices (0..9) or -1 when none.
  const state = {
    time: 0,
    scoreBlue: 0,
    scoreRed: 0,
    phase: 'kickoff',
    phaseTimer: KICKOFF.duration,
    ball: {
      x: KICKOFF.x,
      y: KICKOFF.y,
      vx: 0,
      vy: 0,
      z: 0,
      vz: 0,
      owner: TEAM.blueStrikerIndex,
      lastTouch: TEAM.blueStrikerIndex,
    },
    players,
    celebration: 0,
    shake: 0,
    goalText: '',
    scorerName: '',
  };

  // Internal simulation scratch buffers (zero allocations in step).
  const tackleTimers = new Float32Array(10);
  const diveTimers = new Float32Array(2);
  const diveReactionTimers = new Float32Array(2);
  const diveCooldowns = new Float32Array(2);
  const diveTargetY = new Float32Array(2);
  const gkHoldTimers = new Float32Array(2);
  let nextKickoffTeam = TEAM_BLUE;

  function setupKickoff(kickoffTeam) {
    const ball = state.ball;
    for (let i = 0; i < 10; i++) {
      const p = players[i];
      p.x = p.homeX;
      p.y = p.homeY;
      p.vx = 0;
      p.vy = 0;
      p.stamina = 1;
      p.facing = p.team === TEAM_BLUE ? 0 : Math.PI;
      p.kickCooldown = 0;
      tackleTimers[i] = 0;
    }

    diveTimers[0] = 0;
    diveTimers[1] = 0;
    diveReactionTimers[0] = 0;
    diveReactionTimers[1] = 0;
    diveCooldowns[0] = 0;
    diveCooldowns[1] = 0;
    diveTargetY[0] = GOAL.centerY;
    diveTargetY[1] = GOAL.centerY;
    gkHoldTimers[0] = 0;
    gkHoldTimers[1] = 0;

    const strikerIdx =
      kickoffTeam === TEAM_BLUE ? TEAM.blueStrikerIndex : TEAM.redStrikerIndex;
    const striker = players[strikerIdx];
    const dir = kickoffTeam === TEAM_BLUE ? 1 : -1;
    striker.x = KICKOFF.x - dir * KICKOFF.ownerOffset;
    striker.y = KICKOFF.y;
    striker.facing = kickoffTeam === TEAM_BLUE ? 0 : Math.PI;

    ball.x = KICKOFF.x;
    ball.y = KICKOFF.y;
    ball.vx = 0;
    ball.vy = 0;
    ball.z = 0;
    ball.vz = 0;
    ball.owner = strikerIdx;
    ball.lastTouch = strikerIdx;

    state.phase = 'kickoff';
    state.phaseTimer = KICKOFF.duration;
    state.celebration = 0;
    state.goalText = '';
    state.scorerName = '';
  }

  function reset() {
    state.time = 0;
    state.scoreBlue = 0;
    state.scoreRed = 0;
    state.shake = 0;
    nextKickoffTeam = TEAM_BLUE;
    setupKickoff(TEAM_BLUE);
  }

  function updateStaminaAndSpeed(p, wantsSprint, isMoving, baseSpeed, dt) {
    let speedMult = 1;
    if (wantsSprint && isMoving && p.stamina > 0) {
      speedMult = PLAYER.sprintMultiplier;
      p.stamina = Math.max(0, p.stamina - PLAYER.staminaDrain * dt);
    } else {
      if (!wantsSprint) {
        p.stamina = Math.min(1, p.stamina + PLAYER.staminaRegen * dt);
      }
      if (p.stamina < PLAYER.exhaustedThreshold) {
        const ratio = p.stamina / PLAYER.exhaustedThreshold;
        speedMult =
          PLAYER.exhaustedSpeedFactor +
          (1 - PLAYER.exhaustedSpeedFactor) * ratio;
      }
    }
    return baseSpeed * speedMult;
  }

  function kickBall(kickerIdx, dirX, dirY, speed, liftZ) {
    const p = players[kickerIdx];
    const ball = state.ball;
    const len = Math.hypot(dirX, dirY);
    const nx = len > 1e-5 ? dirX / len : Math.cos(p.facing);
    const ny = len > 1e-5 ? dirY / len : Math.sin(p.facing);

    p.facing = Math.atan2(ny, nx);
    p.kickCooldown = PLAYER.kickCooldown;

    ball.owner = -1;
    ball.lastTouch = kickerIdx;
    ball.x = p.x + nx * SHOOT.kickOffset;
    ball.y = p.y + ny * SHOOT.kickOffset;
    ball.vx = nx * speed;
    ball.vy = ny * speed;
    ball.z = 1;
    ball.vz = liftZ;

    tackleTimers.fill(0);
  }

  function findNearestOpponentDist(x, y, team) {
    const start = team === TEAM_BLUE ? 5 : 0;
    const end = start + 5;
    let bestSq = Infinity;
    for (let i = start; i < end; i++) {
      const opp = players[i];
      const dx = opp.x - x;
      const dy = opp.y - y;
      const dSq = dx * dx + dy * dy;
      if (dSq < bestSq) bestSq = dSq;
    }
    return Math.sqrt(bestSq);
  }

  function findPassTarget(passerIdx, requireMoreOpen) {
    const passer = players[passerIdx];
    const team = passer.team;
    const start = team === TEAM_BLUE ? 0 : 5;
    const end = start + 5;
    const attackGoalX = team === TEAM_BLUE ? GOAL.rightX : GOAL.leftX;
    const attackGoalY = GOAL.centerY;
    const passerGoalDist = Math.hypot(attackGoalX - passer.x, attackGoalY - passer.y);
    const passerPressure = findNearestOpponentDist(passer.x, passer.y, team);

    let bestIdx = -1;
    let bestScore = -Infinity;

    for (let i = start; i < end; i++) {
      if (i === passerIdx) continue;
      const tm = players[i];
      if (tm.role === 'gk') continue;

      const distToTm = Math.hypot(tm.x - passer.x, tm.y - passer.y);
      if (distToTm < 40) continue;

      const tmGoalDist = Math.hypot(attackGoalX - tm.x, attackGoalY - tm.y);
      const tmOpenness = findNearestOpponentDist(tm.x, tm.y, team);

      if (requireMoreOpen) {
        if (tmOpenness <= passerPressure + 10 && tmOpenness < AI.pressureDist * 1.15) {
          continue;
        }
        if (tmGoalDist > passerGoalDist + 80) {
          continue;
        }
      }

      // Score rewards forward position toward goal and space from defenders.
      const forwardGain = passerGoalDist - tmGoalDist;
      const score = forwardGain * 1.2 + Math.min(tmOpenness, 180) * 1.4 - distToTm * 0.15;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  function executePass(passerIdx, targetIdx) {
    const passer = players[passerIdx];
    const tm = players[targetIdx];
    const attackDir = passer.team === TEAM_BLUE ? 1 : -1;
    const leadX = clamp(
      tm.x + tm.vx * 0.25 + attackDir * 24,
      PITCH.left + BALL.radius * 2,
      PITCH.right - BALL.radius * 2
    );
    const leadY = clamp(
      tm.y + tm.vy * 0.25,
      PITCH.top + BALL.radius * 2,
      PITCH.bottom - BALL.radius * 2
    );
    const dx = leadX - passer.x;
    const dy = leadY - passer.y;
    const dist = Math.hypot(dx, dy);
    const speed = clamp(
      dist * SHOOT.passSpeedScale,
      SHOOT.passMinSpeed,
      SHOOT.passMaxSpeed
    );
    kickBall(passerIdx, dx, dy, speed, SHOOT.passLift);
  }

  function handleHuman(input, dt) {
    let events = 0;
    const p = players[TEAM.blueStrikerIndex];
    const ball = state.ball;

    let mx = Number.isFinite(input.mx) ? input.mx : 0;
    let my = Number.isFinite(input.my) ? input.my : 0;
    const mag = Math.hypot(mx, my);
    if (mag > 1) {
      mx /= mag;
      my /= mag;
    }

    const isMoving = mag > 0.05;
    const speed = updateStaminaAndSpeed(p, Boolean(input.sprint), isMoving, PLAYER.speed, dt);

    if (isMoving) {
      p.vx = mx * speed;
      p.vy = my * speed;
      p.facing = Math.atan2(my, mx);
    } else {
      p.vx = 0;
      p.vy = 0;
      if (
        input.shootHeld &&
        input.targetX != null &&
        input.targetY != null
      ) {
        const dx = input.targetX - p.x;
        const dy = input.targetY - p.y;
        if (dx * dx + dy * dy > 1) {
          p.facing = Math.atan2(dy, dx);
        }
      }
    }

    if (ball.owner === TEAM.blueStrikerIndex) {
      if (input.shootReleased) {
        const power = clamp(
          Number.isFinite(input.shootPower) ? input.shootPower : 0,
          0,
          1
        );
        let aimX;
        let aimY;
        if (input.targetX != null && input.targetY != null) {
          aimX = input.targetX - p.x;
          aimY = input.targetY - p.y;
        } else {
          aimX = GOAL.rightX - p.x;
          aimY = GOAL.centerY - p.y;
        }
        const shotSpeed = SHOOT.minSpeed + SHOOT.speedRange * power;
        const shotLift = SHOOT.minLift + SHOOT.liftRange * power;
        kickBall(TEAM.blueStrikerIndex, aimX, aimY, shotSpeed, shotLift);
        events |= EVENT_KICK;
      } else if (input.passPressed) {
        // Prefer teammate aligned with facing / aim direction, fallback to open teammate.
        let bestIdx = -1;
        let bestScore = -Infinity;
        const fx = Math.cos(p.facing);
        const fy = Math.sin(p.facing);
        for (let i = 0; i < 5; i++) {
          if (i === TEAM.blueStrikerIndex) continue;
          const tm = players[i];
          const dx = tm.x - p.x;
          const dy = tm.y - p.y;
          const dist = Math.hypot(dx, dy);
          if (dist < 25) continue;
          const dot = (dx * fx + dy * fy) / dist;
          const roleBonus = tm.role === 'gk' ? -0.6 : 0.25;
          const score = dot * 2.0 + roleBonus - dist / 1400;
          if (score > bestScore) {
            bestScore = score;
            bestIdx = i;
          }
        }
        if (bestIdx >= 0) {
          executePass(TEAM.blueStrikerIndex, bestIdx);
          events |= EVENT_KICK;
        }
      }
    }

    return events;
  }

  function findClosestOutfieldChaser(team, humanMoving) {
    const start = team === TEAM_BLUE ? 0 : 5;
    const end = start + 5;
    const ball = state.ball;
    let bestIdx = -1;
    let bestDistSq = Infinity;

    for (let i = start; i < end; i++) {
      const p = players[i];
      if (p.role === 'gk') continue;
      if (p.controlled && !humanMoving) continue;
      const dx = ball.x - p.x;
      const dy = ball.y - p.y;
      const dSq = dx * dx + dy * dy;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  function steerPlayerTo(p, tx, ty, wantsSprint, baseSpeed, dt) {
    const dx = tx - p.x;
    const dy = ty - p.y;
    const dist = Math.hypot(dx, dy);
    const isMoving = dist > 4;
    const maxSpeed = updateStaminaAndSpeed(p, wantsSprint, isMoving, baseSpeed, dt);

    if (!isMoving) {
      p.vx = 0;
      p.vy = 0;
      return;
    }

    const desiredSpeed = dist < 18 ? maxSpeed * (dist / 18) : maxSpeed;
    const nx = dx / dist;
    const ny = dy / dist;
    p.vx = nx * desiredSpeed;
    p.vy = ny * desiredSpeed;
    p.facing = Math.atan2(ny, nx);
  }

  function updateGoalkeeper(gkIdx, dt) {
    let events = 0;
    const gk = players[gkIdx];
    const team = gk.team;
    const ball = state.ball;
    const goalX = team === TEAM_BLUE ? GOAL.leftX : GOAL.rightX;
    const goalY = GOAL.centerY;
    const outDir = team === TEAM_BLUE ? 1 : -1;

    // If GK owns the ball, hold briefly then distribute forward.
    if (ball.owner === gkIdx) {
      gk.vx = 0;
      gk.vy = 0;
      gk.facing = team === TEAM_BLUE ? 0 : Math.PI;
      gkHoldTimers[team] += dt;
      const pressured = findNearestOpponentDist(gk.x, gk.y, team) < AI.pressureDist;
      if (gkHoldTimers[team] >= AI.keeperHoldDuration || pressured) {
        const tmIdx = findPassTarget(gkIdx, false);
        if (tmIdx >= 0) {
          executePass(gkIdx, tmIdx);
        } else {
          kickBall(gkIdx, outDir, (rng() - 0.5) * 0.4, SHOOT.passMaxSpeed, 140);
        }
        gkHoldTimers[team] = 0;
        events |= EVENT_KICK;
      }
      return events;
    }

    gkHoldTimers[team] = 0;

    // Check dive trigger when ball is free, close, fast, and heading at own goal.
    if (
      diveTimers[team] <= 0 &&
      diveReactionTimers[team] <= 0 &&
      diveCooldowns[team] <= 0 &&
      ball.owner === -1
    ) {
      const distToBall = Math.hypot(ball.x - gk.x, ball.y - gk.y);
      const ballSpeed = Math.hypot(ball.vx, ball.vy);
      const headingAtGoal =
        team === TEAM_BLUE ? ball.vx < -140 : ball.vx > 140;

      if (
        distToBall <= AI.keeperDiveRange &&
        ballSpeed >= AI.keeperDiveTriggerSpeed &&
        headingAtGoal
      ) {
        const timeToLine = (gk.x - ball.x) / ball.vx;
        if (timeToLine > 0 && timeToLine < 0.75) {
          const predictedY = ball.y + ball.vy * timeToLine;
          if (
            predictedY >= GOAL.topY - 28 &&
            predictedY <= GOAL.bottomY + 28
          ) {
            diveReactionTimers[team] = AI.keeperDiveReaction;
            diveTimers[team] = AI.keeperDiveDuration;
            diveCooldowns[team] = AI.keeperDiveCooldown;
            diveTargetY[team] = clamp(
              predictedY + (rng() - 0.5) * 16,
              GOAL.topY + PLAYER.radius * 0.7,
              GOAL.bottomY - PLAYER.radius * 0.7
            );
          }
        }
      }
    }

    if (diveReactionTimers[team] > 0) {
      diveReactionTimers[team] = Math.max(0, diveReactionTimers[team] - dt);
      gk.vx *= 0.7;
      gk.vy *= 0.7;
      gk.facing = Math.atan2(ball.y - gk.y, ball.x - gk.x);
      return events;
    }

    if (diveTimers[team] > 0) {
      diveTimers[team] = Math.max(0, diveTimers[team] - dt);
      const dy = diveTargetY[team] - gk.y;
      gk.vx = 0;
      if (Math.abs(dy) > 3) {
        gk.vy = Math.sign(dy) * Math.min(AI.keeperDiveSpeed, Math.abs(dy) / dt);
      } else {
        gk.vy = 0;
      }
      gk.facing = Math.atan2(ball.y - gk.y, ball.x - gk.x);
      return events;
    }

    // Standard positioning on the line between own goal centre and ball, clamped inside mouth.
    const distBallGoal = Math.hypot(ball.x - goalX, ball.y - goalY);
    const standOffset =
      distBallGoal < 260 ? AI.keeperAdvanceOffset : AI.keeperLineOffset;
    const targetX = goalX + outDir * standOffset;
    const dxGoal = ball.x - goalX;
    const t = Math.abs(dxGoal) > 1 ? clamp((targetX - goalX) / dxGoal, 0, 1) : 0;
    const rawTargetY = goalY + (ball.y - goalY) * t;
    const targetY = clamp(
      rawTargetY,
      GOAL.topY + PLAYER.radius,
      GOAL.bottomY - PLAYER.radius
    );

    steerPlayerTo(gk, targetX, targetY, false, AI.keeperMoveSpeed, dt);
    gk.facing = Math.atan2(ball.y - gk.y, ball.x - gk.x);
    return events;
  }

  function updateOutfieldAI(idx, chaserBlue, chaserRed, dt) {
    let events = 0;
    const p = players[idx];
    const team = p.team;
    const ball = state.ball;
    const attackGoalX = team === TEAM_BLUE ? GOAL.rightX : GOAL.leftX;
    const attackGoalY = GOAL.centerY;
    const attackDir = team === TEAM_BLUE ? 1 : -1;
    const baseSpeed = PLAYER.speed * AI.speedFactor;

    // 1. This AI player owns the ball: shoot, pass, or dribble toward goal.
    if (ball.owner === idx) {
      const dxGoal = attackGoalX - p.x;
      const dyGoal = attackGoalY - p.y;
      const distToGoal = Math.hypot(dxGoal, dyGoal);
      const angleToGoal = Math.atan2(dyGoal, dxGoal);
      const angleErr = Math.abs(wrapAngle(p.facing - angleToGoal));

      // AI shooting: within 260px of goal and roughly facing it.
      if (distToGoal <= AI.shootRange && angleErr <= AI.shootMaxAngle) {
        const oppGk = players[team === TEAM_BLUE ? 5 : 0];
        const cornerSign = oppGk.y > GOAL.centerY ? -1 : 1;
        const aimY =
          GOAL.centerY +
          cornerSign * (GOAL.mouthWidth * 0.39) +
          (rng() - 0.5) * (GOAL.mouthWidth * 0.18);
        const power = clamp(
          0.42 + (distToGoal / AI.shootRange) * 0.5 + (rng() - 0.5) * 0.16,
          0.3,
          1
        );
        const shotSpeed = SHOOT.minSpeed + SHOOT.speedRange * power;
        const shotLift = SHOOT.minLift + SHOOT.liftRange * power;
        kickBall(idx, attackGoalX - p.x, aimY - p.y, shotSpeed, shotLift);
        return EVENT_KICK;
      }

      // AI passing: pressured within 60px and a teammate is more open toward goal.
      const pressureDist = findNearestOpponentDist(p.x, p.y, team);
      if (pressureDist <= AI.pressureDist) {
        const passTarget = findPassTarget(idx, true);
        if (passTarget >= 0) {
          executePass(idx, passTarget);
          return EVENT_KICK;
        }
      }

      // Otherwise dribble toward opponent goal, steering gently around very close opponents.
      let tx = attackGoalX - attackDir * 40;
      let ty = GOAL.centerY + (p.y - GOAL.centerY) * 0.35;

      const oppStart = team === TEAM_BLUE ? 5 : 0;
      for (let j = oppStart; j < oppStart + 5; j++) {
        const opp = players[j];
        const ox = p.x - opp.x;
        const oy = p.y - opp.y;
        const d = Math.hypot(ox, oy);
        if (d > 1 && d < 75) {
          const push = (75 - d) * 1.4;
          tx += (ox / d) * push * 0.4;
          ty += (oy / d) * push;
        }
      }

      tx = clamp(tx, PITCH.left + 30, PITCH.right - 30);
      ty = clamp(ty, PITCH.top + 30, PITCH.bottom - 30);
      const wantsSprint = p.stamina > AI.sprintMinStamina && distToGoal > 120;
      steerPlayerTo(p, tx, ty, wantsSprint, baseSpeed, dt);
      return events;
    }

    // 2. Does not own the ball: either chase ball/owner or hold shifted home position.
    const teamChaser = team === TEAM_BLUE ? chaserBlue : chaserRed;
    const ownTeamHasBall =
      ball.owner >= 0 && players[ball.owner].team === team;

    if (idx === teamChaser && !ownTeamHasBall) {
      const tx = ball.x + ball.vx * 0.08;
      const ty = ball.y + ball.vy * 0.08;
      const dist = Math.hypot(tx - p.x, ty - p.y);
      const wantsSprint = dist > 55 && p.stamina > AI.sprintMinStamina;
      steerPlayerTo(p, tx, ty, wantsSprint, baseSpeed, dt);
      return events;
    }

    // Drift to home position shifted 25% toward the ball.
    let tx = p.homeX + (ball.x - p.homeX) * AI.homeShiftFactor;
    let ty = p.homeY + (ball.y - p.homeY) * AI.homeShiftFactor;

    // Forwards push slightly upfield when their team has possession to offer a pass option.
    if (ownTeamHasBall && p.role === 'fw') {
      tx += attackDir * 70;
    }

    // Defenders stay goal-side of the ball.
    if (p.role === 'df') {
      if (team === TEAM_BLUE) {
        const maxX = ball.x - AI.defenderGoalSideMargin;
        if (tx > maxX) tx = maxX;
        tx = clamp(tx, PITCH.left + 75, PITCH.right - 220);
      } else {
        const minX = ball.x + AI.defenderGoalSideMargin;
        if (tx < minX) tx = minX;
        tx = clamp(tx, PITCH.left + 220, PITCH.right - 75);
      }
    } else {
      tx = clamp(tx, PITCH.left + 40, PITCH.right - 40);
    }
    ty = clamp(ty, PITCH.top + 35, PITCH.bottom - 35);

    steerPlayerTo(p, tx, ty, false, baseSpeed * 0.92, dt);

    // Face the ball when settled near target position.
    if (Math.abs(p.vx) < 12 && Math.abs(p.vy) < 12) {
      p.facing = Math.atan2(ball.y - p.y, ball.x - p.x);
    }

    return events;
  }

  function integratePlayersAndSeparate(dt) {
    const minX = PITCH.left + PLAYER.radius;
    const maxX = PITCH.right - PLAYER.radius;
    const minY = PITCH.top + PLAYER.radius;
    const maxY = PITCH.bottom - PLAYER.radius;

    for (let i = 0; i < 10; i++) {
      const p = players[i];
      p.x = clamp(p.x + p.vx * dt, minX, maxX);
      p.y = clamp(p.y + p.vy * dt, minY, maxY);
    }

    // Soft separation at 24px, hard floor at 17px so tacklers can close within 20px.
    const softDist = PLAYER.softSeparationDist;
    const hardDist = PLAYER.hardSeparationDist;
    const softDistSq = softDist * softDist;

    for (let i = 0; i < 10; i++) {
      const a = players[i];
      for (let j = i + 1; j < 10; j++) {
        const b = players[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dSq = dx * dx + dy * dy;
        if (dSq >= softDistSq) continue;

        let dist = Math.sqrt(dSq);
        let nx;
        let ny;
        if (dist < 1e-4) {
          const ang = rng() * Math.PI * 2;
          nx = Math.cos(ang);
          ny = Math.sin(ang);
          dist = 0;
        } else {
          nx = dx / dist;
          ny = dy / dist;
        }

        let push = 0;
        if (dist < hardDist) {
          push = (hardDist - dist) * 0.5;
        } else {
          push = (softDist - dist) * 0.14;
        }

        a.x = clamp(a.x - nx * push, minX, maxX);
        a.y = clamp(a.y - ny * push, minY, maxY);
        b.x = clamp(b.x + nx * push, minX, maxX);
        b.y = clamp(b.y + ny * push, minY, maxY);
      }
    }
  }

  function triggerGoal(scoringTeam) {
    const ball = state.ball;
    if (scoringTeam === TEAM_BLUE) {
      state.scoreBlue += 1;
      state.goalText = 'GOAL! Blue scores!';
      nextKickoffTeam = TEAM_RED;
    } else {
      state.scoreRed += 1;
      state.goalText = 'GOAL! Red scores!';
      nextKickoffTeam = TEAM_BLUE;
    }

    if (ball.lastTouch >= 0 && ball.lastTouch < 10) {
      const scorer = players[ball.lastTouch];
      const label = scorer.team === TEAM_BLUE ? 'Blue' : 'Red';
      state.scorerName =
        scorer.team === scoringTeam
          ? `${label} #${scorer.num}`
          : `${label} #${scorer.num} (OG)`;
    } else {
      state.scorerName = scoringTeam === TEAM_BLUE ? 'Blue' : 'Red';
    }

    ball.owner = -1;
    tackleTimers.fill(0);
    state.phase = 'goal';
    state.phaseTimer = GOAL.celebrationTime;
    state.celebration = GOAL.celebrationTime;
    state.shake = GOAL.shakeDuration;
    return EVENT_GOAL | EVENT_WHISTLE;
  }

  function checkKeeperSave(gkIdx, prevX, prevY) {
    const gk = players[gkIdx];
    const ball = state.ball;
    if (gk.kickCooldown > 0 || ball.z > AI.keeperSaveMaxZ) return 0;

    const reach = AI.keeperSaveReach;
    const dSq = pointToSegmentDistSq(gk.x, gk.y, prevX, prevY, ball.x, ball.y);
    if (dSq > reach * reach) return 0;

    const speed = Math.hypot(ball.vx, ball.vy);
    const headingAtOwnGoal =
      gk.team === TEAM_BLUE ? ball.vx < -80 : ball.vx > 80;
    const outDir = gk.team === TEAM_BLUE ? 1 : -1;

    if (speed >= 220 && headingAtOwnGoal) {
      if (speed <= AI.keeperCatchMaxSpeed && ball.z <= PLAYER.dribbleMaxBallZ) {
        // Clean catch.
        ball.owner = gkIdx;
        ball.lastTouch = gkIdx;
        ball.vx = 0;
        ball.vy = 0;
        ball.z = 0;
        ball.vz = 0;
        gkHoldTimers[gk.team] = 0;
      } else {
        // Parry / block deflection outward from goal.
        const outSpeed = Math.max(180, speed * AI.keeperDeflectDamp);
        const lateral = (rng() - 0.5) * 260;
        ball.x = gk.x + outDir * (PLAYER.radius + BALL.radius + 3);
        ball.vx = outDir * outSpeed;
        ball.vy = ball.vy * 0.4 + lateral;
        ball.vz = Math.max(ball.vz * 0.35, 80);
        ball.lastTouch = gkIdx;
        gk.kickCooldown = 0.25;
      }
      state.shake = Math.max(state.shake, 0.16);
      tackleTimers.fill(0);
      return EVENT_SAVE;
    }

    return 0;
  }

  function updateBall(dt) {
    let events = 0;
    const ball = state.ball;

    // Case 1: Ball is currently dribbled by an owner.
    if (ball.owner >= 0) {
      const ownerIdx = ball.owner;
      const owner = players[ownerIdx];

      let bx = owner.x + Math.cos(owner.facing) * PLAYER.dribbleOffset;
      let by = owner.y + Math.sin(owner.facing) * PLAYER.dribbleOffset;

      by = clamp(by, PITCH.top + BALL.radius, PITCH.bottom - BALL.radius);
      const inMouth = by > GOAL.topY && by < GOAL.bottomY;
      if (!inMouth) {
        bx = clamp(bx, PITCH.left + BALL.radius, PITCH.right - BALL.radius);
      }

      ball.x = bx;
      ball.y = by;
      ball.vx = owner.vx;
      ball.vy = owner.vy;
      ball.z = 0;
      ball.vz = 0;
      ball.lastTouch = ownerIdx;

      // Check walk-in goals.
      if (inMouth) {
        if (ball.x < GOAL.leftX) {
          return triggerGoal(TEAM_RED);
        }
        if (ball.x > GOAL.rightX) {
          return triggerGoal(TEAM_BLUE);
        }
      }

      // Deterministic tackle check: opponent within 20px of owner for 0.25s steals.
      const tackleDistSq = PLAYER.tackleDist * PLAYER.tackleDist;
      const ballCloseSq = (PLAYER.tackleDist - 2) * (PLAYER.tackleDist - 2);

      for (let i = 0; i < 10; i++) {
        const p = players[i];
        if (p.team === owner.team || p.kickCooldown > 0) {
          tackleTimers[i] = 0;
          continue;
        }
        const dxO = p.x - owner.x;
        const dyO = p.y - owner.y;
        const dxB = p.x - ball.x;
        const dyB = p.y - ball.y;
        const close =
          dxO * dxO + dyO * dyO <= tackleDistSq ||
          dxB * dxB + dyB * dyB <= ballCloseSq;

        if (close) {
          tackleTimers[i] += dt;
          if (tackleTimers[i] >= PLAYER.tackleDuration) {
            ball.owner = i;
            ball.lastTouch = i;
            owner.kickCooldown = PLAYER.tackleCooldown;
            p.facing = wrapAngle(p.facing + (rng() - 0.5) * 0.22);
            ball.x = clamp(
              p.x + Math.cos(p.facing) * PLAYER.dribbleOffset,
              PITCH.left + BALL.radius,
              PITCH.right - BALL.radius
            );
            ball.y = clamp(
              p.y + Math.sin(p.facing) * PLAYER.dribbleOffset,
              PITCH.top + BALL.radius,
              PITCH.bottom - BALL.radius
            );
            tackleTimers.fill(0);
            break;
          }
        } else {
          tackleTimers[i] = Math.max(0, tackleTimers[i] - dt * 2);
        }
      }

      return events;
    }

    // Case 2: Ball is free in flight or rolling.
    const prevX = ball.x;
    const prevY = ball.y;

    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;

    // Vertical physics (lifted shots & ground bounce).
    if (ball.z > 0 || ball.vz !== 0) {
      ball.vz -= BALL.gravity * dt;
      ball.z += ball.vz * dt;
      if (ball.z <= 0) {
        ball.z = 0;
        if (Math.abs(ball.vz) > BALL.minBounceVz) {
          ball.vz = -ball.vz * BALL.groundBounce;
        } else {
          ball.vz = 0;
        }
      }
    }

    // Dt-scaled friction (~0.985 per 1/60s step on turf).
    const baseDrag = ball.z > 0 ? BALL.airFriction : BALL.friction;
    const damp = Math.pow(baseDrag, dt * 60);
    ball.vx *= damp;
    ball.vy *= damp;
    if (ball.z === 0 && ball.vx * ball.vx + ball.vy * ball.vy < BALL.stopSpeedSq) {
      ball.vx = 0;
      ball.vy = 0;
    }

    // Goalkeeper saves first (continuous segment check).
    events |= checkKeeperSave(0, prevX, prevY);
    if (ball.owner === -1) {
      events |= checkKeeperSave(5, prevX, prevY);
    }

    // Regular dribble pickup when ball is free and low enough.
    if (ball.owner === -1 && ball.z <= PLAYER.dribbleMaxBallZ) {
      const pickupSq = PLAYER.dribblePickupDist * PLAYER.dribblePickupDist;
      let bestIdx = -1;
      let bestDistSq = pickupSq;
      for (let i = 0; i < 10; i++) {
        const p = players[i];
        if (p.kickCooldown > 0) continue;
        const dSq = pointToSegmentDistSq(p.x, p.y, prevX, prevY, ball.x, ball.y);
        if (dSq <= bestDistSq) {
          bestDistSq = dSq;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0) {
        const p = players[bestIdx];
        ball.owner = bestIdx;
        ball.lastTouch = bestIdx;
        ball.z = 0;
        ball.vz = 0;
        ball.vx = p.vx;
        ball.vy = p.vy;
        tackleTimers.fill(0);
        return events;
      }
    }

    if (ball.owner >= 0) {
      return events;
    }

    // Goalpost circle collisions.
    const postMinDist = BALL.radius + GOAL.postRadius;
    const postMinDistSq = postMinDist * postMinDist;
    for (let i = 0; i < 4; i++) {
      const dx = ball.x - POSTS_X[i];
      const dy = ball.y - POSTS_Y[i];
      const dSq = dx * dx + dy * dy;
      if (dSq > 1e-6 && dSq < postMinDistSq) {
        const dist = Math.sqrt(dSq);
        const nx = dx / dist;
        const ny = dy / dist;
        ball.x = POSTS_X[i] + nx * postMinDist;
        ball.y = POSTS_Y[i] + ny * postMinDist;
        const vn = ball.vx * nx + ball.vy * ny;
        if (vn < 0) {
          ball.vx = (ball.vx - 2 * vn * nx) * BALL.postBounce;
          ball.vy = (ball.vy - 2 * vn * ny) * BALL.postBounce;
        }
      }
    }

    // Top and bottom pitch walls.
    if (ball.y - BALL.radius < PITCH.top) {
      ball.y = PITCH.top + BALL.radius;
      ball.vy = Math.abs(ball.vy) * BALL.wallBounce;
    } else if (ball.y + BALL.radius > PITCH.bottom) {
      ball.y = PITCH.bottom - BALL.radius;
      ball.vy = -Math.abs(ball.vy) * BALL.wallBounce;
    }

    // Left and right pitch walls except through the goal mouths.
    const inMouth = ball.y > GOAL.topY && ball.y < GOAL.bottomY;
    if (!inMouth) {
      if (ball.x - BALL.radius < PITCH.left) {
        ball.x = PITCH.left + BALL.radius;
        ball.vx = Math.abs(ball.vx) * BALL.wallBounce;
      } else if (ball.x + BALL.radius > PITCH.right) {
        ball.x = PITCH.right - BALL.radius;
        ball.vx = -Math.abs(ball.vx) * BALL.wallBounce;
      }
    } else {
      if (ball.x < GOAL.leftX) {
        events |= triggerGoal(TEAM_RED);
      } else if (ball.x > GOAL.rightX) {
        events |= triggerGoal(TEAM_BLUE);
      }
    }

    return events;
  }

  function updateBallInGoalNet(dt) {
    const ball = state.ball;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;

    if (ball.z > 0 || ball.vz !== 0) {
      ball.vz -= BALL.gravity * dt;
      ball.z += ball.vz * dt;
      if (ball.z <= 0) {
        ball.z = 0;
        ball.vz = Math.abs(ball.vz) > BALL.minBounceVz ? -ball.vz * 0.35 : 0;
      }
    }

    const damp = Math.pow(0.92, dt * 60);
    ball.vx *= damp;
    ball.vy *= damp;

    // Keep ball inside goal net box once it has crossed the goal line.
    const leftBack = GOAL.leftX - GOAL.depth + BALL.radius;
    const rightBack = GOAL.rightX + GOAL.depth - BALL.radius;
    if (ball.x < leftBack) {
      ball.x = leftBack;
      ball.vx = Math.abs(ball.vx) * BALL.netDamping;
    } else if (ball.x > rightBack) {
      ball.x = rightBack;
      ball.vx = -Math.abs(ball.vx) * BALL.netDamping;
    }

    if (ball.x < GOAL.leftX || ball.x > GOAL.rightX) {
      const topNet = GOAL.topY + BALL.radius;
      const botNet = GOAL.bottomY - BALL.radius;
      if (ball.y < topNet) {
        ball.y = topNet;
        ball.vy = Math.abs(ball.vy) * BALL.netDamping;
      } else if (ball.y > botNet) {
        ball.y = botNet;
        ball.vy = -Math.abs(ball.vy) * BALL.netDamping;
      }
    }
  }

  function step(dt = CLOCK.fixedDt, input = EMPTY_INPUT) {
    const inp = input || EMPTY_INPUT;
    let events = 0;

    if (state.shake > 0) {
      state.shake = Math.max(0, state.shake - dt);
    }

    if (state.phase === 'fulltime') {
      if (state.celebration > 0) {
        state.celebration = Math.max(0, state.celebration - dt);
      }
      const damp = Math.pow(0.92, dt * 60);
      for (let i = 0; i < 10; i++) {
        players[i].vx *= damp;
        players[i].vy *= damp;
      }
      state.ball.vx *= damp;
      state.ball.vy *= damp;
      return 0;
    }

    if (state.phase === 'kickoff') {
      state.phaseTimer -= dt;
      if (state.phaseTimer <= 0) {
        state.phaseTimer = 0;
        state.phase = 'play';
        events |= EVENT_WHISTLE;
      }
      return events;
    }

    if (state.phase === 'goal') {
      state.phaseTimer -= dt;
      state.celebration = Math.max(0, state.celebration - dt);
      updateBallInGoalNet(dt);
      const damp = Math.pow(0.9, dt * 60);
      for (let i = 0; i < 10; i++) {
        const p = players[i];
        p.vx *= damp;
        p.vy *= damp;
        p.x = clamp(p.x + p.vx * dt, PITCH.left + PLAYER.radius, PITCH.right - PLAYER.radius);
        p.y = clamp(p.y + p.vy * dt, PITCH.top + PLAYER.radius, PITCH.bottom - PLAYER.radius);
      }
      if (state.phaseTimer <= 0) {
        setupKickoff(nextKickoffTeam);
      }
      return events;
    }

    // Play phase: advance match clock.
    state.time += dt;
    if (state.time >= CLOCK.matchDuration) {
      state.time = CLOCK.matchDuration;
      state.phase = 'fulltime';
      state.phaseTimer = 0;
      return EVENT_FULLTIME | EVENT_WHISTLE;
    }

    // Tick cooldowns & keeper timers.
    for (let i = 0; i < 10; i++) {
      if (players[i].kickCooldown > 0) {
        players[i].kickCooldown = Math.max(0, players[i].kickCooldown - dt);
      }
    }
    for (let t = 0; t < 2; t++) {
      if (diveCooldowns[t] > 0) diveCooldowns[t] = Math.max(0, diveCooldowns[t] - dt);
    }

    // Human controlled player (index 2).
    events |= handleHuman(inp, dt);

    // Choose designated outfield chasers.
    const humanMoving =
      (Number.isFinite(inp.mx) ? inp.mx * inp.mx : 0) +
        (Number.isFinite(inp.my) ? inp.my * inp.my : 0) >
      0.01;
    const chaserBlue = findClosestOutfieldChaser(TEAM_BLUE, humanMoving);
    const chaserRed = findClosestOutfieldChaser(TEAM_RED, false);

    // Goalkeepers & outfield AI.
    events |= updateGoalkeeper(0, dt);
    events |= updateGoalkeeper(5, dt);
    for (let i = 0; i < 10; i++) {
      const p = players[i];
      if (p.controlled || p.role === 'gk') continue;
      events |= updateOutfieldAI(i, chaserBlue, chaserRed, dt);
    }

    integratePlayersAndSeparate(dt);
    events |= updateBall(dt);

    return events;
  }

  // Initialize cleanly into starting kickoff state.
  reset();

  return { state, reset, step };
}
