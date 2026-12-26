import * as Tone from "tone";
import type { BeatPattern, Effects } from "./types";

export type TrackAudioGraph = {
  player: Tone.Player;
  pitch: Tone.PitchShift;
  low: Tone.Filter;
  high: Tone.Filter;
  reverb: Tone.Reverb;
  delay: Tone.FeedbackDelay;
  compressor: Tone.Compressor;
  gate: Tone.Gate;
  filter: Tone.Filter;
  deEsser: Tone.MultibandCompressor;
  chorus: Tone.Chorus;
  flanger: Tone.Chorus;
  phaser: Tone.Phaser;
  tremolo: Tone.Tremolo;
  distortion: Tone.Distortion;
  limiter: Tone.Limiter;
  volume: Tone.Volume;
  panner: Tone.Panner;
};

export function createGraph(
  url: string | undefined,
  effects: Effects,
  volumeDb: number,
  pan: number,
): TrackAudioGraph {
  const player = new Tone.Player(url);
  const gate = new Tone.Gate(-80 + effects.noiseGate * 60, 0.05);
  const pitch = new Tone.PitchShift(effects.pitchShift);
  const filter = new Tone.Filter({ type: "highpass", frequency: effects.filterCutoffHz });
  const low = new Tone.Filter({ type: "lowshelf", frequency: 250, gain: effects.lowShelfGain });
  const high = new Tone.Filter({ type: "highshelf", frequency: 4000, gain: effects.highShelfGain });
  const deEsser = new Tone.MultibandCompressor({
    low: { threshold: -24, ratio: 2 },
    mid: { threshold: -24, ratio: 2 },
    high: {
      threshold: -24 - effects.deEsser * 30,
      ratio: 1 + effects.deEsser * 12,
    },
  });
  const chorus = new Tone.Chorus({ frequency: 1.5, delayTime: 3.5, depth: 0.5, wet: effects.chorusWet }).start();
  const flanger = new Tone.Chorus({
    frequency: 0.15,
    delayTime: 1.2,
    depth: 0.9,
    feedback: 0.45,
    wet: effects.flangerWet,
  }).start();
  const phaser = new Tone.Phaser({ frequency: 0.5, octaves: 3, baseFrequency: 350, wet: effects.phaserWet });
  const tremolo = new Tone.Tremolo({ frequency: 5, depth: 0.6, wet: effects.tremoloWet }).start();
  const distortion = new Tone.Distortion({ distortion: 0.8, wet: effects.distortion });
  const reverb = new Tone.Reverb({ decay: 2, wet: effects.reverbWet });
  const delay = new Tone.FeedbackDelay({
    delayTime: effects.delayTime,
    feedback: 0.25,
    wet: effects.delayWet,
  });
  const compressor = new Tone.Compressor({
    threshold: -12 - effects.compression * 36,
    ratio: 8,
    attack: 0.01,
    release: 0.15,
  });
  const limiter = new Tone.Limiter(effects.limiterThreshold);
  const volume = new Tone.Volume(volumeDb);
  const panner = new Tone.Panner(pan);
  player.chain(
    gate,
    pitch,
    filter,
    low,
    high,
    deEsser,
    chorus,
    flanger,
    phaser,
    tremolo,
    distortion,
    reverb,
    delay,
    compressor,
    limiter,
    volume,
    panner,
    Tone.Destination,
  );
  return {
    player,
    pitch,
    low,
    high,
    reverb,
    delay,
    compressor,
    gate,
    filter,
    deEsser,
    chorus,
    flanger,
    phaser,
    tremolo,
    distortion,
    limiter,
    volume,
    panner,
  };
}

type AutomatableParam = {
  setValueAtTime(value: number, time: number): unknown;
  linearRampToValueAtTime(value: number, time: number): unknown;
  cancelScheduledValues(time: number): unknown;
};

function fadeParam(
  parameter: AutomatableParam,
  start: number,
  end: number,
  initial: number,
  target: number,
) {
  const fade = Math.min(0.15, (end - start) / 2);
  parameter.cancelScheduledValues(start);
  parameter.setValueAtTime(initial, start);
  parameter.linearRampToValueAtTime(target, start + fade);
  parameter.setValueAtTime(target, Math.max(start + fade, end - fade));
  parameter.linearRampToValueAtTime(initial, end);
}

