(() => {
  "use strict";
  const CFG = window.APP_CONFIG || {};
  const FOLDERS = {
    photos: { name: "Photos", cssVar: "--photos" },
    videos: { name: "Dancing Queen Videos Deevangini Rathore", cssVar: "--videos" },
  };
  const IMAGE_EXT = ["jpg", "jpeg", "jfif", "pjpeg", "png", "gif", "webp", "bmp", "heic", "heif", "avif", "svg", "tif", "tiff", "ico"];
  const VIDEO_EXT = ["mp4", "m4v", "mov", "qt", "webm", "mkv", "avi", "wmv", "asf", "3gp", "3g2", "mpeg", "mpg", "mpe", "m2v",
    "mts", "m2ts", "ts", "mod", "tod", "vob", "flv", "f4v", "ogv", "mxf", "divx", "rm", "rmvb", "hevc", "h264", "h265", "dv"];
  const MIME_BY_EXT = {
    mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", qt: "video/quicktime", webm: "video/webm", mkv: "video/x-matroska",
    avi: "video/x-msvideo", wmv: "video/x-ms-wmv", "3gp": "video/3gpp", "3g2": "video/3gpp2", mpeg: "video/mpeg", mpg: "video/mpeg",
    mts: "video/mp2t", m2ts: "video/mp2t", ts: "video/mp2t", flv: "video/x-flv", ogv: "video/ogg",
    jpg: "image/jpeg", jpeg: "image/jpeg", jfif: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp",
    bmp: "image/bmp", heic: "image/heic", heif: "image/heif", avif: "image/avif", svg: "image/svg+xml", tif: "image/tiff", tiff: "image/tiff",
  };
  const ACTION_LABEL = { open: "Opened folder", upload: "Uploaded", view: "Viewed", play: "Played", delete: "Deleted" };
  const PLAY_COLORS = ["--pink", "--blue", "--orange"];
  const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const PARALLEL_BLOCKS = 3;

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const root = document.documentElement;

  let user = null;
  let files = [];      // from Azure
  let activity = [];   // from Azure
  let currentView = "overview";
  let range = "day";
  let activityChart = null, shareChart = null, playChart = null;
  let playRange = "date";
  let viewerItem = null;
  let viewerReport = null; // sends the open video's playback report if it hasn't been sent yet

  // ---------- helpers ----------
  const cssVar = (n) => getComputedStyle(root).getPropertyValue(n).trim();
  const fmtSize = (b) => {
    if (!b) return "0 B";
    const u = ["B", "KB", "MB", "GB", "TB"]; let i = 0;
    while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
    return `${b.toFixed(b < 10 && i ? 1 : 0)} ${u[i]}`;
  };
  const fmtDate = (ts) => new Date(ts).toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" });
  const fmtTime = (ts) => new Date(ts).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  const fmtMonth = (ts) => new Date(ts).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const extOf = (name) => (name.includes(".") ? name.split(".").pop().toLowerCase() : "");
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let toastTimer;
  function toast(msg, ms = 3500) {
    const t = $("#toast"); t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), ms);
  }

  // ---------- server API ----------
  async function api(path, { method = "GET", body } = {}) {
    const res = await fetch(path, {
      method, credentials: "same-origin",
      headers: { "X-Requested-With": "dq-dashboard", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && path !== "/api/me") { toast("Your session ended. Please sign in again."); setTimeout(() => location.reload(), 1500); }
    if (!res.ok) throw Object.assign(new Error(data.error || `Server error ${res.status}`), { status: res.status });
    return data;
  }

  // ---------- theme (day / night) ----------
  function applyTheme(theme) {
    root.dataset.theme = theme;
    localStorage.setItem("dq-theme", theme);
    $$("[data-theme-set]").forEach((b) => b.classList.toggle("active", b.dataset.themeSet === theme));
    if (user) renderCharts();
  }
  $$("[data-theme-set]").forEach((b) => b.addEventListener("click", () => applyTheme(b.dataset.themeSet)));
  applyTheme(localStorage.getItem("dq-theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));

  // ---------- Google login ----------
  function showLogin(message) {
    $("#appView").hidden = true;
    $("#loginView").hidden = false;
    if (message) { $("#setupNote").innerHTML = esc(message); $("#setupNote").hidden = false; }
    const init = () => {
      google.accounts.id.initialize({ client_id: CFG.GOOGLE_CLIENT_ID, callback: onGoogleCredential, auto_select: false });
      google.accounts.id.renderButton($("#gBtn"), { theme: root.dataset.theme === "dark" ? "filled_black" : "outline", size: "large", shape: "pill", text: "signin_with" });
    };
    if (window.google?.accounts?.id) init();
    else {
      const s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client"; s.async = true; s.onload = init;
      s.onerror = () => toast("Could not load Google Sign-In. Check your internet connection.");
      document.head.appendChild(s);
    }
  }

  async function onGoogleCredential(resp) {
    try {
      user = await api("/api/login", { method: "POST", body: { credential: resp.credential } });
      $("#setupNote").hidden = true;
      enterApp();
    } catch (e) {
      $("#setupNote").innerHTML = `<strong>Sign-in refused.</strong> ${esc(e.message)}`;
      $("#setupNote").hidden = false;
    }
  }

  $("#logoutBtn").addEventListener("click", async () => {
    if (window.google?.accounts?.id) google.accounts.id.disableAutoSelect();
    await api("/api/logout", { method: "POST" }).catch(() => {});
    location.reload();
  });

  // ---------- data ----------
  async function loadData() {
    [files, activity] = await Promise.all([api("/api/files"), api("/api/activity")]);
  }
  async function logAccess(folder, action, file = "") {
    try { activity.push(await api("/api/activity", { method: "POST", body: { folder, action, file } })); markLive(); }
    catch (e) { console.warn("Could not record activity", e); }
  }

  // ---------- live updates ----------
  // The graphs re-read the activity log every 20 s (and when you return to the tab), so plays from
  // this tab, other tabs or other devices show up without signing in again.
  function markLive() {
    const b = $("#liveBadge");
    if (b) { b.textContent = `● Live · updated ${fmtTime(Date.now())}`; b.classList.remove("stale"); }
  }
  let liveBusy = false;
  async function liveRefresh() {
    if (liveBusy || !user || document.hidden || $("#appView").hidden) return;
    liveBusy = true;
    try {
      const fresh = await api("/api/activity");
      const last = (a) => (a.length ? `${a.length}|${a[a.length - 1].ts}` : "0");
      if (last(fresh) !== last(activity)) { activity = fresh; refreshStats(); }
      markLive();
    } catch { const b = $("#liveBadge"); if (b) { b.textContent = "● Offline · retrying"; b.classList.add("stale"); } }
    finally { liveBusy = false; }
  }
  setInterval(liveRefresh, 20000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) liveRefresh(); });

  // ---------- dashboard ----------
  async function enterApp() {
    $("#loginView").hidden = true;
    $("#appView").hidden = false;
    $("#userName").textContent = user.name;
    $("#userEmail").textContent = user.email;
    const pic = $("#userPic");
    if (user.picture) { pic.src = user.picture; pic.referrerPolicy = "no-referrer"; } else pic.removeAttribute("src");
    try { await loadData(); markLive(); } catch (e) { toast(`Could not load your files: ${e.message}`, 8000); }
    await showView("overview", false);
    checkBrowserFiles();
  }

  async function showView(view, log = true) {
    currentView = view;
    $$(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
    $("#view-overview").hidden = view !== "overview";
    $("#view-folder").hidden = view === "overview";
    $("#pageSub").textContent = view === "overview" ? "Overview" : `Folder: ${FOLDERS[view].name}`;
    if (view !== "overview") {
      if (log) await logAccess(view, "open");
      renderFolder(view);
    }
    refreshStats();
  }

  $$(".nav-item").forEach((b) => b.addEventListener("click", () => showView(b.dataset.view)));
  $$("[data-open]").forEach((b) => b.addEventListener("click", () => showView(b.dataset.open)));

  function refreshStats() {
    for (const key of Object.keys(FOLDERS)) {
      const list = files.filter((f) => f.folder === key);
      $(`#count-${key}`).textContent = list.length;
      $(`#navCount-${key}`).textContent = list.length;
      $(`#unit-${key}`).textContent = list.length === 1 ? "file" : "files";
      $(`#size-${key}`).textContent = fmtSize(list.reduce((s, f) => s + f.size, 0));
      const lastOpen = activity.filter((a) => a.folder === key && a.action === "open").pop();
      $(`#last-${key}`).textContent = lastOpen ? `Last opened ${fmtDate(lastOpen.ts)}, ${fmtTime(lastOpen.ts)}` : "Never opened";
      const lastPlay = key === "videos" && activity.filter((a) => a.folder === key && a.action === "play").pop();
      if (lastPlay) $(`#last-${key}`).textContent += ` · Last played: ${lastPlay.file} (${fmtDate(lastPlay.ts)}, ${fmtTime(lastPlay.ts)})`;
    }
    renderLog();
    renderCharts();
    const total = files.reduce((s, f) => s + f.size, 0);
    $("#storageBar").style.width = total ? "100%" : "0";
    $("#storageText").textContent = `${fmtSize(total)} in ${files.length} file${files.length === 1 ? "" : "s"}, stored in Azure (Belgium Central)`;
  }

  // ---------- access log ----------
  function renderLog() {
    const filter = $("#logFilter").value;
    const rows = activity.filter((a) => FOLDERS[a.folder] && (filter === "all" || a.folder === filter)).slice(-200).reverse();
    $("#logBody").innerHTML = rows.length
      ? rows.map((a) => `<tr>
          <td><span class="dot" style="background:${cssVar(FOLDERS[a.folder].cssVar)}"></span>${FOLDERS[a.folder].name}</td>
          <td>${ACTION_LABEL[a.action] || esc(a.action)}</td>
          <td class="file" title="${esc(a.file)}">${esc(a.file || "—")}</td>
          <td>${fmtDate(a.ts)}</td><td>${fmtTime(a.ts)}</td><td>${fmtMonth(a.ts)}</td></tr>`).join("")
      : `<tr><td colspan="6" class="muted">No activity yet. Open a folder or upload files to start tracking.</td></tr>`;
  }
  $("#logFilter").addEventListener("change", () => renderLog());

  // ---------- charts ----------
  $$("#rangeSeg button").forEach((b) => b.addEventListener("click", () => {
    range = b.dataset.range;
    $$("#rangeSeg button").forEach((x) => x.classList.toggle("active", x === b));
    renderCharts();
  }));

  function buckets(access) {
    const now = new Date();
    let labels = [], keyOf;
    if (range === "day") {
      for (let i = 13; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        labels.push({ key: d.toDateString(), label: d.toLocaleDateString(undefined, { day: "2-digit", month: "short" }) });
      }
      keyOf = (ts) => new Date(ts).toDateString();
    } else if (range === "month") {
      for (let i = 11; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        labels.push({ key: `${d.getFullYear()}-${d.getMonth()}`, label: d.toLocaleDateString(undefined, { month: "short", year: "2-digit" }) });
      }
      keyOf = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${d.getMonth()}`; };
    } else {
      for (let h = 0; h < 24; h++) labels.push({ key: String(h), label: `${String(h).padStart(2, "0")}:00` });
      keyOf = (ts) => String(new Date(ts).getHours());
    }
    const idx = Object.fromEntries(labels.map((l, i) => [l.key, i]));
    const data = Object.fromEntries(Object.keys(FOLDERS).map((k) => [k, new Array(labels.length).fill(0)]));
    for (const a of access) {
      const i = idx[keyOf(a.ts)];
      if (i !== undefined && data[a.folder]) data[a.folder][i]++;
    }
    return { labels: labels.map((l) => l.label), data };
  }

  function renderCharts() {
    if (!window.Chart || $("#view-overview").hidden) return;
    const access = activity;
    const text = cssVar("--muted"), grid = cssVar("--grid"), surface = cssVar("--surface");
    const { labels, data } = buckets(access);
    $("#chartHint").textContent = {
      day: "How many times each folder was opened, viewed, played or uploaded to — per day, last 14 days.",
      hour: "Activity by time of day (all time) — shows which hours you use each folder most.",
      month: "Activity per month, last 12 months.",
    }[range];

    const datasets = Object.entries(FOLDERS).map(([k, f]) => ({
      label: f.name, data: data[k], backgroundColor: cssVar(f.cssVar), borderRadius: 4, maxBarThickness: 28,
    }));
    activityChart?.destroy();
    activityChart = new Chart($("#activityChart"), {
      type: "bar",
      data: { labels, datasets },
      options: {
        maintainAspectRatio: false, animation: { duration: 250 },
        plugins: { legend: { labels: { color: text } }, tooltip: { mode: "index", intersect: false } },
        scales: {
          x: { stacked: true, ticks: { color: text }, grid: { display: false } },
          y: { stacked: true, beginAtZero: true, ticks: { color: text, precision: 0 }, grid: { color: grid } },
        },
      },
    });

    const totals = Object.keys(FOLDERS).map((k) => access.filter((a) => a.folder === k).length);
    shareChart?.destroy();
    shareChart = new Chart($("#shareChart"), {
      type: "doughnut",
      data: {
        labels: Object.values(FOLDERS).map((f) => f.name),
        datasets: [{ data: totals, backgroundColor: Object.values(FOLDERS).map((f) => cssVar(f.cssVar)), borderColor: surface, borderWidth: 3 }],
      },
      options: {
        maintainAspectRatio: false, cutout: "62%",
        plugins: { legend: { position: "bottom", labels: { color: text } }, title: { display: true, text: "Total access by folder", color: text } },
      },
    });

    renderPlayChart(access);
  }

  // ---------- most played videos (dotted chart) ----------
  $$("#playSeg button").forEach((b) => b.addEventListener("click", () => {
    playRange = b.dataset.prange;
    $$("#playSeg button").forEach((x) => x.classList.toggle("active", x === b));
    renderCharts();
  }));

  function renderPlayChart(access) {
    const text = cssVar("--muted"), grid = cssVar("--grid"), surface = cssVar("--surface");
    const plays = access.filter((a) => a.folder === "videos" && a.action === "play");
    const totals = {};
    plays.forEach((p) => (totals[p.file] = (totals[p.file] || 0) + 1));
    const top = Object.entries(totals).sort((a, b) => b[1] - a[1]).slice(0, 3);

    let labels, keyOf, keys;
    if (playRange === "date") {
      const now = new Date();
      const days = [...Array(14)].map((_, i) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - 13 + i));
      keys = days.map((d) => d.toDateString());
      labels = days.map((d) => d.toLocaleDateString(undefined, { day: "2-digit", month: "short" }));
      keyOf = (ts) => new Date(ts).toDateString();
    } else {
      keys = WEEKDAYS.map((_, i) => String(i));
      labels = WEEKDAYS;
      keyOf = (ts) => String((new Date(ts).getDay() + 6) % 7);
    }
    const idx = Object.fromEntries(keys.map((k, i) => [k, i]));

    const datasets = top.map(([name], n) => {
      const color = cssVar(PLAY_COLORS[n]);
      const data = new Array(labels.length).fill(0);
      plays.filter((p) => p.file === name).forEach((p) => { const i = idx[keyOf(p.ts)]; if (i !== undefined) data[i]++; });
      return {
        label: name, data, borderColor: color, backgroundColor: color,
        borderDash: [2, 6], borderWidth: 3, borderCapStyle: "round", cubicInterpolationMode: "monotone", fill: false,
        pointRadius: (c) => (c.raw ? 7 : 3), pointHoverRadius: 10, pointBorderColor: surface, pointBorderWidth: 2,
      };
    });

    $("#playHint").textContent = top.length
      ? (playRange === "date"
        ? "Plays per day for your 3 most played videos (last 14 days). Pink = #1, Blue = #2, Orange = #3."
        : "Plays by day of the week (all time) for your 3 most played videos. Pink = #1, Blue = #2, Orange = #3.")
      : "No videos played yet. Open Dancing Queen Videos Deevangini Rathore and play a video to see it here.";

    $("#playRank").innerHTML = top.length
      ? top.map(([name, count], n) => `<li><span class="pos" style="background:${cssVar(PLAY_COLORS[n])}">${n + 1}</span>
          <div><div class="nm" title="${esc(name)}">${esc(name)}</div><div class="ct">${count} play${count === 1 ? "" : "s"} in total</div></div></li>`).join("")
      : "";

    playChart?.destroy();
    playChart = new Chart($("#playChart"), {
      type: "line",
      data: { labels, datasets },
      options: {
        maintainAspectRatio: false, animation: { duration: 250 },
        interaction: { mode: "index", intersect: false },
        plugins: { legend: { labels: { color: text, usePointStyle: true } } },
        scales: {
          x: { ticks: { color: text }, grid: { color: grid, borderDash: [3, 4] } },
          y: { beginAtZero: true, title: { display: true, text: "Plays", color: text }, ticks: { color: text, precision: 0 }, grid: { color: grid, borderDash: [3, 4] } },
        },
      },
    });
  }

  // ---------- video thumbnails ----------
  // Browsers allow only ~6 connections to one address, so the folder must NOT contain a live <video> per file
  // (with dozens of videos the one you open never gets a connection). Tiles show small JPEG thumbnails instead.
  function captureFrame(src, { crossOrigin = false, timeoutMs = 25000 } = {}) {
    return new Promise((resolve, reject) => {
      const v = document.createElement("video");
      let done = false;
      const finish = (err, blob) => {
        if (done) return; done = true; clearTimeout(timer);
        v.removeAttribute("src"); v.load(); // release the connection
        err ? reject(err) : resolve(blob);
      };
      const timer = setTimeout(() => finish(new Error("timeout")), timeoutMs);
      v.muted = true; v.preload = "auto"; v.playsInline = true;
      if (crossOrigin) v.crossOrigin = "anonymous";
      v.addEventListener("loadedmetadata", () => { v.currentTime = Math.min(2, (v.duration || 10) * 0.1); });
      v.addEventListener("seeked", () => {
        try {
          const w = 480, h = Math.round((v.videoHeight / v.videoWidth) * w) || 270;
          const c = document.createElement("canvas"); c.width = w; c.height = h;
          c.getContext("2d").drawImage(v, 0, 0, w, h);
          c.toBlob((b) => (b ? finish(null, b) : finish(new Error("no frame"))), "image/jpeg", 0.75);
        } catch (e) { finish(e); }
      });
      v.addEventListener("error", () => finish(new Error("cannot decode")));
      thumbJob.cancel = () => finish(new Error("cancelled"));
      v.src = src;
    });
  }
  async function saveThumb(fileId, jpeg) {
    const { uploadUrl } = await api("/api/thumbs", { method: "POST", body: { id: fileId } });
    const res = await fetch(uploadUrl, { method: "PUT", body: jpeg, headers: { "x-ms-blob-type": "BlockBlob", "Content-Type": "image/jpeg" } });
    if (!res.ok) throw new Error(`thumbnail upload HTTP ${res.status}`);
  }
  function setTileThumb(fileId, url) {
    const tile = document.querySelector(`.tile[data-id="${CSS.escape(fileId)}"]`);
    if (tile) tile.querySelector(".thumb").outerHTML = `<img class="thumb" src="${esc(url)}" alt="">`;
  }

  // Background job: make thumbnails for videos that don't have one yet, one at a time.
  const thumbJob = { running: false, paused: false, failed: new Set(), cancel: null };
  async function runThumbJob() {
    if (thumbJob.running) return;
    thumbJob.running = true;
    try {
      while (true) {
        if (thumbJob.paused || document.hidden) { await sleep(1000); continue; }
        const f = files.find((x) => x.folder === "videos" && !x.thumbUrl && !thumbJob.failed.has(x.id));
        if (!f) break;
        try {
          const jpeg = await captureFrame(f.url, { crossOrigin: true });
          await saveThumb(f.id, jpeg);
          f.thumbUrl = URL.createObjectURL(jpeg);
          setTileThumb(f.id, f.thumbUrl);
        } catch (e) {
          if (e.message === "cancelled") continue; // a video was opened; retry this one later
          thumbJob.failed.add(f.id);
        }
      }
    } finally { thumbJob.running = false; }
  }

  // ---------- folder grid ----------
  function renderFolder(key) {
    $("#folderTitle").textContent = `📁 ${FOLDERS[key].name}`;
    $("#folderTitle").style.color = cssVar(FOLDERS[key].cssVar);
    const list = files.filter((f) => f.folder === key).sort((a, b) => b.addedAt - a.addedAt);
    $("#emptyMsg").hidden = list.length > 0;
    const grid = $("#grid"); grid.innerHTML = "";
    for (const f of list) {
      const tile = document.createElement("button");
      tile.className = "tile"; tile.dataset.id = f.id;
      tile.title = `${f.name} · ${fmtSize(f.size)} · added ${fmtDate(f.addedAt)}`;
      tile.innerHTML = key === "photos"
        ? `<img src="${esc(f.url)}" alt="" loading="lazy"><div class="cap">${esc(f.name)}</div>`
        : `${f.thumbUrl ? `<img class="thumb" src="${esc(f.thumbUrl)}" alt="" loading="lazy">` : `<div class="thumb thumb-wait">🎬</div>`}
           <div class="play">▶</div><div class="cap">${esc(f.name)}</div>`;
      tile.addEventListener("click", () => openViewer(f));
      grid.appendChild(tile);
    }
    if (key === "videos") runThumbJob();
  }

  async function openViewer(f) {
    viewerItem = f;
    thumbJob.paused = true; thumbJob.cancel?.(); // give the opened video every connection
    $("#viewerName").textContent = `${f.name} (${fmtSize(f.size)})`;
    $("#viewerBody").innerHTML = f.folder === "photos"
      ? `<img src="${esc(f.url)}" alt="">`
      : `<video src="${esc(f.url)}" controls playsinline preload="auto"></video><div class="viewer-status small muted" id="viewerStatus">Loading video…</div>`;
    $("#viewer").showModal();
    const video = $("#viewerBody video");
    if (video) {
      video.muted = false; video.volume = 1;
      const status = (t) => { const s = $("#viewerStatus"); if (s) { s.textContent = t; s.hidden = !t; } };
      const opened = performance.now();
      let blocked = "", reported = false, startedAt = 0;
      const report = (outcome) => { // one playback report per viewing, for troubleshooting
        if (reported) return; reported = true;
        const v = video, q = v.getVideoPlaybackQuality?.();
        api("/api/diag", { method: "POST", body: {
          outcome, file: f.name, size: f.size, type: f.type, blocked,
          startMs: startedAt ? Math.round(startedAt - opened) : -1, secs: Math.round(performance.now() - opened) / 1000,
          t: +v.currentTime.toFixed(1), dur: +(v.duration || 0).toFixed(1), paused: v.paused, muted: v.muted, vol: v.volume,
          ready: v.readyState, net: v.networkState, err: v.error ? `${v.error.code} ${v.error.message || ""}` : "",
          w: v.videoWidth, h: v.videoHeight, buf: v.buffered.length ? +v.buffered.end(v.buffered.length - 1).toFixed(1) : 0,
          aud: v.webkitAudioDecodedByteCount ?? -1, vid: v.webkitVideoDecodedByteCount ?? -1,
          dropped: q?.droppedVideoFrames ?? -1, frames: q?.totalVideoFrames ?? -1,
          ua: navigator.userAgent, conn: navigator.connection?.effectiveType || "",
        } }).catch(() => {});
      };
      video.addEventListener("playing", () => { status(""); hideTapToPlay(); if (!startedAt) startedAt = performance.now(); });
      video.addEventListener("waiting", () => status("Loading video…"));
      video.addEventListener("timeupdate", () => { if (video.currentTime > 6) report("ok"); });

      // The browser may refuse to start a video with sound by itself: then show a big button to start it.
      const tap = document.createElement("button");
      tap.className = "tap-to-play"; tap.hidden = true; tap.textContent = "▶  Tap to play with sound";
      $("#viewerBody").appendChild(tap);
      function hideTapToPlay() { tap.hidden = true; }
      tap.addEventListener("click", () => {
        video.muted = false; video.volume = 1;
        video.play().then(hideTapToPlay).catch((e) => { blocked += ` tap:${e.name}`; status(`Your browser blocked playback (${e.name}). Use "Open in new tab" below.`); showFallback(); });
      });
      video.play().catch((e) => { blocked = e.name; if (e.name === "NotAllowedError") { status(""); tap.hidden = false; } });

      // If nothing has played after 8 seconds, offer the browser's own player or a download.
      function showFallback() {
        if ($("#viewerBody .fallback")) return;
        const box = document.createElement("div");
        box.className = "fallback small";
        box.innerHTML = `<span>Video not starting?</span>
          <a class="btn" href="${esc(f.url)}" target="_blank" rel="noopener">↗ Open in new tab</a>
          <a class="btn" href="${esc(f.downloadUrl)}">⬇ Download</a>`;
        $("#viewerBody").appendChild(box);
      }
      setTimeout(() => {
        if (viewerItem !== f || !video.isConnected) return;
        if (!startedAt) { showFallback(); report(tap.hidden ? "stuck" : "blocked"); }
      }, 8000);
      setTimeout(() => { if (video.isConnected && !reported) report(startedAt ? "slow" : (tap.hidden ? "stuck" : "blocked")); }, 20000);
      // Count a play only once the video has really run for 1 second (not when it stays stuck at 0:00);
      // one play per viewing, and a replay after the video ends counts again.
      let counted = false;
      video.addEventListener("timeupdate", async () => {
        if (counted || video.currentTime < 1) return;
        counted = true;
        await logAccess(f.folder, "play", f.name);
        refreshStats();
      });
      video.addEventListener("ended", () => (counted = false));
      // Some formats (.avi, .mts, .flv, .wmv…) are stored fine but browsers can't play them.
      video.addEventListener("error", () => {
        report("error");
        const ext = extOf(f.name).toUpperCase();
        const common = ["MP4", "M4V", "MOV", "WEBM", "OGV", "OGG"].includes(ext);
        $("#viewerBody").innerHTML = `<div class="unplayable">
          <p><b>${common ? "This video couldn't be played in this page." : `This video is saved, but your browser can't play the "${esc(ext)}" format.`}</b></p>
          <p class="muted small">${common ? "Try your browser's own player, or download it." : "Download it and open it in a video player such as VLC, or convert it to MP4 and upload that."}</p>
          ${common ? `<a class="btn primary" href="${esc(f.url)}" target="_blank" rel="noopener">↗ Open in new tab</a> ` : ""}
          <a class="btn${common ? "" : " primary"}" href="${esc(f.downloadUrl)}">⬇ Download ${esc(f.name)}</a></div>`;
      });
      viewerReport = () => report(startedAt ? "closed" : "closed-before-start");
    }
    await logAccess(f.folder, "view", f.name);
    refreshStats();
  }
  // Stop the video and free its connection; then let the thumbnail job continue.
  function releaseViewer() {
    const v = $("#viewerBody video");
    if (viewerReport) { try { viewerReport(); } catch {} viewerReport = null; }
    if (v) { v.pause(); v.removeAttribute("src"); v.load(); }
    $("#viewerBody").innerHTML = "";
    thumbJob.paused = false;
    if (currentView === "videos") runThumbJob();
  }
  const closeViewer = () => { releaseViewer(); if ($("#viewer").open) $("#viewer").close(); };
  $("#viewerClose").addEventListener("click", closeViewer);
  $("#viewer").addEventListener("close", releaseViewer);
  $("#viewerDelete").addEventListener("click", async () => {
    const f = viewerItem;
    if (!f || !confirm(`Delete "${f.name}"? You can ask for it to be restored from Azure within 7 days.`)) return;
    try {
      await api(`/api/files/${f.id.split("/").map(encodeURIComponent).join("/")}`, { method: "DELETE" });
      closeViewer();
      await loadData();
      renderFolder(f.folder);
      refreshStats();
      toast("File deleted.");
    } catch (e) { toast(`Could not delete: ${e.message}`, 6000); }
  });

  // ---------- browse & upload ----------
  const fileInput = $("#fileInput");
  fileInput.accept = ["image/*", "video/*", ...IMAGE_EXT.map((e) => "." + e), ...VIDEO_EXT.map((e) => "." + e)].join(",");
  const browse = () => { fileInput.value = ""; fileInput.click(); };
  $("#browseBtn").addEventListener("click", browse);
  $("#dropBrowse").addEventListener("click", browse);
  $("#folderBrowse").addEventListener("click", browse);
  fileInput.addEventListener("change", () => handleFiles([...fileInput.files]));

  const dz = $("#dropZone");
  ["dragenter", "dragover"].forEach((e) => document.addEventListener(e, (ev) => { if (user) { ev.preventDefault(); dz.classList.add("over"); } }));
  ["dragleave", "drop"].forEach((e) => document.addEventListener(e, (ev) => { ev.preventDefault(); if (e === "drop" || !ev.relatedTarget) dz.classList.remove("over"); }));
  document.addEventListener("drop", (ev) => { if (user && ev.dataTransfer?.files?.length) handleFiles([...ev.dataTransfer.files]); });

  function folderFor(file) {
    // The file extension decides first: Windows often reports wrong types (e.g. .ts as a text file, .MTS as a 3D model).
    const ext = extOf(file.name);
    if (VIDEO_EXT.includes(ext)) return "videos";
    if (IMAGE_EXT.includes(ext)) return "photos";
    if (file.type.startsWith("video/")) return "videos";
    if (file.type.startsWith("image/")) return "photos";
    return null;
  }

  function explainError(err) {
    const name = err?.name || "";
    if (name === "NotReadableError" || name === "NotFoundError")
      return "The file couldn't be read. If it's in OneDrive / Google Drive, right-click it → \"Always keep on this device\", then upload again.";
    if (name === "TypeError" && /fetch|network/i.test(err.message)) return "Network problem while uploading. Check your internet connection and try again.";
    return err?.message || name || "Unknown error.";
  }

  // Upload one file straight to Azure Blob Storage in 8 MB pieces, several at a time, retrying failed pieces.
  async function uploadToAzure(file, folder, onProgress) {
    const start = await api("/api/uploads", { method: "POST", body: { folder, name: file.name, size: file.size } });
    const blockSize = start.blockSize;
    const count = Math.ceil(file.size / blockSize);
    const blockIds = [...Array(count)].map((_, i) => btoa(String(i).padStart(6, "0")));
    let done = 0, next = 0;
    async function putBlock(i) {
      const chunk = file.slice(i * blockSize, Math.min(file.size, (i + 1) * blockSize));
      for (let attempt = 1; ; attempt++) {
        try {
          const res = await fetch(`${start.uploadUrl}&comp=block&blockid=${encodeURIComponent(blockIds[i])}`, { method: "PUT", body: chunk });
          if (!res.ok) throw new Error(`Azure refused the upload (HTTP ${res.status}).`);
          return;
        } catch (e) {
          if (attempt >= 4) throw e;
          await sleep(1000 * attempt * attempt);
        }
      }
    }
    async function worker() {
      while (next < count) {
        const i = next++;
        await putBlock(i);
        done += Math.min(blockSize, file.size - i * blockSize);
        onProgress(done / file.size);
      }
    }
    await Promise.all([...Array(Math.min(PARALLEL_BLOCKS, count))].map(worker));
    const type = file.type && file.type !== "application/octet-stream" && !/^(text|model)\//.test(file.type)
      ? file.type : (MIME_BY_EXT[extOf(file.name)] || "application/octet-stream");
    await api("/api/uploads/complete", {
      method: "POST",
      body: { blobId: start.blobId, blockIds, name: file.name, type, folder, sig: `${file.name}|${file.size}|${file.lastModified}` },
    });
    return start.blobId;
  }

  let uploading = false;
  async function handleFiles(list, { onSaved } = {}) {
    if (!list.length) return [];
    if (uploading) { toast("Please wait — the current upload is still running."); return []; }
    uploading = true;
    thumbJob.paused = true; thumbJob.cancel?.(); // keep connections free for the upload
    const existing = new Set(files.map((f) => f.sig).filter(Boolean));
    const results = [];
    const totalBytes = list.reduce((s, f) => s + f.size, 0) || 1;
    let bytesBefore = 0;
    $("#progress").hidden = false;
    $("#uploadReport").hidden = true;
    const showProgress = (i, f, frac) => {
      $("#progressText").textContent = `Uploading ${i + 1} of ${list.length} to Azure: ${f.name} — ${Math.round(frac * 100)}% of ${fmtSize(f.size)}`;
      $("#progressFill").style.width = `${((bytesBefore + frac * f.size) / totalBytes) * 100}%`;
    };
    const onLeave = (e) => { e.preventDefault(); e.returnValue = ""; };
    addEventListener("beforeunload", onLeave);

    try {
      for (let i = 0; i < list.length; i++) {
        const f = list[i];
        showProgress(i, f, 0);
        const folder = folderFor(f);
        const sig = `${f.name}|${f.size}|${f.lastModified}`;
        if (!folder) results.push({ file: f, status: "skipped", reason: "Not a photo or video format." });
        else if (existing.has(sig)) results.push({ file: f, status: "dup", folder });
        else if (f.size === 0) results.push({ file: f, status: "failed", folder, reason: "The file is empty (0 bytes)." });
        else {
          try {
            const blobId = await uploadToAzure(f, folder, (frac) => showProgress(i, f, frac));
            existing.add(sig);
            if (folder === "videos") { // thumbnail from the local copy: no extra download needed
              const local = URL.createObjectURL(f);
              try { await saveThumb(blobId, await captureFrame(local, { timeoutMs: 15000 })); } catch {}
              URL.revokeObjectURL(local);
            }
            results.push({ file: f, status: "added", folder });
          } catch (err) {
            console.error("Upload failed:", f.name, err);
            results.push({ file: f, status: "failed", folder, reason: explainError(err) });
          }
        }
        if (onSaved && (results.at(-1).status === "added" || results.at(-1).status === "dup")) await onSaved(f);
        bytesBefore += f.size;
      }
    } finally {
      uploading = false;
      thumbJob.paused = false;
      removeEventListener("beforeunload", onLeave);
      $("#progressFill").style.width = "100%";
      setTimeout(() => ($("#progress").hidden = true), 900);
    }

    const count = (s, folder) => results.filter((r) => r.status === s && (!folder || r.folder === folder)).length;
    const parts = [];
    const ap = count("added", "photos"), av = count("added", "videos");
    if (ap) parts.push(`${ap} photo${ap > 1 ? "s" : ""} → Photos`);
    if (av) parts.push(`${av} video${av > 1 ? "s" : ""} → ${FOLDERS.videos.name}`);
    if (count("dup")) parts.push(`${count("dup")} already uploaded`);
    if (count("skipped")) parts.push(`${count("skipped")} skipped`);
    if (count("failed")) parts.push(`${count("failed")} failed`);
    toast(parts.length ? `Synced to Azure: ${parts.join(" · ")}` : "Nothing uploaded.", 6000);
    showReport(results);

    try { await loadData(); } catch {}
    if (currentView !== "overview") renderFolder(currentView);
    refreshStats();
    return results;
  }

  // Per-file report that stays on screen, so it's clear which files did or didn't upload and why.
  function showReport(results) {
    const icon = { added: "✅", dup: "↩️", skipped: "⏭️", failed: "❌" };
    const text = (r) => ({
      added: `Saved to ${FOLDERS[r.folder].name} in Azure`,
      dup: `Already in ${FOLDERS[r.folder].name}`,
      skipped: r.reason,
      failed: r.reason,
    }[r.status]);
    const order = { failed: 0, skipped: 1, dup: 2, added: 3 };
    const rows = [...results].sort((a, b) => order[a.status] - order[b.status]);
    const ok = results.filter((r) => r.status === "added").length;
    $("#uploadReport").innerHTML = `
      <div class="report-head"><b>Upload result: ${ok} of ${results.length} saved</b>
        <button type="button" class="btn ghost small" id="reportClose">Hide</button></div>
      <ul>${rows.map((r) => `<li class="r-${r.status}">${icon[r.status]} <span class="r-name" title="${esc(r.file.name)}">${esc(r.file.name)}</span>
        <span class="muted small">${fmtSize(r.file.size)}</span> — <span class="small">${esc(text(r))}</span></li>`).join("")}</ul>`;
    $("#uploadReport").hidden = false;
    $("#reportClose").addEventListener("click", () => ($("#uploadReport").hidden = true));
  }

  // ---------- move files saved by the old version (inside this browser) up to Azure ----------
  function openOldDB() {
    return new Promise((res) => {
      const r = indexedDB.open("dq-dashboard");
      r.onupgradeneeded = () => { r.transaction.abort(); res(null); }; // no old data here
      r.onsuccess = () => res(r.result.objectStoreNames.contains("files") ? r.result : (r.result.close(), null));
      r.onerror = () => res(null);
    });
  }
  async function checkBrowserFiles() {
    const db = await openOldDB();
    if (!db) return;
    const local = await new Promise((res) => {
      const q = db.transaction("files").objectStore("files").getAll();
      q.onsuccess = () => res(q.result.filter((f) => f.owner === user.email));
      q.onerror = () => res([]);
    });
    if (!local.length) { db.close(); return; }
    const size = local.reduce((s, f) => s + f.size, 0);
    const banner = $("#migrateBanner");
    banner.innerHTML = `<div class="report-head"><b>📦 ${local.length} file${local.length > 1 ? "s" : ""} (${fmtSize(size)}) are saved only in this browser.</b>
      <button type="button" class="btn primary small" id="migrateBtn">Upload them to Azure</button></div>
      <div class="small muted">They were added with the earlier version of the dashboard. Upload them so they're safe and show up on every device.</div>`;
    banner.hidden = false;
    $("#migrateBtn").addEventListener("click", async () => {
      banner.hidden = true;
      const asFiles = local.map((f) => new File([f.blob], f.name, { type: f.type, lastModified: Number(f.sig?.split("|")[2]) || Date.now() }));
      const byFile = new Map(asFiles.map((file, i) => [file, local[i]]));
      await handleFiles(asFiles, {
        onSaved: (file) => new Promise((res) => {
          const tx = db.transaction("files", "readwrite");
          tx.objectStore("files").delete(byFile.get(file).id);
          tx.oncomplete = tx.onerror = tx.onabort = () => res();
        }),
      });
      checkBrowserFiles();
    });
  }

  // ---------- boot ----------
  (async () => {
    try { user = await api("/api/me"); enterApp(); }
    catch { showLogin(); }
  })();
})();
