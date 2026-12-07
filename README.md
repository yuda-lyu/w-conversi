# w-conversi
An operator for socket.io in nodejs and browser.

![language](https://img.shields.io/badge/language-JavaScript-orange.svg) 
[![npm version](http://img.shields.io/npm/v/w-conversi.svg?style=flat)](https://npmjs.org/package/w-conversi) 
[![license](https://img.shields.io/npm/l/w-conversi.svg?style=flat)](https://npmjs.org/package/w-conversi) 
[![npm download](https://img.shields.io/npm/dt/w-conversi.svg)](https://npmjs.org/package/w-conversi) 
[![npm download](https://img.shields.io/npm/dm/w-conversi.svg)](https://npmjs.org/package/w-conversi) 
[![jsdelivr download](https://img.shields.io/jsdelivr/npm/hm/w-conversi.svg)](https://www.jsdelivr.com/package/npm/w-conversi)

## 定位
以socket.io提供前後端函數執行、廣播與交付之通訊器

## 何時用 / 不適用
- 適用:瀏覽器或Node.js前端呼叫Node.js伺服端函數,並接收伺服端廣播
- 適用:網路環境可能擋WebSocket,需要socket.io之長輪詢退路
- 不適用:只需原生WebSocket請用`w-converws`;一次性HTTP請求或大檔上傳下載請用`w-converhp`
- 不適用:只需把伺服端函數映射到前端呼叫,可用`w-comor-socketio`

## API 一覽
<!-- wpt:api:start files=WConversiServer.mjs,WConversiClient.mjs -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WConversiServer | [opt], [opt.port], [opt.pathPolling], [opt.strSplitLength] | 建立SocketIO伺服器 |
| WConversiClient | opt, [opt.url], [opt.token], [opt.strSplitLength], [opt.ioSettings] | 建立SocketIO使用者(Node.js與Browser)端物件 |

<!-- wpt:api:end -->

## Parts
`w-conversi` includes 2 parts: 
* `w-conversi-server`: for nodejs server
* `w-conversi-client`: for nodejs and browser client

## Installation

### Using npm(ES6 module):
```alias
npm i w-conversi
```

#### Example for w-conversi-server:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-conversi/blob/master/srv.mjs)]
```alias
import WConversiServer from 'w-conversi/dist/w-conversi-server.umd.js'

let opt = {
    port: 8080,
}

//new
let wo = new WConversiServer(opt)

wo.on('open', function() {
    console.log(`Server[port:${opt.port}]: open`)

    //broadcast
    // let n = 0
    // setInterval(() => {
    //     n += 1
    //     let o = {
    //         text: `server broadcast hi(${n})`,
    //         data: new Uint8Array([66, 97, 115]), //support Uint8Array data
    //     }
    //     wo.broadcast(o, function (prog) {
    //         console.log('broadcast prog', prog)
    //     })
    // }, 1000)

})
wo.on('error', function(err) {
    console.log(`Server[port:${opt.port}]: error`, err)
})
wo.on('clientChange', function(clients) {
    console.log(`Server[port:${opt.port}]: now clients: ${clients.length}`)
})
wo.on('execute', function(func, input, callback) {
    console.log(`Server[port:${opt.port}]: execute`, func, input)

    if (func === 'add') {
        let r = input.p1 + input.p2
        callback(r)
    }

})
wo.on('broadcast', function(data) {
    console.log(`Server[port:${opt.port}]: broadcast`, data)
})
wo.on('deliver', function(data) {
    console.log(`Server[port:${opt.port}]: deliver`, data)
})

// Server running at: http://localhost:8080
// Server[port:8080]: now clients: 1
// Server[port:8080]: execute add { p1: 1, p2: 2 }
// Server[port:8080]: broadcast client nodejs[port:8080] broadcast hi
// Server[port:8080]: deliver client deliver hi
// Server[port:8080]: now clients: 2
// Server[port:8080]: execute add { p1: 1, p2: 2 }
// Server[port:8080]: broadcast client web: broadcast hi
// Server[port:8080]: deliver client web: deliver: hi
```

#### Example for w-conversi-client:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-conversi/blob/master/scla.mjs)]
```alias
import WConversiClient from 'w-conversi/dist/w-conversi-client.umd.js'

let opt = {
    url: 'http://localhost:8080',
    token: '*',
}

//new
let wo = new WConversiClient(opt)

wo.on('open', function() {
    console.log('client nodejs[port:8080]: open')
})
wo.on('openOnce', function() {
    console.log('client nodejs[port:8080]: openOnce')

    //execute
    wo.execute('add', { p1: 1, p2: 2 },
        function (prog) {
            console.log('client nodejs[port:8080]: execute prog=', prog)
        })
        .then(function(r) {
            console.log('client nodejs[port:8080]: execute: add=', r)
        })

    //broadcast
    wo.broadcast('client nodejs[port:8080] broadcast hi', function (prog) {
        console.log('client nodejs[port:8080]: broadcast prog=', prog)
    })

    //deliver
    wo.deliver('client deliver hi', function (prog) {
        console.log('client nodejs[port:8080]: deliver prog=', prog)
    })

})
wo.on('close', function() {
    console.log('client nodejs[port:8080]: close')
})
wo.on('error', function(err) {
    console.log('client nodejs[port:8080]: error', err)
})
wo.on('reconn', function() {
    console.log('client nodejs[port:8080]: reconn')
})
wo.on('broadcast', function(data) {
    console.log('client nodejs[port:8080]: broadcast', data)
})
// wo.on('deliver', function(data) { //伺服器目前無法針對client直接deliver
//     console.log('client nodejs[port:8080]: deliver=', data)
// })

// client nodejs[port:8080]: open
// client nodejs[port:8080]: openOnce
// client nodejs[port:8080]: execute prog= 100
// client nodejs[port:8080]: broadcast prog= 100
// client nodejs[port:8080]: deliver prog= 100
// client nodejs[port:8080]: execute: add= 3
```

### In a browser(UMD module):

Add script for w-conversi-client.
```alias
<script src="https://yuda-lyu.github.io/w-conversi/dist/w-conversi-client.umd.js"></script>
```

#### Example for w-conversi-client:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-conversi/blob/master/web.html)]
```alias
let opt = {
    url: 'http://localhost:8080',
    token: '*',
}

//new
let WConversiClient=window['w-conversi-client']
let wo = new WConversiClient(opt)

wo.on('open', function() {
    console.log('client web: open')
})
wo.on('openOnce', function() {
    console.log('client web: openOnce')

    //execute
    wo.execute('add', { p1: 1, p2: 2 },
        function (prog) {
            console.log('client web: execute prog=', prog)
        })
        .then(function(r) {
            console.log('client web: execute: add=', r)
        })

    //broadcast
    wo.broadcast('client web: broadcast hi', function (prog) {
        console.log('client web: broadcast prog=', prog)
    })

    //deliver
    wo.deliver('client web: deliver: hi', function (prog) {
        console.log('client web: deliver prog=', prog)
    })

})
wo.on('close', function() {
    console.log('client web: close')
})
wo.on('error', function(err) {
    console.log('client web: error', err)
})
wo.on('reconn', function() {
    console.log('client web: reconn')
})
wo.on('broadcast', function(data) {
    console.log('client web: broadcast', data)
})
// wo.on('deliver', function(data) { //伺服器目前無法針對client直接deliver
//     console.log('client web: deliver=', data)
// })

// client web: open
// client web: openOnce
// client web: execute prog=100
// client web: broadcast prog=100
// client web: deliver prog=100
// client web: execute: add=3
```

## 用法

伺服端與Node.js用戶端寫在同一支程式(取自`srv.mjs`與`scla.mjs`之精簡).Node.js用戶端請匯入`src`版:`dist`之用戶端為瀏覽器版,於Node.js無法連線.

```alias
import WConversiServer from 'w-conversi/src/WConversiServer.mjs'
import WConversiClient from 'w-conversi/src/WConversiClient.mjs'

//伺服端
let wos = new WConversiServer({ port: 8080 })
wos.on('execute', (func, input, callback) => {
    if (func === 'add') {
        callback(input.p1 + input.p2)
    }
})

//用戶端
let woc = new WConversiClient({ url: 'http://localhost:8080', token: '*' })
woc.on('openOnce', async () => {
    let r = await woc.execute('add', { p1: 1, p2: 2 })
    console.log(r)
    // => 3
    process.exit(0) //示範用: 伺服端物件未提供停止方法
})
```

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-conversi/WConversiServer.html).