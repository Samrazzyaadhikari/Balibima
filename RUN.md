# CodeNova (Balibima) - frontend + backend

## 1. Backend (terminal 1)
cd CodeNova-backend
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt

# Create an administrative account interactively; no credentials are preconfigured.
python -m backend.create_admin

# Choose option 1 for the first administrator or option 2 for a local
# demonstration insurance officer. Enter a unique phone and a private password
# of at least 12 characters. No publicly known default credentials are created.
# Choose option 3 to create a field inspector account for inspection workflows.
# Set BALIBIMA_SECRET to at least 32 random characters in deployments. Also set
# BALIBIMA_ENV=production in production; startup then requires that secret.
# Local development can use the generated .secret_key file.
# PowerShell: generate a key once, store it securely, and reuse that same key
# for every deployment restart:
# [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
# $env:BALIBIMA_SECRET = '<the securely stored 64-character value>'
# $env:BALIBIMA_ENV = 'production'

# New workflow tables are added automatically at startup. Back up the existing
# SQLite database before deploying updates.

uvicorn backend.main:app --reload --port 8000
(API docs: http://127.0.0.1:8000/docs)

## 2. Frontend (terminal 2)
cd CodeNova-frontend\frontend
python -m http.server 5500
Open http://localhost:5500

## 3. First use
Register a farmer through the website, sign in as that farmer, and submit an
insurance application. An administrator or insurance officer can review it in
the Insurance administration panel. Farmers may submit a claim only after the
related application is approved. The panel's reports and statistics are loaded
from the backend database; no demo administrator account is provided.

Insurance officers can review insurance records. Only administrators can
activate or deactivate farmer accounts. Compensation estimates are not
insurance guarantees; configure policy limits and deductibles from the
application review panel and have an authorized reviewer approve any payment.

## Agriculture verification workflows

Startup migrations add parcel, inspection, subsidy-rule, private-document,
seed-bill, and notification tables to the existing SQLite database. Back up
`CodeNova-backend/backend/balibima.db` before upgrading a deployment.

Private land, inspection, and seed-bill documents are stored under
`CodeNova-backend/private_uploads/`; keep this directory out of public web
roots and back it up with the database. `BALIBIMA_SECRET` should be set to a
stable random value in deployments.

Land-record, supplier-registry, and subsidy services are not configured. Land
applications therefore require authorized manual review; a Kitta number alone
never verifies ownership. Administrators must enter subsidy rates with the
official source and effective dates before estimates become available. Estimates
remain estimates until eligibility and entitlement are confirmed.

OCR dependencies are added to `requirements.txt`: `python-multipart`, `pypdf`,
`Pillow`, and `pytesseract`. Image OCR also needs the Tesseract native program on
PATH (or configure `TESSERACT_CMD`). Embedded PDF text can be extracted; scanned
image-only PDFs without OCR support stay in manual review. For Nepali OCR,
install Tesseract Nepali language data and set `BALIBIMA_OCR_LANGUAGE=eng+nep`.
OCR text is a draft transcription and must be corrected and reviewed.

Use `workflows.html` for parcel review, field inspections, source-based subsidy
rules, seed-bill review, and audit history. Farmers can request an offered
inspection slot from its Field Visits tab; both parties must agree. In-app
notifications include upcoming reminders. No SMS or email provider is
configured. Seed bills cannot be marked verified against external records until
an authorized supplier registry is connected.
