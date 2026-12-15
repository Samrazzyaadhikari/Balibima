/**
 * Balibima - Agriculture & Food System Crop Insurance Platform
 * app.js - State, Auth, GIS Land Plotting, Dark Mode & Page Controllers
 */

// Storage Keys
const STORAGE_KEYS = {
    USERS: 'balibima_users',
    CURRENT_USER: 'balibima_current_user',
    APPLICATIONS: 'balibima_applications',
    CLAIMS: 'balibima_claims',
    THEME: 'balibima_theme',
    SOIL_HISTORY: 'balibima_soil_history'
};

// Applications and claims are held only in page memory; SQLite is authoritative.
const apiRecordCache = { [STORAGE_KEYS.APPLICATIONS]: [], [STORAGE_KEYS.CLAIMS]: [] };
// Discard the former local record/account caches; they may contain stale or sensitive data.
for (const key of [STORAGE_KEYS.USERS, STORAGE_KEYS.APPLICATIONS, STORAGE_KEYS.CLAIMS]) {
    localStorage.removeItem(key);
}
if (localStorage.getItem(STORAGE_KEYS.CURRENT_USER)) {
    if (!sessionStorage.getItem(STORAGE_KEYS.CURRENT_USER)) {
        sessionStorage.setItem(STORAGE_KEYS.CURRENT_USER, localStorage.getItem(STORAGE_KEYS.CURRENT_USER));
    }
    localStorage.removeItem(STORAGE_KEYS.CURRENT_USER);
}

// Helper: Local Storage Get/Set
function getStoredData(key, fallback = []) {
    if (Object.prototype.hasOwnProperty.call(apiRecordCache, key)) return apiRecordCache[key];
    try {
        const item = localStorage.getItem(key);
        return item ? JSON.parse(item) : fallback;
    } catch (e) {
        console.error('Storage parse error for', key, e);
        return fallback;
    }
}

function setStoredData(key, value) {
    if (Object.prototype.hasOwnProperty.call(apiRecordCache, key)) {
        apiRecordCache[key] = Array.isArray(value) ? value : [];
        return;
    }
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
        console.error('Storage write error for', key, e);
    }
}

// Initialize seed data if not present
function initializeData() {
    // Account, application, and claim records come from the authenticated API.
}

/* =========================================================
   DARK MODE & THEME ENGINE
   ========================================================= */
function initTheme() {
    const savedTheme = localStorage.getItem(STORAGE_KEYS.THEME);
    if (savedTheme) {
        document.documentElement.setAttribute('data-theme', savedTheme);
    } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
        document.documentElement.setAttribute('data-theme', 'dark');
    } else {
        document.documentElement.setAttribute('data-theme', 'light');
    }
    injectThemeToggle();
}

function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme') || 'light';
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem(STORAGE_KEYS.THEME, next);

    // If modal map is currently open, trigger map resize
    if (activeModalMap) {
        activeModalMap.invalidateSize();
    }
    if (landMapInstance) {
        landMapInstance.invalidateSize();
    }
}

function injectThemeToggle() {
    // Check if toggle already exists
    if (document.getElementById('themeToggleBtn')) return;

    // Look for header register or header action container
    const headerActions = document.querySelector('.header-register') || document.querySelector('header');
    if (!headerActions) return;

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'theme-toggle';
    toggleBtn.id = 'themeToggleBtn';
    toggleBtn.setAttribute('aria-label', 'Toggle theme');
    toggleBtn.title = 'Toggle Dark / Light Mode';
    toggleBtn.onclick = toggleTheme;
    toggleBtn.innerHTML = `
        <svg class="icon icon-sm sun-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="5"/>
            <line x1="12" y1="1" x2="12" y2="3"/>
            <line x1="12" y1="21" x2="12" y2="23"/>
            <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/>
            <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/>
            <line x1="1" y1="12" x2="3" y2="12"/>
            <line x1="21" y1="12" x2="23" y2="12"/>
            <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/>
            <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>
        </svg>
        <svg class="icon icon-sm moon-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>
        </svg>
    `;

    // Prepend inside .header-register or append to header
    if (headerActions.classList.contains('header-register')) {
        headerActions.insertBefore(toggleBtn, headerActions.firstChild);
    } else {
        headerActions.appendChild(toggleBtn);
    }
}

