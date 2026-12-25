(function () {
  'use strict';

  const SITE_CONFIG = window.GIBSON_CONFIG || {};
  const R2_PUBLIC_BASE = typeof SITE_CONFIG.r2PublicBase === 'string'
    ? SITE_CONFIG.r2PublicBase.trim().replace(/\/+$/, '')
    : '';
  const USE_R2_HERO = Boolean(R2_PUBLIC_BASE && SITE_CONFIG.useR2Hero);
  const HERO_VERSION_QS = USE_R2_HERO && SITE_CONFIG.heroVersion
    ? `?v=${encodeURIComponent(SITE_CONFIG.heroVersion)}`
    : '';
  const GITHUB_RAW_BASE = (typeof SITE_CONFIG.fallbackRawBase === 'string' && SITE_CONFIG.fallbackRawBase.trim().replace(/\/+$/, ''))
    || 'https://raw.githubusercontent.com/nyps1/GibsonFilm/main/public';
  const ACTIVE_MEDIA_BASE = R2_PUBLIC_BASE || GITHUB_RAW_BASE;

  const THUMBS_BATCH_SIZE = 60;
  const PRINTS_BATCH_SIZE = 12;

  const FALLBACK_HERO_MEDIA = [
    { src: './images/hero-1.webp', alt: 'Photo 1' },
    { src: './images/hero-2.webp', alt: 'Photo 2' },
    { src: './images/hero-3.webp', alt: 'Photo 3' }
  ];

  const HERO_MEDIA = USE_R2_HERO
    ? [1, 2, 3].map((n) => ({
        src: `${R2_PUBLIC_BASE}/images/hero-${n}.webp${HERO_VERSION_QS}`,
        fallbackSrc: `./images/hero-${n}.webp`,
        alt: `Photo ${n}`
      }))
    : FALLBACK_HERO_MEDIA;

  const PRICE_MATRIX = { a5: 480, a4: 780, a3: 1200, a2: 1800 };

  function encodePhotoUrl(rawUrl, overrideBase) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    let encoded = rawUrl;
    try {
      encoded = encodeURI(decodeURI(rawUrl)).replace(/#/g, '%23').replace(/\+/g, '%2B');
    } catch (_) {
      encoded = encodeURI(rawUrl).replace(/#/g, '%23').replace(/\+/g, '%2B');
    }
    if (encoded.startsWith('/images/')) {
      return (overrideBase || ACTIVE_MEDIA_BASE) + encoded;
    }
    return encoded;
  }

  const $ = (id) => document.getElementById(id);

  const reducedMotionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const finePointerMq = window.matchMedia('(hover: hover) and (pointer: fine)');

  // Stage 1: 3D Camera Intro elements
  const introStage = $('intro-stage');
  const canvas = $('blueprint-canvas');
  const switcherEl = $('camera-switcher');
  const vfStage = $('viewfinder-stage');
  const vfFrame = vfStage ? vfStage.querySelector('.viewfinder-frame') : null;
  const mirrorBlackout = $('mirror-blackout');
  const heroPhotosMount = $('hero-photos-mount');
  const idlePrompt = $('idle-prompt');
  const btnEnterVf = $('btn-enter-vf');
  const btnSkip = $('btn-skip');
  const introPreloader = $('intro-preloader');
  const preloaderPct = $('preloader-pct');
  const preloaderFill = $('preloader-fill');

  // Stage 2: Jack Davison Monograph Viewer elements
  const photoStage = $('photo-stage');
  const photoFrame = $('photo-frame');
  const photoThumb = $('photo-thumb');
  const photoMain = $('photo-main');
  const photoMask = $('photo-mask');
  const jdCursor = $('jd-cursor');
  const jdCursorLabel = $('jd-cursor-label');

  // Bottom Navigation (Index — Thumbs) & Bottom Metadata Bar
  const mainHeader = $('main-header');
  const btnOpenIndex = $('btn-open-index');
  const btnOpenThumbs = $('btn-open-thumbs');
  const stageMeta = $('stage-meta');
  const stageSetName = $('stage-set-name');
  const stageCounter = $('stage-counter');
  const counterCurrent = $('counter-current');
  const counterTotal = $('counter-total');

  // Thumbs Contact Sheet Overlay
  const thumbsOverlay = $('thumbs-overlay');
  const thumbsScroll = $('thumbs-scroll');
  const thumbsGrid = $('thumbs-grid');
  const thumbsSentinel = $('thumbs-sentinel');
  const thumbsStatus = $('thumbs-status');
  const thumbsSeriesTitle = $('thumbs-series-title');
  const btnCloseThumbs = $('btn-close-thumbs');

  // Right-Half Index Drawer
  const indexDrawer = $('index-drawer');
  const indexBackdrop = $('index-backdrop');
  const btnCloseIndex = $('btn-close-index');
  const btnReplayCamera = $('btn-replay-camera');
  const worksList = $('works-list');
  const footerYear = $('footer-year');
  const adminTrigger = $('admin-trigger');

  const tabs = {
    works: $('tab-works'),
    about: $('tab-about'),
    prints: $('tab-prints'),
    admin: $('tab-admin')
  };

  // Prints elements
  const printsPreviewImg = $('prints-preview-img');
  const printsPhotoName = $('prints-photo-name');
  const printsSizePills = $('prints-size-pills');
  const printsFinishPills = $('prints-finish-pills');
  const printsPrice = $('prints-price');
  const btnOrderPrint = $('btn-order-print');
  const printsPhotoGrid = $('prints-photo-grid');
  const btnPrintsMore = $('btn-prints-more');

  // Admin elements
  const adminDropzone = $('admin-dropzone');
  const adminFileInput = $('admin-file-input');
  const adminGlobalSection = $('admin-global-section');
  const adminGenerateSection = $('admin-generate-section');
  const adminGlobalCat = $('admin-global-cat');
  const adminGlobalCam = $('admin-global-cam');
  const adminQueueEl = $('admin-queue');
  const btnAdminDownload = $('btn-admin-download');

  if (footerYear) footerYear.textContent = String(new Date().getFullYear());

  // Prevent keyboard focus & pointer leaks into closed overlays and hidden Stage 1/2 controls
  mainHeader.inert = true;
  thumbsOverlay.inert = true;
  indexDrawer.inert = true;
  switcherEl.inert = true;
  idlePrompt.inert = true;
  btnSkip.disabled = true;

  // =========================================================================
  // 1. State
  // =========================================================================
  const state = {
    allPhotos: [],
    categories: [],
    categoryCounts: {},
    activeSeriesId: '',
    activeSeriesName: '',
    activePhotos: [],
    currentIndex: 0,
    // Overlays
    introActive: true,
    thumbsOpen: false,
    thumbsRendered: 0,
    thumbsLoading: false,
    indexOpen: false,
    activeIndexTab: 'works',
    // Prints
    printsVisibleCount: PRINTS_BATCH_SIZE,
    selectedPrintPhoto: null,
    selectedSize: 'a4',
    selectedFinish: 'matte',
    // Admin
    adminQueue: [],
    adminIdCounter: 0
  };

  function syncOverlayBodyState() {
    document.body.classList.toggle('is-index-open', state.indexOpen);
    document.body.classList.toggle('is-overlay-open', state.indexOpen || state.thumbsOpen);
    mainHeader.inert = state.introActive || state.indexOpen || state.thumbsOpen;
  }

  // =========================================================================
  // 2. Stage 1 — Strict Hero Preload Gate & 3D Black-Ink Camera Entrance
  // =========================================================================
  const DEEP_LINK_RE = /^#\/(about|products|prints|admin|thumbs)$/;
  const HAS_DEEP_LINK = DEEP_LINK_RE.test(window.location.hash || '');
  const HERO_WEIGHTS = [0.42, 0.34, 0.24];
  const HERO_PRELOAD_TIMEOUT_MS = 8000;
  const WARM_CACHE_THRESHOLD_MS = 100;

  let archiveStarted = false;
  function ensureArchiveStarted() {
    if (archiveStarted) return;
    archiveStarted = true;
    loadArchive();
  }

  let resolveRoll1Ready = null;
  let roll1ReadySettled = false;
  const roll1FirstPhotoReady = new Promise((resolve) => {
    resolveRoll1Ready = () => {
      if (roll1ReadySettled) return;
      roll1ReadySettled = true;
      resolve();
    };
  });

  // Compile shaders & upload CAD geometry eagerly in standby (frame-0 blank until hero decode)
  const engine = window.createBlueprint3DEngine
    ? window.createBlueprint3DEngine(canvas, { autoStart: false })
    : null;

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
      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start(now);
    } catch (_) {}
  }

  function setSwitcherVisible(visible) {
    const show = Boolean(visible);
    switcherEl.classList.toggle('is-visible', show);
    switcherEl.inert = !show;
    switcherEl.setAttribute('aria-hidden', String(!show));
    if (!show && switcherEl.contains(document.activeElement)) {
      document.activeElement.blur();
    }
  }

  function setIdlePromptVisible(visible) {
    const show = Boolean(visible);
    idlePrompt.classList.toggle('is-visible', show);
    idlePrompt.inert = !show;
    idlePrompt.setAttribute('aria-hidden', String(!show));
    if (!show && idlePrompt.contains(document.activeElement)) {
      document.activeElement.blur();
    }
  }

  function setSkipVisible(visible) {
    const show = Boolean(visible);
    btnSkip.classList.toggle('is-visible', show);
    btnSkip.disabled = !show;
    btnSkip.setAttribute('aria-hidden', String(!show));
    if (!show && document.activeElement === btnSkip) {
      btnSkip.blur();
    }
  }

  let heroImgs = [];
  let heroMounted = false;
  let heroPreloadState = 'idle'; // 'idle' | 'loading' | 'ready'
  let heroLoadedMask = [false, false, false];
  let heroStageProgress = [0, 0, 0];
  let heroPreloadPromise = null;

  let animState = 'preloading'; // 'preloading' | 'drawing' | 'idle' | 'flipping' | 'zooming' | 'slideshow' | 'exiting' | 'done'
  let introCycleToken = 0;
  let timers = [];
  let introShowRaf = 0;
  let preloaderRaf = 0;

  function clearAllTimers() {
    timers.forEach((t) => clearTimeout(t));
    timers = [];
  }

  function schedule(fn, ms) {
    const id = setTimeout(fn, ms);
    timers.push(id);
    return id;
  }

  function delay(ms) {
    return new Promise((resolve) => {
      schedule(resolve, ms);
    });
  }

  function renderPreloaderProgress(value) {
    const clamped = Math.max(0, Math.min(1, value));
    const pct = Math.round(clamped * 100);
    if (preloaderPct) preloaderPct.textContent = `${pct}%`;
    if (preloaderFill) preloaderFill.style.transform = `scaleX(${clamped.toFixed(4)})`;
  }

  function resetPreloaderVisual() {
    if (preloaderRaf) {
      cancelAnimationFrame(preloaderRaf);
      preloaderRaf = 0;
    }
    if (!introPreloader) return;
    introPreloader.classList.remove('is-hidden', 'is-exiting', 'is-fast-exit');
    introPreloader.inert = false;
    introPreloader.setAttribute('aria-hidden', 'false');
    if (preloaderFill) {
      preloaderFill.classList.remove('is-retracting');
      preloaderFill.style.transformOrigin = '';
      preloaderFill.style.transform = 'scaleX(0)';
    }
    if (preloaderPct) preloaderPct.textContent = '0%';
  }

  function hidePreloaderImmediate(fast) {
    if (preloaderRaf) {
      cancelAnimationFrame(preloaderRaf);
      preloaderRaf = 0;
    }
    if (!introPreloader) return;
    if (fast) introPreloader.classList.add('is-fast-exit');
    introPreloader.classList.add('is-hidden');
    introPreloader.inert = true;
    introPreloader.setAttribute('aria-hidden', 'true');
  }

  function mountHeroImages() {
    if (heroMounted) return heroImgs;
    heroMounted = true;
    heroPhotosMount.innerHTML = HERO_MEDIA.map((h, i) => `
      <img class="hero-photo" data-hero-idx="${i}" src="${h.src}" alt="${h.alt}" decoding="async" fetchpriority="high" />
    `).join('');
    heroImgs = Array.from(heroPhotosMount.querySelectorAll('.hero-photo'));
    return heroImgs;
  }

  function waitForHeroImage(img, idx) {
    return new Promise((resolve) => {
      let settled = false;
      let triedFallback = false;
      const fallbackSrc = HERO_MEDIA[idx] && HERO_MEDIA[idx].fallbackSrc;

      const done = (ok) => {
        if (settled) return;
        settled = true;
        heroLoadedMask[idx] = ok;
        heroStageProgress[idx] = 1.0;
        resolve({ idx, ok });
      };

      const decodeAndDone = () => {
        heroStageProgress[idx] = 0.85;
        if (typeof img.decode === 'function') {
          img.decode().then(() => done(true), () => done(img.naturalWidth > 0));
        } else {
          done(true);
        }
      };

      const handleError = () => {
        if (fallbackSrc && !triedFallback) {
          triedFallback = true;
          img.src = fallbackSrc;
          return;
        }
        done(false);
      };

      img.addEventListener('load', () => {
        if (img.naturalWidth > 0) {
          decodeAndDone();
        } else {
          handleError();
        }
      });

      img.addEventListener('error', handleError);

      if (img.complete) {
        if (img.naturalWidth > 0) {
          decodeAndDone();
        } else {
          handleError();
        }
      }
    });
  }

  function startHeroPreloadTask() {
    if (heroPreloadPromise) return heroPreloadPromise;
    heroPreloadState = 'loading';
    const imgs = mountHeroImages();
    const perImagePromises = imgs.map((img, i) => waitForHeroImage(img, i));
    let timeoutId = null;
    const timeoutPromise = new Promise((resolve) => {
      timeoutId = setTimeout(() => resolve('timeout'), HERO_PRELOAD_TIMEOUT_MS);
    });

    heroPreloadPromise = Promise.race([
      Promise.allSettled(perImagePromises),
      timeoutPromise
    ]).then(() => {
      if (timeoutId !== null) clearTimeout(timeoutId);
      heroPreloadState = 'ready';
      ensureArchiveStarted();
    });

    return heroPreloadPromise;
  }

  function beginCameraDrawing(cameraId) {
    if (!state.introActive) return;
    setSwitcherVisible(true);
    setIdlePromptVisible(false);
    setSkipVisible(false);
    if (engine) {
      animState = 'drawing';
      void canvas.offsetWidth;
      if (typeof cameraId === 'string' && cameraId) {
        engine.setCamera(cameraId);
      } else {
        engine.replayDraw();
      }
    } else {
      animState = 'idle';
      setIdlePromptVisible(true);
    }
  }

  function runHeroPreloadAndStart(token, cameraId) {
    if (heroPreloadState === 'ready') {
      hidePreloaderImmediate(true);
      beginCameraDrawing(cameraId);
      return;
    }

    animState = 'preloading';
    setSwitcherVisible(false);
    setIdlePromptVisible(false);
    setSkipVisible(false);
    resetPreloaderVisual();

    const preloadStart = performance.now();
    let allSettled = false;
    let displayProgress = 0;
    let lastTick = 0;
    let exitStarted = false;

    const triggerColdExit = () => {
      if (exitStarted) return;
      exitStarted = true;
      if (token !== introCycleToken || !state.introActive || animState !== 'preloading') return;

      if (reducedMotionMq.matches) {
        hidePreloaderImmediate(true);
        beginCameraDrawing(cameraId);
        return;
      }

      // 120ms poised hold at 100%, then retract hairline right (420ms) & lift header (-6px)
      schedule(() => {
        if (token !== introCycleToken || !state.introActive || animState !== 'preloading') return;
        if (preloaderFill) {
          preloaderFill.style.transformOrigin = 'right center';
          void preloaderFill.offsetWidth;
          preloaderFill.classList.add('is-retracting');
        }
        if (introPreloader) introPreloader.classList.add('is-exiting');

        // At +180ms into retract, dissolve preloader veil, reveal camera switcher, and begin 3D draw
        schedule(() => {
          if (token !== introCycleToken || !state.introActive || animState !== 'preloading') return;
          hidePreloaderImmediate(false);
          beginCameraDrawing(cameraId);
        }, 180);
      }, 120);
    };

    const tickPreloader = (now) => {
      preloaderRaf = 0;
      if (token !== introCycleToken || !state.introActive || animState !== 'preloading') return;

      const elapsed = Math.max(0, now - preloadStart);
      const realWeight =
        heroStageProgress[0] * HERO_WEIGHTS[0] +
        heroStageProgress[1] * HERO_WEIGHTS[1] +
        heroStageProgress[2] * HERO_WEIGHTS[2];

      let target;
      if (allSettled) {
        target = 1.0;
      } else {
        // Gentle asymptotic glide strictly capped below 94% until all 3 hero images settle
        const trickle = 0.16 * (1 - Math.exp(-elapsed / 1200));
        target = Math.min(0.93, realWeight + trickle);
      }

      const dt = lastTick > 0 ? Math.min(0.05, Math.max(0.001, (now - lastTick) / 1000)) : 0.016;
      lastTick = now;

      const speed = allSettled ? 20 : 8;
      const alpha = 1 - Math.exp(-speed * dt);
      displayProgress += (target - displayProgress) * alpha;

      if (!allSettled && displayProgress > 0.93) {
        displayProgress = 0.93;
      }

      if (allSettled && (1 - displayProgress < 0.008 || reducedMotionMq.matches)) {
        displayProgress = 1.0;
        renderPreloaderProgress(1.0);
        triggerColdExit();
        return;
      }

      renderPreloaderProgress(displayProgress);
      preloaderRaf = requestAnimationFrame(tickPreloader);
    };

    preloaderRaf = requestAnimationFrame(tickPreloader);

    startHeroPreloadTask().then(() => {
      const settleElapsed = performance.now() - preloadStart;
      allSettled = true;

      if (token !== introCycleToken || !state.introActive || animState !== 'preloading') return;

      if (reducedMotionMq.matches || settleElapsed <= WARM_CACHE_THRESHOLD_MS) {
        if (preloaderRaf) {
          cancelAnimationFrame(preloaderRaf);
          preloaderRaf = 0;
        }
        displayProgress = 1.0;
        renderPreloaderProgress(1.0);
        hidePreloaderImmediate(true);
        beginCameraDrawing(cameraId);
      } else if (!preloaderRaf && !exitStarted) {
        preloaderRaf = requestAnimationFrame(tickPreloader);
      }
    });
  }

  function getAvailableHeroIndices() {
    const valid = [];
    for (let i = 0; i < heroImgs.length; i++) {
      const img = heroImgs[i];
      if (img && img.complete && img.naturalWidth > 0 && heroLoadedMask[i]) {
        valid.push(i);
      }
    }
    return valid;
  }

  function getViewfinderScaleX() {
    if (!vfFrame) return 1;
    const tx = getComputedStyle(vfFrame).transform;
    if (!tx || tx === 'none') return 1;
    const match = tx.match(/^matrix(?:3d)?\(([^,]+)/);
    if (!match) return 1;
    const scaleX = parseFloat(match[1]);
    return Number.isFinite(scaleX) ? scaleX : 1;
  }

  function hasPendingTransition(el, prop) {
    if (!el || typeof el.getAnimations !== 'function') return false;
    const anims = el.getAnimations();
    for (let i = 0; i < anims.length; i++) {
      const a = anims[i];
      if (a.transitionProperty === prop && (a.pending || a.playState === 'pending' || a.startTime === null)) {
        return true;
      }
    }
    return false;
  }

  function ensureViewfinderExpanded(minScale) {
    if (!vfStage) return;
    const threshold = typeof minScale === 'number' ? minScale : 0.85;
    const hasVisible = vfStage.classList.contains('is-visible');
    const hasExpanded = vfStage.classList.contains('is-expanded');
    const stageOpacity = hasVisible ? parseFloat(getComputedStyle(vfStage).opacity) : 0;
    const needsStageSnap =
      !hasVisible ||
      !Number.isFinite(stageOpacity) ||
      stageOpacity < 0.9 ||
      hasPendingTransition(vfStage, 'opacity');
    const scaleX = hasExpanded ? getViewfinderScaleX() : 0;
    const needsFrameSnap =
      !hasExpanded ||
      scaleX < threshold ||
      hasPendingTransition(vfFrame, 'transform');

    if (needsStageSnap || needsFrameSnap) {
      if (needsStageSnap) vfStage.style.transition = 'none';
      if (needsFrameSnap && vfFrame) vfFrame.style.transition = 'none';
      vfStage.classList.add('is-visible', 'is-expanded');
      void (vfFrame || vfStage).offsetWidth;
      if (needsFrameSnap && vfFrame) vfFrame.style.transition = '';
      if (needsStageSnap) vfStage.style.transition = '';
    } else {
      vfStage.classList.add('is-visible', 'is-expanded');
    }
  }

  function showHeroSlide(idx) {
    heroImgs.forEach((img, i) => {
      img.style.transition = 'none';
      img.classList.toggle('is-active', i === idx);
    });
    if (vfFrame) void vfFrame.offsetWidth;
    heroImgs.forEach((img) => {
      img.style.transition = '';
    });
  }

  function ensurePhotoFrameSettled() {
    if (!photoFrame) return;
    const pfOp = parseFloat(getComputedStyle(photoFrame).opacity);
    const stuck =
      !Number.isFinite(pfOp) ||
      pfOp < 0.99 ||
      hasPendingTransition(photoFrame, 'opacity') ||
      hasPendingTransition(photoFrame, 'transform');
    if (stuck) {
      photoFrame.style.transition = 'none';
      photoFrame.classList.remove('is-stage-prep', 'is-stage-entering', 'is-stage-entering-skip');
      void photoFrame.offsetWidth;
      photoFrame.style.transition = '';
    }
  }

  function triggerShutterFlash(token, cb) {
    if (token !== introCycleToken || animState !== 'slideshow') return;
    mirrorBlackout.classList.add('is-closed');
    playShutterSound();
    schedule(() => {
      if (token !== introCycleToken || animState !== 'slideshow') {
        mirrorBlackout.classList.remove('is-closed');
        return;
      }
      if (cb) cb();
      mirrorBlackout.classList.remove('is-closed');
      if (!reducedMotionMq.matches) {
        schedule(() => {
          if (token !== introCycleToken || animState !== 'slideshow') return;
          if (!mirrorBlackout.classList.contains('is-closed')) {
            const mbOp = parseFloat(getComputedStyle(mirrorBlackout).opacity);
            if (!Number.isFinite(mbOp) || mbOp > 0.05 || hasPendingTransition(mirrorBlackout, 'opacity')) {
              mirrorBlackout.style.transition = 'none';
              void mirrorBlackout.offsetWidth;
              mirrorBlackout.style.transition = '';
            }
          }
        }, 120);
      }
    }, reducedMotionMq.matches ? 20 : 115);
  }

  async function beginCinematicGalleryHandover(token) {
    if (token !== introCycleToken || !state.introActive || animState !== 'slideshow') return;
    ensureArchiveStarted();

    // Bounded <= 450ms decode wait for Roll 1 Photo #1 on #photo-main
    if (!roll1ReadySettled && !reducedMotionMq.matches) {
      await Promise.race([roll1FirstPhotoReady, delay(450)]);
    }
    if (token !== introCycleToken || !state.introActive || animState !== 'slideshow') return;

    ensureViewfinderExpanded(0.995);
    fitCurrentPhotoFrame();
    finishIntro({ mode: 'cinematic' });
  }

  function startEntranceSequence() {
    if (!state.introActive) return;
    if (animState !== 'idle' && animState !== 'drawing') return;
    clearAllTimers();
    const token = introCycleToken;
    animState = 'flipping';

    setIdlePromptVisible(false);
    setSwitcherVisible(false);
    setSkipVisible(true);

    if (engine) engine.startFlipToRear();

    const flipDuration = reducedMotionMq.matches ? 20 : 1000;
    const slideshowStart = reducedMotionMq.matches ? 40 : 1950;

    schedule(() => {
      if (token !== introCycleToken || !state.introActive || animState !== 'flipping') return;
      animState = 'zooming';
      setSwitcherVisible(false);
      if (engine) engine.startZoomIntoViewfinder();
      vfStage.classList.remove('is-exiting');
      vfStage.classList.add('is-visible');
      if (vfFrame) void vfFrame.offsetWidth;
      vfStage.classList.add('is-expanded');
    }, flipDuration);

    schedule(() => {
      if (token !== introCycleToken || !state.introActive || animState !== 'zooming') return;
      animState = 'slideshow';
      setSwitcherVisible(false);
      if (engine) engine.setDone();
      ensureViewfinderExpanded(0.85);

      const validSlides = getAvailableHeroIndices();
      if (validSlides.length === 0) {
        beginCinematicGalleryHandover(token);
        return;
      }

      const slideGap = reducedMotionMq.matches ? 160 : 1150;
      const finalDwell = reducedMotionMq.matches ? 160 : 1350; // 115ms shutter + 1,235ms visible dwell

      validSlides.forEach((heroIdx, step) => {
        const triggerAt = step * slideGap;
        const runSlide = () => {
          if (token !== introCycleToken || !state.introActive || animState !== 'slideshow') return;
          triggerShutterFlash(token, () => {
            ensureViewfinderExpanded(step === 0 ? 0.85 : 0.995);
            showHeroSlide(heroIdx);
          });
        };
        if (triggerAt === 0) {
          runSlide();
        } else {
          schedule(runSlide, triggerAt);
        }
      });

      const endAt = (validSlides.length - 1) * slideGap + finalDwell;
      schedule(() => {
        if (token !== introCycleToken || !state.introActive || animState !== 'slideshow') return;
        beginCinematicGalleryHandover(token);
      }, endAt);
    }, slideshowStart);
  }

  function finishIntro(opts) {
    const mode = (opts && opts.mode) || 'skip';
    const token = ++introCycleToken;

    if (introShowRaf) {
      cancelAnimationFrame(introShowRaf);
      introShowRaf = 0;
    }
    if (preloaderRaf) {
      cancelAnimationFrame(preloaderRaf);
      preloaderRaf = 0;
    }
    clearAllTimers();
    ensureArchiveStarted();

    setSkipVisible(false);
    setIdlePromptVisible(false);
    setSwitcherVisible(false);
    mirrorBlackout.classList.remove('is-closed');
    if (engine) engine.setDone();

    // Instant cut for hash deep links or reduced-motion preference
    if (mode === 'instant' || reducedMotionMq.matches) {
      animState = 'done';
      state.introActive = false;

      hidePreloaderImmediate(true);
      vfStage.classList.remove('is-exiting');
      photoFrame.classList.remove('is-stage-prep', 'is-stage-entering', 'is-stage-entering-skip');
      ensurePhotoFrameSettled();
      document.body.classList.remove('is-intro-active', 'is-stage-revealing');
      syncOverlayBodyState();

      introStage.classList.add('is-hidden');
      if (mode === 'instant') {
        introStage.hidden = true;
      } else {
        schedule(() => {
          if (token === introCycleToken && !state.introActive) {
            introStage.hidden = true;
          }
        }, 20);
      }

      fitCurrentPhotoFrame();
      return;
    }

    // Silky 3-Beat Hero-3 -> Roll 1 Gallery Handover
    if (mode === 'cinematic') {
      animState = 'exiting';
      hidePreloaderImmediate(true);
      fitCurrentPhotoFrame();

      // Beat 1 (0 -> 520ms): Hero #3 exhales into #EAECEB while Skip clears (0 -> 260ms)
      vfStage.classList.add('is-exiting');
      photoFrame.classList.remove('is-stage-entering', 'is-stage-entering-skip');
      photoFrame.classList.add('is-stage-prep');

      // Beat 2 (360 -> 1,140ms): Seamless #EAECEB breath + .photo-frame bloom
      schedule(() => {
        if (token !== introCycleToken) return;
        introStage.classList.add('is-hidden');
        void photoFrame.offsetWidth;
        photoFrame.classList.remove('is-stage-prep');
        photoFrame.classList.add('is-stage-entering');
      }, 360);

      // Beat 3 (580 -> 1,310ms): Staggered #stage-meta & #main-header (+110ms) arrival
      schedule(() => {
        if (token !== introCycleToken) return;
        document.body.classList.remove('is-intro-active');
        document.body.classList.add('is-stage-revealing');
      }, 580);

      // Guard against Blink compositor backlog leaving Beat 2 opacity pending: true
      schedule(() => {
        if (token !== introCycleToken) return;
        if (
          !photoFrame.classList.contains('is-stage-prep') &&
          (hasPendingTransition(photoFrame, 'opacity') || hasPendingTransition(photoFrame, 'transform'))
        ) {
          ensurePhotoFrameSettled();
        }
      }, 620);

      // Unlock interactive gallery at T = 760ms
      schedule(() => {
        if (token !== introCycleToken) return;
        animState = 'done';
        state.introActive = false;
        syncOverlayBodyState();
      }, 760);

      // Hide intro-stage DOM once opacity fade finishes (360 + 480 = 840ms)
      schedule(() => {
        if (token !== introCycleToken || state.introActive) return;
        introStage.hidden = true;
      }, 880);

      // Clean up transient handover classes after Beat 3 completes (690 + 620 = 1,310ms)
      schedule(() => {
        if (token !== introCycleToken) return;
        if (introShowRaf) {
          cancelAnimationFrame(introShowRaf);
          introShowRaf = 0;
        }
        photoFrame.classList.remove('is-stage-prep', 'is-stage-entering', 'is-stage-entering-skip');
        ensurePhotoFrameSettled();
        document.body.classList.remove('is-stage-revealing');
        vfStage.classList.remove('is-exiting');
      }, 1360);
      return;
    }

    // Direct Skip (Skip -> button or Escape — exits cleanly from active state without snapping to Hero #3)
    animState = 'exiting';
    hidePreloaderImmediate(false);
    fitCurrentPhotoFrame();

    photoFrame.classList.remove('is-stage-entering', 'is-stage-entering-skip');
    photoFrame.classList.add('is-stage-prep');

    introShowRaf = requestAnimationFrame(() => {
      introShowRaf = 0;
      if (token !== introCycleToken || state.indexOpen || state.thumbsOpen || introStage.hidden) return;
      introStage.classList.add('is-hidden');
      void photoFrame.offsetWidth;
      photoFrame.classList.remove('is-stage-prep');
      photoFrame.classList.add('is-stage-entering-skip');
    });

    schedule(() => {
      if (token !== introCycleToken) return;
      document.body.classList.remove('is-intro-active');
      document.body.classList.add('is-stage-revealing');
    }, 140);

    schedule(() => {
      if (token !== introCycleToken) return;
      animState = 'done';
      state.introActive = false;
      syncOverlayBodyState();
    }, 240);

    schedule(() => {
      if (token !== introCycleToken) return;
      if (
        !photoFrame.classList.contains('is-stage-prep') &&
        (hasPendingTransition(photoFrame, 'opacity') || hasPendingTransition(photoFrame, 'transform'))
      ) {
        ensurePhotoFrameSettled();
      }
    }, 300);

    schedule(() => {
      if (token !== introCycleToken || state.introActive) return;
      if (introShowRaf) {
        cancelAnimationFrame(introShowRaf);
        introShowRaf = 0;
      }
      introStage.classList.add('is-hidden');
      photoFrame.classList.remove('is-stage-prep');
      introStage.hidden = true;
    }, 520);

    schedule(() => {
      if (token !== introCycleToken) return;
      if (introShowRaf) {
        cancelAnimationFrame(introShowRaf);
        introShowRaf = 0;
      }
      introStage.classList.add('is-hidden');
      introStage.hidden = true;
      photoFrame.classList.remove('is-stage-prep', 'is-stage-entering-skip', 'is-stage-entering');
      ensurePhotoFrameSettled();
      document.body.classList.remove('is-stage-revealing');
      vfStage.classList.remove('is-exiting');
    }, 900);
  }

  function replayCameraIntro(cameraId) {
    closeIndex();
    closeThumbs();
    hideCursor();
    if (introShowRaf) {
      cancelAnimationFrame(introShowRaf);
      introShowRaf = 0;
    }
    if (preloaderRaf) {
      cancelAnimationFrame(preloaderRaf);
      preloaderRaf = 0;
    }
    clearAllTimers();
    const token = ++introCycleToken;

    document.documentElement.classList.remove('is-deep-link');
    document.body.classList.remove('is-stage-revealing');
    photoFrame.classList.remove('is-stage-prep', 'is-stage-entering', 'is-stage-entering-skip');
    ensurePhotoFrameSettled();
    vfStage.style.transition = 'none';
    if (vfFrame) vfFrame.style.transition = 'none';
    mirrorBlackout.style.transition = 'none';
    heroImgs.forEach((img) => {
      img.style.transition = 'none';
      img.classList.remove('is-active');
    });
    vfStage.classList.remove('is-visible', 'is-expanded', 'is-exiting');
    mirrorBlackout.classList.remove('is-closed');
    void (vfFrame || vfStage).offsetWidth;
    if (vfFrame) vfFrame.style.transition = '';
    vfStage.style.transition = '';
    mirrorBlackout.style.transition = '';
    heroImgs.forEach((img) => {
      img.style.transition = '';
    });
    setSkipVisible(false);
    setIdlePromptVisible(false);

    const wasHidden = introStage.hidden || introStage.classList.contains('is-hidden');
    state.introActive = true;
    document.body.classList.add('is-intro-active');
    syncOverlayBodyState();

    if (wasHidden) {
      introStage.classList.add('is-hidden');
      introStage.hidden = false;
      void introStage.offsetWidth;
      introShowRaf = requestAnimationFrame(() => {
        introShowRaf = requestAnimationFrame(() => {
          introShowRaf = 0;
          if (token === introCycleToken && state.introActive) {
            introStage.classList.remove('is-hidden');
          }
        });
      });
    } else {
      introStage.hidden = false;
      introStage.classList.remove('is-hidden');
    }

    if (heroPreloadState === 'ready') {
      hidePreloaderImmediate(true);
      beginCameraDrawing(cameraId);
    } else {
      runHeroPreloadAndStart(token, cameraId);
    }
  }

  if (engine) {
    engine.onDrawComplete(() => {
      if (animState === 'drawing' && state.introActive) {
        animState = 'idle';
        setIdlePromptVisible(true);
      }
    });
  }

  introStage.addEventListener('mousemove', (e) => {
    if (!state.introActive) return;
    if (animState !== 'idle' && animState !== 'drawing') return;
    const nx = (e.clientX / window.innerWidth) * 2 - 1;
    const ny = (e.clientY / window.innerHeight) * 2 - 1;
    if (engine) engine.setMouse(nx, ny);
  });

  introStage.addEventListener('mouseleave', () => {
    if (engine) engine.setMouse(0, 0);
  });

  btnEnterVf.addEventListener('click', startEntranceSequence);
  btnSkip.addEventListener('click', () => finishIntro({ mode: 'skip' }));
  btnReplayCamera.addEventListener('click', () => replayCameraIntro());

  document.querySelectorAll('.cam-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!state.introActive || animState === 'preloading') return;
      const id = btn.dataset.camera;
      document.querySelectorAll('.cam-btn').forEach((b) => {
        const active = b.dataset.camera === id;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', String(active));
      });
      // Switching camera models NEVER re-triggers the preloader
      replayCameraIntro(id);
    });
  });

  // =========================================================================
  // 3. Stage 2 — Jack Davison Single-Photo Monograph Viewer
  // =========================================================================
  let currentPhotoAspect = 1.5;

  function fitCurrentPhotoFrame() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let availH;
    let availW;

    if (vh <= 500) {
      availH = Math.max(160, vh - 104);
      availW = Math.max(180, vw - 48);
    } else if (vw <= 640) {
      availH = Math.max(180, vh - 144);
      availW = Math.max(180, vw - 40);
    } else if (vw <= 960) {
      availH = Math.max(200, vh - 176);
      availW = Math.max(200, vw - 80);
    } else {
      availH = Math.max(200, vh - 192);
      availW = Math.max(200, vw - 120);
    }

    const ar = currentPhotoAspect || 1.5;
    let w = availH * ar;
    let h = availH;

    if (w > availW) {
      w = availW;
      h = availW / ar;
    }

    photoFrame.style.width = `${Math.round(w)}px`;
    photoFrame.style.height = `${Math.round(h)}px`;
  }

  function updateStageMeta() {
    const total = state.activePhotos.length;
    const num = total > 0 ? state.currentIndex + 1 : 0;
    stageSetName.textContent = state.activeSeriesName;
    if (total > 0) {
      counterCurrent.textContent = String(num);
      counterTotal.textContent = String(total);
      stageCounter.classList.remove('is-empty');
      stageCounter.setAttribute('aria-label', `${num} of ${total}`);
    } else {
      counterCurrent.textContent = '';
      counterTotal.textContent = '';
      stageCounter.classList.add('is-empty');
      stageCounter.removeAttribute('aria-label');
    }
  }

  const preloadedUrls = new Set();

  function getNavigableCategories() {
    return state.categories.filter((c) => (state.categoryCounts[c.id] || 0) > 0);
  }

  function getAdjacentSeriesId(step) {
    const rolls = getNavigableCategories();
    if (rolls.length <= 1) return null;
    const curIdx = rolls.findIndex((c) => c.id === state.activeSeriesId);
    if (curIdx < 0) return rolls[0].id;
    return rolls[(curIdx + step + rolls.length) % rolls.length].id;
  }

  function getPhotosBySeriesId(seriesId) {
    if (!seriesId) return [];
    return state.allPhotos.filter((p) => p.category === seriesId);
  }

  function queuePreloadUrl(src) {
    if (!src || preloadedUrls.has(src)) return;
    if (preloadedUrls.size >= 240) {
      const oldest = preloadedUrls.values().next().value;
      preloadedUrls.delete(oldest);
    }
    preloadedUrls.add(src);
    const img = new Image();
    img.decoding = 'async';
    img.src = src;
  }

  function preloadAround(idx) {
    const total = state.activePhotos.length;
    if (total === 0) return;

    let nextRollPhotos = null;
    let prevRollPhotos = null;

    [1, 2, 3, -1].forEach((offset) => {
      const targetIdx = idx + offset;
      if (targetIdx >= 0 && targetIdx < total) {
        const p = state.activePhotos[targetIdx];
        if (p) queuePreloadUrl(p.src);
      } else if (targetIdx >= total) {
        if (nextRollPhotos === null) {
          const nextId = getAdjacentSeriesId(1);
          nextRollPhotos = nextId ? getPhotosBySeriesId(nextId) : [];
        }
        const spillIdx = targetIdx - total;
        const p = nextRollPhotos[spillIdx];
        if (p) queuePreloadUrl(p.src);
      } else {
        if (prevRollPhotos === null) {
          const prevId = getAdjacentSeriesId(-1);
          prevRollPhotos = prevId ? getPhotosBySeriesId(prevId) : [];
        }
        const spillIdx = prevRollPhotos.length + targetIdx;
        const p = prevRollPhotos[spillIdx];
        if (p) queuePreloadUrl(p.src);
      }
    });
  }

  let renderToken = 0;
  let lqipDelayTimer = null;
  let maskSafetyTimer = null;

  function renderCurrentPhoto(isSeriesSwitch) {
    const photo = state.activePhotos[state.currentIndex];
    if (!photo) return;

    const token = ++renderToken;
    clearTimeout(lqipDelayTimer);
    clearTimeout(maskSafetyTimer);

    const isInitialIntroWarmup = state.introActive && !roll1ReadySettled;
    if (!state.introActive && !roll1ReadySettled) {
      resolveRoll1Ready();
    }

    // Trust photo.aspectRatio (Rolls 12 & 20 have stale JSON width/height)
    currentPhotoAspect = Number(photo.aspectRatio) || 1.5;
    fitCurrentPhotoFrame();
    updateStageMeta();

    const useMask = Boolean(isSeriesSwitch) && !reducedMotionMq.matches && !state.introActive;
    let maskUnmasked = !useMask;

    function revealMask() {
      if (maskUnmasked) return;
      maskUnmasked = true;
      clearTimeout(maskSafetyTimer);
      photoMask.classList.remove('is-covered');
      photoMask.classList.add('is-revealing');
    }

    if (useMask) {
      photoMask.classList.remove('is-revealing');
      photoMask.classList.add('is-covered');
      maskSafetyTimer = setTimeout(() => {
        if (token !== renderToken) return;
        revealMask();
      }, 1200);
    } else {
      photoMask.classList.remove('is-covered', 'is-revealing');
    }

    // Clear old sharp frame cleanly so old photo never ghosts over new LQIP
    photoMain.style.transition = 'none';
    photoMain.classList.remove('is-loaded');
    photoThumb.classList.add('is-hidden');

    // Delay blurred LQIP by 60ms so preloaded/cached frames resolve cleanly without blur flash
    lqipDelayTimer = setTimeout(() => {
      if (token !== renderToken) return;
      if (photo.thumb) {
        photoThumb.src = photo.thumb;
        photoThumb.classList.remove('is-hidden');
      } else {
        photoThumb.src = '';
        photoThumb.classList.add('is-hidden');
      }
    }, 60);

    const loader = new Image();
    loader.decoding = 'async';

    const finishDisplay = () => {
      if (token !== renderToken) return;
      clearTimeout(lqipDelayTimer);

      if (loader.naturalWidth && loader.naturalHeight) {
        const natAR = loader.naturalWidth / loader.naturalHeight;
        if (Math.abs(natAR - currentPhotoAspect) > 0.01) {
          currentPhotoAspect = natAR;
          fitCurrentPhotoFrame();
        }
      }

      photoMain.src = photo.src;
      photoMain.alt = photo.title || 'Photograph';

      const commitDisplay = () => {
        if (token !== renderToken) return;
        if (useMask && !maskUnmasked) {
          photoMain.style.transition = 'none';
          photoMain.classList.add('is-loaded');
          photoThumb.classList.add('is-hidden');
          requestAnimationFrame(() => {
            if (token !== renderToken) return;
            photoMain.style.transition = '';
            revealMask();
          });
        } else {
          void photoMain.offsetWidth;
          photoMain.style.transition = '';
          requestAnimationFrame(() => {
            if (token !== renderToken) return;
            photoMain.classList.add('is-loaded');
            photoThumb.classList.add('is-hidden');
            revealMask();
          });
        }

        if (isInitialIntroWarmup) {
          resolveRoll1Ready();
          preloadAround(state.currentIndex);
        }
      };

      if (isInitialIntroWarmup && typeof photoMain.decode === 'function') {
        photoMain.decode().catch(() => {}).then(commitDisplay);
      } else {
        commitDisplay();
      }
    };

    loader.onload = () => {
      if (token !== renderToken) return;
      if (typeof loader.decode === 'function') {
        loader.decode().catch(() => {}).then(finishDisplay);
      } else {
        finishDisplay();
      }
    };

    loader.onerror = () => {
      if (token !== renderToken) return;
      clearTimeout(lqipDelayTimer);
      photoMain.style.transition = '';
      photoMain.classList.remove('is-loaded');
      if (photo.thumb) {
        photoThumb.src = photo.thumb;
        photoThumb.classList.remove('is-hidden');
      }
      revealMask();
      if (isInitialIntroWarmup) {
        resolveRoll1Ready();
        preloadAround(state.currentIndex);
      }
    };

    loader.src = photo.src;

    if (!isInitialIntroWarmup) {
      preloadAround(state.currentIndex);
    }
    highlightCurrentThumb();
  }

  function nextPhoto() {
    const total = state.activePhotos.length;
    if (total === 0) return;
    if (state.currentIndex + 1 < total) {
      state.currentIndex += 1;
      renderCurrentPhoto(false);
      return;
    }
    const nextSeriesId = getAdjacentSeriesId(1);
    if (nextSeriesId && nextSeriesId !== state.activeSeriesId) {
      selectSeries(nextSeriesId, true, 0);
    } else if (total > 1) {
      state.currentIndex = 0;
      renderCurrentPhoto(false);
    }
  }

  function prevPhoto() {
    const total = state.activePhotos.length;
    if (total === 0) return;
    if (state.currentIndex > 0) {
      state.currentIndex -= 1;
      renderCurrentPhoto(false);
      return;
    }
    const prevSeriesId = getAdjacentSeriesId(-1);
    if (prevSeriesId && prevSeriesId !== state.activeSeriesId) {
      selectSeries(prevSeriesId, true, 'last');
    } else if (total > 1) {
      state.currentIndex = total - 1;
      renderCurrentPhoto(false);
    }
  }

  let lastSwipeTime = 0;

  // Click on Monograph Stage: synced 50/50 split (left half = prev, right half = next)
  photoStage.addEventListener('click', (e) => {
    if (state.introActive || state.indexOpen || state.thumbsOpen) return;
    if (performance.now() - lastSwipeTime < 350) return;
    if (e.target && e.target.closest('button, a')) return;
    if (e.clientY >= cachedBarTop || (cachedTopBarBottom > 0 && e.clientY <= cachedTopBarBottom)) return;
    if (e.clientX < window.innerWidth * 0.5) {
      prevPhoto();
    } else {
      nextPhoto();
    }
  });

  // Mouse wheel navigation (on Intro -> enters Gallery; on Monograph Stage -> flips frames smoothly)
  let lastWheelTime = 0;
  window.addEventListener('wheel', (e) => {
    if (state.introActive) {
      if ((animState === 'idle' || animState === 'drawing') && e.deltaY > 12) {
        e.preventDefault();
        startEntranceSequence();
      }
      return;
    }

    if (state.indexOpen || state.thumbsOpen) return;

    const now = performance.now();
    if (Math.abs(e.deltaY) < 14 || now - lastWheelTime < 280) return;
    lastWheelTime = now;

    if (e.deltaY > 0) nextPhoto();
    else prevPhoto();
  }, { passive: false });

  // Touch swipe navigation (Intro swipe up -> enter; Photo stage swipe left/right -> next/prev)
  let touchX = 0;
  let touchY = 0;
  window.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    touchX = e.touches[0].clientX;
    touchY = e.touches[0].clientY;
  }, { passive: true });

  window.addEventListener('touchmove', (e) => {
    if (!state.introActive || e.touches.length !== 1) return;
    if ((animState === 'idle' || animState === 'drawing') && touchY - e.touches[0].clientY > 18) {
      e.preventDefault();
      startEntranceSequence();
    }
  }, { passive: false });

  photoStage.addEventListener('touchend', (e) => {
    if (state.introActive || state.indexOpen || state.thumbsOpen) return;
    if (!e.changedTouches || e.changedTouches.length === 0) return;
    const dx = e.changedTouches[0].clientX - touchX;
    const dy = e.changedTouches[0].clientY - touchY;
    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 42) {
      lastSwipeTime = performance.now();
      if (dx < 0) nextPhoto();
      else prevPhoto();
    }
  }, { passive: true });

  // =========================================================================
  // 4. Smooth rAF-Lerped Directional Pointer Cursor (Desktop Fine Pointer Only)
  // =========================================================================
  let cursorVisible = false;
  let cursorRafId = 0;
  let cursorLastTime = 0;
  let curX = 0;
  let curY = 0;
  let targetX = 0;
  let targetY = 0;
  let cursorZone = '';
  let cachedCursorW = 44;
  let cachedBarTop = window.innerHeight - 80;
  let cachedTopBarBottom = 0;

  function canUseCustomCursor() {
    return finePointerMq.matches && !reducedMotionMq.matches && window.innerWidth > 640;
  }

  function updateCachedCursorBounds() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let barH;
    if (vh <= 500) {
      barH = stageMeta ? Math.max(44, stageMeta.offsetHeight) : 44;
      cachedTopBarBottom = 44;
    } else if (vw <= 640) {
      barH = stageMeta ? Math.max(56, stageMeta.offsetHeight) : 56;
      cachedTopBarBottom = 60;
    } else if (vw <= 960) {
      barH = 72;
      cachedTopBarBottom = 0;
    } else {
      barH = 80;
      cachedTopBarBottom = 0;
    }
    cachedBarTop = vh - barH;
    if (cursorZone) {
      cachedCursorW = jdCursor.offsetWidth || 44;
    }
  }

  updateCachedCursorBounds();

  function hideCursor() {
    cursorVisible = false;
    if (cursorRafId) {
      cancelAnimationFrame(cursorRafId);
      cursorRafId = 0;
    }
    jdCursor.classList.remove('is-visible');
    photoStage.classList.remove('has-custom-cursor');
  }

  function tickCursor(now) {
    if (!cursorVisible) {
      cursorRafId = 0;
      return;
    }
    const dt = Math.min(0.05, Math.max(0.001, (now - cursorLastTime) / 1000));
    cursorLastTime = now;

    const dx = targetX - curX;
    const dy = targetY - curY;
    if (Math.abs(dx) < 0.1 && Math.abs(dy) < 0.1) {
      curX = targetX;
      curY = targetY;
      jdCursor.style.transform = `translate3d(${curX.toFixed(2)}px, ${curY.toFixed(2)}px, 0)`;
      cursorRafId = 0;
      return;
    }

    const alpha = 1 - Math.exp(-16 * dt);
    curX += dx * alpha;
    curY += dy * alpha;
    jdCursor.style.transform = `translate3d(${curX.toFixed(2)}px, ${curY.toFixed(2)}px, 0)`;
    cursorRafId = requestAnimationFrame(tickCursor);
  }

  function startCursorLoop() {
    if (cursorRafId || !cursorVisible) return;
    cursorLastTime = performance.now();
    cursorRafId = requestAnimationFrame(tickCursor);
  }

  photoStage.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || !canUseCustomCursor() || state.introActive || state.indexOpen || state.thumbsOpen) {
      if (cursorVisible) hideCursor();
      return;
    }

    if (e.clientY >= cachedBarTop || (cachedTopBarBottom > 0 && e.clientY <= cachedTopBarBottom)) {
      if (cursorVisible) hideCursor();
      return;
    }

    const nextZone = e.clientX < window.innerWidth * 0.5 ? 'Prev' : 'Next';
    if (nextZone !== cursorZone) {
      cursorZone = nextZone;
      jdCursorLabel.textContent = nextZone;
      cachedCursorW = jdCursor.offsetWidth || 44;
    }

    let tx = e.clientX + 14;
    if (tx + cachedCursorW > window.innerWidth - 16) {
      tx = Math.max(16, e.clientX - cachedCursorW - 14);
    }
    const ty = e.clientY - 11;
    targetX = tx;
    targetY = ty;

    if (!cursorVisible) {
      curX = targetX;
      curY = targetY;
      jdCursor.style.transform = `translate3d(${curX.toFixed(2)}px, ${curY.toFixed(2)}px, 0)`;
      cursorVisible = true;
      photoStage.classList.add('has-custom-cursor');
      jdCursor.classList.add('is-visible');
    }

    startCursorLoop();
  });

  photoStage.addEventListener('mouseleave', hideCursor);
  mainHeader.addEventListener('mouseenter', hideCursor);
  window.addEventListener('blur', hideCursor);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hideCursor();
  });

  if (typeof reducedMotionMq.addEventListener === 'function') {
    reducedMotionMq.addEventListener('change', () => {
      if (reducedMotionMq.matches) hideCursor();
    });
  }

  window.addEventListener('resize', () => {
    fitCurrentPhotoFrame();
    updateCachedCursorBounds();
    if (!canUseCustomCursor()) hideCursor();
  });

  // =========================================================================
  // 5. Full-Screen Archival Contact Sheet Overlay (Thumbs — Choreographed Veil)
  // =========================================================================
  let thumbsObserver = null;
  let thumbsToken = 0;
  let thumbsRevealTimers = [];
  let thumbsResetTimer = null;

  function clearThumbsTimers() {
    thumbsRevealTimers.forEach((id) => clearTimeout(id));
    thumbsRevealTimers = [];
    if (thumbsResetTimer) {
      clearTimeout(thumbsResetTimer);
      thumbsResetTimer = null;
    }
  }

  function initThumbsObserver() {
    if (!('IntersectionObserver' in window)) return;
    thumbsObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting && state.thumbsOpen) {
            renderNextThumbsBatch(true);
          }
        });
      },
      { root: thumbsScroll, rootMargin: '250px 0px 250px 0px', threshold: 0 }
    );
    thumbsObserver.observe(thumbsSentinel);
  }

  function updateThumbsStatus() {
    const total = state.activePhotos.length;
    const loaded = state.thumbsRendered;
    if (total === 0) {
      thumbsStatus.textContent = 'No photographs';
    } else if (loaded < total) {
      thumbsStatus.textContent = `${loaded.toLocaleString()} / ${total.toLocaleString()} — Scroll for more`;
    } else {
      thumbsStatus.textContent = `${total.toLocaleString()} photographs`;
    }
  }

  function renderNextThumbsBatch(immediateReveal) {
    if (state.thumbsLoading) return;
    if (state.thumbsRendered >= state.activePhotos.length) {
      updateThumbsStatus();
      return;
    }

    state.thumbsLoading = true;
    const start = state.thumbsRendered;
    const end = Math.min(start + THUMBS_BATCH_SIZE, state.activePhotos.length);
    const frag = document.createDocumentFragment();
    const newCells = [];
    const revealNow = Boolean(immediateReveal) || start > 0 || reducedMotionMq.matches;

    for (let i = start; i < end; i++) {
      const p = state.activePhotos[i];
      const ar = Number(p.aspectRatio) || 1.5;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'thumb-cell' + (i === state.currentIndex ? ' is-current' : '') + (reducedMotionMq.matches ? ' is-revealed' : '');
      btn.dataset.idx = String(i);
      btn.setAttribute('aria-label', `Frame ${i + 1}`);

      const box = document.createElement('div');
      box.className = 'thumb-box';
      box.style.paddingTop = `${((1 / ar) * 100).toFixed(2)}%`;

      let lqip = null;
      if (p.thumb) {
        lqip = document.createElement('img');
        lqip.className = 'thumb-lqip';
        lqip.src = p.thumb;
        lqip.alt = '';
        lqip.setAttribute('aria-hidden', 'true');
        box.appendChild(lqip);
      }

      const full = document.createElement('img');
      full.className = 'thumb-full';
      full.src = p.src;
      full.alt = p.title || `Photograph ${i + 1}`;
      full.loading = 'lazy';
      full.decoding = 'async';

      const revealFull = () => {
        full.classList.add('is-loaded');
        if (lqip) lqip.classList.add('is-hidden');
      };
      const onLoaded = () => {
        if (typeof full.decode === 'function') {
          full.decode().then(revealFull, revealFull);
        } else {
          revealFull();
        }
      };
      full.addEventListener('load', onLoaded, { once: true });
      if (full.complete && full.naturalWidth > 0) onLoaded();

      box.appendChild(full);
      btn.appendChild(box);

      btn.addEventListener('click', () => {
        state.currentIndex = i;
        renderCurrentPhoto(false);
        closeThumbs();
      });

      frag.appendChild(btn);
      newCells.push(btn);
    }

    thumbsGrid.appendChild(frag);
    state.thumbsRendered = end;
    state.thumbsLoading = false;
    updateThumbsStatus();

    if (revealNow && !reducedMotionMq.matches) {
      requestAnimationFrame(() => {
        newCells.forEach((cell) => cell.classList.add('is-revealed'));
      });
    }
  }

  function scheduleThumbsReveal(token) {
    const cells = Array.from(thumbsGrid.querySelectorAll('.thumb-cell'));
    if (cells.length === 0) return;

    if (reducedMotionMq.matches) {
      cells.forEach((cell) => cell.classList.add('is-revealed'));
      return;
    }

    cells.forEach((cell) => cell.classList.remove('is-revealed'));

    const startId = setTimeout(() => {
      if (token !== thumbsToken || !state.thumbsOpen) return;
      cells.forEach((cell) => {
        const idx = Number(cell.dataset.idx);
        if (idx === state.currentIndex) {
          cell.classList.add('is-revealed');
        } else {
          const delay = 60 + Math.random() * 340;
          const id = setTimeout(() => {
            if (token !== thumbsToken || !state.thumbsOpen) return;
            cell.classList.add('is-revealed');
          }, delay);
          thumbsRevealTimers.push(id);
        }
      });
    }, 200);
    thumbsRevealTimers.push(startId);
  }

  function highlightCurrentThumb() {
    thumbsGrid.querySelectorAll('.thumb-cell.is-current').forEach((el) => el.classList.remove('is-current'));
    const match = thumbsGrid.querySelector(`.thumb-cell[data-idx="${state.currentIndex}"]`);
    if (match) match.classList.add('is-current');
  }

  function resetThumbsGrid() {
    clearThumbsTimers();
    thumbsGrid.innerHTML = '';
    thumbsScroll.scrollTop = 0;
    state.thumbsRendered = 0;
    thumbsSeriesTitle.textContent = state.activePhotos.length
      ? `${state.activeSeriesName} (${state.activePhotos.length})`
      : state.activeSeriesName;
  }

  function openThumbs() {
    if (state.indexOpen) closeIndex();
    if (introShowRaf) {
      cancelAnimationFrame(introShowRaf);
      introShowRaf = 0;
      if (!state.introActive) introStage.classList.add('is-hidden');
    }
    document.body.classList.remove('is-stage-revealing');
    photoFrame.classList.remove('is-stage-prep', 'is-stage-entering', 'is-stage-entering-skip');
    hideCursor();
    clearThumbsTimers();
    const token = ++thumbsToken;

    state.thumbsOpen = true;
    thumbsSeriesTitle.textContent = state.activePhotos.length
      ? `${state.activeSeriesName} (${state.activePhotos.length})`
      : state.activeSeriesName;

    if (state.thumbsRendered === 0) {
      renderNextThumbsBatch(false);
    }
    highlightCurrentThumb();

    thumbsOverlay.inert = false;
    thumbsOverlay.setAttribute('aria-hidden', 'false');
    thumbsOverlay.classList.add('is-open');
    syncOverlayBodyState();

    scheduleThumbsReveal(token);
  }

  function closeThumbs() {
    if (!state.thumbsOpen && !thumbsOverlay.classList.contains('is-open')) return;
    clearThumbsTimers();
    const token = ++thumbsToken;

    state.thumbsOpen = false;
    thumbsOverlay.classList.remove('is-open');
    thumbsOverlay.inert = true;
    thumbsOverlay.setAttribute('aria-hidden', 'true');
    syncOverlayBodyState();

    const resetDelay = reducedMotionMq.matches ? 20 : 740;
    thumbsResetTimer = setTimeout(() => {
      thumbsResetTimer = null;
      if (token !== thumbsToken || state.thumbsOpen) return;
      thumbsGrid.querySelectorAll('.thumb-cell.is-revealed').forEach((el) => el.classList.remove('is-revealed'));
    }, resetDelay);
  }

  thumbsScroll.addEventListener('scroll', () => {
    if (!state.thumbsOpen) return;
    if (thumbsScroll.scrollTop + thumbsScroll.clientHeight >= thumbsScroll.scrollHeight - 350) {
      renderNextThumbsBatch(true);
    }
  }, { passive: true });

  thumbsOverlay.addEventListener('click', (e) => {
    if (!state.thumbsOpen) return;
    if (e.target === thumbsScroll && e.clientX >= thumbsScroll.clientWidth) return;
    if (e.target && e.target.closest('.thumb-cell, .thumbs-footer')) return;
    closeThumbs();
  });

  btnOpenThumbs.addEventListener('click', openThumbs);
  btnCloseThumbs.addEventListener('click', closeThumbs);

  // =========================================================================
  // 6. Right-Half Archival Index Drawer (Works / About / Prints / Admin)
  // =========================================================================
  const indexBodyEl = document.querySelector('.index-body');
  let tabToken = 0;
  let tabSwitchTimer = null;

  function applyIndexTabNow(tabName) {
    state.activeIndexTab = tabName;
    if (indexBodyEl) indexBodyEl.scrollTop = 0;
    Object.keys(tabs).forEach((key) => {
      const active = key === tabName;
      tabs[key].classList.remove('is-fading-out');
      tabs[key].hidden = !active;
      tabs[key].classList.toggle('is-active', active);
    });
    document.querySelectorAll('.index-nav__tab[data-tab]').forEach((btn) => {
      const active = btn.dataset.tab === tabName;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });

    if (tabName === 'prints') {
      syncSelectedPrintPhoto();
      renderPrintsGrid();
    } else if (tabName === 'admin') {
      populateAdminCategories();
      renderAdminQueue();
    }
  }

  function setIndexTab(tabName, shouldFade) {
    const animate = Boolean(shouldFade) && state.indexOpen && !reducedMotionMq.matches && tabName !== state.activeIndexTab;
    const token = ++tabToken;
    clearTimeout(tabSwitchTimer);

    if (!animate) {
      applyIndexTabNow(tabName);
      return;
    }

    const prevTabEl = tabs[state.activeIndexTab];
    state.activeIndexTab = tabName;

    document.querySelectorAll('.index-nav__tab[data-tab]').forEach((btn) => {
      const active = btn.dataset.tab === tabName;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });

    if (prevTabEl && !prevTabEl.hidden) {
      prevTabEl.classList.add('is-fading-out');
    }

    tabSwitchTimer = setTimeout(() => {
      if (token !== tabToken) return;
      if (indexBodyEl) indexBodyEl.scrollTop = 0;
      Object.keys(tabs).forEach((key) => {
        const active = key === tabName;
        tabs[key].hidden = !active;
        tabs[key].classList.toggle('is-active', active);
        tabs[key].classList.toggle('is-fading-out', active);
      });

      if (tabName === 'prints') {
        syncSelectedPrintPhoto();
        renderPrintsGrid();
      } else if (tabName === 'admin') {
        populateAdminCategories();
        renderAdminQueue();
      }

      requestAnimationFrame(() => {
        if (token !== tabToken) return;
        tabs[tabName].classList.remove('is-fading-out');
      });
    }, 160);
  }

  let indexOpenSettled = false;
  let indexSettleTimer = null;

  function openIndex(tabName) {
    if (state.thumbsOpen) closeThumbs();
    if (introShowRaf) {
      cancelAnimationFrame(introShowRaf);
      introShowRaf = 0;
      if (!state.introActive) introStage.classList.add('is-hidden');
    }
    document.body.classList.remove('is-stage-revealing');
    photoFrame.classList.remove('is-stage-prep', 'is-stage-entering', 'is-stage-entering-skip');
    hideCursor();
    clearTimeout(indexSettleTimer);
    indexOpenSettled = false;

    state.indexOpen = true;
    indexDrawer.classList.remove('is-peeking');
    setIndexTab(tabName || state.activeIndexTab || 'works', false);
    indexDrawer.inert = false;
    indexDrawer.setAttribute('aria-hidden', 'false');
    indexDrawer.classList.add('is-open');
    syncOverlayBodyState();

    indexSettleTimer = setTimeout(() => {
      indexSettleTimer = null;
      if (state.indexOpen) indexOpenSettled = true;
    }, reducedMotionMq.matches ? 20 : 820);
  }

  function closeIndex() {
    if (!state.indexOpen && !indexDrawer.classList.contains('is-open')) return;
    clearTimeout(indexSettleTimer);
    indexSettleTimer = null;
    indexOpenSettled = false;

    state.indexOpen = false;
    indexDrawer.classList.remove('is-peeking', 'is-open');
    indexDrawer.inert = true;
    indexDrawer.setAttribute('aria-hidden', 'true');
    syncOverlayBodyState();
  }

  function triggerIndexBackdropPeek() {
    if (!state.indexOpen || !indexOpenSettled || reducedMotionMq.matches || window.innerWidth <= 960 || !finePointerMq.matches) return;
    indexDrawer.classList.add('is-peeking');
  }

  indexBackdrop.addEventListener('mouseenter', triggerIndexBackdropPeek);
  indexBackdrop.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    triggerIndexBackdropPeek();
  });

  indexBackdrop.addEventListener('mouseleave', () => {
    indexDrawer.classList.remove('is-peeking');
  });

  function renderWorksList() {
    const items = [];
    state.categories.forEach((cat) => {
      const count = state.categoryCounts[cat.id] || 0;
      const active = state.activeSeriesId === cat.id;
      items.push(`
        <li>
          <button type="button" class="works-item ${active ? 'is-active' : ''}" data-series-id="${cat.id}">
            <span>${cat.name}</span>
            <span class="works-item__count">${count}</span>
          </button>
        </li>
      `);
    });

    worksList.innerHTML = items.join('');
    worksList.querySelectorAll('.works-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.seriesId;
        selectSeries(id, true);
        closeIndex();
      });
    });
  }

  function selectSeries(seriesId, isSeriesSwitch, startIndex) {
    let targetId = seriesId || state.categories[0]?.id || '1-北大武';
    let photos = state.allPhotos.filter((p) => p.category === targetId);

    if (photos.length === 0 && state.categories.length > 0) {
      const fallbackCat = state.categories.find((c) => (state.categoryCounts[c.id] || 0) > 0);
      if (fallbackCat) {
        targetId = fallbackCat.id;
        photos = state.allPhotos.filter((p) => p.category === targetId);
      }
    }

    const changed = Boolean(isSeriesSwitch) && state.activeSeriesId !== '' && state.activeSeriesId !== targetId;
    const cat = state.categories.find((c) => c.id === targetId);

    let initialIdx = 0;
    if (photos.length > 0) {
      if (startIndex === 'last') {
        initialIdx = photos.length - 1;
      } else if (typeof startIndex === 'number' && Number.isFinite(startIndex)) {
        initialIdx = Math.max(0, Math.min(photos.length - 1, Math.floor(startIndex)));
      }
    }

    state.activeSeriesId = targetId;
    state.activeSeriesName = cat ? cat.name : targetId;
    state.activePhotos = photos;
    state.currentIndex = initialIdx;
    state.selectedPrintPhoto = null;

    resetThumbsGrid();
    if (state.thumbsOpen) {
      renderNextThumbsBatch(false);
      highlightCurrentThumb();
      scheduleThumbsReveal(++thumbsToken);
    }
    renderWorksList();
    if (state.indexOpen) {
      if (state.activeIndexTab === 'prints') {
        syncSelectedPrintPhoto();
        renderPrintsGrid();
      } else if (state.activeIndexTab === 'admin') {
        populateAdminCategories();
        renderAdminQueue();
      }
    }
    renderCurrentPhoto(changed);
  }

  btnOpenIndex.addEventListener('click', () => openIndex('works'));
  btnCloseIndex.addEventListener('click', closeIndex);
  indexBackdrop.addEventListener('click', closeIndex);

  document.querySelectorAll('.index-nav__tab[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => setIndexTab(btn.dataset.tab, true));
  });

  // =========================================================================
  // 7. Restored Prints Configurator inside Index Drawer
  // =========================================================================
  function updatePrintPrice() {
    const price = PRICE_MATRIX[state.selectedSize] || 780;
    printsPrice.textContent = `NT$ ${price.toLocaleString()}`;
  }

  function syncSelectedPrintPhoto() {
    const photo = state.selectedPrintPhoto || state.activePhotos[state.currentIndex] || state.allPhotos[0];
    if (!photo) return;
    state.selectedPrintPhoto = photo;
    printsPreviewImg.src = photo.src;
    printsPreviewImg.alt = photo.title || 'Selected photograph';
    printsPhotoName.textContent = photo.title || `${state.activeSeriesName} #${state.currentIndex + 1}`;
  }

  function renderPrintsGrid() {
    const list = state.allPhotos.slice(0, state.printsVisibleCount);
    printsPhotoGrid.innerHTML = list.map((p) => {
      const sel = state.selectedPrintPhoto && state.selectedPrintPhoto.id === p.id;
      return `
        <button type="button" class="prints-thumb ${sel ? 'is-selected' : ''}" data-print-id="${p.id}">
          <img src="${p.src}" alt="${p.title || ''}" loading="lazy" />
        </button>
      `;
    }).join('');

    printsPhotoGrid.querySelectorAll('.prints-thumb').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.printId);
        const found = state.allPhotos.find((p) => p.id === id);
        if (!found) return;
        state.selectedPrintPhoto = found;
        syncSelectedPrintPhoto();
        renderPrintsGrid();
      });
    });

    btnPrintsMore.hidden = state.printsVisibleCount >= state.allPhotos.length;
  }

  btnPrintsMore.addEventListener('click', () => {
    state.printsVisibleCount += PRINTS_BATCH_SIZE;
    renderPrintsGrid();
  });

  printsSizePills.querySelectorAll('[data-size]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedSize = btn.dataset.size;
      printsSizePills.querySelectorAll('[data-size]').forEach((b) => {
        b.classList.toggle('is-active', b.dataset.size === state.selectedSize);
      });
      updatePrintPrice();
    });
  });

  printsFinishPills.querySelectorAll('[data-finish]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedFinish = btn.dataset.finish;
      printsFinishPills.querySelectorAll('[data-finish]').forEach((b) => {
        b.classList.toggle('is-active', b.dataset.finish === state.selectedFinish);
      });
    });
  });

  btnOrderPrint.addEventListener('click', () => {
    window.open('https://www.instagram.com/yan_foo0o0o00oto9raph/', '_blank', 'noopener,noreferrer');
  });

  // =========================================================================
  // 8. Restored Admin Uploader (Hidden Triple-Click Trigger in About)
  // =========================================================================
  function getAdminCats() {
    return state.categories.length > 0
      ? state.categories
      : [{ id: 'landscape', name: 'Landscape' }, { id: 'street', name: 'Street' }];
  }

  function populateAdminCategories() {
    const cats = getAdminCats();
    adminGlobalCat.innerHTML = '<option value="">— keep individual —</option>' +
      cats.map((c) => `<option value="${c.id}">${c.name}</option>`).join('');
  }

  function renderAdminQueue() {
    const has = state.adminQueue.length > 0;
    adminGlobalSection.hidden = !has;
    adminGenerateSection.hidden = !has;
    if (!has) {
      adminQueueEl.innerHTML = '';
      return;
    }

    const cats = getAdminCats();
    adminQueueEl.innerHTML = state.adminQueue.map((item, idx) => `
      <div class="admin-row" data-q="${idx}">
        <img src="${item.previewUrl}" alt="${item.filename}" />
        <div class="admin-row__fields">
          <input type="text" data-f="title" value="${item.title.replace(/"/g, '&quot;')}" />
          <div class="admin-row__sub">
            <select data-f="category">
              ${cats.map((c) => `<option value="${c.id}" ${item.category === c.id ? 'selected' : ''}>${c.name}</option>`).join('')}
            </select>
            <select data-f="camera">
              <option value="canon-a1" ${item.camera === 'canon-a1' ? 'selected' : ''}>Canon A1</option>
              <option value="genba-kantoku" ${item.camera === 'genba-kantoku' ? 'selected' : ''}>GENBA KANTOKU</option>
              <option value="fuji-s700" ${item.camera === 'fuji-s700' ? 'selected' : ''}>Fuji S700</option>
            </select>
          </div>
        </div>
        <button type="button" class="admin-row__rm" data-rm="${idx}" aria-label="Remove">✕</button>
      </div>
    `).join('');

    adminQueueEl.querySelectorAll('.admin-row').forEach((row) => {
      const idx = Number(row.dataset.q);
      row.querySelector('[data-f="title"]').addEventListener('input', (e) => { state.adminQueue[idx].title = e.target.value; });
      row.querySelector('[data-f="category"]').addEventListener('change', (e) => { state.adminQueue[idx].category = e.target.value; });
      row.querySelector('[data-f="camera"]').addEventListener('change', (e) => { state.adminQueue[idx].camera = e.target.value; });
      row.querySelector('[data-rm]').addEventListener('click', () => {
        URL.revokeObjectURL(state.adminQueue[idx].previewUrl);
        state.adminQueue.splice(idx, 1);
        renderAdminQueue();
      });
    });
  }

  function addAdminFiles(files) {
    const defCat = getAdminCats()[0]?.id || 'landscape';
    for (const file of files) {
      if (!file.type.startsWith('image/')) continue;
      state.adminQueue.push({
        id: `up-${++state.adminIdCounter}`,
        file,
        filename: file.name,
        title: file.name.replace(/\.[^.]+$/, '').replace(/[-_]/g, ' '),
        category: adminGlobalCat.value || defCat,
        camera: adminGlobalCam.value || 'canon-a1',
        previewUrl: URL.createObjectURL(file)
      });
    }
    renderAdminQueue();
  }

  adminDropzone.addEventListener('click', () => adminFileInput.click());
  adminDropzone.addEventListener('dragover', (e) => { e.preventDefault(); adminDropzone.classList.add('is-dragging'); });
  adminDropzone.addEventListener('dragleave', (e) => { e.preventDefault(); adminDropzone.classList.remove('is-dragging'); });
  adminDropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    adminDropzone.classList.remove('is-dragging');
    addAdminFiles(e.dataTransfer.files);
  });
  adminFileInput.addEventListener('change', (e) => addAdminFiles(e.target.files));
  adminGlobalCat.addEventListener('change', () => {
    if (!adminGlobalCat.value) return;
    state.adminQueue.forEach((i) => { i.category = adminGlobalCat.value; });
    renderAdminQueue();
  });
  adminGlobalCam.addEventListener('change', () => {
    if (!adminGlobalCam.value) return;
    state.adminQueue.forEach((i) => { i.camera = adminGlobalCam.value; });
    renderAdminQueue();
  });

  btnAdminDownload.addEventListener('click', () => {
    const existing = state.allPhotos.map((p) => {
      const copy = { ...p, src: p.rawSrc || p.src };
      delete copy.rawSrc;
      return copy;
    });
    const maxSort = existing.reduce((max, p) => Math.max(max, p.sortOrder || 0), 0);
    const added = state.adminQueue.map((item, idx) => {
      const webpName = item.filename.replace(/\s+/g, '-').toLowerCase().replace(/\.[^.]+$/, '.webp');
      const sortOrder = maxSort + idx + 1;
      return {
        id: sortOrder,
        src: `/images/gallery/${webpName}`,
        title: item.title,
        category: item.category,
        camera: item.camera,
        thumb: '',
        width: 1920,
        height: 1280,
        aspectRatio: 1.5,
        sortOrder
      };
    });
    const blob = new Blob([JSON.stringify({ categories: getAdminCats(), photos: [...existing, ...added] }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'photos.json';
    a.click();
    URL.revokeObjectURL(url);
  });

  // Triple-click hidden admin trigger
  let adminClicks = 0;
  let adminTimer = null;
  if (adminTrigger) {
    adminTrigger.addEventListener('contextmenu', (e) => e.preventDefault());
    adminTrigger.addEventListener('click', () => {
      adminClicks++;
      if (adminClicks === 1) {
        adminTimer = setTimeout(() => { adminClicks = 0; }, 1000);
      } else if (adminClicks >= 3) {
        clearTimeout(adminTimer);
        adminClicks = 0;
        setIndexTab('admin', true);
      }
    });
  }

  // =========================================================================
  // 9. Global Keyboard Shortcuts & Hash Deep Links
  // =========================================================================
  window.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA')) {
      return;
    }

    if (e.key === 'Escape') {
      if (state.indexOpen) closeIndex();
      else if (state.thumbsOpen) closeThumbs();
      else if (state.introActive && animState !== 'exiting') finishIntro({ mode: 'skip' });
      return;
    }

    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (state.introActive || state.indexOpen || state.thumbsOpen) return;

    if (e.key === 'ArrowRight') {
      e.preventDefault();
      nextPhoto();
    } else if (e.key === ' ') {
      if (e.target && e.target.closest('button, a, [role="button"]')) return;
      e.preventDefault();
      nextPhoto();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      prevPhoto();
    } else if (e.key === 't' || e.key === 'T') {
      openThumbs();
    } else if (e.key === 'i' || e.key === 'I') {
      openIndex('works');
    }
  });

  function checkInitialHash() {
    const h = (window.location.hash || '').replace(/^#/, '');
    if (h === '/about') {
      if (state.introActive) finishIntro({ mode: 'instant' });
      openIndex('about');
    } else if (h === '/products' || h === '/prints') {
      if (state.introActive) finishIntro({ mode: 'instant' });
      openIndex('prints');
    } else if (h === '/admin') {
      if (state.introActive) finishIntro({ mode: 'instant' });
      openIndex('admin');
    } else if (h === '/thumbs') {
      if (state.introActive) finishIntro({ mode: 'instant' });
      openThumbs();
    }
  }

  // =========================================================================
  // 10. Bootstrap — Load Full 1,548-Photo Archive (Boot directly to Roll 1)
  // =========================================================================
  async function loadArchive() {
    try {
      let data = null;
      let mediaBase = ACTIVE_MEDIA_BASE;

      if (R2_PUBLIC_BASE) {
        try {
          const r2Res = await fetch(`${R2_PUBLIC_BASE}/data/photos.json`, { cache: 'no-cache' });
          if (!r2Res.ok) throw new Error(`HTTP ${r2Res.status}`);
          data = await r2Res.json();
        } catch (r2Err) {
          console.warn('[GibsonFilm] Could not load R2 archive, falling back to bundled photos.json:', r2Err);
          mediaBase = GITHUB_RAW_BASE;
        }
      }

      if (!data) {
        const res = await fetch('./data/photos.json');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        data = await res.json();
        mediaBase = GITHUB_RAW_BASE;
      }

      if (data && typeof data.aboutImage === 'string' && data.aboutImage.trim()) {
        const aboutImgEl = document.querySelector('.about-portrait');
        if (aboutImgEl) {
          aboutImgEl.addEventListener('error', () => {
            aboutImgEl.src = './images/about/about-me.jpg';
          }, { once: true });
          aboutImgEl.src = encodePhotoUrl(data.aboutImage.trim(), mediaBase);
        }
      }

      const rawPhotos = Array.isArray(data) ? data : (data.photos || []);
      const rawCategories = Array.isArray(data)
        ? [...new Set(rawPhotos.map((p) => p.category).filter(Boolean))].map((id) => ({ id, name: id }))
        : (data.categories || []);

      state.allPhotos = rawPhotos
        .map((p) => ({
          ...p,
          rawSrc: p.src,
          src: encodePhotoUrl(p.src, mediaBase)
        }))
        .sort((a, b) => (a.sortOrder ?? 99999) - (b.sortOrder ?? 99999));

      const counts = {};
      state.allPhotos.forEach((p) => {
        if (p.category) counts[p.category] = (counts[p.category] || 0) + 1;
      });
      state.categoryCounts = counts;
      state.categories = rawCategories.filter((c) => c.id !== 'all');
      populateAdminCategories();

      const firstSeriesId = state.categories[0]?.id || '1-北大武';
      selectSeries(firstSeriesId, false);
      checkInitialHash();
    } catch (err) {
      console.error('[GibsonFilm] Failed to load archive:', err);
      stageSetName.textContent = 'Gibson Film';
      resolveRoll1Ready();
      if (HAS_DEEP_LINK) checkInitialHash();
    }
  }

  initThumbsObserver();
  if (HAS_DEEP_LINK) {
    finishIntro({ mode: 'instant' });
    ensureArchiveStarted();
  } else {
    runHeroPreloadAndStart(introCycleToken);
  }
})();
