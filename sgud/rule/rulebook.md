# 規則帳本

本檔為套件設計與開發階段之規則帳本(藍圖),為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.當前已做到哪些記於`sgud/state/state.md`.過長時依類型拆為`rulebook_<類型>.md`,本檔只留索引.

> 建立:2026-12-08(協定 2 改版).盤點指令一律於套件根執行(`git grep` 之範圍天然與 `.gitignore` 一致);行號隨改動漂移,以函數名與盤點指令重查為準.

## R1 片段驗證(單一擁有者:`src/WConversiCore.mjs` 之 `createAssembler`)

- **規則**:兩端收到之每一片(`wcv:c`,meta `{id,seq,total}`＋一個二進位附件)只經 `createAssembler().open(connKey).push(meta, payload)` 判定,回 `{ ok, code, violation }`;伺服器與用戶端不得各自另寫檢查.
  - `meta` 須為純物件;`id` 符合 `RE_ID`(1～64 個英數字、`_`、`-`);`seq`、`total` 為安全整數,`0 ≤ seq < total`,`total ≤ maxChunks(maxMessageBytes, min(chunkBytes, MIN_CHUNK_BYTES))`(超過為 `message too large`;`MIN_CHUNK_BYTES`＝16384 為協定之最小片長,使片長較小之送端之合法訊息不被判過大,修正輪 2026-12-08 補);同一 `id` 之 `total` 前後一致;首片 `seq` 須為 0,其後依序遞增(重複、亂序、缺片皆 `protocol error`).
  - 酬載為非空二進位且 `≤ chunkBytes`;組完之位元組總數 `≤ maxMessageBytes`;組完須能 `decodeEnvelope` 為合法封套.
  - 組裝狀態以每連線之 `Map` 存放(`id` 為 `__proto__`、`constructor` 等亦不寫入任何原型);斷線(`clear`)即清空;未組完者 TTL(`partialTtlMs`)到期即丟棄並記為已拒收.
  - 預算:每連線組裝中訊息數(`maxPendingPerConn`)、每連線位元組(`maxPendingBytesPerConn`)、全部連線位元組(`maxPendingBytesTotal`);超量回 `too many pending`/`server busy`,**不計違規**.**只約束多片訊息**:單片(`total === 1`)即收即交、不入 `Map`,不受此三項約束(仍受 `maxMessageBytes`).
  - **已拒收之後續片**:同一 `id` 被拒收後,其後之片**須 `total` 與被拒時相同且 `seq < total`** 才回同一拒收碼且不計違規(最多 `REFUSED_FOLLOW`＝16 片,＝`window` 上限);`total` 不同、`seq ≥ total` 或 `total` 非數字者照常檢查(計違規);每連線記住最近 `REFUSED_KEEP`(64)個已拒收 `id`.理由:送端視窗內已送出之後續片不可再被算成違規,但不得成為逃過違規計數之通道.
  - 送端(`sendChunks`)結束(全 ack、拒收、逾時、取消)時放下切片之參照,傳輸層仍持有之 ack 回呼不再持有訊息位元組.
- **盤點**:`git grep -n "createAssembler(" -- src` → 站點全集:`WConversiServer.mjs`(每連線 open)、`WConversiClient.mjs`(單一連線 open);`git grep -n "return reject(\|return { ok: false" -- src/WConversiCore.mjs` → 拒收點全集(皆在 `push` 內).
- **判準**:已套=該端收片之唯一入口為 `push`;未套=任何端在 `push` 之外讀 meta 數值或自建暫存;刻意不套=無.
- **測試**:`test/unit-assembler.test.mjs`(假時鐘;向量 `test/tools/chunkVectors.mjs`)、`test/api-protocol-malformed.test.mjs`(經真 socket)、`test/api-large.test.mjs`(邊界與多片並行超量).

## R2 封包守門(單一擁有者:`src/packetGuard.mjs`)

- **規則**:engine.io 之 `'packet'` 事件(早於 socket.io 解碼)逐包以 `checkPacket` 判定;二進位事件之附件數須恰為 1 且事件名須為 `wcv:c`;`BINARY_ACK` 與非預設 namespace 一律拒;不合者(及同一連線首個不合包之後之全部包)把 `packet.type` 改為非 engine.io 型別(`wcv-dropped`),使其不被分派至 socket.io(engine.io 於 `'packet'` 之後才依型別分派,改型別即丟棄),並於首個不合包發 `error('protocol error')` 且 `close(true)`(不緩衝附件).
- **盤點**:`git grep -n "checkPacket" -- src` → 站點:`WConversiServer.mjs`(每個 engine 連線)、`WConversiClient.mjs`(engine 建立時).
- **判準**:已套=兩端皆掛;未套=任一端未掛.
- **測試**:`test/unit-guard.test.mjs`(`checkPacket` 逐類標頭:非 message、BINARY_ACK、附件數與其位數上限 23、命名空間、事件名、讀取拋錯)、`test/api-protocol-malformed.test.mjs`「封包守門: …」5 案、「客戶端收不合守門之二進位封包」.

