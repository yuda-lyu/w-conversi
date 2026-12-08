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
- 適用:瀏覽器或Node.js前端呼叫Node.js伺服端函數(`execute`),並接收伺服端之推送(`pushAll`、`pushTo`)
- 適用:網路環境可能擋WebSocket,需要socket.io之長輪詢退路;大型資料以二進位分片、視窗送出並回報進度
- 不適用:只需原生WebSocket請用`w-converws`;一次性HTTP請求或大檔上傳下載請用`w-converhp`
- 不適用:只需把伺服端函數映射到前端呼叫,可用`w-comor-socketio`
- 不適用:本套件不驗證token,身分驗證由使用方之`verifyConn`完整負責(見〈身分驗證責任〉)

## API 一覽
<!-- wpt:api:start files=WConversiServer.mjs,WConversiClient.mjs -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WConversiServer | [opt], [opt.port], [opt.host], [opt.serverHapi], [opt.pathPolling], [opt.corsOrigins], [opt.verifyConn], [opt.chunkBytes], [opt.maxMessageBytes], [opt.maxPendingPerConn], [opt.maxPendingBytesPerConn], [opt.maxPendingBytesTotal], [opt.maxInflightPerConn], [opt.window], [opt.ackTimeoutMs], [opt.partialTtlMs], [opt.onTrace], [opt.funLog], [opt.logDetail], [opt.debug] | 建立SocketIO伺服器(協定版本2; 與1.x不互通) |
| WConversiClient | [opt], [opt.url], [opt.pathPolling], [opt.getToken], [opt.tokenType], [opt.ioSettings], [opt.chunkBytes], [opt.maxMessageBytes], [opt.maxPendingPerConn], [opt.maxPendingBytesPerConn], [opt.window], [opt.ackTimeoutMs], [opt.partialTtlMs], [opt.timeout], [opt.onTrace], [opt.funLog], [opt.logDetail], [opt.debug] | 建立SocketIO使用者(Node.js與Browser)端物件(協定版本2; 與1.x不互通) |

<!-- wpt:api:end -->

## Parts
`w-conversi` includes 3 parts: 
* `w-conversi-server`: for nodejs server(`src/WConversiServer.mjs`)
* `w-conversi-client`: for nodejs(`src/WConversiClient.mjs`) and browser(`dist/w-conversi-client.umd.js`) client
* `WConversiCore`: transport-agnostic core of protocol 2(serialize, chunk, assemble, windowed send), import from `w-conversi/src/WConversiCore.mjs`

## Installation

### Using npm(ES6 module):
```alias
npm i w-conversi
```

#### Example for w-conversi-server:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-conversi/blob/master/srv.mjs)]
```alias
import WConversiServer from 'w-conversi/src/WConversiServer.mjs'

let wo = new WConversiServer({
    port: 8080, //預設只綁定 127.0.0.1; 需對外服務者明給 host: '0.0.0.0'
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
let ok = await wo.ready //true: 已監聽; false: 啟動失敗(原因見error事件)

//推送給全部連線, resolve { total, ok, failed }
let r = await wo.pushAll({ text: 'server push hi', data: new Uint8Array([66, 97, 115]) })

//停止: 取消處理中之請求、斷開全部連線並釋放埠
await wo.stop()
```

#### Example for w-conversi-client:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-conversi/blob/master/scla.mjs)]
```alias
import WConversiClient from 'w-conversi/src/WConversiClient.mjs' //Node.js請用src版; dist之用戶端為瀏覽器版

let wo = new WConversiClient({
    url: 'http://127.0.0.1:8080',
    getToken: () => 'demo-token', //每次(重)連線與每則請求前呼叫, 送出 authorization: 'Bearer demo-token'
})
wo.on('connOpen', () => {
    console.log('client: connOpen')
})
wo.on('connClose', (reason) => {
    console.log('client: connClose', reason)
})
wo.on('connReconnect', () => {
    console.log('client: connReconnect')
})
wo.on('error', (msg) => {
    console.log('client: error', msg)
})
wo.on('serverPush', (data, ctx) => {
    console.log('client: serverPush', ctx.mode, data)
})

try {
    let r = await wo.execute('add', { p1: 1, p2: 2 }, ({ prog, p, m }) => {
        console.log('client: progress', m, prog)
    })
    console.log('client: add=', r) //3
    await wo.push('client push hi', null, { mode: 'broadcast' })
}
catch (err) {
    console.log('client: failed', err) //固定詞彙(如'disconnected'、'timeout'、'permission denied'), 或伺服器pm.reject之值(見〈失敗通道〉)
}

await wo.close()
```

### In a browser(UMD module):

Add script for w-conversi-client.
```alias
<script src="https://yuda-lyu.github.io/w-conversi/dist/w-conversi-client.umd.js"></script>
```

