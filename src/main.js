// Wires DOM overlays, pointer/touch/keyboard controls, and DPI resize to PrismGame.
(function () {
  const { COLORS, PrismGame } = window.PRISM;

  const canvas = document.getElementById('game-canvas');
  const hud = document.getElementById('hud');
  const hudWave = document.getElementById('hud-wave');
  const hudScore = document.getElementById('hud-score');
  const hudBest = document.getElementById('hud-best');
  const hudComboWrap = document.getElementById('hud-combo-wrap');
  const hudCombo = document.getElementById('hud-combo');
  const hudColorStrip = document.getElementById('hud-color-strip');
  const hudWaveBanner = document.getElementById('hud-wave-banner');
  const hudBossBar = document.getElementById('hud-boss-bar');
  const bossName = document.getElementById('boss-name');
  const bossHpText = document.getElementById('boss-hp-text');
  const bossFill = document.getElementById('boss-fill');
  const hintBar = document.getElementById('hint-bar');

  const titleOverlay = document.getElementById('title-overlay');
  const titleBest = document.getElementById('title-best');
  const pauseOverlay = document.getElementById('pause-overlay');
  const pauseWave = document.getElementById('pause-wave');
  const pauseScore = document.getElementById('pause-score');
  const pauseBest = document.getElementById('pause-best');

  const aimModeLabel = document.getElementById('aim-mode-label');
  const colorModeLabel = document.getElementById('color-mode-label');
  const pauseAimLabel = document.getElementById('pause-aim-label');
  const pauseColorLabel = document.getElementById('pause-color-label');
  const iconSoundOn = document.getElementById('icon-sound-on');
  const iconSoundOff = document.getElementById('icon-sound-off');

  let lastColorSignature = '';

  function renderColorStrip(activeCount, currentIdx) {
    const sig = `${activeCount}:${currentIdx}`;
    if (sig === lastColorSignature) return;
    lastColorSignature = sig;
    hudColorStrip.innerHTML = '';
    for (let i = 0; i < activeCount; i++) {
      const pip = document.createElement('span');
      pip.className = 'color-pip' + (i === currentIdx ? ' active' : '');
      const col = COLORS[i];
      pip.style.background = col.hex;
      if (i === currentIdx) {
        pip.style.boxShadow = `0 0 10px ${col.hex}`;
      }
      hudColorStrip.appendChild(pip);
      if (i < activeCount - 1) {
        const arr = document.createElement('span');
        arr.className = 'color-arrow';
        hudColorStrip.appendChild(arr);
      }
    }
    hudColorStrip.classList.toggle('hidden', activeCount <= 1);
  }

  const game = new PrismGame(canvas, {
    onBanner(text) {
      if (!text) {
        hudWaveBanner.classList.add('hidden');
        return;
      }
      hudWaveBanner.textContent = text;
      hudWaveBanner.classList.remove('hidden');
      // Retrigger pop animation
      hudWaveBanner.style.animation = 'none';
      void hudWaveBanner.offsetWidth;
      hudWaveBanner.style.animation = '';
    },
    onState(s) {
      const isPlaying = s.mode === 'playing';
      const isPaused = s.mode === 'paused';
      const isTitle = s.mode === 'title';

      titleOverlay.classList.toggle('hidden', !isTitle);
      pauseOverlay.classList.toggle('hidden', !isPaused);
      hud.classList.toggle('hidden', isTitle);
      hintBar.classList.toggle('hidden', !isPlaying || s.hasDashedOnce);

      hudWave.textContent = String(s.wave).padStart(2, '0');
      hudScore.textContent = s.score.toLocaleString();
      hudBest.textContent = s.bestScore.toLocaleString();

      if (s.combo >= 2) {
        hudComboWrap.classList.remove('hidden');
        hudCombo.textContent = `×${s.combo}`;
      } else {
        hudComboWrap.classList.add('hidden');
      }

      renderColorStrip(s.activeColorCount, s.colorIndex);

      if (s.boss) {
        hudBossBar.classList.remove('hidden');
        bossName.textContent = s.boss.name;
        bossHpText.textContent = `${s.boss.hp}/${s.boss.maxHp}`;
        bossFill.style.width = `${(s.boss.hp / s.boss.maxHp) * 100}%`;
      } else {
        hudBossBar.classList.add('hidden');
      }

      const aimTxt = s.aimMode === 'direct' ? 'DIRECT' : 'SLINGSHOT';
      const colTxt = s.colorMatch ? 'MATCH' : 'FREE';
      aimModeLabel.textContent = aimTxt;
      pauseAimLabel.textContent = aimTxt;
      colorModeLabel.textContent = colTxt;
      pauseColorLabel.textContent = colTxt;

      iconSoundOn.classList.toggle('hidden', s.muted);
      iconSoundOff.classList.toggle('hidden', !s.muted);

      pauseWave.textContent = String(s.wave).padStart(2, '0');
      pauseScore.textContent = s.score.toLocaleString();
      pauseBest.textContent = s.bestScore.toLocaleString();

      if (s.bestScore > 0 || s.bestWave > 1) {
        titleBest.classList.remove('hidden');
        titleBest.innerHTML = `BEST SCORE: <strong>${s.bestScore.toLocaleString()}</strong> &nbsp;·&nbsp; BEST WAVE: <strong>${s.bestWave}</strong>`;
      } else {
        titleBest.classList.add('hidden');
      }
    },
  });

  // Buttons
  document.getElementById('btn-play').addEventListener('click', () => game.startGame(1));
  document.getElementById('btn-boss').addEventListener('click', () => game.startGame(10));
  document.getElementById('btn-aim-mode').addEventListener('click', () => game.toggleAimMode());
  document.getElementById('btn-color-mode').addEventListener('click', () => game.toggleColorMatch());
  document.getElementById('btn-pause-aim').addEventListener('click', () => game.toggleAimMode());
  document.getElementById('btn-pause-color').addEventListener('click', () => game.toggleColorMatch());
  document.getElementById('btn-mute').addEventListener('click', () => game.toggleMute());
  document.getElementById('btn-pause').addEventListener('click', () => game.togglePause());
  document.getElementById('btn-resume').addEventListener('click', () => game.togglePause());
  document.getElementById('btn-restart-wave').addEventListener('click', () => game.restartWave());
  document.getElementById('btn-restart-run').addEventListener('click', () => game.startGame(1));
  document.getElementById('btn-menu').addEventListener('click', () => game.returnToTitle());

  // Pointer & Touch events on canvas
  function getCanvasPos(e) {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    canvas.setPointerCapture?.(e.pointerId);
    const pos = getCanvasPos(e);
    game.onPointerDown(pos.x, pos.y);
  });

  window.addEventListener('pointermove', (e) => {
    const pos = getCanvasPos(e);
    game.onPointerMove(pos.x, pos.y);
  });

  window.addEventListener('pointerup', () => game.onPointerUp());
  window.addEventListener('pointercancel', () => game.onPointerUp());

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
      game.togglePause();
    } else if (e.key === 'm' || e.key === 'M') {
      game.toggleMute();
    } else if (e.key === 'r' || e.key === 'R') {
      if (game.mode === 'playing' || game.mode === 'paused') game.restartWave();
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (game.mode === 'title') {
        e.preventDefault();
        game.startGame(1);
      }
    }
  });

  window.addEventListener('resize', () => game.resize());

  // Start rendering!
  game.startLoop();
})();