## R3 失敗通道(固定詞彙)

- **規則**:用戶端 `execute`/`push` 成功 resolve 任何值(含假值),失敗 reject 固定詞彙(`ACK_CODES` 與 `'disconnected'`、`'disconnected by server'`、`'timeout'`、`'protocol version mismatch'`、`'getToken failed'`、`'invalid …: …'`)或伺服器 `pm.reject` 之值(以 `maskDiagErr` 遮罩,含請求之 authorization token);以 `signal` 中止者 reject `signal.reason`.兩端 `error` 事件只發固定詞彙字串,細節只經 `funLog`(wsemi `getDiag`).每個 Promise 恰落定一次;`pm` 多次落定只取第一次.
- **斷線之落定碼**:

  | 情形 | 當下尚未落定之呼叫 | 用戶端 `error` | 其後之新呼叫 |
  |---|---|---|---|
  | 傳輸中斷(自動重連) | `'disconnected'` | — | 排隊至重連後送出 |
  | 伺服器主動斷線(`stop()`、協定違規;不自動重連) | `'disconnected'`(含等待 hello 者) | `'disconnected by server'` | `'disconnected by server'` |
  | 用戶端 `close()`、停用重連而無法連線 | `'disconnected'` | `close()` 不發;無法連線發 `'disconnected'` | `'disconnected'` |

  - 站點(`src/WConversiClient.mjs`):`ioc.on('disconnect')` 之兩分支(`'io server disconnect'` 分支以 `rejectAll('disconnected')` 落定、`closedCode = 'disconnected by server'`);送出前之 `!ioc.connected`;`connect_error` 不可重連與 `reconnect_failed`;`wo.close`.`'disconnected by server'` 只許出現於 `closedCode` 之指定與 `emitError`.
  - 盤點:`git grep -n "disconnected" -- src/WConversiClient.mjs`.
  - 已知:否定 `ack` 與伺服器之斷線封包同批到達時,斷線處理先於 `ack` 代碼之非同步落定,該呼叫得 `'disconnected'` 而非 `ack` 之代碼.
- **盤點**:`git grep -n "emitError(" -- src`(error 事件之全部發送點);`git grep -n "settle(false\|rejectAll(" -- src/WConversiClient.mjs`(用戶端失敗落定點);`git grep -n "reject('" -- src`.
- **判準**:已套=發送值為字串常值或 `ACK_CODES` 之成員;未套=把 `Error` 物件、原始例外訊息或使用者資料放進 `error` 事件或 reject 值.
- **測試**:`test/api-failure.test.mjs`、`test/api-falsy.test.mjs`、`test/api-diag.test.mjs`、`test/api-connection.test.mjs`(落定碼三案:`stop()`、hello 前主動斷線、協定違規斷線)、`test/api-lifecycle.test.mjs`(`close()`)、`test/api-edge.test.mjs`(停用重連).

## R4 生命週期與資源釋放

- **規則**:伺服器 `ready` 恆 resolve 布林(埠被占 → `false`＋`error`,不 reject);`stop()` 順序固定:標記停止 → 取消處理中之請求 → `io.disconnectSockets(false)` → 等各 engine 連線關閉(至多 `STOP_DRAIN_MS`)→ `io.engine.close()` → 自建者停 Hapi、`serverHapi` 者只卸載本套件之 listener 並解除掛載標記;`stop()` 可重入、恆 resolve.用戶端 `close()` 後一切呼叫 reject `'disconnected'`,不殘留計時器與監聽.斷線時清除本套件放入 `sendBuffer` 之 `wcv:*` 封包(重連後不補送).
- **盤點**:`git grep -n "setTimeout(\|setInterval(" -- src`(每個計時器須有對應之 clear);`git grep -n "\.on('" -- src`(每個監聽須於 stop/close 時移除或隨物件釋放).
- **判準**:已套=每個計時器有 clear 路徑;測試收尾之殘留檢查(`test/tools/harness.mjs` 之 `createTracker().end`:埠釋放、行程監聽數回基準、無新計時器)全綠.
- **測試**:`test/api-lifecycle.test.mjs`、`test/api-connection.test.mjs`,以及每個 api 測試檔之 `afterEach`.
- **已知上游行為**:engine.io 輪詢傳輸於伺服器主動關閉且無待回應之 GET 時,留下內部 30 秒之 `closeTimeout` 計時器(不可設定);`stop()` 以 `engine.close()`(discard)避開;測試收尾先等伺服器看到客戶端斷線再 `stop()`.

