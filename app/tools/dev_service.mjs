// Local HTTP harness for the webOS service modules (desktop verification only).
// Mirrors the Luna methods so the web app can be exercised in Chromium / TV browser.
import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const svcDir = path.resolve(__dirname, "..", "webos", "services", "com.webosflux.xuptertv.fidelity.service");
const magis = require(path.join(svcDir, "magis.js"));
const proxy = require(path.join(svcDir, "proxy.js"));
const dnsx = require(path.join(svcDir, "dnsx.js"));
const netdiag = require(path.join(svcDir, "netdiag.js"));
const tvplus = require(path.join(svcDir, "tvplus.js"));

const PORT = Number(process.argv[2] || 8910);
const FFMPEG = process.env.XUPER_FFMPEG || "/opt/homebrew/bin/ffmpeg";
const HLS_PORT = Number(process.env.XUPER_HLS_PORT || 8789);
const HLS_ROOT = path.resolve(__dirname, "..", "..", "cache", "hls");
const HLS_LOG = path.resolve(HLS_ROOT, "..", "hls.log");

const CORS = { "Access-Control-Allow-Origin": "*" };
const hlog = (line) => {
  try { fs.appendFileSync(HLS_LOG, `[${new Date().toISOString()}] ${line}\n`); } catch {}
};

/* Reproducción externa: IINA (mpv) lee el TS directamente del proxy, sin
   remultiplexar. El socket IPC de mpv permite guardar la posición al cerrar. */
const IINA_CLI = process.env.XUPER_IINA || "/Applications/IINA.app/Contents/MacOS/iina-cli";
const VLC_BIN = process.env.XUPER_VLC || "/Applications/VLC.app/Contents/MacOS/VLC";
const RUN_DIR = path.resolve(__dirname, "..", "..", "run");
const PROGRESS_FILE = path.resolve(__dirname, "..", "..", "cache", "iina-progress.json");
const PLAYER_CFG = path.resolve(__dirname, "..", "..", "cache", "player.json");

const readPlayerApp = () => {
  try {
    const j = JSON.parse(fs.readFileSync(PLAYER_CFG, "utf8"));
    return j && (j.app === "vlc" || j.app === "iina" || j.app === "default") ? j.app : "";
  } catch { return ""; }
};
const writePlayerApp = (app) => {
  try {
    fs.mkdirSync(path.dirname(PLAYER_CFG), { recursive: true });
    fs.writeFileSync(PLAYER_CFG, JSON.stringify({ app }, null, 2));
  } catch (e) { hlog(`player cfg write error: ${e.message}`); }
};

const loadProgress = () => {
  try { return JSON.parse(fs.readFileSync(PROGRESS_FILE, "utf8")) || {}; } catch { return {}; }
};
let progressStore = loadProgress();
const saveProgress = () => {
  try {
    fs.mkdirSync(path.dirname(PROGRESS_FILE), { recursive: true });
    const tmp = PROGRESS_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(progressStore, null, 2));
    fs.renameSync(tmp, PROGRESS_FILE);
  } catch (e) { hlog(`progress write error: ${e.message}`); }
};
const trimProgress = () => {
  const keys = Object.keys(progressStore);
  if (keys.length <= 40) return;
  keys.sort((a, b) => (progressStore[b].updatedAt || 0) - (progressStore[a].updatedAt || 0));
  for (const k of keys.slice(40)) delete progressStore[k];
};

const recentPlays = new Map();
const startPlay = (meta) => {
  const playId = crypto.randomBytes(6).toString("hex");
  const state = {
    playId,
    meta,
    position: 0,
    duration: Number(meta.duration) || 0,
    closed: false,
    entry: null,
    at: Date.now(),
  };
  recentPlays.set(playId, state);
  if (recentPlays.size > 8) {
    const oldest = [...recentPlays.values()].sort((a, b) => a.at - b.at)[0];
    if (oldest) recentPlays.delete(oldest.playId);
  }
  return state;
};

