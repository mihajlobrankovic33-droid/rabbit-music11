import { useEffect, useRef } from "react";
import WaveSurfer from "wavesurfer.js";
import RegionsPlugin, { type Region as WaveRegion } from "wavesurfer.js/dist/plugins/regions.js";
import TimelinePlugin from "wavesurfer.js/dist/plugins/timeline.js";
import type { Region, Track } from "./types";

type Props = {
  track: Track;
  onSelect: (trackId: string, region: Region) => void;
  onRegionCreated: (trackId: string, region: Region) => void;
  onError: (message: string) => void;
};

const formatTime = (seconds: number) => {
  const minutes = Math.floor(seconds / 60).toString().padStart(2, "0");
  const remainder = Math.floor(seconds % 60).toString().padStart(2, "0");
  return `${minutes}:${remainder}`;
};

export function WaveTrack({ track, onSelect, onRegionCreated, onError }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const durationRef = useRef<HTMLSpanElement>(null);
  const selectedRef = useRef(onSelect);
  const createdRef = useRef(onRegionCreated);
  const errorRef = useRef(onError);
  const trackRef = useRef(track);
  selectedRef.current = onSelect;
  createdRef.current = onRegionCreated;
  errorRef.current = onError;
  trackRef.current = track;

  useEffect(() => {
    if (!track.audioUrl || !containerRef.current) return;
    const regions = RegionsPlugin.create();
    const wave = WaveSurfer.create({
      container: containerRef.current,
      height: 96,
      waveColor: "#4e5960",
      progressColor: "#77d8df",
      cursorColor: "#bceef0",
      cursorWidth: 1,
      barWidth: 2,
      barGap: 2,
      barRadius: 3,
      normalize: true,
      autoScroll: false,
      interact: false,
      plugins: [
        TimelinePlugin.create({
          height: 19,
          timeInterval: 5,
          primaryLabelInterval: 15,
          style: { color: "#6f747b", fontSize: "10px" },
        }),
        regions,
      ],
    });

    regions.enableDragSelection({
      color: "rgba(109, 215, 221, 0.18)",
      drag: true,
      resize: true,
    });
    let restoringRegions = true;
    regions.on("region-created", (region: WaveRegion) => {
      if (restoringRegions) return;
      createdRef.current(trackRef.current.id, {
        id: region.id,
        start: region.start,
        end: region.end,
      });
    });
    regions.on("region-updated", (region: WaveRegion) => {
      createdRef.current(trackRef.current.id, {
        id: region.id,
        start: region.start,
        end: region.end,
      });
    });
    regions.on("region-clicked", (region: WaveRegion, event: MouseEvent) => {
      event.stopPropagation();
      selectedRef.current(trackRef.current.id, {
        id: region.id,
        start: region.start,
        end: region.end,
      });
    });
    wave.on("ready", () => {
      if (durationRef.current) durationRef.current.textContent = formatTime(wave.getDuration());
      for (const region of trackRef.current.regions) {
        regions.addRegion({
          id: region.id,
          start: region.start,
          end: region.end,
          color: "rgba(109, 215, 221, 0.18)",
          drag: true,
          resize: true,
        });
      }
      restoringRegions = false;
    });
    wave.on("error", (error) => {
      errorRef.current(`Could not load waveform for ${trackRef.current.sourceName ?? trackRef.current.name}: ${error.message}`);
    });
    void wave.load(track.audioUrl).catch((error: unknown) => {
      if (error instanceof DOMException && error.name === "AbortError") return;
      errorRef.current(`Could not load waveform: ${String(error)}`);
    });
    return () => wave.destroy();
  }, [track.id, track.audioUrl]);

  return (
    <div className="wave-shell">
      <div className="wave-labels">
        <span>TIME</span>
        <span ref={durationRef}>{track.duration ? formatTime(track.duration) : "00:00"}</span>
      </div>
      <div ref={containerRef} className="waveform" />
      {!track.audioUrl && (
        <div className="empty-wave">
          <span>Drop audio here or choose a file</span>
        </div>
      )}
    </div>
  );
}
