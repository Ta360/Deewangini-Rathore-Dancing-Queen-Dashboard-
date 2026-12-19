# Dancer Queen Deevangini Rathore Indian Lady — Media Dashboard

## Run it
```powershell
powershell -ExecutionPolicy Bypass -File serve.ps1
```
Then open http://localhost:8080 in Chrome or Edge.

## Turn on Google login (one time, ~5 minutes)
1. Go to https://console.cloud.google.com/apis/credentials (sign in with your Google account).
2. Create a project if asked, then **Configure consent screen** → External → fill app name + your email → add yourself as a test user.
3. **Create credentials → OAuth client ID** → Application type **Web application**.
4. Under **Authorized JavaScript origins** add `http://localhost:8080` (and `http://localhost`).
5. Copy the Client ID (ends in `.apps.googleusercontent.com`) into `config.js` → `GOOGLE_CLIENT_ID`.
6. Set `ALLOW_LOCAL_PREVIEW: false` in `config.js`, reload the page.

## What it does
- **Two folders:** Photos and Dancing Queen Videos Deevangini Rathore.
- **Browse & Upload** (or drag & drop): pick any mix of files; images go to Photos, videos go to Dancing Queen Videos Deevangini Rathore automatically. Duplicates are skipped.
- **Graphs:** stacked bar chart of folder access, switchable Date-wise / Time-wise / Month-wise, plus a donut of total access per folder.
- **Access log:** every folder open, view, upload and delete, with folder name, date, time and month.
- **Day / Night mode** switch on the login page and in the sidebar (remembered).

## Where files are stored
Files are saved inside this browser on this computer (IndexedDB), separately per Google account.
They are not uploaded to any server, so they won't appear on another device or browser,
and clearing the browser's site data deletes them.
