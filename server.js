"use strict";
// Dashboard server: serves the web page, checks Google sign-in, and gives the browser
// short-lived permission to upload/view photos and videos in Azure Blob Storage.
const express = require("express");
const crypto = require("crypto");
const path = require("path");
const { OAuth2Client } = require("google-auth-library");
const { DefaultAzureCredential } = require("@azure/identity");
const { BlobServiceClient, generateBlobSASQueryParameters, BlobSASPermissions, SASProtocol } = require("@azure/storage-blob");

const {
  GOOGLE_CLIENT_ID, SESSION_SECRET, STORAGE_ACCOUNT,
  ALLOWED_EMAILS = "", MEDIA_CONTAINER = "media", PORT = 8080,
  TEST_LOGIN_SECRET, // only set temporarily for automated testing; never in normal use
} = process.env;

for (const [k, v] of Object.entries({ GOOGLE_CLIENT_ID, SESSION_SECRET, STORAGE_ACCOUNT })) {
  if (!v) { console.error(`Missing required setting ${k}`); process.exit(1); }
}
const allowed = new Set(ALLOWED_EMAILS.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
if (!allowed.size) { console.error("ALLOWED_EMAILS is empty: nobody could sign in"); process.exit(1); }
const TEST_EMAIL = "automated-test@example.test";

const FOLDERS = new Set(["photos", "videos"]);
const ACTIONS = new Set(["open", "upload", "view", "play", "delete"]);
const SESSION_DAYS = 7;
const BLOCK_SIZE = 8 * 1024 * 1024;   // browser uploads in 8 MB pieces
const MAX_FILE = 50 * 1024 * 1024 * 1024; // 50 GB per file

const google = new OAuth2Client(GOOGLE_CLIENT_ID);
const blobService = new BlobServiceClient(`https://${STORAGE_ACCOUNT}.blob.core.windows.net`, new DefaultAzureCredential());
const container = blobService.getContainerClient(MEDIA_CONTAINER);

// ---------- sessions (signed cookie) ----------
const hmac = (s) => crypto.createHmac("sha256", SESSION_SECRET).update(s).digest("base64url");
function signSession(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${hmac(body)}`;
}
function readSession(token) {
  if (!token) return null;
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  const expected = hmac(body);
  if (mac.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return null;
  let p;
  try { p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")); } catch { return null; }
  if (!p.exp || p.exp < Date.now()) return null;
  const isTest = TEST_LOGIN_SECRET && p.email === TEST_EMAIL;
  if (!allowed.has(p.email) && !isTest) return null; // removing an email from ALLOWED_EMAILS locks it out at once
  return p;
}
function getCookie(req, name) {
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
function setSession(res, user) {
  const exp = Date.now() + SESSION_DAYS * 864e5;
  res.setHeader("Set-Cookie",
    `dq_session=${encodeURIComponent(signSession({ ...user, exp }))}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_DAYS * 86400}`);
}
const userPrefix = (email) => "u-" + crypto.createHash("sha256").update(email).digest("hex").slice(0, 20);

// ---------- Azure SAS links (short-lived, signed with the app's managed identity) ----------
let keyCache = null;
async function delegationKey() {
  if (keyCache && keyCache.refreshAt > Date.now()) return keyCache.key;
  const startsOn = new Date(Date.now() - 5 * 60e3);
  const expiresOn = new Date(Date.now() + 24 * 3600e3);
  const key = await blobService.getUserDelegationKey(startsOn, expiresOn);
  keyCache = { key, refreshAt: Date.now() + 6 * 3600e3 };
  return key;
}
async function sasUrl(blobName, permissions, minutes, extra = {}) {
  const key = await delegationKey();
  const sas = generateBlobSASQueryParameters({
    containerName: MEDIA_CONTAINER, blobName,
    permissions: BlobSASPermissions.parse(permissions),
    startsOn: new Date(Date.now() - 5 * 60e3),
    expiresOn: new Date(Date.now() + minutes * 60e3),
    protocol: SASProtocol.Https, ...extra,
  }, key, STORAGE_ACCOUNT).toString();
  return `${container.getBlobClient(blobName).url}?${sas}`;
}

// ---------- activity log: one append blob per month ----------
const monthKey = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
async function appendActivity(prefix, event) {
  const blob = container.getAppendBlobClient(`${prefix}/activity/${monthKey(new Date(event.ts))}.jsonl`);
  await blob.createIfNotExists({ blobHTTPHeaders: { blobContentType: "application/x-ndjson" } });
  const line = Buffer.from(JSON.stringify(event) + "\n", "utf8");
  await blob.appendBlock(line, line.length);
}
async function readActivity(prefix) {
  const out = [];
  const now = new Date();
  const months = [...Array(13)].map((_, i) => monthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))));
  await Promise.all(months.map(async (m) => {
    try {
      const buf = await container.getBlobClient(`${prefix}/activity/${m}.jsonl`).downloadToBuffer();
      for (const line of buf.toString("utf8").split("\n")) if (line.trim()) { try { out.push(JSON.parse(line)); } catch {} }
    } catch (e) { if (e.statusCode !== 404) throw e; }
  }));
  return out.sort((a, b) => a.ts - b.ts);
}

// ---------- app ----------
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", true);
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Frame-Options", "DENY");
  next();
});
app.use(express.json({ limit: "2mb" }));

app.get("/healthz", (req, res) => res.json({ ok: true }));

// Every state-changing API call must carry this header: plain cross-site forms can't add it (CSRF protection).
app.use("/api", (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET" && req.get("X-Requested-With") !== "dq-dashboard") return res.status(403).json({ error: "Forbidden" });
  next();
});
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
function auth(req, res, next) {
  const u = readSession(getCookie(req, "dq_session"));
  if (!u) return res.status(401).json({ error: "Please sign in again." });
  req.user = u; req.prefix = userPrefix(u.email);
  next();
}

app.post("/api/login", wrap(async (req, res) => {
  const credential = req.body?.credential;
  if (typeof credential !== "string") return res.status(400).json({ error: "Missing Google credential." });
  let p;
  try { p = (await google.verifyIdToken({ idToken: credential, audience: GOOGLE_CLIENT_ID })).getPayload(); }
  catch { return res.status(401).json({ error: "Google sign-in could not be verified. Please try again." }); }
  const email = (p.email || "").toLowerCase();
  if (!p.email_verified || !allowed.has(email)) {
    return res.status(403).json({ error: `The Google account ${email || ""} is not allowed to use this dashboard.` });
  }
  const user = { email, name: p.name || email, picture: p.picture || "" };
  setSession(res, user);
  res.json(user);
}));

if (TEST_LOGIN_SECRET) {
  console.warn("TEST LOGIN IS ENABLED - remove TEST_LOGIN_SECRET after testing");
  app.post("/api/test-login", (req, res) => {
    const given = Buffer.from(String(req.get("X-Test-Secret") || ""));
    const want = Buffer.from(TEST_LOGIN_SECRET);
    if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return res.status(403).json({ error: "Forbidden" });
    const user = { email: TEST_EMAIL, name: "Automated test", picture: "" };
    setSession(res, user);
    res.json(user);
  });
}

app.post("/api/logout", (req, res) => {
  res.setHeader("Set-Cookie", "dq_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0");
  res.json({ ok: true });
});

app.get("/api/me", auth, (req, res) => {
  const { email, name, picture } = req.user;
  res.json({ email, name, picture });
});

// Video thumbnails live at <prefix>/thumbs/<file id>.jpg (small JPEGs made in the browser).
const VIDEO_ID = /^media\/videos\/[0-9a-f-]{36}\.[a-z0-9]{1,8}$/;
const thumbName = (prefix, id) => `${prefix}/thumbs/${id}.jpg`;

// List the user's photos and videos, each with a 3-hour view link.
app.get("/api/files", auth, wrap(async (req, res) => {
  const thumbs = new Set();
  for await (const t of container.listBlobsFlat({ prefix: `${req.prefix}/thumbs/` })) thumbs.add(t.name);
  const files = [];
  for await (const b of container.listBlobsFlat({ prefix: `${req.prefix}/media/`, includeMetadata: true })) {
    const [, , folder] = b.name.split("/");
    if (!FOLDERS.has(folder)) continue;
    const md = b.metadata || {};
    const name = md.originalname ? decodeURIComponent(md.originalname) : b.name.split("/").pop();
    const id = b.name.slice(req.prefix.length + 1);
    const thumb = thumbName(req.prefix, id);
    files.push({
      id, folder, name,
      thumbUrl: thumbs.has(thumb) ? await sasUrl(thumb, "r", 180) : null,
      size: b.properties.contentLength, type: b.properties.contentType,
      sig: md.sig ? decodeURIComponent(md.sig) : "",
      addedAt: Number(md.uploadedat) || b.properties.createdOn?.getTime() || 0,
      url: await sasUrl(b.name, "r", 180),
      downloadUrl: await sasUrl(b.name, "r", 180, { contentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(name)}` }),
    });
  }
  res.json(files);
}));

