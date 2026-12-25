// Core simulation, physics, slow-mo aiming, collision, and Canvas 2D renderer.
window.PRISM = window.PRISM || {};

(function () {
  const { COLORS, CONFIG, drawGlyph, Waves, ParticleSystem, SoundEngine } = window.PRISM;

  function clamp(v, min, max) {
    return v < min ? min : v > max ? max : v;
  }

  function distToSegment(px, py, ax, ay, bx, by) {
    const abx = bx - ax;
    const aby = by - ay;
    const lenSq = abx * abx + aby * aby;
    if (lenSq < 1e-6) return Math.hypot(px - ax, py - ay);
    const t = clamp(((px - ax) * abx + (py - ay) * aby) / lenSq, 0, 1);
    return Math.hypot(px - (ax + abx * t), py - (ay + aby * t));
  }

  // Exact ray vs axis-aligned inner rectangle ([-hw, hw] x [-hh, hh])
  function intersectRayRect(ox, oy, dx, dy, hw, hh) {
    let bestT = Infinity;
    let nx = 0;
    let ny = 0;

    if (dx > 1e-6) {
      const t = (hw - ox) / dx;
      if (t > 1e-3 && t < bestT) { bestT = t; nx = -1; ny = 0; }
    } else if (dx < -1e-6) {
      const t = (-hw - ox) / dx;
      if (t > 1e-3 && t < bestT) { bestT = t; nx = 1; ny = 0; }
    }
    if (dy > 1e-6) {
      const t = (hh - oy) / dy;
      if (t > 1e-3 && t < bestT) { bestT = t; nx = 0; ny = -1; }
    } else if (dy < -1e-6) {
      const t = (-hh - oy) / dy;
      if (t > 1e-3 && t < bestT) { bestT = t; nx = 0; ny = 1; }
    }

    if (!isFinite(bestT)) return null;
    return { t: bestT, x: ox + dx * bestT, y: oy + dy * bestT, nx, ny };
  }

  function intersectRayCircle(ox, oy, dx, dy, cx, cy, r) {
    const fx = ox - cx;
    const fy = oy - cy;
    const b = 2 * (fx * dx + fy * dy);
    const c = fx * fx + fy * fy - r * r;
    const disc = b * b - 4 * c;
    if (disc < 0) return null;
    const sq = Math.sqrt(disc);
    const t = (-b - sq) * 0.5;
    if (t <= 1e-3) return null;
    const hx = ox + dx * t;
    const hy = oy + dy * t;
    const nx = (hx - cx) / r;
    const ny = (hy - cy) / r;
    return { t, x: hx, y: hy, nx, ny, isCircle: true };
  }

  class PrismGame {
    constructor(canvas, uiCallbacks) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.ui = uiCallbacks || {};
      this.sound = new SoundEngine();
      this.particles = new ParticleSystem();

      // View metrics
      this.viewW = 1280;
      this.viewH = 720;
      this.dpr = 1;
      this.scale = 1;
      this.offsetX = 640;
      this.offsetY = 360;

      // Settings (persisted)
      this.aimMode = 'direct'; // 'direct' | 'slingshot'
      this.colorMatch = true;
      this.bestScore = 0;
      this.bestWave = 1;
      this.loadSave();

      // Game state
      this.mode = 'title'; // 'title' | 'playing' | 'paused'
      this.wave = 1;
      this.score = 0;
      this.waveStartScore = 0;
      this.combo = 0;
      this.comboTimer = 0;
      this.activeColorCount = 1;
      this.hasDashedOnce = false;

      // Arena bounds (animated shrinking between waves)
      this.arenaW = CONFIG.BASE_ARENA_W;
      this.arenaH = CONFIG.BASE_ARENA_H;
      this.targetArenaW = CONFIG.BASE_ARENA_W;
      this.targetArenaH = CONFIG.BASE_ARENA_H;
      this.shrinkFlash = 0;

      // Entities
      this.player = this.createPlayer(0, 120);
      this.targets = [];
      this.spikes = [];
      this.lasers = [];
      this.projectiles = [];
      this.boss = null;
      this.trail = [];

      // Timing & Juice
      this.hitstop = 0;
      this.timeScale = 1;
      this.slowMoAmount = 0;
      this.slowMoStamina = CONFIG.SLOWMO_MAX_WINDOW;
      this.restartTimer = 0;
      this.waveClearTimer = 0;
      this.bannerTimer = 0;
      this.bannerText = '';
      this.shakeMag = 0;
      this.shakeX = 0;
      this.shakeY = 0;
      this.flashAlpha = 0;
      this.flashColor = '#ffffff';
      this.globalTime = 0;
      this.lastFrameTime = 0;
      this.rafId = 0;
      this.isWaveShrinking = false;

      // Input state
      this.pointerDown = false;
      this.pointerScreenX = 640;
      this.pointerScreenY = 360;
      this.pointerWorldX = 0;
      this.pointerWorldY = 0;
      this.dragStartWorldX = 0;
      this.dragStartWorldY = 0;
      this.aimDirX = 0;
      this.aimDirY = -1;
      this.aimValid = false;
      this.aiming = false;
      this.aimStartTime = 0;

      // Attract-mode autonomous demo timer
      this.demoTimer = 0.8;

      this.setupWave(1, true);
      this.mode = 'title';
      this.resize();
      this.syncUI();
    }

    createPlayer(x, y) {
      return {
        x,
        y,
        vx: 0,
        vy: 0,
        r: CONFIG.PLAYER_RADIUS,
        angle: -Math.PI / 2,
        colorIndex: 0,
        dashReady: true,
        alive: true,
        bouncesThisDash: 0,
        totalBounces: 0,
        killsThisDash: 0,
        squash: 0, // >0 stretches along velocity
        squashAngle: 0,
        colorFlash: 0,
        invuln: 0.3,
        mismatchCooldown: 0,
      };
    }

    loadSave() {
      try {
        const raw = localStorage.getItem(CONFIG.STORAGE_KEY);
        if (!raw) return;
        const data = JSON.parse(raw);
        if (typeof data.bestScore === 'number') this.bestScore = data.bestScore;
        if (typeof data.bestWave === 'number') this.bestWave = data.bestWave;
        if (data.aimMode === 'direct' || data.aimMode === 'slingshot') this.aimMode = data.aimMode;
        if (typeof data.colorMatch === 'boolean') this.colorMatch = data.colorMatch;
        if (typeof data.muted === 'boolean') this.sound.setMuted(data.muted);
      } catch (e) {
        // ignore storage errors
      }
    }

    save() {
      try {
        localStorage.setItem(
          CONFIG.STORAGE_KEY,
          JSON.stringify({
            bestScore: this.bestScore,
            bestWave: this.bestWave,
            aimMode: this.aimMode,
            colorMatch: this.colorMatch,
            muted: this.sound.muted,
          })
        );
      } catch (e) {
        // ignore
      }
    }

    resize() {
      const rect = this.canvas.parentElement
        ? this.canvas.parentElement.getBoundingClientRect()
        : { width: window.innerWidth, height: window.innerHeight };
      this.viewW = Math.max(320, rect.width);
      this.viewH = Math.max(240, rect.height);
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = Math.round(this.viewW * this.dpr);
      this.canvas.height = Math.round(this.viewH * this.dpr);

      const padX = this.viewW < 640 ? 24 : 76;
      const padY = this.viewW < 640 ? 84 : 112;
      const maxFitW = CONFIG.BASE_ARENA_W;
      const maxFitH = CONFIG.BASE_ARENA_H;
      this.scale = Math.min((this.viewW - padX) / maxFitW, (this.viewH - padY) / maxFitH);
      this.scale = clamp(this.scale, 0.32, 1.32);
      this.offsetX = this.viewW / 2;
      this.offsetY = this.viewH / 2 + 10;
      this.updatePointerWorld();
    }

    screenToWorld(sx, sy) {
      return {
        x: (sx - this.offsetX) / this.scale,
        y: (sy - this.offsetY) / this.scale,
      };
    }

    updatePointerWorld() {
      const w = this.screenToWorld(this.pointerScreenX, this.pointerScreenY);
      this.pointerWorldX = w.x;
      this.pointerWorldY = w.y;
    }

    startLoop() {
      this.lastFrameTime = performance.now();
      const tick = (now) => {
        const rawDt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
        this.lastFrameTime = now;
        this.update(rawDt);
        this.render();
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    }

    // --- Public Controls ---

    startGame(startWave = 1) {
      this.sound.init();
      this.mode = 'playing';
      this.wave = startWave;
      this.score = 0;
      this.waveStartScore = 0;
      this.combo = 0;
      this.comboTimer = 0;
      this.hasDashedOnce = false;
      this.setupWave(startWave, true);
      this.syncUI();
    }

    togglePause() {
      if (this.mode === 'playing') {
        this.mode = 'paused';
        this.pointerDown = false;
        this.aiming = false;
        this.sound.setSlowMo(0);
        this.syncUI();
      } else if (this.mode === 'paused') {
        this.mode = 'playing';
        this.lastFrameTime = performance.now();
        this.syncUI();
      }
    }

    restartWave() {
      this.sound.init();
      this.mode = 'playing';
      this.combo = 0;
      this.comboTimer = 0;
      this.score = this.waveStartScore;
      this.setupWave(this.wave, true);
      this.syncUI();
    }

    returnToTitle() {
      this.mode = 'title';
      this.pointerDown = false;
      this.aiming = false;
      this.sound.setSlowMo(0);
      this.setupWave(1, true);
      this.syncUI();
    }

    toggleMute() {
      this.sound.init();
      this.sound.setMuted(!this.sound.muted);
      this.save();
      this.syncUI();
    }

    toggleAimMode() {
      this.aimMode = this.aimMode === 'direct' ? 'slingshot' : 'direct';
      this.save();
      this.syncUI();
    }

    toggleColorMatch() {
      this.colorMatch = !this.colorMatch;
      this.save();
      if (this.mode === 'playing' || this.mode === 'paused') {
        this.setupWave(this.wave, true);
      } else {
        this.setupWave(1, true);
      }
      this.syncUI();
    }

    // --- Pointer Input ---

    onPointerDown(sx, sy) {
      this.sound.init();
      this.pointerScreenX = sx;
      this.pointerScreenY = sy;
      this.updatePointerWorld();
      if (this.mode !== 'playing') return;
      if (!this.player.alive || this.waveClearTimer > 0) return;

      this.pointerDown = true;
      this.dragStartWorldX = this.pointerWorldX;
      this.dragStartWorldY = this.pointerWorldY;

      if (this.player.dashReady) {
        this.aiming = true;
        this.aimStartTime = this.globalTime;
        this.computeAimVector();
        this.sound.playAimEnter();
      }
    }

    onPointerMove(sx, sy) {
      this.pointerScreenX = sx;
      this.pointerScreenY = sy;
      this.updatePointerWorld();
      if (this.aiming) {
        this.computeAimVector();
      }
    }

    onPointerUp() {
      if (this.mode !== 'playing') {
        this.pointerDown = false;
        this.aiming = false;
        return;
      }
      if (this.aiming && this.player.alive && this.player.dashReady && this.waveClearTimer <= 0) {
        this.computeAimVector();
        if (this.aimValid) {
          this.launchPlayer(this.aimDirX, this.aimDirY);
        }
      }
      this.pointerDown = false;
      this.aiming = false;
    }

    computeAimVector() {
      let dx = 0;
      let dy = 0;
      if (this.aimMode === 'slingshot') {
        dx = this.dragStartWorldX - this.pointerWorldX;
        dy = this.dragStartWorldY - this.pointerWorldY;
        // If user just clicked/tapped without dragging far, fall back to dashing straight toward cursor!
        if (Math.hypot(dx, dy) < 18) {
          dx = this.pointerWorldX - this.player.x;
          dy = this.pointerWorldY - this.player.y;
        }
      } else {
        dx = this.pointerWorldX - this.player.x;
        dy = this.pointerWorldY - this.player.y;
      }
      const mag = Math.hypot(dx, dy);
      if (mag > 4) {
        this.aimDirX = dx / mag;
        this.aimDirY = dy / mag;
        this.aimValid = true;
      } else {
        this.aimValid = false;
      }
    }

    // --- Wave Setup ---

    setupWave(waveNum, snapArena = false) {
      const def = Waves.buildWave(waveNum, this.colorMatch);
      const prevW = this.targetArenaW;
      this.wave = waveNum;
      this.waveStartScore = this.score;
      this.activeColorCount = def.colorCount;
      this.targetArenaW = def.arena.w;
      this.targetArenaH = def.arena.h;

      if (snapArena) {
        this.arenaW = def.arena.w;
        this.arenaH = def.arena.h;
        this.isWaveShrinking = false;
      } else if (def.arena.w < prevW - 1) {
        this.isWaveShrinking = true;
        this.shrinkFlash = 1.0;
        this.sound.playShrink();
      } else {
        this.isWaveShrinking = false;
      }

      this.targets = def.targets;
      this.spikes = def.spikes;
      this.lasers = def.lasers;
      this.boss = def.boss;
      this.projectiles = [];
      this.trail = [];
      this.particles.clearCombat();

      this.player = this.createPlayer(def.playerSpawn.x, def.playerSpawn.y);
      this.player.invuln = 0.35;
      this.slowMoStamina = CONFIG.SLOWMO_MAX_WINDOW;
      this.restartTimer = 0;
      this.waveClearTimer = 0;
      this.hitstop = 0;
      this.aiming = false;
      this.pointerDown = false;
      this.sound.setSlowMo(0);

      // Gentle entrance shockwave around spawn
      this.particles.spawnRing(this.player.x, this.player.y, 64, COLORS[0].hex, 0.32, 2.4);

      this.showBanner(def.banner, def.isBoss ? 2.1 : 1.5);

      if (this.mode === 'playing' && this.wave > this.bestWave) {
        this.bestWave = this.wave;
        this.save();
      }
      this.syncUI();
    }

    showBanner(text, duration = 1.4) {
      this.bannerText = text;
      this.bannerTimer = duration;
      if (this.ui.onBanner) this.ui.onBanner(text, duration);
    }

    // --- Core Simulation ---

    launchPlayer(dx, dy) {
      const p = this.player;
      p.vx = dx * CONFIG.DASH_SPEED;
      p.vy = dy * CONFIG.DASH_SPEED;
      p.angle = Math.atan2(dy, dx);
      p.dashReady = false;
      p.bouncesThisDash = 0;
      p.killsThisDash = 0;
      p.squash = 0.55;
      p.squashAngle = p.angle;
      this.hasDashedOnce = true;

      // Punchy launch burst & micro-kick
      const col = COLORS[p.colorIndex];
      this.particles.spawnBurst(p.x - dx * 8, p.y - dy * 8, col.hex, 12, -dx, -dy, 360, 0.9);
      this.particles.spawnRing(p.x, p.y, 44, col.hex, 0.22, 2.2);
      this.addShake(4.2);
      this.sound.playDash(this.combo);
      this.syncUI();
    }

    addShake(amount) {
      this.shakeMag = Math.min(20, Math.max(this.shakeMag, amount));
    }

    triggerFlash(color, alpha) {
      this.flashColor = color;
      this.flashAlpha = Math.max(this.flashAlpha, alpha);
    }

    triggerShatter(reason = '') {
      if (!this.player.alive) return;
      const p = this.player;
      p.alive = false;
      this.aiming = false;
      this.pointerDown = false;
      this.sound.setSlowMo(0);
      this.sound.playShatter();

      const col = COLORS[p.colorIndex];
      this.particles.spawnBurst(p.x, p.y, col.hex, 26, p.vx * 0.2, p.vy * 0.2, 540, Math.PI);
      this.particles.spawnBurst(p.x, p.y, '#ff3b5c', 16, 0, 0, 420, Math.PI);
      this.particles.spawnRing(p.x, p.y, 110, '#ff3b5c', 0.26, 4);
      this.triggerFlash('#ff3b5c', 0.26);
      this.addShake(14);
      this.combo = 0;
      this.comboTimer = 0;

      // Exact 0.2-second instant restart!
      this.restartTimer = CONFIG.RESTART_DELAY;
      this.syncUI();
    }

    addScore(points, x, y, color, label) {
      this.score += points;
      if (this.mode === 'playing' && this.score > this.bestScore) {
        this.bestScore = this.score;
        this.save();
      }
      if (label) {
        this.particles.spawnPopup(x, y, label, color, this.combo >= 4 ? 1.25 : 1.0);
      }
      this.syncUI();
    }

    update(rawDt) {
      if (this.mode === 'paused') return;

      this.globalTime += rawDt;

      // Screen shake decay (always runs in real time so hit-stop feels crunchy!)
      if (this.shakeMag > 0.1) {
        this.shakeX = (Math.random() - 0.5) * 2 * this.shakeMag;
        this.shakeY = (Math.random() - 0.5) * 2 * this.shakeMag;
        this.shakeMag *= Math.pow(0.0018, rawDt);
      } else {
        this.shakeMag = 0;
        this.shakeX = 0;
        this.shakeY = 0;
      }

      if (this.flashAlpha > 0) {
        this.flashAlpha = Math.max(0, this.flashAlpha - rawDt * 1.9);
      }
      if (this.shrinkFlash > 0) {
        this.shrinkFlash = Math.max(0, this.shrinkFlash - rawDt * 1.5);
      }
      if (this.bannerTimer > 0) {
        this.bannerTimer = Math.max(0, this.bannerTimer - rawDt);
        if (this.bannerTimer === 0 && this.ui.onBanner) {
          this.ui.onBanner('', 0);
        }
      }

      // Smooth arena wall shrinking/expansion
      const lerpAmt = 1 - Math.pow(0.008, rawDt);
      this.arenaW += (this.targetArenaW - this.arenaW) * lerpAmt;
      this.arenaH += (this.targetArenaH - this.arenaH) * lerpAmt;

      // 0.2s shatter restart timer
      if (this.restartTimer > 0) {
        this.particles.update(rawDt, rawDt);
        this.restartTimer -= rawDt;
        if (this.restartTimer <= 0) {
          this.restartTimer = 0;
          if (this.mode === 'playing') {
            this.score = this.waveStartScore;
            this.setupWave(this.wave, true);
          } else {
            this.setupWave(1, true);
          }
        }
        return;
      }

      // 40ms micro hit-stop freeze!
      if (this.hitstop > 0) {
        this.hitstop = Math.max(0, this.hitstop - rawDt);
        return;
      }

      // Aiming slow-motion window
      let wantsSlowMo = false;
      if (this.mode === 'playing' && this.aiming && this.player.dashReady && this.player.alive && this.waveClearTimer <= 0) {
        this.computeAimVector();
        if (this.slowMoStamina > 0) {
          wantsSlowMo = true;
          this.slowMoStamina = Math.max(0, this.slowMoStamina - rawDt);
        }
      } else if (this.player.dashReady) {
        this.slowMoStamina = Math.min(CONFIG.SLOWMO_MAX_WINDOW, this.slowMoStamina + rawDt * 1.35);
      }

      const targetScale = wantsSlowMo ? CONFIG.SLOWMO_SCALE : 0.25;
      const blendRate = wantsSlowMo ? CONFIG.SLOWMO_ENTER_SPEED : CONFIG.SLOWMO_EXIT_SPEED;
      this.timeScale += (targetScale - this.timeScale) * Math.min(1, rawDt * blendRate);
      this.slowMoAmount = clamp((1 - this.timeScale) / (1 - CONFIG.SLOWMO_SCALE), 0, 1);
      this.sound.setSlowMo(this.slowMoAmount);

      const dt = rawDt * this.timeScale;

      // Title screen live attract mode
      if (this.mode === 'title') {
        this.updateAttractAI(rawDt);
      }

      // Combo decay timer
      if (this.combo > 0 && this.waveClearTimer <= 0) {
        this.comboTimer -= dt;
        if (this.comboTimer <= 0) {
          this.combo = 0;
          this.syncUI();
        }
      }

      // Wave clear transition
      if (this.waveClearTimer > 0) {
        this.waveClearTimer -= rawDt;
        this.particles.update(rawDt, rawDt);
        if (this.waveClearTimer <= 0) {
          this.waveClearTimer = 0;
          if (this.mode === 'playing') {
            this.setupWave(this.wave + 1, false);
          } else {
            this.setupWave(1, true);
          }
        }
        return;
      }

      // Update world entities & physics
      this.updateTargets(dt);
      this.updateLasers(dt);
      this.updateBoss(dt);
      this.updateProjectiles(dt);
      this.updatePlayer(dt, rawDt);
      this.particles.update(dt, rawDt);

      // Update fading trail
      for (let i = this.trail.length - 1; i >= 0; i--) {
        this.trail[i].life += dt * 1.15 + rawDt * 0.35;
        if (this.trail[i].life >= this.trail[i].maxLife) {
          this.trail.splice(i, 1);
        }
      }

      // Keep aiming vector crisp as moving player/targets shift
      if (this.aiming) {
        this.computeAimVector();
      }
    }

    updateAttractAI(rawDt) {
      this.demoTimer -= rawDt;
      if (this.demoTimer > 0 || !this.player.dashReady) return;
      // Pick closest matching target in the demo arena and slice it!
      let best = null;
      let bestD = Infinity;
      for (let i = 0; i < this.targets.length; i++) {
        const t = this.targets[i];
        const d = Math.hypot(t.x - this.player.x, t.y - this.player.y);
        if (d < bestD) {
          bestD = d;
          best = t;
        }
      }
      if (best) {
        const dx = best.x - this.player.x;
        const dy = best.y - this.player.y;
        const m = Math.hypot(dx, dy) || 1;
        this.launchPlayer(dx / m, dy / m);
      }
      this.demoTimer = 0.65;
    }

    updateTargets(dt) {
      for (let i = 0; i < this.targets.length; i++) {
        const t = this.targets[i];
        t.rot += t.vrot * dt;
        t.pulse += dt * 3.2;
        if (t.orbitR > 0) {
          t.orbitPhase += t.orbitSpeed * dt;
          t.x = t.baseX + Math.cos(t.orbitPhase) * t.orbitR;
          t.y = t.baseY + Math.sin(t.orbitPhase) * t.orbitR * 0.7;
        }
        // Turret shooting
        if (t.shooter && this.mode === 'playing' && this.player.alive) {
          t.shootTimer -= dt;
          if (t.shootTimer <= 0) {
            t.shootTimer = t.shootInterval;
            const dx = this.player.x - t.x;
            const dy = this.player.y - t.y;
            const m = Math.hypot(dx, dy) || 1;
            const spd = 250 + Math.min(this.wave, 20) * 6;
            this.projectiles.push({
              x: t.x + (dx / m) * (t.r + 6),
              y: t.y + (dy / m) * (t.r + 6),
              vx: (dx / m) * spd,
              vy: (dy / m) * spd,
              r: 6.5,
              life: 0,
              maxLife: 4.5,
            });
            this.particles.spawnBurst(t.x + (dx / m) * t.r, t.y + (dy / m) * t.r, '#ff3b5c', 5, dx / m, dy / m, 180, 0.7);
          }
        }
      }
    }

    updateLasers(dt) {
      const hw = this.arenaW / 2;
      const hh = this.arenaH / 2;
      for (let i = 0; i < this.lasers.length; i++) {
        const l = this.lasers[i];
        l.timer += dt;
        if (l.state === 'idle' && l.timer >= l.idleTime) {
          l.state = 'warn';
          l.timer = 0;
        } else if (l.state === 'warn' && l.timer >= l.warnTime) {
          l.state = 'fire';
          l.timer = 0;
          this.addShake(2.2);
        } else if (l.state === 'fire' && l.timer >= l.fireTime) {
          l.state = 'idle';
          l.timer = 0;
        }

        if (l.rotating) {
          l.angle += l.angSpeed * dt;
          const dx = Math.cos(l.angle);
          const dy = Math.sin(l.angle);
          const h1 = intersectRayRect(l.cx, l.cy, dx, dy, hw - 4, hh - 4);
          const h2 = intersectRayRect(l.cx, l.cy, -dx, -dy, hw - 4, hh - 4);
          if (h1 && h2) {
            l.ax = h2.x;
            l.ay = h2.y;
            l.bx = h1.x;
            l.by = h1.y;
          }
        }
      }
    }

    updateBoss(dt) {
      const b = this.boss;
      if (!b || b.dead) return;
      b.angle += b.angSpeed * dt;
      if (b.hitFlash > 0) b.hitFlash = Math.max(0, b.hitFlash - dt * 4);
      if (b.intro > 0) b.intro = Math.max(0, b.intro - dt * 2.5);

      for (let i = 0; i < b.weakPoints.length; i++) {
        const wp = b.weakPoints[i];
        wp.pulse += dt * 4;
        if (wp.hitFlash > 0) wp.hitFlash = Math.max(0, wp.hitFlash - dt * 4);
      }

      // Boss fires slow spiral projectiles to keep the player moving!
      if (this.mode === 'playing' && this.player.alive) {
        b.fireTimer -= dt;
        if (b.fireTimer <= 0) {
          b.fireTimer = b.fireInterval;
          const shots = b.tier === 1 ? 3 : 4;
          const base = b.angle + Math.PI / b.sides;
          const spd = 215 + b.tier * 22;
          for (let i = 0; i < shots; i++) {
            const a = base + (i / shots) * Math.PI * 2;
            this.projectiles.push({
              x: b.x + Math.cos(a) * (b.radius + 10),
              y: b.y + Math.sin(a) * (b.radius + 10),
              vx: Math.cos(a) * spd,
              vy: Math.sin(a) * spd,
              r: 7,
              life: 0,
              maxLife: 5.0,
            });
          }
          this.particles.spawnRing(b.x, b.y, b.radius + 36, '#ff3b5c', 0.28, 2.5);
        }
      }
    }

    updateProjectiles(dt) {
      const hw = this.arenaW / 2;
      const hh = this.arenaH / 2;
      for (let i = this.projectiles.length - 1; i >= 0; i--) {
        const pr = this.projectiles[i];
        pr.life += dt;
        pr.x += pr.vx * dt;
        pr.y += pr.vy * dt;
        if (
          pr.life >= pr.maxLife ||
          Math.abs(pr.x) > hw + 20 ||
          Math.abs(pr.y) > hh + 20
        ) {
          this.particles.spawnBurst(clamp(pr.x, -hw, hw), clamp(pr.y, -hh, hh), '#ff3b5c', 4, -pr.vx, -pr.vy, 120, 1.0);
          this.projectiles.splice(i, 1);
          continue;
        }

        if (
          this.mode === 'playing' &&
          this.player.alive &&
          this.player.invuln <= 0 &&
          Math.hypot(this.player.x - pr.x, this.player.y - pr.y) < this.player.r + pr.r - 3
        ) {
          this.triggerShatter('projectile');
          return;
        }
      }
    }

    updatePlayer(dt, rawDt) {
      const p = this.player;
      if (!p.alive) return;

      if (p.invuln > 0) p.invuln = Math.max(0, p.invuln - rawDt);
      if (p.colorFlash > 0) p.colorFlash = Math.max(0, p.colorFlash - rawDt * 4.5);
      if (p.mismatchCooldown > 0) p.mismatchCooldown = Math.max(0, p.mismatchCooldown - dt);
      p.squash *= Math.pow(0.002, rawDt);

      const speed = Math.hypot(p.vx, p.vy);
      if (speed > 20) {
        p.angle = Math.atan2(p.vy, p.vx);
      }

      // Sub-step swept movement so high-speed dashes NEVER tunnel through walls or targets
      const maxMove = speed * dt;
      const steps = Math.max(1, Math.ceil(maxMove / 8));
      const subDt = dt / steps;
      const hw = this.arenaW / 2 - p.r;
      const hh = this.arenaH / 2 - p.r;

      for (let s = 0; s < steps; s++) {
        p.x += p.vx * subDt;
        p.y += p.vy * subDt;

        // Trail point per substep when moving fast
        if (speed > 140 && s % 2 === 0) {
          this.trail.push({
            x: p.x,
            y: p.y,
            color: COLORS[p.colorIndex].hex,
            life: 0,
            maxLife: 0.28,
            r: p.r * 0.85,
          });
        }

        // Wall collision & ricochet (plus Color-Matched Ricochet color shift!)
        let bounced = false;
        let bnx = 0;
        let bny = 0;
        if (p.x > hw) {
          p.x = hw;
          p.vx = -Math.abs(p.vx);
          bnx = -1;
          bounced = true;
        } else if (p.x < -hw) {
          p.x = -hw;
          p.vx = Math.abs(p.vx);
          bnx = 1;
          bounced = true;
        }
        if (p.y > hh) {
          p.y = hh;
          p.vy = -Math.abs(p.vy);
          bny = -1;
          bounced = true;
        } else if (p.y < -hh) {
          p.y = -hh;
          p.vy = Math.abs(p.vy);
          bny = 1;
          bounced = true;
        }

        if (bounced) {
          p.bouncesThisDash += 1;
          p.totalBounces += 1;
          p.squash = 0.42;
          p.squashAngle = Math.atan2(bny, bnx) + Math.PI / 2;

          // Color-Matched Ricochet twist: bounce shifts color!
          if (this.activeColorCount > 1) {
            p.colorIndex = (p.colorIndex + 1) % this.activeColorCount;
            p.colorFlash = 1.0;
          }

          const col = COLORS[p.colorIndex];
          this.particles.spawnBounceSparks(
            p.x - bnx * p.r,
            p.y - bny * p.r,
            bnx,
            bny,
            col.hex
          );
          this.addShake(Math.min(5.5, 2.2 + speed * 0.002));
          this.sound.playBounce(p.colorIndex, p.bouncesThisDash);

          // Check wall spikes right where we hit!
          if (this.mode === 'playing' && p.invuln <= 0 && this.checkSpikeHit(p)) {
            this.triggerShatter('spike');
            return;
          }

          // Re-arm dash on bounce if player didn't hit a target after a couple bounces so they never feel stuck!
          if (!p.dashReady && p.bouncesThisDash >= 2) {
            p.dashReady = true;
          }
          this.syncUI();
        }

        // Also check spike proximity even grazing along walls
        if (this.mode === 'playing' && p.invuln <= 0 && this.checkSpikeHit(p)) {
          this.triggerShatter('spike');
          return;
        }

        // Check active laser collision
        if (this.mode === 'playing' && p.invuln <= 0 && this.checkLaserHit(p)) {
          this.triggerShatter('laser');
          return;
        }

        // Check target slicing / mismatch bounce
        if (this.checkTargetsCollision(p)) {
          // Killed a target — keep going seamlessly with dash instantly reset!
          if (this.targets.length === 0 && !this.boss) {
            this.onWaveCleared();
            return;
          }
        }

        // Check Boss weak points & armored core
        if (this.boss && !this.boss.dead) {
          this.checkBossCollision(p);
          if (this.boss.dead) return;
        }
      }

      // Gentle buoyant drag so a missed shot stays alive & crisp without flying forever at warp speed
      const dragPow = Math.pow(CONFIG.AIR_DRAG, dt * 60);
      p.vx *= dragPow;
      p.vy *= dragPow;

      if (!p.dashReady && Math.hypot(p.vx, p.vy) < 420) {
        p.dashReady = true;
      }

      // If player is holding pointer down right after dash recharged in mid-air, smoothly enter next slow-mo aim!
      if (this.mode === 'playing' && this.pointerDown && p.dashReady && !this.aiming && this.waveClearTimer <= 0) {
        this.aiming = true;
        this.computeAimVector();
        this.sound.playAimEnter();
      }
    }

    getSpikeRect(sp) {
      const hw = this.arenaW / 2;
      const hh = this.arenaH / 2;
      const depth = CONFIG.WALL_SPIKE_DEPTH;
      if (sp.wall === 'top') {
        const x1 = -hw + sp.startRatio * this.arenaW;
        const x2 = x1 + sp.lengthRatio * this.arenaW;
        return { x1, y1: -hh, x2, y2: -hh + depth, dir: 'down' };
      }
      if (sp.wall === 'bottom') {
        const x1 = -hw + sp.startRatio * this.arenaW;
        const x2 = x1 + sp.lengthRatio * this.arenaW;
        return { x1, y1: hh - depth, x2, y2: hh, dir: 'up' };
      }
      if (sp.wall === 'left') {
        const y1 = -hh + sp.startRatio * this.arenaH;
        const y2 = y1 + sp.lengthRatio * this.arenaH;
        return { x1: -hw, y1, x2: -hw + depth, y2, dir: 'right' };
      }
      const y1 = -hh + sp.startRatio * this.arenaH;
      const y2 = y1 + sp.lengthRatio * this.arenaH;
      return { x1: hw - depth, y1, x2: hw, y2, dir: 'left' };
    }

    checkSpikeHit(p) {
      const forgive = 4; // fair hitbox
      for (let i = 0; i < this.spikes.length; i++) {
        const r = this.getSpikeRect(this.spikes[i]);
        const cx = clamp(p.x, r.x1 + forgive, r.x2 - forgive);
        const cy = clamp(p.y, r.y1 + forgive, r.y2 - forgive);
        if (Math.hypot(p.x - cx, p.y - cy) < p.r - 3) {
          return true;
        }
      }
      return false;
    }

    checkLaserHit(p) {
      for (let i = 0; i < this.lasers.length; i++) {
        const l = this.lasers[i];
        if (l.state !== 'fire') continue;
        const d = distToSegment(p.x, p.y, l.ax, l.ay, l.bx, l.by);
        if (d < p.r + CONFIG.LASER_HALF_WIDTH - 2) {
          return true;
        }
      }
      return false;
    }

    checkTargetsCollision(p) {
      let killedAny = false;
      for (let i = this.targets.length - 1; i >= 0; i--) {
        const t = this.targets[i];
        const dx = t.x - p.x;
        const dy = t.y - p.y;
        const d = Math.hypot(dx, dy);
        if (d > p.r + t.r + 3) continue;

        const matches = !this.colorMatch || this.activeColorCount <= 1 || t.colorIndex === p.colorIndex;
        if (matches) {
          // SLICE & RESET!
          this.targets.splice(i, 1);
          p.dashReady = true;
          p.killsThisDash += 1;
          this.slowMoStamina = CONFIG.SLOWMO_MAX_WINDOW;
          this.combo += 1;
          this.comboTimer = CONFIG.COMBO_GRACE_TIME;

          const isBank = p.bouncesThisDash > 0;
          const pts = Math.round(100 * this.combo * (isBank ? 1.5 : 1));
          const col = COLORS[t.colorIndex];
          const label = isBank && this.combo >= 2
            ? `BANK ×${this.combo}`
            : isBank
              ? 'BANK!'
              : this.combo >= 2
                ? `×${this.combo}`
                : `+${pts}`;

          this.particles.spawnDirectionalKill(t.x, t.y, p.vx, p.vy, col.hex, isBank || this.combo >= 4);
          this.triggerFlash(col.hex, isBank ? 0.14 : 0.08);
          this.addShake(Math.min(11, 5 + this.combo * 0.8));
          this.hitstop = CONFIG.HITSTOP_KILL; // 40ms micro hit-stop!
          this.sound.playKill(this.combo, isBank);
          this.addScore(pts, t.x, t.y - 10, col.hex, label);
          killedAny = true;
        } else if (p.mismatchCooldown <= 0) {
          // Wrong color! Bounce off cleanly with dull clang — spatial puzzle feedback!
          const nx = d > 1e-4 ? -dx / d : 0;
          const ny = d > 1e-4 ? -dy / d : -1;
          const dot = p.vx * nx + p.vy * ny;
          if (dot < 0) {
            p.vx -= 2 * dot * nx;
            p.vy -= 2 * dot * ny;
          }
          const push = p.r + t.r + 4 - d;
          p.x += nx * push;
          p.y += ny * push;
          p.mismatchCooldown = 0.08;
          p.dashReady = true;
          this.particles.spawnBounceSparks(t.x - nx * t.r, t.y - ny * t.r, nx, ny, '#8fa3bf');
          this.particles.spawnPopup(t.x, t.y - t.r - 12, 'BOUNCE!', COLORS[t.colorIndex].hex, 0.82);
          this.addShake(3.0);
          this.sound.playMismatch();
        }
      }
      return killedAny;
    }

    checkBossCollision(p) {
      const b = this.boss;
      if (!b || b.dead) return;

      // 1) Check weak points on outer edges first (generous forgiving radius!)
      for (let i = 0; i < b.weakPoints.length; i++) {
        const wp = b.weakPoints[i];
        if (!wp.alive) continue;
        const a = b.angle + wp.angleOffset;
        const wx = b.x + Math.cos(a) * (b.radius + 10);
        const wy = b.y + Math.sin(a) * (b.radius + 10);
        const dx = wx - p.x;
        const dy = wy - p.y;
        const d = Math.hypot(dx, dy);
        if (d > p.r + wp.r + 5) continue;

        const matches = !this.colorMatch || this.activeColorCount <= 1 || wp.colorIndex === p.colorIndex;
        if (matches) {
          wp.alive = false;
          b.hp -= 1;
          b.hitFlash = 1.0;
          p.dashReady = true;
          this.slowMoStamina = CONFIG.SLOWMO_MAX_WINDOW;
          this.combo += 1;
          this.comboTimer = CONFIG.COMBO_GRACE_TIME;

          // Deflect cleanly outward so player stays safe & chained
          const nx = d > 1e-4 ? -dx / d : Math.cos(a);
          const ny = d > 1e-4 ? -dy / d : Math.sin(a);
          const spd = Math.max(Math.hypot(p.vx, p.vy), 680);
          p.vx = nx * spd * 0.78;
          p.vy = ny * spd * 0.78;
          p.x = wx + nx * (p.r + wp.r + 8);
          p.y = wy + ny * (p.r + wp.r + 8);

          const col = COLORS[wp.colorIndex];
          const isBank = p.bouncesThisDash > 0;
          this.particles.spawnDirectionalKill(wx, wy, p.vx, p.vy, col.hex, true);
          this.triggerFlash(col.hex, 0.22);
          this.addShake(12);
          this.addScore(isBank ? 450 : 300, wx, wy - 16, col.hex, isBank ? 'WEAK BANK!' : 'CRACK!');

          if (b.hp <= 0) {
            b.dead = true;
            this.hitstop = CONFIG.HITSTOP_BOSS_KILL;
            this.sound.playBossKill();
            this.particles.spawnBurst(b.x, b.y, '#ff3d9a', 42, 0, 0, 740, Math.PI);
            this.particles.spawnBurst(b.x, b.y, '#22f3ff', 36, 0, 0, 620, Math.PI);
            this.particles.spawnBurst(b.x, b.y, '#ffffff', 22, 0, 0, 480, Math.PI);
            this.particles.spawnRing(b.x, b.y, 320, '#ff3d9a', 0.6, 6);
            this.particles.spawnRing(b.x, b.y, 220, '#22f3ff', 0.45, 4);
            this.triggerFlash('#ffffff', 0.42);
            this.addShake(18);
            this.addScore(1000 * b.tier, b.x, b.y, '#ffb82e', `${b.name} SHATTERED!`);
            this.onWaveCleared(1.15);
          } else {
            this.hitstop = CONFIG.HITSTOP_BOSS_HIT;
            this.sound.playBossHit(b.hp);
          }
          this.syncUI();
          return;
        } else if (p.mismatchCooldown <= 0) {
          // Wrong color weak point! Bounce cleanly with clear spatial-puzzle feedback
          const nx = d > 1e-4 ? -dx / d : Math.cos(a);
          const ny = d > 1e-4 ? -dy / d : Math.sin(a);
          const dot = p.vx * nx + p.vy * ny;
          if (dot < 0) {
            p.vx -= 2 * dot * nx;
            p.vy -= 2 * dot * ny;
          }
          p.x = wx + nx * (p.r + wp.r + 6);
          p.y = wy + ny * (p.r + wp.r + 6);
          p.mismatchCooldown = 0.08;
          p.dashReady = true;
          this.particles.spawnBounceSparks(wx - nx * wp.r, wy - ny * wp.r, nx, ny, '#8fa3bf');
          this.particles.spawnPopup(wx, wy - wp.r - 12, 'BOUNCE!', COLORS[wp.colorIndex].hex, 0.82);
          this.addShake(3.2);
          this.sound.playMismatch();
          return;
        }
      }

      // 2) Armored geometric core bounces the player off cleanly!
      const cdx = p.x - b.x;
      const cdy = p.y - b.y;
      const cd = Math.hypot(cdx, cdy);
      const minCoreDist = b.radius * 0.94 + p.r;
      if (cd < minCoreDist) {
        const nx = cd > 1e-4 ? cdx / cd : 0;
        const ny = cd > 1e-4 ? cdy / cd : 1;
        const dot = p.vx * nx + p.vy * ny;
        if (dot < 0) {
          p.vx -= 2 * dot * nx;
          p.vy -= 2 * dot * ny;
        }
        p.x = b.x + nx * (minCoreDist + 2);
        p.y = b.y + ny * (minCoreDist + 2);
        p.bouncesThisDash += 1;
        if (this.activeColorCount > 1) {
          p.colorIndex = (p.colorIndex + 1) % this.activeColorCount;
          p.colorFlash = 0.8;
        }
        p.dashReady = true;
        this.particles.spawnBounceSparks(b.x + nx * b.radius, b.y + ny * b.radius, nx, ny, COLORS[p.colorIndex].hex);
        this.sound.playBounce(p.colorIndex, p.bouncesThisDash);
        this.addShake(4.5);
        this.syncUI();
      }
    }

    onWaveCleared(delay = CONFIG.WAVE_TRANSITION_DELAY) {
      this.waveClearTimer = delay;
      this.aiming = false;
      this.projectiles = [];
      this.sound.playWaveClear();
      this.triggerFlash(COLORS[0].hex, 0.14);
      this.particles.spawnRing(0, 0, Math.max(this.arenaW, this.arenaH) * 0.6, COLORS[0].hex, 0.5, 3);
      if (this.mode === 'playing') {
        const clearBonus = 150 + this.wave * 25;
        this.addScore(clearBonus, 0, -40, '#e6fdff', `WAVE CLEAR +${clearBonus}`);
      }
      this.syncUI();
    }

    syncUI() {
      if (!this.ui.onState) return;
      this.ui.onState({
        mode: this.mode,
        wave: this.wave,
        score: this.score,
        bestScore: this.bestScore,
        bestWave: this.bestWave,
        combo: this.combo,
        colorIndex: this.player.colorIndex,
        activeColorCount: this.activeColorCount,
        aimMode: this.aimMode,
        colorMatch: this.colorMatch,
        muted: this.sound.muted,
        hasDashedOnce: this.hasDashedOnce,
        boss: this.boss && !this.boss.dead
          ? { name: this.boss.name, hp: this.boss.hp, maxHp: this.boss.maxHp }
          : null,
      });
    }

    // --- Rendering ---

    render() {
      const ctx = this.ctx;
      ctx.save();
      ctx.scale(this.dpr, this.dpr);

      // 1) Deep matte slate backdrop
      ctx.fillStyle = '#090e17';
      ctx.fillRect(0, 0, this.viewW, this.viewH);

      // Subtle ambient radial slate gradient
      const bgGrad = ctx.createRadialGradient(
        this.viewW * 0.5,
        this.viewH * 0.5,
        40,
        this.viewW * 0.5,
        this.viewH * 0.5,
        Math.max(this.viewW, this.viewH) * 0.72
      );
      bgGrad.addColorStop(0, '#131d2e');
      bgGrad.addColorStop(0.65, '#0b111c');
      bgGrad.addColorStop(1, '#06090f');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, this.viewW, this.viewH);

      // Enter arena world coordinates (with camera shake)
      ctx.save();
      ctx.translate(this.offsetX + this.shakeX, this.offsetY + this.shakeY);
      ctx.scale(this.scale, this.scale);

      const hw = this.arenaW / 2;
      const hh = this.arenaH / 2;
      const activeCol = COLORS[this.player.colorIndex];

      // Ambient floating motes behind arena
      this.particles.drawBackgroundMotes(ctx, COLORS);

      // Ghost outline of max base arena when shrunk (emphasizes Shrinking Arena twist!)
      if (this.arenaW < CONFIG.BASE_ARENA_W - 8) {
        const bhw = CONFIG.BASE_ARENA_W / 2;
        const bhh = CONFIG.BASE_ARENA_H / 2;
        ctx.save();
        ctx.strokeStyle = 'rgba(148, 178, 224, 0.08)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([8, 10]);
        ctx.strokeRect(-bhw, -bhh, CONFIG.BASE_ARENA_W, CONFIG.BASE_ARENA_H);
        ctx.restore();
      }

      // Arena recessed slate floor
      ctx.save();
      ctx.fillStyle = '#0e1624';
      ctx.shadowColor = 'rgba(0,0,0,0.65)';
      ctx.shadowBlur = 40;
      ctx.fillRect(-hw, -hh, this.arenaW, this.arenaH);
      ctx.restore();

      // Clip interior details to arena floor
      ctx.save();
      ctx.beginPath();
      ctx.rect(-hw, -hh, this.arenaW, this.arenaH);
      ctx.clip();

      // Subtle architectural blueprint grid
      this.drawGrid(ctx, hw, hh);

      // Subtle center reticle mark
      ctx.strokeStyle = 'rgba(148, 178, 224, 0.08)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, 56, 0, Math.PI * 2);
      ctx.stroke();

      // Slow-mo dim overlay inside arena so the trajectory & glowing shapes pop wildly!
      if (this.slowMoAmount > 0.02) {
        ctx.fillStyle = `rgba(6, 12, 22, ${0.42 * this.slowMoAmount})`;
        ctx.fillRect(-hw, -hh, this.arenaW, this.arenaH);
      }

      // Laser beams (under player & targets)
      this.drawLasers(ctx);

      // Wall spike strips
      this.drawSpikes(ctx);

      // Aim trajectory preview with bounce color shifting!
      if (this.mode === 'playing' && this.aiming && this.aimValid && this.player.alive && this.player.dashReady) {
        this.drawAimPreview(ctx, hw, hh);
      }

      // Player ribbon trail
      this.drawTrail(ctx);

      // Boss (every 10 waves)
      if (this.boss && !this.boss.dead) {
        this.drawBoss(ctx);
      }

      // Floating targets
      this.drawTargets(ctx);

      // Enemy projectiles
      this.drawProjectiles(ctx);

      // Player cube / drone
      if (this.player.alive) {
        this.drawPlayer(ctx);
      }

      // Particles, shockwaves, slash lines, popups
      this.particles.draw(ctx);

      ctx.restore(); // end clip

      // Glowing Arena Walls (tinted subtly by player's current color!)
      ctx.save();
      const wallCol = this.shrinkFlash > 0.05 ? '#ff3b5c' : activeCol.hex;
      ctx.strokeStyle = this.shrinkFlash > 0.05
        ? `rgba(255, 59, 92, ${0.55 + this.shrinkFlash * 0.45})`
        : activeCol.hex;
      ctx.globalAlpha = this.shrinkFlash > 0.05 ? 1 : 0.72 + this.player.colorFlash * 0.28;
      ctx.lineWidth = 3 + this.player.colorFlash * 2 + this.shrinkFlash * 2;
      ctx.shadowColor = wallCol;
      ctx.shadowBlur = 16 + this.player.colorFlash * 14;
      ctx.strokeRect(-hw, -hh, this.arenaW, this.arenaH);

      // Crisp corner brackets
      const br = 18;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5;
      ctx.shadowBlur = 8;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      // TL
      ctx.moveTo(-hw - 1, -hh + br); ctx.lineTo(-hw - 1, -hh - 1); ctx.lineTo(-hw + br, -hh - 1);
      // TR
      ctx.moveTo(hw - br, -hh - 1); ctx.lineTo(hw + 1, -hh - 1); ctx.lineTo(hw + 1, -hh + br);
      // BR
      ctx.moveTo(hw + 1, hh - br); ctx.lineTo(hw + 1, hh + 1); ctx.lineTo(hw - br, hh + 1);
      // BL
      ctx.moveTo(-hw + br, hh + 1); ctx.lineTo(-hw - 1, hh + 1); ctx.lineTo(-hw - 1, hh - br);
      ctx.stroke();
      ctx.restore();

      // Subtle inward chevrons when arena shrinks
      if (this.shrinkFlash > 0.05) {
        ctx.save();
        ctx.strokeStyle = `rgba(255, 59, 92, ${this.shrinkFlash * 0.85})`;
        ctx.lineWidth = 2.5;
        const off = 18 + (1 - this.shrinkFlash) * 14;
        [
          [-hw - off, 0, 1, 0],
          [hw + off, 0, -1, 0],
          [0, -hh - off, 0, 1],
          [0, hh + off, 0, -1],
        ].forEach(([x, y, dx, dy]) => {
          ctx.beginPath();
          ctx.moveTo(x - dx * 8 - dy * 9, y - dy * 8 + dx * 9);
          ctx.lineTo(x + dx * 6, y + dy * 6);
          ctx.lineTo(x - dx * 8 + dy * 9, y - dy * 8 - dx * 9);
          ctx.stroke();
        });
        ctx.restore();
      }

      ctx.restore(); // end world transform

      // Screen-space slow-mo focus vignette
      if (this.slowMoAmount > 0.02) {
        const vig = ctx.createRadialGradient(
          this.viewW * 0.5,
          this.viewH * 0.5,
          Math.min(this.viewW, this.viewH) * 0.25,
          this.viewW * 0.5,
          this.viewH * 0.5,
          Math.max(this.viewW, this.viewH) * 0.65
        );
        vig.addColorStop(0, 'rgba(0,0,0,0)');
        vig.addColorStop(1, `rgba(10, 210, 255, ${0.14 * this.slowMoAmount})`);
        ctx.fillStyle = vig;
        ctx.fillRect(0, 0, this.viewW, this.viewH);
      }

      // Impact screen flash
      if (this.flashAlpha > 0.005) {
        ctx.fillStyle = this.flashColor;
        ctx.globalAlpha = this.flashAlpha;
        ctx.fillRect(0, 0, this.viewW, this.viewH);
        ctx.globalAlpha = 1;
      }

      ctx.restore();
    }

    drawGrid(ctx, hw, hh) {
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 178, 224, 0.055)';
      ctx.lineWidth = 1;
      const step = 48;
      ctx.beginPath();
      for (let x = -Math.floor(hw / step) * step; x <= hw; x += step) {
        ctx.moveTo(x, -hh);
        ctx.lineTo(x, hh);
      }
      for (let y = -Math.floor(hh / step) * step; y <= hh; y += step) {
        ctx.moveTo(-hw, y);
        ctx.lineTo(hw, y);
      }
      ctx.stroke();
      ctx.restore();
    }

    drawAimPreview(ctx, hw, hh) {
      const p = this.player;
      const innerHW = hw - p.r;
      const innerHH = hh - p.r;
      let ox = p.x;
      let oy = p.y;
      let dx = this.aimDirX;
      let dy = this.aimDirY;
      let colorIdx = p.colorIndex;
      let remaining = CONFIG.PREVIEW_MAX_DIST;
      const bounces = CONFIG.PREVIEW_BOUNCES;

      ctx.save();

      // Subtle slingshot tether line when in slingshot mode
      if (this.aimMode === 'slingshot') {
        ctx.strokeStyle = 'rgba(255,255,255,0.2)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 6]);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(this.pointerWorldX, this.pointerWorldY);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      for (let seg = 0; seg <= bounces && remaining > 0; seg++) {
        let hit = intersectRayRect(ox, oy, dx, dy, innerHW, innerHH);
        if (this.boss && !this.boss.dead) {
          const coreHit = intersectRayCircle(ox, oy, dx, dy, this.boss.x, this.boss.y, this.boss.radius * 0.94 + p.r);
          if (coreHit && (!hit || coreHit.t < hit.t)) {
            hit = coreHit;
          }
        }
        const segLen = hit ? Math.min(hit.t, remaining) : remaining;
        const ex = ox + dx * segLen;
        const ey = oy + dy * segLen;
        const col = COLORS[colorIdx];
        const alpha = seg === 0 ? 0.92 : seg === 1 ? 0.58 : 0.34;

        ctx.save();
        ctx.strokeStyle = col.hex;
        ctx.globalAlpha = alpha;
        ctx.lineWidth = seg === 0 ? 2.6 : 2.0;
        ctx.setLineDash([10, 8]);
        ctx.lineDashOffset = -this.globalTime * 80;
        ctx.shadowColor = col.hex;
        ctx.shadowBlur = seg === 0 ? 12 : 6;
        ctx.beginPath();
        ctx.moveTo(ox, oy);
        ctx.lineTo(ex, ey);
        ctx.stroke();
        ctx.restore();

        // Highlight any matching target / boss weak point intersected by this segment!
        for (let i = 0; i < this.targets.length; i++) {
          const t = this.targets[i];
          const d = distToSegment(t.x, t.y, ox, oy, ex, ey);
          if (d < t.r + p.r) {
            const matches = !this.colorMatch || this.activeColorCount <= 1 || t.colorIndex === colorIdx;
            ctx.save();
            ctx.strokeStyle = matches ? '#ffffff' : 'rgba(255, 59, 92, 0.85)';
            ctx.lineWidth = matches ? 2.6 : 2;
            ctx.shadowColor = matches ? col.hex : '#ff3b5c';
            ctx.shadowBlur = 12;
            ctx.beginPath();
            ctx.arc(t.x, t.y, t.r + 8 + Math.sin(this.globalTime * 14) * 2, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }
        }

        if (this.boss && !this.boss.dead) {
          for (let i = 0; i < this.boss.weakPoints.length; i++) {
            const wp = this.boss.weakPoints[i];
            if (!wp.alive) continue;
            const a = this.boss.angle + wp.angleOffset;
            const wx = this.boss.x + Math.cos(a) * (this.boss.radius + 10);
            const wy = this.boss.y + Math.sin(a) * (this.boss.radius + 10);
            if (distToSegment(wx, wy, ox, oy, ex, ey) < wp.r + p.r) {
              const matches = !this.colorMatch || this.activeColorCount <= 1 || wp.colorIndex === colorIdx;
              ctx.save();
              ctx.strokeStyle = matches ? '#ffffff' : '#ff3b5c';
              ctx.lineWidth = 2.6;
              ctx.beginPath();
              ctx.arc(wx, wy, wp.r + 8, 0, Math.PI * 2);
              ctx.stroke();
              ctx.restore();
            }
          }
        }

        if (!hit || segLen < hit.t) break;

        // Check if bounce point lands directly on wall spikes -> show crisp red warning X
        let hitsSpike = false;
        if (!hit.isCircle) {
          for (let i = 0; i < this.spikes.length; i++) {
            const r = this.getSpikeRect(this.spikes[i]);
            const cx = clamp(hit.x, r.x1 + 2, r.x2 - 2);
            const cy = clamp(hit.y, r.y1 + 2, r.y2 - 2);
            if (Math.hypot(hit.x - cx, hit.y - cy) < p.r + 2) {
              hitsSpike = true;
              break;
            }
          }
        }

        // Bounce node marker showing color transition (or crimson spike warning!)
        const nextColorIdx = this.activeColorCount > 1 ? (colorIdx + 1) % this.activeColorCount : colorIdx;
        const nextCol = COLORS[nextColorIdx];
        ctx.save();
        if (hitsSpike) {
          ctx.strokeStyle = '#ff3b5c';
          ctx.shadowColor = '#ff3b5c';
          ctx.shadowBlur = 12;
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.moveTo(hit.x - 6, hit.y - 6); ctx.lineTo(hit.x + 6, hit.y + 6);
          ctx.moveTo(hit.x + 6, hit.y - 6); ctx.lineTo(hit.x - 6, hit.y + 6);
          ctx.stroke();
        } else {
          ctx.fillStyle = nextCol.hex;
          ctx.shadowColor = nextCol.hex;
          ctx.shadowBlur = 12;
          ctx.globalAlpha = alpha;
          ctx.beginPath();
          ctx.arc(hit.x, hit.y, 5.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.restore();

        if (hitsSpike) break;

        // Reflect ray for next bounce
        const dot = dx * hit.nx + dy * hit.ny;
        dx = dx - 2 * dot * hit.nx;
        dy = dy - 2 * dot * hit.ny;
        ox = hit.x + hit.nx * 0.5;
        oy = hit.y + hit.ny * 0.5;
        colorIdx = nextColorIdx;
        remaining -= hit.t;
      }

      // Slow-mo focus stamina ring around player
      const ratio = this.slowMoStamina / CONFIG.SLOWMO_MAX_WINDOW;
      if (ratio < 0.995) {
        ctx.strokeStyle = ratio > 0.25 ? COLORS[p.colorIndex].hex : '#ff3b5c';
        ctx.lineWidth = 2.4;
        ctx.globalAlpha = 0.85;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r + 14, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
        ctx.stroke();
      }

      ctx.restore();
    }

    drawTrail(ctx) {
      if (this.trail.length < 2) return;
      ctx.save();
      ctx.lineCap = 'round';
      for (let i = 1; i < this.trail.length; i++) {
        const a = this.trail[i - 1];
        const b = this.trail[i];
        // Don't draw giant jumping line across reset/wrap
        if (Math.hypot(b.x - a.x, b.y - a.y) > 90) continue;
        const t = b.life / b.maxLife;
        const alpha = (1 - t) * 0.72;
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = b.color;
        ctx.lineWidth = b.r * 1.45 * (1 - t);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      ctx.restore();
    }

    drawSpikes(ctx) {
      if (this.spikes.length === 0) return;
      ctx.save();
      const toothW = 18;
      for (let i = 0; i < this.spikes.length; i++) {
        const r = this.getSpikeRect(this.spikes[i]);
        ctx.fillStyle = '#ff3b5c';
        ctx.shadowColor = '#ff3b5c';
        ctx.shadowBlur = 10;
        ctx.beginPath();
        if (r.dir === 'down' || r.dir === 'up') {
          const span = r.x2 - r.x1;
          const count = Math.max(2, Math.round(span / toothW));
          const step = span / count;
          const baseY = r.dir === 'down' ? r.y1 : r.y2;
          const tipY = r.dir === 'down' ? r.y2 : r.y1;
          for (let j = 0; j < count; j++) {
            const x0 = r.x1 + j * step;
            ctx.moveTo(x0, baseY);
            ctx.lineTo(x0 + step * 0.5, tipY);
            ctx.lineTo(x0 + step, baseY);
          }
        } else {
          const span = r.y2 - r.y1;
          const count = Math.max(2, Math.round(span / toothW));
          const step = span / count;
          const baseX = r.dir === 'right' ? r.x1 : r.x2;
          const tipX = r.dir === 'right' ? r.x2 : r.x1;
          for (let j = 0; j < count; j++) {
            const y0 = r.y1 + j * step;
            ctx.moveTo(baseX, y0);
            ctx.lineTo(tipX, y0 + step * 0.5);
            ctx.lineTo(baseX, y0 + step);
          }
        }
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    drawLasers(ctx) {
      for (let i = 0; i < this.lasers.length; i++) {
        const l = this.lasers[i];
        ctx.save();
        // Emitter dots
        ctx.fillStyle = l.state === 'fire' ? '#ff3b5c' : l.state === 'warn' ? '#ff99aa' : '#4a5d7c';
        if (!l.rotating) {
          ctx.beginPath();
          ctx.arc(l.ax, l.ay, 6, 0, Math.PI * 2);
          ctx.arc(l.bx, l.by, 6, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(l.cx, l.cy, 7, 0, Math.PI * 2);
          ctx.fill();
        }

        if (l.state === 'warn') {
          const pulse = 0.45 + 0.55 * Math.abs(Math.sin(this.globalTime * 22));
          ctx.strokeStyle = `rgba(255, 59, 92, ${0.35 + pulse * 0.45})`;
          ctx.lineWidth = 1.8;
          ctx.setLineDash([6, 8]);
          ctx.beginPath();
          ctx.moveTo(l.ax, l.ay);
          ctx.lineTo(l.bx, l.by);
          ctx.stroke();
        } else if (l.state === 'fire') {
          // Outer crimson glow
          ctx.strokeStyle = '#ff3b5c';
          ctx.lineWidth = CONFIG.LASER_HALF_WIDTH * 2.5;
          ctx.shadowColor = '#ff3b5c';
          ctx.shadowBlur = 18;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(l.ax, l.ay);
          ctx.lineTo(l.bx, l.by);
          ctx.stroke();

          // White hot core
          ctx.shadowBlur = 0;
          ctx.strokeStyle = '#ffeef2';
          ctx.lineWidth = CONFIG.LASER_HALF_WIDTH * 0.9;
          ctx.beginPath();
          ctx.moveTo(l.ax, l.ay);
          ctx.lineTo(l.bx, l.by);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    drawTargets(ctx) {
      for (let i = 0; i < this.targets.length; i++) {
        const t = this.targets[i];
        const col = COLORS[t.colorIndex];
        const matches = !this.colorMatch || this.activeColorCount <= 1 || t.colorIndex === this.player.colorIndex;
        const pulse = 1 + Math.sin(t.pulse) * 0.06;

        ctx.save();
        ctx.translate(t.x, t.y);

        // Soft outer ring if target matches player's CURRENT color (instant visual affordance!)
        if (matches) {
          ctx.strokeStyle = col.hex;
          ctx.globalAlpha = 0.28 + Math.sin(t.pulse * 1.4) * 0.14;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(0, 0, t.r + 7, 0, Math.PI * 2);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }

        ctx.rotate(t.rot);
        ctx.scale(pulse, pulse);

        ctx.shadowColor = col.hex;
        ctx.shadowBlur = matches ? 18 : 8;
        ctx.fillStyle = matches ? col.soft : 'rgba(12, 18, 28, 0.72)';
        ctx.strokeStyle = col.hex;
        ctx.lineWidth = matches ? 2.8 : 2.0;
        ctx.globalAlpha = matches ? 1 : 0.76;

        ctx.beginPath();
        if (t.kind === 'turret') {
          // Sharp hexagonal turret
          for (let k = 0; k < 6; k++) {
            const a = (k / 6) * Math.PI * 2;
            const rr = k % 2 === 0 ? t.r + 2 : t.r - 2;
            if (k === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
            else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
          }
          ctx.closePath();
        } else {
          // Crisp rounded diamond / octagon prism target
          const s = t.r;
          ctx.moveTo(0, -s);
          ctx.lineTo(s, 0);
          ctx.lineTo(0, s);
          ctx.lineTo(-s, 0);
          ctx.closePath();
        }
        ctx.fill();
        ctx.stroke();

        // Inner accessible color glyph
        ctx.shadowBlur = 0;
        ctx.rotate(-t.rot);
        drawGlyph(ctx, col.glyph, t.r * 0.72, matches ? '#ffffff' : col.hex);

        ctx.restore();
      }
    }

    drawBoss(ctx) {
      const b = this.boss;
      ctx.save();
      ctx.translate(b.x, b.y);
      const scale = 1 - b.intro * 0.35;
      ctx.scale(scale, scale);

      // Subtle danger orbit ring
      ctx.strokeStyle = 'rgba(255, 59, 92, 0.16)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 10]);
      ctx.beginPath();
      ctx.arc(0, 0, b.radius + 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Rotating armored geometric shell
      ctx.save();
      ctx.rotate(b.angle);
      ctx.fillStyle = b.hitFlash > 0.1 ? 'rgba(255, 255, 255, 0.25)' : '#121a2b';
      ctx.strokeStyle = b.hitFlash > 0.1 ? '#ffffff' : 'rgba(255, 59, 92, 0.75)';
      ctx.lineWidth = 3.5;
      ctx.shadowColor = '#ff3b5c';
      ctx.shadowBlur = 18;
      ctx.beginPath();
      for (let i = 0; i < b.sides; i++) {
        const a = (i / b.sides) * Math.PI * 2;
        const x = Math.cos(a) * b.radius;
        const y = Math.sin(a) * b.radius;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Inner structural struts
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(255, 59, 92, 0.24)';
      ctx.lineWidth = 1.5;
      for (let i = 0; i < b.sides; i++) {
        const a = (i / b.sides) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 26, Math.sin(a) * 26);
        ctx.lineTo(Math.cos(a) * b.radius, Math.sin(a) * b.radius);
        ctx.stroke();
      }
      ctx.restore();

      // Pulsing reactor core
      const corePulse = 22 + Math.sin(this.globalTime * 6) * 3;
      ctx.fillStyle = 'rgba(255, 59, 92, 0.22)';
      ctx.strokeStyle = '#ff3b5c';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, corePulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Outer One-Hit Weak Point Nodes!
      for (let i = 0; i < b.weakPoints.length; i++) {
        const wp = b.weakPoints[i];
        if (!wp.alive) continue;
        const a = b.angle + wp.angleOffset;
        const wx = Math.cos(a) * (b.radius + 10);
        const wy = Math.sin(a) * (b.radius + 10);
        const col = COLORS[wp.colorIndex];
        const matches = !this.colorMatch || this.activeColorCount <= 1 || wp.colorIndex === this.player.colorIndex;
        const pScale = 1 + Math.sin(wp.pulse) * 0.1;

        ctx.save();
        ctx.translate(wx, wy);
        ctx.scale(pScale, pScale);
        if (matches) {
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.8;
          ctx.globalAlpha = 0.65;
          ctx.beginPath();
          ctx.arc(0, 0, wp.r + 6, 0, Math.PI * 2);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
        ctx.fillStyle = col.soft;
        ctx.strokeStyle = col.hex;
        ctx.lineWidth = 3;
        ctx.shadowColor = col.hex;
        ctx.shadowBlur = matches ? 20 : 10;
        ctx.beginPath();
        ctx.arc(0, 0, wp.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.shadowBlur = 0;
        drawGlyph(ctx, col.glyph, wp.r * 0.8, matches ? '#ffffff' : col.hex);
        ctx.restore();
      }

      ctx.restore();
    }

    drawProjectiles(ctx) {
      if (this.projectiles.length === 0) return;
      ctx.save();
      for (let i = 0; i < this.projectiles.length; i++) {
        const pr = this.projectiles[i];
        const a = Math.atan2(pr.vy, pr.vx);
        ctx.save();
        ctx.translate(pr.x, pr.y);
        ctx.rotate(a);
        ctx.fillStyle = '#ff3b5c';
        ctx.shadowColor = '#ff3b5c';
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.moveTo(pr.r * 1.4, 0);
        ctx.lineTo(0, pr.r * 0.9);
        ctx.lineTo(-pr.r * 1.1, 0);
        ctx.lineTo(0, -pr.r * 0.9);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#fff0f3';
        ctx.beginPath();
        ctx.arc(1, 0, pr.r * 0.35, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }

    drawPlayer(ctx) {
      const p = this.player;
      const col = COLORS[p.colorIndex];
      ctx.save();
      ctx.translate(p.x, p.y);

      // Subtle ready halo when dash charge is armed!
      if (p.dashReady) {
        ctx.save();
        ctx.strokeStyle = col.hex;
        ctx.globalAlpha = 0.28 + Math.sin(this.globalTime * 8) * 0.1;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(0, 0, p.r + 7, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Squash & stretch aligned to dash/bounce axis
      ctx.rotate(p.squashAngle || p.angle);
      const sx = 1 + p.squash * 0.45;
      const sy = 1 - p.squash * 0.28;
      ctx.scale(sx, sy);

      // Rounded glowing cube / drone body
      const s = p.r * 1.05;
      ctx.shadowColor = col.hex;
      ctx.shadowBlur = p.dashReady ? 24 : 12;
      ctx.fillStyle = p.colorFlash > 0.25 ? '#ffffff' : col.core;
      ctx.strokeStyle = col.hex;
      ctx.lineWidth = 3;

      ctx.beginPath();
      const rad = 5;
      ctx.moveTo(-s + rad, -s);
      ctx.lineTo(s - rad, -s);
      ctx.quadraticCurveTo(s, -s, s, -s + rad);
      ctx.lineTo(s, s - rad);
      ctx.quadraticCurveTo(s, s, s - rad, s);
      ctx.lineTo(-s + rad, s);
      ctx.quadraticCurveTo(-s, s, -s, s - rad);
      ctx.lineTo(-s, -s + rad);
      ctx.quadraticCurveTo(-s, -s, -s + rad, -s);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Inner glyph so current color is crystal clear at a glance
      ctx.shadowBlur = 0;
      drawGlyph(ctx, col.glyph, s * 0.85, '#09101c');

      ctx.restore();
    }
  }

  window.PRISM.PrismGame = PrismGame;
})();
