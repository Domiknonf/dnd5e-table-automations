/**
 * The puzzle board's sounds, made from filtered noise on the spot so the module
 * ships no audio files. They run through Foundry's interface channel when it can be
 * reached (so the player's own volume slider counts); no sound is ever worth an error.
 */

/** A burst of noise: `freq` low-pass, `length` and `delay` in seconds. */
function noise(ctx, out, { length, freq, gain, delay = 0, attack = 0.005, type = "lowpass" }) {
  const start = ctx.currentTime + delay;
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * length), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = freq;
  const envelope = ctx.createGain();
  envelope.gain.setValueAtTime(0.0001, start);
  envelope.gain.exponentialRampToValueAtTime(gain, start + attack);
  envelope.gain.exponentialRampToValueAtTime(0.0001, start + length);
  source.connect(filter).connect(envelope).connect(out);
  source.start(start);
}

export const SOUNDS = {
  /** A stone set into stone. */
  place(ctx, out) {
    noise(ctx, out, { length: 0.16, freq: 260, gain: 0.9 });
    noise(ctx, out, { length: 0.05, freq: 1800, gain: 0.15 });
  },
  /** Iron on iron. */
  key(ctx, out) {
    noise(ctx, out, { length: 0.05, freq: 3200, gain: 0.25, type: "bandpass" });
    noise(ctx, out, { length: 0.12, freq: 2100, gain: 0.2, delay: 0.04, type: "bandpass" });
  },
  /** A lock that does not give, then a hum that swells and fades. */
  glow(ctx, out) {
    noise(ctx, out, { length: 0.1, freq: 700, gain: 0.5 });
    noise(ctx, out, { length: 2.4, freq: 180, gain: 0.7, delay: 0.5, attack: 1.4 });
    noise(ctx, out, { length: 2.2, freq: 900, gain: 0.06, delay: 0.7, attack: 1.4, type: "bandpass" });
  },
  /** Something small and golden into a bag. */
  coin(ctx, out) {
    for (const delay of [0, 0.05, 0.12]) noise(ctx, out, { length: 0.06, freq: 5200, gain: 0.12, delay, type: "bandpass" });
  },
  /** A light that comes. */
  hum(ctx, out) {
    noise(ctx, out, { length: 1.6, freq: 200, gain: 0.5, attack: 0.7 });
    noise(ctx, out, { length: 1.4, freq: 1100, gain: 0.05, delay: 0.1, attack: 0.7, type: "bandpass" });
  },
  /** Water on hot stone. */
  steam(ctx, out) {
    noise(ctx, out, { length: 0.3, freq: 900, gain: 0.3 });
    noise(ctx, out, { length: 2, freq: 3000, gain: 0.3, delay: 0.15, attack: 0.05, type: "highpass" });
  },
  /** Portcullises. */
  slam(ctx, out) {
    for (const delay of [0, 0.07, 0.16, 0.21]) {
      noise(ctx, out, { length: 0.5, freq: 220, gain: 0.9, delay });
      noise(ctx, out, { length: 0.15, freq: 2400, gain: 0.25, delay, type: "bandpass" });
    }
  },
  /** Rays: the hum breaks loose. */
  rays(ctx, out) {
    noise(ctx, out, { length: 0.1, freq: 700, gain: 0.5 });
    noise(ctx, out, { length: 0.5, freq: 300, gain: 0.6, delay: 0.3, attack: 0.4 });
    noise(ctx, out, { length: 1.3, freq: 1500, gain: 0.35, delay: 0.7, attack: 0.02, type: "highpass" });
    noise(ctx, out, { length: 1.4, freq: 150, gain: 0.9, delay: 0.7, attack: 0.02 });
  },
  /** The lock gives, the pedestal turns. */
  unlock(ctx, out) {
    noise(ctx, out, { length: 0.08, freq: 2600, gain: 0.4, type: "bandpass" });
    noise(ctx, out, { length: 0.15, freq: 400, gain: 0.8, delay: 0.3 });
    noise(ctx, out, { length: 2.6, freq: 190, gain: 0.8, delay: 0.7, attack: 0.4 });
  },
  /** Lightning, then the pieces dropping. */
  shock(ctx, out) {
    for (const delay of [0, 0.09, 0.15, 0.31, 0.4, 0.62]) {
      noise(ctx, out, { length: 0.09, freq: 2400, gain: 0.35, delay, type: "highpass" });
    }
    noise(ctx, out, { length: 0.9, freq: 140, gain: 0.8 });
    for (const delay of [1.1, 1.19, 1.31]) noise(ctx, out, { length: 0.12, freq: 420, gain: 0.5, delay });
  },
  /** A slab grinding upwards. */
  solved(ctx, out) {
    noise(ctx, out, { length: 4, freq: 170, gain: 0.9, delay: 1.4, attack: 0.6 });
    noise(ctx, out, { length: 3.6, freq: 650, gain: 0.12, delay: 1.5, attack: 0.8 });
  }
};

export function playSound(kind) {
  try {
    const ctx = game.audio?.interface;
    if (!SOUNDS[kind] || typeof ctx?.createGain !== "function" || ctx.state !== "running") return;
    let out = ctx.gainNode;
    if (!out) {
      out = ctx.createGain();
      out.gain.value = Number(game.settings.get("core", "globalInterfaceVolume")) || 0;
      out.connect(ctx.destination);
    }
    SOUNDS[kind](ctx, out);
  } catch (err) {
    console.debug("dnd5e-table-automations | puzzle board: no sound", err);
  }
}
