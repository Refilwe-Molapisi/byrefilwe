/* Refilwe signature audio player.
 *
 * A reusable, custom waveform player. The waveform is computed from the real
 * audio data (decoded with the Web Audio API), never from a decorative
 * animation. Colours follow the brand sheet: slate body, goldenrod unplayed
 * bars, sunset orange played bars, light crimson hover, boysenberry play
 * cursor. The only gradient on the site lives inside this waveform.
 *
 * Usage:
 *   import { createAudioPlayer } from '/assets/js/audio-player.js';
 *   const el = createAudioPlayer({ src, title, category, note, compact });
 *   container.appendChild(el);
 */

const players = new Set();

function fmtTime(s) {
  if (!isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
}

function playGlyph() {
  return '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.5 2.5v11l9-5.5z"/></svg>';
}

function pauseGlyph() {
  return '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 2.5h3v11H4zM9 2.5h3v11H9z"/></svg>';
}

export function createAudioPlayer(opts) {
  const { src, title, category, note, compact } = opts;
  const root = document.createElement('div');
  root.className = 'rx-player' + (compact ? ' rx-player--compact' : '');

  root.innerHTML = `
    <div class="rx-player__head">
      <h4 class="rx-player__title">${title || 'Untitled sample'}</h4>
      ${category ? `<span class="rx-player__cat">${category}</span>` : ''}
    </div>
    <canvas class="rx-player__wave" tabindex="0" role="slider"
      aria-label="Seek within ${title || 'audio sample'}"
      aria-valuemin="0" aria-valuemax="0" aria-valuenow="0" aria-valuetext="0:00"></canvas>
    <div class="rx-player__controls">
      <button type="button" class="rx-player__play" aria-label="Play ${title || 'sample'}">${playGlyph()}</button>
      <span class="rx-player__time" data-current>0:00</span>
      <span class="rx-player__time rx-player__dur" data-duration>--:--</span>
    </div>
    <p class="rx-player__msg" hidden></p>
    ${note ? `<p class="rx-player__note">${note}</p>` : ''}
  `;

  const canvas = root.querySelector('.rx-player__wave');
  const playBtn = root.querySelector('.rx-player__play');
  const curEl = root.querySelector('[data-current]');
  const durEl = root.querySelector('[data-duration]');
  const msgEl = root.querySelector('.rx-player__msg');

  const audio = new Audio();
  audio.preload = 'metadata';
  audio.src = src;

  const state = {
    peaks: null,
    hoverX: null,
    destroyed: false,
    ctx: null,
    ro: null
  };

  function showMsg(text) {
    msgEl.hidden = false;
    msgEl.textContent = text;
  }

  /* --- Waveform analysis ------------------------------------------------- */

  async function analyse() {
    try {
      const res = await fetch(src);
      if (!res.ok) throw new Error('fetch failed');
      const buf = await res.arrayBuffer();
      const AC = window.AudioContext || window.webkitAudioContext;
      state.ctx = new AC();
      const decoded = await state.ctx.decodeAudioData(buf);
      const channel = decoded.getChannelData(0);
      const buckets = 220;
      const peaks = new Float32Array(buckets);
      const step = Math.floor(channel.length / buckets) || 1;
      let max = 0;
      for (let i = 0; i < buckets; i++) {
        let peak = 0;
        const start = i * step;
        for (let j = start; j < start + step && j < channel.length; j += 4) {
          const v = Math.abs(channel[j]);
          if (v > peak) peak = v;
        }
        peaks[i] = peak;
        if (peak > max) max = peak;
      }
      if (max > 0) {
        for (let i = 0; i < buckets; i++) {
          peaks[i] = Math.max(0.08, peaks[i] / max);
        }
      }
      state.peaks = peaks;
      draw();
    } catch (e) {
      showMsg('Waveform preview could not be prepared for this file. Playback still works.');
      draw();
    }
  }

  /* --- Canvas rendering --------------------------------------------------- */

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0) return;
    const w = Math.round(rect.width * dpr);
    const h = Math.round(rect.height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);

    const duration = audio.duration || 0;
    const progress = duration ? Math.min(1, audio.currentTime / duration) : 0;
    const peaks = state.peaks;
    const barW = Math.max(2 * dpr, Math.round(3 * dpr));
    const gap = Math.round(2 * dpr);
    const count = Math.max(8, Math.floor(w / (barW + gap)));
    const mid = h / 2;

    const playedGrad = ctx.createLinearGradient(0, 0, 0, h);
    playedGrad.addColorStop(0, '#F45140');
    playedGrad.addColorStop(1, '#F25F88');

    for (let i = 0; i < count; i++) {
      const x = i * (barW + gap);
      const ratio = i / count;
      let amp;
      if (peaks) {
        amp = peaks[Math.min(peaks.length - 1, Math.floor(ratio * peaks.length))];
      } else {
        amp = 0.14;
      }
      const barH = Math.max(2 * dpr, amp * (h * 0.92));
      const y = mid - barH / 2;
      ctx.fillStyle = ratio <= progress ? playedGrad : 'rgba(251, 189, 47, 0.92)';
      ctx.fillRect(x, y, barW, barH);
    }

    /* boysenberry play cursor at the boundary of the played region */
    if (duration > 0) {
      const cx = Math.round(progress * w);
      ctx.fillStyle = '#922764';
      ctx.fillRect(Math.min(w - 2 * dpr, cx - dpr), 0, Math.max(2 * dpr, 2 * dpr), h);
    }

    /* light crimson hover position line */
    if (state.hoverX !== null) {
      const hx = Math.round(state.hoverX * w);
      ctx.fillStyle = 'rgba(242, 95, 136, 0.85)';
      ctx.fillRect(hx - dpr, 0, 2 * dpr, h);
    }
  }

  /* --- Seeking -------------------------------------------------------------- */

  function ratioFromEvent(e) {
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    return Math.min(1, Math.max(0, x));
  }

  let pendingSeek = null;
  function seekTo(ratio) {
    if (!isFinite(audio.duration) || audio.duration <= 0) return;
    const target = Math.min(1, Math.max(0, ratio)) * audio.duration;
    audio.currentTime = target;
    /* Some engines (notably iOS Safari before the first playback) defer or
       drop seeks made while paused. Re-apply the position when playback
       starts so the read lands where the visitor clicked. */
    if (Math.abs(audio.currentTime - target) > 0.05) {
      pendingSeek = target;
    } else {
      pendingSeek = null;
    }
    draw();
    syncAria();
  }

  let dragging = false;
  function onPointerDown(e) {
    dragging = true;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* synthetic or inactive pointers */ }
    seekTo(ratioFromEvent(e));
  }
  function onPointerMove(e) {
    const ratio = ratioFromEvent(e);
    if (dragging) {
      seekTo(ratio);
    } else {
      state.hoverX = ratio;
      draw();
    }
  }
  function onPointerUp(e) {
    dragging = false;
    try { canvas.releasePointerCapture(e.pointerId); } catch (err) { /* noop */ }
  }
  function onPointerLeave() {
    state.hoverX = null;
    draw();
  }

  function onKeyDown(e) {
    const step = 5;
    if (e.key === 'ArrowRight') { audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + step); e.preventDefault(); }
    else if (e.key === 'ArrowLeft') { audio.currentTime = Math.max(0, audio.currentTime - step); e.preventDefault(); }
    else if (e.key === 'Home') { audio.currentTime = 0; e.preventDefault(); }
    else if (e.key === 'End') { audio.currentTime = audio.duration || 0; e.preventDefault(); }
    else if (e.key === ' ' || e.key === 'Enter') { togglePlay(); e.preventDefault(); }
    draw();
    syncAria();
  }

  function syncAria() {
    const d = audio.duration || 0;
    canvas.setAttribute('aria-valuemax', String(Math.round(d)));
    canvas.setAttribute('aria-valuenow', String(Math.round(audio.currentTime || 0)));
    canvas.setAttribute('aria-valuetext', `${fmtTime(audio.currentTime)} of ${fmtTime(d)}`);
  }

  /* --- Playback -------------------------------------------------------------- */

  function setPlaying(playing) {
    playBtn.innerHTML = playing ? pauseGlyph() : playGlyph();
    playBtn.setAttribute('aria-label', `${playing ? 'Pause' : 'Play'} ${title || 'sample'}`);
  }

  function togglePlay() {
    if (audio.paused) {
      /* pause every other player so only one sample plays at a time */
      players.forEach((p) => { if (p !== api && !p._audio.paused) p._audio.pause(); });
      audio.play().catch(() => showMsg('Playback could not start. The audio file may be unavailable.'));
    } else {
      audio.pause();
    }
  }

  function onTimeUpdate() {
    curEl.textContent = fmtTime(audio.currentTime);
    draw();
    syncAria();
  }
  function onMeta() {
    durEl.textContent = fmtTime(audio.duration);
    syncAria();
  }
  function onEnded() {
    setPlaying(false);
    draw();
  }
  function onPlay() {
    setPlaying(true);
    if (pendingSeek !== null) {
      const target = pendingSeek;
      pendingSeek = null;
      audio.currentTime = target;
    }
  }
  function onPause() { setPlaying(false); }
  function onError() {
    showMsg('This audio file could not be loaded.');
    playBtn.disabled = true;
  }

  playBtn.addEventListener('click', togglePlay);
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointerleave', onPointerLeave);
  canvas.addEventListener('keydown', onKeyDown);
  audio.addEventListener('timeupdate', onTimeUpdate);
  audio.addEventListener('loadedmetadata', onMeta);
  audio.addEventListener('durationchange', onMeta);
  audio.addEventListener('ended', onEnded);
  audio.addEventListener('play', onPlay);
  audio.addEventListener('pause', onPause);
  audio.addEventListener('error', onError);

  state.ro = new ResizeObserver(() => draw());
  state.ro.observe(canvas);

  analyse();
  draw();

  const api = {
    _audio: audio,
    root,
    destroy() {
      state.destroyed = true;
      audio.pause();
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('loadedmetadata', onMeta);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('error', onError);
      if (state.ro) state.ro.disconnect();
      if (state.ctx && state.ctx.state !== 'closed') state.ctx.close().catch(() => {});
      players.delete(api);
      root.remove();
    }
  };
  players.add(api);
  return api;
}
