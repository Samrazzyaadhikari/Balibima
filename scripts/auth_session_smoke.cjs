// Browser-storage/fetch simulation for the stale-session logout race.
// This checks the frontend adapter only; it does not emulate FastAPI.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');

class StorageMock {
    #values = new Map();
    getItem(key) { return this.#values.has(key) ? this.#values.get(key) : null; }
    setItem(key, value) { this.#values.set(key, String(value)); }
    removeItem(key) { this.#values.delete(key); }
}

const sessionStorage = new StorageMock();
const localStorage = new StorageMock();
sessionStorage.setItem('balibima_token', 'expired-old-token');
sessionStorage.setItem('balibima_current_user', JSON.stringify({ id: 9, role: 'farmer' }));

let finishLogout;
let loginAuthorization = null;
let profileStatus = 200;
const window = {};
const fetch = async (url, options = {}) => {
    if (url.endsWith('/auth/logout')) {
        return new Promise(resolve => { finishLogout = () => resolve({ ok: true, status: 200 }); });
    }
    if (url.endsWith('/auth/login')) {
        const body = JSON.parse(options.body);
        if (body.password !== 'valid-password') {
            return { ok: false, status: 401, json: async () => ({ detail: 'Invalid phone number or password' }) };
        }
        return {
            ok: true,
            status: 200,
            json: async () => ({
                token: 'new-farmer-token',
                farmer: { id: 12, full_name: 'Test Farmer', phone: '9800000000', address: 'Rupandehi', role: 'farmer' }
            })
        };
    }
    if (url.endsWith('/farmers/me')) {
        loginAuthorization = options.headers.Authorization;
        if (profileStatus !== 200) {
            return {
                ok: false,
                status: profileStatus,
                json: async () => ({ detail: [{ msg: 'Input should be a valid integer' }] })
            };
        }
        return {
            ok: true,
            status: 200,
            json: async () => ({ id: 12, full_name: 'Test Farmer', phone: '9800000000', address: 'Rupandehi', role: 'farmer' })
        };
    }
    throw new Error(`Unexpected request ${url}`);
};

const context = {
    window, fetch, sessionStorage, localStorage,
    AbortSignal,
    URLSearchParams,
    console,
};
vm.runInNewContext(fs.readFileSync('CodeNova-frontend/frontend/api.js', 'utf8'), context);

(async () => {
    const oldLogout = window.API.logout();
    assert.equal(sessionStorage.getItem('balibima_token'), null, 'logout must clear token before its response');
    assert.equal(sessionStorage.getItem('balibima_current_user'), null, 'logout must clear cached profile before its response');

    const farmer = await window.API.login('9800000000', 'valid-password');
    assert.equal(farmer.role, 'farmer');
    assert.equal(sessionStorage.getItem('balibima_token'), 'new-farmer-token');

    finishLogout();
    await oldLogout;
    assert.equal(sessionStorage.getItem('balibima_token'), 'new-farmer-token', 'late logout response must not erase a new login');

    const current = await window.API.currentUser();
    assert.equal(current.id, 12);
    assert.equal(loginAuthorization, 'Bearer new-farmer-token', 'profile request must use the current bearer token');

    profileStatus = 422;
    let profileSchemaMismatchSurfaced = false;
    try {
        await window.API.currentUser();
    } catch (error) {
        profileSchemaMismatchSurfaced = error.status === 422;
    }
    assert.equal(profileSchemaMismatchSurfaced, true, 'a route/schema mismatch must be distinguishable from invalid credentials');
    assert.equal(sessionStorage.getItem('balibima_token'), 'new-farmer-token', 'non-401 errors must not imply token revocation');

    let badCredentialsRejected = false;
    try {
        await window.API.login('9800000000', 'wrong-password');
    } catch (error) {
        badCredentialsRejected = error.status === 401 && error.message === 'Invalid phone number or password';
    }
    assert.equal(badCredentialsRejected, true, '401 login response should retain a useful backend message/status');
    console.log('PASS: logout clears locally before response; late response preserves new token; profile uses bearer token; bad credentials retain HTTP 401 message');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