const LANGUAGE_KEY = 'balibima_language';
const NEPALI_TRANSLATIONS = {
    'Plan Your Crop Insurance.': 'आफ्नो बाली बीमा योजना बनाउनुहोस्।',
    'Track Every Review Step.': 'समीक्षाको प्रत्येक चरण हेर्नुहोस्।',
    'Start an Application': 'आवेदन सुरु गर्नुहोस्',
    'Digital document submission': 'डिजिटल कागजात बुझाउने सुविधा',
    'Clear application status': 'आवेदनको स्पष्ट स्थिति',
    'Apply for crop insurance, submit land records for manual verification, request field inspections, and report crop losses for authorized review.': 'बाली बीमाका लागि आवेदन दिनुहोस्, जग्गाका कागजात म्यानुअल जाँचका लागि बुझाउनुहोस्, निरीक्षण अनुरोध गर्नुहोस् र बाली क्षति अधिकृत समीक्षाका लागि दर्ता गर्नुहोस्।',
    'Balibima demonstrates a crop insurance application workflow with parcel mapping and human review.': 'बालीबीमाले जग्गा नक्साङ्कन र मानवीय समीक्षासहितको बाली बीमा आवेदन प्रक्रिया प्रदर्शन गर्छ।',
    'Farmers can submit crop damage reports and photos for authorized review. Photo uploads do not verify a loss or guarantee a claim decision.': 'किसानले बाली क्षतिको विवरण र फोटो अधिकृत समीक्षाका लागि बुझाउन सक्छन्। फोटो अपलोडले क्षति पुष्टि वा दाबी निर्णय सुनिश्चित गर्दैन।',
    'Authorized staff can review parcel evidence, application documents, and claim details. This demonstration is not connected to an insurer and does not issue settlements.': 'अधिकृत कर्मचारीले जग्गाको प्रमाण, आवेदन कागजात र दाबी विवरण समीक्षा गर्न सक्छन्। यो प्रदर्शन बीमकसँग जोडिएको छैन र क्षतिपूर्ति जारी गर्दैन।',
    'Home': 'गृहपृष्ठ',
    'Soil & Harvest': 'माटो र बाली भित्र्याउने',
    'About Us': 'हाम्रो बारेमा',
    'Services': 'सेवाहरू',
    'How It Works': 'कसरी काम गर्छ',
    'Login': 'लगइन',
    'Register': 'दर्ता गर्नुहोस्',
    'Dashboard': 'ड्यासबोर्ड',
    'Farmer Dashboard': 'किसान ड्यासबोर्ड',
    'Admin Panel': 'प्रशासक प्यानल',
    'Logout': 'लगआउट',
    'Welcome Back!': 'फेरि स्वागत छ!',
    'Login to your Balibima account to manage policies and claims.': 'बीमा योजना र दाबी व्यवस्थापन गर्न आफ्नो बालीबीमा खातामा लगइन गर्नुहोस्।',
    'Phone Number / Username *': 'फोन नम्बर / प्रयोगकर्ता नाम *',
    'Password *': 'पासवर्ड *',
    'Enter your password': 'आफ्नो पासवर्ड लेख्नुहोस्',
    'Login to Balibima': 'बालीबीमामा लगइन गर्नुहोस्',
    "Don't have an account?": 'खाता छैन?',
    'Create an account': 'खाता खोल्नुहोस्',
    'Quick Demo Credentials (click to auto-fill):': 'डेमो लगइन विवरण (स्वतः भर्न क्लिक गर्नुहोस्):',
    'Farmer Demo': 'किसान डेमो',
    'Admin Demo': 'प्रशासक डेमो',
    'Create Farmer Account': 'किसान खाता खोल्नुहोस्',
    'Register to explore crop insurance estimates.': 'बाली बीमा अनुमान हेर्न दर्ता गर्नुहोस्।',
    'Full Name *': 'पूरा नाम *',
    'Phone Number *': 'फोन नम्बर *',
    'Email Address (Optional)': 'इमेल ठेगाना (वैकल्पिक)',
    'District & Municipality *': 'जिल्ला र नगरपालिका *',
    'Confirm Password *': 'पासवर्ड पुष्टि गर्नुहोस् *',
    'Register Farmer Account': 'किसान खाता दर्ता गर्नुहोस्',
    'Already registered?': 'पहिले नै दर्ता गर्नुभएको छ?',
    'Login here': 'यहाँ लगइन गर्नुहोस्',
    'Apply for Insurance': 'बीमाको लागि आवेदन दिनुहोस्',
    'Apply for Coverage': 'बीमा सुरक्षाको लागि आवेदन दिनुहोस्',
    'Report Crop Damage': 'बाली क्षतिको जानकारी दिनुहोस्',
    'Report Damage': 'क्षतिको जानकारी दिनुहोस्',
    'Soil & Harvest Advisor': 'माटो र बाली सल्लाहकार',
    'Ropani / Bigha Units': 'रोपनी / बिघा एकाइ',
    'Applications': 'आवेदनहरू',
    'Pending Applications': 'विचाराधीन आवेदनहरू',
    'Damage Claims': 'क्षति दाबीहरू',
    'Pending Verification': 'पुष्टि गर्न बाँकी',
    'My Insurance Applications': 'मेरा बीमा आवेदनहरू',
    'My Damage Claims': 'मेरा क्षति दाबीहरू',
    'Recent Soil Quality Tests': 'हालैका माटो परीक्षणहरू',
    'Open Soil & Harvest Lab': 'माटो र बाली प्रयोगशाला खोल्नुहोस्',
    'Reset Demo Data': 'डेमो डाटा रिसेट गर्नुहोस्',
    'Insurance Applications': 'बीमा आवेदनहरू',
    'Crop Damage Claims': 'बाली क्षति दाबीहरू',
    'Filter:': 'फिल्टर:',
    'All Statuses': 'सबै अवस्था',
    'Pending': 'विचाराधीन',
    'Approved': 'स्वीकृत',
    'Rejected': 'अस्वीकृत',
    'Under Review': 'समीक्षामा',
    'Verified': 'प्रमाणित',
    'Verification Updated': 'पुष्टि अद्यावधिक',
    'Resolved': 'समाधान भयो',
    'Admin Panel': 'प्रशासक प्यानल',
    'Review, verify and resolve crop insurance applications and damage claims.': 'बाली बीमा आवेदन र क्षति दाबीहरूको समीक्षा, पुष्टि र समाधान गर्नुहोस्।',
    'Welcome,': 'स्वागत छ,',
    'Manage your insurance applications and crop damage reports.': 'आफ्ना बीमा आवेदन र बाली क्षति विवरण व्यवस्थापन गर्नुहोस्।',
    '+ Apply for Insurance': '+ बीमाको लागि आवेदन दिनुहोस्',
    'Soil Quality Testing &': 'माटोको गुणस्तर परीक्षण र',
    'Crop Harvest Advisor': 'बाली भित्र्याउने सल्लाहकार',
    'Soil Quality & Fertility Tester': 'माटोको गुणस्तर र उर्वरता परीक्षण',
    'Test Your Farm Soil Quality & Nutrient Health': 'आफ्नो खेतको माटोको गुणस्तर र पोषक तत्व परीक्षण गर्नुहोस्',
    'Soil Test Parameters': 'माटो परीक्षणका मापदण्डहरू',
    'Plot / Field Label (Optional)': 'खेत / जग्गाको नाम (वैकल्पिक)',
    'Acidic (< 6.0)': 'अम्लीय (< ६.०)',
    'Optimal (6.0 - 7.2)': 'उपयुक्त (६.० - ७.२)',
    'Alkaline (> 7.5)': 'क्षारीय (> ७.५)',
    'Welcome Back!': 'फेरि स्वागत छ!',
    '© 2026 Balibima | Agriculture & Food System Hackathon': '© २०२६ बालीबीमा | कृषि तथा खाद्य प्रणाली ह्याकाथन',
    'Prototype only. Actual insurance terms must be confirmed with an authorized insurer.': 'यो नमुना मात्र हो। वास्तविक बीमा सर्तहरू आधिकारिक बीमकसँग पुष्टि गर्नुहोस्।',
    'Login successful! Redirecting...': 'लगइन सफल भयो! अर्को पृष्ठमा जाँदैछ...',
    'Account created successfully! Redirecting to dashboard...': 'खाता सफलतापूर्वक खोलियो! ड्यासबोर्डमा जाँदैछ...',
    'Please enter both phone number and password.': 'कृपया फोन नम्बर र पासवर्ड दुवै लेख्नुहोस्।',
    'Please enter a valid phone number.': 'कृपया मान्य फोन नम्बर लेख्नुहोस्।',
    'Full name is required (minimum 2 characters).': 'पूरा नाम आवश्यक छ (कम्तीमा २ अक्षर)।',
    'District & Municipality location is required.': 'जिल्ला र नगरपालिकाको ठेगाना आवश्यक छ।',
    'Password must be at least 6 characters long.': 'पासवर्ड कम्तीमा ६ अक्षरको हुनुपर्छ।',
    'Passwords do not match. Please verify both entries.': 'पासवर्डहरू मिलेनन्। कृपया दुवै प्रविष्टि जाँच्नुहोस्।',
    'Signing in...': 'लगइन हुँदैछ...',
    'Creating Account...': 'खाता बनाउँदैछ...',
    'Toggle Dark / Light Mode': 'गाढा / हल्का मोड बदल्नुहोस्',
    'Toggle theme': 'थिम बदल्नुहोस्',
    'Show or hide password': 'पासवर्ड देखाउनुहोस् वा लुकाउनुहोस्',
    'Subsidy Calculator': 'अनुदान गणक',
    '80% GOVT. SUBSIDY • AGRICULTURE & FOOD SYSTEM': '८०% सरकारी अनुदान • कृषि तथा खाद्य प्रणाली',
    'Protect Your Crops.': 'आफ्नो बाली सुरक्षित गर्नुहोस्।',
    'Secure Your Harvest.': 'आफ्नो बाली भित्र्याउने समय सुरक्षित गर्नुहोस्।',
    "Nepal's digital crop insurance platform. Calculate subsidized premiums in seconds, secure policies against floods and droughts, and submit fast, photo-verified damage claims.": 'नेपालको डिजिटल बाली बीमा प्लेटफर्म। केही सेकेन्डमै अनुदानसहितको बीमा शुल्क गणना गर्नुहोस्, बाढी र खडेरीबाट बाली सुरक्षित गर्नुहोस्, र फोटोसहित क्षतिको दाबी छिटो पेश गर्नुहोस्।',
    'Get Protected': 'बीमा सुरक्षा लिनुहोस्',
    'Calculate Subsidy': 'अनुदान गणना गर्नुहोस्',
    'Zero Paperwork': 'कागजी प्रक्रिया छैन',
    'Direct Bank Settlement': 'सीधै बैंकमा भुक्तानी',
    'Ropani / Bigha Units': 'रोपनी / बिघा एकाइ',
    'Govt. Premium Subsidy': 'सरकारी बीमा शुल्क अनुदान',
    '7 Provinces': '७ प्रदेश',
    'Nationwide Coverage': 'देशव्यापी सुरक्षा',
    '48 Hours': '४८ घण्टा',
    'Rapid Claim Verification': 'दाबीको छिटो पुष्टि',
    '100% Digital': '१००% डिजिटल',
    'Paperless Crop Insurance': 'कागजरहित बाली बीमा',
    'COMPREHENSIVE SERVICES': 'सम्पूर्ण सेवाहरू',
    'Everything Farmers Need in One Platform': 'किसानलाई चाहिने सबै सेवा एउटै प्लेटफर्ममा',
    'Designed from the ground up to eliminate bureaucracy and protect agricultural livelihoods.': 'कृषि जीविकोपार्जन सुरक्षित गर्दै प्रशासनिक झन्झट हटाउन सुरुदेखि नै तयार गरिएको।',
    'Online Policy Enrollment': 'अनलाइन बीमा दर्ता',
    'Rapid Damage Reporting': 'क्षतिको छिटो जानकारी',
    'Live Status Tracking': 'वास्तविक समयको अवस्था',
    'Crop Insurance Application': 'बाली बीमा आवेदन',
    'Enter your farm and crop details.': 'आफ्नो खेत र बालीको विवरण लेख्नुहोस्।',
    'Farmer Name *': 'किसानको नाम *',
    'Location *': 'ठेगाना *',
    'Crop Type *': 'बालीको प्रकार *',
    'Select crop': 'बाली छान्नुहोस्',
    'Land Area *': 'जग्गाको क्षेत्रफल *',
    'Area Unit': 'क्षेत्रफलको एकाइ',
    'Plot Farm Land Boundary on Map (GIS Mapping)': 'नक्सामा खेतको सिमाना कोर्नुहोस् (GIS नक्साङ्कन)',
    'Click on the map to outline the perimeter of your crop field. Area in Ropani/Bigha will be computed automatically.': 'आफ्नो खेतको सिमाना कोर्न नक्सामा क्लिक गर्नुहोस्। क्षेत्रफल रोपनी/बिघामा स्वतः गणना हुनेछ।',
    'Locate Me': 'मेरो स्थान देखाउनुहोस्',
    'Undo Point': 'अघिल्लो बिन्दु हटाउनुहोस्',
    'Clear Plot': 'नक्सा खाली गर्नुहोस्',
    'Jump to Region:': 'क्षेत्रमा जानुहोस्:',
    'Click map to add boundary points (min 3 points)': 'सिमानाका बिन्दुहरू थप्न नक्सामा क्लिक गर्नुहोस् (कम्तीमा ३ बिन्दु)',
    'Measured Area:': 'नापिएको क्षेत्रफल:',
    'Nepali Units:': 'नेपाली एकाइ:',
    'Use in Land Area': 'जग्गाको क्षेत्रफलमा प्रयोग गर्नुहोस्',
    'Planting Date *': 'रोपाइँ मिति *',
    'Expected Harvest Date': 'अपेक्षित बाली भित्र्याउने मिति',
    'Estimated Crop Value (NPR) *': 'बालीको अनुमानित मूल्य (नेरु) *',
    'Farmer Name': 'किसानको नाम',
    'Related Application': 'सम्बन्धित आवेदन',
    'Optional (Select Policy)': 'वैकल्पिक (बीमा छान्नुहोस्)',
    'Damage Date *': 'क्षति भएको मिति *',
    'Damage Reason *': 'क्षतिको कारण *',
    'Select reason': 'कारण छान्नुहोस्',
    'Damage Description *': 'क्षतिको विवरण *',
    'Crop Damage Photo (optional)': 'बाली क्षतिको फोटो (वैकल्पिक)',
    'Remove photo': 'फोटो हटाउनुहोस्',
    'Submit Damage Report': 'क्षति विवरण पेश गर्नुहोस्',
    'English': 'English',
    'नेपाली': 'नेपाली',
    'Balibima - Digital Crop Insurance Platform | Nepal': 'बालीबीमा - डिजिटल बाली बीमा प्लेटफर्म | नेपाल',
    'Login | Balibima': 'लगइन | बालीबीमा',
    'Register | Balibima': 'दर्ता | बालीबीमा',
    'Apply for Insurance | Balibima': 'बीमा आवेदन | बालीबीमा',
    'Report Damage | Balibima': 'क्षति विवरण | बालीबीमा',
    'Dashboard | Balibima': 'ड्यासबोर्ड | बालीबीमा',
    'Admin Panel | Balibima': 'प्रशासक प्यानल | बालीबीमा',
    'Register your farm plot, choose crops, and submit seasonal acreage in standard units (Ropani, Bigha, Katha).': 'आफ्नो खेत दर्ता गर्नुहोस्, बाली छान्नुहोस् र रोपनी, बिघा वा कठ्ठामा क्षेत्रफल पेश गर्नुहोस्।',
    'Report crop devastation caused by flash floods, hailstorms, droughts, or insect outbreaks with photographic proof.': 'बाढी, असिना, खडेरी वा कीराले बालीमा पुर्‍याएको क्षतिको फोटोसहित जानकारी दिनुहोस्।',
    'Track underwriter verification, survey approvals, and claims processing in real-time from your farmer dashboard.': 'किसान ड्यासबोर्डबाट बीमा पुष्टि, सर्वेक्षण स्वीकृति र दाबीको प्रक्रिया तुरुन्तै हेर्नुहोस्।',
    'Configurable Subsidy Estimates': 'कार्यक्रमअनुसार अनुदान अनुमान',
    'Estimates use available program rules. Eligibility and the final amount require authorized review.': 'उपलब्ध कार्यक्रमका नियमअनुसार अनुमान गरिन्छ। योग्यता र अन्तिम रकमका लागि अधिकृत समीक्षा आवश्यक हुन्छ।',
    'Automatically applies the official 80% Nepal Government subsidy so farmers only pay 20% of the premium.': 'नेपाल सरकारको आधिकारिक ८०% अनुदान स्वतः लागू हुन्छ, किसानले बीमा शुल्कको २०% मात्र तिर्नुपर्छ।',
    'Weather & Hazard Advisory': 'मौसम र जोखिमसम्बन्धी जानकारी',
    'Stay informed with seasonal weather risks, heavy rainfall alerts, and preventive agricultural mitigation advice.': 'मौसमी जोखिम, भारी वर्षाको सूचना र कृषि क्षति रोक्ने उपायबारे जानकारी पाउनुहोस्।',
    'Damage Claim Reporting': 'बाली क्षति दाबी दर्ता',
    'Farmers can submit crop damage reports and evidence for authorized review. Reporting does not guarantee compensation.': 'किसानले बाली क्षतिको विवरण र प्रमाण अधिकृत समीक्षाका लागि बुझाउन सक्छन्। दर्ताले क्षतिपूर्तिको सुनिश्चितता गर्दैन।',
    'Approved damage claims are expedited directly without middleman delays or complex paperwork barriers.': 'स्वीकृत क्षति दाबीको भुक्तानी बिचौलिया वा झन्झटिलो कागजी प्रक्रियाबिना छिटो हुन्छ।',
    'Soil Quality & Harvest Advisor': 'माटोको गुणस्तर र बाली भित्र्याउने सल्लाहकार',
    "Test soil pH, NPK nutrients, and texture for tailored fertilizer dosages, and discover which crops should be harvested across Nepal's agro-zones.": 'माटोको pH, NPK पोषक तत्व र बनावट जाँचेर उपयुक्त मलको मात्रा थाहा पाउनुहोस् र नेपालका विभिन्न कृषि क्षेत्रमा कुन बाली भित्र्याउने समय भयो जान्नुहोस्।',
    'Test Soil & Check Harvest': 'माटो जाँच्नुहोस् र बाली भित्र्याउने समय हेर्नुहोस्',
    'FEATURED SERVICE TOOL': 'विशेष सेवा उपकरण',
    'Check Your 80% Government Subsidy': 'आफ्नो ८०% सरकारी अनुदान हेर्नुहोस्',
    "See exactly how much you save under Nepal's official agriculture insurance scheme before applying.": 'आवेदन दिनुअघि नेपालको आधिकारिक कृषि बीमा योजनाअन्तर्गत कति बचत हुन्छ हेर्नुहोस्।',
    'Select Crop': 'बाली छान्नुहोस्',
    'Estimated Crop Harvest Value (NPR)': 'बालीको अनुमानित मूल्य (नेरु)',
    'Land Area': 'जग्गाको क्षेत्रफल',
    'Total Sum Insured': 'कुल बीमाङ्क',
    'Standard Gross Premium (5% rate):': 'सामान्य कुल बीमा शुल्क (५% दर):',
    'Nepal Govt. Subsidy (80%):': 'नेपाल सरकारको अनुदान (८०%):',
    "Farmer's Net Payable (20%):": 'किसानले तिर्नुपर्ने रकम (२०%):',
    'Apply for this Policy': 'यो बीमा योजनाको लागि आवेदन दिनुहोस्',
    'Subsidy is auto-credited under Nepal Insurance Authority guidelines.': 'नेपाल बीमा प्राधिकरणको निर्देशिकाअनुसार अनुदान स्वतः जम्मा हुन्छ।',
    'SIMPLE WORKFLOW': 'सरल प्रक्रिया',
    'How Balibima Works': 'बालीबीमा कसरी काम गर्छ',
    'From seasonal enrollment to damage settlement in 4 transparent steps.': 'मौसमी दर्तादेखि क्षतिको भुक्तानीसम्मका ४ पारदर्शी चरणहरू।',
    'Step 01': 'चरण ०१',
    'Step 02': 'चरण ०२',
    'Step 03': 'चरण ०३',
    'Step 04': 'चरण ०४',
    'Sign Up': 'खाता खोल्नुहोस्',
    'Create your farmer profile with your name, phone number, and district location.': 'आफ्नो नाम, फोन नम्बर र जिल्ला ठेगानासहित किसान प्रोफाइल बनाउनुहोस्।',
    'Register Your Farm': 'आफ्नो खेत दर्ता गर्नुहोस्',
    'Enter your crop type, land size, planting date, and estimated harvest value.': 'बालीको प्रकार, जग्गाको क्षेत्रफल, रोपाइँ मिति र अनुमानित बाली मूल्य लेख्नुहोस्।',
    'Receive 80% Subsidy': '८०% अनुदान प्राप्त गर्नुहोस्',
    'The government covers 80% of your premium automatically. Your policy is digitally verified.': 'सरकारले बीमा शुल्कको ८०% स्वतः व्यहोर्छ। तपाईंको बीमा योजना डिजिटल रूपमा पुष्टि हुन्छ।',
    'Photo-Verified Claim': 'फोटोसहितको क्षति दाबी',
    'If natural disasters strike, take a photo and file a claim for fast surveyor verification and settlement.': 'प्राकृतिक विपत्ति आएमा फोटो खिचेर दाबी पेश गर्नुहोस्, सर्वेक्षकले छिटो पुष्टि गरी भुक्तानी प्रक्रिया अघि बढाउनेछन्।',
    'Your hard work deserves complete protection.': 'तपाईंको मेहनत पूर्ण सुरक्षाको हकदार छ।',
    "Join thousands of farmers securing their future with Balibima's subsidized crop coverage.": 'बालीबीमाको अनुदानसहितको बाली सुरक्षाबाट आफ्नो भविष्य सुरक्षित गर्ने हजारौँ किसानसँग जोडिनुहोस्।',
    'Login to Demo': 'डेमोमा लगइन गर्नुहोस्',
    'Empowering agricultural resilience in Nepal through digital crop insurance, transparent risk assessment, and automated 80% government subsidy distribution.': 'डिजिटल बाली बीमा, पारदर्शी जोखिम मूल्याङ्कन र स्वचालित ८०% सरकारी अनुदान वितरणमार्फत नेपालमा कृषि उत्थानशीलता बढाउँदै।',
    'Quick Links': 'छिटो लिङ्कहरू',
    'Soil Quality & Harvest Lab': 'माटोको गुणस्तर र बाली प्रयोगशाला',
    'About Balibima': 'बालीबीमाको बारेमा',
    'Our Services': 'हाम्रा सेवाहरू',
    'Farmer Portal': 'किसान पोर्टल',
    'Admin Adjudication': 'प्रशासकीय निर्णय',
    'Farmer Sign In': 'किसान लगइन',
    'Hackathon Project': 'ह्याकाथन परियोजना',
    'LICT Intra-College Hackathon 2026': 'LICT अन्तर-कलेज ह्याकाथन २०२६',
    'Theme: Agriculture & Food System': 'विषय: कृषि तथा खाद्य प्रणाली',
    'Demo Helpline: 9841234567': 'डेमो सहायता नम्बर: ९८४१२३४५६७',
    '© 2026 Balibima • Team CodeNova • LICT Hackathon 2026': '© २०२६ बालीबीमा • टोली CodeNova • LICT ह्याकाथन २०२६',
    'Prototype demonstration. Actual insurance terms subject to authorized insurers under Nepal Insurance Authority.': 'नमुना प्रदर्शन। वास्तविक बीमा सर्तहरू नेपाल बीमा प्राधिकरणअन्तर्गतका आधिकारिक बीमकले निर्धारण गर्नेछन्।',
    'Describe the cause, affected area, and estimated loss of crops...': 'क्षतिको कारण, प्रभावित क्षेत्र र बालीको अनुमानित नोक्सानी उल्लेख गर्नुहोस्...',
    'Use GPS location': 'GPS स्थान प्रयोग गर्नुहोस्',
    'Undo last point': 'अघिल्लो बिन्दु हटाउनुहोस्',
    'Clear plot': 'नक्सा खाली गर्नुहोस्',
    'Provinces Supported': 'प्रदेशमा सेवा',
    'Damage Assessment Window': 'क्षति मूल्याङ्कन अवधि',
    'Paperless Digital Flow': 'कागजरहित डिजिटल प्रक्रिया',
    'CORE PURPOSE': 'मुख्य उद्देश्य',
    'Our Mission & Vision': 'हाम्रो लक्ष्य र परिकल्पना',
    'Building a resilient foundation for the hands that feed the nation.': 'राष्ट्रलाई खुवाउने किसानका लागि सुदृढ आधार निर्माण गर्दै।',
    'Our Mission': 'हाम्रो लक्ष्य',
    'Our Vision': 'हाम्रो परिकल्पना',
    'THE PROBLEM WE SOLVE': 'हामीले समाधान गर्ने समस्या',
    'Why Nepal Needs Balibima': 'नेपाललाई बालीबीमा किन चाहिन्छ',
    'Traditional agricultural insurance is broken, leaving over 90% of smallholder farmers uncovered.': 'परम्परागत कृषि बीमा प्रभावकारी छैन, जसका कारण ९०% भन्दा बढी साना किसान बीमाको पहुँचबाहिर छन्।',
    'Unpredictable Monsoons & Flash Floods': 'अनिश्चित मनसुन र आकस्मिक बाढी',
    'Months of Paperwork & Bureaucracy': 'महिनौँको कागजी प्रक्रिया र प्रशासनिक झन्झट',
    'Lack of Land Boundary Precision': 'जग्गाको सिमानाको अस्पष्टता',
    'Devastating Debt Cycles': 'विनाशकारी ऋण चक्र',
    'TECHNOLOGY & DESIGN': 'प्रविधि र डिजाइन',
    'How Balibima Bridges the Gap': 'बालीबीमाले कसरी दूरी घटाउँछ',
    'GIS Land Parcel Plotting': 'GIS बाट जग्गाको नक्साङ्कन',
    'Instant 80% Subsidy Calculation': 'तुरुन्त ८०% अनुदान गणना',
    'Photo Damage Verification': 'फोटोबाट क्षति पुष्टि',
    'Admin Adjudication Portal': 'प्रशासकीय निर्णय पोर्टल',
    'High-Contrast Dark Mode': 'स्पष्ट गाढा मोड',
    'Zero-Dependency Resilience': 'बाह्य निर्भरताबिनाको प्रणाली',
    'Ready to secure your harvest?': 'आफ्नो बाली सुरक्षित गर्न तयार हुनुहुन्छ?',
    'Explore our transparent crop insurance schemes and calculate your subsidized premium today.': 'हाम्रा पारदर्शी बाली बीमा योजना हेर्नुहोस् र आजै अनुदानपछिको बीमा शुल्क गणना गर्नुहोस्।',
    'LICT HACKATHON 2026 • AGRICULTURE & FOOD SYSTEM TRACK': 'LICT ह्याकाथन २०२६ • कृषि तथा खाद्य प्रणाली',
    'Empowering Nepali Agriculture with': 'नेपाली कृषिलाई सशक्त बनाउँदै',
    'Digital Climate Resilience': 'डिजिटल जलवायु उत्थानशीलता',
    'Balibima (बाली बीमा) is built to secure the livelihood of smallholder farmers across Nepal. By merging interactive GIS land plotting, automated 80% government subsidy calculations, and rapid photo-verified claims, we bring radical transparency and fast financial recovery to agricultural communities.': 'बालीबीमा नेपालका साना किसानको जीविकोपार्जन सुरक्षित गर्न बनाइएको हो। अन्तरक्रियात्मक GIS जग्गा नक्साङ्कन, स्वचालित ८०% सरकारी अनुदान गणना र फोटोसहितको छिटो दाबी प्रक्रियामार्फत हामी कृषि समुदायमा पारदर्शिता र शीघ्र आर्थिक राहत ल्याउँछौँ।',
    'Provinces Supported': 'प्रदेशमा सेवा',
    'Damage Assessment Window': 'क्षति मूल्याङ्कन अवधि',
    'Paperless Digital Flow': 'कागजरहित डिजिटल प्रक्रिया',
    'Unpredictable Monsoons & Flash Floods': 'अनिश्चित मनसुन र आकस्मिक बाढी',
    'Annual river overflows in the Terai and unseasonal autumn downpours regularly destroy ready-to-harvest paddy fields, leaving farmers with total yield failure.': 'तराईमा नदीको बाढी र बेमौसमी वर्षाले पाक्न लागेको धानबाली नष्ट गर्दा किसानको उत्पादन पूर्ण रूपमा नोक्सान हुन सक्छ।',
    'Months of Paperwork & Bureaucracy': 'महिनौँको कागजी प्रक्रिया र प्रशासनिक झन्झट',
    'Filing traditional claims requires traveling to district centers, gathering physical stamps from municipal officers, and waiting 4 to 8 months for adjuster verification.': 'परम्परागत दाबीका लागि जिल्ला केन्द्र धाउनुपर्ने, नगरपालिका अधिकारीबाट कागजी छाप लिनुपर्ने र मूल्याङ्कनका लागि ४ देखि ८ महिना कुर्नुपर्ने हुन्छ।',
    'Lack of Land Boundary Precision': 'जग्गाको सिमानाको अस्पष्टता',
    'Traditional policies rely on vague handwritten descriptions. Without GIS coordinates, surveyors struggle to locate remote hill terraces or settle multi-plot boundary disputes.': 'परम्परागत बीमा अस्पष्ट हस्तलिखित विवरणमा निर्भर हुन्छ। GIS निर्देशाङ्क नहुँदा सर्वेक्षकलाई दुर्गम पहाडी खेत पत्ता लगाउन वा जग्गाको सिमाना विवाद सुल्झाउन कठिन हुन्छ।',
    'Devastating Debt Cycles': 'विनाशकारी ऋण चक्र',
    'Unable to recover their initial investment in seeds, fertilizers, and irrigation, smallholder farmers often resort to informal high-interest money lenders.': 'बीउ, मल र सिँचाइमा गरेको लगानी फिर्ता नहुँदा साना किसान प्रायः अनौपचारिक उच्च ब्याजका ऋणदातामा निर्भर हुन बाध्य हुन्छन्।',
    'TECHNOLOGY & DESIGN': 'प्रविधि र डिजाइन',
    "Our platform combines cutting-edge digital mapping with Nepal's institutional insurance framework.": 'हाम्रो प्लेटफर्मले आधुनिक डिजिटल नक्साङ्कनलाई नेपालको संस्थागत बीमा संरचनासँग जोड्छ।',
    'GIS Land Parcel Plotting': 'GIS बाट जग्गाको नक्साङ्कन',
    'Interactive map plotting computes field boundaries in real time, converting coordinate vertices directly into Nepali units (Ropani, Bigha, Katha, and square meters).': 'अन्तरक्रियात्मक नक्साले खेतको सिमाना तुरुन्त गणना गरी निर्देशाङ्कलाई रोपनी, बिघा, कठ्ठा र वर्गमिटरमा रूपान्तरण गर्छ।',
    'Instant 80% Subsidy Calculation': 'तुरुन्त ८०% अनुदान गणना',
    'Direct compliance with Nepal Insurance Authority rules: 5% standard premium rate, 80% paid by the government, leaving only 20% farmer liability.': 'नेपाल बीमा प्राधिकरणको नियमअनुसार: ५% सामान्य बीमा शुल्कमध्ये ८०% सरकारले व्यहोर्छ र किसानले २०% मात्र तिर्छन्।',
    'Photo Damage Verification': 'फोटोबाट क्षति पुष्टि',
    'Farmers snap photographic proof of damaged crops directly from their smartphone. Photos are uploaded with metadata for underwriter inspection within 48 hours.': 'किसानले स्मार्टफोनबाट बाली क्षतिको फोटो खिचेर पेश गर्न सक्छन्। बीमा निरीक्षणका लागि फोटो विवरणसहित अपलोड हुन्छ र ४८ घण्टाभित्र जाँच गर्न सकिन्छ।',
    'Admin Adjudication Portal': 'प्रशासकीय निर्णय पोर्टल',
    'Insurers and agriculture officers verify parcel boundaries, review peril ratings, inspect high-resolution field photos, and approve settlements with a single click.': 'बीमक र कृषि अधिकारीले जग्गाको सिमाना पुष्टि, जोखिम मूल्याङ्कन समीक्षा र खेतका उच्च गुणस्तरका फोटो निरीक्षण गरी एक क्लिकमै भुक्तानी स्वीकृत गर्न सक्छन्।',
    'High-Contrast Dark Mode': 'स्पष्ट गाढा मोड',
    'A built-in dark theme protects farmer battery life in low-power rural environments and enables comfortable readability under varying outdoor sunlight conditions.': 'अन्तर्निर्मित गाढा थिमले ग्रामीण क्षेत्रमा मोबाइलको ब्याट्री बचाउँछ र बाहिरको फरक प्रकाशमा पनि पढ्न सहज बनाउँछ।',
    'Zero-Dependency Resilience': 'बाह्य निर्भरताबिनाको प्रणाली',
    'Runs entirely client-side using pure HTML5, CSS3, vanilla JavaScript, and browser LocalStorage. Includes offline canvas fallbacks for low-connectivity regions.': 'HTML5, CSS3, JavaScript र ब्राउजर LocalStorage प्रयोग गरी पूर्ण रूपमा चल्छ। कमजोर इन्टरनेट भएका ठाउँका लागि अफलाइन विकल्प पनि छ।',
    'Nepal Regional Soil Presets:': 'नेपालका क्षेत्रीय माटोका नमुना:',
    'Chitwan Valley': 'चितवन उपत्यका',
    'Kathmandu Valley': 'काठमाडौं उपत्यका',
    'Rupandehi Terai': 'रुपन्देही तराई',
    'Pokhara Hill Terrace': 'पोखरा पहाडी पाखो',
    'Morang Plains': 'मोरङको मैदान',
    'Jumla High Mountain': 'जुम्लाको उच्च पहाड',
    'Soil Texture / Type': 'माटोको बनावट / प्रकार',
    'Organic Matter (प्राङ्गारिक पदार्थ)': 'प्राङ्गारिक पदार्थ',
    'High (> 2.5% Humus)': 'धेरै (> २.५% ह्युमस)',
    'Medium (1.5% - 2.5%)': 'मध्यम (१.५% - २.५%)',
    'Low (< 1.5% Depleted)': 'कम (< १.५%)',
    'Nitrogen (N)': 'नाइट्रोजन (N)',
    'Phosphorus (P)': 'फस्फोरस (P)',
    'Potassium (K)': 'पोटासियम (K)',
    'Field Moisture & Drainage': 'खेतको चिस्यान र निकास',
    'Well-Drained (उत्तम निकास)': 'राम्रो निकास',
    'Moderate Drainage': 'मध्यम निकास',
    'Waterlogged / Poor (सिमसार)': 'पानी जम्ने / कमजोर निकास',
    'Agro-Ecological Zone': 'कृषि-पारिस्थितिक क्षेत्र',
    'Insurance administration': 'बीमा प्रशासन',
    'Insurance staff': 'बीमा कर्मचारी',
    'Insurance Operations': 'बीमा सञ्चालन',
    'Overview': 'अवलोकन',
    'Live statistics from the CodeNova insurance database.': 'CodeNova बीमा डाटाबेसका अद्यावधिक तथ्याङ्क।',
    'Farmers': 'किसानहरू',
    'Pending verification': 'पुष्टि हुन बाँकी',
    'Applications': 'आवेदनहरू',
    'Pending applications': 'विचाराधीन आवेदन',
    'Under review': 'समीक्षामा',
    'Approved applications': 'स्वीकृत आवेदन',
    'Rejected applications': 'अस्वीकृत आवेदन',
    'Claims': 'दाबीहरू',
    'Pending claims': 'विचाराधीन दाबी',
    'Approved claims': 'स्वीकृत दाबी',
    'Rejected claims': 'अस्वीकृत दाबी',
    'Requested claims': 'दाबी गरिएको रकम',
    'Approved compensation': 'स्वीकृत क्षतिपूर्ति',
    'Monthly applications & claims': 'मासिक आवेदन र दाबी',
    'Recent activity': 'हालैका गतिविधि',
    'No activity recorded yet.': 'अहिलेसम्म कुनै गतिविधि अभिलेख छैन।',
    'Coverage requests': 'बीमा सुरक्षा अनुरोध',
    'Insurance applications': 'बीमा आवेदनहरू',
    'Review farmer submissions and record policy terms before approval.': 'स्वीकृत गर्नुअघि किसानका आवेदन समीक्षा गरी बीमा सर्तहरू अभिलेख गर्नुहोस्।',
    'Search farmer, ID, crop or location': 'किसान, नम्बर, बाली वा स्थान खोज्नुहोस्',
    'All statuses': 'सबै अवस्थाहरू',
    'Crop': 'बाली',
    'Location': 'स्थान',
    'From': 'देखि',
    'To': 'सम्म',
    'Apply filters': 'फिल्टर लागू गर्नुहोस्',
    'No insurance applications match these filters.': 'यी फिल्टरसँग मिल्ने बीमा आवेदन छैन।',
    'Previous': 'अघिल्लो',
    'Next': 'अर्को',
    'Review': 'समीक्षा',
    'Farmer': 'किसान',
    'Crop / area': 'बाली / क्षेत्रफल',
    'Coverage': 'बीमा रकम',
    'Status': 'अवस्था',
    'Submitted': 'पेश गरिएको',
    'Decision': 'निर्णय',
    'Pending': 'विचाराधीन',
    'Approved': 'स्वीकृत',
    'Rejected': 'अस्वीकृत',
    'Policy start date': 'बीमा सुरु मिति',
    'Policy end date': 'बीमा समाप्ति मिति',
    'Requested coverage': 'अनुरोध गरिएको बीमा रकम',
    'Coverage limit': 'बीमा सीमारेखा',
    'Deductible': 'कटौती रकम',
    'Premium amount': 'बीमा शुल्क',
    'Compensation rule': 'क्षतिपूर्ति नियम',
    'Keep unchanged': 'अपरिवर्तित राख्नुहोस्',
    'Manual assessment': 'हातैले मूल्याङ्कन',
    'Verified loss capped after deductible': 'कटौतीपछि प्रमाणित क्षतिमा सीमा',
    'Internal review notes': 'आन्तरिक समीक्षा टिप्पणी',
    'Additional information requested': 'थप माग गरिएको जानकारी',
    'Decision reason (required for rejection)': 'निर्णयको कारण (अस्वीकृत गर्दा आवश्यक)',
    'Save review': 'समीक्षा सुरक्षित गर्नुहोस्',
    'Cancel': 'रद्द गर्नुहोस्',
    'Loss assessment': 'क्षति मूल्याङ्कन',
    'Crop damage claims': 'बाली क्षति दाबी',
    'Record reported and verified damage separately. Proposed compensation remains an estimate until approved.': 'रिपोर्ट गरिएको र प्रमाणित क्षति अलग-अलग अभिलेख गर्नुहोस्। स्वीकृत नहुँदासम्म प्रस्तावित क्षतिपूर्ति अनुमान मात्र हो।',
    'Search farmer, claim or application': 'किसान, दाबी वा आवेदन खोज्नुहोस्',
    'Damage cause': 'क्षतिको कारण',
    'No claims match these filters.': 'यी फिल्टरसँग मिल्ने दाबी छैन।',
    'Inspect / review': 'निरीक्षण / समीक्षा',
    'Requested': 'अनुरोध',
    'Proposed': 'प्रस्तावित',
    'Payment': 'भुक्तानी',
    'Inspection Required': 'निरीक्षण आवश्यक',
    'Resolved': 'समाधान भएको',
    'Paid': 'भुक्तानी भयो',
    'Not Paid': 'भुक्तानी भएको छैन',
    'Inspect claim': 'दाबी निरीक्षण गर्नुहोस्',
    'Decision / workflow status': 'निर्णय / कार्यप्रवाह अवस्था',
    'Reported damage (%)': 'रिपोर्ट गरिएको क्षति (%)',
    'Verified damage (%)': 'प्रमाणित क्षति (%)',
    'Reported affected area': 'रिपोर्ट गरिएको प्रभावित क्षेत्र',
    'Verified affected area': 'प्रमाणित प्रभावित क्षेत्र',
    'Verified damage amount': 'प्रमाणित क्षति रकम',
    'Proposed compensation (estimate until approved)': 'प्रस्तावित क्षतिपूर्ति (स्वीकृत नहुँदासम्म अनुमान)',
    'Policy-rule estimate (not an approval)': 'बीमा नियमअनुसार अनुमान (स्वीकृति होइन)',
    'Verified damage amount minus deductible, capped at the configured coverage limit.': 'प्रमाणित क्षति रकमबाट कटौती घटाई तोकिएको बीमा सीमाभित्र राखिएको।',
    'Enter a verified damage amount to calculate.': 'गणना गर्न प्रमाणित क्षति रकम लेख्नुहोस्।',
    'Use estimate': 'अनुमान प्रयोग गर्नुहोस्',
    'Supporting photo is attached to the claim record. Secure document preview is not configured.': 'दाबी अभिलेखमा सहयोगी फोटो संलग्न छ। सुरक्षित कागजात पूर्वावलोकन अहिले उपलब्ध छैन।',
    'No supported configurable compensation rule is set for this policy. Enter a proposed amount only after manual assessment.': 'यस बीमा योजनाका लागि मिल्दो क्षतिपूर्ति नियम तोकिएको छैन। हातैले मूल्याङ्कन गरेपछि मात्र रकम प्रस्ताव गर्नुहोस्।',
    'Inspection findings': 'निरीक्षण निष्कर्ष',
    'Payment status': 'भुक्तानी अवस्था',
    'Not paid': 'भुक्तानी भएको छैन',
    'Payment transaction reference': 'भुक्तानी कारोबार सन्दर्भ',
    'Save inspection / decision': 'निरीक्षण / निर्णय सुरक्षित गर्नुहोस्',
    'Account & verification': 'खाता र पुष्टि',
    'Review identity verification and account access. Admin-only controls are not available to insurance officers.': 'पहिचान पुष्टि र खाता पहुँच समीक्षा गर्नुहोस्। प्रशासकका लागि मात्र उपलब्ध नियन्त्रण बीमा अधिकृतलाई उपलब्ध हुँदैन।',
    'Search farmer, phone or email': 'किसान, फोन वा इमेल खोज्नुहोस्',
    'All verification statuses': 'सबै पुष्टि अवस्थाहरू',
    'All account states': 'सबै खाता अवस्थाहरू',
    'Active accounts': 'सक्रिय खाताहरू',
    'Inactive accounts': 'निष्क्रिय खाताहरू',
    'Search farmers': 'किसान खोज्नुहोस्',
    'Verification': 'पुष्टि',
    'Account': 'खाता',
    'Verify': 'पुष्टि गर्नुहोस्',
    'Reject': 'अस्वीकार गर्नुहोस्',
    'Deactivate': 'निष्क्रिय गर्नुहोस्',
    'Activate': 'सक्रिय गर्नुहोस्',
    'Active': 'सक्रिय',
    'Inactive': 'निष्क्रिय',
    'No farmers match these filters.': 'यी फिल्टरसँग मिल्ने किसान छैनन्।',
    'Reports & exports': 'प्रतिवेदन र निर्यात',
    'Database reports': 'डाटाबेस प्रतिवेदन',
    'Choose a date range to summarize stored application and claim records.': 'अभिलेख गरिएका आवेदन र दाबीको सारांशका लागि मिति सीमा छान्नुहोस्।',
    'Generate report': 'प्रतिवेदन तयार गर्नुहोस्',
    'Export CSV': 'CSV निर्यात गर्नुहोस्',
    'Applications in range': 'मिति सीमाभित्रका आवेदन',
    'Approved / rejected applications': 'स्वीकृत / अस्वीकृत आवेदन',
    'Claims in range': 'मिति सीमाभित्रका दाबी',
    'Requested claim amount': 'अनुरोध गरिएको दाबी रकम',
    'Average claim processing': 'दाबी प्रशोधनको औसत समय',
    'Applications by crop': 'बालीअनुसार आवेदन',
    'Applications by location': 'स्थानअनुसार आवेदन',
    'Claims by damage cause': 'क्षतिको कारणअनुसार दाबी',
    'No records in this period.': 'यस अवधिमा कुनै अभिलेख छैन।',
    'There are no rows to export.': 'निर्यात गर्न कुनै पङ्क्ति छैन।',
    'Load a report before exporting it.': 'निर्यात गर्नुअघि प्रतिवेदन तयार गर्नुहोस्।',
    'Audit history': 'लेखापरीक्षण इतिहास',
    'Review accountability': 'समीक्षा जवाफदेहिता',
    'Recent staff decisions and workflow changes recorded by the backend.': 'ब्याकएन्डले अभिलेख गरेका कर्मचारीका निर्णय र कार्यप्रवाह परिवर्तन।',
    'When': 'मिति',
    'Actor': 'कार्यकर्ता',
    'Action': 'कार्य',
    'Record': 'अभिलेख',
    'Details': 'विवरण',
    'No audit records have been created.': 'कुनै लेखापरीक्षण अभिलेख छैन।',
    'Changes saved successfully.': 'परिवर्तन सफलतापूर्वक सुरक्षित भयो।',
    'A rejection reason is required.': 'अस्वीकारको कारण आवश्यक छ।',
    'A transaction reference is required when recording payment.': 'भुक्तानी अभिलेख गर्दा कारोबार सन्दर्भ आवश्यक हुन्छ।',
    'Enter a transaction reference before recording payment.': 'भुक्तानी अभिलेख गर्नुअघि कारोबार सन्दर्भ लेख्नुहोस्।',
    'Insurance staff': 'बीमा कर्मचारी',
    'Farmers': 'किसानहरू',
    'Overview': 'अवलोकन',
    'Payments': 'भुक्तानीहरू',
    'Search farmers': 'किसान खोज्नुहोस्',
    'A rejection reason is required': 'अस्वीकारको कारण आवश्यक छ',
    'Proposed compensation cannot exceed the policy coverage limit': 'प्रस्तावित क्षतिपूर्ति बीमा सीमाभन्दा बढी हुन सक्दैन',
    'Proposed compensation must match the configured policy-rule estimate': 'प्रस्तावित क्षतिपूर्ति तोकिएको बीमा नियमको अनुमानसँग मिल्नुपर्छ',
    'Insurance Administration | CodeNova': 'बीमा प्रशासन | CodeNova',
    'Under Review': 'समीक्षामा',
    'Manual damage assessment only; AI-based assessment is not implemented. Eligibility and compensation depend on recorded policy terms and authorized decisions.': 'हातैले क्षति मूल्याङ्कन मात्र उपलब्ध छ; AI मूल्याङ्कन लागू गरिएको छैन। योग्यता र क्षतिपूर्ति अभिलेख गरिएका बीमा सर्त तथा आधिकारिक निर्णयमा निर्भर हुन्छ।',
    'Policies': 'बीमा योजनाहरू',
    'Insurance policies': 'बीमा योजनाहरू',
    'Approved coverage terms': 'स्वीकृत बीमा सर्तहरू',
    'Policy terms shown here come from approved applications. Records without dates or configured limits are not marked active.': 'यहाँ देखिएका बीमा सर्तहरू स्वीकृत आवेदनबाट लिइएका हुन्। मिति वा सीमा नतोकिएका अभिलेख सक्रिय भनेर चिनाइँदैनन्।',
    'Search farmer, policy, crop or location': 'किसान, बीमा, बाली वा स्थान खोज्नुहोस्',
    'Search policies': 'बीमा योजनाहरू खोज्नुहोस्',
    'No approved insurance applications found.': 'स्वीकृत बीमा आवेदन फेला परेन।',
    'Policy / farmer': 'बीमा / किसान',
    'Requested coverage': 'अनुरोध गरिएको बीमा रकम',
    'Limit / deductible': 'सीमा / कटौती',
    'Premium': 'बीमा शुल्क',
    'Term': 'अवधि',
    'Record state': 'अभिलेख अवस्था',
    'Expired': 'म्याद सकिएको',
    'Terms incomplete': 'सर्त अपूरो',
    'Not yet effective': 'अझै लागू भएको छैन',
    'View profile': 'प्रोफाइल हेर्नुहोस्',
    'Farmer profile': 'किसान प्रोफाइल',
    'Insurance applications': 'बीमा आवेदनहरू',
    'Damage claims': 'क्षति दाबीहरू',
    'Application history': 'आवेदन इतिहास',
    'Claim history': 'दाबी इतिहास',
    'Farmer history': 'किसान इतिहास',
    'No review history recorded.': 'समीक्षा इतिहास अभिलेख गरिएको छैन।',
    'No applications.': 'आवेदन छैन।',
    'No claims.': 'दाबी छैन।',
    'Registered': 'दर्ता मिति',
    'Farmer registrations': 'किसान दर्ता',
    'Registrations pending verification': 'पुष्टि हुन बाँकी दर्ता',
    'Verification decisions': 'पुष्टि निर्णयहरू',
    'Farmer verification decisions': 'किसान पुष्टि निर्णयहरू',
    'Pending farmer verification': 'पुष्टि हुन बाँकी किसान',
    'Crop damage claims': 'बाली क्षति दाबी',
    'Terms incomplete': 'सर्त अपूरो'
};
const ENGLISH_TRANSLATIONS = Object.fromEntries(
    Object.entries(NEPALI_TRANSLATIONS).map(([english, nepali]) => [nepali, english])
);

