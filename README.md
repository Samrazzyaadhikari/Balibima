# Balibima 2.0 — crop insurance workflow demonstration

Balibima is a hackathon demonstration of a farmer crop-insurance application and review workflow. FastAPI and SQLite hold persistent accounts, applications, claims, payments, and demonstration policy records. The browser frontend is plain HTML, CSS, and JavaScript.

**This is not a licensed insurer or a production insurance service.** The configured provider is fictional. Payment simulation transfers no funds. Generated policy PDFs are marked **DEMONSTRATION ONLY — NOT A VALID INSURANCE POLICY** and confer no coverage. Subsidy and premium results are estimates until an authorized review confirms them.

## Technology

- Python 3.12, FastAPI, Pydantic, SQLite
- Vanilla JavaScript, HTML, and CSS
- Leaflet map with MapTiler support and OpenStreetMap fallback
- Private document storage outside public frontend paths
- ReportLab for on-demand demonstration policy PDFs

## Local setup

Use a working Python 3.12 installation. From the repository root, open two PowerShell terminals.

### Backend terminal

```powershell
cd CodeNova-backend
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```

On first run, create an administrator or insurance officer account interactively. Choose option 2 for the officer used to review and issue demo policies. Set a unique phone number and private password of at least 12 characters; there are no preset accounts.

```powershell
python -m backend.create_admin
```

The backend adds missing workflow tables and columns at startup. Back up `CodeNova-backend/backend/balibima.db` before using a database with existing data. Start the API from `CodeNova-backend`:

```powershell
uvicorn backend.main:app --reload --port 8000
```

The API root is `http://127.0.0.1:8000/`; interactive docs are at `/docs` during local development.

For demo payment, enable the simulation explicitly in the backend terminal before starting the API:

```powershell
$env:BALIBIMA_ENV = 'development'
$env:BALIBIMA_DEMO_PAYMENTS_ENABLED = 'true'
```

Without both values, the simulation endpoint is disabled. Do not enable simulation in a deployed environment. Set `BALIBIMA_DEMO_POLICY_TERM_DAYS` only if a different demonstration term is needed (1–3650 days; default 365). For production deployments, set `BALIBIMA_ENV=production` and `BALIBIMA_SECRET` to a securely generated, stable random value of at least 32 bytes. Never commit secrets.

### Frontend terminal

```powershell
cd CodeNova-frontend\frontend
py -3.12 -m http.server 5500
```

Open `http://localhost:5500`. Use the same host consistently because browser sessions are tab-scoped and the API CORS allowlist includes localhost and 127.0.0.1 on port 5500.

The frontend works without a MapTiler key through its OpenStreetMap fallback. To use MapTiler, copy `map-config.example.js` to `map-config.local.js`, add a browser key restricted to the local frontend origins, and include `map-config.local.js` before `app.js` on pages that load the map. Browser map keys are visible to users; origin restrictions reduce misuse but do not make a key secret. Never put server credentials in frontend files.

## Insurance workflow

1. Register a farmer account and sign in.
2. Select **Apply for Insurance**. Complete the six-step application, map and confirm the field, request a configured product quote, upload identity and land/tenancy documents, then submit.
3. An insurance officer signs in and reviews the application, documents, land evidence, and quote. The officer can approve, reject with a reason, or request corrections.
4. For an approved application, the farmer can run a success, failure, or cancellation simulation. The amount and eligibility come from the saved backend-approved quote; the browser cannot choose an amount.
5. An insurance officer can issue one demonstration policy after successful demo payment. Farmers can view and download its private PDF and see their payment receipt from the dashboard.

The first administrator must configure an insurance product and any source-backed subsidy program rules before applications can receive quotes. Rates and eligibility are not seeded as facts. If rules are not configured, quote/subsidy estimates may be unavailable. Land ownership always requires officer verification; a Kitta number or uploaded document alone is not proof. Claims remain reports for review and are not automatically compensated.

## Existing features

The dashboard, crop damage claim workflow, Leaflet land mapping and area calculations, crop/soil tools, English/Nepali selector, and light/dark theme remain part of the application. Farmer records and insurance workflow data are fetched from the backend. Browser storage is used for theme/language preferences and tab-scoped session state, not as persistent insurance record storage.

## Environment and data

| Setting | Purpose | Default |
| --- | --- | --- |
| `BALIBIMA_SECRET` | Stable token-signing key; required in production, minimum 32 bytes | Local generated key file in development |
| `BALIBIMA_ENV` | Environment; production requires the secret | Development for auth |
| `BALIBIMA_DEMO_PAYMENTS_ENABLED` | Explicitly enables nonfinancial payment simulation only in development/local/test | Disabled |
| `BALIBIMA_DEMO_POLICY_TERM_DAYS` | Demonstration policy term, 1–3650 days | `365` |
| `BALIBIMA_POLICY_FONT` | Optional TrueType font for additional PDF glyphs, including Devanagari | ReportLab Helvetica |
| `TESSERACT_CMD` | Optional path to the Tesseract executable for image OCR | System PATH |
| `BALIBIMA_OCR_LANGUAGE` | Tesseract language selection | `eng` |

SQLite lives at `CodeNova-backend/backend/balibima.db`. Private uploads are stored in `CodeNova-backend/private_uploads/`; do not serve this directory as static content. Back up both the database and private uploads, protect them with OS-level access controls, and keep backups out of public directories.

## Known limits

- No licensed insurer, government land registry, supplier registry, real payment provider, SMS/email provider, or official subsidy service is integrated.
- Product and subsidy rules need authorized configuration and a verifiable source.
- The development payment simulator records test outcomes only. Policy PDFs are non-binding demonstrations.
- Parcel ownership and crop/claim evidence require human review. GIS sketch geometry is not a cadastral survey.
- OCR output is a draft transcription and does not establish authenticity.
- Automated browser/API end-to-end tests have not been run in the current checkout because its Python virtual environment references a missing Microsoft Store Python installation. See `docs/BALIBIMA_IMPLEMENTATION_REPORT.md` for the exact checks and results.

## Implementation notes

The detailed phase history, endpoint inventory, schema changes, security review, validation results, and limitations are in 
[`docs/BALIBIMA_IMPLEMENTATION_REPORT.md`](docs/BALIBIMA_IMPLEMENTATION_REPORT.md). `docs/BALIBIMA_IMPLEMENTATION_PLAN.md` was not present in this checkout.
