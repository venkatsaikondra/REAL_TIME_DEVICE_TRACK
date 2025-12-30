const mongoose = require('mongoose');

// NOTE: On macOS (case-insensitive filesystems) MongoDB may have been created
// with a different database name case (e.g. 'Track' vs 'track'). Use MONGO_URL
// environment variable to explicitly control the DB name. Default to lowercase
// 'track' which matches the collection you created in MongoDB.
const MONGO_URL = process.env.MONGO_URL || 'mongodb://127.0.0.1:27017/track';

// Newer mongodb driver / mongoose versions do not accept legacy option keys.
// Call connect without legacy options; mongoose will use sensible defaults.
mongoose
    .connect(MONGO_URL)
    .then(() => console.log(`connected to database at ${MONGO_URL}`))
    .catch((err) => console.error('mongo connect error', err));

mongoose.connection.on('error', (err) => {
    console.error('MongoDB connection error:', err);
});

module.exports = mongoose;