import assert from 'assert'
import { startServer, openClient, newClient, createTracker, waitEvent, killConns } from './tools/harness.mjs'


//對應 4.2-1 身分(握手＋每則請求)、4.3 verifyConn fail-closed、4.4 getToken/tokenType、低7


describe('api-auth', function() {
    let tk = createTracker()
    beforeEach(() => tk.begin())
    afterEach(() => tk.end())

    it('verifyConn回true放行; 收到{apiType, authorization, query, headers, address}; 每則請求另驗一次(修 低7)', async function() {
        let calls = []
        let s = tk.server(await startServer({
            verifyConn: (o) => {
                calls.push(o)
                return true
            },
        }))
        s.wo.on('execute', (f, i, pm) => pm.resolve(f))
        s.wo.on('clientPush', () => {})
        let c = tk.client(await openClient(s.url, { getToken: () => 'tk1' }))
        assert.strictEqual(await c.wo.execute('f', 1), 'f')
        await c.wo.push('x')
        assert.deepStrictEqual(calls.map((o) => o.apiType), ['connect', 'execute', 'push'])
        for (let o of calls) {
            assert.strictEqual(o.authorization, 'Bearer tk1')
            assert.ok(o.query && typeof o.query === 'object')
            assert.ok(o.headers && typeof o.headers === 'object')
            assert.strictEqual(typeof o.address, 'string')
        }
    })

    it('tokenType自訂 → authorization為「tokenType token」', async function() {
        let got = []
        let s = tk.server(await startServer({ verifyConn: (o) => got.push(o.authorization) > 0 }))
        tk.client(await openClient(s.url, { getToken: async () => 'abc', tokenType: 'Token' }))
        assert.deepStrictEqual(got, ['Token abc'])
    })

    for (let [name, fn] of [
        ['回false', () => false],
        ['回非嚴格true(1、\'true\')', () => 1],
        ['同步拋錯', () => {
            throw new Error('x')
        }],
        ['reject', () => Promise.reject(new Error('x'))],
    ]) {
        it(`握手時verifyConn${name} → 客戶端error(permission denied), 呼叫reject permission denied`, async function() {
            let s = tk.server(await startServer({ verifyConn: fn }))
            s.wo.on('execute', (f, i, pm) => pm.resolve(1))
            let c = tk.client(newClient(s.url))
            await waitEvent(c.wo, 'error', (m) => m === 'permission denied')
            await assert.rejects(c.wo.execute('f', 1), (e) => e === 'permission denied')
            await assert.rejects(c.wo.push(1), (e) => e === 'permission denied')
        })
    }

    for (let [name, fn] of [
        ['回false', () => false],
        ['同步拋錯', () => {
            throw new Error('x')
        }],
        ['reject', () => Promise.reject(new Error('x'))],
    ]) {
        it(`每則請求時verifyConn${name} → 該請求reject permission denied, 連線不斷`, async function() {
            let n = 0
            let s = tk.server(await startServer({ verifyConn: (o) => (o.apiType === 'connect' ? true : fn()) }))
            s.wo.on('execute', (f, i, pm) => {
                n += 1
                pm.resolve(1)
            })
            s.wo.on('clientPush', () => {
                n += 1
            })
            let c = tk.client(await openClient(s.url))
            await assert.rejects(c.wo.execute('f', 1), (e) => e === 'permission denied')
            await assert.rejects(c.wo.push(1), (e) => e === 'permission denied')
            assert.strictEqual(n, 0)
            assert.deepStrictEqual(c.errors, [])
        })
    }

    it('verifyConn給了而非函數 → 全部拒絕＋伺服器error', async function() {
        let s = tk.server(await startServer({ verifyConn: 123 }))
        assert.deepStrictEqual(s.errors, ['invalid verifyConn: must be a function, all connections will be denied'])
        let c = tk.client(newClient(s.url))
        await assert.rejects(c.wo.execute('f', 1), (e) => e === 'permission denied')
    })

    it('token撤銷後下一個請求即拒', async function() {
        let valid = new Set(['Bearer t1'])
        let s = tk.server(await startServer({ verifyConn: (o) => valid.has(o.authorization) }))
        s.wo.on('execute', (f, i, pm) => pm.resolve(f))
        let c = tk.client(await openClient(s.url, { getToken: () => 't1' }))
        assert.strictEqual(await c.wo.execute('a'), 'a')
        valid.delete('Bearer t1')
        await assert.rejects(c.wo.execute('b'), (e) => e === 'permission denied')
    })

    it('每則請求前呼叫getToken: 換發之token隨下一個請求送出', async function() {
        let got = []
        let s = tk.server(await startServer({ verifyConn: (o) => got.push([o.apiType, o.authorization]) > 0 }))
        s.wo.on('execute', (f, i, pm) => pm.resolve(f))
        let tok = 'v1'
        let c = tk.client(await openClient(s.url, { getToken: () => tok }))
        await c.wo.execute('a')
        tok = 'v2'
        await c.wo.execute('b')
        assert.deepStrictEqual(got, [['connect', 'Bearer v1'], ['execute', 'Bearer v1'], ['execute', 'Bearer v2']])
    })

    //4.2-1: client以socket.io auth之函數形式, 於每次(重)連線前呼叫getToken(外審 C T5)
    it('傳輸中斷後自動重連: 握手重新呼叫getToken, verifyConn於重連收到新權杖', async function() {
        let connects = []
        let requests = []
        let s = tk.server(await startServer({
            verifyConn: (o) => {
                if (o.apiType === 'connect') {
                    connects.push(o.authorization)
                }
                else {
                    requests.push(o.authorization)
                }
                return true
            },
        }))
        s.wo.on('execute', (f, i, pm) => pm.resolve(f))
        let n = 0
        //只用websocket: 該TCP連線即傳輸本身, 毀掉它必為傳輸中斷(輪詢升級途中毀TCP, 用戶端可能長時間不察覺)
        let ioSettings = { transports: ['websocket'], reconnectionDelay: 100, reconnectionDelayMax: 200 }
        let c = tk.client(await openClient(s.url, { ioSettings, getToken: () => `t${++n}` }))
        assert.strictEqual(n, 1)
        assert.deepStrictEqual(connects, ['Bearer t1'])
        let reopened = waitEvent(c.wo, 'connOpen') //伺服器接受新握手後才發
        assert.ok(killConns(s.port) > 0) //只毀傳輸(非stop), 用戶端自動重連
        await reopened
        assert.strictEqual(n, 2)
        assert.deepStrictEqual(connects, ['Bearer t1', 'Bearer t2'])
        assert.strictEqual(await c.wo.execute('after'), 'after')
        assert.strictEqual(n, 3)
        assert.deepStrictEqual(requests, ['Bearer t3'])
    })

    it('getToken拋錯或reject → 該次呼叫reject getToken failed＋error, 不送出', async function() {
        let s = tk.server(await startServer())
        let n = 0
        s.wo.on('execute', (f, i, pm) => {
            n += 1
            pm.resolve(1)
        })
        let mode = 'ok'
        let c = tk.client(await openClient(s.url, {
            getToken: () => {
                if (mode === 'throw') {
                    throw new Error('SECRET-g')
                }
                if (mode === 'reject') {
                    return Promise.reject(new Error('SECRET-g'))
                }
                return 't'
            },
        }))
        mode = 'throw'
        await assert.rejects(c.wo.execute('f'), (e) => e === 'getToken failed')
        mode = 'reject'
        await assert.rejects(c.wo.push('p'), (e) => e === 'getToken failed')
        assert.deepStrictEqual(c.errors, ['getToken failed', 'getToken failed'])
        assert.strictEqual(n, 0)
        mode = 'ok'
        assert.strictEqual(await c.wo.execute('f'), 1)
    })

})
