// Focused SQLite workflow smoke test using the exact DDL and policy INSERT
// extracted from the Python source. This does not test FastAPI or init_db().
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const root = path.resolve(__dirname, '..');
const dbFile = path.join(os.tmpdir(), `balibima-phase7-${process.pid}-${Date.now()}.sqlite`);
const databaseSource = fs.readFileSync(path.join(root, 'CodeNova-backend/backend/database.py'), 'utf8');
const policySource = fs.readFileSync(path.join(root, 'CodeNova-backend/backend/policies/policies.py'), 'utf8');
const scripts = [...databaseSource.matchAll(/conn\.executescript\("""([\s\S]*?)"""\)/g)].map(match => match[1]);
const paymentDdl = scripts.find(sql => sql.includes('CREATE TABLE IF NOT EXISTS demo_payment_records'));
const policyDdl = scripts.find(sql => sql.includes('CREATE TABLE IF NOT EXISTS demo_policies'));
const insertMatch = policySource.match(/"""(INSERT INTO demo_policies[\s\S]*?RETURNING \*)"""/);
if (!paymentDdl || !policyDdl || !insertMatch) {
    throw new Error('Could not find the payment/policy DDL or policy INSERT in source');
}

const policyInsert = insertMatch[1];
const policyColumns = policyInsert.match(/\(([^()]*)\)\s*VALUES/)[1]
    .split(',').map(column => column.trim());

function policyValues(applicationId, policyReference, paymentReference) {
    const row = {
        policy_reference: policyReference,
        application_id: applicationId,
        application_reference: `APP-${applicationId}`,
        farmer_id: 1,
        farmer_name: 'Test Farmer',
        farmer_phone: '9800000000',
        farmer_address: 'Rupandehi',
        provider_name: 'Balibima Demo Insurance Partner',
        crop_name: 'Rice',
        crop_variety: 'Jumli',
        province: 'Lumbini',
        district: 'Rupandehi',
        municipality: 'Butwal',
        ward: '1',
        location: 'Rupandehi',
        land_area: 2,
        area_unit: 'Ropani',
        insured_value: 200000,
        premium: 10000,
        subsidy: 0,
        farmer_contribution: 10000,
        premium_details_json: '{}',
        payment_reference: paymentReference,
        payment_amount: 10000,
        payment_confirmed_at: '2026-10-13',
        coverage_start_date: '2026-10-13',
        coverage_end_date: '2027-10-12',
        conditions_summary: 'Demo only',
        issued_by: 2,
    };
    return policyColumns.filter(column => column !== 'policy_status').map(column => row[column]);
}

let db;
try {
    db = new DatabaseSync(dbFile);
    db.exec(`PRAGMA foreign_keys=ON;
        CREATE TABLE farmers(id INTEGER PRIMARY KEY);
        CREATE TABLE applications(id INTEGER PRIMARY KEY);
        INSERT INTO farmers VALUES(1),(2);
        INSERT INTO applications VALUES(1),(2);`);
    db.exec(paymentDdl);
    db.exec(policyDdl);

    db.prepare(policyInsert).run(...policyValues(1, 'DEMO-ONE', 'PAY-ONE'));
    let duplicatePolicyRejected = false;
    try {
        db.prepare(policyInsert).run(...policyValues(1, 'DEMO-TWO', 'PAY-TWO'));
    } catch (error) {
        duplicatePolicyRejected = /UNIQUE constraint/i.test(error.message);
    }
    if (!duplicatePolicyRejected) throw new Error('Duplicate policy for application was not rejected');

    const paymentInsert = db.prepare(`INSERT INTO demo_payment_records
        (payment_reference,attempt_id,application_id,farmer_id,amount,status)
        VALUES(?,?,?,?,?,'SUCCESS')`);
    paymentInsert.run('P1', 'A1', 1, 1, 100);
    let duplicatePaymentRejected = false;
    try {
        paymentInsert.run('P2', 'A2', 1, 1, 100);
    } catch (error) {
        duplicatePaymentRejected = /UNIQUE constraint/i.test(error.message);
    }
    if (!duplicatePaymentRejected) throw new Error('Duplicate successful payment was not rejected');

    db.close();
    db = new DatabaseSync(dbFile);
    const saved = db.prepare('SELECT policy_reference FROM demo_policies WHERE application_id=1').get();
    if (saved?.policy_reference !== 'DEMO-ONE') throw new Error('Policy did not persist after reopening SQLite');
    console.log('PASS: extracted workflow DDL, policy insert, duplicate policy/payment rejection, SQLite reopen persistence');
} finally {
    if (db) db.close();
    try { fs.unlinkSync(dbFile); } catch {}
}
