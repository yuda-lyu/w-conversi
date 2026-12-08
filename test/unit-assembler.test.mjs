import assert from 'assert'
import v8 from 'v8'
import vm from 'vm'
import * as WConversiCore from '../src/WConversiCore.mjs'
import {
    PROTOCOL_VERSION, RE_ID, MIN_CHUNK_BYTES, ENVELOPE_TYPES, encodeEnvelope, decodeEnvelope, splitBytes, maxChunks, createAssembler, sendChunks, ACK_CODES, authSecrets, toU8
} from '../src/WConversiCore.mjs'
import createFakeTimer from './tools/fakeTimer.mjs'
import { CFG, VECTORS, PROTO_NAMES, snapshotProto, judge } from './tools/chunkVectors.mjs'


//本檔對應 README〈協定〉4.2-6 組裝檢查與 4.2-4 切片送出(Core 與傳輸無關, 以假時鐘驅動)


function newAsm(over = {}) {
    let timer = createFakeTimer()
    let expired = []
    let traces = []
    let asm = createAssembler({
        ...CFG,
        ...over,
        timer,
        onExpire: (connKey, id) => expired.push([connKey, id]),
        trace: (type, info) => traces.push({ type, ...info }),
    })
    return { asm, timer, expired, traces }
}


//runVector, 依向量送片, 回傳 outcome(同 tools/chunkVectors.mjs 之 judge 所需)
function runVector(v) {
    let { asm } = newAsm()
    let conns = new Map()
    let getConn = (k) => {
        if (!conns.has(k)) {
            conns.set(k, asm.open(k))
        }
        return conns.get(k)
    }
    let before = snapshotProto()
    let delivered = 0
    let codes = []
    let threw = false
    for (let fd of v.feeds) {
        if (fd.close) {
            getConn(fd.conn).clear()
            conns.delete(fd.conn)
            continue
        }
        try {
            let r = getConn(fd.conn).push(fd.meta, fd.payload)
            if (r.ok && r.done) {
                delivered += 1
            }
            codes.push(r.ok ? null : r.code)
        }
        catch (err) {
            threw = true
        }
    }
    return { delivered, codes, threw, polluted: snapshotProto() !== before, pendingAfter: asm.size(), bytesAfter: asm.bytes() }
}


