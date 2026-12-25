/* Handoff a IINA + sincronización del historial.
   Pulsa I durante la reproducción para abrir el título en IINA (mpv), que lee
   el TS directo del proxy local. Al cerrar IINA, su posición final se guarda
   en el historial de la web (misma forma que usa app.js). */
(() => {
  const SERVICE = (() => {
    try {
      const s = new URL(location.href).searchParams.get("service");
      return (s || "http://127.0.0.1:8910").replace(/\/+$/, "");
    } catch (e) {
      return "http://127.0.0.1:8910";
    }
  })();

  const SYNC_KEY = "xuper_iina_synced_v1";
  const readSeen = () => {
    try { return JSON.parse(localStorage.getItem(SYNC_KEY) || "{}") || {}; } catch (e) { return {}; }
  };
  const markSeen = (entry) => {
    try {
      const seen = readSeen();
      seen[entry.id] = Math.max(Number(seen[entry.id]) || 0, Number(entry.updatedAt) || 0);
      localStorage.setItem(SYNC_KEY, JSON.stringify(seen));
    } catch (e) {}
  };

  let toastEl = null;
  let toastTimer = null;
  const toast = (text, ms) => {
    if (!document.body) return;
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.id = "iina-handoff-toast";
      toastEl.style.cssText =
        "position:fixed;right:26px;bottom:26px;z-index:2147483000;" +
        "background:rgba(8,10,14,.86);color:#fff;border:1px solid rgba(255,255,255,.16);" +
        "border-radius:10px;padding:10px 14px;font:500 15px/1.35 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;" +
        "box-shadow:0 8px 24px rgba(0,0,0,.35);pointer-events:none;opacity:0;transition:opacity .18s ease;max-width:440px";
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = text;
    toastEl.style.opacity = "1";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.style.opacity = "0"; }, ms || 2600);
  };

  const video = () => document.getElementById("player-video") || document.querySelector("video");

  /* --- Selección de reproductor externo (IINA / VLC) --- */
  const PLAYER_KEY = "xuper_player_app_v1";
  let playersInfo = { iina: true, vlc: false, default: "iina", configured: false };
  let pickerEl = null;
  let pickerLoading = false;

  const readPlayer = () => {
    try {
      const v = localStorage.getItem(PLAYER_KEY);
      return v === "vlc" || v === "iina" || v === "default" ? v : "";
    } catch (e) { return ""; }
  };
  const playerApp = () => readPlayer() || playersInfo.default || "iina";
  const playerLabel = () => (playerApp() === "vlc" ? "VLC" : playerApp() === "default" ? "App" : "IINA");

  const loadPlayers = () => fetch(SERVICE + "/players")
    .then((r) => r.json())
    .then((j) => {
      if (j && (j.iina !== undefined || j.vlc !== undefined)) {
        playersInfo = {
          iina: !!j.iina,
          vlc: !!j.vlc,
          default: j.default === "vlc" || j.default === "default" ? j.default : "iina",
          configured: !!j.configured,
        };
      }
      return playersInfo;
    })
    .catch(() => playersInfo);

  let gearEl = null;
  const updateGear = () => {
    if (!gearEl) {
      gearEl = document.createElement("button");
      gearEl.id = "xuper-player-gear";
      gearEl.type = "button";
      gearEl.title = "Cambiar reproductor (IINA / VLC)";
      gearEl.style.cssText =
        "position:fixed;right:18px;bottom:16px;z-index:2147482999;" +
        "background:rgba(8,10,14,.82);color:#fff;border:1px solid rgba(255,255,255,.18);" +
        "border-radius:999px;padding:8px 12px;font:600 12px/1 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;" +
        "cursor:pointer;opacity:.62;transition:opacity .15s ease;letter-spacing:.2px";
      gearEl.addEventListener("mouseenter", () => { gearEl.style.opacity = "1"; });
      gearEl.addEventListener("mouseleave", () => { gearEl.style.opacity = ".62"; });
      gearEl.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        openPicker();
      });
      document.body.appendChild(gearEl);
    }
    gearEl.textContent = "⚙ " + playerLabel();
  };

  const closePicker = () => {
    if (!pickerEl) return;
    try { pickerEl.remove(); } catch (e) {}
    pickerEl = null;
    window.removeEventListener("keydown", pickerKey, true);
  };

  const pickerKey = (ev) => {
    if (!pickerEl || ev.key === "Tab") return;
    ev.stopImmediatePropagation();
    if (ev.key === "Escape") {
      ev.preventDefault();
      closePicker();
      return;
    }
    if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") {
      const cards = Array.from(pickerEl.querySelectorAll(".xpp-card:not(.is-missing)"));
      if (!cards.length) return;
      ev.preventDefault();
      const idx = cards.indexOf(document.activeElement);
      const next = ev.key === "ArrowRight"
        ? (idx + 1 + cards.length) % cards.length
        : (idx - 1 + cards.length) % cards.length;
      cards[next].focus();
      return;
    }
    if (ev.key === "Enter") {
      ev.preventDefault();
      const active = document.activeElement;
      if (active && active.classList.contains("xpp-card")) active.click();
      else if (active && active.classList.contains("xpp-close")) closePicker();
    }
  };

  const renderPicker = () => {
    if (pickerEl) return;
    const selected = playerApp();
    const overlay = document.createElement("div");
    overlay.id = "xuper-player-picker";
    overlay.className = "xpp-overlay";
    overlay.style.cssText =
      "position:fixed;inset:0;z-index:2147483001;display:flex;align-items:center;justify-content:center;" +
      "background:rgba(3,6,12,.80);backdrop-filter:blur(6px);" +
      "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#fff";
    overlay.innerHTML =
      '<div class="xpp-box" style="width:min(900px,94vw);background:#0d1117;border:1px solid rgba(255,255,255,.14);' +
      'border-radius:18px;padding:28px 30px;box-shadow:0 24px 80px rgba(0,0,0,.55)">' +
      '<div style="font-size:26px;font-weight:750;letter-spacing:-.3px">¿Con qué reproductor quieres ver?</div>' +
      '<div style="color:#9aa4b2;font-size:14px;margin:6px 0 22px">Se aplica al siguiente Play. Puedes cambiarlo cuando quieras con el botón ⚙.</div>' +
      '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:14px">' +
      '<button type="button" class="xpp-card" data-app="iina" style="background:#151b24;border:2px solid rgba(255,255,255,.10);' +
      'border-radius:14px;padding:16px;text-align:left;color:#fff;cursor:pointer">' +
      '<div style="font-size:20px;font-weight:750">IINA</div>' +
      '<div style="color:#9aa4b2;font-size:12px;margin-top:4px">mpv · recomendado</div>' +
      '<div class="xpp-badge" style="margin-top:10px;font-size:12px;color:#ffb020"></div></button>' +
      '<button type="button" class="xpp-card" data-app="vlc" style="background:#151b24;border:2px solid rgba(255,255,255,.10);' +
      'border-radius:14px;padding:16px;text-align:left;color:#fff;cursor:pointer">' +
      '<div style="font-size:20px;font-weight:750">VLC</div>' +
      '<div style="color:#9aa4b2;font-size:12px;margin-top:4px">VLC media player</div>' +
      '<div class="xpp-badge" style="margin-top:10px;font-size:12px;color:#ffb020"></div></button>' +
      '<button type="button" class="xpp-card" data-app="default" style="background:#151b24;border:2px solid rgba(255,255,255,.10);' +
      'border-radius:14px;padding:16px;text-align:left;color:#fff;cursor:pointer">' +
      '<div style="font-size:20px;font-weight:750">Por defecto</div>' +
      '<div style="color:#9aa4b2;font-size:12px;margin-top:4px">Reproductor de la app</div>' +
      '<div class="xpp-badge" style="margin-top:10px;font-size:12px;color:#ffb020"></div></button>' +
      '</div>' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:18px;margin-top:18px">' +
      '<div class="xpp-note" style="color:#9aa4b2;font-size:12px;line-height:1.4"></div>' +
      '<button type="button" class="xpp-close" style="background:transparent;color:#c7d0dc;border:1px solid rgba(255,255,255,.18);' +
      'border-radius:9px;padding:8px 14px;font-size:13px;font-weight:600;font-family:inherit;cursor:pointer">Cerrar</button>' +
      '</div></div>';
    document.body.appendChild(overlay);
    pickerEl = overlay;

    const cards = Array.from(overlay.querySelectorAll(".xpp-card"));
    const note = overlay.querySelector(".xpp-note");
    for (const card of cards) {
      const app = card.getAttribute("data-app");
      const installed = app === "default" ? true : app === "vlc" ? playersInfo.vlc : playersInfo.iina;
      const badge = card.querySelector(".xpp-badge");
      if (!installed) {
        card.classList.add("is-missing");
        card.style.opacity = ".55";
        card.style.cursor = "not-allowed";
        if (badge) badge.textContent = "No instalado";
      } else if (app === selected) {
        card.classList.add("is-selected");
        card.style.borderColor = "#4da3ff";
        card.style.boxShadow = "0 0 0 1px rgba(77,163,255,.35), 0 10px 30px rgba(77,163,255,.10)";
        if (badge) badge.textContent = "Actual";
      }
      card.addEventListener("click", () => {
        if (!installed) {
          note.textContent = app === "vlc"
            ? "VLC no está instalado. En macOS: brew install --cask vlc"
            : "IINA no está instalado. En macOS: brew install --cask iina";
          return;
        }
        setPlayer(app);
      });
    }

    const missing = [];
    if (!playersInfo.iina) missing.push("IINA");
    if (!playersInfo.vlc) missing.push("VLC");
    note.textContent = missing.length
      ? "No instalado: " + missing.join(", ") + ". En macOS: brew install --cask iina vlc"
      : "El cambio se aplica al siguiente Play.";

    overlay.addEventListener("mousedown", (ev) => {
      if (ev.target === overlay) closePicker();
    });
    const closeBtn = overlay.querySelector(".xpp-close");
    if (closeBtn) closeBtn.addEventListener("click", closePicker);
    window.addEventListener("keydown", pickerKey, true);

    const preferred = overlay.querySelector('.xpp-card[data-app="' + selected + '"]:not(.is-missing)');
    const fallback = overlay.querySelector(".xpp-card:not(.is-missing)");
    (preferred || fallback || closeBtn || overlay).focus();
  };

  const openPicker = () => {
    if (pickerEl || pickerLoading) return;
    pickerLoading = true;
    loadPlayers().then(() => {
      pickerLoading = false;
      if (!pickerEl) renderPicker();
    }).catch(() => {
      pickerLoading = false;
      if (!pickerEl) renderPicker();
    });
  };

  const setPlayer = (app) => {
    if (app !== "vlc" && app !== "iina" && app !== "default") return;
    try { localStorage.setItem(PLAYER_KEY, app); } catch (e) {}
    playersInfo.default = app;
    if (window.XuperIina) window.XuperIina.enabled = app !== "default";
    fetch(SERVICE + "/player?app=" + app).catch(() => {});
    updateGear();
    closePicker();
    toast("Reproductor: " + (app === "vlc" ? "VLC" : app === "default" ? "App (por defecto)" : "IINA"), 2600);
  };

  window.XuperPlayer = { get: playerApp, label: playerLabel, open: openPicker, set: setPlayer };

  const hlsToken = (src) => {
    const m = /\/hls\/([a-f0-9]{12})\//.exec(String(src || ""));
    return m ? m[1] : "";
  };
  const clock = (n) => {
    n = Math.max(0, Math.round(Number(n) || 0));
    const h = Math.floor(n / 3600);
    const m = Math.floor((n % 3600) / 60);
    const s = n % 60;
    return h
      ? h + ":" + String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0")
      : m + ":" + String(s).padStart(2, "0");
  };
  const durationSeconds = (v) => {
    if (typeof v === "number" && isFinite(v)) return Math.max(0, Math.floor(v));
    const s = String(v || "").trim();
    if (/^\d+(\.\d+)?$/.test(s)) return Math.max(0, Math.floor(Number(s)));
    const m = /^(\d+):(\d{2})(?::(\d{2}))?$/.exec(s);
    if (!m) return 0;
    return m[3]
      ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
      : Number(m[1]) * 60 + Number(m[2]);
  };

  /* Fusiona una entrada del reproductor externo con el historial nativo.
     El marcador evita reinsertar una entrada que el usuario ya borró. */
  const commit = (entry) => {
    if (!entry || !entry.id) return false;
    if (!window.XuperHistory || typeof window.XuperHistory.commit !== "function") return false;
    const seen = readSeen();
    if (Number(entry.updatedAt) > 0 && Number(seen[entry.id] || 0) >= Number(entry.updatedAt)) {
      return false;
    }
    const ok = !!window.XuperHistory.commit(entry);
    markSeen(entry);
    return ok;
  };

  /* Las películas del portal a veces traen un "episodio" sintético; no son
     series. Solo tratamos como serie lo que tiene temporadas o varios caps. */
  const isSeriesItem = (it) => !!it && (
    it.type === "series" || it.type === "tv" ||
    (Array.isArray(it.seasons) && it.seasons.length > 0) ||
    (Array.isArray(it.episodes) && it.episodes.length > 1)
  );

  /* Posición guardada en el historial de la web para ese título/capítulo. */
  const savedFor = (id, ep) => {
    if (!id) return 0;
    try {
      const prof = JSON.parse(localStorage.getItem("xuper_local_profile_v1") || "{}") || {};
      const hist = Array.isArray(prof.history) ? prof.history : [];
      let h = null;
      for (const x of hist) {
        if (String(x.id) === String(id)) { h = x; break; }
      }
      if (!h) return 0;
      const pos = Math.floor(Number(h.position) || 0);
      if (pos <= 3) return 0;
      if (ep && ep.id) {
        const sameId = h.episodeId && String(h.episodeId) === String(ep.id);
        const sameNum = !h.episodeId && h.episodeNumber != null && ep.number != null &&
          String(h.episodeNumber) === String(ep.number);
        if (!sameId && !sameNum) return 0;
      }
      const dur = Math.floor(Number(h.duration) || 0);
      if (dur > 60 && pos >= dur - 25) return 0;
      return pos;
    } catch (e) {
      return 0;
    }
  };

  const mergePending = () => {
    fetch(SERVICE + "/progress")
      .then((r) => r.json())
      .then((j) => {
        if (!j || !j.returnValue || !Array.isArray(j.entries)) return;
        for (const entry of j.entries) commit(entry);
      })
      .catch(() => {});
  };

  const pollPlay = (playId) => {
    let misses = 0;
    const tick = () => {
      fetch(SERVICE + "/progress?playId=" + encodeURIComponent(playId))
        .then((r) => r.json())
        .then((j) => {
          if (!j || !j.returnValue) return;
          if (j.running) {
            misses = 0;
            setTimeout(tick, 4000);
            return;
          }
          if (j.entry) {
            const ok = commit(j.entry);
            toast(ok ? "Guardado en historial · " + clock(j.entry.position) : playerLabel() + " cerrado");
          } else {
            toast(playerLabel() + " cerrado");
          }
        })
        .catch(() => {
          if (++misses <= 3) setTimeout(tick, 4000);
        });
    };
    setTimeout(tick, 3000);
  };

  const onKeyDown = (ev) => {
    try {
      if (pickerEl) return;
      if (ev.defaultPrevented) return;
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (String(ev.key).toLowerCase() !== "i") return;
      const target = ev.target;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (playerApp() === "default") {
        toast("Reproductor de la app (por defecto): usa Play", 4000);
        return;
      }

      const X = window.X || {};
      const live = X.playerMode === "live";
      const v = video();
      /* getAttribute primero: en un <video> sin src, la propiedad .src
         devuelve la URL de la página. */
      const rawSrc = v ? String(v.getAttribute("src") || v.currentSrc || "") : "";
      const src = /^https?:/i.test(rawSrc) && !/\/index\.html(?:[?#]|$)/i.test(rawSrc) ? rawSrc : "";

      let item = X.playerItem || null;
      let ep = X.playerEpisode || null;
      let detail = null;

      if (!src) {
        if (live) {
          toast(playerLabel() + ": inicia el canal primero", 5000);
          return;
        }
        detail = X.screen === "detail" ? (X.detail || null) : null;
        if (detail && detail.id) {
          item = detail;
          ep = X.detailEpisode || (Array.isArray(detail.episodes) && detail.episodes.length ? detail.episodes[0] : null);
        } else if (X.screen === "player" && X.playerItem && X.playerItem.id) {
          /* Reproductor detenido (tras el handoff o al volver): relanza. */
          item = X.playerItem;
          ep = X.playerEpisode || null;
          detail = null;
        } else {
          toast(playerLabel() + ": abre la ficha de un título o inicia la reproducción", 5000);
          return;
        }
      }

      const seriesItem = isSeriesItem(item);
      if (!seriesItem) ep = null;

      ev.preventDefault();
      ev.stopImmediatePropagation();

      const q = new URLSearchParams();
      q.set("player", playerApp());
      if (live) q.set("live", "1");
      if (src) {
        const token = hlsToken(src);
        if (token) q.set("token", token);
        else q.set("src", src);
      }

      if (item) {
        if (item.id) q.set("id", item.id);
        if (item.title || item.name) q.set("title", item.title || item.name);
        if (item.poster || item.cover) q.set("poster", item.poster || item.cover);
        if (seriesItem) q.set("series", "1");
      }
      if (ep) {
        /* En series el id del historial es el de la serie; el episodio va
           aparte para que el servidor resuelva el capítulo correcto. */
        if (ep.id && item && item.id && String(ep.id) !== String(item.id)) {
          q.set("contentId", ep.id);
          q.set("seriesContentId", (detail && detail.seasonId) || item.seasonId || item.id);
        }
        if (ep.id) q.set("episodeId", ep.id);
        if (ep.number != null && ep.number !== "") q.set("episodeNumber", ep.number);
        else if (ep.seriesNumber != null && ep.seriesNumber !== "") q.set("episodeNumber", ep.seriesNumber);
      }

      if (!q.get("id") && !q.get("src") && !q.get("token")) {
        toast(playerLabel() + ": no se pudo identificar el título", 5000);
        return;
      }

      if (!live) {
        const dur = Math.floor(Number(v.duration) || 0) ||
          durationSeconds((ep && ep.duration) || (item && item.duration) || 0);
        if (dur > 60) q.set("duration", dur);
      }

      /* El reproductor externo arranca donde va Safari o donde se quedó el
         historial. En vivo no se manda: el directo no se reanuda. */
      if (!live && item) {
        let pos = src ? Math.floor(Number(v.currentTime) || 0) : 0;
        if (pos <= 3) pos = savedFor(item.id, ep);
        if (pos > 3) q.set("start", pos);
      }

      if (src) {
        /* Desengancha el <video> antes de que /play mate el remux: así la app
           no reacciona al 404 de la playlist intentando resolver otra vez. */
        try {
          v.pause();
          v.removeAttribute("src");
          v.load();
        } catch (e) {}
      }

      toast(live ? "Abriendo el directo en " + playerLabel() + "…" : "Abriendo en " + playerLabel() + "…", 4000);
      fetch(SERVICE + "/play?" + q.toString())
        .then((r) => r.json())
        .then((j) => {
          if (!j || !j.returnValue) {
            const msg = (j && j.errorText) || "no se pudo abrir";
            toast(playerLabel() + ": " + msg, 5000);
            if (/no está instalado/i.test(msg)) openPicker();
            return;
          }
          toast(live ? "Directo en " + playerLabel() : "Reproduciendo en " + playerLabel(), 2200);
          if (j.playId) pollPlay(j.playId);
        })
        .catch((e) => {
          toast(playerLabel() + ": " + e.message, 5000);
          if (/no está instalado/i.test(e.message)) openPicker();
        });
    } catch (err) {
      toast(playerLabel() + ": " + (err && err.message ? err.message : err), 6000);
    }
  };
  /* window en captura: llega antes que cualquier manejador de la app. */
  window.addEventListener("keydown", onKeyDown, true);

  /* Señal de vida: al cargar un vídeo (VOD o directo), recuerda que I existe. */
  document.addEventListener("loadedmetadata", (ev) => {
    if (playerApp() === "default") return;
    const v = ev.target;
    if (!v || v.tagName !== "VIDEO" || v.id !== "player-video") return;
    const src = String(v.getAttribute("src") || v.currentSrc || "");
    if (/^https?:/i.test(src) && !/\/index\.html(?:[?#]|$)/i.test(src)) {
      toast("Pulsa I para abrir en " + playerLabel(), 3200);
    }
  }, true);

  /* Puente para que el botón Reproducir de la app abra IINA por defecto. */
  const playFromApp = (item, episode, mode) => {
    try {
      if (playerApp() === "default") return false;
      if (mode === "live") {
        const ch = item;
        if (!ch) return false;
        const code = ch.channelCode || "";
        const stream = ch.streamUrl || "";
        const rq = new URLSearchParams();
        if (/^https?:\/\//i.test(stream)) rq.set("streamUrl", stream);
        else if (code) rq.set("channelCode", code);
        else if (/^tvplus:/i.test(stream)) rq.set("channelCode", stream);
        else return false;
        toast("Conectando con el directo…", 6000);
        fetch(SERVICE + "/resolveLive?" + rq.toString())
          .then((r) => r.json())
          .then((j) => {
            if (!j || !j.returnValue) throw new Error((j && j.errorText) || "sin señal");
            const src = j.proxyPath || j.url;
            if (!src) throw new Error("sin señal");
            const q = new URLSearchParams({
              src,
              live: "1",
              id: code || "live",
              title: ch.name || "Directo",
              player: playerApp(),
            });
            if (ch.logo) q.set("poster", ch.logo);
            return fetch(SERVICE + "/play?" + q.toString());
          })
          .then((r) => r.json())
          .then((j) => {
            if (!j || !j.returnValue) throw new Error((j && j.errorText) || "no se pudo abrir");
            toast("Directo en " + playerLabel(), 2200);
          })
          .catch((e) => {
            toast(playerLabel() + ": " + e.message, 5000);
            if (/no está instalado/i.test(e.message)) openPicker();
          });
        return true;
      }

      if (!item || (!item.id && !item.streamUrl)) return false;
      const isSeries = isSeriesItem(item);
      const ep = isSeries
        ? (episode || (Array.isArray(item.episodes) && item.episodes.length ? item.episodes[0] : null))
        : null;
      const q = new URLSearchParams();
      if (item.id) q.set("id", item.id);
      else if (item.streamUrl) q.set("src", item.streamUrl);
      if (item.title || item.name) q.set("title", item.title || item.name);
      if (item.poster || item.cover) q.set("poster", item.poster || item.cover);
      if (isSeries) q.set("series", "1");
      if (ep && ep.id && String(ep.id) !== String(item.id)) {
        q.set("contentId", ep.id);
        q.set("seriesContentId", item.seasonId || item.id);
      }
      if (ep) {
        if (ep.id) q.set("episodeId", ep.id);
        const num = ep.number != null ? ep.number : ep.seriesNumber;
        if (num != null && num !== "") q.set("episodeNumber", num);
      }
      const dur = durationSeconds((ep && ep.duration) || item.duration || 0);
      if (dur > 60) q.set("duration", dur);
      const pos = (!isSeries || ep) ? savedFor(item.id, ep) : 0;
      if (pos > 3) q.set("start", pos);
      q.set("player", playerApp());
      toast("Abriendo en " + playerLabel() + "…", 5000);
      fetch(SERVICE + "/play?" + q.toString())
        .then((r) => r.json())
        .then((j) => {
          if (!j || !j.returnValue) throw new Error((j && j.errorText) || "no se pudo abrir");
          toast("Reproduciendo en " + playerLabel(), 2200);
          if (j.playId) pollPlay(j.playId);
        })
        .catch((e) => {
          toast(playerLabel() + ": " + e.message, 5000);
          if (/no está instalado/i.test(e.message)) openPicker();
        });
      return true;
    } catch (e) {
      toast(playerLabel() + ": " + (e && e.message ? e.message : e), 5000);
      return true;
    }
  };
  window.XuperIina = { playFromApp, enabled: readPlayer() !== "default" };

  const boot = () => {
    mergePending();
    updateGear();
    loadPlayers().then(() => {
      updateGear();
      if (window.XuperIina) window.XuperIina.enabled = playerApp() !== "default";
      /* Primer arranque: elegir reproductor. Si ya hay preferencia o el
         servidor tiene configuración guardada, no molesta. */
      if (!readPlayer() && !playersInfo.configured) setTimeout(() => openPicker(), 1200);
    });
    /* Al volver a primer plano, recupera posiciones que el reproductor guardó
       mientras la pestaña estaba en segundo plano o cerrada. */
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") mergePending();
    });
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
