# Vinxa

Record a meeting in your browser, watch the transcript appear live, and get shareable notes with a
summary, decisions, action items and highlights when you stop.

- **Live transcript** from your microphone, and optionally from a Chrome tab (the other side of a call)
- **Highlight button** to mark important moments, which you can jump back to in the notes
- **Automatic notes**: title, summary, decisions and action items (owner, due date, timestamp)
- **Survives brief network drops**: recent audio is buffered in the browser and replayed after a reconnect
- **Shareable link** for every set of notes (anyone with the link can read it)

```
 Browser (mic / tab audio)
        │  WebSocket (16 kHz audio, 200 ms frames)
        ▼
 Vinxa server  ───────────►  ElevenLabs Scribe Realtime    speech-to-text (transcript)
        │       ───────────►  Claude      notes (summary, decisions, actions)
        ▼
     SQLite  ──► notes page  (https://your-site/n/<slug>)
```

---

## 1. What you need

| Requirement | Notes |
|---|---|
| **Node.js 20 or 22 (LTS)** | Check with `node -v`. Download from https://nodejs.org |
| **Chrome or Edge on desktop** | Needed for audio capture. Tab audio works in Chromium browsers only. |
| **ElevenLabs API key** (required) | Create a key at https://elevenlabs.io/app/api/api-keys |
| **Anthropic API key** (optional) | Only for the notes summary. Without it you still get the full transcript. |

---

## 2. Quick start

The project has two parts that run side by side, each in its own terminal window:

- the **server** (this folder), on port 8080
- the **web app** (the `web/` folder), on port 3000

### Windows (PowerShell)

> Windows PowerShell does not support `&&`. Type each command on its own line.

**Window 1: server**

```powershell
cd path\to\Vinxa_Web
npm install
Copy-Item .env.example .env
notepad .env
```

In Notepad set your key, save, and close:

```
STT_API_KEY=your-elevenlabs-api-key
ELEVENLABS_STT_MODEL=scribe_v3_live
```

Then:

```powershell
npm run server
```

You should see `vinxa server on :8080`. Leave this window open.

**Window 2: web app**

```powershell
cd path\to\Vinxa_Web
npm run dev
```

### macOS / Linux

```bash
# terminal 1: server
npm install
cp .env.example .env        # then edit .env and set STT_API_KEY
npm run server

# terminal 2: web app, from the project root
npm run dev
```

### Try it

1. Open http://localhost:3000
2. Choose **Mic** (or **Mic + Tab**) and a language, then press **Start**.
3. Allow the microphone when the browser asks.
4. Speak. The green **Mic** bar should move and text should appear within a second or two.
5. Press **Highlight** at important moments, then **Stop**. After a few seconds you are taken to the notes page.

---

## 3. Configuration

Server settings live in `.env` in the project root (copy `.env.example`). Restart the server after
changing them.

| Variable | Default | What it does |
|---|---|---|
| `STT_API_KEY` | none | **Required.** ElevenLabs API key. `ELEVENLABS_API_KEY` is also accepted and takes precedence. |
| `ELEVENLABS_STT_MODEL` | `scribe_v3_live` | ElevenLabs realtime speech-to-text model. |
| `LLM_API_KEY` | none | Anthropic API key for the notes. Empty = notes show "Summary unavailable" plus the transcript. |
| `LLM_MODEL` | `claude-sonnet-5-5` | Model used for the notes. |
| `PORT` | `8080` | Server port. |
| `ALLOWED_ORIGINS` | any | Comma-separated browser origins allowed to open the audio WebSocket, e.g. `http://localhost:3000`. |
| `CORS_ORIGIN` | `*` | Origin allowed to call the HTTP API. |
| `DATABASE_URL` | `vinxa.db` | SQLite file path. |
| `MAX_SESSION_MIN` | `180` | A recording is stopped automatically after this many minutes. |
| `WEBHOOK_ENABLED` / `WEBHOOK_URL` | `0` / empty | Optional. POSTs the action items to a URL when notes are created. Leave empty if unsure. |

Web app settings (set in `web/.env.local`, or as environment variables at build time):

| Variable | Default | What it does |
|---|---|---|
| `API_ORIGIN` | `http://localhost:8080` | Where the web app proxies `/api/*` to. |
| `NEXT_PUBLIC_WS_URL` | derived | WebSocket base URL for audio. By default `ws://<host>:8080`, or `wss://<host>` on an https site. |

---

## 4. Troubleshooting