const trackIina = (state, socketPath) => {
  let sock = null, buf = "", reqId = 0, timer = null, lastCheckpoint = 0;
  state.started = false;
  const startGuard = setTimeout(() => {
    if (!state.started && !state.closed) finish("no-play");
  }, 30000);
  const pendingProps = new Map();

  const cleanup = () => {
    clearTimeout(startGuard);
    if (timer) { clearInterval(timer); timer = null; }
    if (sock) { try { sock.destroy(); } catch {} sock = null; }
    try { fs.rmSync(socketPath, { force: true }); } catch {}
  };

  const entryFromState = () => {
    const meta = state.meta || {};
    const pos = Math.round(Number(state.position) || 0);
    if (!meta.id || pos < 3) return null;
    return {
      id: String(meta.id),
      title: meta.title || "Contenido",
      poster: meta.poster || "",
      series: !!meta.series,
      episodeId: meta.episodeId || "",
      episodeNumber: meta.episodeNumber || "",
      position: pos,
      duration: Math.round(Number(state.duration) || 0),
      updatedAt: Date.now(),
    };
  };

  const checkpoint = (force) => {
    if (state.closed) return;
    const now = Date.now();
    if (!force && now - lastCheckpoint < 20000) return;
    const entry = entryFromState();
    if (!entry) return;
    lastCheckpoint = now;
    progressStore[entry.id] = entry;
    trimProgress();
    saveProgress();
    state.entry = entry;
  };

  const finish = (why) => {
    if (state.closed) return;
    checkpoint(true);
    state.closed = true;
    cleanup();
    const meta = state.meta || {};
    hlog(`iina ${why} ${meta.id || ""} pos=${Math.round(state.position || 0)} dur=${Math.round(state.duration || 0)}`);
  };

  const handleLine = (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.event === "file-loaded") { state.started = true; return; }
    if (msg.event === "end-file" || msg.event === "shutdown") return finish(msg.event);
    if (msg.request_id != null && pendingProps.has(msg.request_id)) {
      const prop = pendingProps.get(msg.request_id);
      pendingProps.delete(msg.request_id);
      const val = msg.data;
      if (typeof val === "number") {
        if (prop === "time-pos") {
          state.position = val;
          if (val > 0.5) state.started = true;
        } else if (prop === "duration") {
          state.duration = val;
        }
      } else if (val === true && state.started) {
        if (prop === "idle-active") finish("idle");
        else if (prop === "eof-reached") finish("eof");
      }
    }
  };

  const poll = () => {
    if (state.closed || !sock || sock.destroyed) return;
    for (const prop of ["time-pos", "duration", "idle-active", "eof-reached"]) {
      const id = ++reqId;
      pendingProps.set(id, prop);
      try {
        sock.write(JSON.stringify({ command: ["get_property", prop], request_id: id }) + "\n");
      } catch { return finish("write-error"); }
    }
    checkpoint(false);
  };

  const attach = (tries) => {
    if (state.closed) return;
    sock = net.connect(socketPath);
    sock.setEncoding("utf8");
    sock.on("connect", () => {
      if (state.closed) return;
      poll();
      if (!timer) timer = setInterval(poll, 2000);
    });
    sock.on("data", (chunk) => {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf("\n")) >= 0) {
        handleLine(buf.slice(0, idx));
        buf = buf.slice(idx + 1);
      }
    });
    sock.on("error", () => {});
    sock.on("close", () => {
      if (state.closed) return;
      if (timer) return finish("closed");
      // El socket aún no estaba listo (IINA arrancando): reintenta.
      setTimeout(() => tryConnect(tries - 1), 250);
    });
  };

  const tryConnect = (tries) => {
    if (state.closed) return;
    if (tries <= 0) return finish("no-socket");
    if (!fs.existsSync(socketPath)) {
      return setTimeout(() => tryConnect(tries - 1), 250);
    }
    attach(tries);
  };

  tryConnect(40);
};

const launchIina = (url, socketPath, mute, start, live) => {
  const args = ["--no-stdin", "--mpv-resume-playback=no", "--mpv-alang=es,spa,lat"];
  if (live) {
    /* Directo: menos colchón que un VOD para no alejarse del borde. */
    args.push(
      "--mpv-demuxer-max-bytes=32MiB",
      "--mpv-demuxer-max-back-bytes=8MiB",
      "--mpv-demuxer-readahead-secs=30",
      "--mpv-cache-secs=30"
    );
  } else {
    args.push(
      "--mpv-demuxer-max-bytes=128MiB",
      "--mpv-demuxer-max-back-bytes=32MiB",
      "--mpv-demuxer-readahead-secs=120",
      "--mpv-cache-secs=120"
    );
    if (start > 0) args.push("--mpv-start=" + Math.floor(start));
  }
  if (socketPath) args.push("--mpv-input-ipc-server=" + socketPath);
  if (mute) args.push("--mpv-mute=yes");
  args.push(url);
  const proc = spawn(IINA_CLI, args, { stdio: "ignore", detached: true });
  proc.on("error", (e) => hlog(`iina spawn error: ${e.message}`));
  proc.unref();
};

