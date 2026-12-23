(function () {
  'use strict';

  const GITHUB_RAW_BASE = 'https://raw.githubusercontent.com/nyps1/GibsonFilm/main/public';
  const BATCH_SIZE = 36;
  const PRODUCTS_BATCH = 12;

  const HERO_MEDIA = [
    { src: './images/hero-1.webp', alt: 'Photo 1', pal: ['#1e2738', '#5a4a42', '#c97c4b'] },
    { src: './images/hero-2.webp', alt: 'Photo 2', pal: ['#16222e', '#3d5364', '#a89b84'] },
    { src: './images/hero-3.webp', alt: 'Photo 3', pal: ['#1d2b24', '#4a5d43', '#b98552'] }
  ];

  function encodePhotoUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    let encoded = rawUrl;
    try {
      encoded = encodeURI(decodeURI(rawUrl)).replace(/#/g, '%23').replace(/\+/g, '%2B');
    } catch (_) {
      encoded = encodeURI(rawUrl).replace(/#/g, '%23').replace(/\+/g, '%2B');
    }
    if (encoded.startsWith('/images/')) {
      return GITHUB_RAW_BASE + encoded;
    }
    return encoded;
  }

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
    return c.toDataURL('image/jpeg', 0.85);
  }

  function shuffleArray(list) {
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function getBaseHeight() {
    const w = window.innerWidth;
    if (w <= 600) return 150;
    if (w <= 1024) return 220;
    return 280;
  }

  const $ = (id) => document.getElementById(id);

  // Header & Navigation elements
  const headerSentinel = $('header-sentinel');
  const appHeader = $('app-header');
  const btnMobileMenu = $('btn-mobile-menu');
  const mobileMenu = $('mobile-menu');
  const btnFloatingTop = $('btn-floating-top');
  const footerYear = $('footer-year');
  const adminTrigger = $('admin-trigger');

  // View containers
  const views = {
    gallery: $('view-gallery'),
    about: $('view-about'),
    products: $('view-products'),
    admin: $('view-admin')
  };

  // Hero / Route B 3D Entrance elements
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
  const btnScrollGallery = $('btn-scroll-gallery');
  const btnReplayFull = $('btn-replay-full');

  // Gallery & Infinite Scroll elements
  const archiveGallery = $('archive-gallery');
  const categoryFilterList = $('category-filter-list');
  const galleryHeading = $('gallery-heading');
  const galleryCount = $('gallery-count');
  const galleryGrid = $('gallery-grid');
  const galleryEmpty = $('gallery-empty');
  const gallerySentinel = $('gallery-sentinel');
  const galleryLoader = $('gallery-loader');
  const galleryLoaderText = $('gallery-loader-text');
  const btnLoadMore = $('btn-load-more');
  const galleryEnd = $('gallery-end');
  const galleryEndText = $('gallery-end-text');
  const btnGalleryTop = $('btn-gallery-top');

  // Lightbox elements
  const lightbox = $('lightbox');
  const lightboxStage = $('lightbox-stage');
  const lbImg = $('lb-img');
  const btnLbClose = $('btn-lb-close');
  const btnLbPrev = $('btn-lb-prev');
  const btnLbNext = $('btn-lb-next');

  // Products elements
  const productsPhotoGrid = $('products-photo-grid');
  const btnProductsMore = $('btn-products-more');
  const productsConfig = $('products-config');
  const productsPreviewImg = $('products-preview-img');
  const productsPhotoName = $('products-photo-name');
  const productsSizePills = $('products-size-pills');
  const productsFinishPills = $('products-finish-pills');
  const productsPrice = $('products-price');
  const btnOrderPrint = $('btn-order-print');

  // Admin elements
  const adminDropzone = $('admin-dropzone');
  const adminFileInput = $('admin-file-input');
  const adminGlobalSection = $('admin-global-section');
  const adminQueueSection = $('admin-queue-section');
  const adminGenerateSection = $('admin-generate-section');
  const adminEmpty = $('admin-empty');
  const adminGlobalCat = $('admin-global-cat');
  const adminGlobalCam = $('admin-global-cam');
  const adminQueueEl = $('admin-queue');
  const adminQueueBadge = $('admin-queue-badge');
  const btnAdminDownload = $('btn-admin-download');

  if (footerYear) footerYear.textContent = String(new Date().getFullYear());

  // =========================================================================
  // 1. Global State
  // =========================================================================
  const state = {
    allPhotos: [],
    discoverPhotos: [],
    categories: [],
    activeCategory: 'random',
    filteredPhotos: [],
    renderedCount: 0,
    isLoadingBatch: false,
    currentView: 'gallery',
    hasCompletedIntro: false,
    lightboxOpen: false,
    lightboxIndex: 0,
    // Products state
    productsVisibleCount: PRODUCTS_BATCH,
    selectedProductPhoto: null,
    selectedSize: 'a4',
    selectedFinish: 'matte',
    // Admin queue
    adminQueue: [],
    adminIdCounter: 0
  };

  const PRICE_MATRIX = { a5: 480, a4: 780, a3: 1200, a2: 1800 };

  // =========================================================================
  // 2. Route B 3D Blueprint Engine & Entrance Sequence
  // =========================================================================
  const engine = window.createBlueprint3DEngine ? window.createBlueprint3DEngine(canvas) : null;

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

  // Mount Pure Hero Photos (Zero Simulated Camera Overlays)
  heroPhotosMount.innerHTML = HERO_MEDIA.map((h, i) => `
    <img class="hero-photo" data-hero-idx="${i}" src="${h.src}" alt="${h.alt}" />
  `).join('');
  const heroImgs = Array.from(heroPhotosMount.querySelectorAll('.hero-photo'));
  heroImgs.forEach((img, i) => {
    img.addEventListener('error', () => {
      if (img.dataset.fb) return;
      img.dataset.fb = '1';
      img.src = makePureFallback(HERO_MEDIA[i].pal);
    });
  });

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
    if (state.currentView !== 'gallery') return;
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
    state.hasCompletedIntro = true;
    if (engine) engine.setDone();

    btnSkip.classList.remove('is-visible');
    idlePrompt.classList.remove('is-visible');
    switcherEl.classList.remove('is-visible');
    mirrorBlackout.classList.remove('is-closed');
    vfStage.classList.add('is-visible', 'is-expanded', 'is-settled');
    showHeroSlide(HERO_MEDIA.length - 1);

    doneHint.classList.add('is-visible');
    document.body.classList.remove('is-scroll-locked');

    // Ensure gallery batch check runs once unlocked
    requestAnimationFrame(() => checkSentinelVisibility());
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
      if (animState === 'drawing' && state.currentView === 'gallery') {
        animState = 'idle';
        idlePrompt.classList.add('is-visible');
      }
    });
  }

  heroStage.addEventListener('mousemove', (e) => {
    if (state.currentView !== 'gallery') return;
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
    if (state.currentView === 'gallery' && (animState === 'idle' || animState === 'drawing') && e.deltaY > 12) {
      e.preventDefault();
      startEntranceSequence();
    }
  }, { passive: false });

  let touchStartY = 0;
  window.addEventListener('touchstart', (e) => {
    touchStartY = e.touches[0].clientY;
  }, { passive: true });

  window.addEventListener('touchmove', (e) => {
    if (state.currentView === 'gallery' && (animState === 'idle' || animState === 'drawing') && touchStartY - e.touches[0].clientY > 18) {
      e.preventDefault();
      startEntranceSequence();
    }
  }, { passive: false });

  btnEnterVf.addEventListener('click', startEntranceSequence);
  btnSkip.addEventListener('click', finishIntro);
  btnReplayFull.addEventListener('click', resetTo3DIntro);
  btnScrollGallery.addEventListener('click', (e) => {
    e.preventDefault();
    archiveGallery.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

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

  // =========================================================================
  // 3. Continuous Infinite-Scroll Gallery (All 1,548 Photographs)
  // =========================================================================
  let cardRevealObserver = null;
  let sentinelObserver = null;

  function initObservers() {
    if ('IntersectionObserver' in window) {
      cardRevealObserver = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              entry.target.classList.add('is-revealed');
              cardRevealObserver.unobserve(entry.target);
            }
          });
        },
        { rootMargin: '0px 0px 80px 0px', threshold: 0.02 }
      );

      sentinelObserver = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting && state.currentView === 'gallery') {
              renderNextBatch();
            }
          });
        },
        { rootMargin: '900px 0px 900px 0px', threshold: 0 }
      );
      sentinelObserver.observe(gallerySentinel);

      if (headerSentinel) {
        const headerObs = new IntersectionObserver(
          ([entry]) => {
            appHeader.classList.toggle('app-header--scrolled', !entry.isIntersecting);
          },
          { threshold: 0 }
        );
        headerObs.observe(headerSentinel);
      }
    }
  }

  function updateGalleryStatus() {
    const total = state.filteredPhotos.length;
    const loaded = state.renderedCount;
    const hasMore = loaded < total;

    galleryEmpty.hidden = total > 0;
    galleryLoader.hidden = !hasMore;
    btnLoadMore.hidden = !hasMore;
    galleryEnd.hidden = hasMore || total === 0;

    if (hasMore) {
      galleryLoaderText.textContent = `Showing ${loaded.toLocaleString()} of ${total.toLocaleString()} photographs · Scroll for more`;
    } else if (total > 0) {
      galleryEndText.textContent = `All ${total.toLocaleString()} photographs loaded`;
    }
  }

  function createPhotoCardElement(photo, indexInFiltered) {
    const baseH = getBaseHeight();
    const ar = Number(photo.aspectRatio) || 1.5;

    const item = document.createElement('div');
    item.className = 'gallery-grid__item';
    item.dataset.ar = String(ar);
    item.style.flexGrow = String(ar);
    item.style.flexBasis = `${(baseH * ar).toFixed(1)}px`;
    item.style.height = `${baseH}px`;

    const card = document.createElement('article');
    card.className = 'photo-card';
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', `View photograph ${indexInFiltered + 1}`);

    const wrap = document.createElement('div');
    wrap.className = 'photo-card__image-wrapper';

    let thumbEl = null;
    if (photo.thumb) {
      thumbEl = document.createElement('img');
      thumbEl.className = 'photo-card__thumb';
      thumbEl.src = photo.thumb;
      thumbEl.alt = '';
      thumbEl.setAttribute('aria-hidden', 'true');
      wrap.appendChild(thumbEl);
    }

    const img = document.createElement('img');
    img.className = 'photo-card__full';
    img.src = photo.src;
    img.alt = photo.title || 'Photograph';
    img.loading = 'lazy';
    img.decoding = 'async';

    const markLoaded = () => {
      img.classList.add('photo-card__full--visible');
      if (thumbEl) thumbEl.classList.add('photo-card__thumb--hidden');
    };
    img.addEventListener('load', markLoaded);
    if (img.complete && img.naturalWidth > 0) markLoaded();

    wrap.appendChild(img);
    card.appendChild(wrap);
    item.appendChild(card);

    const open = () => openLightbox(indexInFiltered);
    card.addEventListener('click', open);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });

    if (cardRevealObserver) {
      cardRevealObserver.observe(card);
    } else {
      card.classList.add('is-revealed');
    }

    return item;
  }

  function renderNextBatch() {
    if (state.isLoadingBatch) return;
    if (state.renderedCount >= state.filteredPhotos.length) {
      updateGalleryStatus();
      return;
    }

    state.isLoadingBatch = true;
    const start = state.renderedCount;
    const end = Math.min(start + BATCH_SIZE, state.filteredPhotos.length);
    const frag = document.createDocumentFragment();

    for (let i = start; i < end; i++) {
      frag.appendChild(createPhotoCardElement(state.filteredPhotos[i], i));
    }

    galleryGrid.appendChild(frag);
    state.renderedCount = end;
    state.isLoadingBatch = false;
    updateGalleryStatus();
  }

  function checkSentinelVisibility() {
    if (state.currentView !== 'gallery') return;
    if (state.renderedCount >= state.filteredPhotos.length) return;
    const rect = gallerySentinel.getBoundingClientRect();
    if (rect.top <= window.innerHeight + 900) {
      renderNextBatch();
    }
  }

  function updateGridItemHeights() {
    const baseH = getBaseHeight();
    galleryGrid.querySelectorAll('.gallery-grid__item').forEach((item) => {
      const ar = Number(item.dataset.ar) || 1.5;
      item.style.flexBasis = `${(baseH * ar).toFixed(1)}px`;
      item.style.height = `${baseH}px`;
    });
  }

  function renderCategoryPills() {
    const existing = categoryFilterList.querySelectorAll('.category-filter__pill');
    if (existing.length === state.categories.length + 1) {
      existing.forEach((btn) => {
        const active = state.activeCategory === btn.dataset.catId;
        btn.classList.toggle('category-filter__pill--active', active);
        btn.setAttribute('aria-selected', String(active));
      });
      return;
    }

    const pills = [
      { id: 'random', name: 'Discover' },
      ...state.categories
    ];

    categoryFilterList.innerHTML = pills.map((cat) => {
      const active = state.activeCategory === cat.id;
      return `
        <li class="category-filter__item" role="presentation">
          <button
            type="button"
            role="tab"
            class="category-filter__pill ${active ? 'category-filter__pill--active' : ''}"
            data-cat-id="${cat.id}"
            aria-selected="${active}"
          >${cat.name}</button>
        </li>
      `;
    }).join('');

    categoryFilterList.querySelectorAll('.category-filter__pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.catId;
        selectCategory(id, true);
      });
    });
  }

  function selectCategory(categoryId, allowReshuffle) {
    if (categoryId === 'random' && state.activeCategory === 'random' && allowReshuffle) {
      state.discoverPhotos = shuffleArray(state.allPhotos);
    }
    state.activeCategory = categoryId || 'random';

    if (state.activeCategory === 'random' || state.activeCategory === 'all') {
      state.filteredPhotos = state.discoverPhotos;
      galleryHeading.textContent = 'Gallery';
    } else {
      state.filteredPhotos = state.allPhotos.filter((p) => p.category === state.activeCategory);
      const cat = state.categories.find((c) => c.id === state.activeCategory);
      galleryHeading.textContent = cat ? cat.name : state.activeCategory;
    }

    const total = state.filteredPhotos.length;
    galleryCount.textContent = `${total.toLocaleString()} photograph${total !== 1 ? 's' : ''}`;

    // Reset grid and load first batch
    galleryGrid.innerHTML = '';
    state.renderedCount = 0;
    renderCategoryPills();
    renderNextBatch();
  }

  btnLoadMore.addEventListener('click', renderNextBatch);
  btnGalleryTop.addEventListener('click', () => {
    archiveGallery.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // Backup scroll listener for continuous infinite scroll & floating back-to-top
  window.addEventListener('scroll', () => {
    btnFloatingTop.classList.toggle('is-visible', window.scrollY > 900);
    checkSentinelVisibility();
  }, { passive: true });

  btnFloatingTop.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(updateGridItemHeights, 120);
  });

  // =========================================================================
  // 4. Pure Fullscreen Lightbox (Prev / Next / Keyboard / Swipe / Preload)
  // =========================================================================
  function preloadAdjacent(index) {
    const total = state.filteredPhotos.length;
    if (total <= 1) return;
    const prevIdx = (index - 1 + total) % total;
    const nextIdx = (index + 1) % total;
    [prevIdx, nextIdx].forEach((idx) => {
      const photo = state.filteredPhotos[idx];
      if (photo && photo.src) {
        const pre = new Image();
        pre.src = photo.src;
      }
    });
  }

  function renderLightboxPhoto() {
    const photo = state.filteredPhotos[state.lightboxIndex];
    if (!photo) return;
    lbImg.src = photo.src;
    lbImg.alt = photo.title || 'Photograph';
    const multi = state.filteredPhotos.length > 1;
    btnLbPrev.hidden = !multi;
    btnLbNext.hidden = !multi;
    preloadAdjacent(state.lightboxIndex);
  }

  function openLightbox(index) {
    if (index < 0 || index >= state.filteredPhotos.length) return;
    state.lightboxOpen = true;
    state.lightboxIndex = index;
    renderLightboxPhoto();
    lightbox.classList.add('is-open');
    document.body.style.overflow = 'hidden';
  }

  function closeLightbox() {
    state.lightboxOpen = false;
    lightbox.classList.remove('is-open');
    document.body.style.overflow = '';
  }

  function prevLightboxPhoto() {
    const total = state.filteredPhotos.length;
    if (total <= 1) return;
    state.lightboxIndex = (state.lightboxIndex - 1 + total) % total;
    renderLightboxPhoto();
  }

  function nextLightboxPhoto() {
    const total = state.filteredPhotos.length;
    if (total <= 1) return;
    state.lightboxIndex = (state.lightboxIndex + 1) % total;
    renderLightboxPhoto();
  }

  btnLbClose.addEventListener('click', closeLightbox);
  btnLbPrev.addEventListener('click', (e) => { e.stopPropagation(); prevLightboxPhoto(); });
  btnLbNext.addEventListener('click', (e) => { e.stopPropagation(); nextLightboxPhoto(); });
  lightbox.addEventListener('click', (e) => {
    if (e.target === lightbox) closeLightbox();
  });

  let lbSwipeX = 0, lbSwipeY = 0, lbSwiping = false;
  lightboxStage.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    lbSwipeX = e.clientX;
    lbSwipeY = e.clientY;
    lbSwiping = true;
  });
  lightboxStage.addEventListener('pointerup', (e) => {
    if (!lbSwiping) return;
    lbSwiping = false;
    const dx = e.clientX - lbSwipeX;
    const dy = e.clientY - lbSwipeY;
    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 50) {
      if (dx < 0) nextLightboxPhoto();
      else prevLightboxPhoto();
    }
  });
  lightboxStage.addEventListener('pointercancel', () => { lbSwiping = false; });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (state.lightboxOpen) closeLightbox();
      closeMobileMenu();
      return;
    }
    if (!state.lightboxOpen) return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      prevLightboxPhoto();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      nextLightboxPhoto();
    }
  });

  // =========================================================================
  // 5. Restored Products View (Fine Art Prints Configurator)
  // =========================================================================
  function updateProductPrice() {
    const price = PRICE_MATRIX[state.selectedSize] || 780;
    productsPrice.textContent = `NT$ ${price.toLocaleString()}`;
  }

  function renderProductsGrid() {
    const list = state.allPhotos.slice(0, state.productsVisibleCount);
    if (list.length === 0) {
      productsPhotoGrid.innerHTML = '<p style="color:var(--color-paragraph)">Loading photographs…</p>';
      btnProductsMore.hidden = true;
      return;
    }

    productsPhotoGrid.innerHTML = list.map((p) => {
      const selected = state.selectedProductPhoto && state.selectedProductPhoto.id === p.id;
      return `
        <button type="button" class="products-photo-card ${selected ? 'is-selected' : ''}" data-prod-id="${p.id}">
          <img src="${p.src}" alt="${p.title || ''}" class="products-photo-card__img" loading="lazy" />
          <div class="products-photo-card__overlay">
            <span class="products-photo-card__select-label">${selected ? '✓ Selected' : 'Select'}</span>
          </div>
        </button>
      `;
    }).join('');

    productsPhotoGrid.querySelectorAll('.products-photo-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.prodId);
        const photo = state.allPhotos.find((p) => p.id === id);
        if (!photo) return;
        state.selectedProductPhoto = photo;
        productsPreviewImg.src = photo.src;
        productsPreviewImg.alt = photo.title || 'Selected photograph';
        productsPhotoName.textContent = photo.title || 'Untitled';
        productsConfig.hidden = false;
        renderProductsGrid();
        productsConfig.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    });

    btnProductsMore.hidden = state.productsVisibleCount >= state.allPhotos.length;
  }

  btnProductsMore.addEventListener('click', () => {
    state.productsVisibleCount += PRODUCTS_BATCH;
    renderProductsGrid();
  });

  productsSizePills.querySelectorAll('[data-size]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedSize = btn.dataset.size;
      productsSizePills.querySelectorAll('[data-size]').forEach((b) => {
        b.classList.toggle('is-active', b.dataset.size === state.selectedSize);
      });
      updateProductPrice();
    });
  });

  productsFinishPills.querySelectorAll('[data-finish]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedFinish = btn.dataset.finish;
      productsFinishPills.querySelectorAll('[data-finish]').forEach((b) => {
        b.classList.toggle('is-active', b.dataset.finish === state.selectedFinish);
      });
    });
  });

  btnOrderPrint.addEventListener('click', () => {
    window.open('https://www.instagram.com/yan_foo0o0o00oto9raph/', '_blank', 'noopener,noreferrer');
  });

  // =========================================================================
  // 6. Restored Admin View (Batch Upload & photos.json Generator)
  // =========================================================================
  function getAdminCategoryOptions() {
    if (state.categories.length > 0) return state.categories;
    return [
      { id: 'landscape', name: 'Landscape' },
      { id: 'portrait', name: 'Portrait' },
      { id: 'street', name: 'Street' },
      { id: 'travel', name: 'Travel' }
    ];
  }

  function populateAdminGlobalCategories() {
    const cats = getAdminCategoryOptions();
    adminGlobalCat.innerHTML = '<option value="">— keep individual —</option>' +
      cats.map((c) => `<option value="${c.id}">${c.name}</option>`).join('');
  }

  function renderAdminQueue() {
    const hasItems = state.adminQueue.length > 0;
    adminGlobalSection.hidden = !hasItems;
    adminQueueSection.hidden = !hasItems;
    adminGenerateSection.hidden = !hasItems;
    adminEmpty.hidden = hasItems;

    if (!hasItems) {
      adminQueueEl.innerHTML = '';
      return;
    }

    adminQueueBadge.textContent = `${state.adminQueue.length} photo${state.adminQueue.length > 1 ? 's' : ''}`;
    const cats = getAdminCategoryOptions();

    adminQueueEl.innerHTML = state.adminQueue.map((item, idx) => `
      <div class="admin-queue-item" data-q-idx="${idx}">
        <img src="${item.previewUrl}" alt="${item.filename}" class="admin-queue-item__thumb" />
        <div class="admin-queue-item__fields">
          <div class="admin-field">
            <label class="admin-field__label">Title</label>
            <input class="admin-field__input" type="text" data-field="title" value="${item.title.replace(/"/g, '&quot;')}" />
          </div>
          <div class="admin-field-row">
            <div class="admin-field">
              <label class="admin-field__label">Category</label>
              <select class="admin-field__select" data-field="category">
                ${cats.map((c) => `<option value="${c.id}" ${item.category === c.id ? 'selected' : ''}>${c.name}</option>`).join('')}
              </select>
            </div>
            <div class="admin-field">
              <label class="admin-field__label">Camera</label>
              <select class="admin-field__select" data-field="camera">
                <option value="canon-a1" ${item.camera === 'canon-a1' ? 'selected' : ''}>Canon A1</option>
                <option value="genba-kantoku" ${item.camera === 'genba-kantoku' ? 'selected' : ''}>GENBA KANTOKU</option>
                <option value="fuji-s700" ${item.camera === 'fuji-s700' ? 'selected' : ''}>Fuji S700</option>
              </select>
            </div>
          </div>
        </div>
        <button type="button" class="admin-queue-item__remove" data-remove="${idx}" aria-label="Remove">✕</button>
      </div>
    `).join('');

    adminQueueEl.querySelectorAll('.admin-queue-item').forEach((row) => {
      const idx = Number(row.dataset.qIdx);
      row.querySelector('[data-field="title"]').addEventListener('input', (e) => {
        state.adminQueue[idx].title = e.target.value;
      });
      row.querySelector('[data-field="category"]').addEventListener('change', (e) => {
        state.adminQueue[idx].category = e.target.value;
      });
      row.querySelector('[data-field="camera"]').addEventListener('change', (e) => {
        state.adminQueue[idx].camera = e.target.value;
      });
      row.querySelector('[data-remove]').addEventListener('click', () => {
        URL.revokeObjectURL(state.adminQueue[idx].previewUrl);
        state.adminQueue.splice(idx, 1);
        renderAdminQueue();
      });
    });
  }

  function addAdminFiles(fileList) {
    const defaultCat = getAdminCategoryOptions()[0]?.id || 'landscape';
    for (const file of fileList) {
      if (!file.type.startsWith('image/')) continue;
      state.adminQueue.push({
        id: `upload-${++state.adminIdCounter}`,
        file,
        filename: file.name,
        title: file.name.replace(/\.[^.]+$/, '').replace(/[-_]/g, ' '),
        category: adminGlobalCat.value || defaultCat,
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
    state.adminQueue.forEach((item) => { item.category = adminGlobalCat.value; });
    renderAdminQueue();
  });
  adminGlobalCam.addEventListener('change', () => {
    if (!adminGlobalCam.value) return;
    state.adminQueue.forEach((item) => { item.camera = adminGlobalCam.value; });
    renderAdminQueue();
  });

  btnAdminDownload.addEventListener('click', () => {
    const existing = state.allPhotos.map((p) => {
      const copy = { ...p, src: p.rawSrc || p.src };
      delete copy.rawSrc;
      return copy;
    });
    const maxSort = existing.reduce((max, p) => Math.max(max, p.sortOrder || 0), 0);
    const newEntries = state.adminQueue.map((item, idx) => {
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
    const merged = {
      categories: getAdminCategoryOptions(),
      photos: [...existing, ...newEntries]
    };
    const blob = new Blob([JSON.stringify(merged, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'photos.json';
    a.click();
    URL.revokeObjectURL(url);
  });

  // Hidden triple-click footer trigger -> #/admin
  let adminClicks = 0;
  let adminClickTimer = null;
  if (adminTrigger) {
    adminTrigger.addEventListener('contextmenu', (e) => e.preventDefault());
    adminTrigger.addEventListener('click', () => {
      adminClicks++;
      if (adminClicks === 1) {
        adminClickTimer = setTimeout(() => { adminClicks = 0; }, 1000);
      } else if (adminClicks >= 3) {
        clearTimeout(adminClickTimer);
        adminClicks = 0;
        window.location.hash = '#/admin';
      }
    });
  }

  // =========================================================================
  // 7. Hash SPA Router & Mobile Navigation
  // =========================================================================
  function closeMobileMenu() {
    mobileMenu.hidden = true;
    btnMobileMenu.classList.remove('app-header__hamburger--active');
    btnMobileMenu.setAttribute('aria-expanded', 'false');
  }

  btnMobileMenu.addEventListener('click', () => {
    const willOpen = mobileMenu.hidden;
    mobileMenu.hidden = !willOpen;
    btnMobileMenu.classList.toggle('app-header__hamburger--active', willOpen);
    btnMobileMenu.setAttribute('aria-expanded', String(willOpen));
  });

  function setActiveView(viewName) {
    state.currentView = viewName;
    closeMobileMenu();
    if (state.lightboxOpen) closeLightbox();

    Object.keys(views).forEach((key) => {
      const active = key === viewName;
      views[key].hidden = !active;
      views[key].classList.toggle('is-active', active);
    });

    document.querySelectorAll('[data-nav]').forEach((link) => {
      const target = link.dataset.nav;
      link.classList.toggle('is-active', target === viewName);
    });

    const titles = {
      gallery: 'Gibson Film | Photography Gallery',
      about: 'About Me | Gibson Film',
      products: 'Products | Gibson Film',
      admin: 'Admin | Gibson Film'
    };
    document.title = titles[viewName] || titles.gallery;

    if (viewName !== 'gallery') {
      clearAllTimers();
      document.body.classList.remove('is-scroll-locked');
      window.scrollTo({ top: 0, behavior: 'auto' });
      if (viewName === 'products') renderProductsGrid();
      if (viewName === 'admin') {
        populateAdminGlobalCategories();
        renderAdminQueue();
      }
    } else {
      window.scrollTo({ top: 0, behavior: 'auto' });
      if (state.hasCompletedIntro) {
        finishIntro();
      } else if (animState === 'drawing' || animState === 'idle') {
        document.body.classList.add('is-scroll-locked');
      }
    }
  }

  function handleRoute() {
    const raw = (window.location.hash || '#/').replace(/^#/, '');
    if (raw === '/about') {
      setActiveView('about');
    } else if (raw === '/products') {
      setActiveView('products');
    } else if (raw === '/admin') {
      setActiveView('admin');
    } else {
      setActiveView('gallery');
    }
  }

  window.addEventListener('hashchange', handleRoute);

  // =========================================================================
  // 8. Bootstrap: Fetch Full photos.json (1,548 Photographs)
  // =========================================================================
  async function loadPhotosData() {
    try {
      const res = await fetch('./data/photos.json');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      const rawPhotos = Array.isArray(data) ? data : (data.photos || []);
      const rawCategories = Array.isArray(data)
        ? [...new Set(rawPhotos.map((p) => p.category).filter(Boolean))].map((id) => ({ id, name: id }))
        : (data.categories || []);

      state.allPhotos = rawPhotos
        .map((p) => ({
          ...p,
          rawSrc: p.src,
          src: encodePhotoUrl(p.src)
        }))
        .sort((a, b) => (a.sortOrder ?? 99999) - (b.sortOrder ?? 99999));

      state.categories = rawCategories.filter((c) => c.id !== 'all');
      state.discoverPhotos = shuffleArray(state.allPhotos);

      selectCategory('random', false);
      if (state.currentView === 'products') renderProductsGrid();
      if (state.currentView === 'admin') populateAdminGlobalCategories();
    } catch (err) {
      console.error('[GibsonFilm] Failed to load photos.json:', err);
      galleryCount.textContent = 'Unable to load archive';
    }
  }

  initObservers();
  handleRoute();
  loadPhotosData();
})();
