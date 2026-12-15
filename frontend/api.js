/**
 * Balibima - api.js
 * Talks to the FastAPI backend and converts backend rows
 * into the shapes the existing frontend pages already render.
 */

const API_BASE = 'http://127.0.0.1:8000/api';
const TOKEN_KEY = 'balibima_token';
// Migrate a previous same-tab login once, then keep bearer credentials out of persistent storage.
if (localStorage.getItem(TOKEN_KEY)) {
    if (!sessionStorage.getItem(TOKEN_KEY)) sessionStorage.setItem(TOKEN_KEY, localStorage.getItem(TOKEN_KEY));
    localStorage.removeItem(TOKEN_KEY);
}
const getToken = () => sessionStorage.getItem(TOKEN_KEY);

/* ---------- status + id helpers ---------- */
const STATUS_UI = {
    pending: 'Pending',
    under_review: 'Under Review',
    approved: 'Approved',
    resolved: 'Resolved',
    rejected: 'Rejected'
};
const toUiStatus = (s) => STATUS_UI[s] || s;
const toApiStatus = (s) => String(s).toLowerCase().replace(/\s+/g, '_');

const pad = (n) => String(n).padStart(3, '0');
const appCode = (id) => `APP-${pad(id)}`;
const claimCode = (id) => `CLM-${pad(id)}`;
const rawId = (code) => parseInt(String(code).split('-').pop(), 10);

/* ---------- core request helper ---------- */
async function apiFetch(path, options = {}) {
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;

    let res;
    try {
        res = await fetch(API_BASE + path, { ...options, headers });
    } catch (err) {
        throw new Error('Cannot reach the server. Is the backend running on port 8000?');
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        let msg = data.detail;
        if (Array.isArray(msg)) msg = msg.map((e) => e.msg).join(', ');
        const error = new Error(msg || `Request failed (${res.status})`);
        error.status = res.status;
        throw error;
    }
    return data;
}

async function uploadForm(path, formData, onProgress) {
    if (typeof onProgress === 'function') {
        return new Promise((resolve, reject) => {
            const request = new XMLHttpRequest();
            request.open('POST', API_BASE + path);
            const token = getToken();
            if (token) request.setRequestHeader('Authorization', `Bearer ${token}`);
            request.upload.onprogress = (event) => {
                if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
            };
            request.onerror = () => reject(new Error('Cannot reach the server. Is the backend running on port 8000?'));
            request.onload = () => {
                let data = {};
                try { data = JSON.parse(request.responseText || '{}'); } catch (_) {}
                if (request.status < 200 || request.status >= 300) reject(new Error(data.detail || `Request failed (${request.status})`));
                else resolve(data);
            };
            request.send(formData);
        });
    }
    const token = getToken();
    let response;
    try {
        response = await fetch(API_BASE + path, {
            method: 'POST', body: formData,
            headers: token ? { Authorization: `Bearer ${token}` } : {}
        });
    } catch (error) {
        throw new Error('Cannot reach the server. Is the backend running on port 8000?');
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || `Request failed (${response.status})`);
    return data;
}

/* ---------- mappers: backend row -> frontend object ---------- */
function mapFarmer(f) {
    return {
        id: f.id,
        name: f.full_name,
        phone: f.phone,
        email: f.email || '',
        location: f.address,
        role: f.role || 'farmer',
        verificationStatus: f.verification_status || 'pending',
        isActive: Boolean(f.is_active ?? true)
    };
}