## R5 socket.io v4 傳輸語意

- **規則**:`serveClient: false`;`maxHttpBufferSize = ceil(chunkBytes/3)×4 + 65536`(涵蓋輪詢之 base64 放大);事件名一律 `wcv:` 前綴(`wcv:hello`、`wcv:c`、`wcv:err`),不監聽 socket.io 保留名;hello 未到前之呼叫排隊,`ackTimeoutMs` 內未收到 hello(如連到 1.x 伺服器)即 `protocol version mismatch` 並關閉;hello 之 `v` 不符同.
- **盤點**:`git grep -n "'wcv:" -- src`;`git grep -n "serveClient\|maxHttpBufferSize" -- src`.
- **測試**:`test/api-connection.test.mjs`(hello 排隊、版本不符、無 hello 之伺服器、偽造事件)、`test/api-large.test.mjs`(輪詢大訊息)、`test/api-cors.test.mjs`(`/socket.io/socket.io.js` 不提供).

## R6 CORS

- **規則**:`corsOrigins` 只設於 engine.io(握手與輪詢);未給不設;`['*']` 全部;網域陣列或單一字串只回列出者;`false`、`''`、`[]` 停用且不發 error;其他無效值停用並發一則 `error`;給 `serverHapi` 時同樣作用於本套件之 engine.io.存取控制只由 `verifyConn` 負責.
- **盤點**:`git grep -n "parseCors\|cors" -- src/WConversiServer.mjs`.
- **測試**:`test/api-cors.test.mjs`.

## R7 身分

- **規則**:用戶端於每次(重)連線之握手與每則請求前呼叫 `getToken`,送 `` `${tokenType} ${token}` ``;伺服器於握手(`apiType:'connect'`)與每則請求(`'execute'`、`'push'`)呼叫 `verifyConn({ apiType, authorization, query, headers, address })`,嚴格 `=== true` 才放行,其他值、拋錯、reject 一律 `permission denied`;未給放行;給非函數全拒並發一則 `error`.JSDoc 與 README 載〈使用者身分驗證原則〉第三節框架標準文字.
- **盤點**:`git grep -n "verifyConn" -- src`;`git grep -n "getToken()" -- src`.
- **測試**:`test/api-auth.test.mjs`.

## R8 opt 讀取與診斷

- **規則**:兩端以 wsemi `getOptReader` 逐鍵讀取,不改寫使用者之 opt;無效值取預設,`debug: true` 時警告(不含值);已移除之鍵(`strSplitLength`、用戶端 `token`)同步拋錯並指向新鍵;`serverHapi` 給錯同步拋錯(單一判定 `isHapiServer`:`listener` 為 `http.Server` 或 `https.Server`,且 `route`、`ext`、`register`、`start`、`stop` 皆為函數;只具 `listener`＋`route` 之他物件不算;拋錯先於任何副作用);伺服器之 opt 非純物件同步拋錯(用戶端取預設);`ioSettings` 只取白名單並複製,計時鍵(`timeout`、`reconnectionDelay`、`reconnectionDelayMax`)須為 0～2147483647 之毫秒數,否則略過並警告.**讀取拋錯(getter 拋錯,讀取器狀態 `unreadable`)為「給了而無效」**,須先於「值為 undefined 即未給」判斷(如 `corsOrigins`).診斷一律經 `getDiag`(有 `funLog` 只交給它,否則 console 且細節經遮罩);**請求之 token(`authSecrets`:`tokenType` 之後至少 4 字元者)為秘密**:伺服器之 `verifyConn` 拋錯、`execute`/`clientPush` 處理函數拋錯之細節以 `diag.with` 遮罩,用戶端以最近一次取得之 token 為 getDiag 之 `secrets`;`onTrace` 交凍結物件、不含資料值、回呼拋錯不影響本體.
- **盤點**:`git grep -n "rd(\|rd\.read(\|rd\.status(\|rd\.strict" -- src`;`git grep -n "console\." -- src`(應為 0;console 只經 getDiag);`git grep -n "diag(\|diagAuth(" -- src`(含使用者拋錯細節且有請求 token 之站點須為 `diagAuth`:`verifyConn threw`、execute 之 `listener threw`、`clientPush` 之 `emitSafeD`).
- **測試**:`test/api-opt.test.mjs`、`test/api-diag.test.mjs`(含裸權杖二案)、`test/api-lifecycle.test.mjs`(parseOpt)、`test/api-edge.test.mjs`(corsOrigins getter、ioSettings 計時鍵).

