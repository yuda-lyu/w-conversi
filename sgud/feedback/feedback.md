# 回饋

任務結束時對自有套件、全域技能、全域設定之調整提案,一條一列(依全域設定〈任務結束時之要求回饋〉).

| 日期 | 對象 | 提案 | 依據 | 狀態 |
|---|---|---|---|---|
| 2026-12-08 | 自有套件 w-converws | 與本套件 1.x 共用同一份 `mergeSplitData`/`sendSplitData`:`seq`/`total` 為 `Infinity` 使行程結束、`id` 為 `__proto__`/`constructor` 寫入原型、模組層共用暫存、無上限無逾時,同類問題存在;建議另立項覆核,可評估改用本套件之 `src/WConversiCore.mjs` | 本套件 1.x 審計之重現(高1、中1、N12、N13);兩檔僅差一行註解 | 提案 |
| 2026-12-08 | 全域技能 dispatch-opencode／dispatch-codex(或共用之 dispatch-common) | 同一份審查提示詞派給不同家時,「讀檔方式」一節須依 kind 分開:Codex 要求明示可用唯讀查檔指令(rg),opencode 唯讀條目之 bash 為 ask,任何 shell 指令即被拒而結束工作階段;建議於 dispatch-common 加「跨家共用提示詞」之提醒 | 審計輪 C 鏈首派因共用附錄之「可用 rg」而 `errorType:'denied'` | 提案 |
| 2026-12-08 | 自有套件 w-converhp | 自建伺服器未指定 `host` 即綁全部介面;本套件已改為預設 `127.0.0.1`(使用者裁示),建議 w-converhp 同改以免家族分歧 | `@hapi/hapi` 未給 host 即綁全部介面 | 提案 |
| 2026-12-08 | 全域技能 role-coder-for-test | 測試以「事件監聽之 afterEach 守門」(殘留計時器、監聽者數)時,單一紅案之 afterEach 失敗會使 mocha 中止同檔其餘案(其後之案不跑、不計紅),先紅後綠之取證須逐案以 `--grep` 分開跑或對守門失敗只記錄、於 `after` 彙總;建議於 §10 先紅後綠補一句 | 本套件修正輪:新案之紅證據因同檔前一案之 afterEach 失敗而中止,須以 `--grep … --invert` 另跑 | 提案 |
| 2026-12-08 | 全域技能 role-handler-for-schedule-session | 以 `run_in_background` 起之背景任務,只終止其根行程(欲中途改跑之序列)時,harness 隨即結束該任務並終止其行程樹中之其餘行程(實測:根 node 被終止後,子行程 quiet-run 一併消失,孫行程 mutcheck 成孤兒繼續改寫原始碼、無人收尾).建議於〈背景指令〉補一句:要改序列須等當前步驟結束或停止整個任務並做還原(如 mutcheck `--restore`),不可只殺根行程 | 本套件修正輪:為縮小變異範圍只終止串接腳本之根行程,結果組鎖者被終止、變異行程成孤兒,須手動終止並以 `--restore` 還原、回收殘留鎖 | 提案 |
| 2026-12-08 | 全域技能 role-coder-for-validate | 「改為以讀取器(getOptReader 類)讀鍵」時,讀取拋錯之狀態(`unreadable`)須先於「值為 undefined 即未給」之判斷;讀取器把拋錯之值存為 undefined,判斷順序錯即把「給了而無效」靜默當成未給.建議列入漏做掃描〈設定來源軸〉之第三格(讀取即拋錯)之典型錯誤形狀 | 本套件 corsOrigins 之 getter 拋錯案:先判 `v === undefined` 而未發警告,外審指認後補案才紅 | 提案 |
| 2026-12-08 | 全域技能 role-coder-for-test | 機械變異只跑選定之測試檔(如 mutcheck `--test-files`)時,選檔須涵蓋被變異檔之全部功能;先以 Grep 列出測試目錄中觸及各功能(選項名、事件名、診斷標籤)之檔,不憑檔名挑.漏選之檔使已有測試判殺之變異看似存活,存活者先查是否漏選再補案.建議於 §10 變異判讀補一句 | 本套件修正輪:伺服器與用戶端之抽樣以 9 個 `api-` 檔跑,漏選 `api-cors`,`parseCors` 之 2 項變異看似存活,重跑納入即判殺 | 提案 |
| 2026-12-08 | 全域技能 role-coder-for-validate | 發布時自動建置 `dist/` 之套件,測試以 `src/` 引用而看不到建置產物之匯出形狀:建置入口另加具名匯出時,UMD 之 `module.exports` 由建構子變成 `{ default, … }`,全套測試、lint、README 檢查皆綠.建議於 L0a(可編譯)列一格「改動建置入口之匯出者,以建置腳本之同一組選項建到暫存夾並載入驗型別」 | 本套件:前一輪於兩入口加 `export { parseOpt }`,全套 230 綠;本輪建置到暫存夾 `require` 才見 `typeof object` | 提案 |
| 2026-12-08 | 自有套件 w-package-tools | `rollupFile` 對「入口模組同時有 default 與具名匯出」之 UMD 只轉出 rollup 之警告,產物之 `module.exports` 靜默變為物件;建議提供選項(或預設)使此情形建置失敗,或由主控掃各套件之建置入口有無具名匯出 | 同上;建置輸出之警告 `Entry module … is using named and default exports together` | 提案 |