function translateElement(element, language) {
    const translations = language === 'ne' ? NEPALI_TRANSLATIONS : ENGLISH_TRANSLATIONS;
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let textNode;
    while ((textNode = walker.nextNode())) {
        const original = textNode.nodeValue;
        const trimmed = original.trim();
        const translated = translations[trimmed];
        if (translated) {
            textNode.nodeValue = original.replace(trimmed, translated);
        }
    }

    const elements = [element, ...element.querySelectorAll('*')];
    elements.forEach((item) => {
        ['placeholder', 'title', 'aria-label'].forEach((attribute) => {
            const value = item.getAttribute(attribute);
            if (value && translations[value]) {
                item.setAttribute(attribute, translations[value]);
            }
        });
    });
}

function setLanguage(language) {
    const selectedLanguage = language === 'ne' ? 'ne' : 'en';
    localStorage.setItem(LANGUAGE_KEY, selectedLanguage);
    document.documentElement.lang = selectedLanguage;
    translateElement(document.body, selectedLanguage);
    document.title = (selectedLanguage === 'ne' ? NEPALI_TRANSLATIONS : ENGLISH_TRANSLATIONS)[document.title] || document.title;

    const selector = document.getElementById('languageSelector');
    if (selector) {
        selector.value = selectedLanguage;
        selector.setAttribute('aria-label', selectedLanguage === 'ne' ? 'भाषा छान्नुहोस्' : 'Select language');
    }
}

function initLanguageSelector() {
    const headerActions = document.querySelector('.header-register') || document.querySelector('header');
    if (!headerActions) return;

    if (!document.getElementById('languageSelector')) {
        const selector = document.createElement('select');
        selector.id = 'languageSelector';
        selector.className = 'language-selector';
        selector.setAttribute('aria-label', 'Select language');
        selector.title = 'Select language';
        selector.innerHTML = '<option value="en">English</option><option value="ne">नेपाली</option>';
        selector.addEventListener('change', () => setLanguage(selector.value));
        headerActions.insertBefore(selector, headerActions.firstChild);
    }

    const language = localStorage.getItem(LANGUAGE_KEY) || 'en';
    setLanguage(language);

    const observer = new MutationObserver((mutations) => {
        const activeLanguage = localStorage.getItem(LANGUAGE_KEY) || 'en';
        mutations.forEach((mutation) => {
            mutation.addedNodes.forEach((node) => {
                if (node.nodeType === Node.ELEMENT_NODE) {
                    translateElement(node, activeLanguage);
                } else if (node.nodeType === Node.TEXT_NODE) {
                    const translations = activeLanguage === 'ne' ? NEPALI_TRANSLATIONS : ENGLISH_TRANSLATIONS;
                    const text = node.nodeValue.trim();
                    if (translations[text]) {
                        node.nodeValue = node.nodeValue.replace(text, translations[text]);
                    }
                }
            });
        });
    });
    observer.observe(document.body, { childList: true, subtree: true });
}

/* =========================================================
   GEOSPATIAL AREA & NEPALI UNITS CALCULATOR
   ========================================================= */
function calculatePolygonAreaM2(coords) {
    if (!coords || coords.length < 3) return 0;
    const R = 6378137; // Earth radius in meters
    let total = 0;
    const len = coords.length;
    const meanLat = (coords.reduce((sum, c) => sum + c[0], 0) / len) * (Math.PI / 180);
    const cosMeanLat = Math.cos(meanLat);

    for (let i = 0; i < len; i++) {
        const j = (i + 1) % len;
        const x1 = coords[i][1] * (Math.PI / 180) * R * cosMeanLat;
        const y1 = coords[i][0] * (Math.PI / 180) * R;
        const x2 = coords[j][1] * (Math.PI / 180) * R * cosMeanLat;
        const y2 = coords[j][0] * (Math.PI / 180) * R;
        total += (x1 * y2 - x2 * y1);
    }
    return Math.abs(total / 2);
}

function m2ToNepaliUnits(m2) {
    const ropani = m2 / 508.72;
    const bigha = m2 / 6772.63;
    const katha = m2 / 338.63;
    const hectare = m2 / 10000;
    return {
        m2: Math.round(m2),
        ropani: Number(ropani.toFixed(2)),
        bigha: Number(bigha.toFixed(2)),
        katha: Number(katha.toFixed(2)),
        hectare: Number(hectare.toFixed(2))
    };
}

// User Session Management
function getCurrentUser() {
    try { return JSON.parse(sessionStorage.getItem(STORAGE_KEYS.CURRENT_USER) || 'null'); }
    catch (_) { return null; }
}

function setCurrentUser(user) {
    if (user) {
        sessionStorage.setItem(STORAGE_KEYS.CURRENT_USER, JSON.stringify(user));
    } else {
        sessionStorage.removeItem(STORAGE_KEYS.CURRENT_USER);
    }
}

async function checkSessionAuth() {
    if (!sessionStorage.getItem('balibima_token')) {
        setCurrentUser(null);
        return null;
    }
    try {
        const user = await API.currentUser();
        setCurrentUser(user);
        return user;
    } catch (error) {
        setCurrentUser(null);
        if (error.status === 401) {
            // The server has rejected this token. Clear it immediately while
            // revoking the matching server session in the background.
            void API.logout();
            return null;
        }
        // A network/server error is not proof that the credentials are bad.
        // Keep the token so the user can retry after connectivity returns.
        throw error;
    }
}

async function logout() {
    await API.logout();
    setCurrentUser(null);
    window.location.href = 'login.html?msg=logged_out';
}

// Password toggle helper for eye icon
window.togglePasswordVisibility = function(inputId, btnEl) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const isPassword = input.type === 'password';
    input.type = isPassword ? 'text' : 'password';

    if (btnEl) {
        btnEl.innerHTML = isPassword ? `
            <svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/>
                <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/>
                <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/>
                <line x1="2" y1="2" x2="22" y2="22"/>
            </svg>
        ` : `
            <svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/>
                <circle cx="12" cy="12" r="3"/>
            </svg>
        `;
    }
};

// Format Currency
function formatNPR(num) {
    const n = Number(num) || 0;
    return 'NPR ' + n.toLocaleString('en-IN');
}

// Update Top Navigation Bar dynamically based on login state
function updateHeaderNav() {
    const user = getCurrentUser();
    const navLoginLink = document.getElementById('navLoginLink');
    const headerAuthBtn = document.getElementById('headerAuthBtn');
    const headerUserName = document.getElementById('headerUserName');

    if (user) {
        const isInspector = user.role === 'inspector';
        const isStaff = user.role === 'admin' || user.role === 'insurance_officer';
        const homeUrl = isInspector ? 'workflows.html#inspections' : isStaff ? 'admin.html' : 'dashboard.html';
        const userIcon = isStaff
            ? `<svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`
            : `<svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`;

        if (headerUserName) {
            headerUserName.innerHTML = `${userIcon} <span>${escapeHtml(user.name || 'User')}</span>`;
        }

        if (headerAuthBtn) {
            headerAuthBtn.innerHTML = `
                <div class="user-action-group">
                    <span class="user-pill">${userIcon} ${isStaff ? 'Insurance Staff' : escapeHtml(user.name.split(' ')[0])}</span>
                    <a class="btn sm" href="${homeUrl}">${isInspector ? 'Field Visits' : isStaff ? 'Insurance Panel' : 'Dashboard'}</a>
                    <button class="btn secondary sm" onclick="logout()">Logout</button>
                </div>
            `;
        }

        if (navLoginLink) {
            navLoginLink.textContent = isInspector ? 'Field Visits' : isStaff ? 'Insurance Panel' : 'Dashboard';
            navLoginLink.href = homeUrl;
        }
    }
    injectThemeToggle();
}

/* =========================================================
   PAGE CONTROLLERS
   ========================================================= */

// 0. HOME PAGE CONTROLLER
function initHomePage() {
    const homeCrop = document.getElementById('homeCrop');
    const homeValue = document.getElementById('homeValue');
    const homeArea = document.getElementById('homeArea');
    const homeAreaUnit = document.getElementById('homeAreaUnit');
    const resSum = document.getElementById('resSum');
    const resGross = document.getElementById('resGross');
    const resSubsidy = document.getElementById('resSubsidy');
    const resFarmer = document.getElementById('resFarmer');
    const homeApplyBtn = document.getElementById('homeApplyBtn');

    function updateHomeCalc() {
        if (!homeValue) return;
        const val = Math.max(0, Number(homeValue.value) || 0);
        if (resSum) resSum.textContent = val ? formatNPR(val) : 'Enter a value';
        if (resGross) resGross.textContent = 'Not configured';
        if (resSubsidy) resSubsidy.textContent = 'Unavailable';
        if (resFarmer) resFarmer.textContent = 'Not configured';

        if (homeApplyBtn) {
            const crop = homeCrop ? homeCrop.value : '';
            const area = homeArea ? homeArea.value : '';
            const unit = homeAreaUnit ? homeAreaUnit.value : 'Ropani';
            homeApplyBtn.href = `apply.html?crop=${encodeURIComponent(crop)}&val=${val}&area=${area}&unit=${encodeURIComponent(unit)}`;
        }
    }

    if (homeValue) {
        homeValue.addEventListener('input', updateHomeCalc);
        if (homeCrop) homeCrop.addEventListener('change', updateHomeCalc);
        if (homeArea) homeArea.addEventListener('input', updateHomeCalc);
        if (homeAreaUnit) homeAreaUnit.addEventListener('change', updateHomeCalc);
        updateHomeCalc();
    }

    // FAQ Accordion toggles
    const faqQuestions = document.querySelectorAll('.faq-question');
    faqQuestions.forEach(btn => {
        btn.addEventListener('click', function () {
            const item = this.closest('.faq-item');
            if (item) {
                const isCurrentlyActive = item.classList.contains('active');
                document.querySelectorAll('.faq-item').forEach(i => i.classList.remove('active'));
                if (!isCurrentlyActive) {
                    item.classList.add('active');
                }
            }
        });
    });
}

/// 1. LOGIN PAGE CONTROLLER
function initLoginPage() {
    const loginForm = document.getElementById('loginForm');
    if (!loginForm) return;
    document.querySelector('.demo-logins')?.remove();

    const messageEl = document.getElementById('loginMessage');
    const alertEl = document.getElementById('authStatusAlert');
    const submitBtn = document.getElementById('loginSubmitBtn') || loginForm.querySelector('button[type="submit"]');

    // Parse URL messages
    const urlParams = new URLSearchParams(window.location.search);
    const msgType = urlParams.get('msg');
    const redirectUrl = urlParams.get('redirect') || '';

    if (alertEl) {
        if (msgType === 'login_required') {
            alertEl.className = 'auth-alert warning';
            alertEl.innerHTML = `
                <svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                <span>Please log in to access your farmer dashboard.</span>
            `;
            alertEl.style.display = 'flex';
        } else if (msgType === 'admin_required') {
            alertEl.className = 'auth-alert warning';
            alertEl.innerHTML = `
                <svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
                <span>Administrator privileges required. Please log in with underwriter credentials.</span>
            `;
            alertEl.style.display = 'flex';
        } else if (msgType === 'logged_out') {
            alertEl.className = 'auth-alert success';
            alertEl.innerHTML = `
                <svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                <span>You have been logged out securely.</span>
            `;
            alertEl.style.display = 'flex';
        }
    }

    loginForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        if (messageEl) {
            messageEl.className = '';
            messageEl.textContent = '';
        }

        const formData = new FormData(loginForm);
        const phone = (formData.get('phone') || '').trim();
        const password = formData.get('password') || '';

        if (!phone || !password) {
            if (alertEl) {
                alertEl.className = 'auth-alert error';
                alertEl.innerHTML = `
                    <svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>
                    <span>Please enter both phone number and password.</span>
                `;
                alertEl.style.display = 'flex';
            }
            return;
        }

        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.innerHTML = `<span>Signing in...</span>`;
        }

        try {
            const user = await API.login(phone, password);
            setCurrentUser(user);
            if (alertEl) {
                alertEl.className = 'auth-alert success';
                alertEl.innerHTML = `
                    <svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                    <span>Login successful! Redirecting...</span>
                `;
                alertEl.style.display = 'flex';
            }
            setTimeout(() => {
                const isStaff = user.role === 'admin' || user.role === 'insurance_officer';
                const isInspector = user.role === 'inspector';
                const allowedRedirects = new Set(['dashboard.html', 'admin.html', 'workflows.html', 'apply.html', 'claim.html', 'index.html']);
                const requestedRedirect = allowedRedirects.has(redirectUrl) ? redirectUrl : '';
                const destination = isStaff ? 'admin.html' : isInspector ? 'workflows.html#inspections'
                    : (requestedRedirect && requestedRedirect !== 'admin.html' ? requestedRedirect : 'dashboard.html');
                window.location.href = destination;
            }, 600);
        } catch (err) {
            console.error('Login request failed', err);
            if (alertEl) {
                alertEl.className = 'auth-alert error';
                alertEl.innerHTML = `<span>${escapeHtml(err.message || 'Unable to log in. Please try again.')}</span>`;
                alertEl.style.display = 'flex';
            }
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.innerHTML = `<span>Login to Balibima</span><svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>`;
            }
        }
    });
}

