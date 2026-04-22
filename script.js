// Resonance — audio-reactive visualizer
// Web Audio API + Canvas 2D · 60fps target

(() => {
  'use strict';

  // ================================================================
  // AUDIO ENGINE
  // Wraps AudioContext, handles 3 sources (file, mic, demo),
  // exposes an AnalyserNode the renderer samples every frame.
  // ================================================================
  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.analyser = null;
      this.freqData = null;
      this.timeData = null;
      this.source = null;
      this.sourceType = null;   // 'file' | 'mic' | 'demo'
      this.demoNodes = [];
      this.gain = null;
    }

    init() {
      if (this.ctx) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.82;
      this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
      this.timeData = new Uint8Array(this.analyser.frequencyBinCount);
      this.gain = this.ctx.createGain();
      this.gain.gain.value = 1;
      this.analyser.connect(this.gain).connect(this.ctx.destination);
    }

    async resume() {
      if (this.ctx && this.ctx.state === 'suspended') await this.ctx.resume();
    }

    disconnect() {
      try { this.source && this.source.disconnect(); } catch {}
      this.source = null;
      this.stopDemo();
    }

    // --- file source (via <audio> element for transport) ---
    connectMediaElement(audioEl) {
      this.init();
      this.disconnect();
      // MediaElementSource can only be created once per element — cache it
      if (!audioEl._mediaNode) {
        audioEl._mediaNode = this.ctx.createMediaElementSource(audioEl);
      }
      audioEl._mediaNode.connect(this.analyser);
      this.source = audioEl._mediaNode;
      this.sourceType = 'file';
    }

    // --- microphone ---
    async connectMic() {
      this.init();
      this.disconnect();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false } });
      const node = this.ctx.createMediaStreamSource(stream);
      node.connect(this.analyser);
      // Do NOT connect analyser → destination for mic (feedback loop).
      // The analyser branch is already disconnected from gain here:
      this.analyser.disconnect();
      this.analyser.connect(this.ctx.createGain()); // silent sink keeps the node active
      this.source = node;
      this.sourceType = 'mic';
      this._micStream = stream;
    }

    stopMic() {
      if (this._micStream) {
        this._micStream.getTracks().forEach((t) => t.stop());
        this._micStream = null;
      }
      // Restore audible path for future sources
      try { this.analyser.disconnect(); } catch {}
      this.analyser.connect(this.gain);
    }

    // --- demo (procedural music) ---
    connectDemo() {
      this.init();
      this.disconnect();
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const master = ctx.createGain();
      master.gain.value = 0.35;
      master.connect(this.analyser);

      // Pad: slow chord via two detuned sawtooths + lowpass
      const chord = [220, 277.18, 329.63]; // A3 C#4 E4
      chord.forEach((freq) => {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = freq;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 800;
        lp.Q.value = 6;
        // slow filter sweep
        lp.frequency.setValueCurveAtTime(
          new Float32Array([500, 1800, 600, 1400, 500]),
          now, 16
        );
        const g = ctx.createGain();
        g.gain.value = 0.08;
        osc.connect(lp).connect(g).connect(master);
        osc.start(now);
        this.demoNodes.push(osc, lp, g);
      });

      // Kick pattern (every beat)
      const bpm = 118;
      const beat = 60 / bpm;
      const schedule = (fn, delay) => {
        const id = setTimeout(fn, delay * 1000);
        this._demoTimers.push(id);
      };
      this._demoTimers = [];

      const kick = (t) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.frequency.setValueAtTime(140, t);
        o.frequency.exponentialRampToValueAtTime(40, t + 0.15);
        g.gain.setValueAtTime(0.9, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
        o.connect(g).connect(master);
        o.start(t); o.stop(t + 0.3);
      };
      const hat = (t) => {
        const bufSize = ctx.sampleRate * 0.05;
        const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < bufSize; i++) d[i] = Math.random() * 2 - 1;
        const n = ctx.createBufferSource();
        n.buffer = buf;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 7000;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.25, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
        n.connect(hp).connect(g).connect(master);
        n.start(t);
      };
      const snare = (t) => {
        const bufSize = ctx.sampleRate * 0.2;
        const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < bufSize; i++) d[i] = Math.random() * 2 - 1;
        const n = ctx.createBufferSource();
        n.buffer = buf;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1800;
        bp.Q.value = 0.8;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.35, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
        n.connect(bp).connect(g).connect(master);
        n.start(t);
      };

      // Pre-schedule 8 bars, then loop via setInterval scheduler
      this._demoStart = now;
      this._demoTick = 0;
      const tick = () => {
        const t = this._demoStart + this._demoTick * beat;
        const step = this._demoTick % 16;
        if (step % 4 === 0) kick(t);            // 1, 5, 9, 13
        if (step === 4 || step === 12) snare(t); // 2 and 4
        if (step % 2 === 1) hat(t);              // offbeats
        this._demoTick++;
      };
      // Scheduler runs slightly ahead of audio clock
      this._demoInterval = setInterval(() => {
        while (this._demoStart + this._demoTick * beat < ctx.currentTime + 0.25) tick();
      }, 50);

      this.source = master;
      this.sourceType = 'demo';
    }

    stopDemo() {
      if (this._demoInterval) { clearInterval(this._demoInterval); this._demoInterval = null; }
      (this._demoTimers || []).forEach(clearTimeout);
      this._demoTimers = [];
      this.demoNodes.forEach((n) => { try { n.stop && n.stop(); n.disconnect(); } catch {} });
      this.demoNodes = [];
    }

    // --- sampling ---
    sample() {
      if (!this.analyser) return null;
      this.analyser.getByteFrequencyData(this.freqData);
      this.analyser.getByteTimeDomainData(this.timeData);
      return { freq: this.freqData, time: this.timeData, binCount: this.analyser.frequencyBinCount, sampleRate: this.ctx.sampleRate };
    }
  }

  // ================================================================
  // BEAT + BAND ANALYSIS
  // Splits the FFT into bass/mid/high, tracks RMS history per band,
  // detects beats when bass energy exceeds local variance threshold,
  // estimates BPM from median beat interval.
  // ================================================================
  class BandAnalyzer {
    constructor() {
      this.history = { bass: [], mid: [], high: [] };
      this.historySize = 43; // ~0.7s at 60fps
      this.beats = [];       // timestamps (ms)
      this.lastBeat = 0;
      this.bpm = null;
      this.beatPulse = 0;    // decays each frame, used by renderers
    }

    analyze(freq, sampleRate, binCount) {
      // Map bins to frequency ranges
      const nyquist = sampleRate / 2;
      const binHz = nyquist / binCount;

      const rms = (lo, hi) => {
        const a = Math.max(0, Math.floor(lo / binHz));
        const b = Math.min(binCount - 1, Math.ceil(hi / binHz));
        let sum = 0;
        for (let i = a; i <= b; i++) sum += freq[i] * freq[i];
        return Math.sqrt(sum / (b - a + 1)) / 255;
      };

      const bass = rms(20, 250);
      const mid = rms(250, 2500);
      const high = rms(2500, 10000);

      const pushHist = (key, v) => {
        const arr = this.history[key];
        arr.push(v);
        if (arr.length > this.historySize) arr.shift();
      };
      pushHist('bass', bass);
      pushHist('mid', mid);
      pushHist('high', high);

      // Beat detection on bass energy
      const arr = this.history.bass;
      let avg = 0;
      for (let i = 0; i < arr.length; i++) avg += arr[i];
      avg /= arr.length || 1;
      let variance = 0;
      for (let i = 0; i < arr.length; i++) variance += (arr[i] - avg) ** 2;
      variance /= arr.length || 1;

      const threshold = avg + Math.sqrt(variance) * 1.5 + 0.02;
      const now = performance.now();
      let beat = false;
      if (bass > threshold && bass > 0.15 && now - this.lastBeat > 220) {
        beat = true;
        this.lastBeat = now;
        this.beats.push(now);
        if (this.beats.length > 16) this.beats.shift();
        this.beatPulse = 1;
        this._estimateBPM();
      }

      this.beatPulse *= 0.92; // decay

      return { bass, mid, high, beat, beatPulse: this.beatPulse, bpm: this.bpm };
    }

    _estimateBPM() {
      if (this.beats.length < 4) return;
      const intervals = [];
      for (let i = 1; i < this.beats.length; i++) intervals.push(this.beats[i] - this.beats[i - 1]);
      intervals.sort((a, b) => a - b);
      const median = intervals[Math.floor(intervals.length / 2)];
      if (median <= 0) return;
      let bpm = 60000 / median;
      while (bpm < 70) bpm *= 2;
      while (bpm > 180) bpm /= 2;
      // Smooth: EMA
      this.bpm = this.bpm ? this.bpm * 0.7 + bpm * 0.3 : bpm;
    }
  }

  // ================================================================
  // RENDERER
  // Four canvas-2D visualization modes, shared trail/glow toolkit.
  // ================================================================
  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.mode = 'spectrum';
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.particles = [];
      this.trail = [];
      this.rotation = 0;
      this.resize();
      window.addEventListener('resize', () => this.resize());
    }

    resize() {
      const { canvas, dpr } = this;
      const w = window.innerWidth;
      const h = window.innerHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.width = w + 'px';
      canvas.style.height = h + 'px';
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.w = w;
      this.h = h;
    }

    setMode(mode) {
      this.mode = mode;
      this.particles.length = 0;
      this.trail.length = 0;
    }

    // Faint trail overlay for motion blur effect
    fade(alpha = 0.18) {
      const { ctx, w, h } = this;
      ctx.fillStyle = `rgba(7, 6, 10, ${alpha})`;
      ctx.fillRect(0, 0, w, h);
    }

    render(sample, bands) {
      if (!sample) { this.fade(0.05); return; }
      this.rotation += 0.002 + bands.bass * 0.02;
      switch (this.mode) {
        case 'spectrum':   return this.renderSpectrum(sample, bands);
        case 'orb':        return this.renderOrb(sample, bands);
        case 'particles':  return this.renderParticles(sample, bands);
        case 'wave':       return this.renderWave(sample, bands);
      }
    }

    // ---- Mode 1: mirrored spectrum bars with glow ----
    renderSpectrum(sample, bands) {
      const { ctx, w, h } = this;
      this.fade(0.22);
      const freq = sample.freq;
      const bars = 96;
      const step = Math.floor(sample.binCount * 0.6 / bars); // use first ~60% of spectrum (audible)
      const barW = w / bars;
      const cy = h * 0.55;

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < bars; i++) {
        let v = 0;
        for (let j = 0; j < step; j++) v = Math.max(v, freq[i * step + j]);
        v = v / 255;
        // Log curve for more natural visual
        const mag = Math.pow(v, 1.3) * h * 0.45 * (0.6 + bands.beatPulse * 0.5);

        const x = i * barW;
        const hue = 260 + (i / bars) * 60 + bands.high * 40;
        const grad = ctx.createLinearGradient(0, cy - mag, 0, cy + mag);
        grad.addColorStop(0, `hsla(${hue}, 90%, 70%, .9)`);
        grad.addColorStop(0.5, `hsla(${hue + 20}, 90%, 60%, .95)`);
        grad.addColorStop(1, `hsla(${hue + 40}, 80%, 55%, .4)`);
        ctx.fillStyle = grad;
        ctx.shadowColor = `hsl(${hue}, 90%, 60%)`;
        ctx.shadowBlur = 14 * v;
        ctx.fillRect(x + 1, cy - mag, barW - 2, mag * 2);
      }
      ctx.restore();

      // Central horizon line glow
      ctx.save();
      ctx.strokeStyle = `rgba(196, 169, 255, ${0.15 + bands.beatPulse * 0.4})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, cy);
      ctx.lineTo(w, cy);
      ctx.stroke();
      ctx.restore();
    }

    // ---- Mode 2: radial orb with spikes + pulsing core ----
    renderOrb(sample, bands) {
      const { ctx, w, h } = this;
      this.fade(0.14);
      const cx = w / 2, cy = h / 2;
      const freq = sample.freq;
      const points = 180;
      const baseR = Math.min(w, h) * 0.18;
      const maxR = Math.min(w, h) * 0.22;

      // Outer spikes
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(this.rotation);
      ctx.lineWidth = 2;
      ctx.globalCompositeOperation = 'lighter';

      for (let i = 0; i < points; i++) {
        const bin = Math.floor((i / points) * sample.binCount * 0.5);
        const v = freq[bin] / 255;
        const angle = (i / points) * Math.PI * 2;
        const r1 = baseR + v * maxR * (0.9 + bands.beatPulse * 0.6);
        const hue = 220 + (i / points) * 120 + bands.mid * 60;
        ctx.strokeStyle = `hsla(${hue}, 90%, 65%, ${0.35 + v * 0.55})`;
        ctx.beginPath();
        ctx.moveTo(Math.cos(angle) * baseR, Math.sin(angle) * baseR);
        ctx.lineTo(Math.cos(angle) * r1, Math.sin(angle) * r1);
        ctx.stroke();
      }
      ctx.restore();

      // Core: pulsing gradient
      const coreR = baseR * (0.75 + bands.bass * 0.6 + bands.beatPulse * 0.2);
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR);
      grad.addColorStop(0, `hsla(280, 90%, 80%, ${0.8 + bands.bass * 0.2})`);
      grad.addColorStop(0.6, `hsla(260, 90%, 55%, ${0.4 + bands.mid * 0.3})`);
      grad.addColorStop(1, 'hsla(240, 80%, 20%, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
      ctx.fill();

      // Beat ring
      if (bands.beatPulse > 0.4) {
        ctx.strokeStyle = `rgba(255, 122, 154, ${bands.beatPulse * 0.6})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, coreR + (1 - bands.beatPulse) * 120, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // ---- Mode 3: particles emitted on beats with physics ----
    renderParticles(sample, bands) {
      const { ctx, w, h } = this;
      this.fade(0.12);
      const cx = w / 2, cy = h / 2;

      // Emit on beat
      if (bands.beat || bands.bass > 0.25) {
        const count = Math.floor(20 + bands.bass * 60);
        for (let i = 0; i < count; i++) {
          const angle = Math.random() * Math.PI * 2;
          const speed = 1 + Math.random() * (3 + bands.bass * 8);
          this.particles.push({
            x: cx, y: cy,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            life: 1,
            size: 1 + Math.random() * 3,
            hue: 240 + Math.random() * 120,
          });
        }
      }
      // Cap
      if (this.particles.length > 800) this.particles.splice(0, this.particles.length - 800);

      // Update + draw
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.vx *= 0.985;
        p.vy *= 0.985;
        p.vy += 0.02; // slight gravity
        p.life -= 0.008;
        if (p.life <= 0 || p.x < -10 || p.x > w + 10 || p.y > h + 10) {
          this.particles.splice(i, 1);
          continue;
        }
        const alpha = p.life * (0.5 + bands.high * 0.5);
        ctx.fillStyle = `hsla(${p.hue}, 90%, 65%, ${alpha})`;
        ctx.shadowColor = `hsl(${p.hue}, 90%, 60%)`;
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Core dot
      ctx.fillStyle = `rgba(255,255,255,${0.3 + bands.beatPulse * 0.5})`;
      ctx.beginPath();
      ctx.arc(cx, cy, 4 + bands.bass * 12, 0, Math.PI * 2);
      ctx.fill();
    }

    // ---- Mode 4: smooth waveform with echo trails ----
    renderWave(sample, bands) {
      const { ctx, w, h } = this;
      this.fade(0.1);
      const time = sample.time;
      const cy = h / 2;

      // Store snapshot for trail
      const snap = new Float32Array(time.length);
      for (let i = 0; i < time.length; i++) snap[i] = (time[i] - 128) / 128;
      this.trail.push({ data: snap, life: 1, bass: bands.bass });
      if (this.trail.length > 8) this.trail.shift();

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineWidth = 1.5;

      // Draw each echo
      for (let t = 0; t < this.trail.length; t++) {
        const layer = this.trail[t];
        layer.life *= 0.9;
        const alpha = layer.life * 0.6;
        const amp = h * 0.25 * (0.8 + layer.bass * 0.8);
        const hue = 260 + t * 8;

        ctx.strokeStyle = `hsla(${hue}, 90%, 70%, ${alpha})`;
        ctx.shadowColor = `hsl(${hue}, 90%, 60%)`;
        ctx.shadowBlur = 6;
        ctx.beginPath();
        const step = Math.ceil(layer.data.length / w);
        for (let i = 0, x = 0; i < layer.data.length; i += step, x += step * (w / layer.data.length)) {
          const y = cy + layer.data[i] * amp + (t - this.trail.length / 2) * 8;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  // ================================================================
  // UI CONTROLLER
  // Wires DOM to AudioEngine + Renderer. Handles file, mic, demo,
  // transport, keyboard shortcuts, drag-and-drop, fullscreen.
  // ================================================================
  class App {
    constructor() {
      this.audio = new AudioEngine();
      this.bands = new BandAnalyzer();
      this.canvas = document.getElementById('stage');
      this.renderer = new Renderer(this.canvas);
      this.player = document.getElementById('player');
      this.fileInput = document.getElementById('fileInput');
      this.empty = document.getElementById('empty');
      this.transport = document.getElementById('transport');
      this.playBtn = document.getElementById('playBtn');
      this.bpmEl = document.getElementById('bpmValue');
      this.bassBar = document.getElementById('bassBar');
      this.midBar = document.getElementById('midBar');
      this.highBar = document.getElementById('highBar');
      this.trackTitle = document.getElementById('trackTitle');
      this.trackMeta = document.getElementById('trackMeta');
      this.progress = document.getElementById('progress');
      this.progressFill = document.getElementById('progressFill');
      this.progressThumb = document.getElementById('progressThumb');
      this.toastEl = document.getElementById('toast');

      this.bindUI();
      this.loop();
    }

    bindUI() {
      // Sources
      document.querySelectorAll('[data-action="file"]').forEach((b) =>
        b.addEventListener('click', () => this.fileInput.click())
      );
      document.querySelectorAll('[data-action="mic"]').forEach((b) =>
        b.addEventListener('click', () => this.useMic())
      );
      document.querySelectorAll('[data-action="demo"]').forEach((b) =>
        b.addEventListener('click', () => this.useDemo())
      );

      this.fileInput.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (file) this.useFile(file);
      });

      // Transport
      this.playBtn.addEventListener('click', () => this.togglePlay());
      this.player.addEventListener('timeupdate', () => this.updateProgress());
      this.player.addEventListener('loadedmetadata', () => this.updateProgress());
      this.player.addEventListener('play', () => { this.playBtn.textContent = '❚❚'; });
      this.player.addEventListener('pause', () => { this.playBtn.textContent = '▶'; });
      this.player.addEventListener('ended', () => { this.playBtn.textContent = '▶'; });

      // Seek
      this.progress.addEventListener('click', (e) => {
        if (!this.player.duration) return;
        const rect = this.progress.getBoundingClientRect();
        const pct = (e.clientX - rect.left) / rect.width;
        this.player.currentTime = pct * this.player.duration;
      });

      // Modes
      document.querySelectorAll('.mode-btn').forEach((b) =>
        b.addEventListener('click', () => {
          document.querySelectorAll('.mode-btn').forEach((x) => x.classList.remove('active'));
          b.classList.add('active');
          this.renderer.setMode(b.dataset.mode);
          this.toast(`Modo: ${b.textContent}`);
        })
      );

      // Drag and drop
      ['dragenter', 'dragover'].forEach((ev) =>
        window.addEventListener(ev, (e) => { e.preventDefault(); document.body.classList.add('dragging'); })
      );
      ['dragleave', 'drop'].forEach((ev) =>
        window.addEventListener(ev, (e) => {
          e.preventDefault();
          if (ev === 'dragleave' && e.relatedTarget) return;
          document.body.classList.remove('dragging');
        })
      );
      window.addEventListener('drop', (e) => {
        const file = e.dataTransfer.files[0];
        if (file && file.type.startsWith('audio/')) this.useFile(file);
      });

      // Fullscreen
      document.getElementById('fullscreenBtn').addEventListener('click', () => this.toggleFullscreen());

      // Keyboard
      window.addEventListener('keydown', (e) => {
        if (e.target.tagName === 'INPUT') return;
        if (e.code === 'Space') { e.preventDefault(); this.togglePlay(); }
        if (e.code === 'KeyF') this.toggleFullscreen();
        if (e.code === 'Digit1') this.pickMode('spectrum');
        if (e.code === 'Digit2') this.pickMode('orb');
        if (e.code === 'Digit3') this.pickMode('particles');
        if (e.code === 'Digit4') this.pickMode('wave');
      });
    }

    pickMode(name) {
      const btn = document.querySelector(`.mode-btn[data-mode="${name}"]`);
      if (btn) btn.click();
    }

    async useFile(file) {
      await this.audio.resume();
      this.audio.stopMic();
      const url = URL.createObjectURL(file);
      this.player.src = url;
      this.audio.connectMediaElement(this.player);
      this.trackTitle.textContent = file.name.replace(/\.[^.]+$/, '');
      this.reveal();
      try {
        await this.player.play();
      } catch (err) {
        this.toast('Pressione play para começar');
      }
    }

    async useMic() {
      try {
        await this.audio.resume();
        await this.audio.connectMic();
        this.trackTitle.textContent = 'Entrada: microfone';
        this.trackMeta.textContent = 'live';
        this.player.pause();
        this.player.src = '';
        this.reveal();
        this.toast('Microfone ativo');
      } catch (err) {
        this.toast('Permissão de microfone negada');
      }
    }

    async useDemo() {
      await this.audio.resume();
      this.audio.stopMic();
      this.audio.connectDemo();
      this.trackTitle.textContent = 'Demo procedural · 118 BPM';
      this.trackMeta.textContent = 'generated';
      this.player.pause();
      this.player.src = '';
      this.reveal();
      this.toast('Demo rodando');
    }

    togglePlay() {
      if (this.audio.sourceType !== 'file') return;
      if (this.player.paused) this.player.play();
      else this.player.pause();
    }

    updateProgress() {
      if (this.audio.sourceType !== 'file' || !this.player.duration) return;
      const pct = (this.player.currentTime / this.player.duration) * 100;
      this.progressFill.style.width = pct + '%';
      this.progressThumb.style.left = pct + '%';
      const fmt = (s) => {
        const m = Math.floor(s / 60);
        const sec = Math.floor(s % 60).toString().padStart(2, '0');
        return `${m}:${sec}`;
      };
      this.trackMeta.textContent = `${fmt(this.player.currentTime)} / ${fmt(this.player.duration)}`;
    }

    reveal() {
      this.empty.classList.add('hidden');
      this.transport.hidden = false;
    }

    toggleFullscreen() {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(() => {});
      } else {
        document.exitFullscreen().catch(() => {});
      }
    }

    toast(msg) {
      this.toastEl.textContent = msg;
      this.toastEl.hidden = false;
      this.toastEl.classList.add('show');
      clearTimeout(this._toastTimer);
      this._toastTimer = setTimeout(() => {
        this.toastEl.classList.remove('show');
      }, 2000);
    }

    loop() {
      const frame = () => {
        const sample = this.audio.sample();
        let bands = { bass: 0, mid: 0, high: 0, beat: false, beatPulse: 0, bpm: null };
        if (sample) {
          bands = this.bands.analyze(sample.freq, sample.sampleRate, sample.binCount);
          // Update HUD
          this.bassBar.style.width = Math.min(100, bands.bass * 180) + '%';
          this.midBar.style.width = Math.min(100, bands.mid * 180) + '%';
          this.highBar.style.width = Math.min(100, bands.high * 180) + '%';
          if (bands.bpm) this.bpmEl.textContent = Math.round(bands.bpm);
        }
        this.renderer.render(sample, bands);
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    }
  }

  // Boot
  window.addEventListener('DOMContentLoaded', () => new App());
})();
