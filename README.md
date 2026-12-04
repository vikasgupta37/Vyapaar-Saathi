# Vyapaar Saathi

**Boliye. Order ho jayega.** AI Medha · VIKAS GUPTA · Build with Google Gemini · Voice-Driven Agentic Workflow Automation.

A clerk can create a retailer order by voice, typed command or form. The same backend resolves the catalog, checks available stock and credit, routes exceptions to a manager, records explicit confirmation and reserves stock. The default local workspace uses fictional records and persists them in SQLite. Real audio requires a configured Vertex AI project.

## Run locally on Windows

From the repository root in PowerShell, with Python 3.13 or 3.14 and Node 22.12+:

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r backend/requirements.txt
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
.\.venv\Scripts\python -m backend.local serve --dev-auth
```

Open [the order desk](http://127.0.0.1:8000). The server serves the built frontend. For a separate editing server use `npm.cmd --prefix frontend run dev` while the backend runs, then open http://127.0.0.1:5173. On macOS/Linux replace the Python path with `.venv/bin/python` and use `npm`. No frontend environment variables are required.

Development identities are enabled by the explicit loopback launcher flag. On the sign-in page choose **Order clerk** or **Manager**. The role stays fixed as you navigate. Open **Open manager approvals** in a separate tab and sign in as Manager to keep the clerk’s draft visible. In cloud mode the signed-in Firebase account determines the role. Keep demo authentication on the local machine. Microphone access requires localhost or HTTPS, an allowed microphone and a browser supporting AudioWorklet. Headsets help when testing barge-in. Mobile browsers on plain LAN HTTP cannot use the microphone.

## Try the order

1. Enter `customer Sharma Stores; item 10 cartons detergent` and select the **Civil Lines** match. The Model Town account has different credit terms.
2. Enter `item 6 cartons detergent; delivery kal`. The backend resolves tomorrow in Asia/Kolkata. Six 12-piece cartons at ₹47.50 per piece total **₹3,420**, raising ₹49,000 exposure to **₹52,420** against a ₹50,000 limit.
3. Request credit approval. From the manager screen approve the displayed revision. Return to the clerk tab, review the summary and select **Confirm and save order**.
4. Inspect the saved order ID and available stock. A fresh database goes from 360 available pieces to 288. A manager can cancel from Orders and release the 72 reserved pieces. For an in-policy example use Mehta Mart with one carton.
5. For another session select **New draft**. Reloading a tab restores its draft. Text entry uses a documented command grammar. Voice sessions use the Google Gen AI SDK and native streaming audio.

Local seed/reset commands:

```powershell
.\.venv\Scripts\python -m backend.local seed --dev-auth
# Stop the local server first. This erases this organization's default local demo data.
.\.venv\Scripts\python -m backend.local reset --dev-auth
```

The reset command is limited to the default development database. Cloud sample setup has a separate operator command. Copy `backend/.env.example` to `backend/.env` for optional local voice settings. The local launcher reads it. Credentials belong in Application Default Credentials (ADC).

## Verification

```powershell
.\.venv\Scripts\python -m unittest discover -s tests -v
npm.cmd --prefix frontend run build
npm.cmd --prefix frontend run smoke
```

The browser test starts its own temporary SQLite backend. It requires Edge or Chromium. Set `BROWSER_PATH` to the executable if autodetection fails. See [testing and the three-minute demo](docs/demo-and-testing.md), [architecture and tool contracts](docs/architecture.md), and [Google Cloud setup and deployment](docs/cloud.md).

