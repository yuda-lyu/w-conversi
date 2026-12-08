import Hapi from '@hapi/hapi'
import Inert from '@hapi/inert' //devDependency, 只供本示範提供web.html與dist
import WConversiServer from './src/WConversiServer.mjs'
//import WConversiServer from './dist/w-conversi-server.umd.js'

//示範: 自建Hapi(提供web.html與dist靜態檔)再以serverHapi掛載本套件; 本套件自建伺服器時不提供任何靜態路由
let port = 8080
let hs = Hapi.server({ port, host: '127.0.0.1' }) //需對外服務者明給 host: '0.0.0.0'
await hs.register(Inert)
hs.route({ method: 'GET', path: '/web.html', handler: { file: './web.html' } })
hs.route({ method: 'GET', path: '/dist/{file*}', handler: { directory: { path: './dist' } } })
await hs.start()

let wo = new WConversiServer({
    serverHapi: hs,
    verifyConn: ({ apiType, authorization }) => {
        //身分驗證責任在使用方: 此處僅示範, 實務須完整驗證token(有效、使用者存在且啟用、部署方授權)
        return authorization === 'Bearer demo-token'
    },
})
wo.on('error', (msg) => {
    console.log('Server: error', msg)
})
wo.on('connChange', (ids) => {
    console.log(`Server: now clients: ${ids.length}`)
})
wo.on('execute', (func, input, pm, ctx) => {
    console.log('Server: execute', func, input)
    if (func === 'add') {
        pm.resolve(input.p1 + input.p2)
    }
    else {
        pm.reject('unknown func')
    }
})
wo.on('clientPush', (data, ctx) => {
    console.log('Server: clientPush', ctx.mode, data)
})
await wo.ready
console.log(`Server running at: http://127.0.0.1:${port} (web: http://127.0.0.1:${port}/web.html)`)

//每秒對全部連線推送
let n = 0
let t = setInterval(() => {
    n += 1
    wo.pushAll({ text: `server push hi(${n})`, data: new Uint8Array([66, 97, 115]) })
        .then((r) => console.log('pushAll', r))
}, 1000)

process.on('SIGINT', async () => {
    clearInterval(t)
    await wo.stop()
    await hs.stop()
    process.exit(0)
})

//node srv.mjs
