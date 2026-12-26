# Nocturne Audio Studio

Nocturne is a browser-based audio studio. It runs as a regular website using React, Tone.js, and WaveSurfer.js; it has no Tauri/Rust runtime, installer, or application executable. Audio import, recording, playback, projects, and WAV rendering run in your browser.

## Run locally

Install Node.js 18.19 or newer, then from this folder:

```sh
npm install
npm run dev
```

Open the local URL printed by Vite (normally `http://127.0.0.1:1420`). Microphone access works on `localhost` or on an HTTPS website. To create and preview a static website build:

```sh
npm run build
npm run preview
```

The deployable static website is written to `dist/`. Upload that directory to any static web host to publish the frontend. No executable or desktop bundle is generated.

## Local Ollama

The browser connects directly to Ollama at `http://localhost:11434`. Since this is a browser app, Ollama must allow the website's origin with `OLLAMA_ORIGINS`. For the local Vite development URL on Windows, set the variable, fully quit Ollama, then start it again:

```powershell
[Environment]::SetEnvironmentVariable("OLLAMA_ORIGINS", "http://127.0.0.1:1420,http://localhost:1420", "User")
```

On Linux or macOS, run Ollama with the local origins allowed:

```sh
OLLAMA_ORIGINS="http://127.0.0.1:1420,http://localhost:1420" ollama serve
```

Pull a model and select it in **Settings**:

```sh
ollama pull qwen2.5:3b
```

You can change the Ollama URL or model in the app. The browser sends prompts and effect settings to Ollama, but it does not upload audio. A small offline fallback is available if Ollama is unreachable. For a hosted website, add its exact origin to `OLLAMA_ORIGINS`; browsers may block a hosted HTTPS site from calling a local HTTP endpoint, so use the local Vite URL for local Ollama.

The optional agent web search sends each agent prompt to DuckDuckGo's Instant Answer API. Turn it off in **Settings** to keep agent prompts local to Ollama.

## Studio features

- Import audio by choosing a file or dropping it onto a track. Main Vocal and Back Vocal tracks can record from the microphone.
- Add or remove Beat, Main Vocal, Back Vocal, and Echo / Ad-libs tracks.
- Edit track volume, pan, mute/solo, tempo, and the built-in effect rack.
- Drag over a waveform to select a region and ask Ollama for effect changes applied to that section.
- Generate drum patterns from the Beat controls or from the agent chat.
- Save and open `.nocturne.json` projects in the browser. Project audio is embedded in the JSON, so large sessions create large files. Projects saved by the former desktop version may need their audio files re-imported.
- Export the mix as a WAV download.

Audio and projects stay in the browser unless you explicitly choose web search, which sends the agent prompt to DuckDuckGo. Local Ollama receives the text prompt and effect settings, not the audio.
