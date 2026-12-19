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
  const ACTION_LABEL = { open: "Opened folder", upload: "Uploaded", view: "Viewed", play: "Played", delete: "Deleted" };
  const PLAY_COLORS = ["--pink", "--blue", "--orange"];
  const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const root = document.documentElement;

  let db = null;
  let user = null;
  let currentView = "overview";
  let range = "day";
  let activityChart = null;
  let shareChart = null;
  let playChart = null;
  let playRange = "date";
  let objectUrls = [];
  let viewerItem = null;

  // ---------- helpers ----------
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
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

  let toastTimer;
  function toast(msg, ms = 3500) {
    const t = $("#toast"); t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), ms);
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

  // ---------- IndexedDB ----------
  function openDB() {
    return new Promise((res, rej) => {
      const r = indexedDB.open("dq-dashboard", 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore("files", { keyPath: "id" }).createIndex("owner", "owner");
        d.createObjectStore("access", { keyPath: "id", autoIncrement: true }).createIndex("owner", "owner");
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  const P = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const store = (name, mode = "readonly") => db.transaction(name, mode).objectStore(name);
  // Resolves only once the data is really written (the transaction committed), not just queued.
  const putCommitted = (name, value) => new Promise((res, rej) => {
    const tx = db.transaction(name, "readwrite");
    tx.objectStore(name).put(value);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error || new Error("Saving was cancelled by the browser"));
  });
  const getAll = (name) => P(store(name).index("owner").getAll(user.email));

  async function logAccess(folder, action, file = "") {
    await P(store("access", "readwrite").add({ owner: user.email, folder, action, file, ts: Date.now() }));
  }

  // ---------- Google login ----------
  function decodeJwt(token) {
    const b64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const json = decodeURIComponent(atob(b64).split("").map((c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0")).join(""));
    return JSON.parse(json);
  }

  function showLogin() {
    $("#appView").hidden = true;
    $("#loginView").hidden = false;
    if (CFG.GOOGLE_CLIENT_ID) {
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
    } else {
      $("#setupNote").hidden = false;
      $("#previewBtn").hidden = !CFG.ALLOW_LOCAL_PREVIEW;
    }
  }

  function onGoogleCredential(resp) {
    const p = decodeJwt(resp.credential);
    startSession({ name: p.name, email: p.email, picture: p.picture, provider: "google" });
  }

  $("#previewBtn").addEventListener("click", () =>
    startSession({ name: "Local preview", email: "local-preview", picture: "", provider: "local" }));

  function startSession(u) {
    user = { ...u, exp: Date.now() + 7 * 24 * 3600 * 1000 };
    localStorage.setItem("dq-user", JSON.stringify(user));
    enterApp();
  }

  $("#logoutBtn").addEventListener("click", () => {
    if (window.google?.accounts?.id) google.accounts.id.disableAutoSelect();
    localStorage.removeItem("dq-user");
    user = null;
    location.reload();
  });

  // ---------- dashboard ----------
  async function enterApp() {
    $("#loginView").hidden = true;
    $("#appView").hidden = false;
    $("#userName").textContent = user.name;
    $("#userEmail").textContent = user.provider === "google" ? user.email : "Not signed in with Google";
    const pic = $("#userPic");
    if (user.picture) { pic.src = user.picture; pic.referrerPolicy = "no-referrer"; } else pic.removeAttribute("src");
    if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
    await showView("overview", false);
  }

  async function showView(view, log = true) {
    currentView = view;
    $$(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
    $("#view-overview").hidden = view !== "overview";
    $("#view-folder").hidden = view === "overview";
    $("#pageSub").textContent = view === "overview" ? "Overview" : `Folder: ${FOLDERS[view].name}`;
    if (view !== "overview") {
      if (log) await logAccess(view, "open");
      await renderFolder(view);
    }
    await refreshStats();
  }

  $$(".nav-item").forEach((b) => b.addEventListener("click", () => showView(b.dataset.view)));
  $$("[data-open]").forEach((b) => b.addEventListener("click", () => showView(b.dataset.open)));

  async function refreshStats() {
    const [files, access] = await Promise.all([getAll("files"), getAll("access")]);
    for (const key of Object.keys(FOLDERS)) {
      const list = files.filter((f) => f.folder === key);
      $(`#count-${key}`).textContent = list.length;
      $(`#navCount-${key}`).textContent = list.length;
      $(`#unit-${key}`).textContent = list.length === 1 ? "file" : "files";
      $(`#size-${key}`).textContent = fmtSize(list.reduce((s, f) => s + f.size, 0));
      const lastOpen = access.filter((a) => a.folder === key && a.action === "open").pop();
      $(`#last-${key}`).textContent = lastOpen ? `Last opened ${fmtDate(lastOpen.ts)}, ${fmtTime(lastOpen.ts)}` : "Never opened";
    }
    renderLog(access);
    renderCharts(access);
    if (navigator.storage?.estimate) {
      const { usage = 0, quota = 0 } = await navigator.storage.estimate();
      $("#storageBar").style.width = quota ? `${Math.min(100, (usage / quota) * 100)}%` : "0";
      $("#storageText").textContent = `${fmtSize(usage)} of ${fmtSize(quota)} available to this browser`;
    }
  }

  // ---------- access log ----------
  let lastAccess = [];
  function renderLog(access = lastAccess) {
    lastAccess = access;
    const filter = $("#logFilter").value;
    const rows = access.filter((a) => filter === "all" || a.folder === filter).slice(-200).reverse();
    $("#logBody").innerHTML = rows.length
      ? rows.map((a) => `<tr>
          <td><span class="dot" style="background:${cssVar(FOLDERS[a.folder].cssVar)}"></span>${FOLDERS[a.folder].name}</td>
          <td>${ACTION_LABEL[a.action] || a.action}</td>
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

  function renderCharts(access = lastAccess) {
    if (!window.Chart || $("#view-overview").hidden) return;
    lastAccess = access;
    const text = cssVar("--muted"), grid = cssVar("--grid"), surface = cssVar("--surface");
    const { labels, data } = buckets(access);
    $("#chartHint").textContent = {
      day: "How many times each folder was opened, viewed or uploaded to — per day, last 14 days.",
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

  // ---------- folder grid ----------
  async function renderFolder(key) {
    objectUrls.forEach(URL.revokeObjectURL); objectUrls = [];
    $("#folderTitle").textContent = `📁 ${FOLDERS[key].name}`;
    $("#folderTitle").style.color = cssVar(FOLDERS[key].cssVar);
    const files = (await getAll("files")).filter((f) => f.folder === key).sort((a, b) => b.addedAt - a.addedAt);
    $("#emptyMsg").hidden = files.length > 0;
    const grid = $("#grid"); grid.innerHTML = "";
    for (const f of files) {
      const url = URL.createObjectURL(f.blob); objectUrls.push(url);
      const tile = document.createElement("button");
      tile.className = "tile"; tile.title = `${f.name} · ${fmtSize(f.size)} · added ${fmtDate(f.addedAt)}`;
      tile.innerHTML = key === "photos"
        ? `<img src="${url}" alt="" loading="lazy"><div class="cap">${esc(f.name)}</div>`
        : `<video src="${url}#t=0.5" preload="metadata" muted></video><div class="play">▶</div><div class="cap">${esc(f.name)}</div>`;
      tile.addEventListener("click", () => openViewer(f, url));
      grid.appendChild(tile);
    }
  }

  async function openViewer(f, url) {
    viewerItem = f;
    $("#viewerName").textContent = `${f.name} (${fmtSize(f.size)})`;
    $("#viewerBody").innerHTML = f.folder === "photos" ? `<img src="${url}" alt="">` : `<video src="${url}" controls autoplay></video>`;
    $("#viewer").showModal();
    const video = $("#viewerBody video");
    if (video) {
      // count one play per viewing; a replay after the video ends counts again
      let counted = false;
      video.addEventListener("play", async () => {
        if (counted) return;
        counted = true;
        await logAccess(f.folder, "play", f.name);
        refreshStats();
      });
      video.addEventListener("ended", () => (counted = false));
      // Some formats (.avi, .mts, .flv, .wmv…) are saved fine but browsers can't play them.
      video.addEventListener("error", () => {
        $("#viewerBody").innerHTML = `<div class="unplayable">
          <p><b>This video is saved, but your browser can't play the "${esc(f.name.split(".").pop().toUpperCase())}" format.</b></p>
          <p class="muted small">Download it and open it in a video player such as VLC, or convert it to MP4 and upload that.</p>
          <a class="btn primary" href="${url}" download="${esc(f.name)}">⬇ Download ${esc(f.name)}</a></div>`;
      });
    }
    await logAccess(f.folder, "view", f.name);
    refreshStats();
  }
  const closeViewer = () => { $("#viewerBody").innerHTML = ""; $("#viewer").close(); };
  $("#viewerClose").addEventListener("click", closeViewer);
  $("#viewer").addEventListener("close", () => ($("#viewerBody").innerHTML = ""));
  $("#viewerDelete").addEventListener("click", async () => {
    if (!viewerItem || !confirm(`Delete "${viewerItem.name}" from the dashboard? This cannot be undone.`)) return;
    await P(store("files", "readwrite").delete(viewerItem.id));
    await logAccess(viewerItem.folder, "delete", viewerItem.name);
    closeViewer();
    await renderFolder(viewerItem.folder);
    await refreshStats();
    toast("File deleted.");
  });

  // ---------- browse & upload ----------
  const fileInput = $("#fileInput");
  const browse = () => { fileInput.value = ""; fileInput.click(); };
  $("#browseBtn").addEventListener("click", browse);
  $("#dropBrowse").addEventListener("click", browse);
  $("#folderBrowse").addEventListener("click", browse);
  fileInput.addEventListener("change", () => handleFiles(fileInput.files));

  const dz = $("#dropZone");
  ["dragenter", "dragover"].forEach((e) => document.addEventListener(e, (ev) => { if (user) { ev.preventDefault(); dz.classList.add("over"); } }));
  ["dragleave", "drop"].forEach((e) => document.addEventListener(e, (ev) => { ev.preventDefault(); if (e === "drop" || !ev.relatedTarget) dz.classList.remove("over"); }));
  document.addEventListener("drop", (ev) => { if (user && ev.dataTransfer?.files?.length) handleFiles(ev.dataTransfer.files); });

  // Let the Windows/Mac file picker show every supported format, even ones the OS doesn't label as video.
  fileInput.accept = ["image/*", "video/*", ...IMAGE_EXT.map((e) => "." + e), ...VIDEO_EXT.map((e) => "." + e)].join(",");

  function folderFor(file) {
    // The file extension decides first: Windows often reports wrong types (e.g. .ts as a text file, .MTS as a 3D model).
    const ext = file.name.includes(".") ? file.name.split(".").pop().toLowerCase() : "";
    if (VIDEO_EXT.includes(ext)) return "videos";
    if (IMAGE_EXT.includes(ext)) return "photos";
    if (file.type.startsWith("video/")) return "videos";
    if (file.type.startsWith("image/")) return "photos";
    return null;
  }

  function explainError(err, file) {
    const name = err?.name || "";
    if (name === "QuotaExceededError") return "Not enough browser storage space left for this file.";
    if (name === "NotReadableError" || name === "NotFoundError" || name === "UnknownError")
      return "The file couldn't be read. If it's in OneDrive / Google Drive, right-click it → \"Always keep on this device\", then upload again.";
    if (file.size === 0) return "The file is empty (0 bytes).";
    return err?.message || name || "Unknown error.";
  }

  let uploading = false;
  async function handleFiles(list) {
    const files = [...list];
    if (!files.length) return;
    if (uploading) { toast("Please wait — the current upload is still running."); return; }
    uploading = true;
    const existing = new Set((await getAll("files")).map((f) => f.sig));
    const results = []; // { name, size, status: added|dup|skipped|failed, folder?, reason? }
    $("#progress").hidden = false;
    $("#uploadReport").hidden = true;

    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        $("#progressText").textContent = `Saving ${i + 1} of ${files.length}: ${f.name} (${fmtSize(f.size)})`;
        $("#progressFill").style.width = `${(i / files.length) * 100}%`;
        const folder = folderFor(f);
        if (!folder) { results.push({ name: f.name, size: f.size, status: "skipped", reason: "Not a photo or video format." }); continue; }
        const sig = `${f.name}|${f.size}|${f.lastModified}`;
        if (existing.has(sig)) { results.push({ name: f.name, size: f.size, status: "dup", folder }); continue; }
        try {
          if (f.size === 0) throw new Error("The file is empty (0 bytes).");
          if (navigator.storage?.estimate) {
            const { usage = 0, quota = 0 } = await navigator.storage.estimate();
            if (quota && f.size > quota - usage) throw Object.assign(new Error(), { name: "QuotaExceededError" });
          }
          await putCommitted("files", {
            id: uid(), owner: user.email, folder, name: f.name, type: f.type, size: f.size, sig, blob: f, addedAt: Date.now(),
          });
          existing.add(sig);
          results.push({ name: f.name, size: f.size, status: "added", folder });
          await logAccess(folder, "upload", f.name);
        } catch (err) {
          console.error("Upload failed:", f.name, err);
          results.push({ name: f.name, size: f.size, status: "failed", folder, reason: explainError(err, f) });
        }
      }
    } finally {
      uploading = false;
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
    toast(parts.length ? `Synced: ${parts.join(" · ")}` : "Nothing uploaded.", 6000);
    showReport(results);

    if (currentView !== "overview") await renderFolder(currentView);
    await refreshStats();
  }

  // Per-file report that stays on screen, so it's clear which files did or didn't upload and why.
  function showReport(results) {
    const icon = { added: "✅", dup: "↩️", skipped: "⏭️", failed: "❌" };
    const text = (r) => ({
      added: `Saved to ${FOLDERS[r.folder].name}`,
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
      <ul>${rows.map((r) => `<li class="r-${r.status}">${icon[r.status]} <span class="r-name" title="${esc(r.name)}">${esc(r.name)}</span>
        <span class="muted small">${fmtSize(r.size)}</span> — <span class="small">${esc(text(r))}</span></li>`).join("")}</ul>`;
    $("#uploadReport").hidden = false;
    $("#reportClose").addEventListener("click", () => ($("#uploadReport").hidden = true));
  }

  // ---------- boot ----------
  (async () => {
    try { db = await openDB(); }
    catch (e) { document.body.innerHTML = "<p style='padding:2rem'>This browser blocks local storage (IndexedDB). Please use Chrome or Edge.</p>"; return; }
    const saved = JSON.parse(localStorage.getItem("dq-user") || "null");
    if (saved && saved.exp > Date.now() && (saved.provider === "google" || (!CFG.GOOGLE_CLIENT_ID && CFG.ALLOW_LOCAL_PREVIEW))) {
      user = saved; enterApp();
    } else showLogin();
  })();
})();
