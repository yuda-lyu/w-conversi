import assert from 'assert'
import Evem from 'wsemi/src/evem.mjs'
import checkPacket from '../src/packetGuard.mjs'
import { getListenerEntries, callListenerEntry } from '../src/listeners.mjs'


//本檔對應規則帳本 R2(封包守門: BINARY_EVENT 之附件數恰為 1、事件名為 'wcv:c'、無 BINARY_ACK、只用預設命名空間)
//與 R11(監聽者逐一呼叫: 保留 eventemitter3 之 once 與 this; 取不到內部結構時退回 listeners())


describe('unit-guard', function() {

    describe('checkPacket(封包守門, 於socket.io解碼之前)', function() {

        let msg = (data) => ({ type: 'message', data })

        it('非message之engine.io封包、二進位附件、空封包 → 放行(交由下層處理)', function() {
            assert.strictEqual(checkPacket({ type: 'ping', data: '6' }), true)
            assert.strictEqual(checkPacket(msg(Buffer.from([1, 2]))), true)
            assert.strictEqual(checkPacket(null), true)
            assert.strictEqual(checkPacket(undefined), true)
        })

        it('非二進位之socket.io封包(CONNECT、EVENT、ACK等) → 放行', function() {
            for (let d of ['0', '0{"auth":1}', '1', '2["wcv:hello",{}]', '3', '31[{"ok":true}]', '4{}']) {
                assert.strictEqual(checkPacket(msg(d)), true, d)
            }
        })

        it('BINARY_ACK(6開頭) → 拒', function() {
            assert.strictEqual(checkPacket(msg('61-0[{"_placeholder":true,"num":0}]')), false)
        })

        it('BINARY_EVENT: 附件數恰為1且事件名為wcv:c → 放行(含ack id)', function() {
            assert.strictEqual(checkPacket(msg('51-["wcv:c",{"id":"a"},{"_placeholder":true,"num":0}]')), true)
            assert.strictEqual(checkPacket(msg('51-12["wcv:c",{"id":"a"},{"_placeholder":true,"num":0}]')), true)
        })

        it('BINARY_EVENT: 附件數非1、缺「-」、無附件數 → 拒', function() {
            for (let d of ['50-["wcv:c",', '52-["wcv:c",', '511-["wcv:c",', '5-["wcv:c",', '51["wcv:c",', '5', '5a-["wcv:c",']) {
                assert.strictEqual(checkPacket(msg(d)), false, d)
            }
        })

        it('BINARY_EVENT: 附件數至多讀23位數字(23位且值為1者放行, 24位者拒)', function() {
            assert.strictEqual(checkPacket(msg('5' + '0'.repeat(22) + '1-["wcv:c",{}]')), true)
            assert.strictEqual(checkPacket(msg('5' + '0'.repeat(23) + '1-["wcv:c",{}]')), false)
        })

        it('BINARY_EVENT: 非預設命名空間、事件名非wcv:c → 拒', function() {
            for (let d of ['51-/admin,["wcv:c",', '51-["wcv:x",', '51-["wcv:cc",', '51-["x","wcv:c",', '51-12', '51-']) {
                assert.strictEqual(checkPacket(msg(d)), false, d)
            }
        })

        it('讀取封包欄位拋錯 → 拒', function() {
            let p = { type: 'message' }
            Object.defineProperty(p, 'data', {
                get() {
                    throw new Error('x')
                },
            })
            assert.strictEqual(checkPacket(p), false)
        })

    })

    describe('listeners(逐一呼叫, 保留once與this)', function() {

        it('getListenerEntries: 單一與多個監聽者皆回{ fn, context, once }; 未給context者為emitter; 回傳為複本', function() {
            let ee = Evem()
            let ctx = { k: 1 }
            let f1 = () => {}
            let f2 = () => {}
            ee.on('a', f1, ctx)
            assert.deepStrictEqual(getListenerEntries(ee, 'a').map((e) => [e.fn, e.context, e.once]), [[f1, ctx, false]])
            ee.once('a', f2)
            let es = getListenerEntries(ee, 'a')
            assert.deepStrictEqual(es.map((e) => [e.fn, e.context, e.once]), [[f1, ctx, false], [f2, ee, true]])
            es.length = 0
            assert.strictEqual(ee.listenerCount('a'), 2)
            assert.deepStrictEqual(getListenerEntries(ee, 'none'), [])
        })

        it('getListenerEntries: emitter之prefixed為字串時以「前綴+名稱」取內部結構', function() {
            let fn = () => {}
            let c = {}
            let ee = {
                constructor: { prefixed: '~' },
                _events: { '~x': { fn, context: c, once: true }, 'x': { fn: () => {}, context: null, once: false } },
                listeners: () => [],
            }
            assert.deepStrictEqual(getListenerEntries(ee, 'x'), [{ fn, context: c, once: true }])
        })

        it('getListenerEntries: 內部結構取不到或讀取拋錯 → 退回listeners()(非once、this為emitter); listeners()亦拋錯 → 空陣列', function() {
            let f = () => {}
            let a = { listeners: () => [f] }
            assert.deepStrictEqual(getListenerEntries(a, 'x'), [{ fn: f, context: a, once: false }])
            let b = { listeners: () => [f] }
            Object.defineProperty(b, '_events', {
                get() {
                    throw new Error('x')
                },
            })
            assert.deepStrictEqual(getListenerEntries(b, 'x'), [{ fn: f, context: b, once: false }])
            let c = {
                listeners: () => {
                    throw new Error('y')
                }
            }
            assert.deepStrictEqual(getListenerEntries(c, 'x'), [])
        })

        it('getListenerEntries: 內部陣列中無fn之元素被濾除', function() {
            let f = () => {}
            let ee = { constructor: {}, _events: { x: [null, { fn: 1 }, { fn: f, context: 2, once: false }] }, listeners: () => [] }
            assert.deepStrictEqual(getListenerEntries(ee, 'x'), [{ fn: f, context: 2, once: false }])
        })

        it('callListenerEntry: once者於呼叫前移除; this為context; 參數原樣傳入', function() {
            let ee = Evem()
            let ctx = { k: 2 }
            let seen = []
            ee.once('a', function(x, y) {
                seen.push([this, x, y, ee.listenerCount('a')])
            }, ctx)
            ee.on('a', () => {})
            let [e1] = getListenerEntries(ee, 'a')
            callListenerEntry(ee, 'a', e1, [1, 2])
            assert.deepStrictEqual(seen, [[ctx, 1, 2, 1]])
            assert.strictEqual(ee.listenerCount('a'), 1)
        })

        it('callListenerEntry: 移除once監聽者拋錯仍呼叫; 同步拋錯交呼叫端; 回傳Promise之reject被吞', async function() {
            let n = 0
            let ee = {
                removeListener: () => {
                    throw new Error('r')
                }
            }
            let inc = () => {
                n += 1
            }
            callListenerEntry(ee, 'a', { fn: inc, context: null, once: true }, [])
            assert.strictEqual(n, 1)
            let bad = () => {
                throw new Error('sync')
            }
            assert.throws(() => callListenerEntry(ee, 'a', { fn: bad, context: null, once: false }, []), /sync/)
            let unhandled = []
            let onU = (r) => unhandled.push(r)
            process.on('unhandledRejection', onU)
            try {
                callListenerEntry(ee, 'a', { fn: () => Promise.reject(new Error('async')), context: null, once: false }, [])
                for (let k = 0; k < 3; k++) {
                    await new Promise((resolve) => setImmediate(resolve))
                }
            }
            finally {
                process.off('unhandledRejection', onU)
            }
            assert.deepStrictEqual(unhandled, [])
        })

    })

})