// Start an upload: returns a 3-hour write-only link for one new blob.
app.post("/api/uploads", auth, wrap(async (req, res) => {
  const { folder, name, size } = req.body || {};
  if (!FOLDERS.has(folder)) return res.status(400).json({ error: "Unknown folder." });
  if (typeof name !== "string" || !name || name.length > 300) return res.status(400).json({ error: "Invalid file name." });
  if (!Number.isFinite(size) || size <= 0 || size > MAX_FILE) return res.status(400).json({ error: "Invalid file size." });
  const ext = (name.match(/\.([A-Za-z0-9]{1,8})$/)?.[1] || "bin").toLowerCase();
  const blobName = `${req.prefix}/media/${folder}/${crypto.randomUUID()}.${ext}`;
  res.json({ blobId: blobName.slice(req.prefix.length + 1), uploadUrl: await sasUrl(blobName, "w", 180), blockSize: BLOCK_SIZE });
}));

// Finish an upload: commit the uploaded pieces, store the original name, and log it.
app.post("/api/uploads/complete", auth, wrap(async (req, res) => {
  const { blobId, blockIds, name, type, sig, folder } = req.body || {};
  const blobName = `${req.prefix}/${blobId}`;
  if (typeof blobId !== "string" || !blobId.startsWith(`media/${folder}/`) || !FOLDERS.has(folder) || blobId.includes(".."))
    return res.status(400).json({ error: "Invalid upload." });
  if (!Array.isArray(blockIds) || !blockIds.length || blockIds.some((b) => typeof b !== "string"))
    return res.status(400).json({ error: "Invalid upload pieces." });
  const blob = container.getBlockBlobClient(blobName);
  await blob.commitBlockList(blockIds, {
    blobHTTPHeaders: { blobContentType: typeof type === "string" && /^[\w.+-]+\/[\w.+-]+$/.test(type) ? type : "application/octet-stream" },
    metadata: { originalname: encodeURIComponent(String(name)), sig: encodeURIComponent(String(sig || "")), uploadedat: String(Date.now()) },
  });
  const props = await blob.getProperties();
  await appendActivity(req.prefix, { ts: Date.now(), folder, action: "upload", file: String(name) });
  res.json({ ok: true, size: props.contentLength });
}));

