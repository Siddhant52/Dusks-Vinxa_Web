// TCP proxy that simulates network outages between the browser and the server.
//   node test/dropproxy.mjs [listen=8080] [target=8081] [control=8082]
//   curl localhost:8082/drop?ms=3000   -> kills every connection and refuses new ones for 3 s
import net from "node:net";
import http from "node:http";

const [listen = 8080, target = 8081, control = 8082] = process.argv.slice(2).map(Number);
const live = new Set();
let blockedUntil = 0;

net.createServer((c) => {
  if (Date.now() < blockedUntil) return c.destroy();
  const u = net.connect(target, "127.0.0.1");
  live.add(c).add(u);
  c.pipe(u);
  u.pipe(c);
  const end = () => { c.destroy(); u.destroy(); live.delete(c); live.delete(u); };
  c.on("error", end); u.on("error", end); c.on("close", end); u.on("close", end);
}).listen(listen, () => console.log(`proxy :${listen} -> :${target}`));

http.createServer((req, res) => {
  const ms = Number(new URL(req.url, "http://x").searchParams.get("ms") ?? 3000);
  blockedUntil = Date.now() + ms;
  for (const s of live) s.destroy();
  live.clear();
  res.end("dropped\n");
}).listen(control);