function mapApplication(r) {
    const workflow = r.workflow_status || null;
    const workflowLabels = {
        SUBMITTED: 'Submitted', UNDER_REVIEW: 'Under Review',
        ADDITIONAL_INFORMATION_REQUIRED: 'Additional Information Required',
        APPROVED_AWAITING_PAYMENT: 'Application Approved — Awaiting Payment',
        PAYMENT_PROCESSING: 'Payment Processing', PAID_AWAITING_ISSUANCE: 'Paid — Awaiting Issuance',
        ACTIVE: 'Active', REJECTED: 'Rejected', EXPIRED: 'Expired'
    };
    return {
        id: appCode(r.id),
        applicationDbId: r.id,
        applicationRef: r.application_ref || appCode(r.id),
        workflowStatus: workflow,
        reviewReason: r.review_reason || '',
        informationRequested: r.information_requested || '',
        province: r.province || '',
        district: r.district || '',
        farmerId: r.farmer_id,
        farmerName: escapeHtml(r.full_name || r.farmer_name || ''),
        phone: escapeHtml(r.phone || ''),
        location: escapeHtml(r.address || ''),
        crop: escapeHtml(r.crop_name || ''),
        area: String(r.land_area),
        areaUnit: r.area_unit || 'Ropani',
        plantingDate: r.planting_date || '',
        harvestDate: r.harvest_date || '',
        cropValue: r.crop_value ?? null,
        requestedCoverage: r.requested_coverage ?? null,
        grossPremium: r.approved_premium ?? r.premium_amount ?? null,
        subsidy: r.approved_subsidy ?? null,
        farmerShare: r.approved_farmer_contribution ?? r.estimated_farmer_contribution ?? r.premium_amount ?? null,
        estimatedPremium: r.estimated_premium ?? null,
        estimatedSubsidy: r.estimated_subsidy ?? null,
        estimatedFarmerContribution: r.estimated_farmer_contribution ?? null,
        insuranceProductId: r.insurance_product_id ?? null,
        notes: r.notes || '',
        status: workflowLabels[workflow] || toUiStatus(r.status),
        appliedAt: (r.created_at || '').slice(0, 10)
    };
}

function mapClaim(r) {
    return {
        id: claimCode(r.id),
        farmerName: escapeHtml(r.full_name || ''),
        phone: escapeHtml(r.phone || ''),
        applicationId: appCode(r.application_id),
        crop: escapeHtml(r.crop_name || ''),
        damageDate: r.damage_date || '',
        reason: escapeHtml(r.damage_reason || ''),
        description: r.description || '',
        photo: r.photo_url || '',
        status: toUiStatus(r.status),
        reportedAt: (r.created_at || '').slice(0, 10)
    };
}

