# 累積經驗

本檔為執行工作時特有之累積經驗,留給後續之嘗試、執行與判斷,由agent自行編列、擴充與維護.過長時抽出舊者為`experience_<年月日>.md`,並於本檔註明何時抽出.

## 2026-12-08 協定 2 實作

- **engine.io 輪詢之 30 秒計時器**:伺服器主動關閉一個輪詢傳輸之客戶端、且當下沒有待回應之 GET 時,engine.io `polling.js` 之 `doClose` 設一個 30 秒之 `closeTimeout`(不可設定).觸發者包括 socket.io `Client.ondecoded` 收到已移除 namespace 之封包而關閉連線——兩端之 DISCONNECT 封包交錯即會發生.`Server.close()` 走 `socket.close(true)`(discard)不留計時器.處置:`stop()` 最後一律 `io.engine.close()`;測試收尾先等伺服器之 `connChange` 歸零再 `stop()`.殘留計時器以 `async_hooks` 記建立處(`Error.stackTraceLimit` 調大)才找得到.
- **stop 之 disconnect 封包會遺失**:用 `io.disconnectSockets(true)` 後立即關閉時,DISCONNECT 封包排在大型推送之後而送不出,用戶端看到 `transport close` 而重連到已停之伺服器.改為 `disconnectSockets(false)`＋等各連線關閉(上限 2 秒)＋`engine.close()`.
- **拒收後之連鎖違規**:送端以視窗送出多片,伺服器拒收首片(如 `too many pending`)後,已在途之後續片原被當成「新 id 之 seq 非 0」而各計一次違規,3 次即斷線——超量拒收本應不計違規.Core 以每連線之「已拒收 id」表處置(後續最多 16 片回同碼、不計違規).此缺陷只在「多則多片同時送出＋小 `maxPendingPerConn`」時出現,單則測試測不到.
- **obj2u8arr 之大小非線性**:其標頭含長度字串,位數跨界時總位元組數跳動;測試要「恰在 `maxMessageBytes`±1」時以迭代逼近求輸入長度,不以公式反推.
- **pm.reject 之遮罩**:以 `'Bearer '`(token 為空)整串當秘密遮罩時,所有含 `Bearer ` 之字樣都被遮;只把空白後之 token 部分(長度 ≥ 4)列為秘密.
- **socket.io-client 之保留事件**:`connect_error` 為保留名,伺服器端 `emit` 即拋錯;偽造事件之測試不可用它.伺服器送 `io server disconnect` 後,Manager 會自行關閉 engine,不再重連.
- **eslint 8.37 需 `--ext .mjs`**:未加時目錄參數下之 `.mjs` 不被檢查而顯示 0 錯誤.
- **測試同步**:等事件(`waitEvent`)、等 `onTrace`(`createTraceBox().wait`)、等 `connChange`(`waitConns`);不以固定毫秒等待.需要「讓某計時器先到期」之案(閒置逾時)以設定值造出時間差(刺激),仍以事件判定結果.

## 2026-12-08 修正輪(外審 B、C 之指認)

