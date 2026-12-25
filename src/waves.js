// Wave generator: smooth difficulty curve, Color-Matched Ricochet, Shrinking Arena, One-Hit Boss Shapes every 10 waves.
window.PRISM = window.PRISM || {};

(function () {
  const { CONFIG } = window.PRISM;

  function seededRand(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function isBossWave(wave) {
    return wave > 0 && wave % 10 === 0;
  }

  // Compute target arena dimensions for a given wave (shrinks between waves; breathes open after each Boss clear)
  function getArenaSizeForWave(wave) {
    if (isBossWave(wave)) {
      // Generous room for bank-shots around the giant geometric Boss
      return { w: 880, h: 560 };
    }
    const cycleStep = (wave - 1) % 10; // 0..8
    const cycleIndex = Math.floor((wave - 1) / 10);
    // Subtle permanent tightening per 10-wave cycle too
    const w = Math.max(
      CONFIG.MIN_ARENA_W,
      CONFIG.BASE_ARENA_W - cycleStep * CONFIG.SHRINK_STEP_W - cycleIndex * 24
    );
    const h = Math.max(
      CONFIG.MIN_ARENA_H,
      CONFIG.BASE_ARENA_H - cycleStep * CONFIG.SHRINK_STEP_H - cycleIndex * 14
    );
    return { w, h };
  }

  // How many colors are active in the wall-bounce cycle for this wave
  function getActiveColorCount(wave, colorMatchEnabled) {
    if (!colorMatchEnabled) return 1;
    if (wave <= 1) return 1;
    if (wave <= 3) return 2;
    return 3;
  }

  // Safe placement check away from player spawn & existing targets
  function isClear(x, y, r, player, targets, minDistToPlayer = 120) {
    if (Math.hypot(x - player.x, y - player.y) < minDistToPlayer + r) return false;
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      if (Math.hypot(x - t.x, y - t.y) < t.r + r + 32) return false;
    }
    return true;
  }

  function makeTarget(x, y, colorIndex, opts = {}) {
    return {
      x,
      y,
      baseX: x,
      baseY: y,
      r: opts.r || 19,
      colorIndex,
      vx: opts.vx || 0,
      vy: opts.vy || 0,
      orbitR: opts.orbitR || 0,
      orbitSpeed: opts.orbitSpeed || 0,
      orbitPhase: opts.orbitPhase || 0,
      rot: opts.rot || Math.random() * Math.PI * 2,
      vrot: (Math.random() < 0.5 ? -1 : 1) * (0.9 + Math.random() * 0.9),
      pulse: Math.random() * Math.PI * 2,
      shooter: !!opts.shooter,
      shootTimer: opts.shootTimer || (1.8 + Math.random() * 1.6),
      shootInterval: opts.shootInterval || 2.8,
      kind: opts.kind || 'node', // 'node' | 'turret' | 'mover'
    };
  }

  function makeSpikeStrip(wall, startRatio, lengthRatio) {
    // wall: 'top' | 'bottom' | 'left' | 'right'
    return { wall, startRatio, lengthRatio };
  }

  function makeLaser(ax, ay, bx, by, phase = 0, cycle = null) {
    return {
      ax,
      ay,
      bx,
      by,
      // For rotating or sweeping lasers
      rotating: !!(cycle && cycle.rotating),
      cx: cycle ? cycle.cx : 0,
      cy: cycle ? cycle.cy : 0,
      angle: cycle ? cycle.angle : 0,
      angSpeed: cycle ? cycle.angSpeed : 0,
      len: cycle ? cycle.len : 0,
      state: 'idle', // 'idle' | 'warn' | 'fire'
      timer: phase,
      idleTime: (cycle && cycle.idleTime) || CONFIG.LASER_IDLE_TIME,
      warnTime: (cycle && cycle.warnTime) || CONFIG.LASER_WARN_TIME,
      fireTime: (cycle && cycle.fireTime) || CONFIG.LASER_FIRE_TIME,
    };
  }

  function buildBossWave(wave, colorCount) {
    const tier = Math.floor(wave / 10); // 1, 2, 3...
    const sides = tier === 1 ? 6 : tier === 2 ? 8 : 10;
    const names = ['HEXAGON', 'OCTAGON', 'DECAGON', 'HYPERCORE'];
    const name = names[Math.min(names.length - 1, tier - 1)];
    const radius = 84 + Math.min(tier - 1, 2) * 8;
    const weakPointCount = Math.min(8, 3 + tier); // 4 weak points on W10, 5 on W20, etc.

    const weakPoints = [];
    for (let i = 0; i < weakPointCount; i++) {
      const angleOffset = (i / weakPointCount) * Math.PI * 2;
      // Assign colors across the active cycle so players must bank-shot with color timing!
      const colorIndex = colorCount > 1 ? i % colorCount : 0;
      weakPoints.push({
        id: i,
        angleOffset,
        r: 18,
        colorIndex,
        alive: true,
        hitFlash: 0,
        pulse: i * 1.1,
      });
    }

    const boss = {
      name,
      tier,
      x: 0,
      y: 0,
      radius,
      sides,
      angle: 0,
      angSpeed: (0.42 + Math.min(tier, 4) * 0.1) * (tier % 2 === 0 ? -1 : 1),
      weakPoints,
      maxHp: weakPointCount,
      hp: weakPointCount,
      fireTimer: 2.1,
      fireInterval: Math.max(1.25, 2.2 - tier * 0.18),
      hitFlash: 0,
      dead: false,
      intro: 1.0,
    };

    // Subtle outer wall spikes on boss waves (keeping huge open bank lanes!)
    const spikes = [
      makeSpikeStrip('top', 0.42, 0.16),
      makeSpikeStrip('bottom', 0.42, 0.16),
    ];
    if (tier >= 2) {
      spikes.push(makeSpikeStrip('left', 0.4, 0.2));
      spikes.push(makeSpikeStrip('right', 0.4, 0.2));
    }

    return {
      boss,
      targets: [],
      spikes,
      lasers: [],
      playerSpawn: { x: 0, y: 205 },
      banner: `BOSS · ${name}`,
      isBoss: true,
    };
  }

  function buildWave(wave, colorMatchEnabled) {
    const colorCount = getActiveColorCount(wave, colorMatchEnabled);
    const arena = getArenaSizeForWave(wave);
    const hw = arena.w / 2;
    const hh = arena.h / 2;

    if (isBossWave(wave)) {
      return { arena, colorCount, ...buildBossWave(wave, colorCount) };
    }

    const rand = seededRand(wave * 7919 + 42);
    const targets = [];
    const spikes = [];
    const lasers = [];
    const playerSpawn = { x: 0, y: hh * 0.46 };

    let banner = `WAVE ${String(wave).padStart(2, '0')}`;
    if (wave === 1) banner = 'CHAIN THE TARGETS';
    else if (wave === 2 && colorMatchEnabled) banner = 'BOUNCE TO SHIFT COLOR';
    else if (wave === 4 && colorMatchEnabled) banner = '3-COLOR PRISM CYCLE';
    else if (wave === 5) banner = 'ARENA CLOSING IN';

    // Curated early waves for an unforgettable first 60 seconds!
    if (wave === 1) {
      // Classic satisfying 4-kill arc right in front of the player
      playerSpawn.x = 0;
      playerSpawn.y = 140;
      targets.push(makeTarget(-210, -40, 0));
      targets.push(makeTarget(-80, -140, 0));
      targets.push(makeTarget(110, -120, 0));
      targets.push(makeTarget(220, 10, 0));
    } else if (wave === 2) {
      playerSpawn.x = 0;
      playerSpawn.y = 135;
      targets.push(makeTarget(-180, -60, 0));
      targets.push(makeTarget(180, -60, 0));
      if (colorCount > 1) {
        targets.push(makeTarget(0, -125, 1));
        targets.push(makeTarget(-230, 80, 1));
      } else {
        targets.push(makeTarget(0, -125, 0));
        targets.push(makeTarget(0, -10, 0));
      }
      spikes.push(makeSpikeStrip('top', 0.4, 0.2));
    } else if (wave === 3) {
      playerSpawn.x = -hw * 0.52;
      playerSpawn.y = 0;
      const pts = [
        [0, -135, 0],
        [140, -105, colorCount > 1 ? 1 : 0],
        [195, 45, 0],
        [60, 130, colorCount > 1 ? 1 : 0],
        [-30, 10, 0],
      ];
      pts.forEach(([x, y, c]) => targets.push(makeTarget(x, y, c)));
      spikes.push(makeSpikeStrip('left', 0.08, 0.22));
      spikes.push(makeSpikeStrip('right', 0.7, 0.22));
      lasers.push(makeLaser(-hw + 20, 0, hw - 20, 0, 0.4));
    } else if (wave === 4) {
      playerSpawn.x = 0;
      playerSpawn.y = 130;
      const ringR = 135;
      const count = 6;
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 - Math.PI / 2;
        const c = colorCount >= 3 ? i % 3 : i % colorCount;
        targets.push(
          makeTarget(Math.cos(a) * ringR * 1.45, Math.sin(a) * ringR * 0.86 - 10, c, {
            orbitR: 16,
            orbitSpeed: 1.1,
            orbitPhase: a,
            kind: 'mover',
          })
        );
      }
      spikes.push(makeSpikeStrip('top', 0.14, 0.18));
      spikes.push(makeSpikeStrip('top', 0.68, 0.18));
      spikes.push(makeSpikeStrip('bottom', 0.4, 0.2));
    } else {
      // Procedural + structured waves 5+ with escalating combos, turrets, spikes, lasers
      const baseCount = Math.min(9, 4 + Math.floor(wave * 0.6));
      const padX = Math.max(58, hw * 0.16);
      const padY = Math.max(56, hh * 0.18);
      const usableW = arena.w - padX * 2;
      const usableH = arena.h - padY * 2;

      playerSpawn.x = 0;
      playerSpawn.y = Math.min(hh - 70, usableH * 0.34);

      const turretCount = wave >= 6 ? Math.min(3, Math.floor((wave - 4) / 2)) : wave === 5 ? 1 : 0;

      for (let i = 0; i < baseCount; i++) {
        const c = colorCount > 1 ? i % colorCount : 0;
        let x = 0;
        let y = 0;
        let placed = false;
        for (let attempt = 0; attempt < 40; attempt++) {
          x = (rand() - 0.5) * usableW;
          y = (rand() - 0.5) * usableH - 12;
          if (isClear(x, y, 22, playerSpawn, targets, 105)) {
            placed = true;
            break;
          }
        }
        if (!placed) continue;

        const isTurret = i < turretCount;
        const isMover = !isTurret && wave >= 5 && rand() < Math.min(0.6, 0.22 + wave * 0.03);
        targets.push(
          makeTarget(x, y, c, {
            r: isTurret ? 21 : 18,
            kind: isTurret ? 'turret' : isMover ? 'mover' : 'node',
            shooter: isTurret,
            shootInterval: Math.max(1.9, 3.3 - wave * 0.08),
            shootTimer: 1.4 + rand() * 1.4,
            orbitR: isMover ? 18 + rand() * 20 : 0,
            orbitSpeed: isMover ? 1.0 + rand() * 1.0 : 0,
            orbitPhase: rand() * Math.PI * 2,
          })
        );
      }

      // Guarantee at least 1 cyan target immediately reachable for snappy wave starts
      if (targets.length > 0 && colorCount > 1) {
        targets[0].colorIndex = 0;
      }

      // Wall spikes (always leave big safe bank-shot sections!)
      const spikeCount = Math.min(4, 1 + Math.floor(wave / 2));
      const walls = ['top', 'bottom', 'left', 'right'];
      for (let i = 0; i < spikeCount; i++) {
        const wall = walls[(wave + i) % walls.length];
        const len = 0.16 + rand() * 0.1;
        const pos = rand() < 0.5 ? 0.1 + rand() * 0.24 : 0.62 - len * 0.2 + rand() * 0.16;
        spikes.push(makeSpikeStrip(wall, Math.max(0.06, Math.min(0.94 - len, pos)), len));
      }

      // Telegraphing laser beams
      if (wave >= 5) {
        const laserCount = wave >= 8 ? 2 : 1;
        for (let i = 0; i < laserCount; i++) {
          if (i === 0 && wave % 2 === 1) {
            // Sweeping horizontal beam away from spawn
            const ly = (rand() - 0.5) * hh * 0.55 - 24;
            lasers.push(makeLaser(-hw + 14, ly, hw - 14, ly, 0.3));
          } else if (i === 0) {
            // Slow rotating center beam (telegraphed cleanly!)
            lasers.push(
              makeLaser(0, 0, 0, 0, 0.2, {
                rotating: true,
                cx: 0,
                cy: -10,
                angle: rand() * Math.PI * 2,
                angSpeed: (0.48 + Math.min(wave, 18) * 0.025) * (rand() < 0.5 ? 1 : -1),
                len: Math.max(hw, hh) * 1.15,
                warnTime: 0.78,
                fireTime: 1.2,
                idleTime: 1.25,
              })
            );
          } else {
            const lx = (rand() - 0.5) * hw * 0.6;
            lasers.push(makeLaser(lx, -hh + 14, lx, hh - 14, 0.9));
          }
        }
      }
    }

    return {
      arena,
      colorCount,
      boss: null,
      targets,
      spikes,
      lasers,
      playerSpawn,
      banner,
      isBoss: false,
    };
  }

  window.PRISM.Waves = {
    buildWave,
    isBossWave,
    getArenaSizeForWave,
  };
})();