export function automateRegion(
  graph: TrackAudioGraph,
  region: { start: number; end: number },
  base: Effects,
  target: Effects,
) {
  const fade = Math.min(0.15, (region.end - region.start) / 2);
  const pitchSteps = 10;
  for (let step = 1; step <= pitchSteps; step += 1) {
    const progress = step / pitchSteps;
    Tone.Transport.scheduleOnce(
      () => {
        graph.pitch.pitch = base.pitchShift + (target.pitchShift - base.pitchShift) * progress;
      },
      region.start + fade * progress,
    );
    Tone.Transport.scheduleOnce(
      () => {
        graph.pitch.pitch = target.pitchShift + (base.pitchShift - target.pitchShift) * progress;
      },
      region.end - fade + fade * progress,
    );
  }
  fadeParam(graph.low.gain, region.start, region.end, base.lowShelfGain, target.lowShelfGain);
  fadeParam(graph.high.gain, region.start, region.end, base.highShelfGain, target.highShelfGain);
  fadeParam(graph.reverb.wet, region.start, region.end, base.reverbWet, target.reverbWet);
  fadeParam(graph.delay.wet, region.start, region.end, base.delayWet, target.delayWet);
  fadeParam(
    graph.delay.delayTime,
    region.start,
    region.end,
    Tone.Time(base.delayTime).toSeconds(),
    Tone.Time(target.delayTime).toSeconds(),
  );
  fadeParam(
    graph.compressor.threshold,
    region.start,
    region.end,
    -12 - base.compression * 36,
    -12 - target.compression * 36,
  );
  fadeParam(graph.volume.volume, region.start, region.end, base.volumeDb, target.volumeDb);
  fadeParam(
    graph.deEsser.high.threshold,
    region.start,
    region.end,
    -24 - base.deEsser * 30,
    -24 - target.deEsser * 30,
  );
  fadeParam(
    graph.deEsser.high.ratio,
    region.start,
    region.end,
    1 + base.deEsser * 12,
    1 + target.deEsser * 12,
  );
  fadeParam(
    graph.limiter.threshold,
    region.start,
    region.end,
    base.limiterThreshold,
    target.limiterThreshold,
  );
  fadeParam(graph.filter.frequency, region.start, region.end, base.filterCutoffHz, target.filterCutoffHz);
  fadeParam(graph.chorus.wet, region.start, region.end, base.chorusWet, target.chorusWet);
  fadeParam(graph.flanger.wet, region.start, region.end, base.flangerWet, target.flangerWet);
  fadeParam(graph.phaser.wet, region.start, region.end, base.phaserWet, target.phaserWet);
  fadeParam(graph.tremolo.wet, region.start, region.end, base.tremoloWet, target.tremoloWet);
  fadeParam(graph.distortion.wet, region.start, region.end, base.distortion, target.distortion);
  const steps = 10;
  for (let step = 1; step <= steps; step += 1) {
    const progress = step / steps;
    Tone.Transport.scheduleOnce(
      () => { graph.gate.threshold = -80 + (base.noiseGate + (target.noiseGate - base.noiseGate) * progress) * 60; },
      region.start + fade * progress,
    );
    Tone.Transport.scheduleOnce(
      () => { graph.gate.threshold = -80 + (target.noiseGate + (base.noiseGate - target.noiseGate) * progress) * 60; },
      region.end - fade + fade * progress,
    );
  }
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

export function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

export function createAudioUrl(base64: string, fileName: string): string {
  const extension = fileName.split(".").pop()?.toLowerCase();
  const mime = extension === "mp3" ? "audio/mpeg" : extension === "ogg" ? "audio/ogg" : "audio/wav";
  return URL.createObjectURL(new Blob([toArrayBuffer(fromBase64(base64))], { type: mime }));
}

export function encodeWav(audio: AudioBuffer): Uint8Array {
  const channels = audio.numberOfChannels;
  const frames = audio.length;
  const bytes = new ArrayBuffer(44 + frames * channels * 2);
  const view = new DataView(bytes);
  const write = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) {
      view.setUint8(offset + index, text.charCodeAt(index));
    }
  };
  write(0, "RIFF");
  view.setUint32(4, bytes.byteLength - 8, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, audio.sampleRate, true);
  view.setUint32(28, audio.sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, frames * channels * 2, true);

  const channelData = Array.from({ length: channels }, (_, channel) => audio.getChannelData(channel));
  let offset = 44;
  for (let frame = 0; frame < frames; frame += 1) {
    for (let channel = 0; channel < channels; channel += 1) {
      const sample = Math.max(-1, Math.min(1, channelData[channel][frame]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Uint8Array(bytes);
}

export async function renderBeat(pattern: BeatPattern): Promise<Uint8Array> {
  const sampleRate = 44100;
  const beatSeconds = 60 / pattern.bpm;
  const stepSeconds = beatSeconds / 4;
  const duration = pattern.bars * 4 * beatSeconds;
  const context = new OfflineAudioContext(2, Math.ceil(duration * sampleRate), sampleRate);
  const noise = context.createBuffer(1, sampleRate, sampleRate);
  const noiseData = noise.getChannelData(0);
  for (let index = 0; index < noiseData.length; index += 1) {
    noiseData[index] = Math.random() * 2 - 1;
  }

  const playNoise = (at: number, decay: number, level: number, highpass: number) => {
    const source = context.createBufferSource();
    source.buffer = noise;
    const filter = context.createBiquadFilter();
    filter.type = highpass > 0 ? "highpass" : "lowpass";
    filter.frequency.value = highpass || 1500;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.linearRampToValueAtTime(level, at + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + decay);
    source.connect(filter).connect(gain).connect(context.destination);
    source.start(at);
    source.stop(at + decay + 0.005);
  };

  const playKick = (at: number) => {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(155, at);
    oscillator.frequency.exponentialRampToValueAtTime(47, at + 0.12);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.linearRampToValueAtTime(0.78, at + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.34);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.36);
  };

  const playBass = (at: number, frequency: number) => {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "triangle";
    oscillator.frequency.setValueAtTime(frequency, at);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.linearRampToValueAtTime(0.16, at + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.18);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.2);
  };

  for (let bar = 0; bar < pattern.bars; bar += 1) {
    for (let step = 0; step < 16; step += 1) {
      const at = bar * beatSeconds * 4 + step * stepSeconds + 0.001;
      if (pattern.kick[step]) {
        playKick(at);
        if (step % 4 === 0) playBass(at, bar % 2 === 0 ? 65.41 : 49);
      }
      if (pattern.snare[step]) playNoise(at, 0.15, 0.22, 0);
      if (pattern.hat[step]) playNoise(at, 0.04, step % 4 === 0 ? 0.095 : 0.06, 7500);
    }
  }
  return encodeWav(await context.startRendering());
}
