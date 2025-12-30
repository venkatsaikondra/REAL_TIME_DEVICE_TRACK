const socket = io();

// create map and tile layer
const map = L.map('map').setView([0, 0], 2);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap contributors',
}).addTo(map);

const markers = {};
let currentUserId = null;
let watchingId = null; // watchPosition id
const favoriteMarkers = {};
let markerClusterGroup = null;

// Some helpful default POIs to show on load (title, lat, lng)
const defaultPOIs = [
    { title: 'Central Park', latitude: 40.785091, longitude: -73.968285 },
    { title: 'City Hospital', latitude: 40.7465, longitude: -73.9760 },
    { title: 'Main Train Station', latitude: 40.7527, longitude: -73.9772 },
    { title: 'Popular Cafe', latitude: 40.73061, longitude: -73.935242 }
];

function startWatchingPosition() {
    if (!navigator.geolocation) return;
    // start watchPosition and send updates with userId
    watchingId = navigator.geolocation.watchPosition(
        (position) => {
            const { latitude, longitude } = position.coords;
            socket.emit('send-location', { userId: currentUserId, latitude, longitude });
        },
        (error) => {
            console.error('geolocation error', error);
        },
        { enableHighAccuracy: true, timeout: 5000, maximumAge: 0 }
    );
}

function sendLoginLocation(userId) {
    if (!navigator.geolocation) {
        socket.emit('user-login', { userId, location: null });
        currentUserId = userId;
        return;
    }

    navigator.geolocation.getCurrentPosition(
        (position) => {
            const { latitude, longitude } = position.coords;
            socket.emit('user-login', { userId, location: { latitude, longitude }, timestamp: Date.now() });
            currentUserId = userId;
            // after login, start continuous updates
            startWatchingPosition();
            loadFavorites();
        },
        (err) => {
            console.warn('Geolocation failed or was denied:', err);
            socket.emit('user-login', { userId, location: null, reason: err.message });
            currentUserId = userId;
        }
    );
}

async function loadFavorites() {
    // prefer session-based request; if currentUserId not set, still try (server may return empty or require auth)
    try {
        const url = currentUserId ? `/api/favorites?userId=${encodeURIComponent(currentUserId)}` : `/api/favorites`;
        const r = await fetch(url);
        const j = await r.json();
        if (j && Array.isArray(j.favorites)) {
            renderFavorites(j.favorites);
        }
    } catch (e) { console.error('loadFavorites error', e); }
}

function renderDefaultPOIs() {
    defaultPOIs.forEach((p) => {
        const m = L.marker([p.latitude, p.longitude]).addTo(map).bindPopup(
            `<b>${p.title}</b><br/><button class="addFav" data-lat="${p.latitude}" data-lng="${p.longitude}" data-title="${p.title}">Add Favorite</button>`
        );
    });
}

function renderFavorites(favs) {
    // remove existing favorite markers
    if (markerClusterGroup) { markerClusterGroup.clearLayers(); }
    Object.values(favoriteMarkers).forEach(m => { try { map.removeLayer(m); } catch(e){} });
    for (const f of favs) {
        const participants = (f.tags && Array.isArray(f.tags) ? f.tags.join(', ') : 'No participants');
        const popupHtml = `<b>${f.title}</b><div style="font-size:0.85rem; color:#333; margin-top:6px">Participants: ${participants}</div><br/><button class="removeFav" data-id="${f._id}">Remove</button>`;
        const m = L.marker([f.latitude, f.longitude], { title: f.title });
        m.bindPopup(popupHtml);
        if (!markerClusterGroup) {
            markerClusterGroup = L.markerClusterGroup();
            map.addLayer(markerClusterGroup);
        }
        markerClusterGroup.addLayer(m);
        favoriteMarkers[f._id] = m;
    }
    populateFavoritesList(favs);
}

