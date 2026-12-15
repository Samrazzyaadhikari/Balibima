(() => {
    const state = {
        applications: [],
        claims: [],
        farmers: [],
        policies: [],
        reports: null,
        applicationOffset: 0,
        claimOffset: 0,
        farmerOffset: 0,
        policyOffset: 0,
        pageSize: 25
    };

    const byId = (id) => document.getElementById(id);
    const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
    const titleCase = (value) => String(value || 'unknown')
        .replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
    const money = (value) => `NPR ${Number(value || 0).toLocaleString('en-IN')}`;
    const date = (value) => value ? escapeHtml(String(value).slice(0, 10)) : '—';
    const statusBadge = (value) =>
        `<span class="admin-status status-${escapeHtml(String(value || 'unknown').toLowerCase())}">${escapeHtml(titleCase(value))}</span>`;

    function showMessage(message, type = 'error') {
        const box = byId('adminMessage');
        if (!box) return;
        box.textContent = message;
        box.className = `admin-message ${type}`;
        box.hidden = false;
    }

    function clearMessage() {
        const box = byId('adminMessage');
        if (box) box.hidden = true;
    }

    async function loadOverview() {
        const data = await API.adminOverview();
        const totals = data.totals || {};
        const total = (...keys) => {
            for (const key of keys) {
                if (totals[key] !== undefined) return Number(totals[key]) || 0;
            }
            return 0;
        };
        const appStatuses = data.applications_by_status || {};
        const claimStatuses = data.claims_by_status || {};
        const cards = [
            ['Farmers', total('farmers', 'total_farmers')],
            ['Pending verification', total('pending_verification')],
            ['Applications', total('applications', 'total_applications')],
            ['Pending applications', Number(appStatuses.pending || total('pending_applications'))],
            ['Under review', Number(appStatuses.under_review || total('under_review_applications'))],
            ['Approved applications', Number(appStatuses.approved || 0)],
            ['Rejected applications', Number(appStatuses.rejected || 0)],
            ['Claims', total('claims', 'total_claims')],
            ['Pending claims', Number(claimStatuses.pending || total('pending_claims'))],
            ['Approved claims', Number(claimStatuses.approved || 0)],
            ['Rejected claims', Number(claimStatuses.rejected || 0)],
            ['Requested claims', money(total('requested_claim_amount', 'total_requested_amount'))],
            ['Approved compensation', money(total('approved_compensation', 'approved_claim_amount', 'total_approved_amount'))]
        ];
        byId('overviewCards').innerHTML = cards.map(([label, value]) =>
            `<article class="admin-card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></article>`
        ).join('');
        renderOverviewChart(data);
        const activity = Array.isArray(data.recent_activity) ? data.recent_activity : [];
        byId('recentActivity').innerHTML = activity.length
            ? activity.map((item) => {
                const text = item.summary || item.description || item.action || item.event_type ||
                    `${titleCase(item.type || item.entity_type)} ${item.record_id || item.entity_id || ''}`;
                return `<li><span>${escapeHtml(item.farmer_name ? `${item.farmer_name}: ` : '')}${escapeHtml(text)} ${statusBadge(item.status)}</span><time>${date(item.created_at || item.timestamp)}</time></li>`;
            }).join('')
            : '<li class="muted">No activity recorded yet.</li>';
    }

    function renderOverviewChart(data) {
        const trends = data.monthly_trends || {};
        const rows = Array.isArray(trends) ? trends : Object.entries(trends).map(([month, values]) => ({ month, ...values }));
        if (!rows.length) {
            byId('trendChart').innerHTML = '<p class="muted">No monthly records are available yet.</p>';
            return;
        }
        const max = Math.max(1, ...rows.map((row) =>
            Number(row.applications || row.application_count || 0) +
            Number(row.claims || row.claim_count || 0)
        ));
        byId('trendChart').innerHTML = rows.slice(-12).map((row) => {
            const apps = Number(row.applications || row.application_count || 0);
            const claims = Number(row.claims || row.claim_count || 0);
            return `<div class="trend-row">
                <span>${escapeHtml(row.month || row.period || '')}</span>
                <div class="trend-bars">
                    <i class="trend-apps" style="width:${Math.max(1, 100 * apps / max)}%" title="Applications: ${apps}"></i>
                    <i class="trend-claims" style="width:${Math.max(1, 100 * claims / max)}%" title="Claims: ${claims}"></i>
                </div>
                <small>${apps} applications · ${claims} claims</small>
            </div>`;
        }).join('');
    }

    function pageQuery(section) {
        const prefix = section === 'applications' ? 'app' : section === 'claims' ? 'claim' : 'farmer';
        const offset = state[`${section === 'applications' ? 'application' : section === 'claims' ? 'claim' : section === 'farmers' ? 'farmer' : 'policy'}Offset`];
        const filters = {
            q: byId(`${prefix}Search`).value.trim(),
            limit: state.pageSize,
            offset
        };
        const status = byId(`${prefix}Status`);
        if (status && status.value) {
            if (section === 'farmers') filters.verification_status = status.value;
            else if (section === 'applications') filters.workflow_status = status.value;
            else filters.status = status.value;
        }
        if (section === 'farmers' && byId('farmerActive').value) {
            filters.is_active = byId('farmerActive').value;
        }
        if (section === 'applications') {
            for (const id of ['appCrop', 'appLocation', 'appStart', 'appEnd']) {
                if (byId(id).value) {
                    filters[{ appCrop: 'crop', appLocation: 'location', appStart: 'start_date', appEnd: 'end_date' }[id]] = byId(id).value;
                }
            }
        } else if (section === 'claims') {
            for (const id of ['claimCause', 'claimStart', 'claimEnd']) {
                if (byId(id).value) {
                    filters[{ claimCause: 'cause', claimStart: 'start_date', claimEnd: 'end_date' }[id]] = byId(id).value;
                }
            }
        }
        return filters;
    }

    async function loadApplications() {
        const data = await API.adminApplications(pageQuery('applications'));
        state.applications = data.applications || [];
        renderApplications(data.total || 0);
    }

    function workflowLabel(row) {
        const labels = {
            SUBMITTED: 'Submitted', UNDER_REVIEW: 'Under Review',
            ADDITIONAL_INFORMATION_REQUIRED: 'Additional Information Required',
            APPROVED_AWAITING_PAYMENT: 'Approved — Awaiting Payment',
            PAYMENT_PROCESSING: 'Payment Processing', PAID_AWAITING_ISSUANCE: 'Paid — Awaiting Issuance',
            ACTIVE: 'Active Demo Policy', REJECTED: 'Rejected', EXPIRED: 'Expired'
        };
        return labels[row.workflow_status] || titleCase(row.status);
    }

    function renderApplications(total) {
        const rows = state.applications;
        byId('applicationsTable').innerHTML = rows.length ? `
            <div class="table-wrap"><table><thead><tr>
                <th>Reference</th><th>Farmer</th><th>Crop</th><th>Province / district</th><th>Insured value</th><th>Status</th><th>Submitted</th><th></th>
            </tr></thead><tbody>${rows.map((row) => `<tr>
                <td>${escapeHtml(row.application_ref || `BALI-${String(row.id).padStart(8, '0')}`)}</td>
                <td>${escapeHtml(row.farmer_name || row.full_name)}<small>${escapeHtml(row.phone)}</small></td>
                <td>${escapeHtml(row.crop_name)}<small>${escapeHtml(row.land_area)} ${escapeHtml(row.area_unit || '')}</small></td>
                <td>${escapeHtml([row.province, row.district].filter(Boolean).join(' / ') || row.farmer_address || row.address)}</td>
                <td>${money(row.requested_coverage ?? row.crop_value)}</td>
                <td>${statusBadge(workflowLabel(row))}</td>
                <td>${date(row.created_at)}</td>
                <td class="action-cell"><button class="btn sm" data-review-application="${row.id}">Open / review</button>
                    ${row.workflow_status === 'PAID_AWAITING_ISSUANCE' && !window.adminIsAdmin ? `<button class="btn secondary sm" data-issue-demo-policy="${row.id}">Issue demo policy</button>` : ''}</td>
            </tr>`).join('')}</tbody></table></div>` : '<p class="muted">No insurance applications match these filters.</p>';
        renderPager('applicationsPager', total, state.applicationOffset, (offset) => {
            state.applicationOffset = offset;
            loadSection(loadApplications);
        });
        document.querySelectorAll('[data-review-application]').forEach((button) =>
            button.addEventListener('click', () => openApplicationReview(
                rows.find((row) => row.id === Number(button.dataset.reviewApplication))
            ))
        );
        document.querySelectorAll('[data-issue-demo-policy]').forEach((button) => button.addEventListener('click', async () => {
            if (!confirm('Issue a NON-BINDING DEMONSTRATION policy document? This does not create real insurance coverage.')) return;
            button.disabled = true;
            try {
                const result = await API.issueDemoPolicy(button.dataset.issueDemoPolicy);
                showMessage(`Demo policy ${result.policy.policy_reference} issued. It is non-binding and does not create real coverage.`, 'success');
                await loadApplications();
                await loadPolicies();
            } catch (error) { showMessage(error.message); button.disabled = false; }
        }));
    }

    async function loadClaims() {
        const data = await API.adminClaims(pageQuery('claims'));
        state.claims = data.claims || [];
        renderClaims(data.total || 0);
    }

    async function loadPolicies() {
        const data = await API.adminDemoPolicies();
        const query = byId('policySearch').value.trim().toLowerCase();
        state.policies = (data.policies || []).filter((policy) => !query ||
            [policy.policy_reference, policy.application_reference, policy.farmer_name, policy.crop_name, policy.district]
                .some((value) => String(value || '').toLowerCase().includes(query)));
        state.policyOffset = Math.min(state.policyOffset || 0, Math.max(0, Math.ceil(state.policies.length / state.pageSize) - 1) * state.pageSize);
        renderPolicies(state.policies.length);
    }

    function renderPolicies(total) {
        const rows = state.policies;
        const offset = state.policyOffset || 0;
        const pageRows = rows.slice(offset, offset + state.pageSize);
        byId('policiesTable').innerHTML = rows.length ? `
            <div class="table-wrap"><table><thead><tr>
                <th>Policy reference</th><th>Farmer</th><th>Crop / location</th><th>Insured value</th><th>Farmer contribution</th><th>Coverage term</th><th>Status</th><th></th>
            </tr></thead><tbody>${pageRows.map((row) => `<tr>
                <td>${escapeHtml(row.policy_reference)}<small>Application ${escapeHtml(row.application_reference)}</small></td>
                <td>${escapeHtml(row.farmer_name)}<small>${escapeHtml(row.farmer_phone)}</small></td>
                <td>${escapeHtml(row.crop_name)}<small>${escapeHtml(row.district || row.location || '—')}</small></td>
                <td>${money(row.insured_value)}</td><td>${money(row.farmer_contribution)}</td>
                <td>${date(row.coverage_start_date)} – ${date(row.coverage_end_date)}</td>
                <td>${statusBadge(titleCase(row.policy_status))}</td>
                <td><a class="btn secondary sm" href="policy.html?id=${row.id}">View</a></td>
            </tr>`).join('')}</tbody></table></div>` : '<p class="muted">No demonstration policies have been issued.</p>';
        renderPager('policiesPager', total, offset, (nextOffset) => {
            state.policyOffset = nextOffset;
            renderPolicies(total);
        });
    }

    function renderClaims(total) {
        const rows = state.claims;
        byId('claimsTable').innerHTML = rows.length ? `
            <div class="table-wrap"><table><thead><tr>
                <th>ID</th><th>Farmer / policy</th><th>Cause / incident</th><th>Requested</th><th>Proposed</th><th>Status</th><th>Payment</th><th></th>
            </tr></thead><tbody>${rows.map((row) => `<tr>
                <td>CLM-${row.id}</td>
                <td>${escapeHtml(row.full_name)}<small>Application ${escapeHtml(row.application_id)}</small></td>
                <td>${escapeHtml(row.damage_reason)}<small>${date(row.damage_date)}</small></td>
                <td>${money(row.requested_amount)}</td>
                <td>${money(row.proposed_compensation)}</td>
                <td>${statusBadge(row.status)}</td>
                <td>${statusBadge(row.payment_status || 'not_paid')}</td>
                <td><button class="btn sm" data-review-claim="${row.id}">Inspect / review</button></td>
            </tr>`).join('')}</tbody></table></div>` : '<p class="muted">No claims match these filters.</p>';
        renderPager('claimsPager', total, state.claimOffset, (offset) => {
            state.claimOffset = offset;
            loadSection(loadClaims);
        });
        document.querySelectorAll('[data-review-claim]').forEach((button) =>
            button.addEventListener('click', () => openClaimReview(
                rows.find((row) => row.id === Number(button.dataset.reviewClaim))
            ))
        );
    }

    async function loadFarmers() {
        const data = await API.adminFarmers(pageQuery('farmers'));
        state.farmers = data.farmers || [];
        renderFarmers(data.total || 0);
    }

    async function loadInsuranceProducts() {
        const [productData, ruleData] = await Promise.all([
            API.insuranceProducts(null, true),
            API.subsidyRules()
        ]);
        const products = productData.products || [];
        const subsidySelect = byId('insuranceProductSubsidy');
        subsidySelect.replaceChildren(new Option('No subsidy rule', ''));
        (ruleData.rules || []).forEach((rule) => {
            const basis = rule.basis === 'premium' ? 'gross premium' : 'insured value';
            subsidySelect.add(new Option(
                `${rule.program_name} — ${rule.rule_type} ${rule.rate}% of ${basis} (estimate)`,
                String(rule.id)
            ));
        });
        const table = byId('insuranceProductsTable');
        table.innerHTML = products.length ? `
            <div class="table-wrap"><table><thead><tr><th>Product</th><th>Crop</th><th>Premium</th><th>Subsidy rule</th><th>Effective dates</th><th>Status</th><th></th></tr></thead>
            <tbody>${products.map((product) => `<tr>
                <td>${escapeHtml(product.name)}<small>${escapeHtml(product.provider_name)}${product.seed_key ? ' · system demo seed' : ''}</small></td>
                <td>${escapeHtml(product.crop_name)}</td>
                <td>${escapeHtml(product.premium_type)} · ${Number(product.rate).toLocaleString()}${product.premium_type === 'percentage' ? '%' : ` / ${escapeHtml(product.area_unit)}`}</td>
                <td>${escapeHtml(product.subsidy_program || 'None')}${product.subsidy_source ? `<small>${escapeHtml(product.subsidy_source)}</small>` : ''}</td>
                <td>${date(product.starts_on)} – ${date(product.ends_on)}</td>
                <td>${product.is_active ? 'Active' : 'Inactive'}</td>
                <td><button type="button" class="btn secondary sm" data-edit-insurance-product="${product.id}">Edit</button></td>
            </tr>`).join('')}</tbody></table></div>` : '<p class="muted">No products are configured yet.</p>';
        table.querySelectorAll('[data-edit-insurance-product]').forEach((button) => {
            button.addEventListener('click', () => {
                const product = products.find((row) => row.id === Number(button.dataset.editInsuranceProduct));
                if (!product) return;
                const form = byId('insuranceProductForm');
                form.elements.product_id.value = product.id;
                form.elements.name.value = product.name;
                form.elements.crop_name.value = product.crop_name;
                form.elements.premium_type.value = product.premium_type;
                form.elements.rate.value = product.rate;
                form.elements.area_unit.value = product.area_unit;
                form.elements.cap.value = product.cap ?? '';
                form.elements.subsidy_rule_id.value = product.subsidy_rule_id ?? '';
                form.elements.starts_on.value = product.starts_on;
                form.elements.ends_on.value = product.ends_on || '';
                form.elements.is_active.checked = Boolean(product.is_active);
                byId('saveInsuranceProduct').textContent = 'Save changes';
                form.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });
        });
    }

    function resetInsuranceProductForm() {
        const form = byId('insuranceProductForm');
        form.reset();
        form.elements.product_id.value = '';
        form.elements.starts_on.value = new Date().toISOString().slice(0, 10);
        form.elements.is_active.checked = true;
        byId('saveInsuranceProduct').textContent = 'Create product';
    }

    async function saveInsuranceProduct(event) {
        event.preventDefault();
        const form = event.currentTarget;
        const values = new FormData(form);
        const productId = values.get('product_id');
        const payload = {
            name: values.get('name').trim(),
            crop_name: values.get('crop_name').trim(),
            premium_type: values.get('premium_type'),
            rate: Number(values.get('rate')),
            area_unit: values.get('area_unit'),
            cap: values.get('cap') === '' ? null : Number(values.get('cap')),
            subsidy_rule_id: values.get('subsidy_rule_id') === '' ? null : Number(values.get('subsidy_rule_id')),
            starts_on: values.get('starts_on'),
            ends_on: values.get('ends_on') || null,
            is_active: form.elements.is_active.checked
        };
        const save = byId('saveInsuranceProduct');
        save.disabled = true;
        try {
            if (productId) await API.updateInsuranceProduct(productId, payload);
            else await API.createInsuranceProduct(payload);
            showMessage(productId ? 'Insurance product updated.' : 'Insurance product created.', 'success');
            resetInsuranceProductForm();
            await loadInsuranceProducts();
        } catch (error) {
            showMessage(error.message);
        } finally {
            save.disabled = false;
        }
    }

    function renderFarmers(total) {
        const rows = state.farmers;
        byId('farmersTable').innerHTML = rows.length ? `
            <div class="table-wrap"><table><thead><tr>
                <th>Farmer</th><th>Contact</th><th>Location</th><th>Verification</th><th>Account</th><th></th>
            </tr></thead><tbody>${rows.map((row) => `<tr>
                <td>${escapeHtml(row.full_name)}<small>#${row.id}</small></td>
                <td>${escapeHtml(row.phone)}<small>${escapeHtml(row.email || '')}</small></td>
                <td>${escapeHtml(row.address || '—')}</td>
                <td>${statusBadge(row.verification_status)}</td>
                <td>${row.is_active ? 'Active' : 'Inactive'}</td>
                <td class="action-cell">
                    <button class="btn secondary sm" data-farmer-profile="${row.id}">View profile</button>
                    ${row.verification_status !== 'verified' ? `<button class="btn sm" data-verify="${row.id}">Verify</button>` : ''}
                    ${row.verification_status !== 'rejected' ? `<button class="btn secondary sm" data-reject-farmer="${row.id}">Reject</button>` : ''}
                    ${window.adminIsAdmin ? `<button class="btn secondary sm" data-toggle-farmer="${row.id}" data-active="${row.is_active ? 'true' : 'false'}">${row.is_active ? 'Deactivate' : 'Activate'}</button>` : ''}
                </td>
            </tr>`).join('')}</tbody></table></div>` : '<p class="muted">No farmers match these filters.</p>';
        renderPager('farmersPager', total, state.farmerOffset, (offset) => {
            state.farmerOffset = offset;
            loadSection(loadFarmers);
        });
        document.querySelectorAll('[data-verify]').forEach((button) =>
            button.addEventListener('click', () => verifyFarmer(button.dataset.verify, 'verified'))
        );
        document.querySelectorAll('[data-farmer-profile]').forEach((button) =>
            button.addEventListener('click', () => openFarmerProfile(button.dataset.farmerProfile))
        );
        document.querySelectorAll('[data-reject-farmer]').forEach((button) =>
            button.addEventListener('click', () => verifyFarmer(button.dataset.rejectFarmer, 'rejected'))
        );
        document.querySelectorAll('[data-toggle-farmer]').forEach((button) =>
            button.addEventListener('click', () => toggleFarmer(button.dataset.toggleFarmer, button.dataset.active === 'true'))
        );
    }

    async function openFarmerProfile(id) {
        try {
            const result = await API.adminFarmer(id);
            const farmer = result.farmer;
            const applications = result.applications || [];
            const claims = result.claims || [];
            const dialog = byId('recordDialog');
            dialog.innerHTML = `<div class="admin-dialog-form">
                <h2>${escapeHtml(farmer.full_name)} · Farmer profile</h2>
                <p>${escapeHtml(farmer.phone)} · ${escapeHtml(farmer.email || '')}</p>
                <p>${escapeHtml(farmer.address || '')} · Verification: ${escapeHtml(titleCase(farmer.verification_status))}</p>
                <p>Registered ${date(farmer.created_at)} · Account ${farmer.is_active ? 'active' : 'inactive'}</p>
                <h3>Insurance applications (${applications.length})</h3>
                ${applications.length ? `<ul class="profile-records">${applications.map((row) => `<li>APP-${row.id} · ${escapeHtml(row.crop_name)} · ${statusBadge(row.status)}</li>`).join('')}</ul>` : '<p class="muted">No applications.</p>'}
                <h3>Damage claims (${claims.length})</h3>
                ${claims.length ? `<ul class="profile-records">${claims.map((row) => `<li>CLM-${row.id} · ${escapeHtml(row.damage_reason)} · ${statusBadge(row.status)}</li>`).join('')}</ul>` : '<p class="muted">No claims.</p>'}
                <section id="recordHistory" class="record-history"><h3>Farmer history</h3><p class="muted">Loading…</p></section>
                <div class="dialog-actions"><button type="button" class="btn secondary" data-close-dialog>Close</button></div>
            </div>`;
            dialog.showModal();
            loadRecordHistory('farmer', farmer.id);
            dialog.querySelector('[data-close-dialog]').addEventListener('click', () => dialog.close());
        } catch (error) { showMessage(error.message); }
    }

    async function verifyFarmer(id, status) {
        const reason = status === 'rejected' ? prompt('Reason for rejecting this verification request:') : '';
        if (status === 'rejected' && !reason?.trim()) return;
        try {
            await API.updateFarmerVerification(id, { status, reason: reason?.trim() || null });
            showMessage(`Farmer verification ${status}.`, 'success');
            await loadFarmers();
        } catch (error) { showMessage(error.message); }
    }

    async function toggleFarmer(id, currentlyActive) {
        if (!confirm(`Are you sure you want to ${currentlyActive ? 'deactivate' : 'activate'} this account?`)) return;
        try {
            await API.updateFarmerStatus(id, !currentlyActive);
            showMessage('Farmer account updated.', 'success');
            await loadFarmers();
        } catch (error) { showMessage(error.message); }
    }

    function field(label, name, value = '', type = 'text', extra = '') {
        return `<label class="admin-field">${escapeHtml(label)}<input name="${name}" type="${type}" value="${escapeHtml(value)}" ${extra}></label>`;
    }

    function openApplicationReviewLegacy(row) {
        const dialog = byId('recordDialog');
        dialog.innerHTML = `<form method="dialog" id="reviewForm" class="admin-dialog-form">
            <h2>Review application APP-${row.id}</h2>
            <p>${escapeHtml(row.full_name)} · ${escapeHtml(row.crop_name)} · ${escapeHtml(row.land_area)} ${escapeHtml(row.area_unit || '')}</p>
            <p class="muted">${escapeHtml(row.address)} · planted ${date(row.planting_date)} · expected harvest ${date(row.harvest_date)}</p>
            <label class="admin-field">Decision<select name="status" required>
                ${['pending','under_review','approved','rejected'].map((item) => `<option value="${item}" ${item === row.status ? 'selected' : ''}>${titleCase(item)}</option>`).join('')}
            </select></label>
            ${field('Requested coverage', 'requested_coverage', row.requested_coverage ?? row.crop_value, 'number', 'min="0" step="0.01"')}
            ${field('Coverage limit', 'coverage_limit', row.coverage_limit ?? '', 'number', 'min="0" step="0.01"')}
            ${field('Deductible', 'deductible', row.deductible ?? '', 'number', 'min="0" step="0.01"')}
            ${field('Premium amount', 'premium_amount', row.premium_amount ?? '', 'number', 'min="0" step="0.01"')}
            <label class="admin-field">Compensation rule<select name="compensation_method">
                <option value="">Keep unchanged</option><option value="manual">Manual assessment</option>
                <option value="loss_capped_after_deductible">Verified loss capped after deductible</option>
            </select></label>
            ${field('Policy start date', 'policy_start_date', row.policy_start_date || '', 'date')}
            ${field('Policy end date', 'policy_end_date', row.policy_end_date || '', 'date')}
            <label class="admin-field">Internal review notes<textarea name="internal_notes">${escapeHtml(row.internal_notes || '')}</textarea></label>
            <label class="admin-field">Additional information requested<textarea name="information_requested">${escapeHtml(row.information_requested || '')}</textarea></label>
            <label class="admin-field">Decision reason (required for rejection)<textarea name="reason">${escapeHtml(row.review_reason || row.reason || '')}</textarea></label>
            <section id="recordHistory" class="record-history"><h3>Application history</h3><p class="muted">Loading…</p></section>
            <div class="dialog-actions"><button type="button" class="btn secondary" data-close-dialog>Cancel</button><button class="btn" type="submit">Save review</button></div>
        </form>`;
        dialog.showModal();
        loadRecordHistory('application', row.id);
        byId('reviewForm').addEventListener('submit', async (event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const payload = { status: form.get('status') };
            for (const key of ['requested_coverage','coverage_limit','deductible','premium_amount']) {
                const value = form.get(key);
                if (value !== '') payload[key] = Number(value);
            }
            for (const key of ['compensation_method','policy_start_date','policy_end_date','internal_notes','information_requested','reason']) {
                const value = String(form.get(key) || '').trim();
                if (value) payload[key] = value;
            }
            if (payload.status === 'rejected' && !payload.reason) {
                showMessage('A rejection reason is required.');
                return;
            }
            await submitDialog(() => API.reviewApplication(row.id, payload), loadApplications);
        });
        dialog.querySelector('[data-close-dialog]').addEventListener('click', () => dialog.close());
    }

    async function openApplicationReview(row) {
        if (!row) return;
        const dialog = byId('recordDialog');
        dialog.innerHTML = '<div class="admin-dialog-form"><h2>Loading application…</h2></div>';
        dialog.showModal();
        try {
            const [detail, docsResult] = await Promise.all([
                API.getApplication(row.id), API.listApplicationDocuments(row.id)
            ]);
            const app = detail.application || detail;
            const documents = docsResult.documents || [];
            const esc = (value) => escapeHtml(value ?? '—');
            const documentRows = documents.length ? documents.map((doc) => `
                <li><span>${esc(doc.original_name || doc.filename)} · ${esc(doc.category)}</span>
                    <button type="button" class="btn secondary sm" data-private-document="${Number(doc.id)}">Preview</button></li>`).join('') : '<li>No application documents are attached.</li>';
            const geometry = app.land_geometry || app.land_geometry_json;
            const geojson = typeof geometry === 'string' ? (() => { try { return JSON.parse(geometry); } catch (_) { return null; } })() : geometry;
            dialog.innerHTML = `<form method="dialog" id="reviewForm" class="admin-dialog-form application-review-dialog">
                <h2>${esc(app.application_ref || `BALI-${String(app.id).padStart(8, '0')}`)} · ${esc(workflowLabel(app))}</h2>
                <section class="review-detail"><h3>Farmer information</h3>
                    <p><b>${esc(app.legal_name || app.farmer_name || app.full_name)}</b> · ${esc(app.phone)} · ${esc(app.farmer_email)}</p>
                    <p>${esc(app.province)} · ${esc(app.district)} · ${esc(app.municipality)} · Ward ${esc(app.ward)} · ${esc(app.address || app.farmer_address)}</p>
                    <p>Land arrangement: ${esc(app.ownership_type)} · Kitta: ${esc(app.kitta_number)}</p></section>
                <section class="review-detail"><h3>Crop and farmland</h3>
                    <p>${esc(app.crop_name)} ${app.crop_variety ? `(${esc(app.crop_variety)})` : ''} · ${esc(app.farming_type)}</p>
                    <p>Planting ${date(app.planting_date)} · harvest ${date(app.harvest_date)} · ${esc(app.season)}</p>
                    <p>Declared area ${esc(app.land_area)} ${esc(app.area_unit)} · GIS area ${esc(app.gis_area ?? 'Not available')}</p>
                    <p>Crop value ${money(app.crop_value)} · requested coverage ${money(app.requested_coverage)}</p>
                    <div id="reviewMap" class="review-map" aria-label="Saved farmland geometry"></div>
                    <p class="muted">Saved geometry is farmer supplied and is not cadastral verification.</p></section>
                <section class="review-detail"><h3>Insurance quotation</h3>
                    <p>Estimated premium ${money(app.estimated_premium)} · estimated subsidy ${money(app.estimated_subsidy)} · estimated contribution ${money(app.estimated_farmer_contribution)}</p>
                    ${app.approved_quote_json ? `<p><b>Confirmed demo premium ${money(app.approved_premium)} · subsidy ${money(app.approved_subsidy)} · farmer contribution ${money(app.approved_farmer_contribution)}</b></p>` : '<p class="muted">No approved quotation yet.</p>'}</section>
                <section class="review-detail"><h3>Documents</h3><ul class="review-documents">${documentRows}</ul></section>
                ${app.information_requested ? `<section class="review-detail"><h3>Information requested from farmer</h3><p>${esc(app.information_requested)}</p></section>` : ''}
                <label class="admin-field">Review action<select name="action" required>
                    <option value="start_review">Start / continue review</option><option value="request_information">Request additional information</option>
                    <option value="approve" ${app.workflow_status !== 'UNDER_REVIEW' ? 'disabled' : ''}>Approve application</option><option value="reject">Reject application</option>
                </select></label>
                <label class="admin-field">Parcel verification<select name="land_verification_status">
                    ${['pending','verified','rejected'].map((status) => `<option value="${status}" ${status === (app.land_verification_status || 'pending') ? 'selected' : ''}>${titleCase(status)}</option>`).join('')}
                </select></label>
                <p class="muted">A Kitta number and farmer documents are evidence for review, not proof by themselves. Record the officer’s manual decision here.</p>
                <label class="admin-field">Review notes<textarea name="internal_notes">${esc(app.internal_notes || '')}</textarea></label>
                <label class="admin-field">Information requested<textarea name="information_requested">${esc(app.information_requested || '')}</textarea></label>
                <label class="admin-field">Decision reason (required for rejection and subsidy decline)<textarea name="reason">${esc(app.review_reason || '')}</textarea></label>
                <label class="admin-field"><span><input type="checkbox" name="confirm_subsidy"> Confirm the configured demo subsidy eligibility for this application</span></label>
                <p class="muted">Approval recalculates the premium using the active server product rule. Any subsidy confirmation is subject to the configured rule. This is a demo quotation; payment and insurance activation are not part of this phase.</p>
                <section id="recordHistory" class="record-history"><h3>Application history</h3><p class="muted">Loading…</p></section>
                <div class="dialog-actions"><button type="button" class="btn secondary" data-close-dialog>Close</button><button class="btn" type="submit">Save review</button></div>
            </form>`;
            const mapNode = dialog.querySelector('#reviewMap');
            if (geojson && window.L && mapNode) {
                const map = L.map(mapNode).setView([28.2, 84.0], 7);
                L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap contributors' }).addTo(map);
                const layer = L.geoJSON(geojson).addTo(map);
                if (layer.getBounds().isValid()) map.fitBounds(layer.getBounds(), { padding: [12, 12] });
                dialog.addEventListener('close', () => map.remove(), { once: true });
            } else if (mapNode) mapNode.textContent = 'No saved farmland geometry is available.';
            dialog.querySelectorAll('[data-private-document]').forEach((button) => button.addEventListener('click', async () => {
                const tab = window.open('about:blank', '_blank');
                if (!tab) return showMessage('Allow pop-ups to preview this private document.');
                tab.opener = null;
                try {
                    const url = await API.previewApplicationDocument(button.dataset.privateDocument);
                    tab.location = url;
                    setTimeout(() => URL.revokeObjectURL(url), 60000);
                } catch (error) { tab.close(); showMessage(error.message); }
            }));
            loadRecordHistory('application', app.id);
            dialog.querySelector('#reviewForm').addEventListener('submit', async (event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                const action = form.get('action');
                const payload = {
                    status: action === 'reject' ? 'rejected' : (action === 'start_review' || action === 'request_information') ? 'under_review' : 'approved',
                    internal_notes: String(form.get('internal_notes') || '').trim() || null,
                    confirm_subsidy: action === 'approve' ? form.get('confirm_subsidy') === 'on' : null
                };
                const parcelStatus = String(form.get('land_verification_status'));
                if (parcelStatus !== (app.land_verification_status || 'pending')) {
                    const parcelPayload = { status: parcelStatus };
                    if (reason) parcelPayload.reason = reason;
                    try { await API.updateApplicationLandVerification(app.id, parcelPayload); }
                    catch (error) { showMessage(error.message); return; }
                }
                const requested = String(form.get('information_requested') || '').trim();
                if (action === 'request_information') payload.information_requested = requested;
                const reason = String(form.get('reason') || '').trim();
                if (reason) payload.reason = reason;
                if (action === 'request_information' && !requested) return showMessage('Describe the information required from the farmer.');
                if (action === 'reject' && !reason) return showMessage('A rejection reason is required.');
                if (action === 'approve' && !confirm('Approve using the current configured demo quote?')) return;
                await submitDialog(() => API.reviewApplication(app.id, payload), loadApplications);
            });
            dialog.querySelector('[data-close-dialog]').addEventListener('click', () => dialog.close());
        } catch (error) {
            dialog.innerHTML = `<div class="admin-dialog-form"><h2>Could not load application</h2><p>${escapeHtml(error.message)}</p><button type="button" class="btn secondary" data-close-dialog>Close</button></div>`;
            dialog.querySelector('[data-close-dialog]').addEventListener('click', () => dialog.close());
        }
    }

    function openClaimReview(row) {
        const dialog = byId('recordDialog');
        const paymentStatus = row.payment_status || 'not_paid';
        const hasConfiguredRule = row.compensation_method === 'loss_capped_after_deductible' &&
            row.coverage_limit !== null && row.coverage_limit !== undefined;
        dialog.innerHTML = `<form method="dialog" id="reviewForm" class="admin-dialog-form">
            <h2>Inspect claim CLM-${row.id}</h2>
            <p>${escapeHtml(row.full_name)} · application ${escapeHtml(row.application_id)} · ${escapeHtml(row.damage_reason)}</p>
            <p>${date(row.damage_date)} · requested ${money(row.requested_amount)}</p>
            <p class="muted">${escapeHtml(row.description || 'No incident description provided.')}</p>
            ${row.has_evidence ? `<div class="evidence-box">
                <button type="button" class="btn secondary sm" id="loadClaimEvidence">View supporting photo</button>
                <img id="claimEvidencePreview" alt="Claim damage evidence" hidden>
            </div>` : '<p class="muted">No supporting photo is attached to this claim.</p>'}
            <label class="admin-field">Decision / workflow status<select name="status" required>
                ${['pending','under_review','inspection_required','approved','rejected','resolved'].map((item) => `<option value="${item}" ${item === row.status ? 'selected' : ''}>${titleCase(item)}</option>`).join('')}
            </select></label>
            ${field('Reported damage (%)', 'reported_damage_percent', row.reported_damage_percent ?? '', 'number', 'min="0" max="100" step="0.01"')}
            ${field('Verified damage (%)', 'verified_damage_percent', row.verified_damage_percent ?? '', 'number', 'min="0" max="100" step="0.01"')}
            ${field('Reported affected area', 'affected_area', row.affected_area ?? '', 'number', 'min="0" step="0.01"')}
            ${field('Verified affected area', 'verified_affected_area', row.verified_affected_area ?? '', 'number', 'min="0" step="0.01"')}
            ${field('Verified damage amount', 'verified_damage_amount', row.verified_damage_amount ?? '', 'number', 'min="0" step="0.01"')}
            ${field('Proposed compensation (estimate until approved)', 'proposed_compensation', row.proposed_compensation ?? '', 'number', 'min="0" step="0.01"')}
            ${hasConfiguredRule ? `<div class="estimate-box">
                <b>Policy-rule estimate (not an approval)</b>
                <span>Verified damage amount minus deductible, capped at the configured coverage limit.</span>
                <output id="compensationEstimate">Enter a verified damage amount to calculate.</output>
                <button type="button" class="btn secondary sm" id="useCompensationEstimate" disabled>Use estimate</button>
                <small>Limit: ${money(row.coverage_limit)} · Deductible: ${money(row.deductible)}</small>
            </div>` : '<p class="muted">No supported configurable compensation rule is set for this policy. Enter a proposed amount only after manual assessment.</p>'}
            <label class="admin-field">Inspection findings<textarea name="inspection_findings">${escapeHtml(row.inspection_findings || '')}</textarea></label>
            <label class="admin-field"><span><input type="checkbox" name="policy_eligibility_confirmed"> Confirm this reported cause of loss is covered by the policy terms before approving.</span></label>
            <label class="admin-field">Decision reason (required for rejection)<textarea name="reason">${escapeHtml(row.rejection_reason || '')}</textarea></label>
            <label class="admin-field">Payment status<select name="payment_status">
                <option value="not_paid" ${paymentStatus !== 'paid' ? 'selected' : ''}>Not paid</option>
                <option value="paid" ${paymentStatus === 'paid' ? 'selected' : ''}>Paid</option>
            </select></label>
            ${field('Payment transaction reference', 'payment_reference', row.payment_reference || '')}
            <section id="recordHistory" class="record-history"><h3>Claim history</h3><p class="muted">Loading…</p></section>
            <div class="dialog-actions"><button type="button" class="btn secondary" data-close-dialog>Cancel</button><button class="btn" type="submit">Save inspection / decision</button></div>
        </form>`;
        dialog.showModal();
        loadRecordHistory('claim', row.id);
        const evidenceButton = byId('loadClaimEvidence');
        if (evidenceButton) {
            let imageUrl = null;
            dialog.addEventListener('close', () => {
                if (imageUrl) URL.revokeObjectURL(imageUrl);
            }, { once: true });
            evidenceButton.addEventListener('click', async () => {
                evidenceButton.disabled = true;
                try {
                    const blob = await API.adminClaimEvidence(row.id);
                    if (imageUrl) URL.revokeObjectURL(imageUrl);
                    imageUrl = URL.createObjectURL(blob);
                    const preview = dialog.querySelector('#claimEvidencePreview');
                    if (!dialog.open || !preview) {
                        URL.revokeObjectURL(imageUrl);
                        imageUrl = null;
                        return;
                    }
                    preview.src = imageUrl;
                    preview.hidden = false;
                } catch (error) {
                    showMessage(error.message);
                } finally {
                    evidenceButton.disabled = false;
                }
            });
        }
        if (hasConfiguredRule) {
            const amountInput = dialog.querySelector('[name="verified_damage_amount"]');
            const estimateOutput = byId('compensationEstimate');
            const useEstimateButton = byId('useCompensationEstimate');
            let estimate = null;
            const updateEstimate = () => {
                const verifiedLoss = Number(amountInput.value);
                if (!amountInput.value || !Number.isFinite(verifiedLoss) || verifiedLoss < 0) {
                    estimate = null;
                    estimateOutput.textContent = 'Enter a verified damage amount to calculate.';
                    useEstimateButton.disabled = true;
                    return;
                }
                const deductible = Number(row.deductible || 0);
                const limit = Number(row.coverage_limit);
                estimate = Math.min(Math.max(verifiedLoss - deductible, 0), limit);
                estimateOutput.textContent = `${money(estimate)} = min(max(${money(verifiedLoss)} − ${money(deductible)}, 0), ${money(limit)})`;
                useEstimateButton.disabled = false;
            };
            amountInput.addEventListener('input', updateEstimate);
            useEstimateButton.addEventListener('click', () => {
                if (estimate !== null) dialog.querySelector('[name="proposed_compensation"]').value = estimate.toFixed(2);
            });
            updateEstimate();
        }
        byId('reviewForm').addEventListener('submit', async (event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const payload = { status: form.get('status'), payment_status: form.get('payment_status'), policy_eligibility_confirmed: form.get('policy_eligibility_confirmed') === 'on' };
            for (const key of ['reported_damage_percent','verified_damage_percent','affected_area','verified_affected_area','verified_damage_amount','proposed_compensation']) {
                const value = form.get(key);
                if (value !== '') payload[key] = Number(value);
            }
            for (const key of ['inspection_findings','reason','payment_reference']) {
                const value = String(form.get(key) || '').trim();
                if (value) payload[key] = value;
            }
            if (payload.status === 'rejected' && !payload.reason) {
                showMessage('A rejection reason is required.');
                return;
            }
            if (payload.payment_status === 'paid' && !payload.payment_reference) {
                showMessage('Enter a transaction reference before recording payment.');
                return;
            }
            await submitDialog(() => API.reviewClaim(row.id, payload), loadClaims);
        });
        dialog.querySelector('[data-close-dialog]').addEventListener('click', () => dialog.close());
    }

    async function submitDialog(operation, refresh) {
        try {
            await operation();
            byId('recordDialog').close();
            showMessage('Changes saved successfully.', 'success');
            await refresh();
            await loadOverview();
        } catch (error) { showMessage(error.message); }
    }

    async function loadRecordHistory(entityType, entityId) {
        const container = byId('recordHistory');
        if (!container) return;
        try {
            const result = await API.adminAudit({
                entity_type: entityType,
                entity_id: entityId,
                limit: 100
            });
            container.innerHTML = result.events?.length
                ? `<h3>${escapeHtml(titleCase(entityType))} history</h3><ul>${result.events.map((event) => `
                    <li><b>${escapeHtml(titleCase(event.action))}</b>
                        <span>${escapeHtml(event.actor_name || '')} · ${escapeHtml(event.previous_status || '—')} → ${escapeHtml(event.new_status || '—')}</span>
                        ${event.reason ? `<small>${escapeHtml(event.reason)}</small>` : ''}
                        ${event.details ? `<small>${escapeHtml(event.details)}</small>` : ''}
                        <time>${escapeHtml(String(event.created_at || '').replace('T', ' '))}</time>
                    </li>`).join('')}</ul>`
                : `<h3>${escapeHtml(titleCase(entityType))} history</h3><p class="muted">No review history recorded.</p>`;
        } catch (error) {
            container.innerHTML = `<h3>History</h3><p class="muted">${escapeHtml(error.message)}</p>`;
        }
    }

    function renderPager(containerId, total, offset, changePage) {
        const container = byId(containerId);
        const lastPage = Math.max(0, Math.ceil(total / state.pageSize) - 1) * state.pageSize;
        container.innerHTML = `<span>${total ? offset + 1 : 0}–${Math.min(offset + state.pageSize, total)} of ${total}</span>
            <div><button class="btn secondary sm" ${offset === 0 ? 'disabled' : ''} data-prev>Previous</button>
            <button class="btn secondary sm" ${offset >= lastPage ? 'disabled' : ''} data-next>Next</button></div>`;
        container.querySelector('[data-prev]').addEventListener('click', () => changePage(Math.max(0, offset - state.pageSize)));
        container.querySelector('[data-next]').addEventListener('click', () => changePage(Math.min(lastPage, offset + state.pageSize)));
    }

    async function loadAudit() {
        const data = await API.adminAudit({ limit: 100 });
        byId('auditTable').innerHTML = data.events?.length ? `
            <div class="table-wrap"><table><thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Record</th><th>Details</th></tr></thead><tbody>
            ${data.events.map((row) => `<tr><td>${date(row.created_at)}</td><td>${escapeHtml(row.actor_name || row.actor_id || '')}</td>
                <td>${escapeHtml(row.action)}</td><td>${escapeHtml(row.entity_type)} #${escapeHtml(row.entity_id)}</td>
                <td>${escapeHtml(row.details || '')}</td></tr>`).join('')}</tbody></table></div>`
            : '<p class="muted">No audit records have been created.</p>';
    }

    async function loadReports() {
        const filters = {};
        if (byId('reportStart').value) filters.start_date = byId('reportStart').value;
        if (byId('reportEnd').value) filters.end_date = byId('reportEnd').value;
        state.reports = await API.adminReports(filters);
        const apps = state.reports.applications || [];
        const claims = state.reports.claims || [];
        const farmers = state.reports.farmers || [];
        const verifications = state.reports.verifications || [];
        const approvedClaims = claims.filter((claim) => claim.status === 'approved' || claim.status === 'resolved');
        const timedClaims = claims.filter((claim) => claim.created_at && claim.reviewed_at)
            .map((claim) => (new Date(claim.reviewed_at) - new Date(claim.created_at)) / 86400000)
            .filter((days) => Number.isFinite(days) && days >= 0);
        const averageDays = timedClaims.length
            ? `${(timedClaims.reduce((sum, days) => sum + days, 0) / timedClaims.length).toFixed(1)} days`
            : 'No completed reviews';
        byId('reportSummary').innerHTML = `
            <article class="admin-card"><span>Applications in range</span><strong>${apps.length}</strong></article>
            <article class="admin-card"><span>Farmer registrations</span><strong>${farmers.length}</strong></article>
            <article class="admin-card"><span>Registrations pending verification</span><strong>${farmers.filter((f) => f.verification_status === 'pending').length}</strong></article>
            <article class="admin-card"><span>Verification decisions</span><strong>${verifications.length}</strong></article>
            <article class="admin-card"><span>Approved / rejected applications</span><strong>${apps.filter((a) => a.status === 'approved').length} / ${apps.filter((a) => a.status === 'rejected').length}</strong></article>
            <article class="admin-card"><span>Claims in range</span><strong>${claims.length}</strong></article>
            <article class="admin-card"><span>Requested claim amount</span><strong>${money(claims.reduce((sum, c) => sum + Number(c.requested_amount || 0), 0))}</strong></article>
            <article class="admin-card"><span>Approved compensation</span><strong>${money(approvedClaims.reduce((sum, c) => sum + Number(c.proposed_compensation || 0), 0))}</strong></article>
            <article class="admin-card"><span>Average claim processing</span><strong>${escapeHtml(averageDays)}</strong></article>
            <article class="admin-card"><span>Pending applications</span><strong>${apps.filter((a) => a.status === 'pending').length}</strong></article>`;
        byId('reportBreakdown').innerHTML = `
            <h3>Applications by crop</h3>${groupList(apps, 'crop_name')}
            <h3>Applications by location</h3>${groupList(apps, 'address')}
            <h3>Claims by damage cause</h3>${groupList(claims, 'damage_reason')}
            <h3>Farmer verification decisions</h3>${groupList(verifications, 'new_status')}`;
        if (state.reports.truncated) showMessage('Report results are limited to 5,000 rows per record type. Narrow the date range for a complete export.', 'warning');
    }

    function groupList(rows, fieldName) {
        const groups = rows.reduce((counts, row) => {
            const key = row[fieldName] || 'Unspecified';
            counts[key] = (counts[key] || 0) + 1;
            return counts;
        }, {});
        const entries = Object.entries(groups).sort((a, b) => b[1] - a[1]);
        return entries.length
            ? `<ul class="report-list">${entries.map(([name, count]) => `<li><span>${escapeHtml(name)}</span><b>${count}</b></li>`).join('')}</ul>`
            : '<p class="muted">No records in this period.</p>';
    }

    function exportReports() {
        if (!state.reports) return showMessage('Load a report before exporting it.');
        const data = [
            ...state.reports.applications.map((row) => ({ report_type: 'application', ...row })),
            ...state.reports.claims.map((row) => ({ report_type: 'claim', ...row })),
            ...(state.reports.farmers || []).map((row) => ({ report_type: 'farmer', ...row })),
            ...(state.reports.verifications || []).map((row) => ({ report_type: 'verification', ...row }))
        ];
        if (!data.length) return showMessage('There are no rows to export.', 'warning');
        const headers = [...new Set(data.flatMap((row) => Object.keys(row)))];
        const csv = [headers, ...data.map((row) => headers.map((header) => row[header] ?? ''))]
            .map((row) => row.map((value) => {
                const text = String(value);
                const safe = /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
                return `"${safe.replace(/"/g, '""')}"`;
            }).join(','))
            .join('\r\n');
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        link.download = 'insurance-report.csv';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }

    async function loadSection(loader) {
        clearMessage();
        try { await loader(); }
        catch (error) { showMessage(error.message); }
    }

    function showSection(section) {
        if (section === 'products' && !window.adminIsAdmin) return;
        document.querySelectorAll('[data-admin-section]').forEach((panel) => {
            panel.hidden = panel.dataset.adminSection !== section;
        });
        document.querySelectorAll('[data-admin-nav]').forEach((link) => {
            link.classList.toggle('active', link.dataset.adminNav === section);
        });
        const loaders = {
            overview: loadOverview,
            applications: loadApplications,
            policies: loadPolicies,
            claims: loadClaims,
            farmers: loadFarmers,
            products: loadInsuranceProducts,
            reports: loadReports,
            audit: loadAudit
        };
        if (loaders[section]) loadSection(loaders[section]);
    }

    function initFilters() {
        for (const [section, load] of [
            ['applications', loadApplications], ['claims', loadClaims], ['farmers', loadFarmers],
            ['policies', loadPolicies]
        ]) {
            const prefix = section === 'applications' ? 'app' : section === 'claims' ? 'claim' :
                section === 'farmers' ? 'farmer' : 'policy';
            const form = byId(`${prefix}Filters`);
            form.addEventListener('submit', (event) => {
                event.preventDefault();
                state[`${section === 'applications' ? 'application' : section === 'claims' ? 'claim' : section === 'farmers' ? 'farmer' : 'policy'}Offset`] = 0;
                loadSection(load);
            });
        }
    }

    document.addEventListener('DOMContentLoaded', async () => {
        const user = typeof checkSessionAuth === 'function'
            ? await checkSessionAuth()
            : (typeof getCurrentUser === 'function' ? getCurrentUser() : null);
        if (!user || !['admin', 'insurance_officer'].includes(user.role)) {
            window.location.replace('login.html?redirect=admin.html&msg=admin_required');
            return;
        }
        window.adminIsAdmin = user.role === 'admin';
        byId('insuranceProductForm').hidden = !window.adminIsAdmin;
        document.querySelector('[data-admin-nav="products"]').hidden = !window.adminIsAdmin;
        byId('staffName').textContent = user.name || 'Insurance staff';
        initFilters();
        byId('insuranceProductForm').addEventListener('submit', saveInsuranceProduct);
        byId('resetInsuranceProduct').addEventListener('click', resetInsuranceProductForm);
        resetInsuranceProductForm();
        document.querySelectorAll('[data-admin-nav]').forEach((link) =>
            link.addEventListener('click', (event) => {
                event.preventDefault();
                showSection(link.dataset.adminNav);
            })
        );
        byId('reportForm').addEventListener('submit', (event) => {
            event.preventDefault();
            loadSection(loadReports);
        });
        byId('exportReports').addEventListener('click', exportReports);
        showSection('overview');
    });
})();
