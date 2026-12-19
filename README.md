# Dancer Queen Deevangini Rathore Indian Lady — Media Dashboard

Live: **https://deevangini-dashboard-wotz.azurewebsites.net** (Azure App Service, Belgium Central)

## What it does
- **Google sign-in.** Only the Google accounts listed in the `ALLOWED_EMAILS` setting can open it.
- **Two folders:** Photos and Dancing Queen Videos Deevangini Rathore.
- **Browse & Upload** (or drag & drop): images go to Photos, videos go to Dancing Queen Videos Deevangini Rathore automatically.
  Files are uploaded **straight to Azure Blob Storage** in 8 MB pieces (3 at a time, with retries), so large videos work
  and everything shows up on every device you sign in from. Duplicates are skipped.
  Supports camera and older formats (MP4, MOV, MKV, AVI, WMV, MTS/M2TS, TS, FLV, 3GP, MPG, WEBM and more).
  After each upload, a report lists every file and whether it was saved, skipped or failed (and why).
  Formats the browser can't play (e.g. AVI, MTS, FLV) are still stored and can be downloaded from the viewer.
- **Moves old browser files to Azure:** files saved by the earlier version (inside one browser) are offered for upload with one click.
- **Video thumbnails:** the folder shows still images (made in the browser, stored in Azure) instead of live video players, so a video you open plays at once with sound even with many videos.
- **Video viewer:** starts playing with sound at once; if the browser blocks that, a "Tap to play with sound" button appears; if a video has not started after 8 seconds it offers "Open in new tab" and "Download". Each viewing saves a small playback report (`media/u-<account hash>/diag/YYYY-MM.jsonl`) for troubleshooting.
- **Live tracking:** a play is counted once a video has really played for 1 second; the graphs refresh every 20 seconds (and when you return to the tab) with a "● Live · updated" badge, and the Videos card shows the last video played.
- **Graphs:** stacked bar chart of folder access (Date-wise / Time-wise / Month-wise) and a donut of total access per folder.
- **Most played videos:** dotted line chart of the top 3 videos (pink, blue, orange), Date-wise or Day-wise.
- **Access log:** every folder open, view, play, upload and delete, with folder name, date, time and month (stored in Azure).
- **Day / Night mode** switch on the login page and in the sidebar.

## How it works
```
Browser ──Google sign-in──▶ server.js (Node, in a container on App Service)
   │                          │ checks the Google token + allowed emails, sets a 7-day signed session cookie
   │                          │ uses the app's managed identity (no storage keys) to create short-lived links
   └──upload / view with a 3-hour link──▶ Azure Blob Storage, container "media" (private)
```
- `public/` — the web page (`index.html`, `app.js`, `styles.css`, `config.js`).
- `server.js` — sign-in check, file list, upload links, activity log (one append blob per month).
- Storage layout: `media/u-<account hash>/media/{photos|videos}/<id>.<ext>` and `media/u-<account hash>/activity/YYYY-MM.jsonl`; thumbnails in `media/u-<account hash>/thumbs/`.

## Azure resources
| Resource | Name | Region |
|---|---|---|
| Resource group | `rg-deevangini-dashboard` | Belgium Central |
| Web app (Linux container) | `deevangini-dashboard-wotz` | Belgium Central |
| App Service plan (B1) | `deevangini-plan` | Belgium Central |
| Storage account (private, HTTPS only) | `deevanginibkpwexdsq` | Belgium Central |
| ↳ container `media` | photos, videos, activity | |
| ↳ container `dashboard-backup` | code backups (block blobs, dated folders) | |
| Container registry | `deevanginiacr8jzc1` | Germany West Central (cloud builds aren't available in Belgium yet) |

Protection: blob versioning + 7-day soft delete (deleted files can be restored for 7 days); old versions in `media`
are removed after 7 days. CORS on the storage account allows only the live site's address.
The web app's identity has only **Storage Blob Data Contributor** on the `media` container and **Storage Blob Delegator**
on the account, plus **AcrPull** on the registry.

### App settings (web app → Configuration)
| Setting | Value |
|---|---|
| `GOOGLE_CLIENT_ID` | the OAuth client ID (same as in `public/config.js`) |
| `ALLOWED_EMAILS` | comma-separated Google accounts allowed to sign in |
| `SESSION_SECRET` | long random value (changing it signs everyone out) |
| `STORAGE_ACCOUNT` / `MEDIA_CONTAINER` | `deevanginibkpwexdsq` / `media` |
| `WEBSITES_PORT` | `8080` |

## Google OAuth
In https://console.cloud.google.com/apis/credentials, the OAuth client must list
`https://deevangini-dashboard-wotz.azurewebsites.net` under **Authorized JavaScript origins**.

## Redeploy after changing the code
Use a new version tag each time (the site currently runs `v9`):
```powershell
az acr build -r deevanginiacr8jzc1 -t deevangini-dashboard:v10 --platform linux/amd64 .
```
```powershell
az webapp config container set -n deevangini-dashboard-wotz -g rg-deevangini-dashboard --container-image-name deevanginiacr8jzc1.azurecr.io/deevangini-dashboard:v10
```

## Run it on your own computer (optional)
Needs Node.js 20+ and `az login` (your account needs the same two storage roles). Also add `http://localhost:8080`
to the storage account's CORS rules if you want uploads to work locally.
```powershell
npm install
```
```powershell
$env:GOOGLE_CLIENT_ID="<client id>"; $env:ALLOWED_EMAILS="<your gmail>"; $env:SESSION_SECRET="<random>"; $env:STORAGE_ACCOUNT="deevanginibkpwexdsq"; npm start
```
Then open http://localhost:8080.
