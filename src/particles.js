// Particle systems: directional bursts, shards, slash lines, shockwaves, popups, ambient motes.
window.PRISM = window.PRISM || {};

(function () {
  class ParticleSystem {
    constructor() {
      this.particles = [];
      this.rings = [];
      this.slashes = [];
      this.popups = [];
      this.motes = [];
      for (let i = 0; i < 42; i++) {
        this.motes.push({
          x: Math.random() * 1400 - 200,
          y: Math.random() * 900 - 150,
          vx: (Math.random() - 0.5) * 14,
          vy: (Math.random() - 0.5) * 14,
          r: 1 + Math.random() * 2,
          a: 0.08 + Math.random() * 0.16,
          c: i % 3,
        });
      }
    }

    clearCombat() {
      this.particles.length = 0;
      this.rings.length = 0;
      this.slashes.length = 0;
      this.popups.length = 0;
    }

    spawnBurst(x, y, color, count, dirX = 0, dirY = 0, speed = 340, spread = Math.PI) {
      const hasDir = Math.hypot(dirX, dirY) > 0.1;
      const baseAngle = hasDir ? Math.atan2(dirY, dirX) : 0;
      for (let i = 0; i < count; i++) {
        const angle = hasDir
          ? baseAngle + (Math.random() - 0.5) * spread * 1.4
          : Math.random() * Math.PI * 2;
        const mag = speed * (0.35 + Math.random() * 0.9);
        const shape = Math.random() < 0.55 ? 'shard' : 'spark';
        this.particles.push({
          x,
          y,
          vx: Math.cos(angle) * mag,
          vy: Math.sin(angle) * mag,
          life: 0,
          maxLife: 0.24 + Math.random() * 0.34,
          size: shape === 'shard' ? 4 + Math.random() * 6 : 2 + Math.random() * 3.5,
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 16,
          color,
          shape,
          drag: shape === 'shard' ? 0.93 : 0.9,
        });
      }
    }

    spawnDirectionalKill(x, y, dirX, dirY, color, isHeavy = false) {
      const mag = Math.hypot(dirX, dirY) || 1;
      const nx = dirX / mag;
      const ny = dirY / mag;
      // Forward cone sparks
      this.spawnBurst(x, y, color, isHeavy ? 28 : 16, nx, ny, isHeavy ? 620 : 480, 0.9);
      // White hot core shards radially
      this.spawnBurst(x, y, '#ffffff', isHeavy ? 14 : 7, 0, 0, isHeavy ? 420 : 320, Math.PI);
      // Crisp slash streak right through the target
      this.slashes.push({
        x,
        y,
        nx,
        ny,
        len: isHeavy ? 130 : 84,
        width: isHeavy ? 6 : 4,
        color,
        life: 0,
        maxLife: isHeavy ? 0.24 : 0.16,
      });
      // Expanding shockwave ring
      this.rings.push({
        x,
        y,
        r: 10,
        maxR: isHeavy ? 120 : 72,
        color,
        life: 0,
        maxLife: isHeavy ? 0.36 : 0.25,
        width: isHeavy ? 4 : 2.6,
      });
    }

    spawnBounceSparks(x, y, normalX, normalY, color) {
      this.spawnBurst(x, y, color, 8, normalX, normalY, 260, 1.3);
      this.rings.push({
        x,
        y,
        r: 4,
        maxR: 34,
        color,
        life: 0,
        maxLife: 0.18,
        width: 2,
      });
    }

    spawnRing(x, y, maxR, color, maxLife = 0.28, width = 2.5) {
      this.rings.push({ x, y, r: 6, maxR, color, life: 0, maxLife, width });
    }

    spawnPopup(x, y, text, color = '#ffffff', scale = 1) {
      this.popups.push({
        x,
        y,
        vy: -58,
        text,
        color,
        scale,
        life: 0,
        maxLife: 0.65,
      });
    }

    update(dt, realDt) {
      // Ambient motes float gently even in slow-mo
      for (let i = 0; i < this.motes.length; i++) {
        const m = this.motes[i];
        m.x += m.vx * dt;
        m.y += m.vy * dt;
        if (m.x < -200) m.x = 1200;
        if (m.x > 1200) m.x = -200;
        if (m.y < -150) m.y = 750;
        if (m.y > 750) m.y = -150;
      }

      // Combat particles use blended dt so explosions linger stylishly during slow-mo!
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.life += dt;
        if (p.life >= p.maxLife) {
          this.particles.splice(i, 1);
          continue;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const d = Math.pow(p.drag, dt * 60);
        p.vx *= d;
        p.vy *= d;
        p.rot += p.vrot * dt;
      }

      for (let i = this.rings.length - 1; i >= 0; i--) {
        const r = this.rings[i];
        r.life += dt;
        if (r.life >= r.maxLife) {
          this.rings.splice(i, 1);
          continue;
        }
        const t = r.life / r.maxLife;
        r.r = r.maxR * (1 - Math.pow(1 - t, 3));
      }

      for (let i = this.slashes.length - 1; i >= 0; i--) {
        const s = this.slashes[i];
        s.life += realDt * 0.75 + dt * 0.25;
        if (s.life >= s.maxLife) {
          this.slashes.splice(i, 1);
        }
      }

      for (let i = this.popups.length - 1; i >= 0; i--) {
        const p = this.popups[i];
        p.life += realDt;
        if (p.life >= p.maxLife) {
          this.popups.splice(i, 1);
          continue;
        }
        p.y += p.vy * realDt;
        p.vy *= Math.pow(0.92, realDt * 60);
      }
    }

    drawBackgroundMotes(ctx, colors) {
      ctx.save();
      for (let i = 0; i < this.motes.length; i++) {
        const m = this.motes[i];
        ctx.globalAlpha = m.a;
        ctx.fillStyle = colors[m.c % colors.length].hex;
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    draw(ctx) {
      ctx.save();

      // Shockwave rings
      for (let i = 0; i < this.rings.length; i++) {
        const r = this.rings[i];
        const t = r.life / r.maxLife;
        ctx.globalAlpha = (1 - t) * 0.85;
        ctx.strokeStyle = r.color;
        ctx.lineWidth = r.width * (1 - t * 0.65);
        ctx.beginPath();
        ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Slash streaks
      for (let i = 0; i < this.slashes.length; i++) {
        const s = this.slashes[i];
        const t = s.life / s.maxLife;
        const alpha = 1 - t;
        const half = s.len * (0.45 + 0.65 * t);
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = s.width * (1 - t);
        ctx.lineCap = 'round';
        ctx.shadowColor = s.color;
        ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.moveTo(s.x - s.nx * half, s.y - s.ny * half);
        ctx.lineTo(s.x + s.nx * half, s.y + s.ny * half);
        ctx.stroke();
      }

      ctx.shadowBlur = 0;

      // Shards & sparks
      for (let i = 0; i < this.particles.length; i++) {
        const p = this.particles[i];
        const t = p.life / p.maxLife;
        const alpha = 1 - t * t;
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        if (p.shape === 'shard') {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          const s = p.size * (1 - t * 0.45);
          ctx.beginPath();
          ctx.moveTo(s * 1.1, 0);
          ctx.lineTo(-s * 0.65, -s * 0.62);
          ctx.lineTo(-s * 0.4, s * 0.62);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        } else {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * (1 - t * 0.5), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Floating score/combo popups
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < this.popups.length; i++) {
        const p = this.popups[i];
        const t = p.life / p.maxLife;
        const alpha = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
        const pop = t < 0.14 ? 0.75 + (t / 0.14) * 0.45 : 1.0;
        ctx.globalAlpha = alpha;
        ctx.font = `700 ${Math.round(14 * p.scale * pop)}px "JetBrains Mono", monospace`;
        ctx.fillStyle = p.color;
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 10;
        ctx.fillText(p.text, p.x, p.y);
      }

      ctx.restore();
    }
  }

  window.PRISM.ParticleSystem = ParticleSystem;
})();