// 2. REGISTER PAGE CONTROLLER
function initRegisterPage() {
    const registerForm = document.getElementById('registerForm');
    if (!registerForm) return;

    const alertEl = document.getElementById('authStatusAlert');
    const submitBtn = document.getElementById('registerSubmitBtn') || registerForm.querySelector('button[type="submit"]');

    function showAlert(msg, type) {
        if (!alertEl) return;
        alertEl.className = `auth-alert ${type}`;
        const iconSvg = type === 'success'
            ? `<svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`
            : `<svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>`;
        alertEl.innerHTML = `${iconSvg}<span>${escapeHtml(msg)}</span>`;
        alertEl.style.display = 'flex';
    }

    registerForm.addEventListener('submit', async function (e) {
        e.preventDefault();

        const formData = new FormData(registerForm);
        const name = (formData.get('name') || '').trim();
        const phone = (formData.get('phone') || '').trim();
        const email = (formData.get('email') || '').trim();
        const location = (formData.get('location') || '').trim();
        const password = formData.get('password') || '';
        const confirmPassword = formData.get('confirmPassword') || '';

        if (!name || name.length < 2) {
            showAlert('Full name is required (minimum 2 characters).', 'error');
            return;
        }

        if (!phone || phone.length < 4) {
            showAlert('Please enter a valid phone number.', 'error');
            return;
        }

        if (!location) {
            showAlert('District & Municipality location is required.', 'error');
            return;
        }

        if (password.length < 12) {
            showAlert('Password must be at least 12 characters long.', 'error');
            return;
        }

        if (password !== confirmPassword) {
            showAlert('Passwords do not match. Please verify both entries.', 'error');
            return;
        }

        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.innerHTML = `<span>Creating Account...</span>`;
        }

        try {
            const user = await API.register({ name, phone, email, location, password });
            setCurrentUser(user);
            showAlert('Account created successfully! Redirecting to your dashboard...', 'success');
            setTimeout(() => {
                window.location.href = 'dashboard.html';
            }, 800);
        } catch (err) {
            console.error('Registration API error', err);
            showAlert(err.message || 'Registration failed. Please check your information.', 'error');
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.innerHTML = `<span>Register Farmer Account</span><svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>`;
            }
        }
    });
}

// 3. FARMER DASHBOARD CONTROLLER (PROTECTED)
async function initDashboardPage(verifiedUser, verificationError) {
    const welcomeName = document.getElementById('welcomeName');
    if (!welcomeName) return;

    if (verificationError) {
        const status = document.getElementById('dashboardMessage');
        if (status) {
            status.hidden = false;
            status.style.display = 'flex';
            status.textContent = `Unable to verify your session. ${verificationError.message || 'Check your connection and refresh the page.'}`;
        }
        return;
    }

    const user = verifiedUser;
    if (!user) {
        // Protected: Only logged-in users can access farmer dashboard
        window.location.href = 'login.html?redirect=dashboard.html&msg=login_required';
        return;
    }
    if (user.role === 'admin' || user.role === 'insurance_officer') {
        window.location.href = 'admin.html';
        return;
    }
    if (user.role === 'inspector') { window.location.href = 'workflows.html#inspections'; return; }

    welcomeName.textContent = `Welcome, ${user.name}!`;
    const userLocationSub = document.getElementById('userLocationSub');
    if (userLocationSub && user.location) {
        userLocationSub.textContent = `Farm Location: ${user.location} | Phone: ${user.phone}`;
    }

    try {
        const [applications, claims, paymentResult, policyResult] = await Promise.all([
            API.listApplications(user.id),
            API.listClaims(user.id),
            API.farmerPayments().catch(() => ({ payments: [] })),
            API.myDemoPolicies().catch(() => ({ policies: [] }))
        ]);
        setStoredData(STORAGE_KEYS.APPLICATIONS, applications);
        setStoredData(STORAGE_KEYS.CLAIMS, claims);
        renderDashboardData(user, paymentResult.payments || [], policyResult.policies || []);
    } catch (error) {
        const status = document.getElementById('dashboardMessage');
        if (status) {
            status.hidden = false;
            status.style.display = 'flex';
            status.textContent = error.message;
        }
        console.error('Dashboard data could not be loaded', error);
    }
}

function renderDashboardData(user, paymentRecords = [], demoPolicies = []) {
    const allApps = getStoredData(STORAGE_KEYS.APPLICATIONS, []);
    const allClaims = getStoredData(STORAGE_KEYS.CLAIMS, []);

    const userApps = (user.role === 'admin')
        ? allApps
        : allApps.filter(a => a.phone === user.phone || a.farmerName.toLowerCase() === user.name.toLowerCase());

    const userClaims = (user.role === 'admin')
        ? allClaims
        : allClaims.filter(c => c.phone === user.phone || c.farmerName.toLowerCase() === user.name.toLowerCase());

    const appCount = document.getElementById('appCount');
    const pendingCount = document.getElementById('pendingCount');
    const claimCount = document.getElementById('claimCount');

    if (appCount) appCount.textContent = userApps.length;
    if (pendingCount) pendingCount.textContent = userApps.filter(a => ['pending', 'Submitted', 'Under Review', 'Additional Information Required'].includes(a.status)).length;
    if (claimCount) claimCount.textContent = userClaims.length;
    const demoPolicyCount = document.getElementById('demoPolicyCount');
    if (demoPolicyCount) demoPolicyCount.textContent = demoPolicies.filter((policy) => policy.policy_status === 'ACTIVE_DEMO').length;

    const appsListContainer = document.getElementById('applicationsList');
    if (appsListContainer) {
        if (userApps.length === 0) {
            appsListContainer.innerHTML = `
                <div class="empty">
                    <p>You haven't submitted any crop insurance applications yet.</p>
                    <a class="btn sm" href="apply.html" style="margin-top:10px;">Apply for Insurance Now</a>
                </div>
            `;
        } else {
            let html = `
                <table>
                    <thead>
                        <tr>
                            <th>Application reference</th>
                            <th>Crop</th>
                            <th>Land Area</th>
                            <th>Insured Value</th>
                            <th>Farmer Premium</th>
                            <th>Govt Subsidy</th>
                            <th>Status</th>
                            <th>Applied Date</th>
                            <th>Action</th>
                        </tr>
                    </thead>
                    <tbody>
            `;

            userApps.forEach(app => {
                const statusClass = (app.status || 'Pending').toLowerCase().replace(/\s+/g, '-');
                const payment = paymentRecords.find((record) => Number(record.application_id) === Number(app.applicationDbId));
                html += `
                    <tr>
                        <td><b>${escapeHtml(app.applicationRef || app.id)}</b></td>
                        <td>${escapeHtml(app.crop)}</td>
                        <td>${app.area} ${app.areaUnit || 'Ropani'}</td>
                        <td>${formatNPR(app.cropValue)}</td>
                        <td><b style="color:var(--dark-green);">${app.farmerShare == null ? 'Not configured' : formatNPR(app.farmerShare)}</b></td>
                        <td><small style="color:var(--green);">${app.subsidy == null ? 'No current rule' : formatNPR(app.subsidy)}</small></td>
                        <td><span class="status ${statusClass}">${escapeHtml(app.status || 'Pending')}</span>${app.informationRequested ? `<small class="review-message">Action required: ${escapeHtml(app.informationRequested)}</small>` : app.reviewReason ? `<small class="review-message">${escapeHtml(app.reviewReason)}</small>` : ''}</td>
                        <td>${app.appliedAt || 'Recent'}</td>
                        <td>
                            <div style="display:flex; gap:6px; flex-wrap:wrap;">
                                <button type="button" class="btn secondary sm" onclick="viewLandPlotModal('${app.id}')" title="View plotted farm boundary on map" style="display:inline-flex; align-items:center; gap:4px;">
                                    <svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                        <polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/>
                                        <line x1="9" y1="3" x2="9" y2="18"/>
                                        <line x1="15" y1="6" x2="15" y2="21"/>
                                    </svg>
                                    Plot
                                </button>
                                ${app.workflowStatus === 'ADDITIONAL_INFORMATION_REQUIRED' ? `<a class="btn sm" href="apply.html?correction=${Number(app.applicationDbId)}">Provide corrections</a>` : ''}
                                ${['APPROVED_AWAITING_PAYMENT', 'PAID_AWAITING_ISSUANCE'].includes(app.workflowStatus) ? `<a class="btn sm" href="payment.html?appId=${Number(app.applicationDbId)}">${app.workflowStatus === 'PAID_AWAITING_ISSUANCE' ? 'Payment details' : 'Review / simulate payment'}</a>` : ''}
                                ${payment ? `<small class="demo-payment-summary">DEMO ${escapeHtml(payment.status)} · ${escapeHtml(payment.payment_reference)}${payment.receipt_reference ? ` · Receipt ${escapeHtml(payment.receipt_reference)}` : ''}</small>` : ''}
                                ${payment ? `<a class="btn secondary sm" href="payment.html?appId=${Number(app.applicationDbId)}#paymentResults">View Payment Receipt</a>` : ''}
                                ${app.workflowStatus === 'ACTIVE' ? `<a class="btn secondary sm" href="claim.html?appId=${encodeURIComponent(app.id)}" title="Report damage for this policy">Damage</a>` : ''}
                            </div>
                        </td>
                    </tr>
                `;
            });

            html += `</tbody></table>`;
            appsListContainer.innerHTML = html;
        }
    }

    const policyList = document.getElementById('demoPoliciesList');
    if (policyList) {
        policyList.innerHTML = demoPolicies.length ? `<div class="table-wrap"><table><thead><tr><th>Policy reference</th><th>Application</th><th>Crop</th><th>Coverage dates</th><th>Farmer contribution</th><th>Status</th><th>Actions</th></tr></thead><tbody>
            ${demoPolicies.map((policy) => `<tr><td>${escapeHtml(policy.policy_reference)}</td><td>${escapeHtml(policy.application_reference)}</td><td>${escapeHtml(policy.crop_name)}</td>
                <td>${escapeHtml(policy.coverage_start_date)} – ${escapeHtml(policy.coverage_end_date)}</td><td>${formatNPR(policy.farmer_contribution)}</td>
                <td><span class="status">${escapeHtml(String(policy.policy_status).replace(/_/g, ' '))}</span><small>DEMONSTRATION ONLY — NOT A VALID INSURANCE POLICY</small></td>
                <td><div class="policy-actions"><a class="btn secondary sm" href="policy.html?id=${Number(policy.id)}">View Policy</a><button type="button" class="btn secondary sm" data-download-demo-policy="${Number(policy.id)}">Download Demo Policy</button><a class="btn secondary sm" href="payment.html?appId=${Number(policy.application_id)}#paymentResults">View Payment Receipt</a></div></td></tr>`).join('')}
            </tbody></table></div>` : '<div class="empty"><p>No demonstration policies have been issued.</p></div>';
        policyList.querySelectorAll('[data-download-demo-policy]').forEach((button) => button.addEventListener('click', async () => {
            button.disabled = true;
            try {
                const blob = await API.downloadDemoPolicy(button.dataset.downloadDemoPolicy);
                const url = URL.createObjectURL(blob);
                const link = document.createElement('a'); link.href = url; link.download = 'balibima-demo-policy.pdf'; link.click();
                setTimeout(() => URL.revokeObjectURL(url), 30000);
            } catch (error) { alert(error.message); }
            finally { button.disabled = false; }
        }));
    }

    const claimsListContainer = document.getElementById('claimsList');
    if (claimsListContainer) {
        if (userClaims.length === 0) {
            claimsListContainer.innerHTML = `
                <div class="empty">
                    <p>No damage claims reported. Your crops are safe!</p>
                </div>
            `;
        } else {
            let html = `
                <table>
                    <thead>
                        <tr>
                            <th>Claim ID</th>
                            <th>Policy ID</th>
                            <th>Crop</th>
                            <th>Damage Date</th>
                            <th>Damage Cause</th>
                            <th>Description</th>
                            <th>Status</th>
                            <th>Reported Date</th>
                        </tr>
                    </thead>
                    <tbody>
            `;

            userClaims.forEach(claim => {
                const statusClass = (claim.status || 'Pending').toLowerCase().replace(/\s+/g, '-');
                html += `
                    <tr>
                        <td><b>${claim.id}</b></td>
                        <td>${claim.applicationId || 'N/A'}</td>
                        <td>${claim.crop}</td>
                        <td>${claim.damageDate}</td>
                        <td>${claim.reason}</td>
                        <td><span title="${escapeHtml(claim.description)}">${escapeHtml(claim.description).slice(0, 50)}${claim.description.length > 50 ? '...' : ''}</span></td>
                        <td><span class="status ${statusClass}">${claim.status || 'Pending'}</span></td>
                        <td>${claim.reportedAt || 'Recent'}</td>
                    </tr>
                `;
            });

            html += `</tbody></table>`;
            claimsListContainer.innerHTML = html;
        }
    }

    renderDashboardSoilWidget();
}

/* =========================================================
   4. APPLY FOR INSURANCE & GIS LAND PLOTTING
   ========================================================= */
let currentPlotPoints = [];
let landMapInstance = null;
let plotPolygonLayer = null;
let plotMarkerLayers = [];
let fallbackCanvasCtx = null;
let latestCalculatedAreaUnits = null;
let provinceGeoJson = null;
let highlightedProvinceLayer = null;
let mapBaseLayers = null;
let activeMapProvider = null;
let mapProviderTimers = {};
let mapProviderErrors = {};
let mapCanvasMode = false;
let selectedProvince = 'all';
let mapCanvasBounds = { south: 26.2, west: 80.0, north: 30.5, east: 88.3 };

function initApplyPage() {
    const applicationForm = document.getElementById('applicationForm');
    if (!applicationForm) return;

    let user = getCurrentUser();
    if (!user) {
        window.location.href = 'login.html?redirect=apply.html&msg=login_required';
        return;
    }
    if (user.role === 'admin' || user.role === 'insurance_officer') {
        window.location.href = 'admin.html';
        return;
    }
    if (user.role === 'inspector') { window.location.href = 'workflows.html#inspections'; return; }

    if (applicationForm.dataset.wizard === 'true' && typeof window.initApplicationWizard === 'function') {
        initLandPlottingMap();
        window.initApplicationWizard();
        return;
    }

    const farmerNameInput = document.getElementById('farmerName');
    const farmerPhoneInput = document.getElementById('farmerPhone');
    const farmerLocationInput = document.getElementById('farmerLocation');

    if (farmerNameInput && !farmerNameInput.value) farmerNameInput.value = user.name || '';
    if (farmerPhoneInput && !farmerPhoneInput.value) farmerPhoneInput.value = user.phone || '';
    if (farmerLocationInput && !farmerLocationInput.value) farmerLocationInput.value = user.location || '';

    const cropValueInput = document.getElementById('cropValueInput') || document.querySelector('input[name="cropValue"]');
    const subsidyRuleSelect = document.getElementById('subsidyRuleSelect');
    const subsidyEstimate = document.getElementById('subsidyEstimate');

    // Prefill from URL query params
    const urlParams = new URLSearchParams(window.location.search);
    const paramCrop = urlParams.get('crop');
    const paramVal = urlParams.get('val');
    const paramArea = urlParams.get('area');
    const paramUnit = urlParams.get('unit');

    const cropSelect = document.querySelector('select[name="crop"]');
    const areaInput = document.getElementById('areaInput') || document.querySelector('input[name="area"]');
    const areaUnitSelect = document.getElementById('areaUnitSelect') || document.querySelector('select[name="areaUnit"]');

    if (paramCrop && cropSelect) cropSelect.value = paramCrop;
    if (paramVal && cropValueInput) cropValueInput.value = paramVal;
    if (paramArea && areaInput) areaInput.value = paramArea;
    if (paramUnit && areaUnitSelect) areaUnitSelect.value = paramUnit;

    let activeSubsidyRules = [];
    const refreshSubsidyEstimate = async () => {
        if (!subsidyRuleSelect || !subsidyEstimate) return;
        const rule = activeSubsidyRules.find((item) => String(item.id) === subsidyRuleSelect.value);
        if (!rule) return;
        const district = applicationForm.elements.district.value.trim();
        const crop = cropSelect?.value || '';
        const season = applicationForm.elements.season.value.trim();
        const area = Number(areaInput?.value) || 0;
        const insuredValue = Number(cropValueInput?.value) || 0;
        if (!district || !crop || !season || !area) return;
        subsidyEstimate.textContent = 'Calculating estimate…';
        try {
            const result = await API.estimateSubsidy({ rule_id: rule.id, district, crop, season, area, area_unit: areaUnitSelect?.value || 'Ropani', insured_value: insuredValue });
            subsidyEstimate.textContent = `Estimated NPR ${Number(result.estimate).toLocaleString()} — ${result.label}. Source: ${result.breakdown.source_reference}.`;
        } catch (error) {
            subsidyEstimate.textContent = error.message;
        }
    };
    if (subsidyRuleSelect) {
        API.subsidyRules().then(({ rules }) => {
            activeSubsidyRules = rules || [];
            subsidyRuleSelect.innerHTML = '<option value="">Select a current program rule</option>' + activeSubsidyRules.map((rule) => `<option value="${rule.id}">${escapeHtml(rule.program_name)} — ${escapeHtml(rule.crop_name)} / ${escapeHtml(rule.district)}</option>`).join('');
        }).catch(() => {});
        subsidyRuleSelect.addEventListener('change', refreshSubsidyEstimate);
        for (const field of [cropValueInput, areaInput, cropSelect, applicationForm.elements.district, applicationForm.elements.season]) field?.addEventListener('input', refreshSubsidyEstimate);
    }

    // Initialize GIS Land Plotting Map
    initLandPlottingMap();

    // Handle Form Submit
    const messageEl = document.getElementById('applicationMessage');

    applicationForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        messageEl.className = 'full';
        messageEl.textContent = '';

        const formData = new FormData(applicationForm);
        const farmerName = formData.get('farmerName');
        const phone = formData.get('phone');
        const location = formData.get('location');
        const crop = formData.get('crop');
        const area = formData.get('area');
        const areaUnit = formData.get('areaUnit') || 'Ropani';
        const plantingDate = formData.get('plantingDate');
        const harvestDate = formData.get('harvestDate') || '';
        const cropValue = Number(formData.get('cropValue')) || 0;
        const notes = formData.get('notes') || '';

        const landFiles = formData.getAll('landDocuments').filter((file) => file && file.size);

        const newAppId = 'APP-2026-' + (Math.floor(100 + Math.random() * 900));

        // Read plotted coordinates
        let plottedCoords = [];
        const coordsRaw = document.getElementById('landCoordinates')?.value;
        if (coordsRaw) {
            try {
                plottedCoords = JSON.parse(coordsRaw);
            } catch (err) {
                plottedCoords = currentPlotPoints;
            }
        } else if (currentPlotPoints.length > 0) {
            plottedCoords = currentPlotPoints;
        }

        const measuredM2 = calculatePolygonAreaM2(plottedCoords);

        const newApplication = {
            id: newAppId,
            farmerName,
            phone,
            location,
            crop,
            area,
            areaUnit,
            plantingDate,
            harvestDate,
            cropValue,
            notes,
            status: 'Pending',
            appliedAt: new Date().toISOString().split('T')[0],
            landCoordinates: plottedCoords,
            landAreaM2: measuredM2,
            landVerificationStatus: 'Pending'
        };

        const submitButton = applicationForm.querySelector('[type="submit"]');
        if (submitButton) submitButton.disabled = true;
        try {
            if (!landFiles.length) throw new Error('Upload at least one land ownership or authorization document.');
            const uploadedDocs = [];
            for (const file of landFiles) uploadedDocs.push(await API.uploadPrivateDocument(file, 'land'));
            newApplication.id = await API.createApplication(user, {
                crop,
                area,
                location,
                plantingDate,
                harvestDate,
                cropValue,
                requestedCoverage: cropValue,
                areaUnit,
                notes,
                legalName: farmerName,
                district: formData.get('district'),
                municipality: formData.get('municipality'),
                ward: formData.get('ward'),
                kittaNumber: formData.get('kittaNumber'),
                ownershipType: formData.get('ownershipType'),
                season: formData.get('season'),
                landDocumentIds: uploadedDocs.map((item) => item.document_id)
            });
        } catch (error) {
            showMessage(messageEl, error.message || 'Unable to submit the application.', 'error');
            if (submitButton) submitButton.disabled = false;
            return;
        }

        const applications = getStoredData(STORAGE_KEYS.APPLICATIONS, []);
        applications.unshift(newApplication);
        setStoredData(STORAGE_KEYS.APPLICATIONS, applications);

        showMessage(messageEl, `Application submitted with GIS Land Plot #${newApplication.id}! Redirecting...`, 'success');
        setTimeout(() => {
            window.location.href = 'dashboard.html';
        }, 1200);
    });
}

function initLandPlottingMap() {
    const mapEl = document.getElementById('landMap');
    if (!mapEl) return;

    // Check if Leaflet is available
    if (typeof L !== 'undefined') {
        if (landMapInstance) {
            landMapInstance.off();
            landMapInstance.remove();
        }
        landMapInstance = L.map(mapEl, { minZoom: 5, maxZoom: 19 }).setView([28.2, 84.0], 7);

        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '© OpenStreetMap contributors | Balibima'
        }).addTo(landMapInstance);

        landMapInstance.eachLayer(layer => {
            if (layer instanceof L.TileLayer) landMapInstance.removeLayer(layer);
        });
        const mapTilerKey = String(window.BALIBIMA_CONFIG?.MAPTILER_API_KEY || '').trim();
        mapBaseLayers = {
            satellite: L.tileLayer(`https://api.maptiler.com/maps/hybrid-v4/{z}/{x}/{y}.png?key=${encodeURIComponent(mapTilerKey)}`, {
                maxZoom: 20,
                minZoom: 1,
                tileSize: 512,
                zoomOffset: -1,
                crossOrigin: true,
                attribution: '&copy; <a href="https://www.maptiler.com/copyright/" target="_blank" rel="noopener">MapTiler</a> &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>'
            }),
            street: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
                maxZoom: 19,
                attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>'
            })
        };
        const restoreMapView = Boolean(window.lastLandMapView);
        landMapInstance.setView(window.lastLandMapView?.center || [28.2, 84.0], window.lastLandMapView?.zoom || 7);
        setLandMapProvider(mapTilerKey ? 'satellite' : 'street', false);
        if (!mapTilerKey) showMapProviderNotice('MapTiler key is not configured. Showing the standard OpenStreetMap view.');
        landMapInstance.on('moveend', () => {
            const center = landMapInstance.getCenter();
            window.lastLandMapView = { center: [center.lat, center.lng], zoom: landMapInstance.getZoom() };
        });
        if (!restoreMapView) focusAllNepal(false);
        loadProvinceBoundaries(!restoreMapView);

        // Click on map to add vertex point
        landMapInstance.on('click', function (e) {
            addPlotPoint([e.latlng.lat, e.latlng.lng]);
        });
    } else {
        // Graceful Canvas Fallback if Leaflet fails to load offline
        mapCanvasMode = true;
        initCanvasFallbackMap(mapEl);
        loadProvinceBoundaries();
    }
    if (currentPlotPoints.length) renderPlotLayers();
}

const NEPAL_MAP_BOUNDS = [[26.2, 80.0], [30.5, 88.3]];

function showMapProviderNotice(message) {
    const notice = document.getElementById('mapProviderNotice');
    if (!notice) return;
    notice.textContent = message;
    notice.hidden = false;
}

function clearMapProviderNotice() {
    const notice = document.getElementById('mapProviderNotice');
    if (notice) notice.hidden = true;
}

function updateMapProviderButtons(provider) {
    document.getElementById('satelliteView')?.setAttribute('aria-pressed', String(provider === 'satellite'));
    document.getElementById('streetView')?.setAttribute('aria-pressed', String(provider === 'street'));
}

