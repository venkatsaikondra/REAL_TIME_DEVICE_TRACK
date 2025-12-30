const mongoose=require("mongoose")
const favSchema = new mongoose.Schema({
    title: { type: String, required: true },
    latitude: { type: Number, required: true },
    longitude: { type: Number, required: true },
    createdAt: { type: Date, default: Date.now }
});

const userSchema = new mongoose.Schema({
    username: String,
    email: String,
    password: String,
    phone: String,
    displayName: String,
    avatarUrl: String,
    favorites: [favSchema],
    createdAt: { type: Date, default: Date.now }
});
const userModel=mongoose.model('user',userSchema)
module.exports = userModel;