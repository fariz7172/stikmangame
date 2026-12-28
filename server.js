import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(__dirname, 'dist');
const PORT = Number(process.env.PORT || 5178);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

// Lightweight static server for production deployment (npm run build && npm start)
const server = http.createServer((req, res) => {
  let urlPath = (req.url || '/').split('?')[0];
  try {
    urlPath = decodeURIComponent(urlPath);
  } catch {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }
  if (urlPath === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, players: players.size }));
    return;
  }
  if (!fs.existsSync(DIST_DIR)) {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Stikman Island WebSocket Multiplayer Server aktif (dev mode via Vite port 5177).');
    return;
  }
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const fullPath = path.resolve(DIST_DIR, rel);
  if (!fullPath.startsWith(DIST_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(fullPath).pipe(res);
});

const wss = new WebSocketServer({ server, path: '/ws' });

let nextPlayerNum = 1;
const players = new Map(); // id -> { ws, state }

const ALLOWED_ROOMS = new Set(['island', 'house_heru', 'savana']);
const ALLOWED_ACTIONS = new Set(['shoot', 'anim', 'emote', 'chop', 'target_hit', 'dummy_hit']);

function broadcast(payload, excludeId = null, roomFilter = null) {
  const raw = JSON.stringify(payload);
  for (const [id, entry] of players.entries()) {
    if (id === excludeId) continue;
    if (roomFilter && entry.state.room !== roomFilter) continue;
    if (entry.ws.readyState === WebSocket.OPEN) {
      entry.ws.send(raw);
    }
  }
}

wss.on('connection', (ws) => {
  const num = nextPlayerNum++;
  const id = `p${num}`;
  // Alternate default characters cleanly: Player 1 = Heru, Player 2 = Kapten Iqbal, etc.
  const defaultChar = num % 2 === 1 ? 'heru' : 'iqbal';
  const spawnAngle = ((num - 1) % 8) * (Math.PI / 4) + 0.4;
  const spawnX = Number((Math.cos(spawnAngle) * 1.7).toFixed(2));
  const spawnZ = Number((2.2 + Math.sin(spawnAngle) * 1.3).toFixed(2));

  const state = {
    id,
    num,
    name: `Pemain #${num}`,
    char: defaultChar,
    x: spawnX,
    y: 0,
    z: spawnZ,
    ry: Math.PI,
    anim: 'Idle',
    weapon: 'none',
    prop: 'none',
    inVehicle: null,
    room: 'island',
  };

  // Send welcome + snapshot of all existing players
  const existing = [];
  for (const entry of players.values()) existing.push(entry.state);

  players.set(id, { ws, state });

  ws.send(JSON.stringify({
    type: 'welcome',
    id,
    num,
    state,
    players: existing,
    onlineCount: players.size,
  }));

  broadcast({
    type: 'player_join',
    state,
    onlineCount: players.size,
  }, id);

  console.log(`[MP] + ${state.name} (${id}, ${defaultChar}) joined. Online: ${players.size}`);

  ws.on('message', (data) => {
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return;
    }

    if (msg.type === 'state') {
      state.char = msg.char === 'iqbal' ? 'iqbal' : 'heru';
      state.x = Number(msg.x) || 0;
      state.y = Number(msg.y) || 0;
      state.z = Number(msg.z) || 0;
      state.ry = Number(msg.ry) || 0;
      state.anim = typeof msg.anim === 'string' ? msg.anim.slice(0, 32) : 'Idle';
      state.weapon = typeof msg.weapon === 'string' ? msg.weapon.slice(0, 16) : 'none';
      state.prop = typeof msg.prop === 'string' ? msg.prop.slice(0, 16) : 'none';
      state.inVehicle = typeof msg.inVehicle === 'string' ? msg.inVehicle.slice(0, 24) : null;
      state.room = ALLOWED_ROOMS.has(msg.room) ? msg.room : 'island';
      broadcast({ type: 'state', id, state }, id);
    } else if (msg.type === 'action') {
      // One-shot synced gameplay events: shoot, emote, chop, target_hit, dummy_hit, anim
      const action = typeof msg.action === 'string' ? msg.action.slice(0, 24) : '';
      if (!ALLOWED_ACTIONS.has(action)) return;
      const payload = (msg.payload && typeof msg.payload === 'object' && !Array.isArray(msg.payload))
        ? msg.payload
        : {};
      if (JSON.stringify(payload).length > 512) return;
      broadcast({
        type: 'action',
        id,
        name: state.name,
        room: state.room,
        action,
        payload,
      }, id, state.room);
    } else if (msg.type === 'chat') {
      const text = String(msg.text || '').trim().slice(0, 90);
      if (!text) return;
      broadcast({
        type: 'chat',
        id,
        name: state.name,
        char: state.char,
        text,
      });
    }
  });

  ws.on('close', () => {
    players.delete(id);
    broadcast({
      type: 'player_leave',
      id,
      name: state.name,
      onlineCount: players.size,
    });
    console.log(`[MP] - ${state.name} (${id}) left. Online: ${players.size}`);
  });

  ws.on('error', () => {
    // Handled cleanly by close
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[MP] Stikman Island Multiplayer Server listening on ws://0.0.0.0:${PORT}/ws`);
});