/* ---------- public API ---------- */
const API = {
    // Auth
    async logout() {
        const token = getToken();
        // Clear this tab's credentials before any network wait. A late logout
        // response must never erase a newer login session.
        sessionStorage.removeItem(TOKEN_KEY);
        sessionStorage.removeItem('balibima_current_user');
        if (token) {
            try {
                await fetch(API_BASE + '/auth/logout', {
                    method: 'POST',
                    headers: { Authorization: `Bearer ${token}` },
                    signal: AbortSignal.timeout(4000)
                });
            } catch (_) { /* Local logout must still complete during a network outage. */ }
        }
    },

    async register({ name, phone, email, location, password }) {
        const data = await apiFetch('/auth/register', {
            method: 'POST',
            body: JSON.stringify({
                full_name: name,
                phone,
                email: email || null,
                address: location,
                password
            })
        });
        sessionStorage.setItem(TOKEN_KEY, data.token);
        return mapFarmer(data.farmer);
    },

    async login(phone, password) {
        const data = await apiFetch('/auth/login', {
            method: 'POST',
            body: JSON.stringify({ phone, password })
        });
        sessionStorage.setItem(TOKEN_KEY, data.token);
        return mapFarmer(data.farmer);
    },

    async currentUser() {
        return mapFarmer(await apiFetch('/farmers/me'));
    },

    async updateProfile(payload) {
        const data = await apiFetch('/farmers/me', {
            method: 'PATCH',
            body: JSON.stringify({ full_name: payload.name, email: payload.email, address: payload.location })
        });
        return mapFarmer(data);
    },

    applicationProvider() { return apiFetch('/applications/provider'); },
    insuranceProducts(cropName = null, includeInactive = false) {
        const query = new URLSearchParams();
        if (cropName) query.set('crop_name', cropName);
        if (includeInactive) query.set('include_inactive', 'true');
        return apiFetch(`/applications/products${query.size ? `?${query}` : ''}`);
    },
    createInsuranceProduct(payload) {
        return apiFetch('/applications/products', { method: 'POST', body: JSON.stringify(payload) });
    },
    updateInsuranceProduct(id, payload) {
        return apiFetch(`/applications/products/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
    },
    quoteApplication(payload) {
        return apiFetch('/applications/quote', { method: 'POST', body: JSON.stringify(payload) });
    },
    createApplicationDraft(payload = {}) {
        return apiFetch('/applications/drafts', { method: 'POST', body: JSON.stringify(payload) });
    },
    listApplicationDrafts() { return apiFetch('/applications/drafts'); },
    getApplicationDraft(id) { return apiFetch(`/applications/drafts/${encodeURIComponent(id)}`); },
    listDraftDocuments(id) { return apiFetch(`/applications/drafts/${encodeURIComponent(id)}/documents`); },
    async previewApplicationDocument(id) {
        const token = getToken();
        const response = await fetch(`${API_BASE}/applications/documents/${encodeURIComponent(id)}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
        if (!response.ok) throw new Error('Document preview is unavailable.');
        return URL.createObjectURL(await response.blob());
    },
    removeDraftDocument(draftId, documentId) {
        return apiFetch(`/applications/drafts/${encodeURIComponent(draftId)}/documents/${encodeURIComponent(documentId)}`, { method: 'DELETE' });
    },
    updateApplicationDraft(id, payload) {
        return apiFetch(`/applications/drafts/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
    },
    submitApplicationDraft(id) {
        return apiFetch(`/applications/drafts/${encodeURIComponent(id)}/submit`, { method: 'POST' });
    },
    uploadApplicationDocument(applicationId, category, file, draft = false, onProgress) {
        const form = new FormData();
        form.append('category', category);
        form.append('file', file);
        return uploadForm(draft
            ? `/applications/drafts/${encodeURIComponent(applicationId)}/documents`
            : `/applications/${encodeURIComponent(rawId(applicationId))}/documents`, form, onProgress);
    },
    listApplicationDocuments(id) { return apiFetch(`/applications/${encodeURIComponent(rawId(id))}/documents`); },
    transitionApplication(id, newStatus, reason = null) {
        return apiFetch(`/applications/${encodeURIComponent(rawId(id))}/transition`, {
            method: 'PATCH', body: JSON.stringify({ new_status: newStatus, reason })
        });
    },
    correctApplication(id, payload) {
        return apiFetch(`/applications/${encodeURIComponent(rawId(id))}/corrections`, {
            method: 'PATCH', body: JSON.stringify(payload)
        });
    },
    paymentSummary(applicationId) {
        return apiFetch(`/payments/applications/${encodeURIComponent(applicationId)}`);
    },
    farmerPayments() { return apiFetch('/payments'); },
    myDemoPolicies() { return apiFetch('/policies/mine'); },
    adminDemoPolicies() { return apiFetch('/policies'); },
    issueDemoPolicy(applicationId) {
        return apiFetch(`/policies/applications/${encodeURIComponent(applicationId)}/issue`, { method: 'POST' });
    },
    getDemoPolicy(policyId) { return apiFetch(`/policies/${encodeURIComponent(policyId)}`); },
    async downloadDemoPolicy(policyId) {
        const token = getToken();
        const response = await fetch(`${API_BASE}/policies/${encodeURIComponent(policyId)}/document`, {
            headers: token ? { Authorization: `Bearer ${token}` } : {}
        });
        if (!response.ok) {
            const data = await response.json().catch(() => ({}));
            throw new Error(data.detail || 'Policy document download failed.');
        }
        return response.blob();
    },
    simulateDemoPayment(applicationId, payload) {
        return apiFetch(`/payments/applications/${encodeURIComponent(applicationId)}/simulate`, {
            method: 'POST', body: JSON.stringify(payload)
        });
    },
    applicationHistory(id) { return apiFetch(`/applications/${encodeURIComponent(rawId(id))}/history`); },

    // Applications
    async listApplications(farmerId) {
        const q = farmerId ? `?farmer_id=${encodeURIComponent(farmerId)}` : '';
        const data = await apiFetch('/applications' + q);
        return data.applications.map(mapApplication);
    },
    getApplication(id) { return apiFetch(`/applications/${encodeURIComponent(rawId(id))}`); },

    async createApplication(user, f) {
        const data = await apiFetch('/applications', {
            method: 'POST',
            body: JSON.stringify({
                farmer_id: user.id,
                crop_name: f.crop,
                land_area: Number(f.area),
                address: f.location,
                planting_date: f.plantingDate || null,
                area_unit: f.areaUnit || 'Ropani',
                harvest_date: f.harvestDate || null,
                crop_value: Number(f.cropValue) || 0,
                requested_coverage: Number(f.requestedCoverage ?? f.cropValue) || 0,
                notes: f.notes || null
                ,legal_name: f.legalName,
                district: f.district,
                municipality: f.municipality,
                ward: f.ward,
                kitta_number: f.kittaNumber,
                ownership_type: f.ownershipType,
                land_document_ids: f.landDocumentIds,
                season: f.season
            })
        });
        return appCode(data.application.id);
    },

    uploadPrivateDocument(file, kind) {
        const form = new FormData();
        form.append('kind', kind);
        form.append('file', file);
        return uploadForm('/agriculture/documents', form);
    },

    uploadSeedBill(applicationId, claimId, file, inspectionId = null) {
        const form = new FormData();
        form.append('application_id', String(rawId(applicationId)));
        if (claimId) form.append('claim_id', String(rawId(claimId)));
        if (inspectionId) form.append('inspection_id', String(inspectionId));
        form.append('file', file);
        return uploadForm('/agriculture/seed-bills', form);
    },
    correctSeedBill(id, payload) { return apiFetch(`/agriculture/seed-bills/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) }); },
    async privateDocument(id) {
        const token = getToken();
        const response = await fetch(`${API_BASE}/agriculture/documents/${encodeURIComponent(id)}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
        if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(body.detail || `Request failed (${response.status})`); }
        return response.blob();
    },

    subsidyRules() { return apiFetch('/agriculture/subsidies/rules'); },
    estimateSubsidy(params) { return apiFetch(`/agriculture/subsidies/estimate?${new URLSearchParams(params)}`, { method: 'POST' }); },
    adminParcels(filters = {}) { return apiFetch(`/agriculture/parcels?${new URLSearchParams(filters)}`); },
    reviewParcel(id, payload) { return apiFetch(`/agriculture/parcels/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) }); },
    adminInspections() { return apiFetch('/agriculture/inspections'); },
    inspectionAvailability(applicationId) { return apiFetch(`/agriculture/inspections/availability${applicationId ? `?application_id=${encodeURIComponent(rawId(applicationId))}` : ''}`); },
    requestInspection(payload) { return apiFetch('/agriculture/inspections', { method: 'POST', body: JSON.stringify({ ...payload, application_id: rawId(payload.application_id) }) }); },
    decideInspection(id, agree, reason) { return apiFetch(`/agriculture/inspections/${encodeURIComponent(id)}/agreement`, { method: 'PATCH', body: JSON.stringify({ agree, reason }) }); },
    assignInspection(id, startsAt, endsAt) { return apiFetch(`/agriculture/inspections/${encodeURIComponent(id)}/assign`, { method: 'PATCH', body: JSON.stringify({ starts_at: startsAt, ends_at: endsAt }) }); },
    cancelInspection(id, reason) { return apiFetch(`/agriculture/inspections/${encodeURIComponent(id)}/cancel?${new URLSearchParams({ reason })}`, { method: 'PATCH' }); },
    inspectionReport(id, payload) { return apiFetch(`/agriculture/inspections/${encodeURIComponent(id)}/report`, { method: 'POST', body: JSON.stringify(payload) }); },
    adminSeedBills(filters = {}) { return apiFetch(`/agriculture/seed-bills?${new URLSearchParams(filters)}`); },
    reviewSeedBill(id, payload) { return apiFetch(`/agriculture/seed-bills/${encodeURIComponent(id)}/review`, { method: 'PATCH', body: JSON.stringify(payload) }); },
    addSubsidyRule(payload) { return apiFetch('/agriculture/subsidies/rules', { method: 'POST', body: JSON.stringify(payload) }); },
    updateSubsidyRule(id,payload) { return apiFetch(`/agriculture/subsidies/rules/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) }); },

    setApplicationStatus(code, uiStatus) {
        return apiFetch(`/applications/${rawId(code)}/status`, {
            method: 'PATCH',
            body: JSON.stringify({ status: toApiStatus(uiStatus) })
        });
    },

    // Claims
    async listClaims(farmerId) {
        const q = farmerId ? `?farmer_id=${encodeURIComponent(farmerId)}` : '';
        const data = await apiFetch('/claims' + q);
        return data.claims.map(mapClaim);
    },

    async createClaim(f) {
        const data = await apiFetch('/claims', {
            method: 'POST',
            body: JSON.stringify({
                application_id: rawId(f.applicationId),
                damage_reason: f.reason,
                description: f.description || null,
                damage_date: f.damageDate || null,
                photo_url: f.photo || null,
                requested_amount: Number(f.requestedAmount) || 0
            })
        });
        return claimCode(data.claim.id);
    },

    setClaimStatus(code, uiStatus) {
        return apiFetch(`/claims/${rawId(code)}/status`, {
            method: 'PATCH',
            body: JSON.stringify({ status: toApiStatus(uiStatus) })
        });
    },

    adminOverview() {
        return apiFetch('/admin/overview');
    },

    adminFarmers(filters = {}) {
        return apiFetch(`/admin/farmers?${new URLSearchParams(filters)}`);
    },

    adminFarmer(id) {
        return apiFetch(`/admin/farmers/${encodeURIComponent(id)}`);
    },

    updateFarmerVerification(id, payload) {
        return apiFetch(`/admin/farmers/${encodeURIComponent(id)}/verification`, {
            method: 'PATCH',
            body: JSON.stringify(payload)
        });
    },

    updateFarmerStatus(id, isActive) {
        return apiFetch(`/admin/farmers/${encodeURIComponent(id)}/status`, {
            method: 'PATCH',
            body: JSON.stringify({ is_active: isActive })
        });
    },

    adminApplications(filters = {}) {
        return apiFetch(`/admin/applications?${new URLSearchParams(filters)}`);
    },

    updateApplicationLandVerification(id, payload) {
        return apiFetch(`/admin/applications/${encodeURIComponent(id)}/land-verification`, {
            method: 'PATCH', body: JSON.stringify(payload)
        });
    },

    reviewApplication(id, payload) {
        return apiFetch(`/admin/applications/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            body: JSON.stringify(payload)
        });
    },

    adminClaims(filters = {}) {
        return apiFetch(`/admin/claims?${new URLSearchParams(filters)}`);
    },

    reviewClaim(id, payload) {
        return apiFetch(`/admin/claims/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            body: JSON.stringify(payload)
        });
    },

    async adminClaimEvidence(id) {
        const token = getToken();
        let response;
        try {
            response = await fetch(`${API_BASE}/admin/claims/${encodeURIComponent(id)}/evidence`, {
                headers: token ? { Authorization: `Bearer ${token}` } : {}
            });
        } catch (error) {
            throw new Error('Cannot reach the server. Is the backend running on port 8000?');
        }
        if (!response.ok) {
            const data = await response.json().catch(() => ({}));
            throw new Error(data.detail || `Request failed (${response.status})`);
        }
        return response.blob();
    },

    adminAudit(filters = {}) {
        return apiFetch(`/admin/audit?${new URLSearchParams(filters)}`);
    },

    adminReports(filters = {}) {
        return apiFetch(`/admin/reports?${new URLSearchParams(filters)}`);
    },
    agricultureAudit() { return apiFetch('/agriculture/audit'); }
    ,notifications() { return apiFetch('/agriculture/notifications'); },
    readNotification(id) { return apiFetch(`/agriculture/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH' }); }
};
window.API = API;