function populateFavoritesList(favs) {
    const lists = document.querySelectorAll('#favoritesList');
    lists.forEach(ul => {
        ul.innerHTML = '';
        favs.forEach(f => {
            const li = document.createElement('li');
            const title = document.createElement('span');
            title.textContent = f.title;
            title.style.fontWeight = '700';
            title.style.marginRight = '8px';
            const participantsSpan = document.createElement('div');
            participantsSpan.className = 'text-muted';
            participantsSpan.style.fontSize = '0.85rem';
            participantsSpan.textContent = `Participants: ${ (f.tags && f.tags.length) ? f.tags.join(', ') : 'None'}`;
            const btn = document.createElement('button');
            btn.textContent = 'Go';
            btn.className = 'btn-small';
            btn.onclick = () => { map.setView([f.latitude, f.longitude], 16); };
            const del = document.createElement('button');
            del.textContent = 'Remove';
            del.className = 'btn-small';
            del.onclick = async () => {
                await deleteFavorite(f._id);
                await loadFavorites();
            };
            const partBtn = document.createElement('button');
            partBtn.textContent = 'Add Participant';
            partBtn.className = 'btn-small';
            partBtn.style.marginLeft = '8px';
            partBtn.onclick = async () => {
                const name = prompt('Enter participant name to add to this plan:');
                if (!name) return;
                // new tags array
                const tags = Array.isArray(f.tags) ? Array.from(new Set([...f.tags, name])) : [name];
                try {
                    const r = await fetch(`/api/favorites/${encodeURIComponent(f._id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tags }) });
                    if (!r.ok) return alert('Could not add participant');
                    await loadFavorites();
                    // if participants panel visible update it
                    showParticipantsFor(f._id);
                } catch (e) { console.error('add participant', e); alert('Network error'); }
            };
            const right = document.createElement('div');
            right.appendChild(btn);
            right.appendChild(del);
            right.appendChild(partBtn);
            li.appendChild(title);
            const meta = document.createElement('div');
            meta.style.display = 'flex';
            meta.style.flexDirection = 'column';
            meta.appendChild(participantsSpan);
            li.appendChild(meta);
            li.appendChild(right);
            ul.appendChild(li);
        });
    });
}

// Show participants panel for a plan id
function showParticipantsFor(planId) {
    const panel = document.getElementById('planParticipants');
    const list = document.getElementById('participantsList');
    if (!panel || !list) return;
    // find the favorite from favoriteMarkers keys via favorites loaded in DOM
    // simplest approach: request server for this plan
    (async () => {
        try {
            const r = await fetch(`/api/favorites`);
            const j = await r.json();
            const fav = (j.favorites || []).find(x => x._id === planId);
            if (!fav) { panel.classList.add('hidden'); return; }
            list.innerHTML = '';
            const tags = fav.tags || [];
            tags.forEach(t => {
                const li = document.createElement('li'); li.textContent = t; list.appendChild(li);
            });
            panel.style.display = 'block'; panel.classList.remove('hidden');
            // set current selection on add participant button
            const addBtn = document.getElementById('addParticipantBtn');
            addBtn.onclick = async () => {
                const nameInput = document.getElementById('participantName');
                const name = nameInput && nameInput.value && nameInput.value.trim();
                if (!name) return alert('Enter a name');
                const tags2 = Array.isArray(fav.tags) ? Array.from(new Set([...fav.tags, name])) : [name];
                const r2 = await fetch(`/api/favorites/${encodeURIComponent(planId)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tags: tags2 }) });
                if (!r2.ok) return alert('Could not add');
                nameInput.value = '';
                await loadFavorites();
                showParticipantsFor(planId);
            };
        } catch (e) { console.error('show participants error', e); }
    })();
}