function setLandMapProvider(provider, manual = true) {
    if (!landMapInstance && mapCanvasMode) {
        if (typeof L === 'undefined') {
            showMapProviderNotice('Leaflet is unavailable; the offline field sketch remains active.');
            return;
        }
        const center = [(mapCanvasBounds.south + mapCanvasBounds.north) / 2, (mapCanvasBounds.west + mapCanvasBounds.east) / 2];
        const span = mapCanvasBounds.east - mapCanvasBounds.west;
        window.lastLandMapView = { center, zoom: Math.max(5, Math.min(15, Math.round(7 + Math.log2(8.3 / span)))) };
        mapCanvasMode = false;
        initLandPlottingMap();
        if (activeMapProvider === provider) return;
        return setLandMapProvider(provider, manual);
    }
    if (!landMapInstance || !mapBaseLayers?.[provider]) return;
    clearTimeout(mapProviderTimers[provider]);
    if (activeMapProvider) clearTimeout(mapProviderTimers[activeMapProvider]);
    mapProviderErrors[provider] = 0;
    if (activeMapProvider && mapBaseLayers[activeMapProvider]) landMapInstance.removeLayer(mapBaseLayers[activeMapProvider]);
    activeMapProvider = provider;
    const layer = mapBaseLayers[provider];
    layer.off('tileerror tileload load');
    let successfulTiles = 0;
    layer.on('tileload', () => {
        successfulTiles += 1;
        mapProviderErrors[provider] = 0;
        if (provider === 'satellite') clearMapProviderNotice();
    });
    layer.on('tileerror', () => {
        mapProviderErrors[provider] = (mapProviderErrors[provider] || 0) + 1;
        if (mapProviderErrors[provider] >= 3) handleMapProviderFailure(provider);
    });
    layer.on('load', () => {
        if (provider === 'satellite') clearMapProviderNotice();
    });
    layer.addTo(landMapInstance);
    updateMapProviderButtons(provider);
    mapProviderTimers[provider] = setTimeout(() => {
        if (successfulTiles === 0 && activeMapProvider === provider) handleMapProviderFailure(provider);
    }, 12000);
    if (manual && provider === 'satellite') showMapProviderNotice('Trying MapTiler satellite imagery…');
    if (manual && provider === 'street') clearMapProviderNotice();
}

function handleMapProviderFailure(provider) {
    if (activeMapProvider !== provider) return;
    clearTimeout(mapProviderTimers[provider]);
    if (provider === 'satellite') {
        showMapProviderNotice('Satellite imagery is unavailable. Switched to standard map.');
        setLandMapProvider('street', false);
        return;
    }
    showMapProviderNotice('Online map tiles are unavailable. Switched to the simple offline field sketch.');
    const mapEl = document.getElementById('landMap');
    if (!mapEl) return;
    const current = landMapInstance.getCenter();
    const zoom = landMapInstance.getZoom();
    const span = Math.max(0.35, 4.3 * Math.pow(2, (7 - zoom)));
    mapCanvasBounds = { south: current.lat - span / 2, north: current.lat + span / 2, west: current.lng - span, east: current.lng + span };
    landMapInstance.off();
    landMapInstance.remove();
    landMapInstance = null;
    mapCanvasMode = true;
    initCanvasFallbackMap(mapEl);
}

async function loadProvinceBoundaries(navigate = true) {
    if (!provinceGeoJson) {
        try {
            const response = await fetch('data/nepal-provinces.geojson');
            if (!response.ok) throw new Error(`Boundary request returned ${response.status}`);
            const data = await response.json();
            if (data.type !== 'FeatureCollection' || !Array.isArray(data.features) || data.features.length !== 7) {
                throw new Error('Expected seven province boundary features');
            }
            provinceGeoJson = data;
            if (mapCanvasMode) renderPlotLayers();
        } catch (error) {
            showMapProviderNotice('Province boundaries could not be loaded. Nepal overview remains available.');
            return;
        }
    }
    if (selectedProvince !== 'all') focusProvince(selectedProvince, false, navigate);
    else if (landMapInstance && !window.lastLandMapView) focusAllNepal(false);
}

function focusProvince(provinceName, animate = true, fit = true) {
    selectedProvince = provinceName;
    const feature = provinceGeoJson?.features.find(item => item.properties?.PR_NAME === provinceName);
    if (!feature) {
        showMapProviderNotice(`Boundary for ${provinceName} is unavailable.`);
        return;
    }
    if (mapCanvasMode) {
        const points = [];
        const visit = coordinates => {
            if (typeof coordinates[0] === 'number') points.push(coordinates);
            else coordinates.forEach(visit);
        };
        visit(feature.geometry.coordinates);
        setCanvasBoundsFromCoordinates(points);
        renderPlotLayers();
        return;
    }
    if (!landMapInstance || typeof L === 'undefined') return;
    if (highlightedProvinceLayer) landMapInstance.removeLayer(highlightedProvinceLayer);
    highlightedProvinceLayer = L.geoJSON(feature, {
        style: { color: '#facc15', weight: 3, opacity: 1, fillColor: '#facc15', fillOpacity: 0.08, interactive: false }
    }).addTo(landMapInstance);
    if (fit) landMapInstance.fitBounds(highlightedProvinceLayer.getBounds(), { padding: [26, 26], maxZoom: 10, animate });
}

function setCanvasBoundsFromCoordinates(coordinates) {
    if (!coordinates.length) return;
    const longs = coordinates.map(point => point[0]);
    const lats = coordinates.map(point => point[1]);
    const paddingLat = (Math.max(...lats) - Math.min(...lats)) * 0.08;
    const paddingLng = (Math.max(...longs) - Math.min(...longs)) * 0.08;
    mapCanvasBounds = {
        south: Math.min(...lats) - paddingLat, north: Math.max(...lats) + paddingLat,
        west: Math.min(...longs) - paddingLng, east: Math.max(...longs) + paddingLng
    };
}

function focusAllNepal(animate = true) {
    selectedProvince = 'all';
    const selector = document.getElementById('provinceSelect');
    if (selector) selector.value = 'all';
    if (highlightedProvinceLayer && landMapInstance) landMapInstance.removeLayer(highlightedProvinceLayer);
    highlightedProvinceLayer = null;
    if (mapCanvasMode) {
        mapCanvasBounds = { south: 26.2, west: 80.0, north: 30.5, east: 88.3 };
        renderPlotLayers();
    } else if (landMapInstance) {
        const geoLayer = provinceGeoJson ? L.geoJSON(provinceGeoJson) : null;
        const bounds = geoLayer?.getBounds();
        landMapInstance.fitBounds(bounds?.isValid() ? bounds : NEPAL_MAP_BOUNDS, { padding: [24, 24], animate });
    }
}

function initializeMapControls() {
    document.getElementById('provinceSelect')?.addEventListener('change', event => {
        const value = event.target.value;
        if (value === 'all') focusAllNepal();
        else {
            selectedProvince = value;
            if (provinceGeoJson) focusProvince(value);
            else loadProvinceBoundaries();
        }
    });
    document.getElementById('viewAllNepal')?.addEventListener('click', () => focusAllNepal());
    document.getElementById('satelliteView')?.addEventListener('click', () => setLandMapProvider('satellite'));
    document.getElementById('streetView')?.addEventListener('click', () => setLandMapProvider('street'));
}

document.addEventListener('DOMContentLoaded', initializeMapControls, { once: true });

function addPlotPoint(latlng) {
    currentPlotPoints.push(latlng);
    renderPlotLayers();
}

function undoLastPlotPoint() {
    if (currentPlotPoints.length > 0) {
        currentPlotPoints.pop();
        renderPlotLayers();
    }
}

function clearPlotMap() {
    currentPlotPoints = [];
    renderPlotLayers();
}

function renderPlotLayers() {
    const pointsCountEl = document.getElementById('plotPointsCount');
    const areaM2El = document.getElementById('plotAreaM2');
    const areaRopaniEl = document.getElementById('plotAreaRopani');
    const areaBighaEl = document.getElementById('plotAreaBigha');
    const btnSyncArea = document.getElementById('btnSyncArea');
    const landCoordsInput = document.getElementById('landCoordinates');

    if (pointsCountEl) pointsCountEl.textContent = `${currentPlotPoints.length} Points Plotted`;

    // Save to hidden input
    if (landCoordsInput) {
        landCoordsInput.value = JSON.stringify(currentPlotPoints);
    }

    if (typeof L !== 'undefined' && landMapInstance) {
        // Clear old layers
        if (plotPolygonLayer) {
            landMapInstance.removeLayer(plotPolygonLayer);
            plotPolygonLayer = null;
        }
        plotMarkerLayers.forEach(m => landMapInstance.removeLayer(m));
        plotMarkerLayers = [];

        // Add markers
        currentPlotPoints.forEach((pt, idx) => {
            const marker = L.circleMarker(pt, {
                radius: 6,
                fillColor: '#16a34a',
                color: '#ffffff',
                weight: 2,
                opacity: 1,
                fillOpacity: 0.9
            }).addTo(landMapInstance);
            marker.bindTooltip(`P${idx + 1}`, { permanent: false, direction: 'top' });
            plotMarkerLayers.push(marker);
        });

        // Draw polygon / line
        if (currentPlotPoints.length >= 3) {
            plotPolygonLayer = L.polygon(currentPlotPoints, {
                color: '#15803d',
                weight: 3,
                fillColor: '#22c55e',
                fillOpacity: 0.35
            }).addTo(landMapInstance);
        } else if (currentPlotPoints.length === 2) {
            plotPolygonLayer = L.polyline(currentPlotPoints, {
                color: '#15803d',
                weight: 3,
                dashArray: '5, 5'
            }).addTo(landMapInstance);
        }
    } else if (fallbackCanvasCtx) {
        drawCanvasFallbackPlot();
    }

    // Compute area
    if (currentPlotPoints.length >= 3) {
        const areaM2 = calculatePolygonAreaM2(currentPlotPoints);
        latestCalculatedAreaUnits = m2ToNepaliUnits(areaM2);

        if (areaM2El) areaM2El.textContent = `${latestCalculatedAreaUnits.m2.toLocaleString()} m²`;
        if (areaRopaniEl) areaRopaniEl.textContent = `${latestCalculatedAreaUnits.ropani} Ropani`;
        if (areaBighaEl) areaBighaEl.textContent = `${latestCalculatedAreaUnits.bigha} Bigha`;
        if (btnSyncArea) btnSyncArea.style.display = 'inline-block';
    } else {
        latestCalculatedAreaUnits = null;
        if (areaM2El) areaM2El.textContent = '0 m²';
        if (areaRopaniEl) areaRopaniEl.textContent = '0.00 Ropani';
        if (areaBighaEl) areaBighaEl.textContent = '0.00 Bigha';
        if (btnSyncArea) btnSyncArea.style.display = 'none';
    }
}

function syncPlottedAreaToForm() {
    if (!latestCalculatedAreaUnits) return;
    const areaInput = document.getElementById('areaInput') || document.querySelector('input[name="area"]');
    const unitSelect = document.getElementById('areaUnitSelect') || document.querySelector('select[name="areaUnit"]');
    if (!areaInput) return;

    const currentUnit = unitSelect ? unitSelect.value : 'Ropani';
    if (currentUnit === 'Bigha') {
        areaInput.value = latestCalculatedAreaUnits.bigha;
    } else if (currentUnit === 'Katha') {
        areaInput.value = latestCalculatedAreaUnits.katha;
    } else if (currentUnit === 'Hectare') {
        areaInput.value = latestCalculatedAreaUnits.hectare;
    } else {
        areaInput.value = latestCalculatedAreaUnits.ropani;
    }

    // Trigger subsidy calculation
    const cropValueInput = document.getElementById('cropValueInput');
    if (cropValueInput && cropValueInput.dispatchEvent) {
        cropValueInput.dispatchEvent(new Event('input'));
    }
    showToast(`Plotted area of ${areaInput.value} ${currentUnit} applied to form!`);
}

function getUserLocation() {
    if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
            pos => {
                const latlng = [pos.coords.latitude, pos.coords.longitude];
                if (typeof L !== 'undefined' && landMapInstance) {
                    landMapInstance.setView(latlng, 16);
                    L.marker(latlng).addTo(landMapInstance).bindPopup('You are here').openPopup();
                }
                showToast('Centered on your GPS location!');
            },
            err => {
                showToast('Unable to access GPS location.');
            }
        );
    } else {
        showToast('Geolocation not supported by your browser.');
    }
}

// Fallback Canvas Map when offline
function initCanvasFallbackMap(containerEl) {
    containerEl.innerHTML = '';
    const canvas = document.createElement('canvas');
    canvas.className = 'canvas-map-fallback';
    canvas.width = containerEl.clientWidth || 600;
    canvas.height = 380;
    containerEl.appendChild(canvas);

    fallbackCanvasCtx = canvas.getContext('2d');
    drawCanvasFallbackPlot();
    let dragStart = null;
    let dragged = false;
    canvas.addEventListener('pointerdown', event => {
        dragStart = { x: event.clientX, y: event.clientY, bounds: { ...mapCanvasBounds } };
        dragged = false;
        canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', event => {
        if (!dragStart) return;
        const dx = event.clientX - dragStart.x;
        const dy = event.clientY - dragStart.y;
        if (Math.abs(dx) + Math.abs(dy) > 4) dragged = true;
        const lngShift = -dx / canvas.clientWidth * (dragStart.bounds.east - dragStart.bounds.west);
        const latShift = dy / canvas.clientHeight * (dragStart.bounds.north - dragStart.bounds.south);
        mapCanvasBounds = { west: dragStart.bounds.west + lngShift, east: dragStart.bounds.east + lngShift, south: dragStart.bounds.south + latShift, north: dragStart.bounds.north + latShift };
        drawCanvasFallbackPlot();
    });
    canvas.addEventListener('pointerup', event => {
        if (!dragged && dragStart) {
            const rect = canvas.getBoundingClientRect();
            const x = event.clientX - rect.left;
            const y = event.clientY - rect.top;
            const lat = mapCanvasBounds.north - y / canvas.clientHeight * (mapCanvasBounds.north - mapCanvasBounds.south);
            const lng = mapCanvasBounds.west + x / canvas.clientWidth * (mapCanvasBounds.east - mapCanvasBounds.west);
            addPlotPoint([lat, lng]);
        }
        dragStart = null;
    });
    canvas.addEventListener('wheel', event => {
        event.preventDefault();
        const rect = canvas.getBoundingClientRect();
        const xRatio = (event.clientX - rect.left) / canvas.clientWidth;
        const yRatio = (event.clientY - rect.top) / canvas.clientHeight;
        const factor = event.deltaY < 0 ? 0.8 : 1.25;
        const longitude = mapCanvasBounds.east - mapCanvasBounds.west;
        const latitude = mapCanvasBounds.north - mapCanvasBounds.south;
        const west = mapCanvasBounds.west + longitude * xRatio;
        const north = mapCanvasBounds.north - latitude * yRatio;
        const nextLon = longitude * factor;
        const nextLat = latitude * factor;
        mapCanvasBounds = { west: west - nextLon * xRatio, east: west + nextLon * (1 - xRatio), north: north + nextLat * yRatio, south: north - nextLat * (1 - yRatio) };
        drawCanvasFallbackPlot();
    }, { passive: false });
}

function drawCanvasFallbackPlot() {
    if (!fallbackCanvasCtx) return;
    const ctx = fallbackCanvasCtx;
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;

    // Draw agricultural grid
    ctx.fillStyle = '#eaf3e8';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = '#d4e6d1';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 30) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
    }
    for (let y = 0; y < h; y += 30) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
    }

    ctx.fillStyle = '#4b6352';
    ctx.font = '12px sans-serif';
    ctx.fillText('Offline field sketch · Nepal view', 15, 25);

    const toCanvas = point => ({
        x: (point[0] - mapCanvasBounds.west) / (mapCanvasBounds.east - mapCanvasBounds.west) * w,
        y: (mapCanvasBounds.north - point[1]) / (mapCanvasBounds.north - mapCanvasBounds.south) * h
    });
    const drawRing = ring => {
        ring.forEach((coordinate, index) => {
            const point = toCanvas(coordinate);
            if (index === 0) ctx.moveTo(point.x, point.y);
            else ctx.lineTo(point.x, point.y);
        });
        ctx.closePath();
    };
    if (provinceGeoJson) provinceGeoJson.features.forEach(feature => {
        ctx.beginPath();
        if (feature.geometry.type === 'Polygon') feature.geometry.coordinates.forEach(drawRing);
        if (feature.geometry.type === 'MultiPolygon') feature.geometry.coordinates.forEach(polygon => polygon.forEach(drawRing));
        ctx.strokeStyle = feature.properties?.PR_NAME === selectedProvince ? '#ca8a04' : '#8ca68d';
        ctx.lineWidth = feature.properties?.PR_NAME === selectedProvince ? 2.5 : 1;
        ctx.stroke();
    });

    if (currentPlotPoints.length === 0) return;

    // Convert coords back to canvas points
    const points = currentPlotPoints.map(pt => toCanvas([pt[1], pt[0]]));

    // Draw polygon
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) {
        ctx.lineTo(points[i].x, points[i].y);
    }
    if (points.length >= 3) {
        ctx.closePath();
        ctx.fillStyle = 'rgba(34, 197, 94, 0.35)';
        ctx.fill();
    }
    ctx.strokeStyle = '#15803d';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Draw vertex pins
    points.forEach((p, idx) => {
        ctx.fillStyle = '#16a34a';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.fillStyle = '#173e28';
        ctx.font = 'bold 10px sans-serif';
        ctx.fillText(`P${idx + 1}`, p.x + 8, p.y - 4);
    });
}

/* =========================================================
   MODAL LAND PLOT VIEWER (DASHBOARD & ADMIN)
   ========================================================= */
let activeModalMap = null;

function viewLandPlotModal(appId) {
    const apps = getStoredData(STORAGE_KEYS.APPLICATIONS, []);
    const app = apps.find(a => a.id === appId);
    if (!app) {
        showToast('Application not found');
        return;
    }

    const modal = document.getElementById('landPlotModal');
    if (!modal) return;

    // Populate metadata
    const titleEl = document.getElementById('modalPlotTitle');
    const subtitleEl = document.getElementById('modalPlotSubtitle');
    const pointsEl = document.getElementById('modalPlotPoints');
    const areaEl = document.getElementById('modalPlotArea');
    const cropEl = document.getElementById('modalPlotCrop');
    const riskEl = document.getElementById('modalPlotRisk');

    if (titleEl) titleEl.textContent = `Farm Plot: ${app.id} (${app.farmerName})`;
    if (subtitleEl) subtitleEl.textContent = `${app.crop} • Location: ${app.location}`;

    const coords = app.landCoordinates && app.landCoordinates.length >= 3
        ? app.landCoordinates
        : [];

    const areaUnits = m2ToNepaliUnits(calculatePolygonAreaM2(coords));

    if (pointsEl) pointsEl.textContent = `${coords.length} Boundary Points`;
    if (areaEl) areaEl.textContent = `${app.area} ${app.areaUnit || 'Ropani'} (~${areaUnits.m2.toLocaleString()} m²)`;
    if (cropEl) cropEl.textContent = app.crop;
    if (riskEl) riskEl.textContent = app.floodRisk || 'No risk assessment recorded';

    modal.style.display = 'flex';

    // Render Map in modal
    setTimeout(() => {
        const modalMapContainer = document.getElementById('modalMap');
        if (!modalMapContainer) return;

        if (typeof L !== 'undefined') {
            if (activeModalMap) {
                activeModalMap.remove();
                activeModalMap = null;
            }

            modalMapContainer.innerHTML = '';
            activeModalMap = L.map('modalMap').setView(coords[0], 15);

            L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
                maxZoom: 19,
                attribution: '© OpenStreetMap | Balibima'
            }).addTo(activeModalMap);

            const polygon = L.polygon(coords, {
                color: '#15803d',
                weight: 3,
                fillColor: '#22c55e',
                fillOpacity: 0.4
            }).addTo(activeModalMap);

            polygon.bindPopup(`<b>${app.crop} Farm Plot</b><br>Farmer: ${app.farmerName}<br>Area: ${app.area} ${app.areaUnit}`).openPopup();

            coords.forEach((pt, idx) => {
                L.circleMarker(pt, {
                    radius: 5,
                    fillColor: '#16a34a',
                    color: '#ffffff',
                    weight: 2,
                    fillOpacity: 1
                }).addTo(activeModalMap).bindTooltip(`Point ${idx + 1}`);
            });

            activeModalMap.fitBounds(polygon.getBounds(), { padding: [30, 30] });
            activeModalMap.invalidateSize();
        } else {
            modalMapContainer.innerHTML = `
                <div style="background:#eaf3e8; height:100%; display:grid; place-items:center; text-align:center; padding:20px;">
                    <div>
                        <h4 style="color:#15803d; margin-bottom:8px; display:flex; align-items:center; justify-content:center; gap:6px;">
                            <svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/><line x1="9" y1="3" x2="9" y2="18"/><line x1="15" y1="6" x2="15" y2="21"/></svg>
                            Plotted Geospatial Boundary
                        </h4>
                        <p style="color:#4b6352; font-size:13px;">Coordinates: ${coords.length} boundary points saved in GIS Registry.</p>
                        <p style="color:#15803d; font-weight:bold; margin-top:8px;">Verified Area: ${areaUnits.ropani} Ropani (${areaUnits.m2.toLocaleString()} m²)</p>
                    </div>
                </div>
            `;
        }
    }, 150);
}

function closeLandPlotModal(event) {
    const modal = document.getElementById('landPlotModal');
    if (!modal) return;
    if (!event || event.target === modal || event.target.classList.contains('modal-close')) {
        modal.style.display = 'none';
        if (activeModalMap) {
            activeModalMap.remove();
            activeModalMap = null;
        }
    }
}

// 5. CLAIM REPORTING CONTROLLER
let photoBase64 = '';

