const express = require('express');
const app = express();
const path = require('path');
const http = require('http');
const fs = require('fs');
const bcrypt = require('bcryptjs');

// socket.io Server
const { Server } = require('socket.io');
const server = http.createServer(app);
const io = new Server(server);

// Views & static
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// Simple user storage (file-backed for demo)
const USERS_FILE = path.join(__dirname, 'data', 'users.json');
fs.mkdirSync(path.join(__dirname, 'data'), { recursive: true });
let users = {};
try {
    if (fs.existsSync(USERS_FILE)) users = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8') || '{}');
} catch (e) {
    console.error('could not load users file', e);
    users = {};
}

function saveUsers() {
    fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
}

// helper: find user by username or email
function findUserByUsername(username) {
    return Object.values(users).find((u) => u.username === username || u.email === username) || null;
}

// Signup route
app.post('/api/signup', async (req, res) => {
    const { username, password, email, phone } = req.body || {};
    if (!username || !password || !email || !phone) return res.status(400).json({ error: 'missing fields' });
    if (findUserByUsername(username) || Object.values(users).some(u => u.email === email)) {
        return res.status(409).json({ error: 'user already exists' });
    }
    try {
        const hashed = await bcrypt.hash(password, 10);
        const id = `u_${Date.now()}`;
        users[id] = { id, username, password: hashed, email, phone, createdAt: Date.now() };
        saveUsers();
        return res.json({ ok: true, id, username, email });
    } catch (e) {
        console.error(e);
        return res.status(500).json({ error: 'internal' });
    }
});

// Signin route
app.post('/api/signin', async (req, res) => {
    const { username, password } = req.body || {};
    if (!username || !password) return res.status(400).json({ error: 'missing fields' });
    const user = findUserByUsername(username);
    if (!user) return res.status(401).json({ error: 'invalid credentials' });
    try {
        const ok = await bcrypt.compare(password, user.password);
        if (!ok) return res.status(401).json({ error: 'invalid credentials' });
        // For demo, return user id and username (no sessions implemented)
        return res.json({ ok: true, id: user.id, username: user.username, email: user.email });
    } catch (e) {
        console.error(e);
        return res.status(500).json({ error: 'internal' });
    }
});

io.on('connection', (socket) => {
    console.log('socket connected:', socket.id);

    // store mapping between userId and location
    // key: userId -> { socketId, latitude, longitude, timestamp }
    // reverse map: socketId -> userId
    // (kept in outer scope)

    socket.on('user-login', (data) => {
        // data: { userId, location: { latitude, longitude }, timestamp }
        const userId = data.userId || socket.id;
        const loc = data.location || null;
        const timestamp = data.timestamp || Date.now();
        if (loc) {
            userLocations.set(userId, { socketId: socket.id, latitude: loc.latitude, longitude: loc.longitude, timestamp });
            socketIdToUserId.set(socket.id, userId);
            // notify other clients
            io.emit('user-logged-in', { userId, latitude: loc.latitude, longitude: loc.longitude, timestamp });
            console.log(`user-login: ${userId}`, loc);
        } else {
            // still record presence without location
            userLocations.set(userId, { socketId: socket.id, timestamp });
            socketIdToUserId.set(socket.id, userId);
            io.emit('user-logged-in', { userId, timestamp });
            console.log(`user-login (no location): ${userId}`);
        }
    });

    socket.on('send-location', (data) => {
        // data: { userId, latitude, longitude }
        const userId = data.userId || socketIdToUserId.get(socket.id) || socket.id;
        const latitude = data.latitude;
        const longitude = data.longitude;
        const timestamp = Date.now();
        userLocations.set(userId, { socketId: socket.id, latitude, longitude, timestamp });
        // broadcast to all clients
        io.emit('received-location', { userId, latitude, longitude, timestamp });
    });

    socket.on('disconnect', () => {
        const userId = socketIdToUserId.get(socket.id) || socket.id;
        userLocations.delete(userId);
        socketIdToUserId.delete(socket.id);
        io.emit('user-disconnected', { userId });
        console.log('disconnected', socket.id, userId);
    });
});

app.get('/', (req, res) => {
    res.render('index');
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Server listening on ${PORT}`));

// In-memory stores (for demo)
const userLocations = new Map();
const socketIdToUserId = new Map();

// Simple API to inspect locations
app.get('/locations', (req, res) => {
    const out = [];
    for (const [userId, v] of userLocations.entries()) {
        out.push({ userId, ...v });
    }
    res.json(out);
});