const getFreePort = (cb) => {
  const s = net.createServer();
  s.once("error", () => cb(0));
  s.listen(0, "127.0.0.1", () => {
    const p = s.address().port;
    s.close(() => cb(p));
  });
};

const launchVlc = (url, port, password, mute, live) => {
  const args = [
    "--no-video-title-show",
    "--quiet",
    "--extraintf=http",
    "--http-host=127.0.0.1",
    "--http-port=" + port,
    "--http-password=" + password,
  ];
  if (live) {
    args.push("--live-caching=3000", "--network-caching=3000");
  } else {
    /* En TS de red VLC no tiene duración/seek fiables: se reproduce desde 0.
       El historial guarda el tiempo reproducido, no una reanudación exacta. */
    args.push("--network-caching=5000", "--file-caching=5000", "--play-and-exit");
  }
  if (mute) args.push("--no-audio");
  args.push(url);
  const proc = spawn(VLC_BIN, args, { stdio: "ignore", detached: true });
  proc.on("error", (e) => hlog(`vlc spawn error: ${e.message}`));
  proc.unref();
  return proc;
};

/* VLC no tiene IPC de mpv: se usa su interfaz HTTP local para leer la
   posición y detectar el cierre. */
const trackVlc = (state, httpPort, password, proc) => {
  let timer = null, misses = 0, lastCheckpoint = 0, done = false;
  state.started = false;
  const auth = "Basic " + Buffer.from(":" + password).toString("base64");

  const entryFromState = () => {
    const meta = state.meta || {};
    const pos = Math.round(Number(state.position) || 0);
    if (!meta.id || pos < 3) return null;
    return {
      id: String(meta.id),
      title: meta.title || "Contenido",
      poster: meta.poster || "",
      series: !!meta.series,
      episodeId: meta.episodeId || "",
      episodeNumber: meta.episodeNumber || "",
      position: pos,
      duration: Math.round(Number(state.duration) || 0),
      updatedAt: Date.now(),
    };
  };

  const checkpoint = (force) => {
    if (state.closed) return;
    const now = Date.now();
    if (!force && now - lastCheckpoint < 20000) return;
    const entry = entryFromState();
    if (!entry) return;
    lastCheckpoint = now;
    progressStore[entry.id] = entry;
    trimProgress();
    saveProgress();
    state.entry = entry;
  };

  const finish = (why) => {
    if (done) return;
    done = true;
    checkpoint(true);
    state.closed = true;
    if (timer) { clearInterval(timer); timer = null; }
    const meta = state.meta || {};
    hlog(`vlc ${why} ${meta.id || ""} pos=${Math.round(state.position || 0)} dur=${Math.round(state.duration || 0)}`);
  };

  const poll = () => {
    if (done) return;
    const req = http.get({
      host: "127.0.0.1",
      port: httpPort,
      path: "/requests/status.json",
      headers: { Authorization: auth },
      timeout: 1500,
    }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (d) => { body += d; });
      res.on("end", () => {
        if (res.statusCode !== 200) {
          if (++misses >= 3) finish("http-" + res.statusCode);
          return;
        }
        misses = 0;
        let j;
        try { j = JSON.parse(body); } catch { return; }
        if (typeof j.time === "number") {
          state.position = j.time;
          if (j.time > 0.5) state.started = true;
        }
        if (typeof j.length === "number" && j.length > 0) {
          state.duration = j.length;
          state.started = true;
        }
        if (j.state === "stopped" && state.started) finish("stopped");
        checkpoint(false);
      });
    });
    req.on("timeout", () => {
      try { req.destroy(); } catch {}
      if (++misses >= 3) finish("http-timeout");
    });
    req.on("error", () => {
      if (++misses >= 3) finish("http-error");
    });
  };

  timer = setInterval(poll, 2000);
  setTimeout(poll, 1200);
  return { finish };
};

const killVlcByPort = (port) => {
  if (!port) return;
  try {
    spawn("/usr/bin/pkill", ["-f", "--http-port=" + port], { stdio: "ignore" });
  } catch (e) {}
};

