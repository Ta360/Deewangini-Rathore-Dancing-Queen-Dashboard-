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
  Supports camera and older formats too (MP4, MOV, MKV, AVI, WMV, MTS/M2TS, TS, FLV, 3GP, MPG, WEBM and more).
  After each upload, a report lists every file and whether it was saved, skipped or failed (and why).
  Formats the browser can't play (e.g. AVI, MTS, FLV) are still saved and can be downloaded from the viewer.
- **Graphs:** stacked bar chart of folder access, switchable Date-wise / Time-wise / Month-wise, plus a donut of total access per folder.
- **Most played videos:** dotted line chart of the top 3 videos (pink, blue, orange), Date-wise or Day-wise.
- **Access log:** every folder open, view, upload and delete, with folder name, date, time and month.
- **Day / Night mode** switch on the login page and in the sidebar (remembered).

## Where files are stored
Files are saved inside this browser on this computer (IndexedDB), separately per Google account.
They are not uploaded to any server, so they won't appear on another device or browser,
and clearing the browser's site data deletes them.

## Azure deployment
Live at **https://deevangini-dashboard-wotz.azurewebsites.net** (Azure App Service, Belgium Central).
That address must be listed under **Authorized JavaScript origins** in the Google OAuth client.

| Resource | Name | Region |
|---|---|---|
| Resource group | `rg-deevangini-dashboard` | Belgium Central |
| Web app (Linux container) | `deevangini-dashboard-wotz` | Belgium Central |
| App Service plan (B1) | `deevangini-plan` | Belgium Central |
| Storage account (private) | `deevanginibkpwexdsq`, container `dashboard-backup` | Belgium Central |
| Container registry | `deevanginiacr8jzc1` | Germany West Central (cloud builds aren't available in Belgium yet) |

The container is `nginx` serving the static files (`Dockerfile`, `nginx.conf`).

**Redeploy after changing the code** (use a new version tag each time; the site currently runs `v2`):
```powershell
az acr build -r deevanginiacr8jzc1 -t deevangini-dashboard:v3 --platform linux/amd64 .
```
```powershell
az webapp config container set -n deevangini-dashboard-wotz -g rg-deevangini-dashboard --container-image-name deevanginiacr8jzc1.azurecr.io/deevangini-dashboard:v3
```

**Code backup:** a copy of every project file is stored as block blobs in the `dashboard-backup`
container under a dated folder (first one: `backup-2026-12-19/`). Blob versioning and 7-day soft delete are on.