async function addFavorite(title, latitude, longitude) {
    if (!currentUserId) return alert('Sign in first to save favorites');
    try {
        // rely on session cookie if present; include userId as fallback
        const payload = { title, latitude, longitude };
        if (currentUserId) payload.userId = currentUserId;
        const r = await fetch('/api/favorites', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        const j = await r.json();
        if (r.ok && j.favorite) {
            loadFavorites();
            return j.favorite;
        } else {
            console.error('addFavorite error', j);
            alert(j.error || 'Could not add favorite');
        }
    } catch (e) { console.error(e); alert('Network error'); }
}

async function deleteFavorite(favId) {
    if (!currentUserId) return alert('Sign in first');
    try {
        const url = `/api/favorites/${encodeURIComponent(favId)}${currentUserId ? `?userId=${encodeURIComponent(currentUserId)}` : ''}`;
        const r = await fetch(url, { method: 'DELETE' });
        if (r.ok) return true;
        const j = await r.json();
        alert(j.error || 'Could not remove');
    } catch (e) { console.error(e); alert('Network error'); }
}

// basic UI hookup: login input/button in the page
document.addEventListener('DOMContentLoaded', () => {
    const loginBtn = document.getElementById('loginBtn');
    const usernameInput = document.getElementById('username');
        if (loginBtn && usernameInput) {
            loginBtn.addEventListener('click', () => {
                const u = usernameInput.value && usernameInput.value.trim();
                if (!u) return alert('Please enter a username');
                sendLoginLocation(u);
                // hide login UI
                const loginBox = document.getElementById('loginBox');
                if (loginBox) loginBox.style.display = 'none';
            });
        }
        });
        const tabSignIn = document.getElementById('tabSignIn');
        const tabSignUp = document.getElementById('tabSignUp');
        const signInForm = document.getElementById('signInForm');
        const signUpForm = document.getElementById('signUpForm');
        const authMessage = document.getElementById('authMessage');

        function showSignIn() {
            signInForm.classList.remove('hidden');
            signUpForm.classList.add('hidden');
            authMessage.textContent = '';
        }
        function showSignUp() {
            signUpForm.classList.remove('hidden');
            signInForm.classList.add('hidden');
            authMessage.textContent = '';
        }

        tabSignIn.addEventListener('click', showSignIn);
        tabSignUp.addEventListener('click', showSignUp);

        // Sign in
        document.getElementById('signinBtn').addEventListener('click', async () => {
            const username = document.getElementById('signin_username').value.trim();
            const password = document.getElementById('signin_password').value;
            if (!username || !password) return (authMessage.textContent = 'Enter username and password');
            authMessage.textContent = 'Signing in...';
            try {
                const r = await fetch('/api/signin', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ username, password })
                });
                const j = await r.json();
                if (!r.ok) return (authMessage.textContent = j.error || 'Sign in failed');
                // success
                currentUserId = j.username || j.id;
                // update nav/profile UI
                document.getElementById('profileWrap')?.classList.remove('hidden');
                document.getElementById('navSignIn')?.classList.add('hidden');
                document.getElementById('navSignUp')?.classList.add('hidden');
                document.getElementById('profileNameDisplay') && (document.getElementById('profileNameDisplay').textContent = currentUserId);
                document.getElementById('profileHandle') && (document.getElementById('profileHandle').textContent = currentUserId);
                authMessage.textContent = 'Signed in — sharing location';
                sendLoginLocation(currentUserId);
                document.getElementById('authModal')?.classList.add('hidden');
                // refresh profile UI
                fetch('/api/profile').then(r=>r.json()).then(j=>{
                    if (j && j.profile) {
                        const p = j.profile;
                        document.getElementById('profileHandle') && (document.getElementById('profileHandle').textContent = p.displayName || p.username || p.email || currentUserId);
                        if (p.avatarUrl) document.getElementById('avatarLarge').textContent = '';
                    }
                }).catch(()=>{});
            } catch (e) {
                console.error(e);
                authMessage.textContent = 'Network error';
            }
        });

        // Sign up
        document.getElementById('signupBtn').addEventListener('click', async () => {
            const username = document.getElementById('signup_username').value.trim();
            const email = document.getElementById('signup_email').value.trim();
            const phone = document.getElementById('signup_phone').value.trim();
            const password = document.getElementById('signup_password').value;
            if (!username || !email || !phone || !password) return (authMessage.textContent = 'Fill all signup fields');
            authMessage.textContent = 'Creating account...';
            try {
                const r = await fetch('/api/signup', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ username, email, phone, password })
                });
                const j = await r.json();
                if (!r.ok) return (authMessage.textContent = j.error || 'Signup failed');
                currentUserId = j.username || j.id;
                document.getElementById('profileWrap')?.classList.remove('hidden');
                document.getElementById('navSignIn')?.classList.add('hidden');
                document.getElementById('navSignUp')?.classList.add('hidden');
                document.getElementById('profileNameDisplay') && (document.getElementById('profileNameDisplay').textContent = currentUserId);
                document.getElementById('profileHandle') && (document.getElementById('profileHandle').textContent = currentUserId);
                authMessage.textContent = 'Account created — sharing location';
                sendLoginLocation(currentUserId);
                document.getElementById('authModal')?.classList.add('hidden');
                fetch('/api/profile').then(r=>r.json()).then(j=>{
                    if (j && j.profile) {
                        const p = j.profile;
                        document.getElementById('profileHandle') && (document.getElementById('profileHandle').textContent = p.displayName || p.username || p.email || currentUserId);
                    }
                }).catch(()=>{});
            } catch (e) {
                console.error(e);
                authMessage.textContent = 'Network error';
            }
        });

        // default tab
        showSignIn();

