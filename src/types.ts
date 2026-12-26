export type Effects = {
  pitchShift: number;
  lowShelfGain: number;
  highShelfGain: number;
  reverbWet: number;
  delayWet: number;
  delayTime: string;
  compression: number;
  volumeDb: number;
  noiseGate: number;
  deEsser: number;
  filterCutoffHz: number;
  chorusWet: number;
  flangerWet: number;
  phaserWet: number;
  tremoloWet: number;
  distortion: number;
  limiterThreshold: number;
};

export type Region = {
  id: string;
  start: number;
  end: number;
  instruction?: string;
  effects?: Effects;
  explanation?: string;
  chat?: ChatMessage[];
};

export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
};

export type WebSource = {
  title: string;
  url: string;
  snippet: string;
};

export type AgentMessage = {
  role: "user" | "assistant";
  content: string;
  sources?: WebSource[];
};

export type AgentResponse = {
  reply: string;
  action: "chat" | "make_beat" | "apply_effects";
  beat: BeatPattern | null;
  effects: Effects | null;
  sources: WebSource[];
  webError: string | null;
  usedMock: boolean;
};

export type BeatPattern = {
  style: string;
  bpm: number;
  bars: number;
  kick: number[];
  snare: number[];
  hat: number[];
  explanation: string;
  usedMock: boolean;
};

export type TrackKind = "beat" | "mainVocal" | "backVocal" | "echo";

export type Track = {
  id: string;
  kind: TrackKind;
  name: string;
  color: string;
  sourceName?: string;
  sourcePath?: string;
  audioFile?: string;
  audioPath?: string;
  audioBase64?: string;
  audioUrl?: string;
  duration: number;
  volume: number;
  pan: number;
  muted: boolean;
  solo: boolean;
  effects: Effects;
  regions: Region[];
};

export type Project = {
  name: string;
  bpm: number;
  tracks: Track[];
};

export type AiResult = {
  track: string;
  start: number;
  end: number;
  effects: Effects;
  explanation: string;
  usedMock: boolean;
};