describe('unit-assembler', function() {

    describe('畸形片段向量(與修前紅共用同一份述語)', function() {
        for (let v of VECTORS) {
            it(v.name, function() {
                let o = runVector(v)
                //述語: 不拋錯、組成數依規格、內建原型無新鍵、組裝中為空、拒絕碼為固定詞彙
                assert.deepStrictEqual(judge(v, o), [])
                //述語: 位元組計帳歸零
                assert.strictEqual(o.bytesAfter, 0)
            })
        }
    })

    it('原型鏈成員名之id組出之位元組與送入者相同(以Map存放)', function() {
        let { asm } = newAsm()
        let c = asm.open('A')
        for (let id of PROTO_NAMES) {
            assert.strictEqual(RE_ID.test(id), true)
            let r0 = c.push({ id, seq: 0, total: 2 }, new Uint8Array([1, 2, 3]))
            let r1 = c.push({ id, seq: 1, total: 2 }, new Uint8Array([4]))
            assert.strictEqual(r0.ok && !r0.done, true)
            assert.deepStrictEqual(Array.from(r1.bytes), [1, 2, 3, 4])
        }
        assert.strictEqual(asm.size(), 0)
    })

    it('片數上限以除法求得: ceil(maxMessageBytes / chunkBytes)', function() {
        assert.strictEqual(maxChunks(16, 4), 4)
        assert.strictEqual(maxChunks(17, 4), 5)
        assert.strictEqual(maxChunks(100 * 1024 * 1024, 512 * 1024), 200)
    })

    it('累計位元組超過maxMessageBytes → message too large(違規)並丟棄', function() {
        let { asm } = newAsm({ maxMessageBytes: 10 }) //片數上限 3, 位元組上限 10
        let c = asm.open('A')
        assert.strictEqual(c.push({ id: 'm', seq: 0, total: 3 }, new Uint8Array(4)).ok, true)
        assert.strictEqual(c.push({ id: 'm', seq: 1, total: 3 }, new Uint8Array(4)).ok, true)
        let r = c.push({ id: 'm', seq: 2, total: 3 }, new Uint8Array(4))
        assert.deepStrictEqual(r, { ok: false, code: 'message too large', violation: true })
        assert.strictEqual(asm.size(), 0)
        assert.strictEqual(asm.bytes(), 0)
    })

    it('每連線組裝中訊息數上限 → too many pending(不計違規), 他連線不受影響', function() {
        let { asm, traces } = newAsm()
        let a = asm.open('A')
        let bConn = asm.open('B')
        a.push({ id: 'm1', seq: 0, total: 2 }, new Uint8Array(1))
        a.push({ id: 'm2', seq: 0, total: 2 }, new Uint8Array(1))
        let r = a.push({ id: 'm3', seq: 0, total: 2 }, new Uint8Array(1))
        assert.deepStrictEqual(r, { ok: false, code: 'too many pending', violation: false })
        assert.strictEqual(bConn.push({ id: 'm3', seq: 0, total: 2 }, new Uint8Array(1)).ok, true)
        assert.strictEqual(traces.some((e) => e.type === 'over-budget' && e.scope === 'conn'), true)
    })

    it('單片訊息不進入組裝中 → 組裝中訊息數或位元組已達上限時仍即收即交', function() {
        //規格: 上限只約束組裝中(多片)之訊息; 單片訊息不入Map, 不受maxPendingPerConn與位元組預算約束(仍受maxMessageBytes約束)
        let { asm } = newAsm({ maxPendingPerConn: 1, maxPendingBytesPerConn: 4, maxPendingBytesTotal: 4 })
        let a = asm.open('A')
        assert.strictEqual(a.push({ id: 'm1', seq: 0, total: 2 }, new Uint8Array(4)).ok, true)
        //訊息數已滿, 位元組亦滿
        assert.deepStrictEqual(a.push({ id: 'm2', seq: 0, total: 2 }, new Uint8Array(1)), { ok: false, code: 'too many pending', violation: false })
        let r = a.push({ id: 's1', seq: 0, total: 1 }, new Uint8Array([5, 6, 7]))
        assert.strictEqual(r.ok, true)
        assert.strictEqual(r.done, true)
        assert.deepStrictEqual(Array.from(r.bytes), [5, 6, 7])
        //單片不入帳
        assert.strictEqual(asm.size(), 1)
        assert.strictEqual(asm.bytes(), 4)
    })

    it('每連線位元組上限 → too many pending; 全部連線位元組上限 → server busy', function() {
        let { asm, traces } = newAsm({ maxPendingPerConn: 10, maxPendingBytesPerConn: 8, maxPendingBytesTotal: 12 })
        let a = asm.open('A')
        let bConn = asm.open('B')
        assert.strictEqual(a.push({ id: 'x', seq: 0, total: 4 }, new Uint8Array(4)).ok, true)
        assert.strictEqual(a.push({ id: 'x', seq: 1, total: 4 }, new Uint8Array(4)).ok, true)
        assert.deepStrictEqual(a.push({ id: 'y', seq: 0, total: 4 }, new Uint8Array(1)), { ok: false, code: 'too many pending', violation: false })
        assert.strictEqual(bConn.push({ id: 'z', seq: 0, total: 4 }, new Uint8Array(4)).ok, true)
        assert.deepStrictEqual(bConn.push({ id: 'z', seq: 1, total: 4 }, new Uint8Array(1)), { ok: false, code: 'server busy', violation: false })
        //觀察通知: 每連線位元組超量為scope conn, 全部連線位元組超量為scope total
        assert.deepStrictEqual(traces.filter((e) => e.type === 'over-budget'), [{ type: 'over-budget', scope: 'conn' }, { type: 'over-budget', scope: 'total' }])
        //被拒之訊息已丟棄、計帳一致
        assert.strictEqual(asm.bytes(), 8)
    })

    it('首片起算partialTtlMs未組完 → 丟棄、onExpire、trace partial-expired; 未到期不丟', function() {
        let { asm, timer, expired, traces } = newAsm()
        let a = asm.open('A')
        a.push({ id: 'p', seq: 0, total: 2 }, new Uint8Array(2))
        timer.advance(CFG.partialTtlMs - 1)
        assert.strictEqual(asm.size(), 1)
        timer.advance(1)
        assert.strictEqual(asm.size(), 0)
        assert.strictEqual(asm.bytes(), 0)
        assert.deepStrictEqual(expired, [['A', 'p']])
        assert.deepStrictEqual(traces.filter((e) => e.type === 'partial-expired'), [{ type: 'partial-expired', id: 'p' }])
        //逾時後才到之後半 → 回partial expired、不計違規(送端視窗內之後續片)
        assert.deepStrictEqual(a.push({ id: 'p', seq: 1, total: 2 }, new Uint8Array(1)), { ok: false, code: 'partial expired', violation: false })
    })

    it('拒收後之後續片(送端視窗內已送出者): 回原碼、不計違規, 至多16片; 同id自seq 0重新開始可組; 取消(drop)後亦同', function() {
        let { asm } = newAsm()
        let a = asm.open('A')
        //too many pending(非違規)之後續片
        a.push({ id: 'k1', seq: 0, total: 3 }, new Uint8Array(1))
        a.push({ id: 'k2', seq: 0, total: 3 }, new Uint8Array(1))
        assert.deepStrictEqual(a.push({ id: 'k3', seq: 0, total: 3 }, new Uint8Array(1)), { ok: false, code: 'too many pending', violation: false })
        assert.deepStrictEqual(a.push({ id: 'k3', seq: 1, total: 3 }, new Uint8Array(1)), { ok: false, code: 'too many pending', violation: false })
        assert.deepStrictEqual(a.push({ id: 'k3', seq: 2, total: 3 }, new Uint8Array(1)), { ok: false, code: 'too many pending', violation: false })
        a.drop('k1')
        a.drop('k2')
        //違規(total前後不一)之後續片: 首次計違規, 後續16片不計, 第17片起計違規
        a.push({ id: 'v', seq: 0, total: 4 }, new Uint8Array(1))
        assert.deepStrictEqual(a.push({ id: 'v', seq: 1, total: 3 }, new Uint8Array(1)), { ok: false, code: 'protocol error', violation: true })
        for (let k = 0; k < 16; k++) {
            assert.deepStrictEqual(a.push({ id: 'v', seq: 2, total: 4 }, new Uint8Array(1)), { ok: false, code: 'protocol error', violation: false }, `follow ${k}`)
        }
        assert.deepStrictEqual(a.push({ id: 'v', seq: 2, total: 4 }, new Uint8Array(1)), { ok: false, code: 'protocol error', violation: true })
        //同id自seq 0重新開始 → 可組完
        assert.strictEqual(a.push({ id: 'k3', seq: 0, total: 2 }, new Uint8Array(1)).ok, true)
        assert.deepStrictEqual(a.push({ id: 'k3', seq: 1, total: 2 }, new Uint8Array([9])), { ok: true, done: true, bytes: new Uint8Array([0, 9]) })
        //取消(drop)組裝中者之後續片不計違規; drop不存在之id不記(其後之非0片仍為違規)
        a.push({ id: 'c1', seq: 0, total: 3 }, new Uint8Array(1))
        a.drop('c1')
        assert.strictEqual(a.push({ id: 'c1', seq: 1, total: 3 }, new Uint8Array(1)).violation, false)
        a.drop('never')
        assert.strictEqual(a.push({ id: 'never', seq: 1, total: 3 }, new Uint8Array(1)).violation, true)
        //他連線不繼承已拒收之記錄(跨連線續接仍為違規)
        let b = asm.open('B')
        assert.strictEqual(b.push({ id: 'k3', seq: 1, total: 3 }, new Uint8Array(1)).violation, true)
        assert.strictEqual(asm.size(), 0)
    })

    it('已拒收id之後續片須與原片數一致且seq < total才不計違規(畸形之後續片照常計違規)', function() {
        let { asm } = newAsm()
        let a = asm.open('A')
        a.push({ id: 'k1', seq: 0, total: 3 }, new Uint8Array(1))
        a.push({ id: 'k2', seq: 0, total: 3 }, new Uint8Array(1))
        assert.deepStrictEqual(a.push({ id: 'k3', seq: 0, total: 3 }, new Uint8Array(1)), { ok: false, code: 'too many pending', violation: false })
        //total 無效、與原片數不同、seq ≥ total → 不視為視窗內之後續片
        assert.strictEqual(a.push({ id: 'k3', seq: 1, total: 'x' }, new Uint8Array(1)).violation, true)
        assert.strictEqual(a.push({ id: 'k3', seq: 1, total: 4 }, new Uint8Array(1)).violation, true)
        assert.strictEqual(a.push({ id: 'k3', seq: 5, total: 3 }, new Uint8Array(1)).violation, true)
    })

    it('片數上限以協定最小片長16384計: 收端chunkBytes較大時, 以較小片長切片之送端仍可送達', function() {
        let { asm } = newAsm({ chunkBytes: 64 * 1024, maxMessageBytes: 64 * 1024, maxPendingBytesPerConn: 64 * 1024, maxPendingBytesTotal: 64 * 1024 })
        let a = asm.open('A')
        //ceil(65536 / 16384) = 4 片可收, 5 片拒
        assert.deepStrictEqual(a.push({ id: 'm', seq: 0, total: 2 }, new Uint8Array(16 * 1024)), { ok: true, done: false })
        assert.strictEqual(a.push({ id: 'm', seq: 1, total: 2 }, new Uint8Array(4 * 1024)).done, true)
        assert.deepStrictEqual(a.push({ id: 'n', seq: 0, total: 5 }, new Uint8Array(1)), { ok: false, code: 'message too large', violation: true })
    })

    it('已拒收id之記錄每連線至多64個(去最舊)', function() {
        let { asm } = newAsm()
        let a = asm.open('A')
        for (let k = 0; k < 65; k++) {
            a.push({ id: 'r' + k, seq: 0, total: 9 }, new Uint8Array(1)) //total 9 > 上限4 → message too large(違規)
        }
        assert.strictEqual(a.push({ id: 'r0', seq: 1, total: 9 }, new Uint8Array(1)).violation, true) //最舊者已去
        assert.strictEqual(a.push({ id: 'r64', seq: 1, total: 9 }, new Uint8Array(1)).violation, false)
    })

    it('組完後計時器即清除(不殘留)', function() {
        let { asm, timer } = newAsm()
        let a = asm.open('A')
        a.push({ id: 'q', seq: 0, total: 2 }, new Uint8Array(2))
        assert.strictEqual(timer.pending(), 1)
        a.push({ id: 'q', seq: 1, total: 2 }, new Uint8Array(2))
        assert.strictEqual(timer.pending(), 0)
    })

    it('連線clear → 該連線之Map、位元組與計時器清空, 其後之片一律拒絕', function() {
        let { asm, timer } = newAsm()
        let a = asm.open('A')
        a.push({ id: 'r', seq: 0, total: 3 }, new Uint8Array(3))
        a.clear()
        assert.strictEqual(asm.size(), 0)
        assert.strictEqual(asm.bytes(), 0)
        assert.strictEqual(timer.pending(), 0)
        assert.strictEqual(asm.connCount(), 0)
        //已關閉之連線: 一律拒絕且不計違規(連線已不存在, 無從累計)
        assert.deepStrictEqual(a.push({ id: 'r', seq: 0, total: 1 }, new Uint8Array(1)), { ok: false, code: 'protocol error', violation: false })
    })

    it('meta須為一般物件: 原型為null者可收; 類別實例(欄位齊全亦然)為違規', function() {
        let { asm } = newAsm()
        let a = asm.open('A')
        let m = Object.create(null)
        m.id = 'n'
        m.seq = 0
        m.total = 1
        assert.deepStrictEqual(Array.from(a.push(m, new Uint8Array([3])).bytes), [3])
        class Meta {
            constructor() {
                this.id = 'c'
                this.seq = 0
                this.total = 1
            }
        }
        assert.deepStrictEqual(a.push(new Meta(), new Uint8Array([3])), { ok: false, code: 'protocol error', violation: true })
    })

    it('seq合法而total非安全整數、total < 1、seq < 0 → protocol error(違規)', function() {
        let { asm } = newAsm()
        let a = asm.open('A')
        let pe = { ok: false, code: 'protocol error', violation: true }
        assert.deepStrictEqual(a.push({ id: 't1', seq: 0, total: 1.5 }, new Uint8Array(1)), pe)
        assert.deepStrictEqual(a.push({ id: 't2', seq: 0, total: '2' }, new Uint8Array(1)), pe)
        assert.deepStrictEqual(a.push({ id: 't3', seq: 0, total: 0 }, new Uint8Array(1)), pe)
        assert.deepStrictEqual(a.push({ id: 't4', seq: 0, total: -1 }, new Uint8Array(1)), pe)
        assert.deepStrictEqual(a.push({ id: 't5', seq: -1, total: 2 }, new Uint8Array(1)), pe)
        assert.strictEqual(asm.size(), 0)
    })

    it('total非安全整數之拒收不留豁免: 其後續片照常計違規', function() {
        let { asm } = newAsm()
        let a = asm.open('A')
        for (let total of [1.5, Infinity]) {
            let id = 'f' + String(total).replace(/\W/g, '')
            assert.strictEqual(a.push({ id, seq: 0, total }, new Uint8Array(1)).violation, true)
            assert.deepStrictEqual(a.push({ id, seq: 1, total }, new Uint8Array(1)), { ok: false, code: 'protocol error', violation: true }, `total ${total}`)
        }
    })

    it('已拒收id之後續片: seq非整數或seq等於total → 違規', function() {
        let { asm } = newAsm()
        let a = asm.open('A')
        a.push({ id: 'k1', seq: 0, total: 3 }, new Uint8Array(1))
        a.push({ id: 'k2', seq: 0, total: 3 }, new Uint8Array(1))
        assert.strictEqual(a.push({ id: 'k3', seq: 0, total: 3 }, new Uint8Array(1)).code, 'too many pending')
        assert.deepStrictEqual(a.push({ id: 'k3', seq: 1.5, total: 3 }, new Uint8Array(1)), { ok: false, code: 'protocol error', violation: true })
        assert.deepStrictEqual(a.push({ id: 'k3', seq: 3, total: 3 }, new Uint8Array(1)), { ok: false, code: 'protocol error', violation: true })
        //seq < total 之後續片仍不計違規(記錄仍在; 每次拒絕皆以當次之碼重記)
        assert.deepStrictEqual(a.push({ id: 'k3', seq: 2, total: 3 }, new Uint8Array(1)), { ok: false, code: 'protocol error', violation: false })
    })

    it('已拒收id以單片重新送達後, 舊之拒收記錄即失效(其後之非0片計違規)', function() {
        let { asm } = newAsm()
        let a = asm.open('A')
        a.push({ id: 'k1', seq: 0, total: 3 }, new Uint8Array(1))
        a.push({ id: 'k2', seq: 0, total: 3 }, new Uint8Array(1))
        assert.strictEqual(a.push({ id: 'k3', seq: 0, total: 3 }, new Uint8Array(1)).code, 'too many pending')
        assert.strictEqual(a.push({ id: 'k3', seq: 0, total: 1 }, new Uint8Array([4])).done, true)
        assert.deepStrictEqual(a.push({ id: 'k3', seq: 1, total: 3 }, new Uint8Array(1)), { ok: false, code: 'protocol error', violation: true })
    })

    it('已拒收id之記錄恰64個時最舊者仍保留', function() {
        let { asm } = newAsm()
        let a = asm.open('A')
        for (let k = 0; k < 64; k++) {
            a.push({ id: 'r' + k, seq: 0, total: 9 }, new Uint8Array(1)) //total 9 > 上限4 → message too large(違規)
        }
        assert.strictEqual(a.push({ id: 'r0', seq: 1, total: 9 }, new Uint8Array(1)).violation, false)
    })

    it('單片恰為maxMessageBytes可收, 多1位元組即message too large', function() {
        let { asm } = newAsm({ chunkBytes: 16, maxMessageBytes: 10 }) //片數上限 ceil(10 / 16) = 1
        let a = asm.open('A')
        assert.strictEqual(a.push({ id: 'e', seq: 0, total: 1 }, new Uint8Array(10)).done, true)
        assert.deepStrictEqual(a.push({ id: 'f', seq: 0, total: 1 }, new Uint8Array(11)), { ok: false, code: 'message too large', violation: true })
    })

    it('連線之size、bytes、has反映組裝中之狀態', function() {
        let { asm } = newAsm()
        let a = asm.open('A')
        a.push({ id: 'h', seq: 0, total: 3 }, new Uint8Array(3))
        assert.strictEqual(a.size(), 1)
        assert.strictEqual(a.bytes(), 3)
        assert.strictEqual(a.has('h'), true)
        assert.strictEqual(a.has('x'), false)
        a.drop('h')
        assert.strictEqual(a.size(), 0)
        assert.strictEqual(a.bytes(), 0)
        assert.strictEqual(a.has('h'), false)
    })

    it('未給timer時使用全域計時器(組裝器與sendChunks)', async function() {
        //規格: opt.timer 為選配, 預設為全域計時器
        let asm = createAssembler({ ...CFG })
        let a = asm.open('A')
        assert.deepStrictEqual(a.push({ id: 'g', seq: 0, total: 2 }, new Uint8Array(1)), { ok: true, done: false })
        a.clear()
        let s = sendChunks({
            id: 'g',
            bytes: new Uint8Array(6),
            chunkBytes: 4,
            window: 2,
            ackTimeoutMs: 1000,
            emit: (meta, chunk, ack) => {
                ack({ ok: true })
                return true
            },
        })
        assert.deepStrictEqual(await s.promise, { total: 2, bytes: 6 })
    })

    it('酬載接受Uint8Array、Buffer、ArrayBuffer, 組出之位元組為複本(不持有傳輸層緩衝)', function() {
        let { asm } = newAsm()
        let a = asm.open('A')
        let src = Buffer.from([7, 8])
        a.push({ id: 's', seq: 0, total: 3 }, src)
        src[0] = 99
        a.push({ id: 's', seq: 1, total: 3 }, new Uint8Array([9]).buffer)
        let r = a.push({ id: 's', seq: 2, total: 3 }, new Uint8Array([10]))
        assert.deepStrictEqual(Array.from(r.bytes), [7, 8, 9, 10])
    })

    describe('封套與切片', function() {

        it('協定版本為2', function() {
            assert.strictEqual(PROTOCOL_VERSION, 2)
        })

        it('encodeEnvelope/decodeEnvelope往返; 不可序列化(BigInt、循環參照) → ok:false 不拋錯', function() {
            let e = encodeEnvelope({ t: 'req', id: 'abc', func: 'f', input: { a: new Uint8Array([1, 2]) } })
            assert.strictEqual(e.ok, true)
            let o = decodeEnvelope(e.bytes)
            assert.strictEqual(o.t, 'req')
            assert.deepStrictEqual(Array.from(o.input.a), [1, 2])
            assert.deepStrictEqual(encodeEnvelope({ t: 'req', id: 'a', input: 1n }), { ok: false })
            let cyc = { t: 'req', id: 'a' }
            cyc.self = cyc
            assert.deepStrictEqual(encodeEnvelope(cyc), { ok: false })
        })

        it('decodeEnvelope: 非物件、t不在列舉、id不合 → null', function() {
            let enc = (o) => encodeEnvelope(o).bytes
            assert.strictEqual(decodeEnvelope(enc({ t: 'zzz', id: 'a' })), null)
            assert.strictEqual(decodeEnvelope(enc({ t: 'req', id: 'a|b' })), null)
            assert.strictEqual(decodeEnvelope(enc({ t: 'req' })), null)
            assert.strictEqual(decodeEnvelope(enc([1, 2])), null)
            assert.strictEqual(decodeEnvelope(new Uint8Array([1, 2, 3])), null)
            assert.strictEqual(decodeEnvelope(new Uint8Array(0)), null)
        })

        it('splitBytes依chunkBytes切片, 片長1～chunkBytes且串接還原', function() {
            let u = new Uint8Array(10).map((x, i) => i)
            let ps = splitBytes(u, 4)
            assert.deepStrictEqual(ps.map((p) => p.length), [4, 4, 2])
            assert.deepStrictEqual(ps.flatMap((p) => Array.from(p)), Array.from(u))
            //長度為片長之整數倍: 不多出空片; 空位元組: 0片
            assert.deepStrictEqual(splitBytes(new Uint8Array(8), 4).map((p) => p.length), [4, 4])
            assert.deepStrictEqual(splitBytes(new Uint8Array(0), 4), [])
        })

        it('authSecrets: 權杖(第一個空白之後)至少4字元才列秘密(全文與權杖); 非字串、過短 → 空陣列', function() {
            assert.deepStrictEqual(authSecrets('Bearer abcd'), ['Bearer abcd', 'abcd'])
            assert.deepStrictEqual(authSecrets('Bearer abc'), [])
            assert.deepStrictEqual(authSecrets('Bearer '), [])
            assert.deepStrictEqual(authSecrets('abcd'), ['abcd'])
            assert.deepStrictEqual(authSecrets('abc'), [])
            assert.deepStrictEqual(authSecrets(' abcd'), [' abcd', 'abcd'])
            assert.deepStrictEqual(authSecrets(12345678), [])
            assert.deepStrictEqual(authSecrets(undefined), [])
        })

        it('整組(import * as)之成員恰為上列具名匯出(13 個), 無 default', function() {
            let named = { PROTOCOL_VERSION, RE_ID, MIN_CHUNK_BYTES, ENVELOPE_TYPES, ACK_CODES, authSecrets, toU8, encodeEnvelope, decodeEnvelope, splitBytes, maxChunks, createAssembler, sendChunks }
            assert.deepStrictEqual(Object.keys(WConversiCore).sort(), Object.keys(named).sort())
            for (let k of Object.keys(named)) {
                assert.strictEqual(WConversiCore[k], named[k], k)
            }
        })

    })

    describe('sendChunks(視窗、自有ack計時器、進度)', function() {

        function setup(bytesLen, over = {}) {
            let timer = createFakeTimer()
            let sent = []
            let acks = []
            let traces = []
            let prog = []
            let s = sendChunks({
                id: 'm',
                bytes: new Uint8Array(bytesLen).map((x, i) => i % 251),
                chunkBytes: 4,
                window: 2,
                ackTimeoutMs: 1000,
                timer,
                emit: (meta, chunk, ack) => {
                    sent.push({ ...meta, len: chunk.length })
                    acks.push(ack)
                    return true
                },
                onAck: (p, t) => prog.push([p, t]),
                trace: (type, info) => traces.push({ type, ...info }),
                ...over,
            })
            return { s, timer, sent, acks, traces, prog }
        }

        it('同時未ack之片數 ≤ window; 依ack推進; 全部ack即resolve', async function() {
            let { s, timer, sent, acks, prog } = setup(10)
            assert.deepStrictEqual(sent.map((x) => x.seq), [0, 1])
            assert.strictEqual(s.isSettled(), false)
            acks[0]({ ok: true })
            assert.deepStrictEqual(sent.map((x) => x.seq), [0, 1, 2])
            acks[1]({ ok: true })
            acks[2]({ ok: true })
            let r = await s.promise
            assert.deepStrictEqual(r, { total: 3, bytes: 10 })
            assert.strictEqual(s.isSettled(), true)
            //每片ack即清其計時器(全部ack後無殘留)
            assert.strictEqual(timer.pending(), 0)
            //進度依ack計且單調至全部位元組
            assert.deepStrictEqual(prog, [[4, 10], [8, 10], [10, 10]])
            assert.deepStrictEqual(sent.map((x) => x.total), [3, 3, 3])
        })

        it('ack逾時 → reject timeout, trace ack-timeout, 計時器清空', async function() {
            let { s, timer, traces } = setup(10)
            timer.advance(1000)
            await assert.rejects(s.promise, (e) => e === 'timeout')
            assert.deepStrictEqual(traces.filter((e) => e.type === 'ack-timeout'), [{ type: 'ack-timeout', id: 'm', seq: 0 }])
            assert.strictEqual(timer.pending(), 0)
        })

        it('ack回拒絕碼 → reject該碼; 詞彙外之碼與非物件 → protocol error', async function() {
            let a = setup(4)
            a.acks[0]({ ok: false, code: 'too many pending' })
            await assert.rejects(a.s.promise, (e) => e === 'too many pending')
            let b = setup(4)
            b.acks[0]({ ok: false, code: 'SECRET-x' })
            await assert.rejects(b.s.promise, (e) => e === 'protocol error')
            let c = setup(4)
            c.acks[0]('ok')
            await assert.rejects(c.s.promise, (e) => e === 'protocol error')
            assert.strictEqual(ACK_CODES.indexOf('SECRET-x'), -1)
        })

        it('emit回傳false(連線已斷) → reject disconnected', async function() {
            let { s } = setup(10, { emit: () => false })
            await assert.rejects(s.promise, (e) => e === 'disconnected')
        })

        it('emit拋錯視同連線已斷 → 立即reject disconnected', async function() {
            let n = 0
            let { s } = setup(10, {
                emit: () => {
                    n += 1
                    throw new Error('boom')
                }
            })
            assert.strictEqual(s.isSettled(), true)
            assert.strictEqual(n, 1)
            await assert.rejects(s.promise, (e) => e === 'disconnected')
        })

        it('空位元組(0片) → 立即reject protocol error, 不送任何片', async function() {
            let { s, sent, timer } = setup(0)
            assert.strictEqual(s.isSettled(), true)
            assert.strictEqual(sent.length, 0)
            assert.strictEqual(timer.pending(), 0)
            await assert.rejects(s.promise, (e) => e === 'protocol error')
        })

        it('cancel(code) → reject該code, 其後之ack忽略, 計時器清空', async function() {
            let { s, acks, timer } = setup(10)
            s.cancel('disconnected')
            acks[0]({ ok: true })
            await assert.rejects(s.promise, (e) => e === 'disconnected')
            assert.strictEqual(timer.pending(), 0)
        })

        it('ack逾時後, 傳輸層仍持有之ack回呼不再持有訊息位元組(可被回收)', async function() {
            //對端漏回ack時, socket.io之ack登錄於斷線前不移除; 送端落定後須釋放訊息位元組
            v8.setFlagsFromString('--expose-gc')
            let gc = vm.runInNewContext('gc')
            let timer = createFakeTimer()
            let kept = []
            let ref = null
            let start = () => {
                let bytes = new Uint8Array(1024 * 1024)
                ref = new WeakRef(bytes.buffer)
                let s = sendChunks({
                    id: 'g',
                    bytes,
                    chunkBytes: 4096,
                    window: 2,
                    ackTimeoutMs: 1000,
                    timer,
                    emit: (meta, chunk, ack) => {
                        kept.push(ack)
                        return true
                    },
                })
                return s.promise.then(() => 'resolved', (e) => e)
            }
            let p = start()
            timer.advance(1000)
            assert.strictEqual(await p, 'timeout')
            for (let k = 0; k < 3; k++) {
                await new Promise((resolve) => setImmediate(resolve))
                gc()
            }
            assert.strictEqual(kept.length, 2)
            assert.strictEqual(ref.deref(), undefined)
        })

        it('同一片之ack重複呼叫只計一次', async function() {
            let { s, acks, prog } = setup(4)
            acks[0]({ ok: true })
            acks[0]({ ok: true })
            await s.promise
            assert.strictEqual(prog.length, 1)
        })

        it('onAck拋錯不中斷傳送', async function() {
            let { s, acks } = setup(8, {
                onAck: () => {
                    throw new Error('boom')
                }
            })
            acks[0]({ ok: true })
            acks[1]({ ok: true })
            assert.deepStrictEqual(await s.promise, { total: 2, bytes: 8 })
        })

    })

})