/* Un solo reproductor: al abrir otro título se cierra el anterior. */
let lastPlayer = null;
const quitPlayer = () => {
  if (!lastPlayer) return;
  const p = lastPlayer;
  lastPlayer = null;
  if (p.app === "iina") {
    if (p.socketPath) quitIina(p.socketPath);
  } else if (p.app === "vlc") {
    if (p.finish) { try { p.finish("replaced"); } catch {} }
    killVlcByPort(p.httpPort);
    try { p.proc.kill("SIGTERM"); } catch {}
    try { process.kill(p.pid, "SIGTERM"); } catch {}
  }
};

const quitIina = (socketPath) => {
  if (!socketPath || !fs.existsSync(socketPath)) return;
  try {
    const s = net.connect(socketPath);
    s.on("connect", () => {
      try { s.write('{"command":["quit"]}\n'); } catch {}
      setTimeout(() => { try { s.destroy(); } catch {} }, 300);
    });
    s.on("error", () => { try { s.destroy(); } catch {} });
  } catch {}
};
const watchIinaSocket = (socketPath) => {
  let tries = 40;
  const connect = () => {
    if (!fs.existsSync(socketPath)) {
      if (--tries > 0) return setTimeout(connect, 250);
      return;
    }
    const s = net.connect(socketPath);
    s.on("error", () => {});
    s.on("close", () => { try { fs.rmSync(socketPath, { force: true }); } catch {} });
    s.on("data", () => {});
    s.resume();
  };
  setTimeout(connect, 300);
};

let hls = null;
const stopSession = () => {
  if (!hls) return;
  try { hls.proc.kill("SIGKILL"); } catch {}
  try { fs.rmSync(hls.dir, { recursive: true, force: true }); } catch {}
  hls = null;
};

