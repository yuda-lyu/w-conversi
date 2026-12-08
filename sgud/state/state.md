# w-conversi 狀態

> 現況(2026-12-08,協定 2 實作與收尾修正完成、未提交、未發布;`package.json` 版本 1.0.94).藍圖見 `sgud/rule/rulebook.md`(R1～R12).

## 現況

| 功能 | 狀態 | 規則 | 測試 |
|---|---|---|---|
| Core:封套序列化、切片、組裝(每連線 Map、預算、TTL、已拒收後續片〔須片數相同且 `seq < total`〕、片數上限以 `MIN_CHUNK_BYTES` 計、單片不入組裝中)、視窗送出(ack 逾時後釋放位元組) | 完成 | R1、R9、R10 | `test/unit-assembler.test.mjs`、`api-edge` |
| 封包守門(engine.io `'packet'`;不合者改型別為 `wcv-dropped` 後關閉,不再分派) | 完成(兩端) | R2 | `test/unit-guard.test.mjs`、`api-protocol-malformed` |
| 監聽者派發(`src/listeners.mjs`:逐一隔離、保留 `once` 與 `this`) | 完成(兩端) | R11 | `test/unit-guard.test.mjs`、`api-edge` |
| 診斷之權杖遮罩(`authSecrets`:請求之 token 列為 getDiag 秘密) | 完成(兩端) | R8 | `test/api-diag.test.mjs` |
| server:自建 Hapi 或掛載 `serverHapi`、`ready`/`stop`、hello、`execute(func, input, pm, ctx)`、`clientPush`、`pushAll`/`pushTo`、`connChange`、`error` | 完成 | R3、R4、R5 | `test/api-lifecycle`、`api-failure`、`api-push`、`api-connection` |
| client:`execute`/`push`(Promise、`signal`、閒置逾時、cancel)、`close`、`connOpen`/`connClose`/`connReconnect`/`serverPush`/`error`、hello 排隊與版本檢查、sendBuffer 清除 | 完成 | R3、R4、R5 | `test/api-failure`、`api-connection`、`api-falsy`、`api-large` |
| 身分:`getToken`(握手＋每請求)、`verifyConn`(握手＋每請求) | 完成 | R7 | `test/api-auth.test.mjs` |
| CORS(engine.io)、`serveClient:false`、`host` 預設 `127.0.0.1` | 完成 | R5、R6 | `test/api-cors.test.mjs`、`api-lifecycle` |
| opt 讀取(getOptReader)、診斷(getDiag/maskDiagErr)、`onTrace` | 完成 | R8 | `test/api-opt.test.mjs`、`api-diag.test.mjs` |
| 斷線之落定碼(在途一律 `disconnected`;`disconnected by server` 只於 `error` 事件與伺服器主動斷線後之新呼叫) | 完成 | R3 | `test/api-connection.test.mjs`、`api-lifecycle`、`api-edge` |
| `serverHapi` 嚴格判定(`http`/`https` listener＋Hapi 方法) | 完成 | R8 | `test/api-lifecycle.test.mjs` |
| 建置入口匯出形式單一:Server／Client 只有 `default`(UMD 即建構子),Core 只有具名匯出(無 `default`) | 完成;建置到暫存夾驗過伺服端、用戶端與 Core 之 UMD(Core 於 2026-12-08 移除 `default`) | R12 | `test/unit-entry.test.mjs`、`unit-assembler` |
| README(定位、Breaking changes、Upgrade Notes、身分驗證責任、失敗通道、值之往返、傳輸實測)、JSDoc、`srv.mjs`/`scla.mjs`/`web.html` | 完成;readme-lint 通過;示範檔未實跑 | — | — |

測試:16 檔 245 案(含既有佔位 `test/all.test.mjs`);`npm test`(平行)全綠(2026-12-08,Core 移除 `default` 後);`--no-parallel` 之 244 案全綠為移除前之結果(同日收尾修正後).機械變異(mutcheck):實作輪抽樣 Core 200(候選 640)、封包守門與監聽者 20(候選 130)、伺服器與用戶端 20(候選 2370),存活者皆已補案或判等價,未抽之候選未跑;收尾修正輪針對本輪改動行(用戶端斷線落定碼、`isHapiServer`、兩端 `parseOpt` 靜態屬性)27 個全跑,殺 26、1 個等價(`isHapiServer` 之 `catch` 清空:呼叫端只認回傳恰為 `true`).

## 對外介面(協定 2)

- `WConversiServer(opt)`:`port`(預設 8080,0 為系統配發,實際埠經 `funLog('listening', {port, host})`)、`host`(預設 `'127.0.0.1'`)、`serverHapi`、`pathPolling`、`corsOrigins`、`verifyConn`、`chunkBytes`、`maxMessageBytes`、`maxPendingPerConn`、`maxPendingBytesPerConn`、`maxPendingBytesTotal`、`maxInflightPerConn`、`window`、`ackTimeoutMs`、`partialTtlMs`、`onTrace`、`funLog`、`logDetail`、`debug`;成員 `ready`、`stop()`、`pushAll()`、`pushTo()`;事件 `execute`、`clientPush`、`connChange`、`error`.
- `WConversiClient(opt)`:`url`、`pathPolling`、`getToken`、`tokenType`、`ioSettings`(白名單)、`chunkBytes`、`maxMessageBytes`、`maxPendingPerConn`、`maxPendingBytesPerConn`、`window`、`ackTimeoutMs`、`partialTtlMs`、`timeout`、`onTrace`、`funLog`、`logDetail`、`debug`;成員 `execute()`、`push()`、`close()`;事件 `connOpen`、`connClose`、`connReconnect`、`serverPush`、`error`.
- Core:`w-conversi/src/WConversiCore.mjs`.

## 已知限制與待辦

- 與先前各版(1.x,字串分包)不互通;版本號維持 1.0.94(使用者裁示),以 `^1.x` 依賴者會取得不互通之版本.
- `/socket.io/socket.io.js` 回 400(engine.io 對未知路徑之回應;不提供用戶端檔).
- 否定 `ack` 與伺服器斷線封包同批到達時,該呼叫得 `'disconnected'` 而非 `ack` 之代碼(見 R3).
- 伺服器 `maxInflightPerConn` 於請求取消後仍占名額至 `pm` 落定(刻意,README〈上限與資源〉已載).
- `pushAll` 先檢查可序列化再判 0 連線(刻意,README〈失敗通道〉已載).
- engine.io 輪詢之 30 秒內部計時器為上游行為(見經驗檔).
- 處理函數之 `ctx` 維持不含 token(README〈身分驗證責任〉已載;2026-12-08 裁示);握手前 `getToken` 失敗即關閉、封包守門掛 engine.io `'packet'`、`pathPolling:'/'` 拒收皆維持(同日裁示).
- polling 傳輸於 `stop` 時之關閉行為只以 websocket 驗.
- 未另立測試案者:`SocketIOClient` 同步拋錯(以合法 url 造不出).
- 「Core 之 Map 為空」只以「無殘留 TTL 計時器」間接驗證.
- `test/all.test.mjs` 為既有佔位測試(未刪).
- 姊妹 w-converws 有同一份 1.x 分片合併碼,另案.
