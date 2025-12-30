const express = require('express');
const app = express();
const path = require('path');
const http = require('http');
const fs = require('fs');
const mongoose = require('./config/db.js');
const bcrypt = require('bcryptjs');
const userModel = require('./models/user');
const favoriteModel = require('./models/favorite');
const locationModel = require('./models/location');
const session = require('express-session');
const MongoStore = require('connect-mongo');
// socket.io Server
const { Server } = require('socket.io');
const server = http.createServer(app);
const io = new Server(server);

// Views & static
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// Session setup (express-session + connect-mongo)
const SESSION_SECRET = process.env.SESSION_SECRET || 'dev-secret';
const MONGO_URL = process.env.MONGO_URL || 'mongodb://127.0.0.1:27017/track';
app.use(
    session({
        secret: SESSION_SECRET,
        resave: false,
        saveUninitialized: false,
        cookie: { maxAge: 1000 * 60 * 60 * 24 },
        store: MongoStore.create({ mongoUrl: MONGO_URL })
    })
);

// Signup route (uses MongoDB)
app.post('/api/signup', async (req, res) => {
    const { username, password, email, phone } = req.body || {};
    if (!username || !password || !email || !phone) return res.status(400).json({ error: 'missing fields' });
    try {
        const exists = await userModel.findOne({ $or: [{ username }, { email }] }).lean();
        if (exists) return res.status(409).json({ error: 'user already exists' });
        const hashed = await bcrypt.hash(password, 10);
        const created = await userModel.create({ username, password: hashed, email, phone });
        return res.json({ ok: true, id: created._id, username: created.username, email: created.email });
    } catch (e) {
        console.error('signup error', e);
        return res.status(500).json({ error: 'internal' });
    }
});

// Signin route (uses MongoDB)
app.post('/api/signin', async (req, res) => {
    const { username, password } = req.body || {};
    if (!username || !password) return res.status(400).json({ error: 'missing fields' });
    try {
        const user = await userModel.findOne({ $or: [{ username }, { email: username }] });
        if (!user) return res.status(401).json({ error: 'invalid credentials' });
        const ok = await bcrypt.compare(password, user.password);
        if (!ok) return res.status(401).json({ error: 'invalid credentials' });
        // set session
        req.session.userId = user._id.toString();
        req.session.username = user.username;
        return res.json({ ok: true, id: user._id, username: user.username, email: user.email });
    } catch (e) {
        console.error('signin error', e);
        return res.status(500).json({ error: 'internal' });
    }
});

// Sign out
app.post('/api/signout', (req, res) => {
    req.session.destroy((err) => {
        if (err) return res.status(500).json({ error: 'could not sign out' });
        res.clearCookie('connect.sid');
        return res.json({ ok: true });
    });
});

// Favorites endpoints
// GET /api/favorites?userId=<username_or_id>
app.get('/api/favorites', async (req, res) => {
    // prefer session user; fallback to query param for backward compatibility
    const sessionUserId = req.session && req.session.userId;
    const userIdQuery = req.query.userId;
    const lookup = sessionUserId || userIdQuery;
    if (!lookup) return res.status(401).json({ error: 'not authenticated' });
    try {
        const user = await userModel.findOne({ $or: [{ username: lookup }, { _id: lookup }] }).lean();
        if (!user) return res.json({ favorites: [] });
        const favs = await favoriteModel.find({ user: user._id }).lean();
        return res.json({ favorites: favs });
    } catch (e) {
        console.error('favorites list error', e);
        return res.status(500).json({ error: 'internal' });
    }
});

// POST /api/favorites { userId, title, latitude, longitude }
app.post('/api/favorites', async (req, res) => {
    const { title, latitude, longitude } = req.body || {};
    const sessionUserId = req.session && req.session.userId;
    const userIdQuery = req.body.userId || req.query.userId;
    const lookup = sessionUserId || userIdQuery;
    if (!lookup || !title || latitude == null || longitude == null) return res.status(400).json({ error: 'missing fields or not authenticated' });
    try {
        const user = await userModel.findOne({ $or: [{ username: lookup }, { _id: lookup }] });
        if (!user) return res.status(404).json({ error: 'user not found' });
        const created = await favoriteModel.create({ user: user._id, title, latitude, longitude });
        return res.json({ ok: true, favorite: created });
    } catch (e) {
        console.error('favorites add error', e);
        return res.status(500).json({ error: 'internal' });
    }
});

