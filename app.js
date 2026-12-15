(() => {
  // Office TV player, following the motivational board.
  // One <video> for the life of the page, one <img> for a still fallback.
  // Each timer has one slot and is cleared before it is set again.
  // A generation counter throws away a load that finishes after we have moved on.
  // The frozen-clip check is a one-second clock, not requestAnimationFrame.
  // Snow is CSS. A failed clip does not reload the page.
  // A deploy refresh is a chain of 60-second checks, and it waits while offline.
  const params = new URLSearchParams(location.search);
  const FLAKES = 18;
  const CURSOR_IDLE_MS = 3000;
  const RELOAD_RETRY_MS = 10 * 60 * 1000;
  const NAV_GIVE_UP_MS = 15000;
  const FULL_LOOP_WAIT_MS = 20000;
  const OFFLINE_GAP_MS = 1000;
  const NETWORK_RETRY_MS = 3000;
  const RELOAD_TICK_MS = 60 * 1000;
  const ABORT_SRC = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

  function num(key, fallback, min, max) {
    if (!params.has(key)) return fallback;
    const n = Number(params.get(key));
    if (!isFinite(n)) return fallback;
    if (n < min) return min;
    if (max != null && n > max) return max;
    return n;
  }

  const maxClip = num('maxclip', 60, 10, 600);
  const stallSeconds = params.has('stall') ? num('stall', 8, 2, 120) : num('watchdog', 8, 2, 120);
  const loadMs = num('loadms', 20000, 2000, 60000);
  const stillSeconds = num('still', 15, 5, 120);
  const reloadHours = num('reload', 4, 0, 168);
  const fresh = params.get('fresh') === '1';
  const debug = params.get('debug') === '1';
  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const stage = document.getElementById('stage');
  const hold = document.getElementById('hold');
  const still = document.getElementById('still');
  const bar = document.querySelector('#progress span');
  const counter = document.getElementById('counter');
  const countdown = document.getElementById('countdown');
  const pauseBtn = document.getElementById('pause');
  const soundBtn = document.getElementById('sound');
  const fx = document.getElementById('fx');
  const vid = document.getElementById('vid');
  const holdCtx = hold.getContext('2d', { alpha: false });
  const sample = document.createElement('canvas');
  sample.width = 8;
  sample.height = 8;
  const sampleCtx = sample.getContext('2d', { willReadFrequently: true });

  vid.muted = true;
  vid.defaultMuted = true;
  vid.playsInline = true;
  vid.setAttribute('playsinline', '');
  vid.setAttribute('webkit-playsinline', '');
  vid.setAttribute('muted', '');
  vid.preload = 'auto';
  vid.loop = false;
  try { vid.disablePictureInPicture = true; } catch (e) {}

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  };
  if (!store.get('cb_since')) store.set('cb_since', String(Date.now()));
  store.set('cb_loads', String((Number(store.get('cb_loads')) || 0) + 1));

  function readClips() {
    const list = window.CLIPS;
    const out = [];
    if (!list || !list.length) return out;
    for (let n = 0; n < list.length; n++) {
      if (typeof list[n] === 'string' && list[n].trim()) out.push(list[n].trim());
    }
    return out;
  }

  const clips = readClips();
  if (params.get('shuffle') === '1') {
    for (let n = clips.length - 1; n > 0; n--) {
      const j = Math.floor(Math.random() * (n + 1));
      const swap = clips[n];
      clips[n] = clips[j];
      clips[j] = swap;
    }
  }

  // Clips the TV could not decode stay as stills until the next real page load.
  // A still that also fails is removed from this list until that same reload.
  const posterOnly = Object.create(null);
  let dropped = 0;

  let index = 0;
  let generation = 0;
  let expectedSrc = '';
  let paused = false;
  let pausedAt = 0;
  let hiddenAt = 0;
  let phase = 'empty';
  let consecutive = 0;
  let sameClipRetries = 0;
  let sawPlaying = false;
  let sampled = false;
  let lastProblem = '';
  let wantSound = false;
  let retriedMuted = false;
  let clipStartedAt = Date.now();
  let lastAdvanceAt = clipStartedAt;
  let lastMediaTime = -1;
  let reloadAt = reloadHours > 0 ? Date.now() + reloadHours * 3600 * 1000 : 0;
  let reloadDue = false;
  let reloadBusy = false;
  let reloadCount = 0;
  let navStuckAt = 0;
  let pendingDest = 0;
  let freshBlockedUntil = 0;
  let wakeLock = null;
  let wakePending = false;
  let lastWakeAt = 0;
  let cursorTimer = 0;
  let loadTimer = 0;
  let dwellTimer = 0;
  let reloadTimer = 0;
  let pending = null;
  let dbg = null;

  function clearTimer(id) {
    if (id) clearTimeout(id);
    return 0;
  }

  function note(msg) {
    lastProblem = msg;
    store.set('cb_err', new Date().toLocaleTimeString() + ' ' + msg);
  }

  function labelOf(src) {
    const path = (src || '').split('?')[0];
    const parts = path.split('/');
    return parts[parts.length - 1] || src || 'clip';
  }

  function posterFor(src) {
    const path = String(src || '').split('?')[0];
    return path.replace('/clips/', '/posters/').replace(/\.mp4$/i, '.jpg');
  }

  function wrap(n) {
    if (!clips.length) return 0;
    return ((n % clips.length) + clips.length) % clips.length;
  }

  function sidelinedCount() {
    let n = 0;
    for (const key in posterOnly) {
      if (posterOnly[key]) n += 1;
    }
    return n;
  }

  let nyFmt = null;

  function nyParts(date) {
    try {
      if (!nyFmt) {
        nyFmt = new Intl.DateTimeFormat('en-US', {
          timeZone: 'America/New_York',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit'
        });
      }
      const bits = nyFmt.formatToParts(date);
      const grab = (type) => {
        for (let n = 0; n < bits.length; n++) {
          if (bits[n].type === type) return Number(bits[n].value);
        }
        return 0;
      };
      return { y: grab('year'), m: grab('month'), d: grab('day') };
    } catch (e) {
      return { y: date.getFullYear(), m: date.getMonth() + 1, d: date.getDate() };
    }
  }

  function activeParts() {
    const raw = params.get('date');
    if (raw) {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
      if (match) return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
    }
    return nyParts(new Date());
  }

  function daysUntilChristmas(parts) {
    const today = Date.UTC(parts.y, parts.m - 1, parts.d);
    let xmas = Date.UTC(parts.y, 11, 25);
    if (today > xmas) xmas = Date.UTC(parts.y + 1, 11, 25);
    return Math.round((xmas - today) / 86400000);
  }

  // 12:00 AM America/New_York on a civil date, as a UTC instant.
  // Resolved from the timezone database so the TV's own zone does not matter.
  function wallClockUtc(y, m, d, h, mi, s) {
    const want = Date.UTC(y, m - 1, d, h, mi, s);
    let utc = want;
    let fmt;
    try {
      fmt = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/New_York',
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      });
    } catch (e) {
      return Date.UTC(y, m - 1, d, h + 5, mi, s);
    }
    for (let n = 0; n < 4; n++) {
      const bits = fmt.formatToParts(new Date(utc));
      const grab = (type) => {
        for (let i = 0; i < bits.length; i++) {
          if (bits[i].type === type) return Number(bits[i].value);
        }
        return 0;
      };
      let hour = grab('hour');
      if (hour === 24) hour = 0;
      const got = Date.UTC(grab('year'), grab('month') - 1, grab('day'), hour, grab('minute'), grab('second'));
      const delta = got - want;
      if (delta === 0) return utc;
      utc -= delta;
    }
    return utc;
  }

  const christmasStartCache = Object.create(null);

  function christmasStart(year) {
    if (christmasStartCache[year] == null) {
      christmasStartCache[year] = wallClockUtc(year, 12, 25, 0, 0, 0);
    }
    return christmasStartCache[year];
  }

  function frozenNow() {
    const raw = params.get('date');
    if (!raw) return 0;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    if (!match) return 0;
    return wallClockUtc(Number(match[1]), Number(match[2]), Number(match[3]), 0, 0, 0);
  }

  const FROZEN_NOW = frozenNow();

  function clockNow() {
    return FROZEN_NOW || Date.now();
  }

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  function countdownMessage(ms) {
    const parts = nyParts(new Date(ms));
    if (parts.m === 12 && parts.d === 25) return 'Merry Christmas from the 3R family';
    let year = parts.y;
    if (parts.m === 12 && parts.d > 25) year += 1;
    let left = christmasStart(year) - ms;
    if (left < 0) left = 0;
    const total = Math.floor(left / 1000);
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    return days + 'd ' + pad2(hours) + 'h ' + pad2(mins) + 'm ' + pad2(secs) + 's until Christmas';
  }

  let shownCountdown = '';

  function paintCountdown() {
    const text = countdownMessage(clockNow());
    if (text === shownCountdown) return;
    shownCountdown = text;
    countdown.textContent = text;
    publish();
  }

  function publish() {
    const parts = activeParts();
    window.__board = {
      index: index,
      count: clips.length,
      src: clips.length ? clips[index] : '',
      paused: paused,
      days: daysUntilChristmas(parts),
      failures: consecutive,
      phase: phase,
      reloads: reloadCount,
      sidelined: sidelinedCount(),
      dropped: dropped,
      problem: lastProblem
    };
  }

  function shiftClocks(from) {
    if (!from) return;
    const held = Date.now() - from;
    clipStartedAt += held;
    lastAdvanceAt += held;
    if (navStuckAt) navStuckAt += held;
    if (pending) pending.mark += held;
  }

  function later(gen, ms, run) {
    dwellTimer = clearTimer(dwellTimer);
    pending = { gen: gen, left: ms, mark: Date.now(), run: run };
    if (paused || document.hidden) return;
    dwellTimer = setTimeout(firePending, ms);
  }

  function firePending() {
    dwellTimer = 0;
    const job = pending;
    pending = null;
    if (!job || job.gen !== generation) return;
    job.run();
  }

  function freezePending() {
    if (!pending) {
      dwellTimer = clearTimer(dwellTimer);
      return;
    }
    dwellTimer = clearTimer(dwellTimer);
    pending.left = Math.max(0, pending.left - (Date.now() - pending.mark));
  }

  function thawPending() {
    if (!pending || dwellTimer || paused || document.hidden) return;
    pending.mark = Date.now();
    dwellTimer = setTimeout(firePending, pending.left);
  }

  function holdFrame() {
    if (!vid.videoWidth || !vid.videoHeight) return;
    if (hold.width !== vid.videoWidth || hold.height !== vid.videoHeight) {
      hold.width = vid.videoWidth;
      hold.height = vid.videoHeight;
    }
    try {
      holdCtx.drawImage(vid, 0, 0, hold.width, hold.height);
      hold.classList.add('on');
    } catch (e) {}
  }

  function frameHasPicture() {
    if (!vid.videoWidth || !vid.videoHeight) return false;
    try {
      sampleCtx.drawImage(vid, 0, 0, 8, 8);
      const data = sampleCtx.getImageData(0, 0, 8, 8).data;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 12 || data[i + 1] > 12 || data[i + 2] > 12) return true;
      }
      return false;
    } catch (e) {
      return true;
    }
  }

  function paintBar() {
    if (phase === 'video' && isFinite(vid.duration) && vid.duration > 0) {
      bar.style.width = Math.min(100, (100 * vid.currentTime) / vid.duration) + '%';
      return;
    }
    if (pending && (phase === 'still' || phase === 'wait')) {
      const total = Math.max(1, pending.left);
      const gone = Date.now() - pending.mark;
      bar.style.width = Math.min(100, (100 * gone) / total) + '%';
    }
  }

  // Stop a poster download. A hung fetch is pointed at a 1px image so the
  // TV does not keep it open, same as the motivational board.
  function releaseStill(abort) {
    still.onload = null;
    still.onerror = null;
    still.classList.remove('on');
    const posterAttr = still.getAttribute('data-poster');
    if (abort && posterAttr) {
      still.removeAttribute('data-poster');
      if (!still.complete) still.src = ABORT_SRC;
    }
  }

  // Stop a clip download. Handlers come off first so the empty load is not
  // counted as a bad file. The element stays in the page.
  function releaseVideo() {
    vid.onended = null;
    vid.onplaying = null;
    vid.onerror = null;
    vid.ontimeupdate = null;
    try { vid.pause(); } catch (e) {}
    vid.classList.remove('on');
    if ((vid.getAttribute('src') || vid.currentSrc)) {
      vid.removeAttribute('src');
      vid.src = '';
      try { vid.load(); } catch (e) {}
    }
  }

  function play(gen) {
    if (paused || gen !== generation || phase !== 'video') return;
    if (!wantSound) {
      vid.muted = true;
      vid.defaultMuted = true;
      vid.setAttribute('muted', '');
    } else {
      vid.muted = false;
      vid.defaultMuted = false;
      vid.removeAttribute('muted');
    }
    let ret;
    try { ret = vid.play(); } catch (e) { ret = Promise.reject(e); }
    Promise.resolve(ret).then(() => {
      if (gen !== generation) return;
      if (paused) {
        try { vid.pause(); } catch (e) {}
      }
    }).catch((err) => {
      if (gen !== generation || paused || phase !== 'video') return;
      if (err && err.name === 'AbortError') return;
      if (!retriedMuted) {
        retriedMuted = true;
        wantSound = false;
        soundBtn.textContent = '\uD83D\uDD07';
        soundBtn.setAttribute('aria-label', 'Turn sound on');
        play(gen);
        return;
      }
      giveUp('playback rejected ' + labelOf(expectedSrc));
    });
  }

  function armLoad(gen) {
    loadTimer = clearTimer(loadTimer);
    if (paused || document.hidden || phase !== 'video' || sawPlaying) return;
    const left = loadMs - (Date.now() - clipStartedAt);
    if (left <= 0) {
      giveUp('load timeout ' + labelOf(expectedSrc));
      return;
    }
    loadTimer = setTimeout(() => {
      loadTimer = 0;
      if (gen !== generation || phase !== 'video') return;
      giveUp('load timeout ' + labelOf(expectedSrc));
    }, left);
  }

  function dropAndContinue() {
    const src = clips[index];
    clips.splice(index, 1);
    if (src) delete posterOnly[src];
    dropped += 1;
    loadTimer = clearTimer(loadTimer);
    dwellTimer = clearTimer(dwellTimer);
    pending = null;
    releaseStill(true);
    if (!clips.length) {
      index = 0;
      showEmpty();
      return;
    }
    if (index >= clips.length) index = 0;
    show(index);
  }

  function armPoster(gen, poster) {
    phase = 'still';
    releaseStill(true);
    loadTimer = clearTimer(loadTimer);
    function goOn() {
      if (gen !== generation) return;
      show(index + 1);
    }
    function posterFailed() {
      if (gen !== generation || phase !== 'still') return;
      loadTimer = clearTimer(loadTimer);
      releaseStill(true);
      dropAndContinue();
    }
    loadTimer = setTimeout(posterFailed, loadMs);
    still.onload = () => {
      if (gen !== generation || phase !== 'still') return;
      if (still.getAttribute('data-poster') !== poster || still.naturalWidth < 2) return;
      loadTimer = clearTimer(loadTimer);
      still.classList.add('on');
      hold.classList.remove('on');
      later(gen, stillSeconds * 1000, goOn);
      publish();
    };
    still.onerror = posterFailed;
    if (still.getAttribute('data-poster') === poster && still.complete && still.naturalWidth) {
      loadTimer = clearTimer(loadTimer);
      still.classList.add('on');
      later(gen, stillSeconds * 1000, goOn);
      publish();
      return;
    }
    still.setAttribute('data-poster', poster);
    still.src = poster;
    publish();
  }

  function giveUp(reason) {
    if (phase !== 'video') return;
    note(reason);
    consecutive += 1;
    holdFrame();
    const code = vid.error ? vid.error.code : 0;
    const offline = navigator.onLine === false;
    generation += 1;
    const gen = generation;
    loadTimer = clearTimer(loadTimer);
    dwellTimer = clearTimer(dwellTimer);
    pending = null;
    releaseVideo();
    publish();
    if (offline) {
      phase = 'wait';
      const wait = consecutive >= Math.max(1, clips.length) ? FULL_LOOP_WAIT_MS : OFFLINE_GAP_MS;
      if (wait === FULL_LOOP_WAIT_MS) consecutive = 0;
      later(gen, wait, () => show(index + 1));
      publish();
      return;
    }
    if (code === 2 && sameClipRetries < 1) {
      sameClipRetries += 1;
      phase = 'wait';
      later(gen, NETWORK_RETRY_MS, () => show(index));
      publish();
      return;
    }
    sameClipRetries = 0;
    // Keep the picture, but stop opening the decoder on this file until
    // the next page load. A poster that also fails is removed below.
    if (expectedSrc) posterOnly[expectedSrc] = true;
    armPoster(gen, posterFor(expectedSrc));
  }

  function deferReload(reason) {
    reloadBusy = false;
    reloadDue = false;
    navStuckAt = 0;
    freshBlockedUntil = Date.now() + RELOAD_RETRY_MS;
    if (reloadHours > 0) reloadAt = Date.now() + RELOAD_RETRY_MS;
    note('reload deferred ' + reason);
  }

  function probe() {
    // Same rule the previous player had, which the motivational board does not:
    // never navigate while the TV is offline. A failed fetch also stays here,
    // so a timed-out document load cannot replace the slideshow.
    if (navigator.onLine === false || typeof AbortController !== 'function') {
      return Promise.resolve(false);
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const href = new URL('index.html', location.href).toString();
    return fetch(href, { cache: 'no-store', signal: ctrl.signal })
      .then((res) => res.ok)
      .catch(() => false)
      .finally(() => clearTimeout(timer));
  }

  function beginReload(reason, dest) {
    if (reloadBusy) return;
    if (navigator.onLine === false) {
      deferReload('offline ' + reason);
      show(dest);
      return;
    }
    reloadBusy = true;
    phase = 'wait';
    pendingDest = dest;
    loadTimer = clearTimer(loadTimer);
    dwellTimer = clearTimer(dwellTimer);
    pending = null;
    holdFrame();
    try { vid.pause(); } catch (e) {}
    publish();
    probe().then((ok) => {
      if (!ok) {
        deferReload(reason);
        show(dest);
        return;
      }
      store.set('cb_reload_at', String(Date.now()));
      store.set('cb_reason', reason);
      if (clips.length) store.set('cb_next', String(dest));
      reloadCount += 1;
      publish();
      navStuckAt = Date.now();
      const url = new URL(location.href);
      url.searchParams.set('cb', String(Date.now()));
      location.replace(url.toString());
    });
  }

  function show(n) {
    if (!clips.length) {
      showEmpty();
      return;
    }
    const dest = wrap(n);
    const played = phase === 'video' && sawPlaying;
    const wantFresh = fresh && played && Date.now() >= freshBlockedUntil;
    if (!reloadBusy && (reloadDue || wantFresh)) {
      beginReload(reloadDue ? 'scheduled' : 'fresh', dest);
      return;
    }
    generation += 1;
    const gen = generation;
    loadTimer = clearTimer(loadTimer);
    dwellTimer = clearTimer(dwellTimer);
    pending = null;
    index = dest;
    expectedSrc = clips[index];
    releaseStill(false);
    still.classList.remove('on');
    holdFrame();
    counter.style.opacity = '';
    counter.textContent = (index + 1) + ' / ' + clips.length;
    bar.style.width = '0%';
    if (performance.clearResourceTimings) performance.clearResourceTimings();
    if (posterOnly[expectedSrc]) {
      releaseVideo();
      armPoster(gen, posterFor(expectedSrc));
      return;
    }
    phase = 'video';
    sawPlaying = false;
    sampled = false;
    retriedMuted = false;
    const now = Date.now();
    clipStartedAt = now;
    lastAdvanceAt = now;
    lastMediaTime = -1;
    releaseVideo();
    vid.onended = () => {
      if (gen !== generation || phase !== 'video') return;
      consecutive = 0;
      sameClipRetries = 0;
      show(index + 1);
    };
    vid.onplaying = () => {
      if (gen !== generation || phase !== 'video') return;
      sawPlaying = true;
      consecutive = 0;
      sameClipRetries = 0;
      loadTimer = clearTimer(loadTimer);
      vid.classList.add('on');
      hold.classList.remove('on');
      still.classList.remove('on');
      lastAdvanceAt = Date.now();
      lastMediaTime = vid.currentTime || 0;
      publish();
    };
    vid.onerror = () => {
      if (gen !== generation || phase !== 'video') return;
      const code = vid.error ? vid.error.code : 0;
      if (code === 1) return;
      giveUp('error ' + labelOf(expectedSrc));
    };
    vid.ontimeupdate = () => {
      if (gen !== generation || phase !== 'video') return;
      paintBar();
    };
    vid.src = expectedSrc;
    if (phase !== 'video') return;
    if (vid.error && vid.error.code !== 1) {
      giveUp('error ' + labelOf(expectedSrc));
      return;
    }
    armLoad(gen);
    publish();
    if (!paused && !document.hidden) play(gen);
  }

  function showEmpty() {
    phase = 'empty';
    generation += 1;
    loadTimer = clearTimer(loadTimer);
    dwellTimer = clearTimer(dwellTimer);
    pending = null;
    releaseStill(true);
    releaseVideo();
    counter.textContent = window.CLIPS ? 'No clips yet' : 'Playlist missing';
    counter.style.opacity = '1';
    bar.style.width = '0%';
    publish();
  }

  function checkPlayback(wall) {
    if (paused || phase !== 'video' || reloadBusy) return;
    if (!sawPlaying) {
      if (wall - clipStartedAt >= loadMs) giveUp('load timeout ' + labelOf(expectedSrc));
      return;
    }
    const t = vid.currentTime || 0;
    if (t > lastMediaTime + 0.05) {
      lastMediaTime = t;
      lastAdvanceAt = wall;
      if (!sampled && t > 2) {
        sampled = true;
        if (!frameHasPicture()) {
          giveUp('blank frames ' + labelOf(expectedSrc));
          return;
        }
      }
    }
    if (wall - clipStartedAt >= maxClip * 1000) {
      note('max clip ' + labelOf(expectedSrc));
      consecutive = 0;
      show(index + 1);
      return;
    }
    if (wall - lastAdvanceAt >= stallSeconds * 1000) {
      giveUp('frozen ' + labelOf(expectedSrc));
    }
  }

  function togglePause() {
    paused = !paused;
    pauseBtn.textContent = paused ? '\u25b6' : '\u2161';
    pauseBtn.setAttribute('aria-label', paused ? 'Resume slideshow' : 'Pause slideshow');
    publish();
    if (paused) {
      pausedAt = Date.now();
      freezePending();
      loadTimer = clearTimer(loadTimer);
      try { vid.pause(); } catch (e) {}
      return;
    }
    if (pausedAt) {
      shiftClocks(pausedAt);
      pausedAt = 0;
    }
    thawPending();
    if (phase === 'video') {
      if (!sawPlaying) armLoad(generation);
      play(generation);
    }
  }

  function toggleSound() {
    wantSound = !wantSound;
    retriedMuted = !wantSound;
    vid.muted = !wantSound;
    vid.defaultMuted = !wantSound;
    if (wantSound) vid.removeAttribute('muted');
    else vid.setAttribute('muted', '');
    soundBtn.textContent = wantSound ? '\uD83D\uDD0A' : '\uD83D\uDD07';
    soundBtn.setAttribute('aria-label', wantSound ? 'Turn sound off' : 'Turn sound on');
    if (wantSound && !paused && phase === 'video') play(generation);
  }

  document.getElementById('next').onclick = () => {
    if (!clips.length || reloadBusy) return;
    show(index + 1);
  };
  document.getElementById('prev').onclick = () => {
    if (!clips.length || reloadBusy) return;
    show(index - 1);
  };
  pauseBtn.onclick = togglePause;
  soundBtn.onclick = (e) => {
    e.stopPropagation();
    toggleSound();
  };
  document.getElementById('full').onclick = () => {
    const request = document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen();
    if (request && request.catch) request.catch(() => {});
  };
  addEventListener('keydown', (e) => {
    const key = (e.key || '').toLowerCase();
    if (key === 'arrowright' || key === ' ') {
      e.preventDefault();
      if (clips.length && !reloadBusy) show(index + 1);
    } else if (key === 'arrowleft') {
      e.preventDefault();
      if (clips.length && !reloadBusy) show(index - 1);
    } else if (key === 'p') togglePause();
    else if (key === 'm') toggleSound();
    else if (key === 'f') document.getElementById('full').click();
  });

  function pokeCursor() {
    if (!stage.classList.contains('awake')) stage.classList.add('awake');
    cursorTimer = clearTimer(cursorTimer);
    cursorTimer = setTimeout(() => {
      cursorTimer = 0;
      stage.classList.remove('awake');
    }, CURSOR_IDLE_MS);
  }
  stage.addEventListener('pointermove', pokeCursor);
  stage.addEventListener('pointerdown', pokeCursor);

  function buildSnow() {
    if (reduceMotion) return;
    for (let n = 0; n < FLAKES; n++) {
      const el = document.createElement('span');
      el.className = 'flake';
      const size = (4 + (n % 4) * 2) + 'px';
      el.style.left = ((n * 5.7) % 100) + '%';
      el.style.width = size;
      el.style.height = size;
      el.style.opacity = String(0.28 + (n % 5) * 0.1);
      el.style.animationDuration = (14 + (n % 9)) + 's';
      el.style.animationDelay = (-(n * 0.85)) + 's';
      fx.appendChild(el);
    }
  }

  async function wake() {
    if (wakePending || !('wakeLock' in navigator) || document.hidden) return;
    if (wakeLock && !wakeLock.released) return;
    wakePending = true;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
    } catch (e) {
      wakeLock = null;
    }
    wakePending = false;
  }

  function paintDebug(wall) {
    if (!dbg) return;
    const up = Math.round((wall - Number(store.get('cb_since'))) / 60000);
    dbg.textContent = 'clip: ' + (clips.length ? (index + 1) + '/' + clips.length + '  ' + labelOf(clips[index]) : 'none')
      + '\nphase: ' + phase
      + '\nrunning: ' + up + ' min'
      + '\npage loads: ' + store.get('cb_loads')
      + '\nsidelined: ' + sidelinedCount()
      + '\nlast problem: ' + (store.get('cb_err') || 'none');
  }

  function onTick() {
    const wall = Date.now();
    if (!document.hidden) paintCountdown();
    if (debug && !document.hidden) paintDebug(wall);
    if (wall - lastWakeAt >= RELOAD_TICK_MS) {
      lastWakeAt = wall;
      wake();
    }
    if (document.hidden || paused) return;
    if (navStuckAt && wall - navStuckAt > NAV_GIVE_UP_MS) {
      const dest = pendingDest;
      deferReload('navigation stalled');
      show(dest);
      return;
    }
    checkPlayback(wall);
    if (reloadAt && !reloadDue && !reloadBusy && navigator.onLine !== false && wall >= reloadAt) {
      reloadDue = true;
    }
    if (phase === 'still' || phase === 'wait') paintBar();
  }

  // One short timeout, scheduled again each minute. A single multi-hour
  // timeout is what some TV browsers drop. Offline never navigates.
  function watchReload() {
    reloadTimer = 0;
    if (reloadHours <= 0) return;
    if (navigator.onLine === false) {
      note('reload held offline');
    } else if (!reloadDue && !reloadBusy && Date.now() >= reloadAt) {
      reloadDue = true;
    }
    reloadTimer = setTimeout(watchReload, RELOAD_TICK_MS);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      hiddenAt = Date.now();
      freezePending();
      loadTimer = clearTimer(loadTimer);
      try { if (phase === 'video') vid.pause(); } catch (e) {}
      return;
    }
    if (hiddenAt) {
      shiftClocks(hiddenAt);
      hiddenAt = 0;
    }
    thawPending();
    wake();
    paintCountdown();
    if (!paused && phase === 'video') {
      if (!sawPlaying) armLoad(generation);
      play(generation);
    }
  });

  addEventListener('online', () => {
    if (reloadBusy) return;
    if (phase === 'wait') {
      dwellTimer = clearTimer(dwellTimer);
      pending = null;
      show(index);
    }
  });

  window.onerror = (msg) => { note('error: ' + msg); };

  if (debug) {
    dbg = document.createElement('div');
    dbg.style.cssText = 'position:fixed;left:28px;bottom:28px;z-index:9;background:rgba(0,0,0,.75);color:#f4e4b0;font:16px/1.4 monospace;padding:8px 10px;border-radius:6px;white-space:pre';
    document.body.appendChild(dbg);
  }

  buildSnow();
  paintCountdown();
  lastWakeAt = Date.now();
  wake();
  watchReload();
  setInterval(() => {
    try { onTick(); } catch (e) { note('tick ' + (e && e.message ? e.message : e)); }
  }, 1000);

  function startIndex() {
    if (!params.has('cb') && params.has('slide')) {
      const q = Number(params.get('slide'));
      if (isFinite(q)) return Math.max(1, Math.floor(q)) - 1;
    }
    const raw = store.get('cb_next');
    if (raw) {
      const n = Number(raw);
      store.set('cb_next', '');
      if (isFinite(n) && n >= 0 && clips.length) return n % clips.length;
    }
    return 0;
  }

  if (!clips.length) showEmpty();
  else show(startIndex());
})();
