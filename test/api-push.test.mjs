import assert from 'assert'
import ioClient from 'socket.io-client'
import { startServer, openClient, createTracker, waitEvent, waitConns } from './tools/harness.mjs'


//對應 4.1 pushAll/pushTo、serverPush、進度、N8、N16


describe('api-push', function() {
    let tk = createTracker()
    let raws = []
    beforeEach(() => {
        raws = []
        tk.begin()
    })
    afterEach(async () => {
        for (let r of raws) {
            r.close()
        }
        await tk.end()
    })

    it('client push之ropt.mode只讀一次: getter讀取次數為1, 伺服器ctx.mode為讀到之值(外審 B P19)', async function() {
        //規格: push(data, cbProgress, { mode }) 之 mode 只讀一次, 其值交伺服器 clientPush 之 ctx.mode(4.1)
        let s = tk.server(await startServer())
        let c = tk.client(await openClient(s.url))
        let n = 0
        let ropt = {}
        Object.defineProperty(ropt, 'mode', {
            enumerable: true,
            get() {
                n += 1
                return n === 1 ? 'broadcast' : 'deliver'
            },
        })
        let got = waitEvent(s.wo, 'clientPush')
        await c.wo.push('d', null, ropt)
        let [data, ctx] = await got
        assert.strictEqual(data, 'd')
        assert.strictEqual(ctx.mode, 'broadcast')
        assert.strictEqual(n, 1)
    })

    it('N次連線/斷線後pushAll一次 → 每個現存連線恰收一次; 進度單調至100; 監聽數不增(修 中3、N8、N16)', async function() {
        let s = tk.server(await startServer({ chunkBytes: 16 * 1024 }))
        let base = s.wo.eventNames().map((k) => [k, s.wo.listenerCount(k)])
        for (let k = 0; k < 5; k++) {
            let c = await openClient(s.url)
            await c.wo.close()
        }
        await waitConns(s, (a) => a.length === 0)
        let cs = []
        let gots = []
        for (let k = 0; k < 3; k++) {
            let c = tk.client(await openClient(s.url, { chunkBytes: 16 * 1024 }))
            let got = []
            c.wo.on('serverPush', (d, ctx) => got.push([d, ctx]))
            cs.push(c)
            gots.push(got)
        }
        await waitConns(s, (a) => a.length === 3)
        let ps = []
        let data = 'p'.repeat(100 * 1024)
        let r = await s.wo.pushAll(data, (o) => ps.push(o))
        assert.deepStrictEqual(r, { total: 3, ok: 3, failed: 0 })
        //pushAll resolve 於各連線之全部片段ack後; 客戶端於組完後發serverPush(與ack同步)
        for (let got of gots) {
            assert.strictEqual(got.length, 1)
            assert.strictEqual(got[0][0], data)
            assert.deepStrictEqual(got[0][1], { mode: 'broadcast' })
            assert.ok(Object.isFrozen(got[0][1]))
        }
        assert.ok(ps.length >= 2)
        for (let k = 1; k < ps.length; k++) {
            assert.ok(ps[k].prog >= ps[k - 1].prog && ps[k].p >= ps[k - 1].p)
            assert.strictEqual(ps[k].m, 'upload')
        }
        assert.strictEqual(ps[ps.length - 1].prog, 100)
        let after = s.wo.eventNames().map((k) => [k, s.wo.listenerCount(k)])
        assert.deepStrictEqual(after, base)
    })

    it('0連線 → {total:0, ok:0, failed:0}', async function() {
        let s = tk.server(await startServer())
        assert.deepStrictEqual(await s.wo.pushAll('x'), { total: 0, ok: 0, failed: 0 })
    })

    it('途中有連線斷線 → 計入failed', async function() {
        let s = tk.server(await startServer({ chunkBytes: 16 * 1024 }))
        let c = tk.client(await openClient(s.url))
        //raw: 收片不ack, 收到首片即斷線
        let raw = ioClient(s.url, { forceNew: true, reconnection: false, transports: ['websocket'] })
        raws.push(raw)
        await waitEvent(raw, 'wcv:hello')
        await waitConns(s, (a) => a.length === 2)
        raw.on('wcv:c', () => raw.close())
        let r = await s.wo.pushAll('q'.repeat(64 * 1024))
        assert.deepStrictEqual(r, { total: 2, ok: 1, failed: 1 })
        assert.deepStrictEqual(c.errors, [])
    })

    it('pushTo: 送達單一連線(mode deliver); 不存在之連線 → reject disconnected', async function() {
        let s = tk.server(await startServer())
        let c1 = tk.client(await openClient(s.url))
        let c2 = tk.client(await openClient(s.url))
        let g1 = []
        let g2 = []
        c1.wo.on('serverPush', (d, ctx) => g1.push([d, ctx.mode]))
        c2.wo.on('serverPush', (d, ctx) => g2.push([d, ctx.mode]))
        let ids = await waitConns(s, (a) => a.length === 2)
        await s.wo.pushTo(ids[0], { k: 1 })
        await s.wo.pushTo(ids[1], { k: 2 })
        assert.deepStrictEqual([...g1, ...g2].sort((a, b) => a[0].k - b[0].k), [[{ k: 1 }, 'deliver'], [{ k: 2 }, 'deliver']])
        assert.strictEqual(g1.length, 1)
        assert.strictEqual(g2.length, 1)
        await assert.rejects(s.wo.pushTo('no-such-id', 1), (e) => e === 'disconnected')
    })

    it('pushTo 超過maxMessageBytes → reject message too large, 連線不斷', async function() {
        let s = tk.server(await startServer({ chunkBytes: 16 * 1024, maxMessageBytes: 64 * 1024 }))
        s.wo.on('execute', (f, i, pm) => pm.resolve(f))
        let c = tk.client(await openClient(s.url))
        let ids = await waitConns(s, (a) => a.length === 1)
        await assert.rejects(s.wo.pushTo(ids[0], 'm'.repeat(70 * 1024)), (e) => e === 'message too large')
        await assert.rejects(s.wo.pushAll('m'.repeat(70 * 1024)), (e) => e === 'message too large')
        assert.strictEqual(await c.wo.execute('alive'), 'alive')
    })

})
