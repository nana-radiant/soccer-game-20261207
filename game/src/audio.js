// Procedural WebAudio sound effects for Striker Cup. Zero audio files.

export function createAudio() {
  let ctx = null;
  let noiseBuffer = null;
  let enabled = true;

  function ensureContext() {
    if (!enabled) return null;
    try {
      const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!ctx) {
        ctx = new AudioCtx();
      }
      if (ctx.state === 'suspended') {
        const res = ctx.resume();
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      }
      if (!noiseBuffer) {
        const length = Math.floor(ctx.sampleRate * 1.6);
        const buf = ctx.createBuffer(1, length, ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < length; i++) {
          data[i] = Math.random() * 2 - 1;
        }
        noiseBuffer = buf;
      }
      return ctx;
    } catch {
      return null;
    }
  }

  function kick(power = 0.5) {
    try {
      const ac = ensureContext();
      if (!ac) return;
      const now = ac.currentTime;
      const p = Math.max(0, Math.min(1, Number.isFinite(power) ? power : 0.5));

      // Low sine thump scaled by kick power.
      const osc = ac.createOscillator();
      const thumpGain = ac.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(125 + p * 65, now);
      osc.frequency.exponentialRampToValueAtTime(42 + p * 14, now + 0.095 + p * 0.035);

      thumpGain.gain.setValueAtTime(0.001, now);
      thumpGain.gain.linearRampToValueAtTime(0.26 + p * 0.28, now + 0.006);
      thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11 + p * 0.04);

      osc.connect(thumpGain);
      thumpGain.connect(ac.destination);
      osc.start(now);
      osc.stop(now + 0.16);

      // Short filtered noise burst for boot-on-leather impact.
      const noise = ac.createBufferSource();
      noise.buffer = noiseBuffer;
      const filter = ac.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(850 + p * 950, now);
      filter.Q.setValueAtTime(1.5, now);

      const noiseGain = ac.createGain();
      noiseGain.gain.setValueAtTime(0.14 + p * 0.22, now);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.055 + p * 0.03);

      noise.connect(filter);
      filter.connect(noiseGain);
      noiseGain.connect(ac.destination);
      noise.start(now, Math.random() * 0.5, 0.1);
    } catch {
      // Ignore audio errors.
    }
  }

  function playWhistleBlast(ac, start, duration, baseFreq) {
    const end = start + duration;

    // Two-tone square-ish oscillators filtered into a bright referee whistle.
    const osc1 = ac.createOscillator();
    const osc2 = ac.createOscillator();
    osc1.type = 'square';
    osc2.type = 'square';
    osc1.frequency.setValueAtTime(baseFreq, start);
    osc2.frequency.setValueAtTime(baseFreq * 1.075, start);

    // Pea-whistle LFO warble on pitch.
    const lfo = ac.createOscillator();
    const lfoPitch = ac.createGain();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(36, start);
    lfoPitch.gain.setValueAtTime(95, start);
    lfo.connect(lfoPitch);
    lfoPitch.connect(osc1.frequency);
    lfoPitch.connect(osc2.frequency);

    const bp = ac.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(baseFreq * 1.03, start);
    bp.Q.setValueAtTime(3.2, start);

    const amp = ac.createGain();
    amp.gain.setValueAtTime(0.0001, start);
    amp.gain.linearRampToValueAtTime(0.14, start + 0.018);
    amp.gain.setValueAtTime(0.13, Math.max(start + 0.02, end - 0.045));
    amp.gain.exponentialRampToValueAtTime(0.0001, end);

    const g1 = ac.createGain();
    const g2 = ac.createGain();
    g1.gain.value = 0.65;
    g2.gain.value = 0.45;

    osc1.connect(g1);
    osc2.connect(g2);
    g1.connect(bp);
    g2.connect(bp);
    bp.connect(amp);
    amp.connect(ac.destination);

    osc1.start(start);
    osc2.start(start);
    lfo.start(start);
    osc1.stop(end + 0.02);
    osc2.stop(end + 0.02);
    lfo.stop(end + 0.02);
  }

  function whistle(kind = 'short') {
    try {
      const ac = ensureContext();
      if (!ac) return;
      const now = ac.currentTime;

      if (kind === 'fulltime') {
        playWhistleBlast(ac, now, 0.16, 2720);
        playWhistleBlast(ac, now + 0.25, 0.16, 2760);
        playWhistleBlast(ac, now + 0.52, 0.62, 2680);
      } else if (kind === 'long') {
        playWhistleBlast(ac, now, 0.48, 2700);
      } else {
        playWhistleBlast(ac, now, 0.19, 2760);
      }
    } catch {
      // Ignore audio errors.
    }
  }

  function cheer() {
    try {
      const ac = ensureContext();
      if (!ac) return;
      const now = ac.currentTime;
      const dur = 1.5;

      // Filtered noise crowd swell.
      const noise = ac.createBufferSource();
      noise.buffer = noiseBuffer;
      noise.loop = true;

      const filter = ac.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(620, now);
      filter.frequency.linearRampToValueAtTime(1450, now + 0.35);
      filter.frequency.linearRampToValueAtTime(820, now + dur);
      filter.Q.setValueAtTime(0.9, now);

      const nGain = ac.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.24, now + 0.22);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(ac.destination);
      noise.start(now, Math.random() * 0.4, dur + 0.05);

      // Several detuned formant-filtered voices for stadium roar.
      const voiceCount = 5;
      for (let i = 0; i < voiceCount; i++) {
        const osc = ac.createOscillator();
        osc.type = i % 2 === 0 ? 'sawtooth' : 'triangle';
        const base = 240 + Math.random() * 280;
        const detune = (Math.random() - 0.5) * 35;
        const startOffset = Math.random() * 0.12;
        const vDur = 0.9 + Math.random() * 0.55;

        osc.frequency.setValueAtTime(base, now + startOffset);
        osc.frequency.linearRampToValueAtTime(base * (1.06 + Math.random() * 0.12), now + startOffset + 0.35);
        osc.frequency.linearRampToValueAtTime(base * 0.95, now + startOffset + vDur);
        osc.detune.setValueAtTime(detune, now + startOffset);

        const vFilter = ac.createBiquadFilter();
        vFilter.type = 'bandpass';
        vFilter.frequency.setValueAtTime(750 + Math.random() * 700, now + startOffset);
        vFilter.Q.setValueAtTime(2.2, now + startOffset);

        const vGain = ac.createGain();
        vGain.gain.setValueAtTime(0.0001, now + startOffset);
        vGain.gain.linearRampToValueAtTime(0.032, now + startOffset + 0.18);
        vGain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + vDur);

        osc.connect(vFilter);
        vFilter.connect(vGain);
        vGain.connect(ac.destination);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + vDur + 0.03);
      }
    } catch {
      // Ignore audio errors.
    }
  }

  function save() {
    try {
      const ac = ensureContext();
      if (!ac) return;
      const now = ac.currentTime;

      // Glove punch thud.
      const osc = ac.createOscillator();
      const g = ac.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(230, now);
      osc.frequency.exponentialRampToValueAtTime(88, now + 0.085);

      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.24, now + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);

      osc.connect(g);
      g.connect(ac.destination);
      osc.start(now);
      osc.stop(now + 0.12);

      // Sharp leather slap.
      const noise = ac.createBufferSource();
      noise.buffer = noiseBuffer;
      const bp = ac.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1650, now);
      bp.Q.setValueAtTime(2.0, now);

      const ng = ac.createGain();
      ng.gain.setValueAtTime(0.18, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.075);

      noise.connect(bp);
      bp.connect(ng);
      ng.connect(ac.destination);
      noise.start(now, Math.random() * 0.5, 0.1);
    } catch {
      // Ignore audio errors.
    }
  }

  function click() {
    try {
      const ac = ensureContext();
      if (!ac) return;
      const now = ac.currentTime;

      const osc = ac.createOscillator();
      const g = ac.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(740, now);
      osc.frequency.exponentialRampToValueAtTime(460, now + 0.038);

      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.12, now + 0.004);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.042);

      osc.connect(g);
      g.connect(ac.destination);
      osc.start(now);
      osc.stop(now + 0.05);
    } catch {
      // Ignore audio errors.
    }
  }

  function setEnabled(b) {
    enabled = Boolean(b);
  }

  return {
    kick,
    whistle,
    cheer,
    save,
    click,
    setEnabled,
  };
}
