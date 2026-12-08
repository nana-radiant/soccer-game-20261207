// Canvas 2D renderer for Striker Cup (5v5 top-down soccer).
// Logical coordinate space: FIELD.width x FIELD.height (1280x720).

import {
  FIELD,
  PITCH,
  GOAL,
  CLOCK,
  TEAM,
  PLAYER,
  BALL,
  PALETTE,
  FONT,
} from './config.js';

export const SCREEN_TITLE = 'title';
export const SCREEN_PLAY = 'play';
export const SCREEN_PAUSED = 'paused';
export const SCREEN_OVER = 'over';

const CONFETTI_COUNT = 140;
const CONFETTI_COLORS = [
  '#fde047', // yellow
  '#ffffff', // white
  '#38bdf8', // sky blue
  '#f472b6', // pink
  '#a3e635', // lime
];

function hash01(seed) {
  let x = Math.imul(seed | 0, 0x27d4eb2d);
  x = Math.imul(x ^ (x >>> 15), 0x85ebca6b);
  x = x ^ (x >>> 13);
  return (x >>> 0) / 4294967296;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function formatClock(remainingSeconds) {
  const s = Math.max(0, Math.ceil(remainingSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  let cssWidth = FIELD.width;
  let cssHeight = FIELD.height;
  let dpr = 1;

  function resize() {
    if (!canvas) return;
    const cw = Math.max(1, canvas.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : FIELD.width));
    const ch = Math.max(1, canvas.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : FIELD.height));
    const ratio = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
    const bw = Math.round(cw * ratio);
    const bh = Math.round(ch * ratio);

    cssWidth = cw;
    cssHeight = ch;
    dpr = ratio;

    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }
  }

  function drawPitch() {
    // Full logical backdrop.
    ctx.fillStyle = PALETTE.bg;
    ctx.fillRect(0, 0, FIELD.width, FIELD.height);

    // Stadium turf apron around the pitch.
    const apronPadX = 48;
    const apronPadY = 16;
    drawRoundedRect(
      ctx,
      PITCH.left - apronPadX,
      PITCH.top - apronPadY,
      PITCH.width + apronPadX * 2,
      PITCH.height + apronPadY * 2,
      14
    );
    ctx.fillStyle = PALETTE.pitchOuter;
    ctx.fill();

    // Alternating mowed grass stripes inside pitch bounds.
    const stripes = 10;
    const stripeW = PITCH.width / stripes;
    for (let i = 0; i < stripes; i++) {
      ctx.fillStyle = i % 2 === 0 ? PALETTE.grassLight : PALETTE.grassDark;
      ctx.fillRect(PITCH.left + i * stripeW, PITCH.top, stripeW + 0.5, PITCH.height);
    }

    // Crisp white pitch lines.
    ctx.save();
    ctx.strokeStyle = PALETTE.pitchLines;
    ctx.fillStyle = PALETTE.pitchLines;
    ctx.lineWidth = 2.5;

    // Outer boundary.
    ctx.strokeRect(PITCH.left, PITCH.top, PITCH.width, PITCH.height);

    // Halfway line & center circle.
    ctx.beginPath();
    ctx.moveTo(PITCH.centerX, PITCH.top);
    ctx.lineTo(PITCH.centerX, PITCH.bottom);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(PITCH.centerX, PITCH.centerY, PITCH.centerCircleRadius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(PITCH.centerX, PITCH.centerY, 4.5, 0, Math.PI * 2);
    ctx.fill();

    // Penalty boxes & goal areas (centered on GOAL.centerY).
    const penTop = GOAL.centerY - PITCH.penaltyHeight * 0.5;
    const gaTop = GOAL.centerY - PITCH.goalAreaHeight * 0.5;

    // Left penalty & goal area.
    ctx.strokeRect(PITCH.left, penTop, PITCH.penaltyWidth, PITCH.penaltyHeight);
    ctx.strokeRect(PITCH.left, gaTop, PITCH.goalAreaWidth, PITCH.goalAreaHeight);
    ctx.beginPath();
    ctx.arc(PITCH.left + 98, GOAL.centerY, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(PITCH.left + 98, GOAL.centerY, 64, -0.68, 0.68);
    ctx.stroke();

    // Right penalty & goal area.
    ctx.strokeRect(PITCH.right - PITCH.penaltyWidth, penTop, PITCH.penaltyWidth, PITCH.penaltyHeight);
    ctx.strokeRect(PITCH.right - PITCH.goalAreaWidth, gaTop, PITCH.goalAreaWidth, PITCH.goalAreaHeight);
    ctx.beginPath();
    ctx.arc(PITCH.right - 98, GOAL.centerY, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(PITCH.right - 98, GOAL.centerY, 64, Math.PI - 0.68, Math.PI + 0.68);
    ctx.stroke();

    // Corner arcs.
    const cr = 18;
    ctx.beginPath();
    ctx.arc(PITCH.left, PITCH.top, cr, 0, Math.PI * 0.5);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(PITCH.right, PITCH.top, cr, Math.PI * 0.5, Math.PI);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(PITCH.right, PITCH.bottom, cr, Math.PI, Math.PI * 1.5);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(PITCH.left, PITCH.bottom, cr, Math.PI * 1.5, Math.PI * 2);
    ctx.stroke();

    ctx.restore();
  }

  function drawGoal(isLeft) {
    const x0 = isLeft ? GOAL.leftX - GOAL.depth : GOAL.rightX;
    const y0 = GOAL.topY;
    const w = GOAL.depth;
    const h = GOAL.mouthWidth;

    ctx.save();
    // Subtle dark net backdrop.
    ctx.fillStyle = 'rgba(15, 23, 42, 0.32)';
    ctx.fillRect(x0, y0, w, h);

    // Net grid lines.
    ctx.strokeStyle = PALETTE.goalNet;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    for (let x = x0 + 9; x < x0 + w; x += 9) {
      ctx.moveTo(x, y0);
      ctx.lineTo(x, y0 + h);
    }
    for (let y = y0 + 10; y < y0 + h; y += 10) {
      ctx.moveTo(x0, y);
      ctx.lineTo(x0 + w, y);
    }
    ctx.stroke();

    // Outer frame (open on pitch-facing side).
    ctx.strokeStyle = PALETTE.goalPost;
    ctx.lineWidth = 3;
    ctx.beginPath();
    if (isLeft) {
      ctx.moveTo(GOAL.leftX, GOAL.topY);
      ctx.lineTo(x0, GOAL.topY);
      ctx.lineTo(x0, GOAL.bottomY);
      ctx.lineTo(GOAL.leftX, GOAL.bottomY);
    } else {
      ctx.moveTo(GOAL.rightX, GOAL.topY);
      ctx.lineTo(x0 + w, GOAL.topY);
      ctx.lineTo(x0 + w, GOAL.bottomY);
      ctx.lineTo(GOAL.rightX, GOAL.bottomY);
    }
    ctx.stroke();

    // Goalposts.
    const postX = isLeft ? GOAL.leftX : GOAL.rightX;
    ctx.fillStyle = PALETTE.goalPost;
    ctx.beginPath();
    ctx.arc(postX, GOAL.topY, GOAL.postRadius + 1, 0, Math.PI * 2);
    ctx.arc(postX, GOAL.bottomY, GOAL.postRadius + 1, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function drawAimAndCharge(state, screen, ui) {
    if (screen !== SCREEN_PLAY || state.phase !== 'play') return;
    const p = state.players[TEAM.blueStrikerIndex];
    if (!p) return;

    const ownsBall = state.ball.owner === TEAM.blueStrikerIndex;
    const charge = ui && Number.isFinite(ui.shotCharge) ? clamp(ui.shotCharge, 0, 1) : 0;

    if (ownsBall && ui && ui.aimTarget) {
      const dx = ui.aimTarget.x - p.x;
      const dy = ui.aimTarget.y - p.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 20) {
        const lineLen = Math.min(dist, 165);
        const nx = dx / dist;
        const ny = dy / dist;
        ctx.save();
        ctx.strokeStyle = charge > 0 ? 'rgba(253, 224, 71, 0.75)' : 'rgba(248, 250, 252, 0.38)';
        ctx.lineWidth = charge > 0 ? 2.5 : 1.75;
        ctx.setLineDash([7, 7]);
        ctx.beginPath();
        ctx.moveTo(p.x + nx * 20, p.y + ny * 20);
        ctx.lineTo(p.x + nx * lineLen, p.y + ny * lineLen);
        ctx.stroke();
        ctx.setLineDash([]);

        // Small target crosshair dot.
        ctx.beginPath();
        ctx.arc(ui.aimTarget.x, ui.aimTarget.y, 4, 0, Math.PI * 2);
        ctx.fillStyle = charge > 0 ? PALETTE.controlledRing : 'rgba(248, 250, 252, 0.5)';
        ctx.fill();
        ctx.restore();
      }
    }

    // Shot charge meter beneath player 2 when charging.
    if (ownsBall && charge > 0.01) {
      const bw = 42;
      const bh = 6;
      const bx = p.x - bw * 0.5;
      const by = p.y + PLAYER.radius + 14;

      ctx.save();
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
      drawRoundedRect(ctx, bx - 1, by - 1, bw + 2, bh + 2, 3);
      ctx.fill();

      const grad = ctx.createLinearGradient(bx, by, bx + bw, by);
      grad.addColorStop(0, PALETTE.shotChargeStart);
      grad.addColorStop(1, PALETTE.shotChargeEnd);
      ctx.fillStyle = grad;
      drawRoundedRect(ctx, bx, by, bw * charge, bh, 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function drawPlayers(state, screen) {
    const players = state.players;
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      const isBlue = p.team === 0;
      const isGk = p.role === 'gk';

      // Ground shadow.
      ctx.beginPath();
      ctx.ellipse(p.x + 2, p.y + 5, PLAYER.radius * 0.95, PLAYER.radius * 0.72, 0, 0, Math.PI * 2);
      ctx.fillStyle = PALETTE.shadow;
      ctx.fill();

      // Controlled player highlight ring + overhead pointer.
      if (p.controlled) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(p.x, p.y, PLAYER.radius + 5.5, 0, Math.PI * 2);
        ctx.strokeStyle = PALETTE.controlledRing;
        ctx.lineWidth = 2.5;
        ctx.stroke();

        if (screen === SCREEN_PLAY) {
          ctx.fillStyle = PALETTE.controlledRing;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y - PLAYER.radius - 7);
          ctx.lineTo(p.x - 5, p.y - PLAYER.radius - 14);
          ctx.lineTo(p.x + 5, p.y - PLAYER.radius - 14);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }

      // Direction marker (boot/nose tick).
      const fx = Math.cos(p.facing);
      const fy = Math.sin(p.facing);
      ctx.beginPath();
      ctx.arc(p.x + fx * (PLAYER.radius - 1), p.y + fy * (PLAYER.radius - 1), 3.6, 0, Math.PI * 2);
      ctx.fillStyle = '#f8fafc';
      ctx.fill();

      // Jersey body.
      let fill;
      let stroke;
      let highlight;
      if (isBlue) {
        fill = isGk ? PALETTE.teamBlueGk : PALETTE.teamBlue;
        stroke = PALETTE.teamBlueDark;
        highlight = PALETTE.teamBlueLight;
      } else {
        fill = isGk ? PALETTE.teamRedGk : PALETTE.teamRed;
        stroke = PALETTE.teamRedDark;
        highlight = PALETTE.teamRedLight;
      }

      ctx.beginPath();
      ctx.arc(p.x, p.y, PLAYER.radius, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = stroke;
      ctx.stroke();

      // Subtle upper specular arc.
      ctx.beginPath();
      ctx.arc(p.x - 2.5, p.y - 2.5, PLAYER.radius * 0.55, Math.PI * 1.05, Math.PI * 1.85);
      ctx.strokeStyle = highlight;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Jersey number.
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 ${FONT.jerseySize}px ${FONT.family}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(p.num), p.x, p.y + 0.5);

      // Compact stamina bar under controlled player during play.
      if (p.controlled && screen === SCREEN_PLAY) {
        const sw = 30;
        const sh = 3.5;
        const sx = p.x - sw * 0.5;
        const sy = p.y + PLAYER.radius + 7;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
        ctx.fillRect(sx - 1, sy - 1, sw + 2, sh + 2);
        ctx.fillStyle = p.stamina > 0.35 ? PALETTE.staminaHigh : PALETTE.staminaLow;
        ctx.fillRect(sx, sy, sw * clamp(p.stamina, 0, 1), sh);
      }
    }
  }

  function drawBall(state) {
    const ball = state.ball;
    const z = Math.max(0, ball.z || 0);
    const lift = z * 0.42;
    const scale = 1 + Math.min(0.45, z / 220);
    const r = BALL.radius * scale;

    // Ground shadow shrinks slightly with height.
    const shadowScale = Math.max(0.55, 1 - z / 320);
    ctx.beginPath();
    ctx.ellipse(
      ball.x + 2,
      ball.y + 3.5,
      BALL.radius * 1.05 * shadowScale,
      BALL.radius * 0.78 * shadowScale,
      0,
      0,
      Math.PI * 2
    );
    ctx.fillStyle = PALETTE.shadow;
    ctx.fill();

    const bx = ball.x;
    const by = ball.y - lift;

    ctx.save();
    ctx.beginPath();
    ctx.arc(bx, by, r, 0, Math.PI * 2);
    ctx.fillStyle = PALETTE.ballBase;
    ctx.fill();

    // Rotating pentagon patches clipped inside ball.
    ctx.clip();
    const spin = (ball.x * 0.06 + ball.y * 0.06);
    ctx.fillStyle = PALETTE.ballPatch;
    ctx.beginPath();
    ctx.arc(bx + Math.cos(spin) * r * 0.12, by + Math.sin(spin) * r * 0.12, r * 0.36, 0, Math.PI * 2);
    ctx.fill();

    for (let k = 0; k < 5; k++) {
      const ang = spin + (k * Math.PI * 2) / 5;
      ctx.beginPath();
      ctx.arc(bx + Math.cos(ang) * r * 0.92, by + Math.sin(ang) * r * 0.92, r * 0.32, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Crisp rim.
    ctx.beginPath();
    ctx.arc(bx, by, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.7)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  function drawHud(state, screen, best) {
    // Top scoreboard bar (sits in y=14..68, cleanly above PITCH.top=90).
    const barW = 470;
    const barH = 52;
    const barX = (FIELD.width - barW) * 0.5;
    const barY = 14;

    ctx.save();
    drawRoundedRect(ctx, barX, barY, barW, barH, 12);
    ctx.fillStyle = PALETTE.hudBg;
    ctx.fill();
    ctx.strokeStyle = PALETTE.hudBorder;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Team color accent stripes.
    drawRoundedRect(ctx, barX + 10, barY + 10, 8, barH - 20, 4);
    ctx.fillStyle = PALETTE.teamBlue;
    ctx.fill();

    drawRoundedRect(ctx, barX + barW - 18, barY + 10, 8, barH - 20, 4);
    ctx.fillStyle = PALETTE.teamRed;
    ctx.fill();

    // Team names.
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${FONT.labelSize}px ${FONT.family}`;
    ctx.fillStyle = PALETTE.teamBlueLight;
    ctx.textAlign = 'left';
    ctx.fillText('BLUE', barX + 28, barY + barH * 0.5);

    ctx.fillStyle = PALETTE.teamRedLight;
    ctx.textAlign = 'right';
    ctx.fillText('RED', barX + barW - 28, barY + barH * 0.5);

    // Scores.
    ctx.font = `800 ${FONT.scoreSize}px ${FONT.mono}`;
    ctx.fillStyle = PALETTE.hudText;
    ctx.textAlign = 'center';
    ctx.fillText(String(state.scoreBlue), barX + 148, barY + barH * 0.5 + 1);
    ctx.fillText(String(state.scoreRed), barX + barW - 148, barY + barH * 0.5 + 1);

    // Clock pill in the center.
    const clockW = 104;
    const clockH = 34;
    const clockX = FIELD.width * 0.5 - clockW * 0.5;
    const clockY = barY + (barH - clockH) * 0.5;
    drawRoundedRect(ctx, clockX, clockY, clockW, clockH, 8);
    ctx.fillStyle = 'rgba(30, 41, 59, 0.92)';
    ctx.fill();

    const remaining = Math.max(0, CLOCK.matchDuration - state.time);
    ctx.font = `700 ${FONT.clockSize}px ${FONT.mono}`;
    ctx.fillStyle = remaining <= 15 && screen === SCREEN_PLAY ? PALETTE.goalBanner : PALETTE.hudText;
    ctx.textAlign = 'center';
    ctx.fillText(formatClock(remaining), FIELD.width * 0.5, clockY + clockH * 0.5 + 1);

    // Best score tag (top right).
    if (best > 0) {
      const bw = 132;
      const bh = 32;
      const bx = PITCH.right - bw;
      const by = 24;
      drawRoundedRect(ctx, bx, by, bw, bh, 8);
      ctx.fillStyle = PALETTE.hudBg;
      ctx.fill();
      ctx.strokeStyle = PALETTE.hudBorder;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = `600 ${FONT.labelSize}px ${FONT.family}`;
      ctx.fillStyle = PALETTE.hudMuted;
      ctx.textAlign = 'center';
      ctx.fillText(`BEST  ${best}`, bx + bw * 0.5, by + bh * 0.5 + 0.5);
    }

    // Bottom control legend during play (sits in y=664..704, cleanly below PITCH.bottom=650).
    if (screen === SCREEN_PLAY) {
      ctx.font = `500 ${FONT.labelSize}px ${FONT.family}`;
      ctx.fillStyle = PALETTE.hudMuted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        'WASD / Arrows Move   ·   Shift Sprint   ·   Hold Space Shoot (Mouse Aim)   ·   X Pass   ·   P Pause   ·   R Restart',
        FIELD.width * 0.5,
        686
      );
    }

    ctx.restore();
  }

  function drawConfetti(state, screen) {
    if (screen !== SCREEN_PLAY || !state || !(state.celebration > 0)) return;

    const elapsed = Math.max(0, GOAL.celebrationTime - state.celebration);
    const fade = clamp(state.celebration / 0.35, 0, 1);
    const seedBase = Math.floor((state.time || 0) * 1000) + 1;

    ctx.save();
    ctx.beginPath();
    ctx.rect(PITCH.left, PITCH.top, PITCH.width, PITCH.height);
    ctx.clip();

    ctx.globalAlpha = 0.94 * fade;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.25)';
    ctx.lineWidth = 0.8;

    for (let i = 0; i < CONFETTI_COUNT; i++) {
      const base = Math.imul(seedBase, 1103515245) ^ Math.imul(i + 1, 2654435761);
      const r0 = hash01(base + 0x9e3779b9);
      const r1 = hash01(base + 0x3c6ef372);
      const r2 = hash01(base + 0xdaa66d2b);
      const r3 = hash01(base + 0x78dde6e4);
      const r4 = hash01(base + 0x1715609d);
      const r5 = hash01(base + 0xb54cda56);
      const r6 = hash01(base + 0x5384540f);
      const r7 = hash01(base + 0xf1bbcdc8);
      const r8 = hash01(base + 0x8ff34781);
      const r9 = hash01(base + 0x2e2ac13a);

      const fallSpeed = 75 + r2 * 95;
      const driftSpeed = (r3 - 0.5) * 44;
      const swayAmp = 14 + r4 * 22;
      const swayFreq = 2.4 + r5 * 3.2;
      const swayPhase = r6 * Math.PI * 2;

      const rawX = r0 * PITCH.width + driftSpeed * elapsed + Math.sin(elapsed * swayFreq + swayPhase) * swayAmp;
      const rawY = r1 * PITCH.height + fallSpeed * elapsed;
      const px = PITCH.left + ((rawX % PITCH.width) + PITCH.width) % PITCH.width;
      const py = PITCH.top + ((rawY % PITCH.height) + PITCH.height) % PITCH.height;

      const angle = r7 * Math.PI * 2 + (r8 - 0.5) * 9 * elapsed;
      const flip = 0.65 + 0.35 * Math.abs(Math.cos(elapsed * (3.5 + r9 * 4) + swayPhase));
      const rw = 6.5 + r8 * 1.5;
      const rh = (10 + r9 * 2.5) * flip;

      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(angle);
      ctx.fillStyle = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
      ctx.fillRect(-rw * 0.5, -rh * 0.5, rw, rh);
      ctx.strokeRect(-rw * 0.5, -rh * 0.5, rw, rh);
      ctx.restore();
    }

    ctx.restore();
  }

  function drawPhaseBanner(state, screen) {
    if (screen !== SCREEN_PLAY) return;

    if (state.phase === 'goal' && state.goalText) {
      const w = 520;
      const h = 112;
      const x = (FIELD.width - w) * 0.5;
      const y = PITCH.centerY - h * 0.5;

      ctx.save();
      drawRoundedRect(ctx, x, y, w, h, 16);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.fill();
      ctx.strokeStyle = PALETTE.goalBanner;
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `900 ${FONT.bannerSize}px ${FONT.family}`;
      ctx.fillStyle = PALETTE.goalBanner;
      ctx.fillText(state.goalText, FIELD.width * 0.5, y + 44);

      if (state.scorerName) {
        ctx.font = `600 ${FONT.subBannerSize}px ${FONT.family}`;
        ctx.fillStyle = PALETTE.hudText;
        ctx.fillText(`Scored by ${state.scorerName}`, FIELD.width * 0.5, y + 84);
      }
      ctx.restore();
    } else if (state.phase === 'kickoff') {
      const w = 220;
      const h = 44;
      const x = (FIELD.width - w) * 0.5;
      const y = PITCH.centerY - 122;

      ctx.save();
      drawRoundedRect(ctx, x, y, w, h, 22);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.8)';
      ctx.fill();
      ctx.strokeStyle = PALETTE.hudBorder;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 18px ${FONT.family}`;
      ctx.fillStyle = PALETTE.goalBanner;
      ctx.fillText('KICKOFF', FIELD.width * 0.5, y + h * 0.5 + 1);
      ctx.restore();
    }
  }

  function drawTitleOverlay(best) {
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
    ctx.fillRect(0, 0, FIELD.width, FIELD.height);

    const hasBest = best > 0;
    const w = 520;
    const h = hasBest ? 216 : 204;
    const x = (FIELD.width - w) * 0.5;
    const y = hasBest ? 78 : 80;

    drawRoundedRect(ctx, x, y, w, h, 16);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.4)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.font = `900 40px ${FONT.family}`;
    ctx.fillStyle = PALETTE.hudText;
    ctx.fillText('STRIKER CUP', FIELD.width * 0.5, y + (hasBest ? 36 : 38));

    ctx.font = `700 14px ${FONT.family}`;
    ctx.fillStyle = PALETTE.goalBanner;
    ctx.fillText('5-A-SIDE TOP-DOWN SOCCER', FIELD.width * 0.5, y + (hasBest ? 66 : 70));

    ctx.font = `500 13px ${FONT.family}`;
    ctx.fillStyle = PALETTE.hudMuted;
    ctx.fillText('WASD / Arrows: Move  ·  Shift: Sprint  ·  X: Pass', FIELD.width * 0.5, y + (hasBest ? 94 : 102));
    ctx.fillText('Hold Space: Charge Shot  ·  Mouse: Aim  ·  2-Min Match', FIELD.width * 0.5, y + (hasBest ? 113 : 122));

    if (hasBest) {
      ctx.font = `700 13px ${FONT.family}`;
      ctx.fillStyle = PALETTE.teamBlueLight;
      ctx.fillText(`BEST BLUE SCORE: ${best}`, FIELD.width * 0.5, y + 136);
    }

    const ctaW = 330;
    const ctaH = 38;
    const ctaX = (FIELD.width - ctaW) * 0.5;
    const ctaY = y + h - 54;
    drawRoundedRect(ctx, ctaX, ctaY, ctaW, ctaH, 10);
    ctx.fillStyle = PALETTE.teamBlue;
    ctx.fill();

    ctx.font = `800 14px ${FONT.family}`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText('PRESS SPACE OR CLICK TO KICK OFF', FIELD.width * 0.5, ctaY + ctaH * 0.5 + 1);
    ctx.restore();
  }

  function drawPausedOverlay() {
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.58)';
    ctx.fillRect(0, 0, FIELD.width, FIELD.height);

    const w = 420;
    const h = 190;
    const x = (FIELD.width - w) * 0.5;
    const y = (FIELD.height - h) * 0.5;

    drawRoundedRect(ctx, x, y, w, h, 16);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
    ctx.fill();
    ctx.strokeStyle = PALETTE.hudBorder;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 40px ${FONT.family}`;
    ctx.fillStyle = PALETTE.hudText;
    ctx.fillText('PAUSED', FIELD.width * 0.5, y + 66);

    ctx.font = `500 15px ${FONT.family}`;
    ctx.fillStyle = PALETTE.hudMuted;
    ctx.fillText('Press P, Esc, or Space to Resume', FIELD.width * 0.5, y + 118);
    ctx.fillText('Press R to Restart Match', FIELD.width * 0.5, y + 146);
    ctx.restore();
  }

  function drawOverOverlay(state, best) {
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.62)';
    ctx.fillRect(0, 0, FIELD.width, FIELD.height);

    const w = 520;
    const h = 290;
    const x = (FIELD.width - w) * 0.5;
    const y = (FIELD.height - h) * 0.5;

    drawRoundedRect(ctx, x, y, w, h, 18);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
    ctx.fill();
    ctx.strokeStyle = PALETTE.goalBanner;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.font = `700 16px ${FONT.family}`;
    ctx.fillStyle = PALETTE.hudMuted;
    ctx.fillText('FULL TIME', FIELD.width * 0.5, y + 40);

    let headline = 'MATCH DRAW!';
    let headColor = PALETTE.goalBanner;
    if (state.scoreBlue > state.scoreRed) {
      headline = 'BLUE WINS!';
      headColor = PALETTE.teamBlueLight;
    } else if (state.scoreRed > state.scoreBlue) {
      headline = 'RED WINS!';
      headColor = PALETTE.teamRedLight;
    }

    ctx.font = `900 44px ${FONT.family}`;
    ctx.fillStyle = headColor;
    ctx.fillText(headline, FIELD.width * 0.5, y + 88);

    ctx.font = `800 42px ${FONT.mono}`;
    ctx.fillStyle = PALETTE.hudText;
    ctx.fillText(`${state.scoreBlue}  —  ${state.scoreRed}`, FIELD.width * 0.5, y + 148);

    ctx.font = `600 15px ${FONT.family}`;
    ctx.fillStyle = PALETTE.hudMuted;
    ctx.fillText(`Best Blue Goals: ${Math.max(best, state.scoreBlue)}`, FIELD.width * 0.5, y + 194);

    const ctaW = 320;
    const ctaH = 42;
    const ctaX = (FIELD.width - ctaW) * 0.5;
    const ctaY = y + h - 62;
    drawRoundedRect(ctx, ctaX, ctaY, ctaW, ctaH, 10);
    ctx.fillStyle = PALETTE.teamBlue;
    ctx.fill();

    ctx.font = `800 15px ${FONT.family}`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText('PRESS SPACE OR CLICK TO PLAY AGAIN', FIELD.width * 0.5, ctaY + ctaH * 0.5 + 1);
    ctx.restore();
  }

  function draw(state, screen = SCREEN_PLAY, best = 0, ui = null) {
    if (!ctx) return;
    resize();

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = PALETTE.bg;
    ctx.fillRect(0, 0, cssWidth, cssHeight);

    const scale = Math.min(cssWidth / FIELD.width, cssHeight / FIELD.height);
    const drawW = FIELD.width * scale;
    const drawH = FIELD.height * scale;
    const ox = (cssWidth - drawW) * 0.5;
    const oy = (cssHeight - drawH) * 0.5;

    ctx.translate(ox, oy);
    ctx.scale(scale, scale);

    // Deterministic screen shake on goals / saves.
    if (screen === SCREEN_PLAY && state.shake > 0) {
      const mag = state.shake * 12;
      const sx = Math.sin(state.shake * 83) * mag;
      const sy = Math.cos(state.shake * 109) * mag;
      ctx.translate(sx, sy);
    }

    drawPitch();
    drawGoal(true);
    drawGoal(false);
    drawAimAndCharge(state, screen, ui);
    drawPlayers(state, screen);
    drawBall(state);
    drawConfetti(state, screen);
    drawHud(state, screen, best);
    drawPhaseBanner(state, screen);

    if (screen === SCREEN_TITLE) {
      drawTitleOverlay(best);
    } else if (screen === SCREEN_PAUSED) {
      drawPausedOverlay();
    } else if (screen === SCREEN_OVER) {
      drawOverOverlay(state, best);
    }

    ctx.restore();
  }

  return {
    draw,
    resize,
  };
}
