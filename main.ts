// Striker Cup — make.fun entry runner (Node 22+, standard library only, erasable TypeScript).
//
// Packages the offline 5-a-side soccer game (game/) and its screenshots (screenshots/) into
// MAKEFUN_OUTPUT_DIR (defaulting to /output), runs a deterministic full-match simulation at the
// requested --seed (default 1) using the game's pure simulation engine, writes the resulting
// match summary to <out>/game/match-summary.json (never modifying the repository's game/ tree),
// and builds <out>/dossier.json via the vendored make.fun library.
//
// Usage:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --seed 7
//
// Local play:
//   node serve.ts   # serves game/ on http://localhost:8080

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { closeSync, lstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDossier,
  DOSSIER_MAX_BYTES,
  DOSSIER_MAX_IMAGES,
  DossierError,
  GAME_PATH_MAX_BYTES,
  INDEX_HTML_MAX_BYTES,
  type DossierCaps,
} from './vendor/makefun-game.ts';
import { AI, CLOCK, GOAL, PITCH, TEAM } from './game/src/config.js';
import { createRandom } from './game/src/random.js';
import { stageShot } from './game/src/shots.js';
import {
  createWorld,
  EVENT_GOAL,
  EVENT_KICK,
  EVENT_SAVE,
  TEAM_BLUE,
} from './game/src/world.js';

const DEFAULT_SEED = 1;
const FALLBACK_MAX_EXTRA_SECONDS = 60;

interface CliOptions {
  seed: number;
}

interface PlayerState {
  team: number;
  role: string;
  num: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  stamina: number;
  controlled: boolean;
  homeX: number;
  homeY: number;
  facing: number;
  kickCooldown: number;
}

interface BallState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  z: number;
  vz: number;
  owner: number;
  lastTouch: number;
}

interface WorldState {
  time: number;
  scoreBlue: number;
  scoreRed: number;
  phase: string;
  phaseTimer: number;
  ball: BallState;
  players: PlayerState[];
  celebration: number;
  shake: number;
  goalText: string;
  scorerName: string;
}

interface StepInput {
  mx: number;
  my: number;
  sprint: boolean;
  shootHeld: boolean;
  shootReleased: boolean;
  shootPower: number;
  targetX: number | null;
  targetY: number | null;
  passPressed: boolean;
}

interface MatchWorld {
  state: WorldState;
  reset(): void;
  step(dt?: number, input?: StepInput): number;
}

interface GoalEvent {
  timeSeconds: number;
  team: 'blue' | 'red';
  scorer: string;
  scoreBlue: number;
  scoreRed: number;
}

interface TeamMatchStats {
  goals: number;
  shots: number;
  passes: number;
  saves: number;
}

interface MatchSummary {
  game: string;
  seed: number;
  matchDurationSeconds: number;
  phase: string;
  stepsSimulated: number;
  result: 'blue_win' | 'red_win' | 'draw';
  scoreBlue: number;
  scoreRed: number;
  totalGoals: number;
  totalShots: number;
  teams: {
    blue: TeamMatchStats;
    red: TeamMatchStats;
  };
  events: {
    kicks: number;
    saves: number;
    goals: GoalEvent[];
  };
}

class CliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CliError';
  }
}

/** Parse a strict base-10 safe integer for --seed; reject floats, hex, trailing text, or empty strings. */
function parseSeedValue(raw: string): number {
  if (!/^[+-]?\d+$/.test(raw)) {
    throw new CliError(`main.ts: invalid --seed value ${JSON.stringify(raw)}: expected an integer`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) {
    throw new CliError(`main.ts: --seed value ${JSON.stringify(raw)} is outside the safe integer range`);
  }
  return value;
}

/** Parse CLI flags from process.argv.slice(2). Supports --seed <n> and --seed=<n>; defaults to seed 1. */
function parseCliArgs(argv: readonly string[]): CliOptions {
  let seed = DEFAULT_SEED;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--seed') {
      const next = argv[i + 1];
      if (next === undefined) {
        throw new CliError('main.ts: --seed requires an integer argument');
      }
      seed = parseSeedValue(next);
      i++;
      continue;
    }
    if (arg.startsWith('--seed=')) {
      const raw = arg.slice('--seed='.length);
      if (raw.length === 0) {
        throw new CliError('main.ts: --seed= requires an integer argument');
      }
      seed = parseSeedValue(raw);
    }
  }
  return { seed };
}