#### Example for w-conversi-client:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-conversi/blob/master/web.html)]
```alias
let WConversiClient = window['w-conversi-client']
let wo = new WConversiClient({
    url: 'http://127.0.0.1:8080',
    getToken: function() {
        return 'demo-token'
    },
})
wo.on('serverPush', function(data, ctx) {
    console.log('client web: serverPush', ctx.mode, data)
})
wo.execute('add', { p1: 1, p2: 2 })
    .then(function(r) {
        console.log('client web: add=', r) //3
    })
    .catch(function(err) {
        console.log('client web: failed', err)
    })
```

## 用法

伺服端與Node.js用戶端寫在同一支程式(以系統配發之埠啟動, 埠由`funLog`之`'listening'`取得).Node.js用戶端請匯入`src`版:`dist`之用戶端為瀏覽器版.

```alias
import WConversiServer from 'w-conversi/src/WConversiServer.mjs'
import WConversiClient from 'w-conversi/src/WConversiClient.mjs'

//伺服端
let port = null
let wos = new WConversiServer({
    port: 0,
    funLog: (label, safe) => {
        if (label === 'listening') {
            port = safe.port
        }
    },
})
wos.on('execute', (func, input, pm) => {
    if (func === 'add') {
        pm.resolve(input.p1 + input.p2)
    }
    else {
        pm.reject('unknown func')
    }
})
await wos.ready

//用戶端
let woc = new WConversiClient({ url: `http://127.0.0.1:${port}` })
let r = await woc.execute('add', { p1: 1, p2: 2 })
console.log(r)
// => 3

