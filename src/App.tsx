import * as Tone from "tone";
import {
  AudioLines,
  Bot,
  Check,
  ChevronDown,
  CircleHelp,
  Disc3,
  Drum,
  ExternalLink,
  FileAudio,
  FolderOpen,
  Globe2,
  Headphones,
  LoaderCircle,
  Mic,
  Minus,
  Pause,
  Play,
  Plus,
  Radio,
  Repeat,
  Send,
  Save,
  Settings2,
  Search,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { agentChat, askLocalAi, createBeatPattern, listOllamaModels } from "./ai";
import {
  automateRegion,
  createGraph,
  encodeWav,
  fromBase64,
  renderBeat,
  toArrayBuffer,
  toBase64,
} from "./audio";
import { WaveTrack } from "./WaveTrack";
import type {
  AgentMessage,
  AiResult,
  BeatPattern,
  Effects,
  Project,
  Region,
  Track,
  TrackKind,
  WebSource,
} from "./types";

const INITIAL_EFFECTS: Effects = {
  pitchShift: 0,
  lowShelfGain: 0,
  highShelfGain: 0,
  reverbWet: 0.12,
  delayWet: 0.08,
  delayTime: "8n",
  compression: 0.25,
  volumeDb: 0,
  noiseGate: 0,
  deEsser: 0.15,
  filterCutoffHz: 30,
  chorusWet: 0,
  flangerWet: 0,
  phaserWet: 0,
  tremoloWet: 0,
  distortion: 0,
  limiterThreshold: -1,
};
const formatDuration = (seconds: number) => {
  const minutes = Math.floor(seconds / 60).toString().padStart(2, "0");
  const remainder = Math.floor(seconds % 60).toString().padStart(2, "0");
  return `${minutes}:${remainder}`;
};
const TRACK_SETUP: Array<{ id: string; kind: TrackKind; name: string; color: string }> = [
  { id: "beat", kind: "beat", name: "Beat", color: "#8d8f9e" },
  { id: "vocal", kind: "mainVocal", name: "Main Vocal", color: "#76d5dc" },
  { id: "back-vocal", kind: "backVocal", name: "Back Vocal", color: "#82b8dc" },
  { id: "echo", kind: "echo", name: "Echo / Ad-libs", color: "#b298e3" },
];

function initialTracks(): Track[] {
  return TRACK_SETUP.map((track) => ({
    ...track,
    duration: 0,
    volume: 0,
    pan: 0,
    muted: false,
    solo: false,
    effects: { ...INITIAL_EFFECTS },
    regions: [],
  }));
}

function createTrack(kind: TrackKind, tracks: Track[]): Track {
  const template = TRACK_SETUP.find((track) => track.kind === kind);
  if (!template) throw new Error(`Unsupported track type: ${kind}`);
  const sameKind = tracks.filter((track) => track.kind === kind);
  return {
    ...template,
    id: sameKind.length === 0 ? template.id : `${template.id}-${crypto.randomUUID()}`,
    name: sameKind.length === 0 ? template.name : `${template.name} ${sameKind.length + 1}`,
    duration: 0,
    volume: 0,
    pan: 0,
    muted: false,
    solo: false,
    effects: { ...INITIAL_EFFECTS },
    regions: [],
  };
}

function inferTrackKind(id: string, name: string): TrackKind {
  if (id === "beat" || /\bbeat\b/i.test(name)) return "beat";
  if (id === "echo" || /echo|ad.?lib/i.test(name)) return "echo";
  if (id === "back-vocal" || /back.?vocal/i.test(name)) return "backVocal";
  return "mainVocal";
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));
const DEFAULT_MODEL = "qwen2.5:3b";
const PREFERRED_MODEL_PREFIXES = ["qwen2.5", "qwen", "llama3", "llama", "mistral", "gemma", "phi"];
function pickInstalledModel(models: string[], current: string) {
  if (current && models.includes(current)) return current;
  for (const prefix of PREFERRED_MODEL_PREFIXES) {
    const match = models.find((name) => name.toLowerCase().startsWith(prefix));
    if (match) return match;
  }
  return models[0] ?? current ?? DEFAULT_MODEL;
}
const timecode = (seconds: number) => {
  const minutes = Math.floor(seconds / 60).toString().padStart(2, "0");
  const remainder = Math.floor(seconds % 60).toString().padStart(2, "0");
  const hundredths = Math.floor((seconds % 1) * 100).toString().padStart(2, "0");
  return `${minutes}:${remainder}.${hundredths}`;
};

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function App() {
  const [tracks, setTracks] = useState<Track[]>(initialTracks);
  const [activeTrackId, setActiveTrackId] = useState("vocal");
  const [selectedRegion, setSelectedRegion] = useState<{ trackId: string; regionId: string } | null>(null);
  const [instruction, setInstruction] = useState("");
  const [bpm, setBpm] = useState(92);
  const [playing, setPlaying] = useState(false);
  const [looping, setLooping] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingTrackId, setRecordingTrackId] = useState<string | null>(null);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [position, setPosition] = useState(0);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [model, setModel] = useState(() => localStorage.getItem("nocturne.ollamaModel") || DEFAULT_MODEL);
  const [ollamaEndpoint, setOllamaEndpoint] = useState(
    () => localStorage.getItem("nocturne.ollamaEndpoint") || "http://localhost:11434",
  );
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState("");
  const [forceMock, setForceMock] = useState(false);
  const [projectName, setProjectName] = useState("Untitled session");
  const [projectPath, setProjectPath] = useState<string | null>(null);
  const [lastAi, setLastAi] = useState<AiResult | null>(null);
  const [beatMakerTrackId, setBeatMakerTrackId] = useState<string | null>(null);
  const [showAddTrack, setShowAddTrack] = useState(false);
  const [showAgent, setShowAgent] = useState(false);
  const [agentPrompt, setAgentPrompt] = useState("");
  const [agentMessages, setAgentMessages] = useState<AgentMessage[]>([]);
  const [webSearchEnabled, setWebSearchEnabled] = useState(
    () => localStorage.getItem("nocturne.webSearchEnabled") !== "false",
  );
  const [beatStyle, setBeatStyle] = useState("Hip-hop");
  const [beatEnergy, setBeatEnergy] = useState(3);
  const [beatBars, setBeatBars] = useState(4);
  const [lastPattern, setLastPattern] = useState<BeatPattern | null>(null);
  const [lastPatternTrackId, setLastPatternTrackId] = useState<string | null>(null);
  const graphRef = useRef<Map<string, ReturnType<typeof createGraph>>>(new Map());
  const graphUrlsRef = useRef<Map<string, string>>(new Map());
  const audioUrlsRef = useRef<Set<string>>(new Set());
  const recorderRef = useRef<MediaRecorder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordingStartRef = useRef(0);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const projectInputRef = useRef<HTMLInputElement>(null);
  const pendingImportTrackIdRef = useRef<string | null>(null);

  const activeTrack = tracks.find((track) => track.id === activeTrackId) ?? tracks[0] ?? initialTracks()[1];
  const selected = selectedRegion
    ? tracks
        .find((track) => track.id === selectedRegion.trackId)
        ?.regions.find((region) => region.id === selectedRegion.regionId)
    : undefined;
  const editingEffects = selected?.effects ?? activeTrack.effects;
  const duration = Math.max(0, ...tracks.map((track) => track.duration));

  const updateTrack = useCallback((id: string, update: (track: Track) => Track) => {
    setTracks((current) => current.map((track) => (track.id === id ? update(track) : track)));
  }, []);

  const refreshLocalModels = useCallback(async () => {
    setModelsLoading(true);
    setModelsError("");
    try {
      const models = await listOllamaModels(ollamaEndpoint);
      setAvailableModels(models);
      setModel((current) => {
        const next = pickInstalledModel(models, current);
        if (next !== current) localStorage.setItem("nocturne.ollamaModel", next);
        return next;
      });
    } catch (error) {
      setAvailableModels([]);
      setModelsError(`Could not list local Ollama models: ${String(error)}`);
    } finally {
      setModelsLoading(false);
    }
  }, [ollamaEndpoint]);

  useEffect(() => {
    void refreshLocalModels();
  }, [refreshLocalModels]);

  useEffect(() => {
    if (showSettings) void refreshLocalModels();
  }, [refreshLocalModels, showSettings]);

  useEffect(() => {
    Tone.Transport.bpm.value = bpm;
  }, [bpm]);

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => {
      setRecordingSeconds((Date.now() - recordingStartRef.current) / 1000);
    }, 100);
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(() => {
    const soloActive = tracks.some((track) => track.solo);
    const existingIds = new Set<string>();
    for (const track of tracks) {
      if (!track.audioUrl) continue;
      existingIds.add(track.id);
      let graph = graphRef.current.get(track.id);
      if (graph && graphUrlsRef.current.get(track.id) !== track.audioUrl) {
        disposeGraph(graph);
        graphRef.current.delete(track.id);
        graphUrlsRef.current.delete(track.id);
        graph = undefined;
      }
      if (!graph) {
        graph = createGraph(track.audioUrl, track.effects, track.volume, track.pan);
        graphRef.current.set(track.id, graph);
        graphUrlsRef.current.set(track.id, track.audioUrl);
      }
      const effectiveVolume = track.muted || (soloActive && !track.solo) ? -Infinity : track.volume;
      graph.pitch.pitch = track.effects.pitchShift;
      graph.low.gain.value = track.effects.lowShelfGain;
      graph.high.gain.value = track.effects.highShelfGain;
      graph.reverb.wet.value = track.effects.reverbWet;
      graph.delay.wet.value = track.effects.delayWet;
      graph.delay.delayTime.value = Tone.Time(track.effects.delayTime).toSeconds();
      graph.compressor.threshold.value = -12 - track.effects.compression * 36;
      graph.gate.threshold = -80 + track.effects.noiseGate * 60;
      graph.filter.frequency.value = track.effects.filterCutoffHz;
      graph.deEsser.high.threshold.value = -24 - track.effects.deEsser * 30;
      graph.deEsser.high.ratio.value = 1 + track.effects.deEsser * 12;
      graph.chorus.wet.value = track.effects.chorusWet;
      graph.flanger.wet.value = track.effects.flangerWet;
      graph.phaser.wet.value = track.effects.phaserWet;
      graph.tremolo.wet.value = track.effects.tremoloWet;
      graph.distortion.wet.value = Math.min(1, track.effects.distortion);
      graph.limiter.threshold.value = track.effects.limiterThreshold;
      graph.volume.volume.value = effectiveVolume;
      graph.panner.pan.value = track.pan;
      graph.player.loop = looping;
      graph.player.loopStart = 0;
      graph.player.loopEnd = track.duration || duration;
    }
    for (const [id, graph] of graphRef.current) {
      if (!existingIds.has(id)) {
        disposeGraph(graph);
        graphRef.current.delete(id);
        graphUrlsRef.current.delete(id);
      }
    }
  }, [duration, looping, tracks]);

  useEffect(() => {
    let timer: number | undefined;
    if (playing) {
      timer = window.setInterval(() => {
        const next = Tone.Transport.seconds;
        setPosition(next);
        if (!looping && duration > 0 && next >= duration) {
          Tone.Transport.stop();
          Tone.Transport.seconds = 0;
          setPlaying(false);
          setPosition(0);
        }
      }, 40);
    }
    return () => window.clearInterval(timer);
  }, [duration, looping, playing]);

  useEffect(
    () => () => {
      recorderRef.current?.stop();
      micStreamRef.current?.getTracks().forEach((track) => track.stop());
      for (const audioUrl of audioUrlsRef.current) {
        URL.revokeObjectURL(audioUrl);
      }
      Tone.Transport.stop();
      Tone.Transport.cancel();
      for (const graph of graphRef.current.values()) disposeGraph(graph);
      graphRef.current.clear();
    },
    [],
  );

  const attachAudio = useCallback(async (
    trackId: string,
    fileName: string,
    dataBase64: string,
  ) => {
    const track = tracks.find((candidate) => candidate.id === trackId);
    if (!track) return;
    const audioUrl = URL.createObjectURL(
      new Blob([toArrayBuffer(fromBase64(dataBase64))], { type: mimeFor(fileName) }),
    );
    audioUrlsRef.current.add(audioUrl);
    const context = new AudioContext();
    const bytes = fromBase64(dataBase64);
    let audioDuration = 0;
    try {
      audioDuration = (
        await context.decodeAudioData(toArrayBuffer(bytes))
      ).duration;
    } finally {
      await context.close();
    }
    const previousUrl = track.audioUrl;
    if (previousUrl) {
      URL.revokeObjectURL(previousUrl);
      audioUrlsRef.current.delete(previousUrl);
    }
    updateTrack(trackId, (current) => ({
      ...current,
      sourceName: fileName,
      sourcePath: undefined,
      audioFile: undefined,
      audioPath: undefined,
      audioBase64: dataBase64,
      audioUrl,
      duration: audioDuration,
      regions: [],
    }));
    setSelectedRegion(null);
    setMessage(`${fileName} added to ${track.name}.`);
  }, [tracks, updateTrack]);

  const importFile = async (trackId: string) => {
    const track = tracks.find((candidate) => candidate.id === trackId);
    if (!track) return;
    pendingImportTrackIdRef.current = trackId;
    if (audioInputRef.current) {
      audioInputRef.current.value = "";
      audioInputRef.current.click();
    }
  };

  const handleAudioFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    const trackId = pendingImportTrackIdRef.current;
    event.currentTarget.value = "";
    pendingImportTrackIdRef.current = null;
    if (!file || !trackId) return;
    const track = tracks.find((candidate) => candidate.id === trackId);
    if (!track) return;
    setBusy(`Importing ${track.name}`);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await attachAudio(trackId, file.name, toBase64(bytes));
    } catch (error) {
      setMessage(`Import failed: ${String(error)}`);
    } finally {
      setBusy("");
    }
  };

  const handleDrop = async (trackId: string, event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    const file = event.dataTransfer.files[0];
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await attachAudio(trackId, file.name, toBase64(bytes));
    } catch (error) {
      setMessage(`Could not decode dropped audio: ${String(error)}`);
    }
  };

  const togglePlayback = async () => {
    try {
      if (playing) {
        Tone.Transport.pause();
        setPlaying(false);
        return;
      }
      await Tone.start();
      await Tone.loaded();
      Tone.Transport.cancel();
      Tone.Transport.seconds = position >= duration ? 0 : position;
      const soloActive = tracks.some((track) => track.solo);
      for (const track of tracks) {
        const graph = graphRef.current.get(track.id);
        if (!graph) continue;
        graph.pitch.pitch = track.effects.pitchShift;
        graph.low.gain.value = track.effects.lowShelfGain;
        graph.high.gain.value = track.effects.highShelfGain;
        graph.reverb.wet.value = track.effects.reverbWet;
        graph.delay.wet.value = track.effects.delayWet;
        graph.compressor.threshold.value = -12 - track.effects.compression * 36;
        graph.volume.volume.value =
          (track.muted || (soloActive && !track.solo) ? -Infinity : track.volume) +
          track.effects.volumeDb;
        for (const region of track.regions) {
          if (!region.effects) continue;
          automateRegion(
            graph,
            region,
            { ...track.effects, volumeDb: track.volume + track.effects.volumeDb },
            { ...region.effects, volumeDb: track.volume + region.effects.volumeDb },
          );
        }
        graph.player.start(Tone.Transport.seconds);
      }
      Tone.Transport.loop = looping;
      Tone.Transport.loopStart = 0;
      Tone.Transport.loopEnd = Math.max(0.1, duration);
      Tone.Transport.start();
      setPlaying(true);
      setMessage(soloActive ? "Playing solo tracks." : "Playback started.");
    } catch (error) {
      setMessage(`Could not start playback: ${String(error)}`);
    }
  };

  const stopPlayback = () => {
    Tone.Transport.stop();
    Tone.Transport.cancel();
    setPlaying(false);
    setPosition(0);
  };

  const addTrack = (kind: TrackKind) => {
    const track = createTrack(kind, tracks);
    setTracks((current) => [...current, track]);
    setActiveTrackId(track.id);
    setShowAddTrack(false);
    setMessage(`${track.name} track added.`);
  };

  const removeTrack = (trackId: string) => {
    const track = tracks.find((candidate) => candidate.id === trackId);
    if (!track) return;
    if (tracks.length <= 1) {
      setMessage("A session must keep at least one track.");
      return;
    }
    if (recordingTrackId === trackId) {
      setMessage("Stop the recording before removing this track.");
      return;
    }
    if (playing) stopPlayback();
    const graph = graphRef.current.get(trackId);
    if (graph) {
      disposeGraph(graph);
      graphRef.current.delete(trackId);
      graphUrlsRef.current.delete(trackId);
    }
    if (track.audioUrl) {
      URL.revokeObjectURL(track.audioUrl);
      audioUrlsRef.current.delete(track.audioUrl);
    }
    const remaining = tracks.filter((candidate) => candidate.id !== trackId);
    setTracks(remaining);
    if (activeTrackId === trackId) setActiveTrackId(remaining[0].id);
    if (selectedRegion?.trackId === trackId) setSelectedRegion(null);
    if (lastPatternTrackId === trackId) {
      setLastPattern(null);
      setLastPatternTrackId(null);
    }
    setBeatMakerTrackId(null);
    setMessage(`${track.name} track removed.`);
  };

  const toggleRecording = async (trackId: string) => {
    if (recording) {
      if (recorderRef.current?.state === "recording") recorderRef.current.stop();
      return;
    }
    const targetTrack = tracks.find((track) => track.id === trackId);
    if (!targetTrack || !["mainVocal", "backVocal"].includes(targetTrack.kind)) {
      setMessage("Choose a Main Vocal or Back Vocal track to record.");
      return;
    }
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        throw new Error("Microphone recording is not supported by this desktop runtime.");
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      const preferredTypes = [
        "audio/webm;codecs=opus",
        "audio/ogg;codecs=opus",
        "audio/webm",
        "audio/ogg",
      ];
      const mimeType = preferredTypes.find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recordChunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) recordChunksRef.current.push(event.data);
      };
      recorder.onstop = async () => {
        setRecording(false);
        setRecordingTrackId(null);
        try {
          const blob = new Blob(recordChunksRef.current, { type: recorder.mimeType || "audio/webm" });
          if (!blob.size) throw new Error("The microphone did not produce any audio.");
          const extension = blob.type.includes("ogg") ? "ogg" : "webm";
          await attachAudio(
            trackId,
            `${targetTrack.name} take.${extension}`,
            toBase64(new Uint8Array(await blob.arrayBuffer())),
          );
          setMessage(`${targetTrack.name} take recorded (${formatDuration((Date.now() - recordingStartRef.current) / 1000)}). It is ready to edit.`);
        } catch (error) {
          setMessage(`Could not save the vocal take: ${String(error)}`);
        } finally {
          stream.getTracks().forEach((track) => track.stop());
          micStreamRef.current = null;
        }
      };
      recorder.onerror = (event) => {
        setRecording(false);
        setRecordingTrackId(null);
        setMessage(`Microphone recording failed: ${event.error.message}`);
        stream.getTracks().forEach((track) => track.stop());
      };
      recorderRef.current = recorder;
      recorder.start();
      recordingStartRef.current = Date.now();
      setRecordingSeconds(0);
      setActiveTrackId(trackId);
      setRecordingTrackId(trackId);
      setRecording(true);
      setMessage(`Recording directly into ${targetTrack.name}. Press STOP TAKE to finish.`);
    } catch (error) {
      setRecordingTrackId(null);
      setMessage(`Microphone recording failed: ${String(error)}`);
    }
  };

  const makeBeat = async (trackId: string) => {
    setBusy("Composing beat");
    setLastPattern(null);
    setLastPatternTrackId(null);
    try {
      const pattern = await createBeatPattern({
        style: beatStyle,
        bpm,
        bars: beatBars,
        energy: beatEnergy,
        model,
        endpoint: ollamaEndpoint,
        forceMock,
      });
      const wav = await renderBeat(pattern);
      await attachAudio(trackId, `${pattern.style} ${pattern.bpm} BPM.wav`, toBase64(wav));
      setLastPattern(pattern);
      setLastPatternTrackId(trackId);
      setBeatMakerTrackId(null);
      setMessage(`${pattern.explanation}${pattern.usedMock ? " (offline beat generator)" : " (Ollama)"}`);
    } catch (error) {
      setMessage(`Could not generate beat: ${String(error)}`);
    } finally {
      setBusy("");
    }
  };

  const sendAgentMessage = async () => {
    const content = agentPrompt.trim();
    if (!content) return;
    const regionTrack = selectedRegion
      ? tracks.find((track) => track.id === selectedRegion.trackId)
      : undefined;
    const region = selected && selectedRegion ? selected : undefined;
    setAgentPrompt("");
    setAgentMessages((current) => [...current, { role: "user", content }]);
    setBusy(webSearchEnabled ? "Searching the web and asking local AI" : "Asking local AI");
    try {
      const result = await agentChat({
        message: content,
        model,
        endpoint: ollamaEndpoint,
        forceMock,
        webSearch: webSearchEnabled,
        bpm,
        selectedTrack: regionTrack?.name ?? null,
        region: region ? { start: region.start, end: region.end } : null,
        effects: region?.effects ?? regionTrack?.effects ?? null,
        history: agentMessages.slice(-12),
      });
      const targetBeatTrack = result.action === "make_beat"
        ? activeTrack.kind === "beat" ? activeTrack : tracks.find((track) => track.kind === "beat")
        : undefined;
      if (result.action === "make_beat" && !targetBeatTrack) {
        throw new Error("Add a Beat track before asking the agent to generate a beat.");
      }
      setAgentMessages((current) => [
        ...current,
        {
          role: "assistant",
          content: result.webError
            ? `${result.reply}\n\nWeb search unavailable: ${result.webError}${result.usedMock ? "\n\n[OFFLINE MOCK]" : ""}`
            : `${result.reply}${result.usedMock ? "\n\n[OFFLINE MOCK]" : ""}`,
          sources: result.sources,
        },
      ]);
      if (result.action === "make_beat" && result.beat && targetBeatTrack) {
        setBusy("Synthesizing beat");
        const wav = await renderBeat(result.beat);
        await attachAudio(
          targetBeatTrack.id,
          `${result.beat.style} ${result.beat.bpm} BPM.wav`,
          toBase64(wav),
        );
        setBpm(result.beat.bpm);
        setLastPattern(result.beat);
      } else if (result.action === "apply_effects" && region && regionTrack) {
        const updatedEffects = result.effects;
        if (!updatedEffects) {
          throw new Error("The agent marked an effects action but returned no effect settings.");
        }
        updateTrack(regionTrack.id, (track) => ({
          ...track,
          regions: track.regions.map((currentRegion) =>
            currentRegion.id === region.id ? { ...currentRegion, effects: updatedEffects } : currentRegion,
          ),
        }));
      }
      setMessage(result.webError ? "Agent replied; web search was unavailable." : result.reply);
    } catch (error) {
      const failure = `Agent request failed: ${String(error)}`;
      setAgentMessages((current) => [...current, { role: "assistant", content: failure }]);
      setMessage(failure);
    } finally {
      setBusy("");
    }
  };

  const saveProject = async () => {
    try {
      const project: Project = {
        name: projectName,
        bpm,
        tracks: tracks.map(({
          audioUrl: _audioUrl,
          audioPath: _audioPath,
          sourcePath: _sourcePath,
          ...track
        }) => track),
      };
      const fileName = `${projectName.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "nocturne-session"}.nocturne.json`;
      downloadBlob(new Blob([JSON.stringify(project, null, 2)], { type: "application/json" }), fileName);
      setProjectPath(fileName);
      setMessage("Project and audio assets downloaded to this device.");
    } catch (error) {
      setMessage(`Could not save project: ${String(error)}`);
    }
  };

  const openProject = async () => {
    if (projectInputRef.current) {
      projectInputRef.current.value = "";
      projectInputRef.current.click();
    }
  };

  const handleProjectFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setBusy("Opening project");
    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== "object" || !("tracks" in parsed) || !Array.isArray(parsed.tracks)) {
        throw new Error("Project JSON does not contain a valid track list.");
      }
      const project = parsed as Project;
      const loadedTracks = await Promise.all(project.tracks.map(async (track) => {
        const hydratedTrack: Track = {
          ...track,
          kind: track.kind ?? inferTrackKind(track.id, track.name),
          effects: { ...INITIAL_EFFECTS, ...track.effects },
          regions: (track.regions ?? []).map((region) => ({
            ...region,
            effects: region.effects ? { ...INITIAL_EFFECTS, ...region.effects } : undefined,
          })),
          audioUrl: undefined,
        };
        if (!track.audioBase64) return hydratedTrack;
        const bytes = fromBase64(track.audioBase64);
        const audioUrl = URL.createObjectURL(
          new Blob([toArrayBuffer(bytes)], { type: mimeFor(track.sourceName ?? "audio.wav") }),
        );
        const context = new AudioContext();
        let audioDuration = track.duration;
        try {
          audioDuration = (await context.decodeAudioData(toArrayBuffer(bytes))).duration;
        } finally {
          await context.close();
        }
        return { ...hydratedTrack, audioUrl, duration: audioDuration };
      }));
      for (const audioUrl of audioUrlsRef.current) URL.revokeObjectURL(audioUrl);
      audioUrlsRef.current.clear();
      for (const track of loadedTracks) {
        if (track.audioUrl) audioUrlsRef.current.add(track.audioUrl);
      }
      setTracks(loadedTracks);
      setProjectName(project.name || "Untitled session");
      setBpm(clamp(Number(project.bpm) || 92, 40, 240));
      setProjectPath(file.name);
      setSelectedRegion(null);
      const missingAudio = loadedTracks.some((track) => track.audioFile && !track.audioBase64);
      setMessage(missingAudio
        ? "Project opened. Re-import audio for tracks saved by the desktop version."
        : "Project opened from this device.");
    } catch (error) {
      setMessage(`Could not open project: ${String(error)}`);
    } finally {
      setBusy("");
    }
  };

  const exportWav = async () => {
    try {
      const activeTracks = tracks.filter((track) => track.audioBase64);
      if (!activeTracks.length) {
        setMessage("Import audio before exporting a mix.");
        return;
      }
      setBusy("Rendering WAV");
      const context = new AudioContext();
      const buffers = new Map<string, AudioBuffer>();
      for (const track of activeTracks) {
        const bytes = fromBase64(track.audioBase64!);
        buffers.set(
          track.id,
          await context.decodeAudioData(toArrayBuffer(bytes)),
        );
      }
      await context.close();
      const renderDuration = Math.max(...Array.from(buffers.values(), (buffer) => buffer.duration));
      const soloActive = activeTracks.some((track) => track.solo);
      const rendered = await Tone.Offline(async () => {
        for (const track of activeTracks) {
          const buffer = buffers.get(track.id);
          if (!buffer) continue;
          const silent = track.muted || (soloActive && !track.solo);
          const graph = createGraph(
            undefined,
            track.effects,
            (silent ? -Infinity : track.volume) + track.effects.volumeDb,
            track.pan,
          );
          graph.player.buffer = new Tone.ToneAudioBuffer(buffer);
          await graph.reverb.ready;
          for (const region of track.regions) {
            if (region.effects && region.start < renderDuration) {
              automateRegion(
                graph,
                region,
                { ...track.effects, volumeDb: track.volume + track.effects.volumeDb },
                { ...region.effects, volumeDb: track.volume + region.effects.volumeDb },
              );
            }
          }
          graph.player.start(0);
        }
      }, renderDuration, 2, 44100);
      const mix = rendered.get();
      if (!mix) throw new Error("The offline renderer returned no audio.");
      const wav = encodeWav(mix);
      const fileName = `${projectName.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "nocturne-session"}.wav`;
      downloadBlob(new Blob([toArrayBuffer(wav)], { type: "audio/wav" }), fileName);
      setMessage("WAV mix downloaded to this device.");
    } catch (error) {
      setMessage(`WAV export failed: ${String(error)}`);
    } finally {
      setBusy("");
    }
  };

  const applyAi = async () => {
    if (!selected || !selectedRegion) {
      setMessage("Drag across a waveform to select a region first.");
      return;
    }
    const track = tracks.find((candidate) => candidate.id === selectedRegion.trackId);
    if (!track) return;
    const userMessage = instruction.trim();
    if (!userMessage) {
      setMessage("Describe what you want changed in the selected region.");
      return;
    }
    setBusy("Asking local assistant");
    setLastAi(null);
    try {
      const result = await askLocalAi({
        track: track.name,
        start: selected.start,
        end: selected.end,
        effects: selected.effects ?? track.effects,
        instruction,
        chatHistory: (selected.chat ?? [])
          .slice(-8)
          .map((entry) => `${entry.role === "user" ? "You" : "Assistant"}: ${entry.content}`)
          .join("\n"),
        model,
        endpoint: ollamaEndpoint,
        forceMock,
      });
      updateTrack(track.id, (current) => ({
        ...current,
        regions: current.regions.map((region) =>
          region.id === selected.id
            ? {
                ...region,
                instruction: userMessage,
                effects: result.effects,
                explanation: result.explanation,
                chat: [
                  ...(region.chat ?? []),
                  { role: "user", content: userMessage },
                  { role: "assistant", content: result.explanation },
                ],
              }
            : region,
        ),
      }));
      setLastAi(result);
      setInstruction("");
      setMessage(result.explanation);
    } catch (error) {
      setMessage(`AI request failed: ${String(error)}`);
    } finally {
      setBusy("");
    }
  };

  const onRegionCreated = useCallback((trackId: string, region: Region) => {
    setTracks((current) =>
      current.map((track) => {
        if (track.id !== trackId) return track;
        const exists = track.regions.some((item) => item.id === region.id);
        return {
          ...track,
          regions: exists
            ? track.regions.map((item) => (item.id === region.id ? { ...item, ...region } : item))
            : [...track.regions, region],
        };
      }),
    );
    setSelectedRegion({ trackId, regionId: region.id });
    setActiveTrackId(trackId);
    setInstruction("");
    setLastAi(null);
  }, []);

  const onSelectRegion = useCallback((trackId: string, region: Region) => {
    setSelectedRegion({ trackId, regionId: region.id });
    setActiveTrackId(trackId);
    setInstruction("");
    setLastAi(null);
  }, []);

  const selectedTrack = selectedRegion
    ? tracks.find((track) => track.id === selectedRegion.trackId)
    : undefined;

  const updateEffect = (key: keyof Effects, value: number | string) => {
    const trackId = selectedRegion?.trackId ?? activeTrackId;
    updateTrack(trackId, (track) => ({
      ...track,
      effects: selectedRegion ? track.effects : { ...track.effects, [key]: value },
      regions: selectedRegion
        ? track.regions.map((region) =>
            region.id === selectedRegion.regionId
              ? { ...region, effects: { ...track.effects, ...region.effects, [key]: value } as Effects }
              : region,
          )
        : track.regions,
    }));
  };

  const removeRegion = () => {
    if (!selectedRegion) return;
    updateTrack(selectedRegion.trackId, (track) => ({
      ...track,
      regions: track.regions.filter((region) => region.id !== selectedRegion.regionId),
    }));
    setSelectedRegion(null);
    setLastAi(null);
  };

  const goToPosition = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!duration) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const next = clamp(((event.clientX - rect.left) / rect.width) * duration, 0, duration);
    setPosition(next);
    if (playing) {
      Tone.Transport.seconds = next;
    }
  };

  const sourceCount = useMemo(() => tracks.filter((track) => track.audioUrl).length, [tracks]);

  return (
    <main className="studio">
      <input
        ref={audioInputRef}
        type="file"
        accept="audio/*"
        hidden
        onChange={(event) => void handleAudioFile(event)}
      />
      <input
        ref={projectInputRef}
        type="file"
        accept=".json,.nocturne.json,application/json"
        hidden
        onChange={(event) => void handleProjectFile(event)}
      />
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark"><AudioLines size={19} strokeWidth={1.7} /></div>
          <span className="brand-name">NOCTURNE</span>
          <span className="brand-divider" />
          <span className="brand-subtitle">AUDIO STUDIO</span>
        </div>
        <div className="project-title">
          <Disc3 size={15} />
          <input
            aria-label="Project name"
            value={projectName}
            onChange={(event) => setProjectName(event.target.value)}
          />
          {projectPath && <span className="saved-indicator"><Check size={12} /> SAVED</span>}
        </div>
        <div className="top-actions">
          <button className="agent-launch-button" onClick={() => setShowAgent(true)}>
            <Bot size={14} /> AGENT
            <span>{webSearchEnabled ? <Globe2 size={11} /> : <span className="agent-local-dot" />}</span>
          </button>
          <button className="icon-button" title="Open project" onClick={() => void openProject()}><FolderOpen size={16} /></button>
          <button className="icon-button" title="Save project" onClick={() => void saveProject()}><Save size={16} /></button>
          <span className="top-divider" />
          <button className="icon-button" title="Settings" onClick={() => setShowSettings(true)}><Settings2 size={16} /></button>
          <div className="offline-chip"><span /> AUDIO LOCAL</div>
        </div>
      </header>

      <div className="workspace">
        <section className="arrangement">
          <div className="section-head">
            <div>
              <div className="eyebrow">SESSION / 01</div>
              <h1>Arrangement</h1>
            </div>
            <div className="section-actions">
              <div className="section-meta">
                <span><span className="status-dot" /> LOCAL SESSION</span>
                <span>{sourceCount} / {tracks.length} TRACKS</span>
              </div>
              <button className="add-track-button" onClick={() => setShowAddTrack((visible) => !visible)}>
                <Plus size={13} /> ADD TRACK
              </button>
            </div>
          </div>
          {showAddTrack && (
            <div className="track-type-menu" role="group" aria-label="Choose a new track type">
              <strong>WHAT SHOULD THIS TRACK HOLD?</strong>
              {TRACK_SETUP.map((option) => (
                <button key={option.kind} onClick={() => addTrack(option.kind)}>
                  <span style={{ backgroundColor: option.color }} />
                  {option.name}
                </button>
              ))}
            </div>
          )}

          <div className="ruler-head">
            <span>TRACK</span>
            <div className="ruler-bars">
              {[1, 2, 3, 4, 5, 6, 7, 8].map((bar) => <span key={bar}>{bar.toString().padStart(2, "0")}</span>)}
            </div>
            <span className="ruler-end">BAR</span>
          </div>

          <div className="track-list">
            {tracks.map((track, index) => (
              <article
                className={`track-card ${activeTrackId === track.id ? "track-selected" : ""}`}
                key={track.id}
                data-track-id={track.id}
                data-track-kind={track.kind}
                onClick={() => setActiveTrackId(track.id)}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => void handleDrop(track.id, event)}
              >
                <div className="track-side">
                  <div className="track-id-row">
                    <span className="track-number">{String(index + 1).padStart(2, "0")}</span>
                    <span className="track-led" style={{ backgroundColor: track.color }} />
                    <strong>{track.name}</strong>
                    {track.audioUrl && <span className="loaded-badge">LOADED</span>}
                  </div>
                  <div className="track-source">
                    {recordingTrackId === track.id
                      ? <span className="recording-live-dot" />
                      : track.audioUrl ? <FileAudio size={12} /> : <CircleHelp size={12} />}
                    <span title={track.sourceName}>
                      {recordingTrackId === track.id
                        ? `MICROPHONE LIVE · ${formatDuration(recordingSeconds)}`
                        : track.sourceName ?? "No audio in this track"}
                    </span>
                  </div>
                  {(track.kind === "mainVocal" || track.kind === "backVocal") && (
                    <button
                      className={`record-take-button ${recordingTrackId === track.id ? "recording" : ""}`}
                      onClick={(event) => { event.stopPropagation(); void toggleRecording(track.id); }}
                      disabled={Boolean(busy) || (recording && recordingTrackId !== track.id)}
                    >
                      {recordingTrackId === track.id ? <Square size={11} fill="currentColor" /> : <Mic size={12} />}
                      {recordingTrackId === track.id
                        ? `STOP TAKE · ${formatDuration(recordingSeconds)}`
                        : `RECORD ${track.kind === "backVocal" ? "BACK VOCAL" : "VOCAL"}`}
                      <span>{recordingTrackId === track.id ? "● REC" : "FROM MIC"}</span>
                    </button>
                  )}
                  {track.kind === "beat" && (
                    <button
                      className="make-beat-button"
                      onClick={(event) => {
                        event.stopPropagation();
                        setBeatMakerTrackId((current) => current === track.id ? null : track.id);
                        setActiveTrackId(track.id);
                      }}
                    >
                      <Drum size={12} /> MAKE A BEAT <Sparkles size={11} />
                    </button>
                  )}
                  <div className="track-controls">
                    <button
                      className="text-action import-action"
                      onClick={(event) => { event.stopPropagation(); void importFile(track.id); }}
                    >
                      <Plus size={12} /> IMPORT
                    </button>
                    <button
                      className={`mini-toggle ${track.muted ? "is-active" : ""}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        updateTrack(track.id, (current) => ({ ...current, muted: !current.muted }));
                      }}
                    >M</button>
                    <button
                      className={`mini-toggle ${track.solo ? "is-active" : ""}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        updateTrack(track.id, (current) => ({ ...current, solo: !current.solo }));
                      }}
                    >S</button>
                    <button
                      className="icon-button small"
                      title="Track volume"
                      onClick={(event) => { event.stopPropagation(); setActiveTrackId(track.id); }}
                    ><Volume2 size={13} /></button>
                    <button
                      className="icon-button small remove-track-button"
                      title={`Remove ${track.name} track`}
                      aria-label={`Remove ${track.name} track`}
                      disabled={tracks.length <= 1 || recordingTrackId === track.id || Boolean(busy)}
                      onClick={(event) => { event.stopPropagation(); removeTrack(track.id); }}
                    ><Trash2 size={12} /></button>
                  </div>
                </div>
                <div className="track-wave-area">
                  {track.audioUrl ? (
                    <WaveTrack
                      track={track}
                      onSelect={onSelectRegion}
                      onRegionCreated={onRegionCreated}
                      onError={setMessage}
                    />
                  ) : (
                    <div className="empty-track-wave">
                      <div className="empty-wave-line" />
                      <div className="empty-wave-copy"><Plus size={14} /> Drop audio here or <button onClick={(event) => { event.stopPropagation(); void importFile(track.id); }}>browse files</button></div>
                    </div>
                  )}
                  {track.kind === "beat" && beatMakerTrackId === track.id && (
                    <div className="beat-maker" onClick={(event) => event.stopPropagation()}>
                      <div className="beat-maker-header">
                        <div><span className="popover-spark"><Sparkles size={13} /></span><strong>AI BEAT MAKER</strong></div>
                        <button className="icon-button small" title="Close beat maker" onClick={() => setBeatMakerTrackId(null)}><X size={13} /></button>
                      </div>
                      <p>Compose a drum groove, synthesize it locally, and put it straight on your Beat track.</p>
                      <div className="beat-maker-settings">
                        <label>STYLE
                          <select value={beatStyle} onChange={(event) => setBeatStyle(event.target.value)}>
                            <option>Hip-hop</option>
                            <option>Trap</option>
                            <option>R&amp;B</option>
                            <option>House</option>
                            <option>Boom bap</option>
                            <option>Lo-fi</option>
                          </select>
                        </label>
                        <label>LENGTH
                          <select value={beatBars} onChange={(event) => setBeatBars(Number(event.target.value))}>
                            <option value={2}>2 BARS</option>
                            <option value={4}>4 BARS</option>
                            <option value={8}>8 BARS</option>
                          </select>
                        </label>
                        <label>ENERGY <span>{beatEnergy}/5</span>
                          <input type="range" min="1" max="5" value={beatEnergy} onChange={(event) => setBeatEnergy(Number(event.target.value))} />
                        </label>
                      </div>
                      <div className="beat-maker-footer">
                        <span>{bpm} BPM · {forceMock ? "OFFLINE" : model}</span>
                        <button className="apply-button" disabled={Boolean(busy)} onClick={() => void makeBeat(track.id)}>
                          {busy === "Composing beat" ? <LoaderCircle className="spin" size={13} /> : <Sparkles size={13} />}
                          {busy === "Composing beat" ? "COMPOSING…" : "GENERATE BEAT"}
                        </button>
                      </div>
                      {lastPattern && lastPatternTrackId === track.id && <span className="pattern-status">{lastPattern.usedMock ? "OFFLINE PATTERN" : "OLLAMA PATTERN"} · {lastPattern.explanation}</span>}
                    </div>
                  )}
                  {track.regions.length > 0 && (
                    <div className="region-count"><span /> {track.regions.length} REGION{track.regions.length === 1 ? "" : "S"}</div>
                  )}
                  {selectedRegion?.trackId === track.id && selected && (
                    <div className="region-popover" onClick={(event) => event.stopPropagation()}>
                      <div className="popover-title">
                        <span className="popover-spark"><Sparkles size={13} /></span>
                        <strong>REGION EDIT</strong>
                        <span className="region-range">{timecode(selected.start)} — {timecode(selected.end)}</span>
                        <button className="icon-button small popover-close" title="Close region editor" onClick={() => setSelectedRegion(null)}><X size={14} /></button>
                      </div>
                      <div className="region-chat" aria-label="AI region chat">
                        {(!selected.chat || selected.chat.length === 0) && (
                          <div className="chat-message assistant-message">
                            <Bot size={13} />
                            <span>Tell me how to change this {track.name.toLowerCase()} section. I’ll adjust its effects just for this highlighted region.</span>
                          </div>
                        )}
                        {selected.chat?.map((entry, index) => (
                          <div className={`chat-message ${entry.role === "user" ? "user-message" : "assistant-message"}`} key={`${selected.id}-${index}`}>
                            {entry.role === "assistant" && <Bot size={13} />}
                            <span>{entry.content}</span>
                          </div>
                        ))}
                      </div>
                      <textarea
                        value={instruction}
                        onChange={(event) => {
                          const value = event.target.value;
                          setInstruction(value);
                          updateTrack(track.id, (current) => ({
                            ...current,
                            regions: current.regions.map((region) =>
                              region.id === selected.id ? { ...region, instruction: value } : region,
                            ),
                          }));
                        }}
                        aria-label={`Ask AI to change ${track.name} in this region`}
                        placeholder={track.kind === "beat"
                          ? "e.g. make this beat section punchier, darker, or more spacious"
                          : "e.g. smooth my voice, deepen it, add echo, reduce harsh highs…"}
                        rows={2}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" && !event.shiftKey) {
                            event.preventDefault();
                            void applyAi();
                          }
                        }}
                      />
                      <div className="popover-actions">
                        <button className="apply-button" disabled={Boolean(busy) || !instruction.trim()} onClick={() => void applyAi()}>
                          {busy === "Asking local assistant" ? <LoaderCircle className="spin" size={14} /> : <Send size={13} />}
                          SEND TO AI
                        </button>
                        <button className="remove-button" onClick={removeRegion}><Trash2 size={13} /> REMOVE REGION</button>
                        {lastAi && <span className="ai-mode-label">{lastAi.usedMock ? "MOCK MODE" : "OLLAMA"}</span>}
                      </div>
                    </div>
                  )}
                </div>
              </article>
            ))}
          </div>

          <div className="timeline-footer">
            <div className="timeline-hint"><span className="hint-dot" /> DRAG ON A WAVEFORM TO SELECT A REGION</div>
            <span>{tracks.length} TRACKS <span className="foot-separator">/</span> {bpm} BPM <span className="foot-separator">/</span> {timecode(duration)}</span>
          </div>
        </section>

        <aside className="inspector">
          <div className="inspector-heading">
            <div>
              <div className="eyebrow">CHANNEL STRIP</div>
              <h2>Manual controls</h2>
            </div>
            <button className="icon-button small" title="Settings" onClick={() => setShowSettings(true)}><Settings2 size={14} /></button>
          </div>
          <div className="channel-select">
            <span className="channel-color" style={{ backgroundColor: activeTrack.color }} />
            <span>{selectedTrack?.name ?? activeTrack.name}</span>
            <ChevronDown size={14} />
          </div>
          {selectedRegion && selected && (
            <div className="editing-region-label">
              <span className="status-dot" />
              EDITING REGION · {timecode(selected.start)}—{timecode(selected.end)}
            </div>
          )}
          <div className="controls-scroll">
            <SliderControl
              label="PITCH SHIFT"
              value={Number(editingEffects.pitchShift)}
              min={-12}
              max={12}
              step={1}
              unit="st"
              onChange={(value) => updateEffect("pitchShift", value)}
            />
            <SliderControl
              label="LOW EQ"
              value={Number(editingEffects.lowShelfGain)}
              min={-18}
              max={18}
              step={1}
              unit="dB"
              onChange={(value) => updateEffect("lowShelfGain", value)}
            />
            <SliderControl
              label="HIGH EQ"
              value={Number(editingEffects.highShelfGain)}
              min={-18}
              max={18}
              step={1}
              unit="dB"
              onChange={(value) => updateEffect("highShelfGain", value)}
            />
            <SliderControl
              label="REVERB"
              value={Number(editingEffects.reverbWet)}
              min={0}
              max={1}
              step={0.01}
              format={(value) => `${Math.round(value * 100)}%`}
              onChange={(value) => updateEffect("reverbWet", value)}
            />
            <SliderControl
              label="DELAY"
              value={Number(editingEffects.delayWet)}
              min={0}
              max={1}
              step={0.01}
              format={(value) => `${Math.round(value * 100)}%`}
              onChange={(value) => updateEffect("delayWet", value)}
            />
            <div className="delay-time-row">
              <span>DELAY TIME</span>
              <select
                value={editingEffects.delayTime}
                onChange={(event) => updateEffect("delayTime", event.target.value)}
              >
                <option value="4n">1/4</option>
                <option value="8n">1/8</option>
                <option value="16n">1/16</option>
                <option value="8t">1/8T</option>
              </select>
            </div>
            <SliderControl
              label="COMPRESSOR"
              value={Number(editingEffects.compression)}
              min={0}
              max={1}
              step={0.01}
              format={(value) => `${Math.round(value * 100)}%`}
              onChange={(value) => updateEffect("compression", value)}
            />
            <div className="channel-subhead"><span>VOCAL CLEANUP</span><span>NOISE / SIBILANCE</span></div>
            <SliderControl
              label="NOISE GATE"
              value={Number(editingEffects.noiseGate)}
              min={0}
              max={1}
              step={0.01}
              format={(value) => `${Math.round(value * 100)}%`}
              onChange={(value) => updateEffect("noiseGate", value)}
            />
            <SliderControl
              label="DE-ESSER"
              value={Number(editingEffects.deEsser)}
              min={0}
              max={1}
              step={0.01}
              format={(value) => `${Math.round(value * 100)}%`}
              onChange={(value) => updateEffect("deEsser", value)}
            />
            <SliderControl
              label="LOW CUT"
              value={Number(editingEffects.filterCutoffHz)}
              min={20}
              max={1200}
              step={1}
              format={(value) => `${Math.round(value)} Hz`}
              onChange={(value) => updateEffect("filterCutoffHz", value)}
            />
            <div className="channel-subhead"><span>MODULATION & TONE</span><span>FX AMOUNT</span></div>
            <SliderControl
              label="CHORUS"
              value={Number(editingEffects.chorusWet)}
              min={0}
              max={1}
              step={0.01}
              format={(value) => `${Math.round(value * 100)}%`}
              onChange={(value) => updateEffect("chorusWet", value)}
            />
            <SliderControl
              label="FLANGER"
              value={Number(editingEffects.flangerWet)}
              min={0}
              max={1}
              step={0.01}
              format={(value) => `${Math.round(value * 100)}%`}
              onChange={(value) => updateEffect("flangerWet", value)}
            />
            <SliderControl
              label="PHASER"
              value={Number(editingEffects.phaserWet)}
              min={0}
              max={1}
              step={0.01}
              format={(value) => `${Math.round(value * 100)}%`}
              onChange={(value) => updateEffect("phaserWet", value)}
            />
            <SliderControl
              label="TREMOLO"
              value={Number(editingEffects.tremoloWet)}
              min={0}
              max={1}
              step={0.01}
              format={(value) => `${Math.round(value * 100)}%`}
              onChange={(value) => updateEffect("tremoloWet", value)}
            />
            <SliderControl
              label="DISTORTION"
              value={Number(editingEffects.distortion)}
              min={0}
              max={1}
              step={0.01}
              format={(value) => `${Math.round(value * 100)}%`}
              onChange={(value) => updateEffect("distortion", value)}
            />
            <SliderControl
              label="LIMITER THRESHOLD"
              value={Number(editingEffects.limiterThreshold)}
              min={-12}
              max={0}
              step={0.1}
              unit="dB"
              onChange={(value) => updateEffect("limiterThreshold", value)}
            />
            <div className="channel-subhead"><span>LEVEL & POSITION</span><span>{activeTrack.volume > 0 ? "+" : ""}{activeTrack.volume.toFixed(1)} dB</span></div>
            <SliderControl
              label="VOLUME"
              value={activeTrack.volume}
              min={-36}
              max={6}
              step={0.1}
              format={(value) => `${value > 0 ? "+" : ""}${value.toFixed(1)} dB`}
              onChange={(value) => updateTrack(activeTrackId, (track) => ({ ...track, volume: value }))}
            />
            <SliderControl
              label="PAN"
              value={activeTrack.pan}
              min={-1}
              max={1}
              step={0.01}
              format={(value) => value === 0 ? "C" : `${Math.round(Math.abs(value) * 100)}% ${value < 0 ? "L" : "R"}`}
              onChange={(value) => updateTrack(activeTrackId, (track) => ({ ...track, pan: value }))}
            />
            <div className="pan-indicator"><span style={{ left: `${((activeTrack.pan + 1) / 2) * 100}%` }} /></div>
            <div className="channel-note"><Headphones size={13} /> {selected ? "CONTROLS MODIFY SELECTED REGION" : "CONTROLS MODIFY THE WHOLE TRACK"}</div>
          </div>
          <button className="export-button" disabled={Boolean(busy)} onClick={() => void exportWav()}>
            {busy === "Rendering WAV" ? <LoaderCircle className="spin" size={15} /> : <Radio size={15} />}
            EXPORT WAV
            <span>STEREO · 44.1 kHz</span>
          </button>
        </aside>
      </div>

      <footer className="transport">
        <div className="transport-project">
          <div className={`playing-mark ${playing ? "active" : ""}`}><span /><span /><span /><span /><span /></div>
          <div><strong>{projectName}</strong><span>{sourceCount ? "LOCAL PROJECT" : "EMPTY SESSION"}</span></div>
        </div>
        <div className="transport-main">
          <div className="transport-buttons">
            <button className={`transport-icon ${looping ? "loop-active" : ""}`} title="Toggle loop" onClick={() => setLooping((value) => !value)}><Repeat size={16} /></button>
            <button className="stop-button" title="Stop" onClick={stopPlayback}><Square size={14} fill="currentColor" /></button>
            <button className="play-button" title={playing ? "Pause" : "Play"} onClick={() => void togglePlayback()}>{playing ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" />}</button>
            <button
              className={`record-button ${recording ? "recording" : ""}`}
              title={recording ? "Stop recording" : "Record the active vocal track"}
              onClick={() => {
                const target = recordingTrackId
                  ?? (activeTrack.kind === "mainVocal" || activeTrack.kind === "backVocal"
                    ? activeTrack.id
                    : tracks.find((track) => track.kind === "mainVocal" || track.kind === "backVocal")?.id);
                if (target) void toggleRecording(target);
                else setMessage("Add a Main Vocal or Back Vocal track before recording.");
              }}
            ><span /></button>
          </div>
          <div className="seek-row">
            <span>{timecode(position)}</span>
            <div className="seek-track" onClick={goToPosition}><div style={{ width: `${duration ? (position / duration) * 100 : 0}%` }} /><span style={{ left: `${duration ? (position / duration) * 100 : 0}%` }} /></div>
            <span>{timecode(duration)}</span>
          </div>
        </div>
        <div className="transport-right">
          <label className="tempo-control"><span>BPM</span><input type="number" min="40" max="240" value={bpm} onChange={(event) => setBpm(clamp(Number(event.target.value) || 40, 40, 240))} /><span className="tempo-chevron"><Plus size={10} /><Minus size={10} /></span></label>
          <span className="transport-divider" />
          <div className="output-indicator"><span /><VolumeX size={14} /></div>
        </div>
      </footer>

      <div className={`toast ${message ? "toast-visible" : ""}`} role="status">
        {busy ? <LoaderCircle className="spin" size={14} /> : <Check size={14} />}
        <span>{busy || message}</span>
        <button onClick={() => setMessage("")} title="Dismiss"><X size={13} /></button>
      </div>

      {showSettings && (
        <div className="modal-scrim" onClick={() => setShowSettings(false)}>
          <section className="settings-modal" onClick={(event) => event.stopPropagation()}>
            <div className="settings-title">
              <div><div className="eyebrow">PREFERENCES</div><h2>Studio settings</h2></div>
              <button className="icon-button" title="Close" onClick={() => setShowSettings(false)}><X size={16} /></button>
            </div>
            <label className="setting-label" htmlFor="ollama-endpoint">LOCAL OLLAMA SERVER</label>
            <input
              id="ollama-endpoint"
              className="settings-input"
              value={ollamaEndpoint}
              onChange={(event) => setOllamaEndpoint(event.target.value)}
              placeholder="http://localhost:11434"
            />
            <label className="setting-label" htmlFor="ollama-model">LOCAL OLLAMA MODEL</label>
            <div className="model-picker-row">
              <select
                aria-label="Installed Ollama models"
                value={availableModels.includes(model) ? model : ""}
                onChange={(event) => {
                  if (event.target.value) setModel(event.target.value);
                }}
              >
                <option value="">Choose an installed model</option>
                {availableModels.map((name) => <option value={name} key={name}>{name}</option>)}
              </select>
              <button className="model-refresh-button" onClick={() => void refreshLocalModels()} disabled={modelsLoading}>
                {modelsLoading ? <LoaderCircle className="spin" size={12} /> : <Search size={12} />}
                REFRESH
              </button>
            </div>
            <input
              id="ollama-model"
              className="settings-input"
              value={model}
              onChange={(event) => setModel(event.target.value)}
              placeholder="Or enter a local model name"
            />
            <div className={`settings-help ${modelsError ? "model-error" : ""}`}>
              {modelsLoading
                ? "Loading models installed in local Ollama…"
                : modelsError || (availableModels.length
                  ? `${availableModels.length} local model${availableModels.length === 1 ? "" : "s"} found. Select one above or enter another installed model name.`
                  : "No local models listed yet. Start Ollama, pull a model (for example, ollama pull qwen2.5:3b), then refresh.")}
              {" "}The browser connects directly to this server; Ollama must allow this site in <code>OLLAMA_ORIGINS</code>.
            </div>
            <label className="mock-toggle web-search-toggle">
              <input
                type="checkbox"
                checked={webSearchEnabled}
                onChange={(event) => {
                  const enabled = event.target.checked;
                  setWebSearchEnabled(enabled);
                  localStorage.setItem("nocturne.webSearchEnabled", String(enabled));
                }}
              />
              <span className="toggle-ui" />
              <span><strong>Search DuckDuckGo on every agent prompt</strong><small>Your prompt is sent to DuckDuckGo. Audio and project files stay on this device.</small></span>
            </label>
            <label className="mock-toggle">
              <input type="checkbox" checked={forceMock} onChange={(event) => setForceMock(event.target.checked)} />
              <span className="toggle-ui" />
              <span><strong>Use mock assistant</strong><small>Do not connect to Ollama</small></span>
            </label>
            <div className="settings-footer">
              <span className="offline-chip"><span /> {webSearchEnabled ? "LOCAL AI + WEB" : "LOCAL ONLY"}</span>
              <button className="apply-button" onClick={() => {
                const selectedModel = model.trim() || availableModels[0] || DEFAULT_MODEL;
                localStorage.setItem("nocturne.ollamaModel", selectedModel);
                localStorage.setItem("nocturne.ollamaEndpoint", ollamaEndpoint.trim() || "http://localhost:11434");
                setModel(selectedModel);
                setOllamaEndpoint(ollamaEndpoint.trim() || "http://localhost:11434");
                setShowSettings(false);
                setMessage("Studio preferences saved on this device.");
              }}><Check size={14} /> DONE</button>
            </div>
          </section>
        </div>
      )}
      {showAgent && (
        <div className="agent-scrim" onClick={() => setShowAgent(false)}>
          <section className="agent-panel" onClick={(event) => event.stopPropagation()} aria-label="Studio AI agent">
            <header className="agent-header">
              <div className="agent-title">
                <span className="agent-avatar"><Bot size={17} /></span>
                <div><div className="eyebrow">STUDIO ASSISTANT</div><h2>Agent chat</h2></div>
              </div>
              <button className="icon-button" title="Close agent chat" onClick={() => setShowAgent(false)}><X size={16} /></button>
            </header>
            <div className={`agent-web-disclosure ${webSearchEnabled ? "web-enabled" : ""}`}>
              {webSearchEnabled ? <Globe2 size={14} /> : <Search size={14} />}
              <span>{webSearchEnabled
                ? "WEB SEARCH ON · DuckDuckGo receives each prompt; search snippets are shared with your local assistant. Audio and project files stay on this device."
                : "WEB SEARCH OFF · Prompts go only to your local Ollama assistant."}</span>
            </div>
            {selected && selectedTrack && (
              <div className="agent-target">
                <span className="status-dot" />
                TARGET · {selectedTrack.name} · {timecode(selected.start)}—{timecode(selected.end)}
              </div>
            )}
            <div className="agent-transcript">
              {agentMessages.length === 0 && (
                <div className="agent-welcome">
                  <Sparkles size={18} />
                  <strong>What are we making?</strong>
                  <span>Ask about audio, create an original beat from a prompt, or select a waveform region and describe an effect change.</span>
                  <small>Try: “Make a moody 92 BPM R&amp;B beat with sparse drums.”</small>
                </div>
              )}
              {agentMessages.map((entry, index) => (
                <article className={`agent-message ${entry.role === "user" ? "agent-user-message" : "agent-assistant-message"}`} key={`agent-${index}`}>
                  {entry.role === "assistant" && <Bot size={13} />}
                  <div>
                    <p>{entry.content}</p>
                    {entry.sources && entry.sources.length > 0 && (
                      <div className="agent-sources">
                        <span>SEARCH RESULTS</span>
                        {entry.sources.map((source: WebSource, sourceIndex) => (
                          <a href={source.url} target="_blank" rel="noreferrer" key={`${source.url}-${sourceIndex}`}>
                            <ExternalLink size={11} />
                            <span><strong>{source.title}</strong><small>{source.snippet}</small></span>
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                </article>
              ))}
            </div>
            <form className="agent-composer" onSubmit={(event) => { event.preventDefault(); void sendAgentMessage(); }}>
              <textarea
                value={agentPrompt}
                onChange={(event) => setAgentPrompt(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    void sendAgentMessage();
                  }
                }}
                placeholder="Ask anything, make a beat, or edit the selected region…"
                aria-label="Message the studio agent"
                rows={3}
                maxLength={2000}
              />
              <div className="agent-composer-footer">
                <span>{forceMock ? "OFFLINE MOCK" : model} · {webSearchEnabled ? "WEB ON" : "LOCAL ONLY"}</span>
                <button className="apply-button" disabled={!agentPrompt.trim() || Boolean(busy)} type="submit">
                  {busy ? <LoaderCircle className="spin" size={13} /> : <Send size={13} />}
                  {busy ? "WORKING…" : "SEND"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </main>
  );
}

function mimeFor(fileName: string) {
  const extension = fileName.split(".").pop()?.toLowerCase();
  if (extension === "mp3") return "audio/mpeg";
  if (extension === "ogg" || extension === "oga") return "audio/ogg";
  if (extension === "webm") return "audio/webm";
  if (extension === "m4a") return "audio/mp4";
  if (extension === "flac") return "audio/flac";
  if (extension === "aif" || extension === "aiff") return "audio/aiff";
  return "audio/wav";
}

function disposeGraph(graph: ReturnType<typeof createGraph>) {
  graph.player.dispose();
  graph.pitch.dispose();
  graph.low.dispose();
  graph.high.dispose();
  graph.reverb.dispose();
  graph.delay.dispose();
  graph.compressor.dispose();
  graph.gate.dispose();
  graph.filter.dispose();
  graph.deEsser.dispose();
  graph.chorus.dispose();
  graph.flanger.dispose();
  graph.phaser.dispose();
  graph.tremolo.dispose();
  graph.distortion.dispose();
  graph.limiter.dispose();
  graph.volume.dispose();
  graph.panner.dispose();
}

type SliderProps = {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  format?: (value: number) => string;
  onChange: (value: number) => void;
};

function SliderControl({ label, value, min, max, step, unit, format, onChange }: SliderProps) {
  const progress = ((value - min) / (max - min)) * 100;
  return (
    <label className="slider-control">
      <span className="slider-head"><span>{label}</span><strong>{format ? format(value) : `${value > 0 ? "+" : ""}${value}${unit ? ` ${unit}` : ""}`}</strong></span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ "--range-progress": `${progress}%` } as React.CSSProperties}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

export default App;