- **engine.io 之 `'packet'` 早於型別分派**:engine.io 之 `Socket.onPacket`(伺服端)與 engine.io-client 之 `_onPacket` 先 `emit('packet')` 再 `switch (packet.type)` 分派;守門只呼叫 `close()` 不足以阻止**同一批**已解出之封包被分派.守門於監聽內把 `packet.type` 改為非 engine.io 型別(`'wcv-dropped'`),`switch` 即無對應分支而丟棄;同一連線首個不合包之後之全部包亦同改.
- **ack 回呼之閉包持有訊息位元組**:socket.io 之 ack 回呼在對端未回 ack 時由傳輸層持有至斷線;回呼閉包若引用切片陣列,逾時/取消後之訊息位元組仍不可回收.送端結束時把切片參照設為 `null`;測試以 `v8.setFlagsFromString('--expose-gc')`＋`vm.runInNewContext('gc')`＋`WeakRef` 驗證(gc 三次、其間 `setImmediate`).
- **eventemitter3 之 `once` 與 `this`**:wsemi `evem` 即 eventemitter3;`listeners(name)` 只回函數(失去 `once` 與 context),自行逐一呼叫時 `once` 監聽者不被移除、`this` 錯.改讀 `ee._events[prefix+name]`(物件或陣列,元素 `{fn, context, once}`;`EventEmitter.prefixed` 決定前綴),`once` 者以 `removeListener(name, fn, undefined, true)` 只移除 once 版本後再呼叫(`src/listeners.mjs`).
- **getOptReader 之拋錯狀態**:getter 拋錯時 `rd.read` 回 `undefined`、`rd.status` 回 `'unreadable'`;判斷順序若先判 `v === undefined` 即把「給了而無效」當成未給.讀 `unreadable` 一律先判.
- **片數上限與對端片長**:收端若以自己之 `chunkBytes` 算片數上限,片長較小之對端(如用戶端 16KiB、伺服器 64KiB 而 `maxMessageBytes`＝64KiB)之合法訊息被判 `message too large`;片數上限改以協定最小片長 16384 計.
- **先紅後綠之取證與 afterEach 守門**:同檔一案之 afterEach(殘留計時器)失敗,mocha 即中止該檔其餘案;紅證據須以 `--grep`(或 `--invert`)逐案取.修正已先寫入者,以鏡像(複製 src/test 至暫存夾、逐項還原一處修正)跑單案取紅,不改工作樹.
- **機械變異(mutcheck)之時間成本**:api 測試之變異常使某案懸置(伺服器不關、ack 不回),每案要等 `--test-timeout` 且 mocha 收尾亦可能卡住,單一變異即逾工具之時限(實測 120 秒)而記為 timeout.處置:對被變異之模組先寫純單元測試(Core、`checkPacket`、`listeners`),以 `--test-files` 把單元檔列在最前並加 `--bail`(序列執行、首紅即停),多數變異於數秒內判殺;只有真正存活者才付全套之時間.`wsemi` 之 `obj2u8arr`、`u8arr2obj` 不拋錯(錯誤以 `state:'error'` 回傳、亂碼解為 `{}`),Core 包住它們之 `catch` 不可達,其變異為等價.
- **mutcheck 之 `--test-files` 須涵蓋被變異之全部功能**:伺服器與用戶端之抽樣變異以 9 個 `api-` 檔跑,漏選 `api-cors`,`parseCors` 之 2 項變異看似存活,重跑納入即判殺.選檔前先以 Grep 列出測試目錄中觸及各被變異檔之功能(如 `corsOrigins`、進度、診斷標籤)者,不憑檔名挑.
- **自建 Hapi 之 `stop` 失敗之造法**:`Object.getPrototypeOf(Hapi.server({ port: 0 })).stop` 暫換為拋錯之函數(記下 `this`),測後還原並以原 `stop` 關閉該實例釋放埠;同一模組實例,故套件內部建立之伺服器亦受影響.用於驗「stop 恆 resolve、失敗發 `error('stop failed')`」.
- **進度回呼「依 ack 計」之鑑別**:片數 ≤ 100 時 `floor(已確認/總數×100)` 逐片相異,「丟棄相同值」之寫法測不出;須以片數 > 100 之訊息驗「每片各回報一次、prog 可重複」.
- **obj2u8arr 之陣列內 Uint8Array**:實測(wsemi 1.9.107)陣列元素之 `Uint8Array` 亦原樣還原;先前「不還原」之記載為未實測之推論,已更正(README、Core 註解、回饋檔).

## 2026-12-08 收尾修正輪(落定碼、serverHapi、重連權杖)

- **建置入口不可有具名匯出**:`src/W*.mjs` 各為 rollup 之一個入口;`export { parseOpt }` 加 `export default` 使 UMD 之 `module.exports` 變成 `{ default, parseOpt }`,`require` 與瀏覽器全域值皆非建構子.測試以 `src/` 引用而全綠,只有實際建置才看得到(rollup 只印警告).改動入口之匯出後,以 `toolg/gDistRollup.mjs` 同一組選項建置到暫存夾並 `require` 驗型別(不動 `dist/`).
- **毀 TCP 模擬傳輸中斷之前提**:用戶端剛 `connOpen` 時仍在輪詢傳輸(websocket 升級中),此時毀掉伺服器端之 TCP,用戶端可能數秒內完全不察覺(實測 3 秒無 `connClose`).要確定性地造傳輸中斷,用 `ioSettings: { transports: ['websocket'] }`;或先完成一次往返(收到 `ack`)再毀(實測 40/40 偵測到).
- **`connReconnect` 早於新握手**:Manager 之 `reconnect` 於傳輸重開即發,其後才呼叫 `auth`(取權杖)送 CONNECT;要斷言重連之握手內容,等下一個 `connOpen`.
- **`disconnect(true)` 之測試用 websocket**:伺服器以 `socket.disconnect(true)` 收場而用戶端仍在輪詢時,engine.io 留下 30 秒之 `closeTimeout`,收尾之殘留計時器守門偶發轉紅.
- **否定 ack 與斷線同批到達**:同一批到達時 socket.io 同步依序處理,`sendChunks` 之拒收碼經 Promise 非同步落定,斷線處理先落定該呼叫;測試不可斷言此時之代碼為 `ack` 之代碼.