await woc.close()
await wos.stop()
```

### 身分驗證責任
本套件不驗證token,只於各關卡呼叫使用方注入之函數;未注入時之預設為放行或無身分.使用方須自行完整驗證——`verifyConn`驗連線與每則請求之token(含本系統使用者存在、啟用、部署方授權),於握手(`apiType:'connect'`)與每則請求(`'execute'`、`'push'`)各呼叫一次,回傳(或resolve)嚴格等於`true`才放行,其他值、拋錯或reject一律拒絕(`'permission denied'`),token撤銷於下一則請求即生效;本套件不提供依token反查執行身分之關卡與表操作授權.處理函數之`ctx`不含token(`execute`為`{ clientId, address }`、`clientPush`為`{ clientId, mode }`),需依身分授權之函數,由使用方於請求之`input`內帶應用層token,於`execute`、`clientPush`之處理函數內自行反查並同等完整驗證(不可只解碼或只查id),含函數層級之角色或成員檢查.
- 診斷細節(`funLog`、`logDetail`)以該請求之token(`tokenType`之後至少4字元者)為秘密遮罩;`pm.reject`之值亦同.

### 失敗通道
- 用戶端`execute`、`push`:成功resolve任何值(含`0`、`false`、`''`、`null`);失敗reject固定詞彙`'disconnected'`、`'disconnected by server'`、`'timeout'`、`'permission denied'`、`'message too large'`、`'too many pending'`、`'server busy'`、`'partial expired'`、`'no handler'`、`'handler error'`、`'protocol error'`、`'protocol version mismatch'`、`'getToken failed'`、`'invalid …: …'`(參數無效),或伺服器`pm.reject`之值(遮罩後);以`{ signal }`中止者reject該`signal.reason`.
- 斷線:當下尚未落定之`execute`、`push`一律reject `'disconnected'`(傳輸中斷與伺服器主動斷線同;不於重連後補送).傳輸中斷時用戶端自動重連;伺服器主動斷線(`stop()`、協定違規累計3次)時用戶端另發`error('disconnected by server')`且不再自動重連,其後之呼叫reject `'disconnected by server'`(須另建用戶端).
- 用戶端`push`成功resolve `undefined`;伺服器之`clientPush`不自動轉送其他用戶端(需轉送者於處理函數內呼叫`pushAll`或`pushTo`).
- 用戶端握手前之`getToken`拋錯或reject:發`error('getToken failed')`並關閉用戶端(不以空token握手),其後之呼叫reject `'getToken failed'`;每則請求前之`getToken`失敗則該則reject `'getToken failed'`並發`error('getToken failed')`,用戶端不關閉.
- 用戶端`connOpen`於連線建立時發出(早於hello協商);呼叫於hello完成後才送出.
- 伺服端`error`事件與用戶端`error`事件:只發固定詞彙字串(與他套件以物件為`error`引數者不同,共用監聽者時須分辨);細節經`funLog`(wsemi getDiag,遮罩憑證).
- `pushAll`先檢查資料可否序列化,0連線時亦reject `'invalid output: must be serializable'`;可序列化而0連線時resolve `{ total: 0, ok: 0, failed: 0 }`.
- `onTrace`:觀察事件(凍結物件,不含資料值),供測試同步與監看.

### 上限與資源
- 收端之片數上限為`ceil(maxMessageBytes / min(chunkBytes, 16384))`(16384為協定之最小片長`MIN_CHUNK_BYTES`),使片長較小之一端送出之合法訊息不被判過大;單片訊息即收即交,不受組裝中之訊息數與位元組上限約束(仍受`maxMessageBytes`約束).
- 已拒收(`too many pending`、`server busy`等)訊息之後續片,片數與原片相同且`seq < total`者回原碼且不計違規(每id至多16片);其餘照常檢查.
- 伺服器`maxInflightPerConn`計入處理中之請求與驗證中之推送,至處理函數之`pm`落定才釋放:請求被取消(逾時、`signal`)後,處理函數未落定前仍占名額,以限制同時執行之處理函數數.

### 值之往返
序列化為wsemi obj2u8arr(2026-12-08實測):`0`、`false`、`''`、`null`、`{}`、`[]`與`Uint8Array`(直接、為物件屬性值或陣列元素)原樣往返;值為`undefined`之鍵消失;`NaN`、`±Infinity`成`null`;`-0`成`0`;`Date`成ISO字串;`Error`成`'Error: 訊息'`;`BigInt`與循環參照為`'invalid input: must be serializable'`.

### 傳輸實測(2026-12-08, Node 24, 本機迴環;單位MiB/s)
- `opt.window`(同時未ack之片數):RTT≈0時對吞吐不敏感(20MiB,各窗口3次取中位數:window 1為159.6、4為133.3、16為185.9);以延遲代理模擬RTT≈40ms(8MiB、chunk 512KiB,各窗口1次)時隨窗口上升(window 1為7.3、2為13.8、4為25.3、8為41.8、16為50.5).
- 長輪詢之單一POST上限為`maxHttpBufferSize = ceil(chunkBytes/3)×4 + 65536`(chunk 512KiB為764588位元組),實測最大POST為699158位元組(餘裕65430位元組).

## Breaking changes

本版起協定 2,與先前各版不互通(版本號維持1.0.94;1.x之用戶端連本版伺服器會被忽略,本版用戶端連1.x伺服器於`ackTimeoutMs`內未收到hello即發`error('protocol version mismatch')`並關閉).

| 先前各版(1.x) | 本版(協定2) |
|---|---|
| server `execute(func, input, callback, sendData)` | `execute(func, input, pm, ctx)`;多次回傳改用 `wo.pushTo(ctx.clientId, …)` |
| server `broadcast(data, cbProgress)` 無回傳 | `pushAll(data, cbProgress)` → Promise;另有 `pushTo` |
| server 建構即發 `open` | 移除;以 `ready`(Promise\<boolean\>)判斷;新增 `stop()` |
| server 事件 `clientChange`、`broadcast`、`deliver`、`error({msg,err})` | `connChange`(副本)、`clientPush(data, ctx)`、`error(msg)` 固定詞彙 |
| client `execute()` 只 resolve、輸出假值不落定 | resolve 任何值;失敗 reject;`{ signal }`、`opt.timeout` |
| client `broadcast()`/`deliver()` 無回傳 | `push(data, cbProgress, { mode, signal })` → Promise |
| client 事件 `open`、`openOnce`、`close`、`reconn`(不觸發)、`broadcast`、`deliver` | `connOpen`、`connClose`、`connReconnect`、`serverPush`(`openOnce` 移除) |
| `cbProgress(數字百分比)` | `cbProgress({ prog, p, m })` |
| `opt.strSplitLength`、client `opt.token`(未送出) | 移除(給了即同步拋錯,指向 `chunkBytes`、`getToken`);握手與每請求帶 `authorization`、server `verifyConn` |
| client `opt.ioSettings` 整份轉傳且被改寫 | 白名單、複製 |
| 自建伺服器之 `/web.html`、`/dist/*` 路由、`@hapi/inert`、`console.log`、Hapi `routes.cors:true` | 移除;`@hapi/inert` 改為 devDependency 只供 `srv.mjs` 示範;CORS 改設於 engine.io(未給 `corsOrigins` 不設);啟動訊息經 `funLog` |
| 自建伺服器綁定全部介面 | `opt.host`,預設 `'127.0.0.1'` |
| socket.io 提供 `/socket.io/socket.io.js` | 不提供(`serveClient:false`) |
| 字串封包 `pkid\|pki\|pkn\|str`(`message` 事件) | 協定 2(`wcv:*` 具名事件＋二進位片＋ack),與先前各版不互通 |

### Upgrade Notes
- 自建伺服器預設只綁定`127.0.0.1`(只接受本機連線);需對外服務者明給 `host: '0.0.0.0'`.
- 與傳輸無關之核心另由`w-conversi/src/WConversiCore.mjs`匯出(`encodeEnvelope`、`decodeEnvelope`、`createAssembler`、`sendChunks`、`PROTOCOL_VERSION`、`MIN_CHUNK_BYTES`、`ACK_CODES`等),不引用socket.io與hapi.
- `opt.serverHapi`給了而非Hapi伺服器即同步拋錯;Hapi伺服器之`listener`須為`http.Server`或`https.Server`(以`http2`為listener者不支援).
- 前後端須同時升級;混用時之行為見上段.

### 入口不再有 default 匯出
`w-conversi/src/WConversiCore.mjs`只有具名匯出;以原始碼路徑取用整組者改`import * as WConversiCore from 'w-conversi/src/WConversiCore.mjs'`.`WConversiServer`、`WConversiClient`之入口不變.

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-conversi/WConversiServer.html).