| Problem | Fix |
|---|---|
| `The token '&&' is not a valid statement separator` | You are in Windows PowerShell. Run each command on its own line (or separate with `;`). |
| `stt ch0: ElevenLabs server answered HTTP 401` | ElevenLabs rejected the key. Check that `.env` contains a valid ElevenLabs API key, that the account has realtime speech-to-text access, and restart the server. Do not paste the key into chat or commit it. |
| "Speech-to-text is not configured" | `STT_API_KEY` is empty or `.env` was not loaded. Check the file name and restart. |
| A "Demo server" banner appears | The page is connected to the mock server, not the real one. Stop `npm run mock` and make sure the real server is running on port 8080. |
| The Mic bar stays flat / "No sound from the microphone" | Wrong or muted microphone, or permission blocked. Click the lock icon in the address bar, allow the microphone, check your Windows sound input device, and press Start again. |
| "No tab audio received" | In the share dialog choose a **Chrome Tab** (not Window or Screen) and tick **Share tab audio**. |
| Transcript shows your voice twice in Mic + Tab mode | Use headphones. Otherwise the microphone also hears the other side. |
| `EADDRINUSE: address already in use :::8080` | Another program (often an old server window) is using the port. Close it, or set `PORT=8081` in `.env` and `API_ORIGIN=http://localhost:8081` for the web app. |
| `npm install` fails on `better-sqlite3` | Use Node 20 or 22 LTS (`node -v`). Delete the `node_modules` folder and run `npm install` again. |
| Notes say "Summary unavailable" | `LLM_API_KEY` is empty or invalid. The full transcript is still saved. |
| "Generating the notes is taking too long" | Press **Retry**. The server keeps your transcript. |
| Microphone capture does nothing on a non-localhost address | Browsers only allow microphone access on `https://` or `http://localhost`. |

---

## 5. Project structure

```
.
├── src/                  Server (Node, Express, WebSocket)
│   ├── index.ts          HTTP + WebSocket entry point, sessions, reconnect handling
│   ├── stt.ts            ElevenLabs Scribe Realtime streaming client
│   ├── notes.ts          Notes generation (Claude) and output validation
│   ├── db.ts             SQLite storage
│   ├── webhook.ts        Optional action-item webhook
│   └── types.ts          Shared types and the audio wire format
├── web/                  Web app (Next.js 14)
│   ├── app/              Pages: recorder (/) and notes (/n/<slug>)
│   ├── components/       Recorder, Transcript, NotesView
│   ├── lib/              Audio capture, AudioWorklet, WebSocket client
│   └── mock/server.js    Demo server with a scripted transcript (UI work only)
└── test/                 Audio protocol test and live-service client
```

---

## 6. How the audio works

The browser captures audio, converts it to 16 kHz mono PCM, and sends one binary WebSocket message
every 200 ms:

| Bytes | Meaning |
|---|---|
| 0 | Channel: 0 = microphone, 1 = tab audio |
| 1–4 | Frame sequence number (uint32, little-endian, per channel) |
| 5–6404 | 3200 samples of 16-bit PCM |

`sequence × 200 ms` tracks audio-frame time. Transcript timestamps are estimated from the stream
position, while highlights use elapsed recording time. The browser keeps the last ~5 seconds of
frames and replays them after a reconnect. The server ignores frames it already has and fills small
gaps with silence, avoiding duplicate audio.

JSON messages: `start`, `highlight`, `stop` (browser to server); `hello`, `seg`, `notes_ready`,
`error` (server to browser).

---

## 7. Testing

`test/client.js` streams a 16 kHz mono WAV file through the local server. It uses the configured
ElevenLabs realtime service and therefore requires a valid API key.

```bash
node test/client.js some16k.wav
```

Type checks:

```powershell
npx tsc --noEmit --target ES2020 --module commonjs --moduleResolution node --esModuleInterop --strict --skipLibCheck src/index.ts
npx tsc --noEmit -p web\tsconfig.json
```

---

## 8. Deploying

- Serve the web app and the server behind one **https** domain and proxy `/api/*` and `/stream`
  (WebSocket) to the server. The browser then uses `wss://your-domain/stream` automatically.
  Otherwise set `NEXT_PUBLIC_WS_URL=wss://…` when building the web app.
- Set `ALLOWED_ORIGINS` and `CORS_ORIGIN` to your site's origin.
- Keep `.env` and the `*.db` files out of git (the included `.gitignore` already does).

---

## 9. Privacy and security notes

- Audio is streamed to ElevenLabs and the transcript is sent to the notes model, so those providers'
  terms apply. Check them before recording confidential meetings.
- Transcripts and notes are stored in the SQLite file on the server.
- A notes link is a long random address: **anyone who has the link can read the notes**. There is no
  login yet.
- The audio WebSocket has no login either. Set `ALLOWED_ORIGINS` and do not expose the server
  publicly without adding authentication and usage limits, because anyone who can reach it can use
  your ElevenLabs and Anthropic credits.

---

## 10. Limitations and ideas

- The notes step currently talks to the Anthropic API only. Other providers (for example a local
  model through Ollama, or Groq/OpenRouter/Gemini) are not supported yet.
- Speaker labels: your microphone is "You". Tab audio is "Remote" or "Speaker N" when more than one
  voice is detected.
- Very long meetings are cut at about 400,000 characters of transcript before summarising.
- `src/search.ts` is a placeholder for a future "ask past meetings" feature.
- Not yet covered by tests: live ElevenLabs and Anthropic calls, Safari and Firefox, and real tab-audio
  capture.
