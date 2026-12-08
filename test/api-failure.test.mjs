import assert from 'assert'
import { startServer, openClient, createTracker, waitConns } from './tools/harness.mjs'


//對應 4.1 execute 派發、4.3 失敗通道(client execute/push 之固定詞彙)、4.2-3/4 封套與序列化


describe('api-failure', function() {
    let tk = createTracker()
    beforeEach(() => tk.begin())
    afterEach(() => tk.end())

    it('無execute監聽者 → reject no handler(修 N4)', async function() {
        let s = tk.server(await startServer())
        let c = tk.client(await openClient(s.url))
        await assert.rejects(c.wo.execute('f', 1), (e) => e === 'no handler')
    })

    it('單一監聽者同步拋錯 → reject handler error＋伺服器error(listener threw)(修 N2)', async function() {
        let s = tk.server(await startServer())
        s.wo.on('execute', () => {
            throw new Error('boom')
        })
        let c = tk.client(await openClient(s.url))
        await assert.rejects(c.wo.execute('f', 1), (e) => e === 'handler error')
        assert.deepStrictEqual(s.errors, ['listener threw'])
    })

    it('兩監聽者其一拋、另一resolve → resolve; 監聽者逐一隔離', async function() {
        let s = tk.server(await startServer())
        s.wo.on('execute', () => {
            throw new Error('boom')
        })
        s.wo.on('execute', (f, i, pm) => pm.resolve('ok'))
        let c = tk.client(await openClient(s.url))
        assert.strictEqual(await c.wo.execute('f', 1), 'ok')
        assert.deepStrictEqual(s.errors, ['listener threw'])
    })

    it('pm多次落定只取第一次(resolve後reject、再resolve皆忽略)', async function() {
        let s = tk.server(await startServer())
        s.wo.on('execute', (f, i, pm) => {
            pm.resolve('first')
            pm.reject('second')
            pm.resolve('third')
        })
        s.wo.on('execute', (f, i, pm) => pm.resolve('other'))
        let c = tk.client(await openClient(s.url))
        assert.strictEqual(await c.wo.execute('f', 1), 'first')
        //其後之請求仍正常(未產生多餘回覆或違規)
        assert.strictEqual(await c.wo.execute('f', 2), 'first')
        assert.strictEqual(s.traces.evs.filter((e) => e.type === 'protocol-violation').length, 0)
    })

    it('永不落定 → 閒置逾時 reject timeout, 並送出cancel(伺服器收到cancel)', async function() {
        let s = tk.server(await startServer())
        let held = []
        s.wo.on('execute', (f, i, pm) => held.push(pm))
        let c = tk.client(await openClient(s.url, { timeout: 1000 }))
        await assert.rejects(c.wo.execute('f', 1), (e) => e === 'timeout')
        let it = c.traces.evs.findIndex((e) => e.type === 'execute-timeout')
        assert.ok(it >= 0)
        //cancel 封套之片段被伺服器ack(伺服器已處理cancel)
        await c.traces.wait((e) => e.type === 'ack' && c.traces.evs.indexOf(e) > it)
        //cancel 後伺服器之pm落定之結果不回送(reply-dropped)
        held[0].resolve('late')
        await s.traces.wait((e) => e.type === 'reply-dropped')
    })

    it('閒置語意(4.4 timeout): 收到ack或回覆片段即重新計時, 總時長可超過timeout', async function() {
        //刺激: 伺服器端兩段延遲(verifyConn延遲末片ack、handler延遲回覆)各1200ms, 皆短於timeout 2000ms而總和逾之
        //此處之計時器是被測之「時間經過」本身, 不是用來等待事件(同步一律等事件)
        let delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
        let s = tk.server(await startServer({
            verifyConn: async (o) => {
                if (o.apiType === 'execute') {
                    await delay(1200)
                }
                return true
            },
        }))
        s.wo.on('execute', (f, i, pm) => {
            delay(1200).then(() => pm.resolve('late-ok'))
        })
        let c = tk.client(await openClient(s.url, { timeout: 2000 }))
        let t0 = Date.now()
        assert.strictEqual(await c.wo.execute('f', 1), 'late-ok')
        assert.ok(Date.now() - t0 > 2000, 'total should exceed timeout')
        assert.ok(!c.traces.evs.some((e) => e.type === 'execute-timeout'))
    })

    it('不可序列化之輸入(BigInt、循環參照) → reject invalid input, 不送任何封包', async function() {
        let s = tk.server(await startServer())
        let n = 0
        s.wo.on('execute', (f, i, pm) => {
            n += 1
            pm.resolve(1)
        })
        let c = tk.client(await openClient(s.url))
        let cyc = {}
        cyc.self = cyc
        for (let v of [10n, cyc]) {
            await assert.rejects(c.wo.execute('f', v), (e) => e === 'invalid input: must be serializable')
        }
        assert.strictEqual(c.traces.evs.filter((e) => e.type === 'send-chunk').length, 0)
        assert.strictEqual(await c.wo.execute('f', 1), 1)
        assert.strictEqual(n, 1)
    })

    it('不可序列化之輸出 → reject invalid output＋伺服器error(修 N18)', async function() {
        let s = tk.server(await startServer())
        s.wo.on('execute', (f, i, pm) => pm.resolve({ big: 10n }))
        let c = tk.client(await openClient(s.url))
        await assert.rejects(c.wo.execute('f', 1), (e) => e === 'invalid output: must be serializable')
        assert.deepStrictEqual(s.errors, ['invalid output: must be serializable'])
    })

    it('pushAll/pushTo 不可序列化之資料 → reject invalid output', async function() {
        let s = tk.server(await startServer())
        let c = tk.client(await openClient(s.url))
        let ids = await waitConns(s, (a) => a.length >= 1)
        await assert.rejects(s.wo.pushAll({ big: 10n }), (e) => e === 'invalid output: must be serializable')
        await assert.rejects(s.wo.pushTo(ids[0], { big: 10n }), (e) => e === 'invalid output: must be serializable')
        assert.deepStrictEqual(c.errors, [])
    })

    it('func 非非空字串 → 入口即 reject invalid func(修 N26)', async function() {
        let s = tk.server(await startServer())
        s.wo.on('execute', (f, i, pm) => pm.resolve(1))
        let c = tk.client(await openClient(s.url))
        for (let f of ['', null, 1, {}]) {
            await assert.rejects(c.wo.execute(f, 1), (e) => e === 'invalid func: must be a non-empty string')
        }
    })

    it('pm.reject(Error含SECRET) → 拒絕值為遮罩後字串, 不含秘密(修 N7)', async function() {
        let tok = 'tok-SECRET-x9'
        let s = tk.server(await startServer())
        s.wo.on('execute', (f, i, pm) => pm.reject(new Error(`fail with Bearer ${tok} and ${tok}`)))
        let c = tk.client(await openClient(s.url, { getToken: () => tok }))
        let got = null
        try {
            await c.wo.execute('f', 1)
        }
        catch (e) {
            got = e
        }
        assert.strictEqual(typeof got, 'string')
        assert.ok(!got.includes('SECRET'), got)
        assert.ok(got.length > 0)
    })

    it('signal非AbortSignal → reject invalid opt.signal＋error; 已中止 → reject其reason; 途中中止 → reject其reason並送cancel', async function() {
        let s = tk.server(await startServer())
        let held = []
        s.wo.on('execute', (f, i, pm) => held.push(pm))
        let c = tk.client(await openClient(s.url))
        await assert.rejects(c.wo.execute('f', 1, null, { signal: {} }), (e) => e === 'invalid opt.signal: must be an AbortSignal')
        assert.deepStrictEqual(c.errors, ['invalid opt.signal: must be an AbortSignal'])
        let ac0 = new AbortController()
        ac0.abort('stop0')
        await assert.rejects(c.wo.execute('f', 1, null, { signal: ac0.signal }), (e) => e === 'stop0')
        let ac = new AbortController()
        let p = c.wo.execute('f', 1, null, { signal: ac.signal })
        await c.traces.wait((e) => e.type === 'ack')
        let ia = c.traces.evs.length
        ac.abort('stop1')
        await assert.rejects(p, (e) => e === 'stop1')
        await c.traces.wait((e) => e.type === 'ack' && c.traces.evs.indexOf(e) >= ia)
        assert.strictEqual(held.length, 1)
        held[0].resolve('late')
        await s.traces.wait((e) => e.type === 'reply-dropped')
    })

    it('未掛error監聽者時錯誤不使行程崩潰(evem, 修 N1)', async function() {
        let s = tk.server(await startServer())
        s.wo.removeAllListeners('error')
        s.wo.on('execute', () => {
            throw new Error('boom')
        })
        let c = tk.client(await openClient(s.url))
        c.wo.removeAllListeners('error')
        await assert.rejects(c.wo.execute('f', 1), (e) => e === 'handler error')
        await assert.rejects(c.wo.execute('', 1), (e) => e === 'invalid func: must be a non-empty string')
    })

    it('cbProgress拋錯不中斷傳送, 進度 {prog,p,m} 單調至100(修 N14、N29)', async function() {
        let s = tk.server(await startServer({ chunkBytes: 16 * 1024 }))
        s.wo.on('execute', (f, i, pm) => pm.resolve('x'.repeat(100 * 1024)))
        let c = tk.client(await openClient(s.url, { chunkBytes: 16 * 1024 }))
        let ps = []
        let r = await c.wo.execute('f', 'y'.repeat(100 * 1024), (o) => {
            ps.push(o)
            throw new Error('cb boom')
        })
        assert.strictEqual(r.length, 100 * 1024)
        let up = ps.filter((o) => o.m === 'upload')
        let down = ps.filter((o) => o.m === 'download')
        assert.ok(up.length > 1 && down.length > 1)
        for (let arr of [up, down]) {
            for (let k = 1; k < arr.length; k++) {
                assert.ok(arr[k].prog >= arr[k - 1].prog && arr[k].p >= arr[k - 1].p)
            }
            assert.strictEqual(arr[arr.length - 1].prog, 100)
            assert.ok(Number.isInteger(arr[0].prog))
        }
    })

    it('push: 全部片段ack即resolve; 伺服器發clientPush(data, ctx{clientId, mode}); 不轉送給其他連線(修 N28)', async function() {
        let s = tk.server(await startServer())
        let got = []
        s.wo.on('clientPush', (data, ctx) => got.push([data, ctx]))
        let c = tk.client(await openClient(s.url))
        let c2 = tk.client(await openClient(s.url))
        let other = []
        c2.wo.on('serverPush', (d) => other.push(d))
        await c.wo.push({ a: 1 })
        await c.wo.push('b', null, { mode: 'broadcast' })
        assert.deepStrictEqual(got.map((x) => x[0]), [{ a: 1 }, 'b'])
        assert.deepStrictEqual(got.map((x) => x[1].mode), ['deliver', 'broadcast'])
        assert.ok(typeof got[0][1].clientId === 'string' && got[0][1].clientId.length > 0)
        assert.ok(Object.isFrozen(got[0][1]))
        assert.deepStrictEqual(other, [])
    })

    it('push mode 非 broadcast/deliver → 取預設deliver', async function() {
        let s = tk.server(await startServer())
        let got = []
        s.wo.on('clientPush', (data, ctx) => got.push(ctx.mode))
        let c = tk.client(await openClient(s.url))
        await c.wo.push(1, null, { mode: 'x' })
        assert.deepStrictEqual(got, ['deliver'])
    })

})
