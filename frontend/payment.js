(() => {
    const params = new URLSearchParams(location.search);
    const applicationId = Number(params.get('appId'));
    const message = document.getElementById('paymentMessage');
    const card = document.getElementById('paymentCard');
    const escape = (value) => String(value ?? '—').replace(/[&<>"']/g, (char) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
    const money = (amount) => `NPR ${Number(amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const approvedMoney = (amount) => amount === null || amount === undefined ? 'Not approved' : money(amount);
    let current = null;

    function render(summary) {
        current = summary;
        const app = summary.application;
        let quote = {};
        try { quote = JSON.parse(app.approved_quote_json || '{}'); } catch (_) {}
        document.getElementById('paymentSummary').innerHTML = [
            ['Application reference', app.application_ref],
            ['Insurance provider', `${app.provider_name || quote.provider?.name || 'Balibima Demo Insurance Partner'} (fictional)`],
            ['Crop type', app.crop_name],
            ['Approved insured value', approvedMoney(app.crop_value ?? app.requested_coverage)],
            ['Final insurance premium', approvedMoney(app.approved_premium)],
            ['Approved subsidy', approvedMoney(app.approved_subsidy)],
            ['Farmer payable amount', approvedMoney(app.approved_farmer_contribution)],
            ['Application status', String(app.workflow_status || 'Unknown').replace(/_/g, ' ')]
        ].map(([label, value]) => `<dt>${escape(label)}</dt><dd>${escape(value)}</dd>`).join('');
        document.getElementById('simulationControls').hidden = !summary.simulation_enabled || app.workflow_status !== 'APPROVED_AWAITING_PAYMENT';
        document.getElementById('paymentResults').innerHTML = (summary.payments || []).length
            ? `<h3>Payment attempts · DEMO</h3>${summary.payments.map((payment) => `<article class="payment-attempt"><p><b>${escape(payment.status)}</b> · ${money(payment.amount)} ${escape(payment.currency)} · ${escape(payment.payment_mode)}</p><p>Reference: ${escape(payment.payment_reference)}${payment.receipt_reference ? ` · Receipt: ${escape(payment.receipt_reference)}` : ''}</p><p>Created ${escape(payment.created_at)}${payment.confirmed_at ? ` · Confirmed ${escape(payment.confirmed_at)}` : ''}</p></article>`).join('')}`
            : '<p class="hint">No payment attempts recorded.</p>';
        card.hidden = false;
        if (!summary.simulation_enabled) message.textContent = 'Simulation is disabled. Enable it only in a local development environment.';
        else if (app.workflow_status === 'PAID_AWAITING_ISSUANCE') message.textContent = 'Demo payment recorded. The application is paid and awaiting issuance; insurance coverage is not active.';
        else if (app.workflow_status !== 'APPROVED_AWAITING_PAYMENT') message.textContent = 'Payment is available only for approved applications awaiting payment.';
        else message.textContent = 'Review the backend-approved amount. This is a simulation; no money will move.';
    }

    async function load() {
        if (!Number.isSafeInteger(applicationId) || applicationId < 1) { message.textContent = 'A valid application reference is required.'; return; }
        try { render(await API.paymentSummary(applicationId)); }
        catch (error) { message.textContent = error.message; }
    }

    document.getElementById('simulatePayment').addEventListener('click', async (event) => {
        if (!current || !current.simulation_enabled) return;
        const button = event.currentTarget;
        button.disabled = true;
        const attemptId = crypto.randomUUID();
        try {
            const result = await API.simulateDemoPayment(applicationId, {
                attempt_id: attemptId,
                outcome: document.getElementById('simulationOutcome').value
            });
            if (result.payment.status === 'SUCCESS') message.textContent = `Successful DEMO payment recorded. Receipt ${result.payment.receipt_reference}. No money was transferred; coverage is not active.`;
            else if (result.payment.status === 'FAILED') message.textContent = 'The simulated payment failed. The approved application is unchanged; you may try another simulation.';
            else message.textContent = 'The simulated payment was cancelled. The approved application is unchanged.';
            await load();
        } catch (error) { message.textContent = error.message; }
        finally { button.disabled = false; }
    });

    load();
})();