async function initClaimPage() {
    const claimForm = document.getElementById('claimForm');
    if (!claimForm) return;

    const user = getCurrentUser();
    if (!user) {
        window.location.href = 'login.html?redirect=claim.html&msg=login_required';
        return;
    }
    if (user.role === 'admin' || user.role === 'insurance_officer') {
        window.location.href = 'admin.html';
        return;
    }
    if (user.role === 'inspector') { window.location.href = 'workflows.html#inspections'; return; }

    const claimFarmerName = document.getElementById('claimFarmerName');
    const claimPhone = document.getElementById('claimPhone');
    if (claimFarmerName && !claimFarmerName.value) claimFarmerName.value = user.name || '';
    if (claimPhone && !claimPhone.value) claimPhone.value = user.phone || '';

    const claimAppSelect = document.getElementById('claimApplication');
    const claimCropSelect = document.getElementById('claimCrop') || document.querySelector('select[name="crop"]');
    let userApps;
    try {
        userApps = (await API.listApplications(user.id)).filter((application) =>
            application.status.toLowerCase() === 'approved'
        );
        setStoredData(STORAGE_KEYS.APPLICATIONS, userApps);
    } catch (error) {
        showMessage(document.getElementById('claimMessage'), error.message || 'Could not load your insurance applications.', 'error');
        return;
    }

    if (claimAppSelect) {
        userApps.forEach(app => {
            const opt = document.createElement('option');
            opt.value = app.id;
            opt.textContent = `${app.id} - ${app.crop} (${app.area} ${app.areaUnit || 'Ropani'}) [${app.status}]`;
            claimAppSelect.appendChild(opt);
        });

        const urlParams = new URLSearchParams(window.location.search);
        const preselectedAppId = urlParams.get('appId');
        if (preselectedAppId) {
            claimAppSelect.value = preselectedAppId;
            const matched = userApps.find(a => a.id === preselectedAppId);
            if (matched && claimCropSelect) {
                claimCropSelect.value = matched.crop;
            }
        }

        claimAppSelect.addEventListener('change', function () {
            const selectedApp = userApps.find(a => a.id === claimAppSelect.value);
            if (selectedApp && claimCropSelect) {
                for (let option of claimCropSelect.options) {
                    if (option.text.toLowerCase().includes(selectedApp.crop.toLowerCase()) || selectedApp.crop.toLowerCase().includes(option.text.toLowerCase())) {
                        claimCropSelect.value = option.value;
                        break;
                    }
                }
            }
        });
    }
    const claimInspectionSelect = document.getElementById('claimInspection');
    if (claimInspectionSelect) {
        try {
            const { inspections } = await API.adminInspections();
            const populate = () => {
                const appId = Number(String(claimAppSelect.value || '').split('-').pop());
                claimInspectionSelect.innerHTML = '<option value="">Not linked to an inspection</option>' + inspections.filter((visit) => visit.application_id === appId && visit.status === 'completed').map((visit) => `<option value="${visit.id}">Visit #${visit.id} · ${visit.starts_at}</option>`).join('');
            };
            claimAppSelect.addEventListener('change', populate);
            populate();
        } catch (error) {
            claimInspectionSelect.innerHTML = '<option value="">Inspection list unavailable</option>';
        }
    }

    const photoInput = document.getElementById('claimPhotoInput') || document.querySelector('input[name="photo"]');
    const previewContainer = document.getElementById('photoPreviewContainer');
    const previewImg = document.getElementById('photoPreview');

    if (photoInput) {
        photoInput.addEventListener('change', function () {
            const file = photoInput.files[0];
            if (file) {
                if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
                    file.size > 2 * 1024 * 1024) {
                    photoInput.value = '';
                    photoBase64 = '';
                    showMessage(document.getElementById('claimMessage'), 'Choose a JPEG, PNG, or WebP image smaller than 2 MB.', 'error');
                    return;
                }
                const reader = new FileReader();
                reader.onload = function (e) {
                    photoBase64 = e.target.result;
                    if (previewImg) previewImg.src = photoBase64;
                    if (previewContainer) previewContainer.style.display = 'flex';
                };
                reader.readAsDataURL(file);
            }
        });
    }

    const messageEl = document.getElementById('claimMessage');

    claimForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        messageEl.className = 'full';
        messageEl.textContent = '';

        const formData = new FormData(claimForm);
        const farmerName = formData.get('farmerName');
        const phone = formData.get('phone');
        const applicationId = formData.get('applicationId') || 'Direct';
        const crop = formData.get('crop');
        const damageDate = formData.get('damageDate');
        const reason = formData.get('reason');
        const description = formData.get('description');
        const requestedAmount = formData.get('requestedAmount');

        const submitButton = claimForm.querySelector('[type="submit"]');
        if (submitButton) submitButton.disabled = true;
        let newClaimId;
        try {
            newClaimId = await API.createClaim({
                applicationId,
                damageDate,
                reason,
                description,
                requestedAmount,
                photo: photoBase64 || ''
            });
        } catch (error) {
            showMessage(messageEl, error.message || 'Unable to submit the claim.', 'error');
            if (submitButton) submitButton.disabled = false;
            return;
        }
        const seedBillFile = document.getElementById('seedBillInput')?.files?.[0];
        if (seedBillFile) {
            try {
                const bill = await API.uploadSeedBill(applicationId, newClaimId, seedBillFile, document.getElementById('claimInspection')?.value || null);
                const panel = document.getElementById('seedBillCorrection');
                document.getElementById('seedBillOcrNotice').textContent = `${bill.message} Status: ${bill.status.replaceAll('_', ' ')}.`;
                document.getElementById('seedBillOcrText').value = bill.ocr_text || 'No readable text was extracted. Enter information from the original bill below.';
                const fields = { supplier: 'billSupplier', invoice_number: 'billInvoice', purchase_date: 'billDate', seed_variety: 'billVariety', quantity: 'billQuantity', unit_price: 'billUnitPrice', price: 'billPrice', batch_number: 'billBatch' };
                for (const [key, id] of Object.entries(fields)) {
                    const value = bill.extracted_fields?.[key];
                    const input = document.getElementById(id);
                    input.value = value ?? '';
                }
                panel.hidden = false;
                document.getElementById('saveSeedBill').dataset.billId = bill.bill_id;
                showMessage(messageEl, `Claim ${newClaimId} submitted. Review the seed bill transcription below.`, 'success');
                if (submitButton) submitButton.disabled = true;
                return;
            } catch (error) {
                showMessage(messageEl, `Claim ${newClaimId} was submitted, but the seed bill upload failed: ${error.message}. Contact an officer to attach it.`, 'error');
                if (submitButton) submitButton.disabled = true;
                return;
            }
        }
        const newClaim = {
            id: newClaimId, farmerName, phone, applicationId, crop, damageDate,
            reason, description, photo: photoBase64 || '',
            status: 'Under Review', reportedAt: new Date().toISOString().split('T')[0]
        };

        const claims = getStoredData(STORAGE_KEYS.CLAIMS, []);
        claims.unshift(newClaim);
        setStoredData(STORAGE_KEYS.CLAIMS, claims);

        showMessage(messageEl, `Crop damage reported successfully under Claim #${newClaimId}! Redirecting...`, 'success');
        setTimeout(() => {
            window.location.href = 'dashboard.html';
        }, 1200);
    });

    document.getElementById('saveSeedBill')?.addEventListener('click', async (event) => {
        const button = event.currentTarget;
        const payload = {
            supplier: document.getElementById('billSupplier').value.trim() || null,
            invoice_number: document.getElementById('billInvoice').value.trim() || null,
            purchase_date: document.getElementById('billDate').value || null,
            seed_variety: document.getElementById('billVariety').value.trim() || null,
            quantity: document.getElementById('billQuantity').value === '' ? null : Number(document.getElementById('billQuantity').value),
            unit_price: document.getElementById('billUnitPrice').value === '' ? null : Number(document.getElementById('billUnitPrice').value),
            price: document.getElementById('billPrice').value === '' ? null : Number(document.getElementById('billPrice').value),
            batch_number: document.getElementById('billBatch').value.trim() || null
        };
        button.disabled = true;
        try {
            await API.correctSeedBill(button.dataset.billId, payload);
            document.getElementById('seedBillOcrNotice').textContent = 'Corrections saved. The original bill and corrected transcription are queued for authorized review.';
        } catch (error) {
            document.getElementById('seedBillOcrNotice').textContent = error.message;
        } finally { button.disabled = false; }
    });
}

function clearPhotoPreview() {
    photoBase64 = '';
    const photoInput = document.getElementById('claimPhotoInput') || document.querySelector('input[name="photo"]');
    const previewContainer = document.getElementById('photoPreviewContainer');
    if (photoInput) photoInput.value = '';
    if (previewContainer) previewContainer.style.display = 'none';
}

// 6. ADMIN PANEL CONTROLLER (PROTECTED)
async function initAdminPage() {
    const adminAppsContainer = document.getElementById('adminApplications');
    if (!adminAppsContainer) return;

    const user = await checkSessionAuth();
    if (!user || !['admin', 'insurance_officer'].includes(user.role)) {
        window.location.href = 'login.html?redirect=admin.html&msg=admin_required';
        return;
    }
    try {
        const [appsResponse, claimsResponse] = await Promise.all([
            API.adminApplications({ limit: 100 }),
            API.adminClaims({ limit: 100 })
        ]);
        setStoredData(STORAGE_KEYS.APPLICATIONS, (appsResponse.applications || []).map(mapApplication));
        setStoredData(STORAGE_KEYS.CLAIMS, (claimsResponse.claims || []).map(mapClaim));
    } catch (error) {
        const message = document.getElementById('adminMessage');
        if (message) message.textContent = error.message;
        console.error('Administrative records could not be loaded', error);
    }
    renderAdminPanel();
}

function renderAdminPanel() {
    const apps = getStoredData(STORAGE_KEYS.APPLICATIONS, []);
    const claims = getStoredData(STORAGE_KEYS.CLAIMS, []);

    const totalAppsEl = document.getElementById('adminTotalApps');
    const pendingAppsEl = document.getElementById('adminPendingApps');
    const totalClaimsEl = document.getElementById('adminTotalClaims');

    if (totalAppsEl) totalAppsEl.textContent = apps.length;
    if (pendingAppsEl) pendingAppsEl.textContent = apps.filter(a => (a.status || '').toLowerCase() === 'pending').length;
    if (totalClaimsEl) totalClaimsEl.textContent = claims.length;

    renderAdminApplicationsTable(apps);
    renderAdminClaimsTable(claims);
}

function renderAdminApplicationsTable(apps) {
    const container = document.getElementById('adminApplications');
    if (!container) return;

    const filterVal = document.getElementById('filterAppStatus')?.value || 'All';
    const filteredApps = (filterVal === 'All')
        ? apps
        : apps.filter(a => (a.status || 'Pending').toLowerCase() === filterVal.toLowerCase());

    if (filteredApps.length === 0) {
        container.innerHTML = `<p class="empty">No insurance applications found for filter "${filterVal}".</p>`;
        return;
    }

    let html = `
        <table>
            <thead>
                <tr>
                    <th>ID</th>
                    <th>Farmer Name</th>
                    <th>Phone</th>
                    <th>Location</th>
                    <th>Crop & Area</th>
                    <th>Insured Value</th>
                    <th>Land Map</th>
                    <th>Status</th>
                    <th>Action</th>
                </tr>
            </thead>
            <tbody>
    `;

    filteredApps.forEach(app => {
        const currentStatus = app.status || 'Pending';
        const statusClass = currentStatus.toLowerCase().replace(/\s+/g, '-');
        html += `
            <tr>
                <td><b>${app.id}</b></td>
                <td>${app.farmerName}</td>
                <td>${app.phone}</td>
                <td><small>${app.location}</small></td>
                <td><b>${app.crop}</b><br><small>${app.area} ${app.areaUnit || 'Ropani'}</small></td>
                <td>${formatNPR(app.cropValue)}</td>
                <td>
                    <button type="button" class="btn secondary sm" onclick="viewLandPlotModal('${app.id}')" title="Inspect land plot on GIS map" style="display:inline-flex; align-items:center; gap:4px;">
                        <svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/>
                            <line x1="9" y1="3" x2="9" y2="18"/>
                            <line x1="15" y1="6" x2="15" y2="21"/>
                        </svg>
                        GIS Plot
                    </button>
                </td>
                <td><span class="status ${statusClass}" id="badge-app-${app.id}">${currentStatus}</span></td>
                <td>
                    <select class="admin-select" onchange="updateApplicationStatus('${app.id}', this.value)">
                        <option value="Pending" ${currentStatus === 'Pending' ? 'selected' : ''}>Pending</option>
                        <option value="Approved" ${currentStatus === 'Approved' ? 'selected' : ''}>Approved</option>
                        <option value="Rejected" ${currentStatus === 'Rejected' ? 'selected' : ''}>Rejected</option>
                    </select>
                </td>
            </tr>
        `;
    });

    html += `</tbody></table>`;
    container.innerHTML = html;
}

function renderAdminClaimsTable(claims) {
    const container = document.getElementById('adminClaims');
    if (!container) return;

    const filterVal = document.getElementById('filterClaimStatus')?.value || 'All';
    const filteredClaims = (filterVal === 'All')
        ? claims
        : claims.filter(c => (c.status || 'Pending').toLowerCase() === filterVal.toLowerCase());

    if (filteredClaims.length === 0) {
        container.innerHTML = `<p class="empty">No crop damage claims found for filter "${filterVal}".</p>`;
        return;
    }

    let html = `
        <table>
            <thead>
                <tr>
                    <th>Claim ID</th>
                    <th>Policy Ref</th>
                    <th>Farmer</th>
                    <th>Crop & Incident Date</th>
                    <th>Damage Reason</th>
                    <th>Description</th>
                    <th>Evidence</th>
                    <th>Status</th>
                    <th>Decision</th>
                </tr>
            </thead>
            <tbody>
    `;

    filteredClaims.forEach(claim => {
        const currentStatus = claim.status || 'Under Review';
        const statusClass = currentStatus.toLowerCase().replace(/\s+/g, '-');
        const photoHtml = claim.photo
            ? `<img src="${claim.photo}" class="claim-thumb" onclick="openPhotoModal('${claim.photo}', '${escapeHtml(claim.id)} - ${escapeHtml(claim.reason)}')" title="Click to enlarge">`
            : `<small style="color:var(--muted);">No photo</small>`;

        html += `
            <tr>
                <td><b>${claim.id}</b></td>
                <td>${claim.applicationId || 'N/A'}</td>
                <td><b>${claim.farmerName}</b><br><small>${claim.phone}</small></td>
                <td><b>${claim.crop}</b><br><small>${claim.damageDate}</small></td>
                <td><span style="color:#b91c1c; font-weight:600;">${claim.reason}</span></td>
                <td><small>${escapeHtml(claim.description)}</small></td>
                <td>${photoHtml}</td>
                <td><span class="status ${statusClass}" id="badge-clm-${claim.id}">${currentStatus}</span></td>
                <td>
                    <select class="admin-select" onchange="updateClaimStatus('${claim.id}', this.value)">
                        <option value="Pending" ${currentStatus === 'Pending' ? 'selected' : ''}>Pending</option>
                        <option value="Under Review" ${currentStatus === 'Under Review' ? 'selected' : ''}>Under Review</option>
                        <option value="Approved" ${currentStatus === 'Approved' ? 'selected' : ''}>Approved</option>
                        <option value="Resolved" ${currentStatus === 'Resolved' ? 'selected' : ''}>Resolved</option>
                        <option value="Rejected" ${currentStatus === 'Rejected' ? 'selected' : ''}>Rejected</option>
                    </select>
                </td>
            </tr>
        `;
    });

    html += `</tbody></table>`;
    container.innerHTML = html;
}

async function updateApplicationStatus(appId, newStatus) {
    const apps = getStoredData(STORAGE_KEYS.APPLICATIONS, []);
    const idx = apps.findIndex(a => a.id === appId);
    if (idx !== -1) {
        try {
            await API.setApplicationStatus(appId, newStatus);
            apps[idx].status = newStatus;
            setStoredData(STORAGE_KEYS.APPLICATIONS, apps);
        } catch (error) {
            showToast(error.message || 'Could not update application status');
            renderAdminApplicationsTable(apps);
            return;
        }

        const badge = document.getElementById(`badge-app-${appId}`);
        if (badge) {
            badge.textContent = newStatus;
            badge.className = `status ${newStatus.toLowerCase().replace(/\s+/g, '-')}`;
        }

        const pendingAppsEl = document.getElementById('adminPendingApps');
        if (pendingAppsEl) {
            pendingAppsEl.textContent = apps.filter(a => (a.status || '').toLowerCase() === 'pending').length;
        }

        showToast(`Policy ${appId} status updated to ${newStatus}`);
    }
}

async function updateClaimStatus(claimId, newStatus) {
    const claims = getStoredData(STORAGE_KEYS.CLAIMS, []);
    const idx = claims.findIndex(c => c.id === claimId);
    if (idx !== -1) {
        try {
            await API.setClaimStatus(claimId, newStatus);
            claims[idx].status = newStatus;
            setStoredData(STORAGE_KEYS.CLAIMS, claims);
        } catch (error) {
            showToast(error.message || 'Could not update claim status');
            renderAdminClaimsTable(claims);
            return;
        }

        const badge = document.getElementById(`badge-clm-${claimId}`);
        if (badge) {
            badge.textContent = newStatus;
            badge.className = `status ${newStatus.toLowerCase().replace(/\s+/g, '-')}`;
        }

        showToast(`Claim ${claimId} status updated to ${newStatus}`);
    }
}

function filterAdminApplications() {
    const apps = getStoredData(STORAGE_KEYS.APPLICATIONS, []);
    renderAdminApplicationsTable(apps);
}

function filterAdminClaims() {
    const claims = getStoredData(STORAGE_KEYS.CLAIMS, []);
    renderAdminClaimsTable(claims);
}

function resetDemoData() {
    showToast('Insurance records are stored by the backend and cannot be reset from this page.');
}

function openPhotoModal(imgSrc, caption) {
    const modal = document.getElementById('photoModal');
    const modalImg = document.getElementById('modalImage');
    const modalCap = document.getElementById('modalCaption');
    if (!modal) return;
    if (modalImg) modalImg.src = imgSrc;
    if (modalCap) modalCap.textContent = caption || '';
    modal.style.display = 'flex';
}

function closePhotoModal(event) {
    const modal = document.getElementById('photoModal');
    if (!modal) return;
    if (!event || event.target === modal || event.target.classList.contains('modal-close')) {
        modal.style.display = 'none';
    }
}

