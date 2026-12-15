(() => {
    const policyId = Number(new URLSearchParams(location.search).get('id'));
    const message = document.getElementById('policyMessage');
    const escape = (value) => String(value ?? '—').replace(/[&<>"']/g, (char) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
    let policy = null;
    async function load() {
        if (!Number.isSafeInteger(policyId) || policyId < 1) { message.textContent = 'A valid policy reference is required.'; return; }
        try {
            const result = await API.getDemoPolicy(policyId);
            policy = result.policy;
            document.getElementById('policyReference').textContent = policy.policy_reference;
            document.getElementById('policyDetails').innerHTML = [
                ['Application reference', policy.application_reference], ['Farmer', policy.farmer_name], ['Phone', policy.farmer_phone],
                ['Provider', `${policy.provider_name} (fictional demonstration provider)`], ['Crop', policy.crop_name], ['Location', policy.location],
                ['Land area', `${policy.land_area} ${policy.area_unit}`], ['Insured value', `NPR ${Number(policy.insured_value).toLocaleString()}`],
                ['Final premium', `NPR ${Number(policy.premium).toLocaleString()}`], ['Approved subsidy', `NPR ${Number(policy.subsidy).toLocaleString()}`],
                ['Farmer contribution', `NPR ${Number(policy.farmer_contribution).toLocaleString()}`], ['Payment mode', 'DEMO_SIMULATION'],
                ['Payment reference', policy.payment_reference], ['Coverage dates', `${policy.coverage_start_date} to ${policy.coverage_end_date}`],
                ['Policy status', String(policy.policy_status).replace(/_/g, ' ')], ['Issued date', policy.issued_at]
            ].map(([label, value]) => `<dt>${escape(label)}</dt><dd>${escape(value)}</dd>`).join('');
            document.getElementById('policyConditions').textContent = policy.conditions_summary;
            document.getElementById('viewPaymentReceipt').href = `payment.html?appId=${policy.application_id}#paymentResults`;
            document.getElementById('policyCard').hidden = false;
            message.textContent = result.document_disclaimer || 'Demonstration only.';
        } catch (error) { message.textContent = error.message; }
    }
    document.getElementById('downloadPolicy').addEventListener('click', async (event) => {
        if (!policy) return;
        const button = event.currentTarget; button.disabled = true;
        try {
            const blob = await API.downloadDemoPolicy(policy.id);
            const url = URL.createObjectURL(blob); const link = document.createElement('a');
            link.href = url; link.download = `${policy.policy_reference}.pdf`; link.click();
            setTimeout(() => URL.revokeObjectURL(url), 30000);
        } catch (error) { message.textContent = error.message; }
        finally { button.disabled = false; }
    });
    load();
})();
