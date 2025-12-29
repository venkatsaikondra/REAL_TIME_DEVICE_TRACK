const socket = io();

// create map and tile layer
const map = L.map('map').setView([0, 0], 2);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap contributors',
}).addTo(map);

const markers = {};
let currentUserId = null;
let watchingId = null; // watchPosition id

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
        },
        (err) => {
            console.warn('Geolocation failed or was denied:', err);
            socket.emit('user-login', { userId, location: null, reason: err.message });
            currentUserId = userId;
        }
    );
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
                authMessage.textContent = 'Signed in — sharing location';
                sendLoginLocation(currentUserId);
                document.getElementById('loginBox').style.display = 'none';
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
                authMessage.textContent = 'Account created — sharing location';
                sendLoginLocation(currentUserId);
                document.getElementById('loginBox').style.display = 'none';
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