socket.on('received-location', (data) => {
    // data: { userId, latitude, longitude }
    const { userId, latitude, longitude } = data;
    if (!latitude || !longitude) return;
    // don't recenter the map for other users to avoid jarring UX; only center when the current user moves
    if (userId === currentUserId) {
        map.setView([latitude, longitude], 16);
    }
    if (markers[userId]) {
        markers[userId].setLatLng([latitude, longitude]);
    } else {
        markers[userId] = L.marker([latitude, longitude]).addTo(map).bindPopup(userId);
    }
});

socket.on('user-logged-in', (data) => {
    // new user logged in; show initial marker if location available
    const { userId, latitude, longitude } = data;
    if (latitude && longitude && !markers[userId]) {
        markers[userId] = L.marker([latitude, longitude]).addTo(map).bindPopup(userId);
    }
});

socket.on('user-disconnected', (data) => {
    const userId = data && data.userId ? data.userId : null;
    if (userId && markers[userId]) {
        map.removeLayer(markers[userId]);
        delete markers[userId];
    }
});

// Navbar auth / profile handlers
document.getElementById('navSignIn')?.addEventListener('click', () => {
    document.getElementById('authModal').classList.remove('hidden');
    showSignIn();
});
document.getElementById('navSignUp')?.addEventListener('click', () => {
    document.getElementById('authModal').classList.remove('hidden');
    showSignUp();
});

document.getElementById('navProfile')?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const dd = document.getElementById('profileDropdown');
    if (dd) dd.classList.toggle('hidden');
});

document.getElementById('logoutBtn')?.addEventListener('click', async () => {
    // call server to destroy session
    try {
        await fetch('/api/signout', { method: 'POST' });
    } catch (e) { console.warn('signout request failed', e); }
    currentUserId = null;
    document.getElementById('profileWrap')?.classList.add('hidden');
    document.getElementById('navSignIn')?.classList.remove('hidden');
    document.getElementById('navSignUp')?.classList.remove('hidden');
    document.getElementById('profileName') && (document.getElementById('profileName').textContent = '');
    document.getElementById('profileNameDisplay') && (document.getElementById('profileNameDisplay').textContent = 'Not signed in');
    document.getElementById('profileDropdown')?.classList.add('hidden');
    // stop location watch
    if (watchingId) { navigator.geolocation.clearWatch(watchingId); watchingId = null; }
});

// Close modal when clicking outside
document.addEventListener('click', (ev) => {
    const modal = document.getElementById('authModal');
    if (!modal) return;
    const inner = modal.querySelector('.modal-inner');
    if (!inner) return;
    // if modal visible and clicked on overlay
    if (!modal.classList.contains('hidden') && ev.target === inner) {
        modal.classList.add('hidden');
    }
});