function showToast(message) {
    let toast = document.getElementById('appToast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'appToast';
        toast.className = 'toast-notification';
        document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.classList.add('show');
    setTimeout(() => {
        toast.classList.remove('show');
    }, 2500);
}

function showMessage(el, text, type) {
    if (!el) return;
    el.textContent = text;
    el.className = type === 'success' ? 'msg-success' : 'msg-error';
}

function escapeHtml(str) {
    if (!str) return '';
    return str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

/* =========================================================
   SOIL QUALITY TESTING & CROP HARVEST ADVISOR CONTROLLER
   ========================================================= */

// Regional Soil Presets across Nepal
const SOIL_REGIONAL_PRESETS = {
    chitwan: {
        label: 'Chitwan Valley (Alluvial Loam)',
        ph: 6.5,
        type: 'alluvial',
        organic: 'high',
        n: 'high',
        p: 'medium',
        k: 'high',
        drainage: 'well',
        region: 'terai'
    },
    kathmandu: {
        label: 'Kathmandu Valley (Acidic Clay Loam)',
        ph: 5.5,
        type: 'clay_loam',
        organic: 'medium',
        n: 'medium',
        p: 'low',
        k: 'medium',
        drainage: 'moderate',
        region: 'hills'
    },
    rupandehi: {
        label: 'Rupandehi Terai (Silt Loam)',
        ph: 7.1,
        type: 'silt_loam',
        organic: 'medium',
        n: 'medium',
        p: 'high',
        k: 'medium',
        drainage: 'well',
        region: 'terai'
    },
    pokhara: {
        label: 'Pokhara Hill Terrace (Red Terrace Loam)',
        ph: 5.8,
        type: 'red_loam',
        organic: 'medium',
        n: 'low',
        p: 'medium',
        k: 'medium',
        drainage: 'well',
        region: 'hills'
    },
    morang: {
        label: 'Morang Eastern Plains (Alluvial Moist)',
        ph: 6.3,
        type: 'alluvial',
        organic: 'high',
        n: 'high',
        p: 'high',
        k: 'medium',
        drainage: 'moderate',
        region: 'terai'
    },
    jumla: {
        label: 'Jumla High Mountain (Mountain Silt)',
        ph: 6.8,
        type: 'mountain_silt',
        organic: 'high',
        n: 'medium',
        p: 'medium',
        k: 'high',
        drainage: 'well',
        region: 'mountain'
    }
};

// Seed Soil Test History for demonstration
const DEFAULT_SOIL_HISTORY = [
    {
        id: 'SOIL-101',
        plotName: 'Bharatpur-11 Khet Plot A',
        date: 'Oct 10, 2026',
        ph: 6.5,
        type: 'alluvial',
        organic: 'high',
        n: 'high',
        p: 'medium',
        k: 'high',
        drainage: 'well',
        region: 'terai',
        score: 92,
        grade: 'Grade A: Optimal Agricultural Soil',
        recommendedCrops: 'Paddy, Mustard, Wheat'
    },
    {
        id: 'SOIL-102',
        plotName: 'Tandi Eastern Bari Plot B',
        date: 'Oct 04, 2026',
        ph: 5.8,
        type: 'silt_loam',
        organic: 'medium',
        n: 'medium',
        p: 'low',
        k: 'medium',
        drainage: 'well',
        region: 'terai',
        score: 76,
        grade: 'Grade B: Good Productive Soil',
        recommendedCrops: 'Maize, Potato, Vegetables'
    }
];

// Major Nepali Crops Harvest Intelligence Knowledge Base
const HARVEST_CROPS_CATALOG = [
    {
        id: 'rice',
        name: 'Paddy / Rice (धान)',
        nepaliName: 'धान (Radha-4, Sabitri, Sona Mansuli, Khumal-4)',
        season: 'autumn',
        zones: ['terai', 'hills'],
        harvestMonths: 'Kartik - Mangsir (Oct - Dec)',
        statusBadge: 'Peak Harvest Season across Nepal',
        statusType: 'peak',
        baseDays: 125,
        visualSigns: '80% to 85% of panicles turn golden straw-yellow; upper two-thirds of grains turn clear and amber.',
        physicalTest: 'Readiness Test: Lower grains are hard and resist thumbnail denting. Grain moisture drops to ~20-22% (optimal cutting moisture). Avoid waiting for 100% dry to stop shattering.',
        moistureRule: 'Cut on dry sunny mornings after dew dries. Never cut within 48 hours before rainfall forecast.',
        postHarvestTip: 'Sun-dry on plastic tarpaulins for 3-4 days until moisture drops below 14% before storing in hermetic bags.',
        cropType: 'Cereal'
    },
    {
        id: 'wheat',
        name: 'Wheat (गहुँ)',
        nepaliName: 'गहुँ (Vijay, Gautam, NL-971, WK-1204)',
        season: 'spring',
        zones: ['terai', 'hills'],
        harvestMonths: 'Chaitra - Baisakh (Mar - May)',
        statusBadge: 'Spring Harvest Window',
        statusType: 'ready',
        baseDays: 120,
        visualSigns: 'Entire plant turns crisp golden-yellow; leaves completely dry up; stalks crack cleanly when bent.',
        physicalTest: 'Readiness Test: Kernels cannot be broken between thumb and finger. Grains shatter cleanly from ears when rubbed between palms.',
        moistureRule: 'Grain moisture must be below 14% at harvest to prevent fungal mold. Harvest during midday sun.',
        postHarvestTip: 'Store in dry metal bins with dry neem leaves to repel rice weevils and grain moths.',
        cropType: 'Cereal'
    },
    {
        id: 'maize',
        name: 'Maize / Corn (मकै)',
        nepaliName: 'मकै (Rampur Composite, Manakamana-3, Deuti, Arun-2)',
        season: 'summer',
        zones: ['terai', 'hills'],
        harvestMonths: 'Shrawan - Bhadra (Jul - Sep) in Hills • Ashadh in Terai',
        statusBadge: 'Harvest Ready in Summer',
        statusType: 'ready',
        baseDays: 110,
        visualSigns: 'Outer husks turn papery brown and dry; silk turns dark brown and brittle.',
        physicalTest: 'Readiness Test: Black layer forms at the tip of the kernel where it attaches to cob. Fingernail indentation reveals no milky liquid.',
        moistureRule: 'Harvest on dry days. Dry unhusked cobs on bamboo racks (Thangro) for 5-7 days under sun.',
        postHarvestTip: 'Shell only when kernel moisture reaches 12-13%. Store in rodent-proof containers.',
        cropType: 'Cereal'
    },
    {
        id: 'mustard',
        name: 'Mustard / Tori (तोरी)',
        nepaliName: 'तोरी (Unnati, Vikas, Preeti, Pragati)',
        season: 'winter',
        zones: ['terai', 'hills'],
        harvestMonths: 'Magh - Falgun (Jan - Mar)',
        statusBadge: 'Winter Oilseed Harvest',
        statusType: 'peak',
        baseDays: 95,
        visualSigns: '75% to 80% of seed pods (siliques) turn yellow to light brownish.',
        physicalTest: 'Readiness Test: Seeds inside upper pods turn dark brown or black and rattle when shaken.',
        moistureRule: 'CRITICAL: Harvest strictly during early morning dew hours (6:00 - 8:30 AM) when pods are slightly moist to prevent shattering loss.',
        postHarvestTip: 'Dry small bundles in field stacks for 2 days, thresh on clean canvas, and sun-dry to <8% oil moisture.',
        cropType: 'Oilseed'
    },
    {
        id: 'potato',
        name: 'Potato (आलु)',
        nepaliName: 'आलु (Janakdev, Kufri Jyoti, Rato Aalu)',
        season: 'winter',
        zones: ['terai', 'hills', 'mountain'],
        harvestMonths: 'Poush - Magh (Dec - Feb) in Terai • Jestha in Hills',
        statusBadge: 'Harvest Ready Now',
        statusType: 'ready',
        baseDays: 100,
        visualSigns: 'Vines naturally die back, yellow, and collapse completely (foliage senescence).',
        physicalTest: 'Readiness Test: Thumb rubbing test — skin should not slip or peel off with firm thumb friction. If skin peels, wait 10 days.',
        moistureRule: 'Dehaulm (cut green vines at ground) 10-12 days before digging to harden tuber skin. Dig only in dry soil.',
        postHarvestTip: 'Cure harvested tubers in a shaded, ventilated room at 15°C for 10-14 days before storage.',
        cropType: 'Tuber'
    },
    {
        id: 'millet',
        name: 'Finger Millet / Kodo (कोदो)',
        nepaliName: 'कोदो (Kabre Kodo-1, Okhale-1, Dalle Kodo)',
        season: 'autumn',
        zones: ['hills', 'mountain'],
        harvestMonths: 'Kartik - Mangsir (Oct - Dec)',
        statusBadge: 'Hill Peak Harvest',
        statusType: 'peak',
        baseDays: 135,
        visualSigns: 'Ear heads turn deep golden-brown; leaves dry and curl around the stalk.',
        physicalTest: 'Readiness Test: Grains become hard and separate easily when ear heads are rubbed together.',
        moistureRule: 'Harvest ear heads with sickles; stack in small heaps under sun for 3 days before threshing.',
        postHarvestTip: 'Finger millet stores exceptionally well for 5+ years if dried to <12% moisture in traditional wooden Bhakari.',
        cropType: 'Millet'
    },
    {
        id: 'lentil',
        name: 'Lentil / Musuro (मुसुरो)',
        nepaliName: 'मुसुरो (Simal, Khajura Musuro, Shital)',
        season: 'spring',
        zones: ['terai'],
        harvestMonths: 'Falgun - Chaitra (Feb - Apr)',
        statusBadge: 'Spring Pulse Harvest',
        statusType: 'upcoming',
        baseDays: 115,
        visualSigns: 'Bottom and middle pods turn golden-brown; leaves begin to naturally drop.',
        physicalTest: 'Readiness Test: Lower pods turn brown; seeds inside are firm and rattle.',
        moistureRule: 'Harvest in early morning hours before hot midday sun causes brittle pods to burst.',
        postHarvestTip: 'Thresh gently; dry to 10% moisture before storing in sealed drums with vegetable oil coating.',
        cropType: 'Pulse'
    },
    {
        id: 'sugarcane',
        name: 'Sugarcane (उखु)',
        nepaliName: 'उखु (Co-0238, Jeetpur-1, CoLk-94184)',
        season: 'winter',
        zones: ['terai'],
        harvestMonths: 'Mangsir - Chaitra (Nov - Apr)',
        statusBadge: 'Sugar Mill Crushing Season',
        statusType: 'peak',
        baseDays: 330,
        visualSigns: 'Lower leaves dry and fall; canes emit a crisp metallic sound when tapped with knuckles.',
        physicalTest: 'Readiness Test: Brix refractometer reading reaches 18-20% sugar content across top and bottom nodes.',
        moistureRule: 'Withhold irrigation 20 days prior to harvest to concentrate sucrose. Cut flush with ground level.',
        postHarvestTip: 'Transport to sugar mill within 24 hours of cutting to prevent invertase sucrose breakdown.',
        cropType: 'Cash Crop'
    },
    {
        id: 'cardamom',
        name: 'Large Cardamom (अलैंची)',
        nepaliName: 'अलैंची (Ramsai, Golshai, Sawney)',
        season: 'autumn',
        zones: ['hills'],
        harvestMonths: 'Bhadra - Kartik (Aug - Nov)',
        statusBadge: 'High-Value Cash Crop',
        statusType: 'peak',
        baseDays: 150,
        visualSigns: 'Capsules at the base of clump turn deep reddish-brown; seeds inside turn grey-black.',
        physicalTest: 'Readiness Test: Top spike capsule splits under thumb pressure; seeds emit strong pungent aroma.',
        moistureRule: 'Harvest with curved knife (Chhuri); cure immediately in improved Bhatti dryer within 24 hours.',
        postHarvestTip: 'Dry to 10-12% moisture; pack in polythene-lined jute bags stored off concrete floors.',
        cropType: 'Cash Crop'
    },
    {
        id: 'vegetables',
        name: 'Cauliflower & Winter Vegetables (काउली/बन्दा)',
        nepaliName: 'काउली र बन्दा (Snow Mystique, White Top, Green Stone)',
        season: 'winter',
        zones: ['terai', 'hills'],
        harvestMonths: 'Kartik - Falgun (Oct - Mar)',
        statusBadge: 'Harvest Ready Now',
        statusType: 'ready',
        baseDays: 75,
        visualSigns: 'Curds reach compact, firm, solid size (15-20cm diameter) with crisp pure white color before loosening.',
        physicalTest: 'Readiness Test: Curds feel heavy and dense; flower buds are tightly clustered without loose yellow flowers (riceyness).',
        moistureRule: 'Cut in cool early mornings with 3-4 wrapper leaves intact to protect curd from sunlight and bruising.',
        postHarvestTip: 'Keep in shaded moist cool environment; transport to market within 48 hours in plastic crates.',
        cropType: 'Vegetable'
    },
    {
        id: 'spring_paddy',
        name: 'Spring Paddy / Chaite Dhan (चैते धान)',
        nepaliName: 'चैते धान (CH-45, Hardinath-1, Bindeswari)',
        season: 'summer',
        zones: ['terai'],
        harvestMonths: 'Jestha - Ashadh (May - Jun)',
        statusBadge: 'Pre-Monsoon Harvest Window',
        statusType: 'upcoming',
        baseDays: 120,
        visualSigns: 'Panicles turn 80% golden; grains at base firm up before monsoon rains arrive.',
        physicalTest: 'Readiness Test: Moisture drops to 21%; grain cannot be broken easily.',
        moistureRule: 'CRITICAL: Harvest and thresh immediately before onset of monsoon showers to avoid grain sprouting.',
        postHarvestTip: 'Quick sun-drying is essential as high humidity during early monsoon invites fungal discoloration.',
        cropType: 'Cereal'
    },
    {
        id: 'soybean',
        name: 'Soybean / Bhatmas (भटमास)',
        nepaliName: 'भटमास (Tarkari Bhatmas, Lumle-1, Pooja)',
        season: 'autumn',
        zones: ['hills', 'terai'],
        harvestMonths: 'Asoj - Kartik (Sep - Nov)',
        statusBadge: 'Autumn Pulse Harvest',
        statusType: 'ready',
        baseDays: 110,
        visualSigns: 'Leaves turn yellow and fall off, leaving bare stems with golden-brown pods.',
        physicalTest: 'Readiness Test: Pods turn dry and brown; seeds rattle inside; grain moisture reaches ~14%.',
        moistureRule: 'Harvest during dry sunny weather; avoid delay as over-matured pods shatter during sunny afternoons.',
        postHarvestTip: 'Sun-dry for 3 days; store in airtight bins to prevent storage pest infestation.',
        cropType: 'Pulse'
    }
];

// Helper functions for Soil Test History
function getSoilHistory() {
    return getStoredData(STORAGE_KEYS.SOIL_HISTORY, DEFAULT_SOIL_HISTORY);
}

function saveSoilHistory(history) {
    setStoredData(STORAGE_KEYS.SOIL_HISTORY, history);
}

function addSoilTestRecord(record) {
    const history = getSoilHistory();
    history.unshift(record);
    if (history.length > 20) history.length = 20;
    saveSoilHistory(history);
    renderSoilHistory();
    renderDashboardSoilWidget();
}

function deleteSoilTestRecord(recordId) {
    let history = getSoilHistory();
    const target = history.find(h => h.id === recordId);
    history = history.filter(h => h.id !== recordId);
    saveSoilHistory(history);
    showToast(`Soil test record "${target ? target.plotName : 'Record'}" deleted.`);
    renderSoilHistory();
    renderDashboardSoilWidget();
}

function clearAllSoilHistory() {
    const history = getSoilHistory();
    if (history.length === 0) {
        showToast('No saved soil records to clear.');
        return;
    }
    if (confirm('Are you sure you want to delete all saved soil test records?')) {
        saveSoilHistory([]);
        showToast('All saved soil records cleared.');
        renderSoilHistory();
        renderDashboardSoilWidget();
    }
}

function renderSoilHistory() {
    const container = document.getElementById('soilHistoryContainer');
    if (!container) return;

    const history = getSoilHistory();
    if (history.length === 0) {
        container.innerHTML = `
            <div style="grid-column: 1 / -1; text-align:center; padding:35px 20px; background:var(--bg-surface); border-radius:12px; border:1px dashed var(--border);">
                <p style="color:var(--muted); font-size:13.5px; margin:0 0 12px;">No saved soil tests recorded yet. Run a soil test above to save your first plot report.</p>
                <button type="button" class="btn sm" onclick="saveCurrentSoilTest()">Save Current Test</button>
            </div>
        `;
        return;
    }

    container.innerHTML = history.map(rec => `
        <div class="soil-history-card">
            <div>
                <div class="soil-history-top">
                    <div>
                        <div class="soil-history-title">${escapeHtml(rec.plotName || 'Farm Plot')}</div>
                        <div class="soil-history-sub">Tested: ${escapeHtml(rec.date)}</div>
                    </div>
                    <span class="tag" style="background:var(--light-green); color:var(--dark-green); font-weight:700; border:none; margin:0;">
                        ${rec.score}/100
                    </span>
                </div>

                <div style="font-size:12.5px; color:var(--text); margin:12px 0 6px;">
                    <b>pH ${rec.ph}</b> • ${escapeHtml(rec.type.replace('_', ' ').toUpperCase())} • NPK: ${rec.n[0].toUpperCase()}-${rec.p[0].toUpperCase()}-${rec.k[0].toUpperCase()}
                </div>
                <div style="font-size:12px; color:var(--muted);">
                    ${escapeHtml(rec.grade || '')}
                </div>
            </div>

            <div class="soil-history-actions">
                <button type="button" class="btn secondary sm" onclick="loadSavedSoilRecord('${rec.id}')" style="font-size:11.5px; padding:4px 10px;">
                    Load Report
                </button>
                <button type="button" class="btn-delete-action" onclick="deleteSoilTestRecord('${rec.id}')" title="Delete record">
                    <svg class="icon icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M3 6h18"/>
                        <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/>
                        <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>
                    </svg>
                    <span>Delete</span>
                </button>
            </div>
        </div>
    `).join('');
}

function loadSavedSoilRecord(recordId) {
    const history = getSoilHistory();
    const rec = history.find(h => h.id === recordId);
    if (!rec) return;

    const plotInput = document.getElementById('soilPlotName');
    const phInput = document.getElementById('soilPhInput');
    const phSlider = document.getElementById('soilPhSlider');
    const typeSelect = document.getElementById('soilTypeSelect');
    const organicSelect = document.getElementById('soilOrganicSelect');
    const nSelect = document.getElementById('soilNSelect');
    const pSelect = document.getElementById('soilPSelect');
    const kSelect = document.getElementById('soilKSelect');
    const drainageSelect = document.getElementById('soilDrainageSelect');
    const regionSelect = document.getElementById('soilRegionSelect');

    if (plotInput) plotInput.value = rec.plotName || '';
    if (phInput) phInput.value = rec.ph;
    if (phSlider) phSlider.value = rec.ph;
    if (typeSelect) typeSelect.value = rec.type;
    if (organicSelect && rec.organic) organicSelect.value = rec.organic;
    if (nSelect) nSelect.value = rec.n;
    if (pSelect) pSelect.value = rec.p;
    if (kSelect) kSelect.value = rec.k;
    if (drainageSelect) drainageSelect.value = rec.drainage;
    if (regionSelect) regionSelect.value = rec.region;

    updateSoilAssessment();
    window.scrollTo({ top: 300, behavior: 'smooth' });
    showToast(`Loaded saved soil report for "${rec.plotName}".`);
}

function renderDashboardSoilWidget() {
    const container = document.getElementById('dashboardSoilList');
    if (!container) return;

    const history = getSoilHistory();
    if (history.length === 0) {
        container.innerHTML = `
            <div class="empty">
                <p>No recent soil quality tests recorded. Test your field soil to receive custom fertilizer plans.</p>
                <a class="btn sm" href="soil.html" style="margin-top:8px;">Test Soil Quality Now</a>
            </div>
        `;
        return;
    }

    container.innerHTML = history.slice(0, 3).map(rec => `
        <div class="dashboard-soil-item">
            <div>
                <div style="font-weight:700; color:var(--dark-green); font-size:15px; margin-bottom:2px;">
                    ${escapeHtml(rec.plotName || 'Farm Plot')}
                </div>
                <div style="font-size:12.5px; color:var(--muted);">
                    pH ${rec.ph} • ${escapeHtml(rec.type.replace('_', ' ').toUpperCase())} • Tested ${escapeHtml(rec.date)}
                </div>
            </div>
            <div style="display:flex; align-items:center; gap:12px;">
                <span class="tag" style="background:var(--light-green); color:var(--dark-green); font-weight:700; border:none; margin:0;">
                    ${rec.score}/100 Health
                </span>
                <a class="btn sm secondary" href="soil.html" style="font-size:12px; padding:4px 10px;">View Advice</a>
            </div>
        </div>
    `).join('');
}

// Global Tab Switcher for Soil & Harvest Page
window.switchSoilHarvestTab = function(tabName) {
    const buttons = document.querySelectorAll('.tool-tab-btn');
    const panels = document.querySelectorAll('.tool-panel');

    buttons.forEach(btn => {
        if (btn.dataset.tab === tabName) {
            btn.classList.add('active');
        } else {
            btn.classList.remove('active');
        }
    });

    panels.forEach(panel => {
        if (panel.id === `tab-${tabName}`) {
            panel.classList.add('active');
        } else {
            panel.classList.remove('active');
        }
    });

    if (tabName === 'harvest') {
        renderSeasonalHarvestCrops();
        calculateHarvestMaturity();
    }
};

window.loadSoilPreset = function(presetKey) {
    const preset = SOIL_REGIONAL_PRESETS[presetKey];
    if (!preset) return;

    const plotInput = document.getElementById('soilPlotName');
    const phInput = document.getElementById('soilPhInput');
    const phSlider = document.getElementById('soilPhSlider');
    const typeSelect = document.getElementById('soilTypeSelect');
    const organicSelect = document.getElementById('soilOrganicSelect');
    const nSelect = document.getElementById('soilNSelect');
    const pSelect = document.getElementById('soilPSelect');
    const kSelect = document.getElementById('soilKSelect');
    const drainageSelect = document.getElementById('soilDrainageSelect');
    const regionSelect = document.getElementById('soilRegionSelect');

    if (plotInput) plotInput.value = preset.label;
    if (phInput) phInput.value = preset.ph;
    if (phSlider) phSlider.value = preset.ph;
    if (typeSelect) typeSelect.value = preset.type;
    if (organicSelect) organicSelect.value = preset.organic;
    if (nSelect) nSelect.value = preset.n;
    if (pSelect) pSelect.value = preset.p;
    if (kSelect) kSelect.value = preset.k;
    if (drainageSelect) drainageSelect.value = preset.drainage;
    if (regionSelect) regionSelect.value = preset.region;

    updateSoilAssessment();
    showToast(`Loaded ${preset.label} baseline parameters!`);
};

window.syncSoilPh = function(val, source) {
    const phInput = document.getElementById('soilPhInput');
    const phSlider = document.getElementById('soilPhSlider');
    if (source === 'slider' && phInput) phInput.value = val;
    if (source === 'input' && phSlider) phSlider.value = val;
    updateSoilAssessment();
};

function updateSoilAssessment() {
    const phVal = Number(document.getElementById('soilPhInput')?.value || 6.5) || 6.5;
    const typeVal = document.getElementById('soilTypeSelect')?.value || 'alluvial';
    const organicVal = document.getElementById('soilOrganicSelect')?.value || 'medium';
    const nVal = document.getElementById('soilNSelect')?.value || 'medium';
    const pVal = document.getElementById('soilPSelect')?.value || 'medium';
    const kVal = document.getElementById('soilKSelect')?.value || 'medium';
    const drainageVal = document.getElementById('soilDrainageSelect')?.value || 'well';
    const regionVal = document.getElementById('soilRegionSelect')?.value || 'terai';

    // 1. Calculate Soil Health Index Score (0-100)
    let score = 50;

    // pH Component (Optimal is 6.0 to 7.2)
    if (phVal >= 6.0 && phVal <= 7.2) {
        score += 24;
    } else if ((phVal >= 5.5 && phVal < 6.0) || (phVal > 7.2 && phVal <= 7.8)) {
        score += 16;
    } else {
        score += 6;
    }

    // N-P-K Components
    score += (nVal === 'high' ? 8 : (nVal === 'medium' ? 6 : 2));
    score += (pVal === 'high' ? 8 : (pVal === 'medium' ? 6 : 2));
    score += (kVal === 'high' ? 8 : (kVal === 'medium' ? 6 : 2));

    // Organic Matter Component
    score += (organicVal === 'high' ? 6 : (organicVal === 'medium' ? 4 : 1));

    // Drainage Component
    if (drainageVal === 'well') score += 6;
    else if (drainageVal === 'moderate') score += 3;
    else score -= 4;

    score = Math.min(98, Math.max(35, score));

    // Grading
    let gradeTitle = 'Grade A: Optimal Agricultural Soil (उत्कृष्ट माटो)';
    let gradeTag = 'Grade A';
    let gradeColor = 'var(--green)';

    if (score < 58) {
        gradeTitle = 'Grade D: Soil Remediation Required (सुधार आवश्यक)';
        gradeTag = 'Grade D';
        gradeColor = '#dc2626';
    } else if (score < 72) {
        gradeTitle = 'Grade C: Moderate Soil Fertility (मध्यम उर्वराशक्ति)';
        gradeTag = 'Grade C';
        gradeColor = '#d97706';
    } else if (score < 85) {
        gradeTitle = 'Grade B: Good Productive Soil (राम्रो माटो)';
        gradeTag = 'Grade B';
        gradeColor = '#15803d';
    }

    // Update Score Badge UI
    const scoreNumEl = document.getElementById('soilScoreNum');
    const scoreLabelEl = document.getElementById('soilScoreLabel');
    const gradeBadgeEl = document.getElementById('soilGradeBadge');
    const regionLabelEl = document.getElementById('soilRegionLabel');

    if (scoreNumEl) scoreNumEl.textContent = `${score}/100`;
    if (scoreLabelEl) {
        scoreLabelEl.textContent = gradeTitle;
        scoreLabelEl.style.color = gradeColor;
    }
    if (gradeBadgeEl) {
        gradeBadgeEl.textContent = gradeTag;
        gradeBadgeEl.style.background = gradeColor;
    }
    if (regionLabelEl) {
        const zoneLabels = {
            terai: 'Terai Lowlands (< 300m)',
            hills: 'Mid-Hills & Valleys (300-2,000m)',
            mountain: 'High Mountains (> 2,000m)'
        };
        regionLabelEl.textContent = zoneLabels[regionVal] || 'Nepal Agro-Zone';
    }

    // 2. Render 4 Nutrient Breakdown Cards
    const nutrientGridEl = document.getElementById('soilNutrientGrid');
    if (nutrientGridEl) {
        const phStatus = (phVal >= 6.0 && phVal <= 7.2) ? { label: 'Optimal', badge: 'optimal' } : ((phVal < 6.0) ? { label: 'Acidic', badge: 'low' } : { label: 'Alkaline', badge: 'high' });
        const nStatus = (nVal === 'high') ? { label: 'Rich', badge: 'high' } : ((nVal === 'medium') ? { label: 'Optimal', badge: 'optimal' } : { label: 'Deficient', badge: 'low' });
        const pStatus = (pVal === 'high') ? { label: 'Rich', badge: 'high' } : ((pVal === 'medium') ? { label: 'Optimal', badge: 'optimal' } : { label: 'Deficient', badge: 'low' });
        const kStatus = (kVal === 'high') ? { label: 'Rich', badge: 'high' } : ((kVal === 'medium') ? { label: 'Optimal', badge: 'optimal' } : { label: 'Deficient', badge: 'low' });

        nutrientGridEl.innerHTML = `
            <div class="soil-nutrient-card">
                <div class="nutrient-name">Soil pH</div>
                <div class="nutrient-val">${phVal}</div>
                <span class="nutrient-badge ${phStatus.badge}">${phStatus.label}</span>
            </div>
            <div class="soil-nutrient-card">
                <div class="nutrient-name">Nitrogen (N)</div>
                <div class="nutrient-val">${nVal.toUpperCase()}</div>
                <span class="nutrient-badge ${nStatus.badge}">${nStatus.label}</span>
            </div>
            <div class="soil-nutrient-card">
                <div class="nutrient-name">Phosphorus (P)</div>
                <div class="nutrient-val">${pVal.toUpperCase()}</div>
                <span class="nutrient-badge ${pStatus.badge}">${pStatus.label}</span>
            </div>
            <div class="soil-nutrient-card">
                <div class="nutrient-name">Potassium (K)</div>
                <div class="nutrient-val">${kVal.toUpperCase()}</div>
                <span class="nutrient-badge ${kStatus.badge}">${kStatus.label}</span>
            </div>
        `;
    }

    // 3. Acidity & Amendment Descriptions
    const phDescEl = document.getElementById('soilPhStatus');
    const amendDescEl = document.getElementById('soilAmendmentPlan');

    if (phDescEl) {
        if (phVal < 5.5) {
            phDescEl.textContent = `Strongly Acidic Soil (pH ${phVal}) — High risk of aluminum/iron toxicity; phosphorus and essential micronutrient uptake severely locked.`;
        } else if (phVal < 6.0) {
            phDescEl.textContent = `Moderately Acidic Soil (pH ${phVal}) — Common in hill terraces; suitable for tea and potatoes, but requires buffering for wheat and pulse crops.`;
        } else if (phVal <= 7.2) {
            phDescEl.textContent = `Near-Neutral / Optimal Range (pH ${phVal}) — Excellent chemical balance; maximum solubility and root uptake for nitrogen, phosphorus, and potassium.`;
        } else if (phVal <= 7.8) {
            phDescEl.textContent = `Slightly Alkaline (pH ${phVal}) — Common in calcareous Terai silt; zinc and iron chlorosis may appear in sensitive seedlings.`;
        } else {
            phDescEl.textContent = `Strongly Alkaline Soil (pH ${phVal}) — Restricted micronutrient bioavailability and potential sodicity risks under poor drainage.`;
        }
    }

    if (amendDescEl) {
        let amendPlan = [];
        if (phVal < 5.8) {
            amendPlan.push('Apply Agricultural Lime (कृषि चुन - CaCO3) @ 100-150 kg per Ropani (or 1.5-2 Tons/Bigha) mixed during pre-monsoon plowing.');
        } else if (phVal > 7.5) {
            amendPlan.push('Incorporate organic green manure (Dhaincha - Sesbania) and Gypsum @ 50 kg/Ropani to buffer alkalinity.');
        }

        if (organicVal === 'low') {
            amendPlan.push('Incorporate 1,200 kg well-rotted Farmyard Cattle Manure (FYM/Gobar Mal) or Vermicompost per Ropani to restore depleted organic humus.');
        } else {
            amendPlan.push('Maintain high organic fertility with 600-800 kg seasoned compost per Ropani per seasonal cycle.');
        }

        if (nVal === 'low') {
            amendPlan.push('Apply split-dose Urea (1/3rd at basal transplanting, 1/3rd at active tillering, 1/3rd at panicle initiation) to correct nitrogen deficiency.');
        } else if (nVal === 'high') {
            amendPlan.push('Reduce chemical Urea top-dressing to prevent excessive vegetative lodging and blast vulnerability.');
        }

        if (pVal === 'low') {
            amendPlan.push('Apply Diammonium Phosphate (DAP) @ 10-12 kg/Ropani at basal land preparation to support vigorous root establishment.');
        }

        if (kVal === 'low') {
            amendPlan.push('Apply Muriate of Potash (MOP) @ 6-8 kg/Ropani to strengthen plant vascular walls against hail and drought stress.');
        }

        amendDescEl.textContent = amendPlan.join(' ');
    }

    // 4. Render Recommended Crops & When to Harvest for this Soil
    renderSoilCropRecommendations(phVal, typeVal, regionVal);
}

function renderSoilCropRecommendations(ph, type, region) {
    const container = document.getElementById('cropRecCardsContainer');
    if (!container) return;

    let recs = [];

    if (region === 'terai') {
        recs = [
            {
                crop: 'Basmati Rice / Paddy (धान)',
                nepaliName: 'धान (Radha-4, Sabitri, Sona Mansuli)',
                suitability: '98% High Match',
                season: 'Ashadh Sowing • Kartik Harvest',
                harvestCue: '80-85% panicles turn golden-yellow; grains at base firm up. Moisture ~20-22%.',
                cropId: 'rice'
            },
            {
                crop: 'Winter Wheat (गहुँ)',
                nepaliName: 'गहुँ (Vijay, Gautam, NL-971)',
                suitability: '95% High Match',
                season: 'Mangsir Sowing • Chaitra Harvest',
                harvestCue: 'Stalks turn crisp straw-yellow; grains cannot be dented with thumbnail.',
                cropId: 'wheat'
            },
            {
                crop: 'Mustard / Rapeseed (तोरी)',
                nepaliName: 'तोरी (Unnati, Vikas, Pragati)',
                suitability: '92% High Match',
                season: 'Kartik Sowing • Magh Harvest',
                harvestCue: 'Pods turn 75-80% yellow-brown. Harvest strictly in early morning to stop shattering.',
                cropId: 'mustard'
            },
            {
                crop: 'Sugarcane (उखु)',
                nepaliName: 'उखु (Co-0238, Jeetpur-1)',
                suitability: '89% High Match',
                season: 'Falgun Sowing • Mangsir-Chaitra Harvest',
                harvestCue: 'Lower leaves dry and drop; Brix refractometer reads 18-20% sugar content.',
                cropId: 'sugarcane'
            }
        ];
    } else if (region === 'hills') {
        recs = [
            {
                crop: 'Hill Maize (मकै)',
                nepaliName: 'मकै (Manakamana-3, Deuti, Rampur Composite)',
                suitability: '97% High Match',
                season: 'Chaitra Sowing • Bhadra Harvest',
                harvestCue: 'Husks turn dry papery white; black layer forms at base of grain on cob.',
                cropId: 'maize'
            },
            {
                crop: 'Potato (आलु)',
                nepaliName: 'आलु (Janakdev, Kufri Jyoti, Rato Aalu)',
                suitability: '94% High Match',
                season: 'Magh Sowing • Jestha Harvest',
                harvestCue: 'Vines naturally die down; tuber skin does not peel off with firm thumb rubbing.',
                cropId: 'potato'
            },
            {
                crop: 'Finger Millet / Kodo (कोदो)',
                nepaliName: 'कोदो (Kabre Kodo-1, Okhale-1)',
                suitability: '93% High Match',
                season: 'Ashadh Sowing • Kartik Harvest',
                harvestCue: 'Ear heads turn deep golden-brown; grains separate easily when rubbed.',
                cropId: 'millet'
            },
            {
                crop: 'Large Cardamom (अलैंची)',
                nepaliName: 'अलैंची (Ramsai, Golshai)',
                suitability: '90% Match',
                season: 'Perennial • Bhadra-Kartik Harvest',
                harvestCue: 'Capsules at base turn reddish-brown; seeds inside turn dark grey-black.',
                cropId: 'cardamom'
            }
        ];
    } else {
        // High Mountain Zone
        recs = [
            {
                crop: 'Mountain Potato (हिमाली आलु)',
                nepaliName: 'आलु (Janakdev, Cardamom Red, Khumal Rato)',
                suitability: '96% High Match',
                season: 'Baisakh Sowing • Bhadra-Asoj Harvest',
                harvestCue: 'Vines yellow completely; tubers firm with thick, cured skin.',
                cropId: 'potato'
            },
            {
                crop: 'Buckwheat / Phapar (फापर)',
                nepaliName: 'फापर (Mithe Phapar, Tite Phapar)',
                suitability: '94% High Match',
                season: 'Shrawan Sowing • Kartik Harvest',
                harvestCue: '75% of triangular seeds turn dark brown-black; cut before winter frost.',
                cropId: 'millet'
            },
            {
                crop: 'Highland Wheat / Barley (जौ र गहुँ)',
                nepaliName: 'जौ र गहुँ (Bonus, Solu Uwa)',
                suitability: '91% Match',
                season: 'Asoj Sowing • Jestha Harvest',
                harvestCue: 'Ears turn completely dry and golden; grains resist fingernail denting.',
                cropId: 'wheat'
            },
            {
                crop: 'Winter Vegetables (बन्दा र मुला)',
                nepaliName: 'तरकारी (Minowase Radish, Drumhead Cabbage)',
                suitability: '88% Match',
                season: 'Bhadra Sowing • Mangsir Harvest',
                harvestCue: 'Heads solid and compact; roots crisp and fully enlarged before freezing.',
                cropId: 'vegetables'
            }
        ];
    }

    container.innerHTML = recs.map(r => `
        <div class="crop-rec-card">
            <div>
                <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:6px;">
                    <h4 style="color:var(--dark-green); font-size:16px; margin:0;">${escapeHtml(r.crop)}</h4>
                    <span style="font-size:11px; background:var(--light-green); color:var(--dark-green); font-weight:700; padding:2px 8px; border-radius:12px;">${escapeHtml(r.suitability)}</span>
                </div>
                <div style="font-size:12.5px; color:var(--green); font-weight:600; margin-bottom:6px;">${escapeHtml(r.nepaliName)}</div>
                <div style="font-size:12.5px; color:var(--muted); margin-bottom:8px;"><b>Season:</b> ${escapeHtml(r.season)}</div>
                <div class="maturity-indicators" style="margin:0 0 10px; font-size:12px;">
                    <b>When to Harvest:</b> ${escapeHtml(r.harvestCue)}
                </div>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center; margin-top:10px;">
                <button type="button" class="btn sm secondary" onclick="jumpToHarvestInspector('${r.cropId}')" style="font-size:11.5px; padding:5px 10px;">
                    Check Maturity
                </button>
                <a class="btn sm" href="apply.html?crop=${encodeURIComponent(r.crop.split(' (')[0])}" style="font-size:11.5px; padding:5px 12px;">
                    Apply for Insurance
                </a>
            </div>
        </div>
    `).join('');
}

window.jumpToHarvestInspector = function(cropId) {
    switchSoilHarvestTab('harvest');
    const select = document.getElementById('harvestCropSelect');
    if (select) {
        select.value = cropId;
        calculateHarvestMaturity();
    }
    const calcSection = document.getElementById('harvestCalcForm');
    if (calcSection) {
        calcSection.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
};

function saveCurrentSoilTest() {
    const plotName = (document.getElementById('soilPlotName')?.value || '').trim() || 'My Farm Plot';
    const phVal = Number(document.getElementById('soilPhInput')?.value || 6.5) || 6.5;
    const typeVal = document.getElementById('soilTypeSelect')?.value || 'alluvial';
    const organicVal = document.getElementById('soilOrganicSelect')?.value || 'medium';
    const nVal = document.getElementById('soilNSelect')?.value || 'medium';
    const pVal = document.getElementById('soilPSelect')?.value || 'medium';
    const kVal = document.getElementById('soilKSelect')?.value || 'medium';
    const drainageVal = document.getElementById('soilDrainageSelect')?.value || 'well';
    const regionVal = document.getElementById('soilRegionSelect')?.value || 'terai';

    const scoreText = document.getElementById('soilScoreNum')?.textContent || '85/100';
    const scoreNum = parseInt(scoreText, 10) || 85;
    const gradeText = document.getElementById('soilScoreLabel')?.textContent || 'Optimal Agricultural Soil';

    const newRecord = {
        id: 'SOIL-' + Date.now(),
        plotName,
        date: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
        ph: phVal,
        type: typeVal,
        organic: organicVal,
        n: nVal,
        p: pVal,
        k: kVal,
        drainage: drainageVal,
        region: regionVal,
        score: scoreNum,
        grade: gradeText
    };

    addSoilTestRecord(newRecord);
    showToast(`Saved Soil Quality Report for "${plotName}"!`);
}

// -------------------------------------------------------------
// HARVEST ADVISOR: SEASONAL & MONTHLY HARVEST SELECTOR
// -------------------------------------------------------------
function renderSeasonalHarvestCrops() {
    const container = document.getElementById('seasonalHarvestGrid');
    if (!container) return;

    const seasonFilter = document.getElementById('harvestSeasonSelect')?.value || 'autumn';
    const zoneFilter = document.getElementById('harvestZoneSelect')?.value || 'all';

    let list = HARVEST_CROPS_CATALOG;

    if (seasonFilter !== 'all') {
        list = list.filter(c => c.season === seasonFilter);
    }

    if (zoneFilter !== 'all') {
        list = list.filter(c => c.zones.includes(zoneFilter));
    }

    if (list.length === 0) {
        container.innerHTML = `
            <div style="grid-column:1 / -1; text-align:center; padding:45px 20px; background:var(--bg-surface); border-radius:14px; border:1px dashed var(--border);">
                <p style="color:var(--muted); font-size:15px; margin-bottom:12px;">No crops found matching this season and zone filter.</p>
                <button type="button" class="btn sm" onclick="document.getElementById('harvestSeasonSelect').value='all'; document.getElementById('harvestZoneSelect').value='all'; renderSeasonalHarvestCrops();">
                    Show All Crops
                </button>
            </div>
        `;
        return;
    }

    container.innerHTML = list.map(c => `
        <div class="harvest-card">
            <div>
                <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:6px; gap:8px;">
                    <h4>
                        <svg class="icon icon-sm text-green" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M12 2v20"/>
                            <path d="m17 5-5-3-5 3"/>
                            <path d="m17 19-5 3-5-3"/>
                        </svg>
                        <span>${escapeHtml(c.name)}</span>
                    </h4>
                    <span class="harvest-status-badge ${c.statusType}">
                        ${escapeHtml(c.statusBadge)}
                    </span>
                </div>
                <div class="harvest-sub">${escapeHtml(c.nepaliName)}</div>
                <div style="font-size:13px; color:var(--text); font-weight:700; margin-bottom:10px;">
                    Optimal Harvest Months: <span style="color:var(--dark-green);">${escapeHtml(c.harvestMonths)}</span>
                </div>
                
                <p style="font-size:13px; color:var(--muted); line-height:1.5; margin-bottom:12px;">
                    <b>Visual Field Signs:</b> ${escapeHtml(c.visualSigns)}
                </p>

                <div class="maturity-indicators">
                    <b>Readiness Test:</b> ${escapeHtml(c.physicalTest)}
                </div>

                <div style="font-size:12px; color:var(--muted); margin-top:8px; line-height:1.4;">
                    <b>Weather Rule:</b> ${escapeHtml(c.moistureRule)}
                </div>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; margin-top:16px; border-top:1px solid var(--border); padding-top:12px;">
                <button type="button" class="btn sm secondary" onclick="jumpToHarvestInspector('${c.id}')" style="font-size:12px; padding:5px 12px;">
                    Calculate Maturity
                </button>
                <a class="btn sm" href="apply.html?crop=${encodeURIComponent(c.name.split(' (')[0])}" style="font-size:12px; padding:5px 12px;">
                    Insure Crop
                </a>
            </div>
        </div>
    `).join('');
}

// -------------------------------------------------------------
// HARVEST ADVISOR: MATURITY DATE & READINESS CALCULATOR
// -------------------------------------------------------------
function calculateHarvestMaturity() {
    const resultContainer = document.getElementById('harvestCalcResult');
    if (!resultContainer) return;

    const cropId = document.getElementById('harvestCropSelect')?.value || 'rice';
    const sowingDateStr = document.getElementById('harvestSowingDate')?.value;
    const durationType = document.getElementById('harvestVarietyDuration')?.value || 'medium';
    const zone = document.getElementById('harvestCalcZone')?.value || 'terai';

    const crop = HARVEST_CROPS_CATALOG.find(c => c.id === cropId) || HARVEST_CROPS_CATALOG[0];

    // Compute base maturity days
    let totalDays = crop.baseDays || 120;
    if (durationType === 'early') totalDays -= 12;
    if (durationType === 'late') totalDays += 15;
    if (zone === 'hills') totalDays += 10;
    if (zone === 'mountain') totalDays += 25;

    // Sowing Date logic
    let sowingDate = sowingDateStr ? new Date(sowingDateStr) : new Date();
    if (!sowingDateStr) {
        // Default to a realistic sowing date (e.g. 110 days ago for quick demo evaluation)
        sowingDate = new Date();
        sowingDate.setDate(sowingDate.getDate() - 110);
        const dateInput = document.getElementById('harvestSowingDate');
        if (dateInput) {
            dateInput.value = sowingDate.toISOString().split('T')[0];
        }
    }

    const today = new Date();
    const diffTime = today.getTime() - sowingDate.getTime();
    const daysElapsed = Math.max(0, Math.floor(diffTime / (1000 * 60 * 60 * 24)));
    const daysRemaining = totalDays - daysElapsed;

    // Harvest Window Dates
    const harvestStart = new Date(sowingDate);
    harvestStart.setDate(harvestStart.getDate() + totalDays - 4);
    const harvestEnd = new Date(sowingDate);
    harvestEnd.setDate(harvestEnd.getDate() + totalDays + 7);

    const harvestWindowStr = `${harvestStart.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })} – ${harvestEnd.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;

    // Growth Stage & Progress
    const progressPercent = Math.min(100, Math.round((daysElapsed / totalDays) * 100));

    let stageLabel = 'Physiological Maturity (Ready to Harvest!)';
    let statusClass = 'ready';
    let statusBanner = 'Optimal Harvest Window Reached (बाली काट्न तयार)';

    if (daysRemaining > 30) {
        stageLabel = 'Vegetative & Tillering Growth';
        statusClass = 'upcoming';
        statusBanner = `${daysRemaining} Days Until Expected Harvest Window`;
    } else if (daysRemaining > 10) {
        stageLabel = 'Flowering & Grain Dough Stage';
        statusClass = 'peak';
        statusBanner = `Approaching Maturity (~${daysRemaining} Days Remaining)`;
    } else if (daysRemaining <= 0) {
        stageLabel = 'Peak Physiological Ripeness (Immediate Harvest Recommended)';
        statusClass = 'ready';
        statusBanner = 'Crop is 100% Mature! Cut before shattering or weather spoilage.';
    }

    resultContainer.innerHTML = `
        <div class="harvest-calc-card">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:12px; gap:10px;">
                <div>
                    <span class="tag" style="background:var(--light-green); color:var(--dark-green); font-weight:700; border:none; margin:0 0 4px;">
                        ${escapeHtml(crop.cropType)} Crop Analysis
                    </span>
                    <h3 style="color:var(--dark-green); margin:4px 0 2px; font-size:22px;">
                        ${escapeHtml(crop.name)}
                    </h3>
                    <p style="color:var(--green); font-weight:600; font-size:14px; margin:0;">
                        ${escapeHtml(crop.nepaliName)}
                    </p>
                </div>
                <span class="harvest-status-badge ${statusClass}" style="font-size:12.5px; padding:5px 12px;">
                    ${escapeHtml(statusBanner)}
                </span>
            </div>

            <!-- Progress Track -->
            <div class="harvest-stage-track">
                <div style="display:flex; justify-content:space-between; font-size:12.5px; color:var(--text); font-weight:600;">
                    <span>Stage: <b>${escapeHtml(stageLabel)}</b></span>
                    <span>${progressPercent}% Complete (${daysElapsed} / ${totalDays} Days)</span>
                </div>
                <div class="harvest-progress-bar">
                    <div class="harvest-progress-fill" style="width: ${progressPercent}%;"></div>
                </div>
                <div style="display:flex; justify-content:space-between; font-size:11px; color:var(--muted); margin-top:4px;">
                    <span>Sowing: ${sowingDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
                    <span>Harvest Window: ${harvestWindowStr}</span>
                </div>
            </div>

            <!-- Inspection Checklist -->
            <div style="background:var(--bg-surface-alt); border-radius:12px; padding:16px; margin:18px 0; border:1px solid var(--border);">
                <h4 style="color:var(--dark-green); font-size:15px; margin-bottom:10px; display:flex; align-items:center; gap:6px;">
                    <svg class="icon icon-xs text-green" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                        <polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>
                    </svg>
                    <span>Field Maturity Inspection Checklist</span>
                </h4>
                <ul style="padding-left:20px; font-size:13px; color:var(--text); line-height:1.6; margin:0;">
                    <li><b>Visual Sign:</b> ${escapeHtml(crop.visualSigns)}</li>
                    <li><b>Readiness Test:</b> ${escapeHtml(crop.physicalTest)}</li>
                    <li><b>Weather &amp; Cutting Time:</b> ${escapeHtml(crop.moistureRule)}</li>
                    <li><b>Safe Storage Practice:</b> ${escapeHtml(crop.postHarvestTip)}</li>
                </ul>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
                <div style="font-size:12.5px; color:var(--muted);">
                    Subsidy estimates require a current sourced program rule and eligibility review.
                </div>
                <a class="btn sm" href="apply.html?crop=${encodeURIComponent(crop.name.split(' (')[0])}">
                    Apply for Crop Insurance
                </a>
            </div>
        </div>
    `;
}

// Initialize Soil & Harvest Page Controller
function initSoilHarvestPage() {
    const soilForm = document.getElementById('soilTestForm');
    const seasonalSelect = document.getElementById('harvestSeasonSelect');

    if (!soilForm && !seasonalSelect) return;

    // Handle Soil Test Form Submit
    if (soilForm) {
        soilForm.addEventListener('submit', function (e) {
            e.preventDefault();
            saveCurrentSoilTest();
        });

        // Trigger initial assessment
        updateSoilAssessment();
        renderSoilHistory();
    }

    // Initialize Harvest Tab
    if (seasonalSelect) {
        renderSeasonalHarvestCrops();
        calculateHarvestMaturity();
    }
}

/* =========================================================
   INITIALIZATION ON DOM READY
   ========================================================= */
document.addEventListener('DOMContentLoaded', async function () {
    initTheme();
    initializeData();
    let verifiedUser = null;
    let verificationError = null;
    try {
        verifiedUser = await checkSessionAuth();
    } catch (error) {
        verificationError = error;
    }
    updateHeaderNav();
    initLanguageSelector();
    initHomePage();
    initLoginPage();
    initRegisterPage();
    initDashboardPage(verifiedUser, verificationError);
    initApplyPage();
    initClaimPage();
    initAdminPage();
    initSoilHarvestPage();
});
