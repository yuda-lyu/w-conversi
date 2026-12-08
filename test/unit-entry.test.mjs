import assert from 'assert'
import * as nsServer from '../src/WConversiServer.mjs'
import * as nsClient from '../src/WConversiClient.mjs'
import * as nsCore from '../src/WConversiCore.mjs'


//建置入口(4.1: WConversiServer(opt)、WConversiClient(opt)為建構子; package.json之main與README之瀏覽器用法皆取dist之UMD):
//入口模組只可有default匯出. 另有具名匯出時, rollup產出之UMD其module.exports(瀏覽器為window['w-conversi-client'])
//為{ default, ... }之物件而非建構子, new即拋錯
//WConversiCore為函數組之入口(R12): 只有具名匯出, 無default


describe('unit-entry', function() {

    it('WConversiCore.mjs只有具名匯出, 無default(帳本R12; 混用即建置失敗)', function() {
        assert.ok(!('default' in nsCore))
        assert.ok(Object.keys(nsCore).length > 0)
    })

    for (let [name, ns] of [['WConversiServer', nsServer], ['WConversiClient', nsClient]]) {
        it(`${name}.mjs只有default匯出且為函數; parseOpt為其靜態屬性(4.4: 供測試)`, function() {
            assert.deepStrictEqual(Object.keys(ns), ['default'])
            assert.strictEqual(typeof ns.default, 'function')
            assert.strictEqual(typeof ns.default.parseOpt, 'function')
        })
    }

})