// DELETE /api/favorites/:favId?userId=...
app.delete('/api/favorites/:favId', async (req, res) => {
    const favId = req.params.favId;
    const sessionUserId = req.session && req.session.userId;
    const userIdQuery = req.query.userId;
    const lookup = sessionUserId || userIdQuery;
    if (!favId || !lookup) return res.status(400).json({ error: 'missing params or not authenticated' });
    try {
        const user = await userModel.findOne({ $or: [{ username: lookup }, { _id: lookup }] });
        if (!user) return res.status(404).json({ error: 'user not found' });
        const fav = await favoriteModel.findById(favId);
        if (!fav) return res.status(404).json({ error: 'favorite not found' });
        if (fav.user.toString() !== user._id.toString()) return res.status(403).json({ error: 'not allowed' });
        await favoriteModel.deleteOne({ _id: favId });
        return res.json({ ok: true });
    } catch (e) {
        console.error('favorites delete error', e);
        return res.status(500).json({ error: 'internal' });
    }
});

// PATCH /api/favorites/:favId - update tags/participants or title
app.patch('/api/favorites/:favId', async (req, res) => {
    const favId = req.params.favId;
    const sessionUserId = req.session && req.session.userId;
    const userIdQuery = req.body.userId || req.query.userId;
    const lookup = sessionUserId || userIdQuery;
    if (!favId || !lookup) return res.status(400).json({ error: 'missing params or not authenticated' });
    const { tags, title } = req.body || {};
    try {
        const user = await userModel.findOne({ $or: [{ username: lookup }, { _id: lookup }] });
        if (!user) return res.status(404).json({ error: 'user not found' });
        const fav = await favoriteModel.findById(favId);
        if (!fav) return res.status(404).json({ error: 'favorite not found' });
        if (fav.user.toString() !== user._id.toString()) return res.status(403).json({ error: 'not allowed' });
        if (Array.isArray(tags)) fav.tags = tags;
        if (typeof title === 'string' && title.trim()) fav.title = title.trim();
        await fav.save();
        return res.json({ ok: true, favorite: fav });
    } catch (e) {
        console.error('favorites patch error', e);
        return res.status(500).json({ error: 'internal' });
    }
});

// (in-memory stores already declared above)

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
            // persist location if user exists in DB
            (async () => {
                try {
                    const user = await userModel.findOne({ $or: [{ username: userId }, { _id: userId }] });
                    if (user) {
                        await locationModel.create({ user: user._id, latitude: loc.latitude, longitude: loc.longitude, timestamp });
                    }
                } catch (e) { console.error('persist location error', e); }
            })();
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
        // persist location if we can resolve user
        (async () => {
            try {
                const user = await userModel.findOne({ $or: [{ username: userId }, { _id: userId }] });
                if (user) await locationModel.create({ user: user._id, latitude, longitude, timestamp });
            } catch (e) { console.error('persist send-location error', e); }
        })();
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

// Public share page: /share/:shareId
app.get('/share/:shareId', (req, res) => {
    const shareId = req.params.shareId;
    if (!shareId) return res.status(400).send('missing share id');
    return res.render('share', { shareId });
});

// API: get favorite by id
app.get('/api/favorites/:id', async (req, res) => {
    const id = req.params.id;
    if (!id) return res.status(400).json({ error: 'missing id' });
    try {
        const fav = await favoriteModel.findById(id).lean();
        if (!fav) return res.status(404).json({ error: 'not found' });
        return res.json({ favorite: fav });
    } catch (e) { console.error('get favorite error', e); return res.status(500).json({ error: 'internal' }); }
});

