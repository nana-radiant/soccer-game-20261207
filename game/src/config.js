// Tuning constants, dimensions, colours, and typography for 5v5 top-down soccer.

export const FIELD = {
  width: 1280,
  height: 720,
};

export const PITCH = {
  left: 60,
  right: 1220,
  top: 90,
  bottom: 650,
  width: 1160,
  height: 560,
  centerX: 640,
  centerY: 370,
  centerCircleRadius: 72,
  penaltyWidth: 140,
  penaltyHeight: 280,
  goalAreaWidth: 56,
  goalAreaHeight: 168,
};

export const GOAL = {
  leftX: 60,
  rightX: 1220,
  centerY: 360,
  mouthWidth: 120,
  topY: 300,
  bottomY: 420,
  depth: 36,
  postRadius: 4,
  celebrationTime: 2.5,
  shakeDuration: 0.6,
};

export const KICKOFF = {
  duration: 1.2,
  x: 640,
  y: 370,
  ownerOffset: 18,
};

export const CLOCK = {
  matchDuration: 120,
  fixedDt: 1 / 60,
};

export const TEAM = {
  playersPerTeam: 5,
  goalkeepersPerTeam: 1,
  outfieldPerTeam: 4,
  blueStrikerIndex: 2,
  redStrikerIndex: 7,
  blueColor: '#2563eb',
  redColor: '#dc2626',
};

export const PLAYER = {
  radius: 13,
  speed: 300,
  sprintMultiplier: 1.55,
  staminaDrain: 0.35,
  staminaRegen: 0.18,
  exhaustedSpeedFactor: 0.85,
  exhaustedThreshold: 0.2,
  dribblePickupDist: 16,
  dribbleOffset: 18,
  dribbleMaxBallZ: 28,
  tackleDist: 20,
  tackleDuration: 0.25,
  tackleCooldown: 0.45,
  kickCooldown: 0.4,
  softSeparationDist: 24,
  hardSeparationDist: 17,
};

export const BALL = {
  radius: 9,
  friction: 0.985,
  airFriction: 0.994,
  wallBounce: 0.78,
  postBounce: 0.82,
  netDamping: 0.35,
  gravity: 900,
  groundBounce: 0.52,
  minBounceVz: 45,
  stopSpeedSq: 4,
};

export const SHOOT = {
  chargeTime: 0.8,
  minSpeed: 520,
  maxSpeed: 1150,
  speedRange: 630,
  minLift: 120,
  maxLift: 380,
  liftRange: 260,
  passMinSpeed: 460,
  passMaxSpeed: 720,
  passSpeedScale: 1.85,
  passLift: 42,
  kickOffset: 16,
};

export const AI = {
  speedFactor: 0.94,
  shootRange: 260,
  shootMaxAngle: 0.85,
  pressureDist: 60,
  homeShiftFactor: 0.25,
  defenderGoalSideMargin: 45,
  keeperLineOffset: 24,
  keeperAdvanceOffset: 34,
  keeperMoveSpeed: 195,
  keeperDiveRange: 200,
  keeperDiveTriggerSpeed: 300,
  keeperDiveReaction: 0.12,
  keeperDiveSpeed: 290,
  keeperDiveDuration: 0.24,
  keeperDiveCooldown: 0.85,
  keeperSaveReach: 19,
  keeperSaveMaxZ: 90,
  keeperCatchMaxSpeed: 540,
  keeperDeflectDamp: 0.42,
  keeperHoldDuration: 0.25,
  sprintMinStamina: 0.28,
};

export const PALETTE = {
  bg: '#0f172a',
  pitchOuter: '#14532d',
  grassLight: '#2e8b47',
  grassDark: '#277a3e',
  pitchLines: 'rgba(255, 255, 255, 0.82)',
  goalNet: 'rgba(226, 232, 240, 0.42)',
  goalPost: '#f8fafc',
  teamBlue: '#2563eb',
  teamBlueDark: '#1d4ed8',
  teamBlueLight: '#60a5fa',
  teamBlueGk: '#0ea5e9',
  teamRed: '#dc2626',
  teamRedDark: '#991b1b',
  teamRedLight: '#f87171',
  teamRedGk: '#f59e0b',
  controlledRing: '#fde047',
  ballBase: '#f8fafc',
  ballPatch: '#1e293b',
  shadow: 'rgba(0, 0, 0, 0.32)',
  hudBg: 'rgba(15, 23, 42, 0.82)',
  hudBorder: 'rgba(148, 163, 184, 0.3)',
  hudText: '#f8fafc',
  hudMuted: '#94a3b8',
  staminaHigh: '#22c55e',
  staminaLow: '#f97316',
  shotChargeStart: '#fde047',
  shotChargeEnd: '#ef4444',
  goalBanner: '#facc15',
};

export const FONT = {
  family: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  scoreSize: 28,
  clockSize: 22,
  labelSize: 13,
  jerseySize: 11,
  bannerSize: 52,
  subBannerSize: 22,
};
