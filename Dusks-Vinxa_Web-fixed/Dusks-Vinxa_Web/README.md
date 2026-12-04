# Vinxa

Record a meeting in the browser (microphone, optionally a Chrome tab), get a live transcript, then
shareable notes with summary, decisions, action items and highlights.

```
browser (mic / tab audio) ──WebSocket──▶ server ──WebSocket──▶ Deepgram (speech-to-text)
        ▲  live transcript ◀──────────────┘          └──────────▶ Claude (notes)  ──▶ SQLite
```

## Run it (real transcription)

Two projects: the **server** (repo root) and the **web** app (`web/`).

```bash
cp .env.example .env          # set STT_API_KEY (Deepgram) and LLM_API_KEY (Anthropic)
npm install && npm start      # server on :8080

cd web && npm install && npm run dev   # web on http://localhost:3000
```

Open http://localhost:3000, pick *Mic*, press **Start** and allow the microphone. The green **Mic**
bar moves with your voice; if it stays flat the browser is not capturing sound. A banner appears
if the server has no `STT_API_KEY`.

`npm run mock` in `web/` starts a **demo** server that replays a scripted transcript and does *not*
transcribe audio (the UI shows a "Demo server" banner). Use it only for UI work.

For production serve the web app and the server under one https origin and proxy `/api` and
`/stream` (WebSocket) to the server; the browser then uses `wss://<your host>/stream`. Otherwise set
`NEXT_PUBLIC_WS_URL=wss://…` at build time. Set `ALLOWED_ORIGINS` and `CORS_ORIGIN` to your site.

## Wire protocol (browser → server)

One binary WebSocket message per 200 ms of audio:

| bytes | meaning |
|-------|---------|
| 0     | channel: 0 = microphone, 1 = tab audio |
| 1–4   | uint32 LE frame sequence number (per channel) |
| 5–6404 | 3200 samples, 16 kHz mono PCM16 LE |

`t = seq × 200 ms` is the one clock for transcript lines **and** highlights. The browser keeps the
last ~60 s of frames and replays them after a reconnect; the server drops frames it already has
and replaces lost ones with silence, so nothing is duplicated and times stay aligned.
JSON messages: `start {lang}`, `highlight {t}`, `stop` (browser); `hello`, `seg`, `notes_ready`,
`error` (server).

## Tests (no API keys needed)

`test/stubs.mjs` stands in for Deepgram and Anthropic. It does not recognise speech; it reports the
measured level of each second of audio it receives, which proves real samples arrive.

```bash
node test/stubs.mjs &                                   # :9999
STT_URL=ws://localhost:9999/v1/listen LLM_URL=http://localhost:9999/v1/messages \
  LLM_API_KEY=x npm start &                             # server on :8080
node test/client.mjs some16k.wav --fast                 # protocol-level test
node test/client.mjs some16k.wav --fast --scenario=dupgap   # replay + lost frames

# real browser (Chromium, WAV file as the fake microphone):
(cd web && npm run build && npm start &)
python3 test/e2e.py speech.wav
# outage test: run the server on :8081 and `node test/dropproxy.mjs` (listens on :8080), then
python3 test/e2e.py speech.wav --drop
```

## Not covered by these tests

Live Deepgram and Anthropic calls (stubs only), Safari/Firefox, and real *tab* audio capture
(`Mic + Tab`): headless Chromium can only fake a microphone.
