const express=require('express')
const app=express()

const http= requrire('http')

const socketio=require('socket.io')
const server=http.createServer(app)
const io=socketio(server)
app.set("view engine","ejs")
app.set(express.static(path.json(__dirname,"public")))
app.get("/",function(req,res){
    res.send("hey")
})