// API: get favorite by shareId (public)
app.get('/api/favorites/share/:shareId', async (req, res) => {
    const shareId = req.params.shareId;
    if (!shareId) return res.status(400).json({ error: 'missing share id' });
    try {
        const fav = await favoriteModel.findOne({ shareId }).lean();
        if (!fav) return res.status(404).json({ error: 'not found' });
        return res.json({ favorite: fav });
    } catch (e) { console.error('get favorite by share error', e); return res.status(500).json({ error: 'internal' }); }
});

// API: bulk import plans (JSON array in body)
app.post('/api/favorites/bulk-import', async (req, res) => {
    const arr = req.body || [];
    const sessionUserId = req.session && req.session.userId;
    if (!sessionUserId) return res.status(401).json({ error: 'not authenticated' });
    if (!Array.isArray(arr)) return res.status(400).json({ error: 'expected array' });
    try {
        const user = await userModel.findOne({ $or: [{ username: sessionUserId }, { _id: sessionUserId }] });
        if (!user) return res.status(404).json({ error: 'user not found' });
        const docs = arr.map(it => ({ user: user._id, title: it.title || 'Untitled', latitude: Number(it.latitude) || 0, longitude: Number(it.longitude) || 0, tags: Array.isArray(it.tags) ? it.tags : [] }));
        const created = await favoriteModel.insertMany(docs);
        return res.json({ ok: true, created: created.length });
    } catch (e) { console.error('bulk import error', e); return res.status(500).json({ error: 'internal' }); }
});

// Profile endpoints
app.get('/api/profile', async (req, res) => {
    const sessionUserId = req.session && req.session.userId;
    if (!sessionUserId) return res.status(401).json({ error: 'not authenticated' });
    try {
        const user = await userModel.findOne({ $or: [{ username: sessionUserId }, { _id: sessionUserId }] }).lean();
        if (!user) return res.status(404).json({ error: 'user not found' });
        return res.json({ profile: { username: user.username, displayName: user.displayName || '', avatarUrl: user.avatarUrl || '', email: user.email } });
    } catch (e) { console.error('profile get error', e); return res.status(500).json({ error: 'internal' }); }
});

app.post('/api/profile', async (req, res) => {
    const sessionUserId = req.session && req.session.userId;
    if (!sessionUserId) return res.status(401).json({ error: 'not authenticated' });
    const { displayName, avatarUrl } = req.body || {};
    try {
        const user = await userModel.findOne({ $or: [{ username: sessionUserId }, { _id: sessionUserId }] });
        if (!user) return res.status(404).json({ error: 'user not found' });
        if (typeof displayName === 'string') user.displayName = displayName;
        if (typeof avatarUrl === 'string') user.avatarUrl = avatarUrl;
        await user.save();
        return res.json({ ok: true, profile: { displayName: user.displayName, avatarUrl: user.avatarUrl } });
    } catch (e) { console.error('profile post error', e); return res.status(500).json({ error: 'internal' }); }
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Server listening on ${PORT}`));

// In-memory stores (for demo)
const userLocations = new Map();
const socketIdToUserId = new Map();

// Simple API to inspect locations
app.get('/locations', (req, res) => {
    // If client supplies session or userId query, return persisted history for that user
    const sessionUserId = req.session && req.session.userId;
    const userIdQuery = req.query.userId;
    const lookup = sessionUserId || userIdQuery;
    if (lookup) {
        (async () => {
            try {
                const user = await userModel.findOne({ $or: [{ username: lookup }, { _id: lookup }] });
                if (!user) return res.json({ locations: [] });
                const locs = await locationModel.find({ user: user._id }).sort({ timestamp: -1 }).lean();
                return res.json({ locations: locs });
            } catch (e) {
                console.error('locations fetch error', e);
                return res.status(500).json({ error: 'internal' });
            }
        })();
        return;
    }
    const out = [];
    for (const [userId, v] of userLocations.entries()) {
        out.push({ userId, ...v });
    }
    res.json(out);
});
