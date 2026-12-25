// Shared constants, palette, physics tuning, and color-cycle glyphs.
window.PRISM = window.PRISM || {};

window.PRISM.COLORS = [
  {
    id: 'cyan',
    name: 'CYAN',
    hex: '#22f3ff',
    glow: 'rgba(34, 243, 255, 0.65)',
    soft: 'rgba(34, 243, 255, 0.16)',
    core: '#e6fdff',
    glyph: 'diamond',
  },
  {
    id: 'magenta',
    name: 'MAGENTA',
    hex: '#ff3d9a',
    glow: 'rgba(255, 61, 154, 0.65)',
    soft: 'rgba(255, 61, 154, 0.16)',
    core: '#ffe6f2',
    glyph: 'triangle',
  },
  {
    id: 'amber',
    name: 'AMBER',
    hex: '#ffb82e',
    glow: 'rgba(255, 184, 46, 0.65)',
    soft: 'rgba(255, 184, 46, 0.16)',
    core: '#fff5df',
    glyph: 'ring',
  },
];

window.PRISM.CONFIG = {
  // Base virtual arena size (scales crisply to any viewport while keeping fair geometry)
  BASE_ARENA_W: 960,
  BASE_ARENA_H: 600,
  MIN_ARENA_W: 540,
  MIN_ARENA_H: 360,
  SHRINK_STEP_W: 36,
  SHRINK_STEP_H: 22,

  // Player cube/drone
  PLAYER_RADIUS: 14,
  DASH_SPEED: 1180,
  MIN_DRIFT_SPEED: 0,
  AIR_DRAG: 0.992, // gentle glide after long flight so player feels buoyant
  MAX_BOUNCES_BEFORE_STOP: 18,
  MIN_SPEED_TO_SLICE: 180,

 // Feel & Juice
  SLOWMO_SCALE: 0.22,          // 22% speed (~4.5x slower) instead of 0.16 — keeps momentum readable without feeling frozen
  SLOWMO_ENTER_SPEED: 12,      // smoother ease into slow-mo
  SLOWMO_EXIT_SPEED: 10,       // gentler ramp back to full speed so shots don't feel jarring
  SLOWMO_MAX_WINDOW: 3.5,      // slightly more breathing room to line up bank shots
  HITSTOP_KILL: 0.055,         // 55ms freeze frame makes kills feel weightier and easier to track
  HITSTOP_BOSS_HIT: 0.08,
  HITSTOP_BOSS_KILL: 0.22,
  RESTART_DELAY: 0.25,         // matches your comment intent and gives a brief beat to process why you shattered
  WAVE_TRANSITION_DELAY: 0.85, // short breather before the next wave spawns

  // Trajectory preview
  PREVIEW_BOUNCES: 2,
  PREVIEW_MAX_DIST: 1500,

  // Gameplay rules
  COMBO_GRACE_TIME: 4.0,
  WALL_SPIKE_DEPTH: 14,
  LASER_WARN_TIME: 0.72,
  LASER_FIRE_TIME: 1.35,
  LASER_IDLE_TIME: 1.15,
  LASER_HALF_WIDTH: 4.5,

  STORAGE_KEY: 'prism_ricochet_save_v1',
};

// Draw a tiny geometric glyph inside a shape so colors are distinguishable without hue alone
window.PRISM.drawGlyph = function drawGlyph(ctx, glyph, r, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(1.6, r * 0.2);
  ctx.lineJoin = 'round';
  ctx.beginPath();
  if (glyph === 'diamond') {
    ctx.moveTo(0, -r * 0.62);
    ctx.lineTo(r * 0.62, 0);
    ctx.lineTo(0, r * 0.62);
    ctx.lineTo(-r * 0.62, 0);
    ctx.closePath();
    ctx.stroke();
  } else if (glyph === 'triangle') {
    ctx.moveTo(0, -r * 0.62);
    ctx.lineTo(r * 0.58, r * 0.44);
    ctx.lineTo(-r * 0.58, r * 0.44);
    ctx.closePath();
    ctx.stroke();
  } else if (glyph === 'ring') {
    ctx.arc(0, 0, r * 0.46, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
};