// Setup favorites UI handlers
document.addEventListener('click', async (ev) => {
    if (ev.target && ev.target.classList.contains('addFav')) {
        const title = ev.target.getAttribute('data-title');
        const lat = parseFloat(ev.target.getAttribute('data-lat'));
        const lng = parseFloat(ev.target.getAttribute('data-lng'));
        await addFavorite(title, lat, lng);
    }
    if (ev.target && ev.target.classList.contains('removeFav')) {
        const id = ev.target.getAttribute('data-id');
        await deleteFavorite(id);
        await loadFavorites();
    }
});

// navbar/favorites panel
document.getElementById('btnFavorites')?.addEventListener('click', () => {
    const panel = document.getElementById('favoritesPanel');
    panel.classList.toggle('hidden');
});
document.getElementById('closeFavorites')?.addEventListener('click', () => {
    document.getElementById('favoritesPanel').classList.add('hidden');
});

// Export favorites as JSON
document.getElementById('exportFavs')?.addEventListener('click', async () => {
    if (!currentUserId) return alert('Sign in to export favorites');
    try {
        const r = await fetch(`/api/favorites?userId=${encodeURIComponent(currentUserId)}`);
        const j = await r.json();
        const data = j.favorites || [];
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'favorites.json';
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    } catch (e) { console.error('export error', e); alert('Could not export favorites'); }
});

// Import favorites from a JSON file and add them
document.getElementById('importFavs')?.addEventListener('click', () => {
    const input = document.getElementById('importFile');
    if (!input) return;
    input.value = '';
    input.click();
});
document.getElementById('importFile')?.addEventListener('change', async (ev) => {
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    try {
        const text = await file.text();
        const arr = JSON.parse(text);
        if (!Array.isArray(arr)) return alert('Invalid file format');
        let added = 0;
        for (const it of arr) {
            if (it.title && it.latitude && it.longitude) {
                await addFavorite(it.title, it.latitude, it.longitude);
                added++;
            }
        }
        alert(`Imported ${added} favorites`);
        await loadFavorites();
    } catch (e) { console.error('import error', e); alert('Could not import'); }
});

// History panel (toggle)
const historyPanel = document.createElement('aside');
historyPanel.id = 'historyPanel';
historyPanel.className = 'hidden';
historyPanel.style.cssText = 'position:fixed; right:18px; top:100px; width:320px; background:white; z-index:1200; border-radius:12px; padding:12px; box-shadow:0 8px 20px rgba(0,0,0,0.12); max-height:420px; overflow:auto';
historyPanel.innerHTML = '<h3>Location History</h3><ul id="historyList"></ul><button id="closeHistory" class="btn-small">Close</button>';
document.body.appendChild(historyPanel);
document.getElementById('showHistory')?.addEventListener('click', async () => {
    if (!currentUserId) return alert('Sign in to view history');
    historyPanel.classList.toggle('hidden');
    if (!historyPanel.classList.contains('hidden')) {
        // try to fetch /locations?userId=...
        try {
            const r = await fetch(`/locations?userId=${encodeURIComponent(currentUserId)}`);
            const j = await r.json();
            const list = document.getElementById('historyList');
            list.innerHTML = '';
            (j.locations || []).forEach(pt => {
                const li = document.createElement('li');
                li.textContent = `${new Date(pt.timestamp).toLocaleString()} — ${pt.latitude.toFixed(5)}, ${pt.longitude.toFixed(5)}`;
                list.appendChild(li);
            });
        } catch (e) { console.error('history fetch', e); }
    }
});
document.getElementById('closeHistory')?.addEventListener('click', () => historyPanel.classList.add('hidden'));

// render default POIs on load
renderDefaultPOIs();
// initialize an empty cluster group so markers will be clustered
markerClusterGroup = L.markerClusterGroup();
map.addLayer(markerClusterGroup);