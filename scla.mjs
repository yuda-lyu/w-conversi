import WConversiClient from './src/WConversiClient.mjs'
//Node.js請用src版; dist之用戶端為瀏覽器版

let wo = new WConversiClient({
    url: 'http://127.0.0.1:8080',
    getToken: () => 'demo-token', //每次(重)連線與每則請求前呼叫, 送出 authorization: 'Bearer demo-token'
})

wo.on('connOpen', () => {
    console.log('client nodejs: connOpen')
})
wo.on('connClose', (reason) => {
    console.log('client nodejs: connClose', reason)
})
wo.on('connReconnect', () => {
    console.log('client nodejs: connReconnect')
})
wo.on('error', (msg) => {
    console.log('client nodejs: error', msg)
})
wo.on('serverPush', (data, ctx) => {
    console.log('client nodejs: serverPush', ctx.mode, data)
})

try {
    let r = await wo.execute('add', { p1: 1, p2: 2 }, (o) => {
        console.log('client nodejs: execute progress', o.m, o.prog)
    })
    console.log('client nodejs: execute add=', r)
    await wo.push('client nodejs: push hi', null, { mode: 'broadcast' })
}
catch (err) {
    console.log('client nodejs: failed', err)
}

// client nodejs: connOpen
// client nodejs: execute progress upload 100
// client nodejs: execute progress download 100
// client nodejs: execute add= 3
// client nodejs: serverPush broadcast { text: 'server push hi(1)', data: Uint8Array(3) [ 66, 97, 115 ] }

//node scla.mjs