// A 15-minute link to store the thumbnail of one of the user's videos.
app.post("/api/thumbs", auth, wrap(async (req, res) => {
  const id = req.body?.id;
  if (typeof id !== "string" || !VIDEO_ID.test(id)) return res.status(400).json({ error: "Invalid video." });
  if (!(await container.getBlobClient(`${req.prefix}/${id}`).exists())) return res.status(404).json({ error: "Video not found." });
  res.json({ uploadUrl: await sasUrl(thumbName(req.prefix, id), "cw", 15) });
}));

app.delete("/api/files/*", auth, wrap(async (req, res) => {
  const id = req.params[0];
  const [kind, folder] = id.split("/");
  if (kind !== "media" || !FOLDERS.has(folder) || id.includes("..")) return res.status(400).json({ error: "Invalid file." });
  const blob = container.getBlobClient(`${req.prefix}/${id}`);
  const props = await blob.getProperties();
  const name = props.metadata?.originalname ? decodeURIComponent(props.metadata.originalname) : id.split("/").pop();
  await blob.delete({ deleteSnapshots: "include" });
  await container.getBlobClient(thumbName(req.prefix, id)).deleteIfExists();
  await appendActivity(req.prefix, { ts: Date.now(), folder, action: "delete", file: name });
  res.json({ ok: true });
}));

app.get("/api/activity", auth, wrap(async (req, res) => res.json(await readActivity(req.prefix))));
// Playback report from the viewer (what the browser did with a video), kept per month for troubleshooting.
app.post("/api/diag", auth, wrap(async (req, res) => {
  const d = req.body || {};
  const clean = {};
  for (const [k, v] of Object.entries(d).slice(0, 30)) {
    if (/^[a-zA-Z]{1,24}$/.test(k) && ["string", "number", "boolean"].includes(typeof v))
      clean[k] = typeof v === "string" ? v.slice(0, 300) : v;
  }
  clean.ts = Date.now();
  const blob = container.getAppendBlobClient(`${req.prefix}/diag/${monthKey(new Date())}.jsonl`);
  await blob.createIfNotExists({ blobHTTPHeaders: { blobContentType: "application/x-ndjson" } });
  const line = Buffer.from(JSON.stringify(clean) + "\n", "utf8");
  await blob.appendBlock(line, line.length);
  res.json({ ok: true });
}));

app.post("/api/activity", auth, wrap(async (req, res) => {
  const { folder, action, file = "" } = req.body || {};
  if (!FOLDERS.has(folder) || !ACTIONS.has(action) || action === "upload" || action === "delete")
    return res.status(400).json({ error: "Invalid activity." });
  const event = { ts: Date.now(), folder, action, file: String(file).slice(0, 300) };
  await appendActivity(req.prefix, event);
  res.json(event);
}));

app.use(express.static(path.join(__dirname, "public"), {
  setHeaders: (res) => res.setHeader("Cache-Control", "no-cache"),
}));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: "Something went wrong on the server. Please try again." });
});

app.listen(PORT, () => console.log(`Dashboard listening on port ${PORT}`));