## R9 Core 之獨立性(使用者裁示 2026-12-08)

- **規則**:`src/WConversiCore.mjs` 不得引用 socket.io、hapi 或本套件其他模組;計時器由呼叫端注入;對外入口 `w-conversi/src/WConversiCore.mjs`.
- **盤點**:`git grep -n "^import" -- src/WConversiCore.mjs` → 只允許 `wsemi/src/*`.
- **測試**:`test/unit-assembler.test.mjs`(以假時鐘驅動).

## R10 伺服器在途上限與回覆(單一擁有者:`src/WConversiServer.mjs` 之每連線狀態 `st`)

- **規則**:`maxInflightPerConn` 計入處理中之 `execute`(至 `pm` 落定)與驗證中之 `push`(至 `verifyConn` 完成);超過回 `too many pending` 並 trace `over-budget {scope:'inflight'}`;同一連線重複之在途 id 為 `protocol error`(計違規).請求被取消後仍占名額至 `pm` 落定(刻意:限制同時執行之處理函數數).回覆之送出握柄存於 `st.replies`,收到該 id 之 `cancel` 即停止送出(trace `reply-dropped`);驗證中之 `push` 被取消者驗證完成後只回 ack 不交 `clientPush`.收片封套之 `id` 須等於片之 `meta.id`(`cancel` 除外).
- **盤點**:`git grep -n "maxInflightPerConn\|st.inflight\|st.replies" -- src/WConversiServer.mjs`.
- **測試**:`test/api-edge.test.mjs`(在途上限、push 驗證中取消)、`test/api-failure.test.mjs`(取消、逾時).

## R11 監聽者派發(單一擁有者:`src/listeners.mjs`)

- **規則**:兩端對使用者監聽者之呼叫一律經 `getListenerEntries` 取當下之全部監聽者(保留 `once`、`context`),再逐一以 `callListenerEntry` 呼叫並各自隔離(一個拋錯不影響其他;回傳 thenable 之 rejection 標記已處理);`once` 者呼叫前先移除;`this` 為註冊時之 context(預設為 wo).不得直接 `listeners()` 後自呼(會失去 `once` 與 `this`).
- **盤點**:`git grep -n "getListenerEntries\|callListenerEntry\|\.listeners(" -- src` → 站點:兩端之 `emitSafe`/`emitSafeD`、伺服器之 `dispatchExecute`;`.listeners(` 應為 0(`listeners.mjs` 之退路除外).
- **判準**:已套=所有使用者事件經此二函數;未套=任何以 `emit` 或 `listeners()` 直接呼叫使用者監聽者之處.
- **測試**:`test/unit-guard.test.mjs`(內部結構之單一與陣列形、前綴、退回 `listeners()`、once 於呼叫前移除、Promise 之 reject 被吞)、`test/api-edge.test.mjs`(`once` 與 `this`,經真 socket).

## R12 建置入口之匯出(`src/WConversiServer.mjs`、`src/WConversiClient.mjs`、`src/WConversiCore.mjs`)

- **規則**:`toolg/gDistRollup.mjs` 以 `src/W*.mjs` 各為一個建置入口,每個入口之匯出只用一種形式(對應 w-package-tools R29:`umd`／`iife`／`cjs`／`amd` 之入口同時有 default 與具名匯出即建置失敗).兩個建構子入口模組**只有 `default` 匯出**,供測試之 `parseOpt` 掛為預設匯出之靜態屬性;理由:入口另有具名匯出時,UMD 之 `module.exports`(瀏覽器為全域值)是 `{ default, … }` 物件而非建構子,`package.json` 之 `main` 與瀏覽器用法 `new window['w-conversi-client'](…)` 即拋錯;測試以 `src/` 引用故不會發現.函數組入口 `WConversiCore.mjs` **只有具名匯出、無 `default`**(不另組聚合物件;整組以 `import * as` 取用).
- **盤點**:`git grep -n "^export" -- src/WConversiServer.mjs src/WConversiClient.mjs` → 各恰一行 `export default`;`git grep -n "export default" -- src/WConversiCore.mjs` → 0 筆.
- **測試**:`test/unit-entry.test.mjs`、`test/unit-assembler.test.mjs`(整組之成員恰為具名匯出).

## 破壞性變更紀錄

- 2026-12-08:協定 2(與先前各版不互通),版本號維持 1.0.94;對照表見 README〈Breaking changes〉.