const startHls = (stream, proxyUrl, contentId) => {
  stopSession();
  const token = crypto.randomBytes(6).toString("hex");
  const dir = path.join(HLS_ROOT, token);
  fs.mkdirSync(dir, { recursive: true });

  /* Audio: prefiere la pista en español si el portal la anuncia. */
  const langs = String(stream.audio || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const esIndex = langs.findIndex((l) => /^(es|spa|esp|lat)/.test(l));
  const audioIndex = esIndex >= 0 ? esIndex : 0;

  const playlist = path.join(dir, "index.m3u8");
  const args = [
    "-hide_banner", "-loglevel", "warning", "-nostdin",
    "-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "4",
    "-i", proxyUrl,
    "-map", "0:v:0", "-map", `0:a:${audioIndex}?`,
    "-c:v", "copy", "-tag:v", "hvc1",
    "-c:a", "aac", "-ac", "2", "-b:a", "160k", "-ar", "48000",
    "-f", "hls", "-hls_time", "6", "-hls_list_size", "0",
    "-hls_playlist_type", "event", "-hls_segment_type", "fmp4",
    "-hls_flags", "temp_file",
    "-hls_segment_filename", path.join(dir, "seg%05d.m4s"),
    playlist,
  ];
  hlog(`start ${contentId} audio=${audioIndex} token=${token}`);
  const proc = spawn(FFMPEG, args, { stdio: ["ignore", "ignore", "pipe"] });
  const session = { token, dir, playlist, proc, done: false, contentId, tsUrl: proxyUrl };
  let stderr = "";
  proc.stderr.on("data", (d) => {
    stderr = (stderr + d.toString()).slice(-4000);
  });
  proc.on("error", (e) => {
    session.done = true;
    hlog(`error token=${token}: ${e.message}`);
  });
  proc.on("exit", (code) => {
    session.done = true;
    hlog(`exit token=${token} code=${code}`);
    if (code !== 0) hlog(stderr.split("\n").slice(-6).join(" | "));
  });
  hls = session;
  return session;
};

const waitForPlaylist = (session, cb) => {
  const deadline = Date.now() + 15000;
  const tick = () => {
    if (!hls || hls.token !== session.token) return cb(new Error("preparación cancelada"));
    let txt = "";
    try { txt = fs.readFileSync(session.playlist, "utf8"); } catch {}
    const n = (txt.match(/#EXTINF:/g) || []).length;
    if (n >= 2) return cb(null);
    if (session.done) return cb(n > 0 ? null : new Error("FFmpeg no pudo preparar el vídeo"));
    if (Date.now() > deadline) return cb(n > 0 ? null : new Error("tiempo de preparación agotado"));
    setTimeout(tick, 250);
  };
  tick();
};

const hlsServer = http.createServer((req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${HLS_PORT}`);
  const m = u.pathname.match(/^\/hls\/([a-f0-9]+)\/(index\.m3u8|init\.mp4|seg\d+\.m4s)$/);
  if (req.method === "OPTIONS") {
    res.writeHead(204, { ...CORS, "Access-Control-Allow-Headers": "*" });
    return res.end();
  }
  if (!m || !hls || m[1] !== hls.token) {
    res.writeHead(404, CORS);
    return res.end();
  }
  const file = path.join(hls.dir, m[2]);
  if (m[2] === "index.m3u8") {
    let body = "";
    try { body = fs.readFileSync(file, "utf8"); } catch {}
    if (!body) {
      res.writeHead(404, { ...CORS, "Cache-Control": "no-store" });
      return res.end();
    }
    if (hls.done) {
      body = body.replace("#EXT-X-PLAYLIST-TYPE:EVENT", "#EXT-X-PLAYLIST-TYPE:VOD");
      if (!body.includes("#EXT-X-ENDLIST")) body += "#EXT-X-ENDLIST\n";
    }
    res.writeHead(200, {
      ...CORS,
      "Content-Type": "application/vnd.apple.mpegurl",
      "Content-Length": Buffer.byteLength(body),
      "Cache-Control": "no-store",
    });
    return res.end(req.method === "HEAD" ? undefined : body);
  }
  let stat;
  try { stat = fs.statSync(file); } catch {
    res.writeHead(404, CORS);
    return res.end();
  }
  let start = 0, end = stat.size - 1, status = 200;
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
  if (range) {
    if (range[1]) start = parseInt(range[1], 10);
    if (range[2]) end = parseInt(range[2], 10);
    if (!Number.isFinite(start) || start >= stat.size) {
      res.writeHead(416, { ...CORS, "Content-Range": `bytes */${stat.size}` });
      return res.end();
    }
    if (!Number.isFinite(end) || end >= stat.size) end = stat.size - 1;
    status = 206;
  }
  const headers = {
    ...CORS,
    "Content-Type": "video/mp4",
    "Content-Length": end - start + 1,
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=31536000, immutable",
  };
  if (status === 206) headers["Content-Range"] = `bytes ${start}-${end}/${stat.size}`;
  res.writeHead(status, headers);
  if (req.method === "HEAD") return res.end();
  fs.createReadStream(file, { start, end }).pipe(res);
});

try {
  fs.mkdirSync(HLS_ROOT, { recursive: true });
  for (const old of fs.readdirSync(HLS_ROOT)) {
    try { fs.rmSync(path.join(HLS_ROOT, old), { recursive: true, force: true }); } catch {}
  }
} catch {}
hlsServer.listen(HLS_PORT, "127.0.0.1", () => hlog(`hls server on ${HLS_PORT}`));
process.on("exit", stopSession);
process.on("SIGTERM", () => { stopSession(); process.exit(0); });
process.on("SIGINT", () => { stopSession(); process.exit(0); });

const json = (res, status, data) => {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json;charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "no-store",
  });
  res.end(body);
};

const server = http.createServer((req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "content-type",
    });
    res.end();
    return;
  }
  const done = (err, data) => (err ? json(res, 502, { returnValue: false, errorText: String(err.message || err), errorCode: err.portalCode || 1 }) : json(res, 200, { returnValue: true, ...data }));

  if (u.pathname === "/ping") return json(res, 200, { returnValue: true, port: PORT, proxy: proxy.port() });
  if (u.pathname === "/home") return magis.home(u.searchParams.get("root") || "movies", done);
  if (u.pathname === "/shelf") return magis.shelf(u.searchParams.get("columnId"), u.searchParams.get("pageNum"), done);
  if (u.pathname === "/search") return magis.search(u.searchParams.get("value") || "", u.searchParams.get("pageNum") || 1, done);
  if (u.pathname === "/detail") {
    return magis.detail(u.searchParams.get("contentId") || u.searchParams.get("id") || "", done);
  }
  const resolveVod = (contentId, seriesId, done) => {
    return magis.resolve(contentId, seriesId, (err, stream) => {
      if (err) return done(err);
      proxy.start((perr) => {
        if (perr) return done(perr);
        const isTs = (stream.mime === 'video/mp2t' || /\.ts(?:\?|$)/i.test(stream.url));
        const token = proxy.add(stream.url, stream.headers, stream.duration);
        if (isTs) {
          /* Safari/AVFoundation no reproduce HEVC dentro de MPEG-TS. Se
             remultiplexa a HLS fMP4 (hvc1) con FFmpeg local, en segundo plano,
             y se sirve mientras se genera. */
          const proxyUrl = proxy.baseUrl() + '/media/' + token + '/stream.ts';
          const reuse = hls && hls.contentId === contentId && fs.existsSync(hls.dir);
          const session = reuse ? hls : startHls(stream, proxyUrl, contentId);
          waitForPlaylist(session, (werr) => {
            if (werr) return done(werr);
            stream.proxyPath = `http://127.0.0.1:${HLS_PORT}/hls/${session.token}/index.m3u8`;
            stream.mime = 'application/vnd.apple.mpegurl';
            stream.isHls = true;
            done(null, stream);
          });
        } else {
          stream.proxyPath = proxy.baseUrl() + '/media/' + token + '/stream.mp4';
          done(null, stream);
        }
      });
    });
  };
  if (u.pathname === "/resolve" || u.pathname === "/resolveSmooth") {
    const contentId = u.searchParams.get("contentId") || u.searchParams.get("id") || "";
    const seriesId = u.searchParams.get("seriesContentId") || u.searchParams.get("series") || "";
    return resolveVod(contentId, seriesId, done);
  }
  if (u.pathname === "/liveCategories") {
    return magis.getLiveCategories((err, categories) => done(err, { categories }));
  }
  if (u.pathname === "/liveChannels") {
    return magis.getLiveChannels(u.searchParams.get("columnId") || null, (err, channels) => done(err, { channels }));
  }
  if (u.pathname === "/resolveLive") {
    const streamUrl = u.searchParams.get("streamUrl") || "";
    const channelCode = u.searchParams.get("channelCode") || "";
    // Igual que index.js: los canales "tvplus:" se resuelven por tvplus.js y se
    // sirven a través del proxy con IP fijada por DoH (no con el DNS del equipo).
    const tvCode = /^tvplus:/i.test(streamUrl)
      ? streamUrl.replace(/^tvplus:/i, "")
      : /^tvplus:/i.test(channelCode)
        ? channelCode.replace(/^tvplus:/i, "")
        : "";
    const serveLive = (stream) => {
      proxy.start((perr) => {
        if (perr) return done(perr);
        const host = String(stream.url || "").replace(/^https?:\/\//i, "").split("/")[0].split(":")[0];
        const is247 = /24[\s\/-]?7/i.test(String(stream.name || channelCode || ""));
        const startWithIp = (ip) => {
          const token = proxy.add(stream.url, stream.headers || {}, 0, ip, null, true, is247);
          done(null, {
            url: stream.url,
            headers: stream.headers || {},
            proxyPath: proxy.baseUrl() + "/media/" + token + "/stream.m3u8",
            isHls: true,
          });
        };
        if (!host) return startWithIp("");
        dnsx.resolve(host, (der, dr) => startWithIp((dr && dr.ips && dr.ips[0]) || ""));
      });
    };
    if (tvCode) {
      return tvplus.resolve(tvCode, (err, tvRes) => {
        if (err || !tvRes || !tvRes.url) {
          if (channelCode && !/^tvplus:/i.test(channelCode)) {
            return magis.resolveLive(channelCode, (e2, s2) => (e2 ? done(e2) : serveLive(s2)));
          }
          return done(err || new Error("Señal TvPlus no disponible: " + tvCode));
        }
        serveLive(tvRes);
      }, { force: u.searchParams.get("force") === "1" });
    }
    if (streamUrl) {
      // La URL directa del portal se deja tal cual en el arnés de escritorio
      // (Chrome no reproduce MPEG-TS a través del proxy, la TV sí).
      return done(null, { url: streamUrl, proxyPath: streamUrl, isHls: true });
    }
    return magis.resolveLive(channelCode, (err, stream) => (err ? done(err) : serveLive(stream)));
  }
  if (u.pathname === "/netdiag") {
    const hosts = (magis.constants.HOSTS || []).slice(0);
    dnsx.summary().forEach((entry) => {
      if (entry && entry.host && hosts.indexOf(entry.host) === -1) hosts.push(entry.host);
    });
    const screenW = Number(u.searchParams.get("screenW") || 0);
    const screenH = Number(u.searchParams.get("screenH") || 0);
    const screen = (screenW > 0 && screenH > 0)
      ? {
          w: screenW,
          h: screenH,
          scale: Number(u.searchParams.get("screenScale") || 0),
          panelW: Number(u.searchParams.get("panelW") || 0),
          panelH: Number(u.searchParams.get("panelH") || 0)
        }
      : null;
    // Mirrors the Luna route in index.js so the desktop harness exercises the
    // same layer probes (portal/session/live/VOD) and codec rows.
    const jsonParam = (name) => {
      try { return JSON.parse(u.searchParams.get(name) || "{}") || {}; } catch { return {}; }
    };
    const portalHost = (magis.constants.HOSTS || [])[0] || "";
    const sess = magis.session || {};
    const layerOpts = {
      portalUrl: portalHost ? `https://${portalHost}/api/portalCore/v8/active` : "",
      session: { userId: sess.userId || "", userToken: sess.userToken || "", ready: !!sess.ready },
      liveUrl: u.searchParams.get("liveUrl") || "",
      liveHeaders: jsonParam("liveHeaders"),
      vodUrl: u.searchParams.get("vodUrl") || "",
      vodHeaders: jsonParam("vodHeaders"),
    };
    return netdiag.run({ hosts, screen }, (err, report) => {
      if (err) return done(err);
      netdiag.runLayers(layerOpts, (lerr, layers) => {
        report.layers = layers || {};
        report.codec = {
          h264: u.searchParams.get("codecH264") || "",
          hevc: u.searchParams.get("codecHEVC") || "",
          hls: u.searchParams.get("codecHLS") || "",
        };
        done(null, report);
      });
    });
  }
  if (u.pathname === "/play") {
    const requested = (u.searchParams.get("player") || "").toLowerCase();
    const playerApp = requested === "vlc" || requested === "iina" || requested === "default"
      ? requested
      : (readPlayerApp() || "iina");
    if (playerApp === "default") return done(new Error("reproductor de la app (por defecto)"));
    const playerBin = playerApp === "vlc" ? VLC_BIN : IINA_CLI;
    if (!fs.existsSync(playerBin)) {
      return done(new Error(playerApp === "vlc" ? "VLC no está instalado" : "IINA no está instalado"));
    }
    const playerName = playerApp === "vlc" ? "VLC" : "IINA";
    const token = u.searchParams.get("token") || "";
    const src = u.searchParams.get("src") || "";
    const live = u.searchParams.get("live") === "1";
    const contentId = u.searchParams.get("contentId") || "";
    const seriesContentId = u.searchParams.get("seriesContentId") || "";
    const mute = u.searchParams.get("mute") === "1";
    const start = live ? 0 : Math.max(0, Math.floor(Number(u.searchParams.get("start")) || 0));
    const meta = {
      id: u.searchParams.get("id") || "",
      title: u.searchParams.get("title") || "",
      poster: u.searchParams.get("poster") || "",
      series: u.searchParams.get("series") === "1",
      episodeId: u.searchParams.get("episodeId") || "",
      episodeNumber: u.searchParams.get("episodeNumber") || "",
      duration: Math.max(0, Math.floor(Number(u.searchParams.get("duration")) || 0)),
    };
    const launch = (url, contentId) => {
      if (!meta.id && contentId) meta.id = String(contentId);
      quitPlayer();
      stopSession();
      try { fs.mkdirSync(RUN_DIR, { recursive: true }); } catch {}
      const state = live ? null : startPlay(meta);
      const playId = state ? state.playId : "";

      if (playerApp === "vlc") {
        return getFreePort((port) => {
          if (!port) return done(new Error("sin puerto libre para VLC"));
          const password = crypto.randomBytes(8).toString("hex");
          const proc = launchVlc(url, port, password, mute, live);
          lastPlayer = { app: "vlc", pid: proc.pid, proc, httpPort: port, finish: null };
          if (state) {
            const tracker = trackVlc(state, port, password, proc);
            lastPlayer.finish = tracker.finish;
          }
          hlog(`vlc start ${meta.id} play=${playId} live=${live ? 1 : 0} http=${port} url=${url}`);
          done(null, { playing: true, player: playerName, playId, live, url });
        });
      }

      const tag = playId || crypto.randomBytes(6).toString("hex");
      const socketPath = path.join(RUN_DIR, `iina-${tag}.sock`);
      try { fs.rmSync(socketPath, { force: true }); } catch {}
      lastPlayer = { app: "iina", socketPath, finish: null };
      launchIina(url, socketPath, mute, start, live);
      if (state) trackIina(state, socketPath);
      else watchIinaSocket(socketPath);
      hlog(`iina start ${meta.id} play=${playId} live=${live ? 1 : 0} url=${url}`);
      done(null, { playing: true, player: playerName, playId, live, url });
    };
    const asLocalMedia = (raw) => {
      let u2;
      try { u2 = new URL(raw); } catch { return null; }
      if (!/^https?:$/.test(u2.protocol)) return null;
      if (u2.hostname !== "127.0.0.1" && u2.hostname !== "localhost") return null;
      const ports = [String(PORT), String(HLS_PORT), String(proxy.port())];
      return ports.includes(u2.port) ? u2 : null;
    };
    const launchSrc = () => {
      const local = asLocalMedia(src);
      if (local) {
        const m = /^\/hls\/([a-f0-9]{12})\//.exec(local.pathname);
        if (m && hls && hls.token === m[1]) return launch(hls.tsUrl, hls.contentId);
        return launch(src, meta.id);
      }
      return proxy.start((perr) => {
        if (perr) return done(perr);
        const u2 = new URL(src);
        const suffix = /\.m3u8(?:$|[?#])/i.test(u2.pathname + u2.search)
          ? "stream.m3u8"
          : (/\.ts(?:$|[?#])/i.test(u2.pathname + u2.search) ? "stream.ts" : "stream.mp4");
        const mediaToken = proxy.add(src, {}, 0, "", null, live);
        launch(proxy.baseUrl() + "/media/" + mediaToken + "/" + suffix, meta.id);
      });
    };
    if (token) {
      if (!hls || hls.token !== token) return done(new Error("sesión de vídeo no encontrada"));
      return launch(hls.tsUrl, hls.contentId);
    }
    if (src) return launchSrc();
    if (!meta.id) return done(new Error("falta token, src o id"));
    return magis.resolve(contentId || meta.id, seriesContentId, (err, stream) => {
      if (err) return done(err);
      if (!meta.duration && stream.duration) meta.duration = Math.max(0, Math.floor(Number(stream.duration) || 0));
      proxy.start((perr) => {
        if (perr) return done(perr);
        const isTs = stream.mime === "video/mp2t" || /\.ts(?:\?|$)/i.test(stream.url);
        const suffix = isTs ? "stream.ts" : (/\.m3u8(?:\?|$)/i.test(stream.url) ? "stream.m3u8" : "stream.mp4");
        const mediaToken = proxy.add(stream.url, stream.headers, stream.duration);
        launch(proxy.baseUrl() + "/media/" + mediaToken + "/" + suffix, meta.id);
      });
    });
  }
  if (u.pathname === "/progress") {
    const playId = u.searchParams.get("playId") || "";
    if (playId) {
      const state = recentPlays.get(playId);
      if (!state) return done(new Error("reproducción no encontrada"));
      return done(null, {
        playId,
        running: !state.closed,
        closed: !!state.closed,
        position: Math.round(state.position || 0),
        duration: Math.round(state.duration || 0),
        entry: state.entry,
      });
    }
    const entries = Object.values(progressStore)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    return done(null, { entries });
  }
  if (u.pathname === "/players") {
    return done(null, {
      iina: fs.existsSync(IINA_CLI),
      vlc: fs.existsSync(VLC_BIN),
      default: readPlayerApp() || "iina",
      configured: fs.existsSync(PLAYER_CFG),
      paths: { iina: IINA_CLI, vlc: VLC_BIN },
    });
  }
  if (u.pathname === "/player") {
    const app = (u.searchParams.get("app") || "").toLowerCase();
    if (app === "vlc" || app === "iina" || app === "default") {
      writePlayerApp(app);
      return done(null, { app });
    }
    return done(null, { app: readPlayerApp() || "" });
  }
  json(res, 404, { returnValue: false, errorText: "not found" });
});

proxy.start((err, p) => {
  if (err) { console.error("proxy error", err); process.exit(1); }
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`dev service running on http://127.0.0.1:${PORT} (media proxy on ${p})`);
  });
});
