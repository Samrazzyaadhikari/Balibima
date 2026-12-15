/* Builds the six-step experience around existing application controls and map. */
(function () {
    const form = document.getElementById('applicationForm');
    if (!form) return;
    form.dataset.wizard = 'true';

    const originalNodes = [...form.children];
    const stepTitles = [
        ['Farmer information', 'किसानको विवरण'],
        ['Crop information', 'बालीको विवरण'],
        ['Farmland', 'कृषि भूमि'],
        ['Insurance cost', 'बीमा लागत'],
        ['Documents', 'कागजात'],
        ['Review and submit', 'समीक्षा र पेश']
    ];
    const steps = stepTitles.map(([title, nepali], index) => {
        const section = document.createElement('section');
        section.className = 'application-step';
        section.dataset.step = String(index + 1);
        section.hidden = index !== 0;
        section.setAttribute('aria-labelledby', `application-step-title-${index + 1}`);
        section.innerHTML = `<h2 id="application-step-title-${index + 1}">${title} <span lang="ne">/ ${nepali}</span></h2>`;
        form.append(section);
        return section;
    });
    const progress = document.createElement('ol');
    progress.className = 'application-progress';
    progress.setAttribute('aria-label', 'Application progress');
    stepTitles.forEach(([title], index) => {
        const item = document.createElement('li');
        item.innerHTML = `<span class="progress-number">${index + 1}</span><span>${title}</span>`;
        item.setAttribute('aria-current', index === 0 ? 'step' : 'false');
        progress.append(item);
    });
    form.before(progress);

    const stepFor = {
        farmerName: 0, phone: 0, location: 0, province: 0, district: 0, municipality: 0, ward: 0, kittaNumber: 0, ownershipType: 0,
        crop: 1, cropVariety: 1, farmingType: 1, plantingDate: 1, harvestDate: 1, cropValue: 1, season: 1, notes: 1,
        area: 2, areaUnit: 2, landCoordinates: 2,
        landDocuments: 4
    };
    const wrappers = new Set();
    originalNodes.forEach((node) => {
        if (!(node instanceof HTMLElement)) return;
        const field = node.querySelector('[name]');
        const name = field?.name;
        if (name && Object.hasOwn(stepFor, name)) {
            const wrapper = field.closest('.land-plot-section') || field.closest('div');
            if (wrapper && !wrappers.has(wrapper)) {
                steps[stepFor[name]].append(wrapper);
                wrappers.add(wrapper);
            }
        } else if (node.id === 'subsidyEstimator') {
            node.remove();
        } else if (node.id === 'applicationMessage') {
            steps[5].append(node);
        }
    });
    originalNodes.forEach((node) => { if (node.parentElement === form) node.remove(); });

    const addField = (step, { name, label, type = 'text', required = false, options = null, help = '' }) => {
        const box = document.createElement('div');
        const id = `application-${name}`;
        const labelEl = document.createElement('label');
        labelEl.htmlFor = id;
        const nepaliLabels = {province:'प्रदेश',cropVariety:'जात',farmingType:'खेतीको प्रकार'};
        labelEl.textContent = `${label}${nepaliLabels[name] ? ` / ${nepaliLabels[name]}` : ''}${required ? ' *' : ''}`;
        let field;
        if (options) {
            field = document.createElement('select');
            field.innerHTML = `<option value="">Select</option>${options.map(([value, text]) => `<option value="${value}">${text}</option>`).join('')}`;
        } else {
            field = document.createElement('input');
            field.type = type;
        }
        field.id = id;
        field.name = name;
        field.required = required;
        field.autocomplete = name === 'phone' ? 'tel' : name === 'farmerName' ? 'name' : 'off';
        if (name === 'farmerName') field.maxLength = 150;
        if (name === 'province') {
            field.innerHTML = `<option value="">Select province</option>${['Koshi','Madhesh','Bagmati','Gandaki','Lumbini','Karnali','Sudurpashchim'].map((p) => `<option>${p} Province</option>`).join('')}`;
        }
        box.append(labelEl, field);
        if (help) {
            const hint = document.createElement('small');
            hint.className = 'hint'; hint.textContent = help; box.append(hint);
        }
        steps[step].append(box);
        return field;
    };

    const province = addField(0, { name: 'province', label: 'Province', required: true });
    const identityBox = document.createElement('div');
    identityBox.className = 'full';
    identityBox.innerHTML = '<label for="identityDocuments">Identity document / परिचयपत्र *</label><input id="identityDocuments" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple><small class="hint">Government identity document; PDF or image, up to 10 MB per file. An authorized reviewer verifies it.</small><div id="identityDocumentList" class="uploaded-document-list" aria-live="polite"></div>';
    steps[4].append(identityBox);

    const cropVariety = addField(1, { name: 'cropVariety', label: 'Crop variety', required: false });
    const farmingType = addField(1, { name: 'farmingType', label: 'Farming type', required: true, options: [['open_field','Open field'],['greenhouse','Greenhouse'],['orchard','Orchard'],['other','Other']] });
    const harvestInput = form.elements.namedItem('harvestDate');
    if (harvestInput) harvestInput.required = true;
    const productsBox = document.createElement('div');
    productsBox.className = 'full';
    productsBox.innerHTML = '<label for="insuranceProduct">Configured insurance product / बीमा योजना *</label><select id="insuranceProduct" required disabled><option value="">Choose a crop to load products</option></select><small class="hint">Products are loaded from the Balibima backend for your selected crop. All costs are estimates; the displayed demo rates are prototype assumptions, not official insurance terms.</small><p id="productAvailability" class="wizard-message" role="status" aria-live="polite" hidden></p><div id="quoteBreakdown" class="quote-breakdown" aria-live="polite">Choose a crop, location, area and product to request an estimate.</div>';
    steps[3].append(productsBox);

    const reviewBox = document.createElement('div');
    reviewBox.className = 'full';
    reviewBox.innerHTML = '<div id="applicationReview" class="application-review"></div><label class="consent-line"><input id="applicationConsent" type="checkbox" required><span>I confirm that the information and documents provided are accurate to the best of my knowledge. / मैले दिएको विवरण र कागजात सही छन् भनी पुष्टि गर्छु।<br>I understand submission is not proof of land ownership and does not activate insurance coverage. / आवेदन पेश हुँदैमा जग्गाको स्वामित्व पुष्टि वा बीमा सक्रिय हुँदैन।</span></label><div id="wizardMessage" class="wizard-message" role="status" aria-live="polite"></div><div id="submissionSuccess" class="submission-success" hidden></div>';
    steps[5].append(reviewBox);

    const nav = document.createElement('div');
    nav.className = 'application-step-controls';
    nav.innerHTML = '<button type="button" class="btn secondary" id="wizardPrevious">Previous</button><span id="draftStatus" role="status" aria-live="polite">Draft will save as you go.</span><button type="button" class="btn" id="wizardNext">Next</button><button type="submit" class="btn" id="wizardSubmit" hidden>Submit Application</button>';
    form.append(nav);
    form.addEventListener('submit', (event) => event.preventDefault());

    window.initApplicationWizard = async function () {
        const user = await API.currentUser().catch(() => (typeof getCurrentUser === 'function' ? getCurrentUser() : null));
        if (!user) return;
        const field = (name) => form.elements.namedItem(name);
        field('farmerName').value ||= user.name || '';
        field('phone').value ||= user.phone || '';
        field('location').value ||= user.location || '';
        field('farmerName').readOnly = !new URLSearchParams(location.search).has('correction');
        field('phone').readOnly = true;
        const params = new URLSearchParams(location.search);
        if (params.has('crop')) field('crop').value = params.get('crop');
        if (params.has('val')) field('cropValue').value = params.get('val');
        if (params.has('area')) field('area').value = params.get('area');
        if (params.has('unit')) field('areaUnit').value = params.get('unit');

        let stepIndex = 0;
        let draftId = null;
        let saveTimer = 0;
        let saveChain = Promise.resolve();
        let documents = [];
        let latestQuote = null;
        let products = [];
        let correctionApplication = null;
        const correctionId = Number(new URLSearchParams(location.search).get('correction')) || null;
        const message = document.getElementById('wizardMessage');
        const draftStatus = document.getElementById('draftStatus');
        const selectedDocs = new Map();
        const showSubmissionSuccess = (application = {}) => {
            stepIndex = 5;
            steps.forEach((step,index)=>{step.hidden=index!==5;});
            [...progress.children].forEach((item,index)=>item.setAttribute('aria-current',index===5?'step':'false'));
            document.getElementById('wizardPrevious').hidden=true;
            document.getElementById('wizardNext').hidden=true;
            document.getElementById('wizardSubmit').hidden=true;
            steps[5].querySelectorAll(':scope > *').forEach((node) => { if (node !== reviewBox) node.hidden = true; });
            reviewBox.querySelector('#applicationReview').hidden = true;
            reviewBox.querySelector('.consent-line').hidden = true;
            message.hidden = true;
            const panel = document.getElementById('submissionSuccess');
            panel.hidden = false;
            panel.replaceChildren();
            const title = document.createElement('h2'); title.textContent = 'Application submitted';
            const copy = document.createElement('p'); copy.textContent = 'Your application has been submitted and is awaiting verification. Submission does not mean insurance coverage is active.';
            const ref = document.createElement('p'); ref.textContent = `Application reference: ${application.application_ref || 'Submitted'}`;
            const link = document.createElement('a'); link.className = 'btn'; link.href = 'dashboard.html'; link.textContent = 'View Application Status';
            const another = document.createElement('a'); another.className = 'btn secondary'; another.href = 'apply.html?new=1'; another.textContent = 'Start another application';
            panel.append(title, copy, ref, link, another);
            form.querySelectorAll('input,select,textarea,button').forEach((control) => { if (control !== another) control.disabled = true; });
        };
        const categories = [
            { input: document.querySelector('[name="landDocuments"]'), category: 'land_ownership', required: true, list: document.querySelector('[name="landDocuments"]')?.parentElement },
            { input: document.getElementById('identityDocuments'), category: 'identity', required: true, list: identityBox },
        ];
        const validFiles = (file) => {
            const allowed = ['image/jpeg','image/png','image/webp','application/pdf'];
            if (!allowed.includes(file.type)) throw new Error('Choose a JPEG, PNG, WebP, or PDF file.');
            if (!file.size || file.size > 10 * 1024 * 1024) throw new Error('Each file must be between 1 byte and 10 MB.');
        };
        const showDocumentLists = () => {
            categories.forEach(({category,list}) => {
                let target = category === 'identity' ? document.getElementById('identityDocumentList') : list?.querySelector('.uploaded-document-list');
                if (!target && list) { target = document.createElement('div'); target.className = 'uploaded-document-list'; list.append(target); }
                if (!target) return;
                target.replaceChildren();
                documents.filter((doc) => doc.category === category || (category === 'land_ownership' && doc.category === 'tenancy_authorization')).forEach((doc) => {
                    const row = document.createElement('div'); row.className = 'uploaded-document-row';
                    const name = document.createElement('span'); name.textContent = `${doc.original_name || doc.filename} · Uploaded`;
                    const preview = document.createElement('button'); preview.type = 'button'; preview.className = 'btn secondary sm'; preview.textContent = 'Preview';
                    preview.addEventListener('click', async () => {
                        const tab = window.open('about:blank', '_blank');
                        if (!tab) { message.textContent = 'Allow pop-ups to preview this private document.'; return; }
                        tab.opener = null;
                        try { tab.location = await API.previewApplicationDocument(doc.id); }
                        catch (error) { tab.close(); message.textContent = error.message; }
                    });
                    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'btn secondary sm'; remove.textContent = 'Remove';
                    remove.hidden = Boolean(correctionId);
                    remove.addEventListener('click', async () => {
                        try { await API.removeDraftDocument(draftId, doc.id); documents = documents.filter((item) => item.id !== doc.id); showDocumentLists(); queueSave(); }
                        catch (error) { message.textContent = error.message; }
                    });
                    const actions = document.createElement('div'); actions.className = 'document-actions'; actions.append(preview, remove);
                    row.append(name, actions); target.append(row);
                });
            });
        };
        const restoreGeometry = (geometry) => {
            const ring = geometry?.type === 'Polygon' ? geometry.coordinates?.[0] : null;
            if (ring?.length >= 4 && typeof currentPlotPoints !== 'undefined') {
                currentPlotPoints = ring.slice(0, -1).map(([lng, lat]) => [lat, lng]);
                if (typeof renderPlotLayers === 'function') renderPlotLayers();
            }
        };
        try {
            if (correctionId) {
                const response = await API.getApplication(correctionId);
                const application = response.application || response;
                correctionApplication = application;
                if (application.workflow_status !== 'ADDITIONAL_INFORMATION_REQUIRED') throw new Error('This application is not waiting for corrections.');
                draftId = correctionId;
                Object.entries({ farmerName:'legal_name', province:'province', location:'address', district:'district', municipality:'municipality', ward:'ward', kittaNumber:'kitta_number', ownershipType:'ownership_type', season:'season', crop:'crop_name', cropVariety:'crop_variety', farmingType:'farming_type', plantingDate:'planting_date', harvestDate:'harvest_date', area:'land_area', areaUnit:'area_unit', cropValue:'crop_value', notes:'notes' }).forEach(([name,key]) => { if (application[key] != null && field(name)) field(name).value = application[key]; });
                const geometry = application.land_geometry || (typeof application.land_geometry_json === 'string' ? JSON.parse(application.land_geometry_json) : null);
                restoreGeometry(geometry);
                const docs = await API.listApplicationDocuments(correctionId);
                documents = docs.documents || [];
                draftStatus.textContent = 'Correct the requested details, then resubmit for review.';
            } else {
            const { drafts } = await API.listApplicationDrafts();
            const draft = (drafts || []).find((item) => item.status === 'DRAFT');
            const lastSubmitted = (drafts || []).find((item) => item.status === 'SUBMITTED' && item.application_id);
            if (!draft && lastSubmitted && new URLSearchParams(location.search).get('new') !== '1') {
                const submittedDraft = await API.getApplicationDraft(lastSubmitted.id);
                const application = await API.getApplication(lastSubmitted.application_id);
                draftId = submittedDraft.id;
                draftStatus.textContent = 'This draft was already submitted.';
                showSubmissionSuccess(application);
                return;
            }
            if (draft) {
                const loaded = await API.getApplicationDraft(draft.id);
                draftId = loaded.id;
                const data = loaded.data || {};
                Object.entries({ farmerName:'legal_name', province:'province', location:'address', district:'district', municipality:'municipality', ward:'ward', kittaNumber:'kitta_number', ownershipType:'ownership_type', season:'season', crop:'crop_name', cropVariety:'crop_variety', farmingType:'farming_type', plantingDate:'planting_date', harvestDate:'harvest_date', area:'land_area', areaUnit:'area_unit', cropValue:'crop_value', notes:'notes' }).forEach(([name,key]) => { if (data[key] != null && field(name)) field(name).value = data[key]; });
                if (Number.isInteger(data.current_step)) stepIndex = Math.max(0, Math.min(5, data.current_step - 1));
                restoreGeometry(data.land_geometry);
                const docs = await API.listDraftDocuments(draftId);
                documents = docs.documents || [];
                draftStatus.textContent = 'Saved draft restored.';
            }
            }
        } catch (error) {
            draftStatus.textContent = 'Draft service is unavailable. Check your connection; your work will retry automatically.';
        }
        showDocumentLists();

        const buildPayload = () => {
            const get = (name) => field(name)?.value?.trim?.() ?? field(name)?.value ?? '';
            const payload = {
                legal_name:get('farmerName'), province:get('province'), address:get('location'), district:get('district'), municipality:get('municipality'), ward:get('ward'), kitta_number:get('kittaNumber'), ownership_type:get('ownershipType'), season:get('season'),
                crop_name:get('crop') === 'Other' ? get('cropVariety') : get('crop'), crop_variety:get('cropVariety') || null, farming_type:get('farmingType'), planting_date:get('plantingDate') || null, harvest_date:get('harvestDate') || null,
                land_area:Number(get('area')) || null, area_unit:get('areaUnit') || 'Ropani', crop_value:Number(get('cropValue')) || null, insurance_product_id:Number(productsBox.querySelector('select').value) || null,
                notes:get('notes') || null, current_step:stepIndex + 1
            };
            const coords = typeof currentPlotPoints !== 'undefined' ? currentPlotPoints : [];
            if (coords.length >= 3) payload.land_geometry = { type:'Polygon', coordinates:[[...coords.map(([lat,lng]) => [lng,lat]), [coords[0][1],coords[0][0]]]] };
            return Object.fromEntries(Object.entries(payload).filter(([,value]) => value !== null && value !== ''));
        };
        const persistDraft = () => {
            if (!user || correctionId || document.getElementById('submissionSuccess').hidden === false) return Promise.resolve();
            const payload = buildPayload();
            saveChain = saveChain.then(async () => {
                if (!draftId) {
                    const created = await API.createApplicationDraft({});
                    draftId = created.id;
                }
                await API.updateApplicationDraft(draftId, payload);
                draftStatus.textContent = 'Draft saved.';
            }).catch((error) => { draftStatus.textContent = `Could not save draft: ${error.message}`; });
            return saveChain;
        };
        const queueSave = () => { clearTimeout(saveTimer); draftStatus.textContent = 'Saving draft…'; saveTimer = setTimeout(persistDraft, 700); };
        if (!correctionId) { form.addEventListener('input', queueSave); form.addEventListener('change', queueSave); }

        categories.forEach(({input,category:defaultCategory}) => input?.addEventListener('change', async () => {
            const files = [...input.files]; input.value = '';
            if (!files.length) return;
            const category = defaultCategory === 'land_ownership' && ['leased','rented','family'].includes(field('ownershipType').value) ? 'tenancy_authorization' : defaultCategory;
            message.textContent = '';
            try {
                if (!correctionId) await persistDraft();
                for (const file of files) {
                    validFiles(file);
                    const row = document.createElement('p'); row.className = 'hint'; row.textContent = `Uploading ${file.name}: 0%`;
                    (category === 'identity' ? document.getElementById('identityDocumentList') : input.parentElement.querySelector('.uploaded-document-list'))?.append(row);
                    const uploaded = await API.uploadApplicationDocument(draftId, category, file, !correctionId, (percent) => { row.textContent = `Uploading ${file.name}: ${percent}%`; });
                    documents.push({ id:uploaded.document_id, category:uploaded.category, original_name:uploaded.filename });
                    row.remove(); showDocumentLists();
                }
                if (!correctionId) queueSave();
            } catch (error) { message.textContent = error.message; message.className = 'wizard-message error'; }
        }));

        const productSelect = productsBox.querySelector('select');
        const productAvailability = productsBox.querySelector('#productAvailability');
        const quoteBox = productsBox.querySelector('#quoteBreakdown');
        let savedProductId = correctionApplication?.insurance_product_id || null;
        let productRequest = 0;
        let quoteRequest = 0;
        const selectedCropName = () => field('crop').value === 'Other'
            ? field('cropVariety').value.trim()
            : field('crop').value;
        const setProductMessage = (text, isError = false) => {
            productAvailability.textContent = text;
            productAvailability.hidden = !text;
            productAvailability.className = `wizard-message${isError ? ' error' : ''}`;
        };
        if (!savedProductId && draftId && !correctionId) {
            const savedDraft = await API.getApplicationDraft(draftId).catch(() => null);
            savedProductId = savedDraft?.data?.insurance_product_id || null;
        }
        const refreshQuote = async () => {
            const requestId = ++quoteRequest;
            latestQuote = null;
            const payload = buildPayload();
            const chosenProduct = products.find((product) => String(product.id) === String(payload.insurance_product_id));
            if (!chosenProduct) {
                quoteBox.textContent = 'Select a product configured for the selected crop to request an estimate.';
                return;
            }
            if (!payload.crop_name || !payload.land_area || !payload.district || !payload.season || !payload.crop_value) {
                quoteBox.textContent = 'Complete crop, location, land area, season and value details to request an estimate.';
                return;
            }
            quoteBox.textContent = 'Calculating estimate…';
            try {
                const quote = await API.quoteApplication({ insurance_product_id:payload.insurance_product_id,crop_name:payload.crop_name,land_area:payload.land_area,area_unit:payload.area_unit,crop_value:payload.crop_value,district:payload.district,season:payload.season });
                if (requestId !== quoteRequest) return;
                latestQuote = quote;
                quoteBox.replaceChildren();
                const rows = [
                    [`Product: ${quote.product.name}`, null],
                    ['Estimated insured crop value', payload.crop_value],
                    [`Gross estimated premium (${Number(chosenProduct.rate)}${chosenProduct.premium_type === 'percentage' ? '%' : ` NPR / ${chosenProduct.area_unit}`})`, quote.estimated_premium],
                    ['Estimated subsidy', quote.estimated_subsidy],
                    ['Estimated farmer contribution', quote.estimated_farmer_contribution]
                ];
                rows.forEach(([label,value]) => { const row=document.createElement('p'); row.textContent=value == null ? label : `${label}: NPR ${Number(value).toLocaleString()}`; quoteBox.append(row); });
                const note=document.createElement('small'); note.className='hint'; note.textContent=quote.disclaimer; quoteBox.append(note);
            } catch (error) {
                if (requestId === quoteRequest) quoteBox.textContent = `Estimate unavailable: ${error.message}`;
            }
        };
        const loadEligibleProducts = async () => {
            const requestId = ++productRequest;
            const cropName = selectedCropName();
            const previousSelection = productSelect.value || savedProductId;
            products = [];
            productSelect.disabled = true;
            productSelect.replaceChildren();
            if (!cropName) {
                productSelect.add(new Option('Select a crop first', ''));
                setProductMessage(field('crop').value === 'Other' ? 'Enter the crop name to check eligible products.' : 'Choose a crop to see available products.');
                await refreshQuote();
                return;
            }
            productSelect.add(new Option('Loading products for this crop…', ''));
            setProductMessage('Checking active products configured for this crop…');
            try {
                const result = await API.insuranceProducts(cropName);
                if (requestId !== productRequest) return;
                products = result.products || [];
                productSelect.replaceChildren(new Option(
                    products.length ? 'Select a configured product' : 'No eligible product is available', ''
                ));
                products.forEach((product) => {
                    const option = new Option(`${product.name} — ${product.crop_name}`, String(product.id));
                    productSelect.add(option);
                });
                if (previousSelection && products.some((product) => String(product.id) === String(previousSelection))) {
                    productSelect.value = String(previousSelection);
                    savedProductId = previousSelection;
                } else if (previousSelection) {
                    savedProductId = null;
                    setProductMessage('The product saved in this draft is no longer active or does not match this crop. Choose an available product.', true);
                } else if (!products.length) {
                    setProductMessage(`No insurance products are currently available for ${cropName}. Choose another crop or contact an administrator.`, true);
                } else {
                    setProductMessage(`${products.length} active product${products.length === 1 ? '' : 's'} available for ${cropName}.`);
                }
                productSelect.disabled = products.length === 0;
                await refreshQuote();
            } catch (error) {
                if (requestId !== productRequest) return;
                productSelect.replaceChildren(new Option('Could not load insurance products', ''));
                setProductMessage(`Product list unavailable: ${error.message}. Check your connection and try again.`, true);
                quoteBox.textContent = 'An estimate cannot be requested until the product list is available.';
            }
        };
        field('crop').addEventListener('change', () => {
            const otherCrop = field('crop').value === 'Other';
            cropVariety.required = otherCrop;
            cropVariety.setAttribute('aria-required', String(otherCrop));
            cropVariety.placeholder = otherCrop ? 'Enter crop type' : '';
            loadEligibleProducts();
        });
        field('cropVariety').addEventListener('input', () => {
            if (field('crop').value === 'Other') {
                clearTimeout(productTimer);
                productTimer = setTimeout(loadEligibleProducts, 350);
            }
        });
        let productTimer;
        productSelect.addEventListener('change', () => {
            savedProductId = productSelect.value || null;
            refreshQuote();
            queueSave();
        });
        await loadEligibleProducts();
        let quoteTimer;
        form.addEventListener('input', () => { clearTimeout(quoteTimer); quoteTimer=setTimeout(refreshQuote,500); });
        form.addEventListener('change', () => { clearTimeout(quoteTimer); quoteTimer=setTimeout(refreshQuote,100); });
        await refreshQuote();

        const renderReview = () => {
            const names = {farmerName:'Farmer',phone:'Phone',province:'Province',district:'District',municipality:'Municipality',ward:'Ward',location:'Address',crop:'Crop',cropVariety:'Variety',farmingType:'Farming type',plantingDate:'Planting date',harvestDate:'Expected harvest',area:'Land area',areaUnit:'Unit',cropValue:'Crop value',kittaNumber:'Kitta number',ownershipType:'Land arrangement',season:'Season'};
            const review=document.getElementById('applicationReview'); review.replaceChildren();
            Object.entries(names).forEach(([name,label])=>{const p=document.createElement('p');p.textContent=`${label}: ${field(name)?.value || '—'}`;review.append(p);});
            const product=document.createElement('p'); product.textContent=`Insurance product: ${productSelect.selectedOptions[0]?.text || '—'}`;review.append(product);
            const docLine=document.createElement('p'); docLine.textContent=`Documents: ${documents.length} uploaded`;review.append(docLine);
            if(latestQuote){const q=document.createElement('p');q.textContent=`Estimated premium NPR ${latestQuote.estimated_premium}; subsidy NPR ${latestQuote.estimated_subsidy}; payable NPR ${latestQuote.estimated_farmer_contribution}.`;review.append(q);}
        };
        const renderStep = () => {
            steps.forEach((step,index)=>{step.hidden=index!==stepIndex;});
            [...progress.children].forEach((item,index)=>{item.setAttribute('aria-current',index===stepIndex?'step':'false');item.classList.toggle('complete',index<stepIndex);});
            document.getElementById('wizardPrevious').disabled=stepIndex===0;
            document.getElementById('wizardNext').hidden=stepIndex===5;
            document.getElementById('wizardSubmit').hidden=stepIndex!==5;
            if(stepIndex===5)renderReview();
            if(stepIndex===2){setTimeout(()=>{if(typeof landMapInstance!=='undefined')landMapInstance?.invalidateSize();},80);}
            window.scrollTo({top:form.getBoundingClientRect().top+window.scrollY-100,behavior:'smooth'});
        };
        document.getElementById('wizardPrevious').addEventListener('click',()=>{if(stepIndex>0){stepIndex--;renderStep();queueSave();}});
        document.getElementById('wizardNext').addEventListener('click',async()=>{
            const controls=[...steps[stepIndex].querySelectorAll('input,select,textarea')].filter((el)=>!el.disabled && el.type!=='file' && el.type!=='hidden');
            const invalid=controls.find((el)=>!el.checkValidity());
            if(invalid){invalid.reportValidity();return;}
            if(stepIndex===1 && field('harvestDate').value < field('plantingDate').value){
                field('harvestDate').setCustomValidity('Expected harvest must be on or after the planting date.');
                field('harvestDate').reportValidity();
                field('harvestDate').setCustomValidity('');
                return;
            }
            if(stepIndex===2){const confirmation=document.getElementById('areaConfirmed');if(confirmation&&!confirmation.checked){confirmation.focus();message.textContent='Confirm the mapped or entered area before continuing.';return;}}
            if(stepIndex===3){await refreshQuote();if(!latestQuote){message.textContent='A current configured product and server estimate are required to continue.';return;}}
            if(stepIndex===4){if(!documents.some((doc)=>doc.category==='identity')){message.textContent='Upload an identity document before continuing.';return;}if(!documents.some((doc)=>['land_ownership','tenancy_authorization'].includes(doc.category))){message.textContent='Upload land ownership or tenancy authorization documents before continuing.';return;}}
            stepIndex=Math.min(5,stepIndex+1);renderStep();queueSave();
        });
        const areaConfirm = document.createElement('label'); areaConfirm.className='area-confirm'; areaConfirm.innerHTML='<input type="checkbox" id="areaConfirmed"><span>I confirm this is the land area to insure. The map measurement is an estimate.</span>';
        steps[2].append(areaConfirm);
        if (correctionId) areaConfirm.querySelector('input').checked = true;
        const areaInput=document.getElementById('areaInput'); areaInput?.addEventListener('input',()=>{document.getElementById('areaConfirmed').checked=false;});
        document.getElementById('wizardSubmit').addEventListener('click',async(event)=>{
            event.preventDefault(); message.textContent='';
            if(!document.getElementById('applicationConsent').checked){message.textContent='Please confirm the declaration before submitting.';document.getElementById('applicationConsent').focus();return;}
            if(!documents.some((doc)=>doc.category==='identity')||!documents.some((doc)=>['land_ownership','tenancy_authorization'].includes(doc.category))){message.textContent='Required identity and land documents are not uploaded.';return;}
            if(!latestQuote){await refreshQuote();if(!latestQuote){message.textContent='A server quote is required before submission.';return;}}
            const button=event.currentTarget;button.disabled=true;draftStatus.textContent='Submitting securely…';
            try{
                if (!correctionId) await persistDraft();
                const result=correctionId ? await API.correctApplication(correctionId, buildPayload()) : await API.submitApplicationDraft(draftId);
                const application=result.application||{};
                showSubmissionSuccess(application);
                if (correctionId) {
                    document.querySelector('#submissionSuccess h2').textContent = 'Corrections submitted';
                    document.querySelector('#submissionSuccess p').textContent = 'Your corrected application has been returned for officer review. Coverage is not active.';
                }
                draftStatus.textContent=correctionId ? 'Corrections submitted.' : 'Submitted.';
            }catch(error){message.textContent=error.message;message.className='wizard-message error';draftStatus.textContent='Submission failed. Your draft is still saved.';button.disabled=false;}
        });
        renderStep();
        if(field('landCoordinates') && !correctionId) field('landCoordinates').addEventListener('change',queueSave);
        const confirmArea=(event)=>{if(event.target.id==='btnSyncArea'){document.getElementById('areaConfirmed').checked=true;queueSave();}};
        if (!correctionId) form.addEventListener('click',confirmArea);
    };
})();
