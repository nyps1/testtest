(function () {
  'use strict';

  // Pure visual atmospheric fallback (zero simulated camera/EXIF text) if offline or CSP-restricted
  function makePureFallback(palette) {
    const c = document.createElement('canvas');
    c.width = 960;
    c.height = 640;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 960, 640);
    g.addColorStop(0, palette[0]);
    g.addColorStop(0.55, palette[1]);
    g.addColorStop(1, palette[2]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 960, 640);
    ctx.fillStyle = 'rgba(10, 9, 16, 0.36)';
    ctx.beginPath();
    ctx.moveTo(0, 440); ctx.lineTo(240, 290); ctx.lineTo(480, 385);
    ctx.lineTo(740, 250); ctx.lineTo(960, 370); ctx.lineTo(960, 640);
    ctx.lineTo(0, 640); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(10, 9, 16, 0.68)';
    ctx.beginPath();
    ctx.moveTo(0, 505); ctx.lineTo(310, 398); ctx.lineTo(620, 468);
    ctx.lineTo(960, 392); ctx.lineTo(960, 640); ctx.lineTo(0, 640);
    ctx.closePath(); ctx.fill();
    return c.toDataURL('image/jpeg', 0.86);
  }

  const DEFAULT_MEDIA = {
    heroes: [
      { src: './images/hero-1.webp', alt: 'Photo 1', pal: ['#1e2738', '#5a4a42', '#c97c4b'] },
      { src: './images/hero-2.webp', alt: 'Photo 2', pal: ['#16222e', '#3d5364', '#a89b84'] },
      { src: './images/hero-3.webp', alt: 'Photo 3', pal: ['#1d2b24', '#4a5d43', '#b98552'] }
    ],
    gallery: [
      { src: './images/gal-1.webp', alt: 'Gallery Photo 1', pal: ['#1b1b20', '#43444c', '#91939c'] },
      { src: './images/gal-2.webp', alt: 'Gallery Photo 2', pal: ['#162233', '#395773', '#d69764'] },
      { src: './images/gal-3.webp', alt: 'Gallery Photo 3', pal: ['#18181b', '#383942', '#888a96'] },
      { src: './images/gal-4.webp', alt: 'Gallery Photo 4', pal: ['#2e191b', '#8c3a2b', '#e3964a'] },
      { src: './images/gal-5.webp', alt: 'Gallery Photo 5', pal: ['#1f252d', '#4b6166', '#b2a58c'] },
      { src: './images/gal-6.webp', alt: 'Gallery Photo 6', pal: ['#19191d', '#3f4048', '#82848f'] }
    ]
  };

  const MEDIA = window.__INLINE_MEDIA__ || DEFAULT_MEDIA;

  const $ = (id) => document.getElementById(id);
  const heroStage = $('hero-stage');
  const canvas = $('blueprint-canvas');
  const ambientRim = $('ambient-rim');
  const switcherEl = $('camera-switcher');
  const vfStage = $('viewfinder-stage');
  const mirrorBlackout = $('mirror-blackout');
  const heroPhotosMount = $('hero-photos-mount');
  const idlePrompt = $('idle-prompt');
  const btnEnterVf = $('btn-enter-vf');
  const btnSkip = $('btn-skip');
  const doneHint = $('done-hint');
  const btnReplayFull = $('btn-replay-full');
  const galleryGrid = $('gallery-grid');
  const lightbox = $('lightbox');
  const lbImg = $('lb-img');
  const btnLbClose = $('btn-lb-close');

  const engine = window.createBlueprint3DEngine(canvas);

  function playShutterSound() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = playShutterSound._ctx || (playShutterSound._ctx = new AudioCtx());
      if (ctx.state === 'suspended') ctx.resume();

      const now = ctx.currentTime;
      const bufSize = Math.floor(ctx.sampleRate * 0.045);
      const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufSize * 0.22));
      }
      const noise = ctx.createBufferSource();
      noise.buffer = buf;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1650, now);
      filter.Q.setValueAtTime(1.4, now);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.16, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start(now);
    } catch (_) {}
  }

  // Mount Pure Hero Photos (No simulated camera overlays)
  heroPhotosMount.innerHTML = MEDIA.heroes.map((h, i) => `
    <img class="hero-photo" data-hero-idx="${i}" src="${h.src}" alt="${h.alt}" />
  `).join('');
  const heroImgs = Array.from(heroPhotosMount.querySelectorAll('.hero-photo'));
  heroImgs.forEach((img, i) => {
    img.addEventListener('error', () => {
      if (img.dataset.fb) return;
      img.dataset.fb = '1';
      img.src = makePureFallback(MEDIA.heroes[i].pal);
    });
  });

  // Mount Pure Photo Gallery (Photos Only — Zero Metadata Cards)
  galleryGrid.innerHTML = MEDIA.gallery.map((g, i) => `
    <article class="photo-card" data-gal-idx="${i}" tabindex="0" role="button" aria-label="${g.alt}">
      <div class="photo-card__media">
        <img class="photo-card__img" src="${g.src}" alt="${g.alt}" loading="lazy" />
      </div>
    </article>
  `).join('');

  galleryGrid.querySelectorAll('.photo-card').forEach((card) => {
    const idx = Number(card.dataset.galIdx);
    const g = MEDIA.gallery[idx];
    const img = card.querySelector('img');
    img.addEventListener('error', () => {
      if (img.dataset.fb) return;
      img.dataset.fb = '1';
      img.src = makePureFallback(g.pal);
    });
    const open = () => {
      lbImg.src = img.src;
      lbImg.alt = g.alt;
      lightbox.classList.add('is-open');
    };
    card.addEventListener('click', open);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });
  });

  btnLbClose.addEventListener('click', () => lightbox.classList.remove('is-open'));
  lightbox.addEventListener('click', (e) => { if (e.target === lightbox) lightbox.classList.remove('is-open'); });

  let animState = 'drawing';
  let timers = [];

  function clearAllTimers() {
    timers.forEach((t) => clearTimeout(t));
    timers = [];
  }

  function schedule(fn, ms) {
    const id = setTimeout(fn, ms);
    timers.push(id);
    return id;
  }

  function showHeroSlide(idx) {
    heroImgs.forEach((img, i) => img.classList.toggle('is-active', i === idx));
  }

  function triggerShutterFlash(callback) {
    mirrorBlackout.classList.add('is-closed');
    playShutterSound();
    schedule(() => {
      if (callback) callback();
      mirrorBlackout.classList.remove('is-closed');
    }, 125);
  }

  function startEntranceSequence() {
    if (animState !== 'idle' && animState !== 'drawing') return;
    clearAllTimers();
    animState = 'flipping';

    idlePrompt.classList.remove('is-visible');
    switcherEl.classList.remove('is-visible');
    btnSkip.classList.add('is-visible');

    if (engine) engine.startFlipToRear();

    schedule(() => {
      animState = 'zooming';
      ambientRim.style.opacity = '0.2';
      if (engine) engine.startZoomIntoViewfinder();
      vfStage.classList.add('is-visible');
      requestAnimationFrame(() => vfStage.classList.add('is-expanded'));
    }, 1050);

    schedule(() => {
      animState = 'slideshow';
      triggerShutterFlash(() => showHeroSlide(0));

      schedule(() => triggerShutterFlash(() => showHeroSlide(1)), 1250);
      schedule(() => triggerShutterFlash(() => showHeroSlide(2)), 2500);
      schedule(() => finishIntro(), 3750);
    }, 2050);
  }

  function finishIntro() {
    clearAllTimers();
    animState = 'done';
    if (engine) engine.setDone();

    btnSkip.classList.remove('is-visible');
    idlePrompt.classList.remove('is-visible');
    switcherEl.classList.remove('is-visible');
    mirrorBlackout.classList.remove('is-closed');
    vfStage.classList.add('is-visible', 'is-expanded', 'is-settled');
    showHeroSlide(MEDIA.heroes.length - 1);

    doneHint.classList.add('is-visible');
    document.body.classList.remove('is-scroll-locked');
  }

  function resetTo3DIntro() {
    clearAllTimers();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    document.body.classList.add('is-scroll-locked');

    animState = 'drawing';
    ambientRim.style.opacity = '1';
    vfStage.classList.remove('is-visible', 'is-expanded', 'is-settled');
    doneHint.classList.remove('is-visible');
    btnSkip.classList.remove('is-visible');
    idlePrompt.classList.remove('is-visible');
    switcherEl.classList.add('is-visible');
    heroImgs.forEach((img) => img.classList.remove('is-active'));

    if (engine) engine.replayDraw();
  }

  if (engine) {
    engine.onDrawComplete(() => {
      if (animState === 'drawing') {
        animState = 'idle';
        idlePrompt.classList.add('is-visible');
      }
    });
  }

  heroStage.addEventListener('mousemove', (e) => {
    if (animState !== 'idle' && animState !== 'drawing') return;
    const nx = (e.clientX / window.innerWidth) * 2 - 1;
    const ny = (e.clientY / window.innerHeight) * 2 - 1;
    if (engine) engine.setMouse(nx, ny);
    ambientRim.style.transform = `translate3d(${(-nx * 26).toFixed(1)}px, ${(-ny * 22).toFixed(1)}px, 0)`;
  });

  heroStage.addEventListener('mouseleave', () => {
    if (engine) engine.setMouse(0, 0);
    ambientRim.style.transform = 'translate3d(0, 0, 0)';
  });

  window.addEventListener('wheel', (e) => {
    if ((animState === 'idle' || animState === 'drawing') && e.deltaY > 12) {
      e.preventDefault();
      startEntranceSequence();
    }
  }, { passive: false });

  let touchY = 0;
  window.addEventListener('touchstart', (e) => { touchY = e.touches[0].clientY; }, { passive: true });
  window.addEventListener('touchmove', (e) => {
    if ((animState === 'idle' || animState === 'drawing') && touchY - e.touches[0].clientY > 18) {
      e.preventDefault();
      startEntranceSequence();
    }
  }, { passive: false });

  btnEnterVf.addEventListener('click', startEntranceSequence);
  btnSkip.addEventListener('click', finishIntro);
  btnReplayFull.addEventListener('click', resetTo3DIntro);

  document.querySelectorAll('.cam-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.camera;
      document.querySelectorAll('.cam-btn').forEach((b) => {
        const active = b.dataset.camera === id;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', String(active));
      });
      resetTo3DIntro();
      if (engine) engine.setCamera(id);
    });
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') lightbox.classList.remove('is-open');
  });
})();
