// DEMO ONLY: replays a scripted transcript and does NOT transcribe audio.
// Usage: npm run mock   (port 8787; set NEXT_PUBLIC_WS_URL=ws://localhost:8787 and API_ORIGIN=http://localhost:8787). Optional: DROP_MS=8000 closes the first socket to test reconnect.
const http = require('http');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8787;
const DROP_MS = Number(process.env.DROP_MS || 0);

const script = [
  ['Remote', 'Thanks for joining, let us start with the launch timeline.'],
  ['You', 'Sure. I think we can ship the beta by the end of the month.'],
  ['Remote', 'Great. Who owns the onboarding flow?'],
  ['You', 'I will take it and send the draft by Friday.'],
  ['Remote', 'Decision then: the beta ships on the thirtieth.'],
];

const sessions = {};
const notesStore = {};
let dropped = false;

function send(s, obj) {
  if (s.ws && s.ws.readyState === 1) s.ws.send(JSON.stringify(obj));
}

function play(s) {
  let i = 0;
  const next = () => {
    if (s.stopped || i >= script.length) return;
    const [speaker, text] = script[i];
    const id = 's' + (i + 1);
    const words = text.split(' ');
    const t = Date.now() - s.t0;
    let w = 0;
    const tick = () => {
      if (s.stopped) return;
      w += 1;
      const final = w >= words.length;
      const seg = { type: 'seg', id, speaker, t, text: words.slice(0, w).join(' '), final };
      send(s, seg);
      if (final) {
        s.finals.push(seg);
        i += 1;
        s.timer = setTimeout(next, 700);
      } else {
        s.timer = setTimeout(tick, 250);
      }
    };
    tick();
  };
  next();
}

function finish(s) {
  s.stopped = true;
  clearTimeout(s.timer);
  const slug = 'mock' + Math.random().toString(36).slice(2, 10);
  notesStore[slug] = {
    title: 'Mock meeting',
    createdAt: new Date().toISOString(),
    summary: 'Team agreed to ship the beta at the end of the month; onboarding flow draft due Friday.',
    decisions: ['Beta ships on the thirtieth'],
    actions: [
      { task: 'Send onboarding flow draft', owner: 'You', due: null, t: s.finals[3] ? s.finals[3].t : 0 },
    ],
    highlights: s.highlights,
    segments: s.finals.map((f) => ({ speaker: f.speaker, t: f.t, text: f.text })),
  };
  send(s, { type: 'notes_ready', slug });
  console.log('notes_ready', slug);
}

const server = http.createServer((req, res) => {
  const m = req.url.match(/^\/api\/notes\/([^/?]+)/);
  if (m && notesStore[m[1]]) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(notesStore[m[1]]));
    return;
  }
  res.writeHead(404);
  res.end();
});

const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  if (!req.url.startsWith('/stream')) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

wss.on('connection', (ws, req) => {
  const meeting = new URL(req.url, 'http://x').searchParams.get('meeting') || 'm';
  const s = (sessions[meeting] = sessions[meeting] || {
    started: false, stopped: false, t0: 0, finals: [], highlights: [], timer: null, ws: null,
  });
  s.ws = ws;
  console.log('connected', meeting);
  send(s, { type: 'hello', mode: 'demo', stt: false });

  if (DROP_MS && !dropped) {
    dropped = true;
    setTimeout(() => ws.terminate(), DROP_MS);
  }

  ws.on('message', (data, isBinary) => {
    if (isBinary) {
      const buf = Buffer.from(data);
      s.frames = (s.frames || 0) + 1;
      if (s.frames % 25 === 0) console.log(`frames=${s.frames} ch=${buf[0]} bytes=${buf.length}`);
      return;
    }
    let msg;
    try { msg = JSON.parse(data.toString()); } catch { return; }
    if (msg.type === 'start' && !s.started) {
      s.started = true;
      s.t0 = Date.now();
      play(s);
    } else if (msg.type === 'highlight') {
      s.highlights.push(msg.t);
    } else if (msg.type === 'stop') {
      finish(s);
    }
  });

  ws.on('close', () => {
    if (s.ws === ws) s.ws = null;
  });
});

server.listen(PORT, () => console.log(`mock on :${PORT}`));