function wrapAngle(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function roundTwo(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Matches world.js updateOutfieldAI()'s exact shooting predicate:
 * an outfield AI player owning the ball takes a shot iff within AI.shootRange of the
 * opponent's goal center and facing within AI.shootMaxAngle radians of it.
 */
function isOutfieldAiShot(player: PlayerState): boolean {
  if (player.role === 'gk') return false;
  const attackGoalX = player.team === TEAM_BLUE ? GOAL.rightX : GOAL.leftX;
  const dx = attackGoalX - player.x;
  const dy = GOAL.centerY - player.y;
  const distToGoal = Math.hypot(dx, dy);
  const angleErr = Math.abs(wrapAngle(player.facing - Math.atan2(dy, dx)));
  return distToGoal <= AI.shootRange && angleErr <= AI.shootMaxAngle;
}

/**
 * Classify a single EVENT_KICK produced during world.step():
 * - Controlled Blue striker (index TEAM.blueStrikerIndex): shot iff input.shootReleased; else pass.
 * - Goalkeeper (role === 'gk'): distribution pass or clearance, never a shot.
 * - Outfield AI: shot iff within AI.shootRange and AI.shootMaxAngle; else pass.
 */
function classifyKick(
  kickerIdx: number,
  kicker: PlayerState,
  input: StepInput | undefined,
): 'shot' | 'pass' | 'gk_distribution' {
  if (kickerIdx === TEAM.blueStrikerIndex) {
    return input?.shootReleased ? 'shot' : 'pass';
  }
  if (kicker.role === 'gk') {
    return 'gk_distribution';
  }
  return isOutfieldAiShot(kicker) ? 'shot' : 'pass';
}

/**
 * Small original fallback driver used only if stageShot('end', world) stops before fulltime
 * (for example on an unusually high-scoring seed whose celebration pauses exceed the staging step cap).
 */
function computeFallbackInput(state: WorldState): StepInput {
  const input: StepInput = {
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
  if (state.phase !== 'play') return input;

  const striker = state.players[TEAM.blueStrikerIndex]!;
  const ball = state.ball;
  if (ball.owner === TEAM.blueStrikerIndex) {
    const dx = GOAL.rightX - striker.x;
    const dy = GOAL.centerY - striker.y;
    const dist = Math.hypot(dx, dy);
    if (dist <= AI.shootRange) {
      input.shootReleased = true;
      input.shootPower = 0.75;
      input.targetX = GOAL.rightX;
      input.targetY = GOAL.centerY;
      return input;
    }
    if (dist > 1) {
      input.mx = dx / dist;
      input.my = dy / dist;
      input.sprint = striker.stamina > 0.25;
    }
    return input;
  }

  const targetX = Math.max(PITCH.left + 20, Math.min(PITCH.right - 20, ball.x));
  const targetY = Math.max(PITCH.top + 20, Math.min(PITCH.bottom - 20, ball.y));
  const dx = targetX - striker.x;
  const dy = targetY - striker.y;
  const dist = Math.hypot(dx, dy);
  if (dist > 4) {
    input.mx = dx / dist;
    input.my = dy / dist;
    input.sprint = dist > 60 && striker.stamina > 0.3;
  }
  return input;
}

/**
 * Run a deterministic full match for `seed` through the game's pure simulation (world.js + shots.js)
 * and collect final score, per-team shots/goals/saves/passes, match duration, and goal timeline.
 */
function simulateMatch(seed: number): MatchSummary {
  const world = createWorld(createRandom(seed)) as MatchWorld;
  const stepDt = CLOCK.fixedDt || 1 / 60;

  let stepsSimulated = 0;
  let totalKicks = 0;
  let totalSaves = 0;
  const blueStats: TeamMatchStats = { goals: 0, shots: 0, passes: 0, saves: 0 };
  const redStats: TeamMatchStats = { goals: 0, shots: 0, passes: 0, saves: 0 };
  const goalEvents: GoalEvent[] = [];

  const resetCounters = (): void => {
    stepsSimulated = 0;
    totalKicks = 0;
    totalSaves = 0;
    blueStats.goals = 0;
    blueStats.shots = 0;
    blueStats.passes = 0;
    blueStats.saves = 0;
    redStats.goals = 0;
    redStats.shots = 0;
    redStats.passes = 0;
    redStats.saves = 0;
    goalEvents.length = 0;
  };

  // Instrument world.step() so stageShot('end', instrumentedWorld) runs the exact same
  // browser-game staging autopilot while we record every shot, pass, save, and goal event.
  const instrumentedWorld: MatchWorld = {
    state: world.state,
    reset() {
      resetCounters();
      world.reset();
    },
    step(dt = stepDt, input?: StepInput) {
      const prevOwner = world.state.ball.owner;
      const prevKicker: PlayerState | null = prevOwner >= 0 ? { ...world.state.players[prevOwner]! } : null;
      const prevScoreBlue = world.state.scoreBlue;
      const prevScoreRed = world.state.scoreRed;

      const events = world.step(dt, input);
      stepsSimulated++;

      if ((events & EVENT_KICK) !== 0 && prevKicker !== null) {
        totalKicks++;
        const kind = classifyKick(prevOwner, prevKicker, input);
        const teamStats = prevKicker.team === TEAM_BLUE ? blueStats : redStats;
        if (kind === 'shot') {
          teamStats.shots++;
        } else if (kind === 'pass') {
          teamStats.passes++;
        }
      }

      if ((events & EVENT_SAVE) !== 0) {
        totalSaves++;
        if (world.state.ball.lastTouch === 0) {
          blueStats.saves++;
        } else if (world.state.ball.lastTouch === 5) {
          redStats.saves++;
        }
      }

      if ((events & EVENT_GOAL) !== 0) {
        const scoringTeam: 'blue' | 'red' = world.state.scoreBlue > prevScoreBlue ? 'blue' : 'red';
        if (scoringTeam === 'blue') blueStats.goals++;
        else if (world.state.scoreRed > prevScoreRed) redStats.goals++;
        goalEvents.push({
          timeSeconds: roundTwo(world.state.time),
          team: scoringTeam,
          scorer: world.state.scorerName,
          scoreBlue: world.state.scoreBlue,
          scoreRed: world.state.scoreRed,
        });
      }

      return events;
    },
  };

  stageShot('end', instrumentedWorld);

  if (world.state.phase !== 'fulltime') {
    const extraCap = Math.round(FALLBACK_MAX_EXTRA_SECONDS / stepDt);
    for (let i = 0; i < extraCap && world.state.phase !== 'fulltime'; i++) {
      instrumentedWorld.step(stepDt, computeFallbackInput(world.state));
    }
  }

  const scoreBlue = world.state.scoreBlue;
  const scoreRed = world.state.scoreRed;
  const result: MatchSummary['result'] =
    scoreBlue > scoreRed ? 'blue_win' : scoreRed > scoreBlue ? 'red_win' : 'draw';

  return {
    game: 'Striker Cup',
    seed,
    matchDurationSeconds: roundTwo(world.state.time),
    phase: world.state.phase,
    stepsSimulated,
    result,
    scoreBlue,
    scoreRed,
    totalGoals: scoreBlue + scoreRed,
    totalShots: blueStats.shots + redStats.shots,
    teams: {
      blue: blueStats,
      red: redStats,
    },
    events: {
      kicks: totalKicks,
      saves: totalSaves,
      goals: goalEvents,
    },
  };
}

function run(): void {
  let options: CliOptions;
  try {
    options = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    if (err instanceof CliError) {
      console.error(err.message);
      process.exitCode = 1;
      return;
    }
    throw err;
  }

  const summary = simulateMatch(options.seed);

  const here = fileURLToPath(new URL('.', import.meta.url));
  const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

  mkdirSync(out, { recursive: true });
  cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
  mkdirSync(join(out, 'screenshots'), { recursive: true });
  if (existsSync(join(here, 'screenshots'))) {
    cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
  }

  // Write the deterministic match summary into the output copy only (never into the repo's game/)
  // before buildDossier runs, so buildDossier incorporates it as a .json source file and the
  // scorer's byte-for-byte rebuild from the output tree matches identically.
  writeFileSync(
    join(out, 'game', 'match-summary.json'),
    `${JSON.stringify(summary, null, 2)}\n`,
    'utf8',
  );

  // The scorer's own caps (reference/gate.json): only text_max_bytes shapes the bytes; the others refuse an entry the
  // scorer would refuse (more than 4 screenshots or one over 256 KiB; more than 993 files in game/ or 48 MiB of game
  // files, in all, or a path under game/ over 1000 bytes: game/ counts beside /output's own 1000-entry cap, its
  // screenshots/ and dossier.json).
  const caps: DossierCaps = {
    text_max_bytes: 163840,
    screenshots: { max: 4, max_bytes: 262144 },
    game_max_files: 993,
    game_max_bytes: 50331648,
    game_path_max_bytes: 1000,
  };
  try {
    writeFileSync(
      join(out, 'dossier.json'),
      buildDossier(out, caps),
    );
  } catch (err) {
    if (!(err instanceof DossierError)) throw err;
    // buildDossier stops at its first refusal; print every one, each path with the cap it is over, and exit 1. The
    // grader keeps a run's output from you, so a local run (above) is where you read this before you submit.
    console.error(refusalReport(out, 'game', caps, err));
    process.exitCode = 1;
  }
}

run();

// ---- dossier refusals: this block is the same in every make.fun game and app kit's main.ts ----

/**
 * Every refusal buildDossier would make of `dir` under `caps`, one line each, where buildDossier itself stops at the
 * first: a cap (`dossier cap:`) with the path over it and what was measured, a count or bytes, or another rule a file
 * breaks (`dossier:`). `root` is the directory the kit hands in, game or app. It reads only directory listings and
 * each screenshot's first 8 bytes.
 */
function dossierRefusals(dir: string, root: 'game' | 'app', caps: DossierCaps): string[] {
  const found: string[] = [];
  const n = (v: number): string => v.toLocaleString('en-US');
  const cap = (k: 'max_files' | 'max_bytes' | 'path_max_bytes'): number | undefined => (caps as unknown as Record<string, number | undefined>)[`${root}_${k}`];
  const isDirectory = (path: string): boolean => {
    try {
      return lstatSync(path).isDirectory();
    } catch {
      return false;
    }
  };
  const listing = (path: string, shown: string) => {
    try {
      return readdirSync(path, { withFileTypes: true });
    } catch {
      found.push(`dossier: ${shown} cannot be read`);
      return [];
    }
  };

  // The tree, walked as buildDossier walks it: every file, directory and link is an entry, and the files' sizes are summed.
  const treeDir = join(dir, root);
  const maxEntries = cap('max_files') ?? Infinity;
  const maxTreeBytes = cap('max_bytes') ?? Infinity;
  const maxPathBytes = cap('path_max_bytes') ?? GAME_PATH_MAX_BYTES;
  if (!isDirectory(treeDir)) found.push(`dossier: ${root}/ is missing or not a directory (it is a directory of static files, its index.html at its root)`);
  else {
    const files: { path: string; bytes: number }[] = [];
    const directories: string[] = [];
    const longPaths: string[] = [];
    // The entries in each directory at the tree's root, at any depth: where a count over the cap comes from.
    const under = new Map<string, number>();
    let entries = 0;
    const stack = [''];
    while (stack.length > 0) {
      const rel = stack.pop()!;
      for (const e of listing(rel === '' ? treeDir : join(treeDir, rel), rel === '' ? `${root}/` : `${root}/${rel}/`)) {
        const path = rel === '' ? e.name : `${rel}/${e.name}`;
        const pathBytes = Buffer.byteLength(path);
        if (pathBytes > maxPathBytes) longPaths.push(`dossier cap: ${root}/${path} is a path of ${n(pathBytes)} bytes (max ${n(maxPathBytes)})`);
        entries++;
        const top = path.split('/')[0]!;
        const st = lstatSync(join(treeDir, path));
        if (st.isDirectory()) {
          directories.push(path);
          stack.push(path);
        } else if (st.isFile()) files.push({ path, bytes: st.size });
        else found.push(`dossier: ${root}/${path} is a symbolic link or special file (${root}/ holds plain files and directories only)`);
        if (rel !== '') under.set(top, (under.get(top) ?? 0) + 1);
      }
    }
    found.push(...longPaths.slice(0, 5));
    if (longPaths.length > 5) found.push(`dossier cap: ... and ${n(longPaths.length - 5)} more paths under ${root}/ over ${n(maxPathBytes)} bytes`);
    if (entries > maxEntries) {
      const most = [...under].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([top, count]) => `${root}/${top}/ (${n(count)})`);
      found.push(`dossier cap: ${root}/ has ${n(entries)} files and directories (max ${n(maxEntries)})${most.length > 0 ? `; the most in ${most.join(', ')}` : ''}`);
    }
    const total = files.reduce((sum, f) => sum + f.bytes, 0);
    if (total > maxTreeBytes) {
      const largest = [...files].sort((a, b) => b.bytes - a.bytes).slice(0, 3).map((f) => `${root}/${f.path} (${n(f.bytes)} bytes)`);
      found.push(`dossier cap: ${root}/'s files come to ${n(total)} bytes (max ${n(maxTreeBytes)}); the largest: ${largest.join(', ')}`);
    }
    const index = files.find((f) => f.path === 'index.html');
    if (directories.includes('index.html')) found.push(`dossier: ${root}/index.html is a directory, not the page`);
    else if (index === undefined) found.push(`dossier: ${root}/index.html is missing (the page a browser opens, at ${root}/'s root)`);
    else if (index.bytes > INDEX_HTML_MAX_BYTES) found.push(`dossier cap: ${root}/index.html is ${n(index.bytes)} bytes (max ${n(INDEX_HTML_MAX_BYTES)})`);
  }

  // screenshots/: its plain files whose names do not start with '.', in name order, as buildDossier reads them.
  const shotsDir = join(dir, 'screenshots');
  const maxShots = Math.min(caps.screenshots?.max ?? DOSSIER_MAX_IMAGES, DOSSIER_MAX_IMAGES);
  const maxShotBytes = Math.min(caps.screenshots?.max_bytes ?? DOSSIER_MAX_BYTES, DOSSIER_MAX_BYTES);
  if (!isDirectory(shotsDir)) found.push('dossier: screenshots/ is missing or not a directory (it holds your PNG or JPEG screenshots, the first by name the cover)');
  else {
    const shots = listing(shotsDir, 'screenshots/')
      .filter((e) => e.isFile() && !e.name.startsWith('.'))
      .map((e) => e.name)
      .sort();
    if (shots.length === 0) found.push('dossier: screenshots/ holds no image (the first by name is the cover)');
    if (shots.length > maxShots) found.push(`dossier cap: screenshots/ has ${n(shots.length)} files (max ${n(maxShots)}): ${shots.join(', ')}`);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const name of shots) {
      const path = join(shotsDir, name);
      if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(name)) found.push(`dossier: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters, not starting with . or -`);
      const bytes = lstatSync(path).size;
      if (bytes > maxShotBytes) found.push(`dossier cap: screenshots/${name} is ${n(bytes)} bytes (max ${n(maxShotBytes)})`);
      const head = Buffer.alloc(8);
      const fd = openSync(path, 'r');
      try {
        readSync(fd, head, 0, 8, 0);
      } finally {
        closeSync(fd);
      }
      if (!head.equals(png) && !(head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff)) {
        found.push(`dossier: screenshots/${name} is neither a PNG nor a JPEG (screenshots/ holds only the images: keep a file such as shots.json beside it)`);
      }
    }
  }
  return found;
}

/** What main.ts prints on stderr when buildDossier refuses: every refusal dossierRefusals finds, then buildDossier's own words. */
function refusalReport(dir: string, root: 'game' | 'app', caps: DossierCaps, err: Error): string {
  let found: string[] = [];
  try {
    found = dossierRefusals(dir, root, caps);
  } catch {
    // A file that went away mid-walk: buildDossier's own words below still name what it refused.
  }
  if (found.length === 0) return `main.ts: no dossier.json written: ${err.message}`;
  return [
    `main.ts: no dossier.json written: buildDossier refuses this entry (${found.length === 1 ? '1 reason' : `${found.length} reasons`}):`,
    ...found.map((line) => `  ${line}`),
    `(buildDossier stopped at the first it met: ${err.message})`,
  ].join('\n');
}
