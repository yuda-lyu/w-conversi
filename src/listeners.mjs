//監聽者之逐一呼叫(兩端共用): eventemitter3之emit不攔截監聽者之拋錯(一個拋錯即中斷其後之監聽者), 本套件逐一呼叫並各自隔離,
//並保留eventemitter3之once(呼叫前移除)與this(註冊時給之context, 未給為emitter本身)之語意


/**
 * 取得某事件之監聽者清單之複本{ fn, context, once }(依eventemitter3之內部結構; 取不到時退回listeners(), 視為非once、this為emitter)
 *
 * @param {Object} ee 輸入eventemitter3實例
 * @param {String} name 輸入事件名稱
 * @returns {Array} 回傳監聽者清單之複本
 */
function getListenerEntries(ee, name) {
    let raw
    try {
        let pre = ee.constructor && ee.constructor.prefixed
        let key = typeof pre === 'string' && pre !== '' ? pre + name : name
        raw = ee._events ? ee._events[key] : undefined
    }
    catch (err) {
        raw = undefined
    }
    if (raw && typeof raw.fn === 'function') {
        return [raw]
    }
    if (Array.isArray(raw)) {
        return raw.filter((e) => e && typeof e.fn === 'function')
    }
    let ls = []
    try {
        ls = ee.listeners(name)
    }
    catch (err) {
        ls = []
    }
    return ls.map((fn) => ({ fn, context: ee, once: false }))
}


/**
 * 呼叫一個監聽者: once者呼叫前移除; 回傳Promise者掛上空的reject處理(監聽者回傳值一律忽略); 同步拋錯交呼叫端處理
 *
 * @param {Object} ee 輸入eventemitter3實例
 * @param {String} name 輸入事件名稱
 * @param {Object} e 輸入監聽者{ fn, context, once }
 * @param {Array} args 輸入參數
 */
function callListenerEntry(ee, name, e, args) {
    if (e.once) {
        try {
            ee.removeListener(name, e.fn, undefined, true)
        }
        catch (err) {}
    }
    let r = e.fn.apply(e.context, args)
    if (r && typeof r.then === 'function') {
        r.then(null, () => {})
    }
}


export { getListenerEntries, callListenerEntry }
