//socket.io 封包守門(兩端共用): 於 engine.io 之 'packet' 事件(早於 socket.io 解碼器之 'data')檢查 socket.io-parser 之字串標頭,
//BINARY_EVENT 之附件數須恰為 1 且事件名須為 'wcv:c', 不得有 BINARY_ACK; 不合者於緩衝任何附件之前即判為違規(呼叫端斷線).
//socket.io-parser 4.2.4 之附件數無上限(index.js:191-200,304-313), 故不能交給其解碼器.
//字串標頭格式(socket.io-parser encodeAsString): `<type>[<attachments>-][<nsp>,][<id>][<json>]`


//檢查一個 engine.io 封包, 回傳 true 代表可放行
function checkPacket(packet) {
    try {
        if (!packet || packet.type !== 'message') {
            return true
        }
        let d = packet.data
        if (typeof d !== 'string') {
            return true //二進位附件: 無對應標頭者由解碼器拒絕(拋錯即斷線)
        }
        let c = d.charAt(0)
        if (c === '6') {
            return false //BINARY_ACK: 本協定之 ack 皆不含二進位
        }
        if (c !== '5') {
            return true
        }
        //BINARY_EVENT: 附件數
        let i = 1
        let s = ''
        while (i < d.length && i < 24 && d.charAt(i) >= '0' && d.charAt(i) <= '9') {
            s += d.charAt(i)
            i += 1
        }
        if (s === '' || d.charAt(i) !== '-' || Number(s) !== 1) {
            return false
        }
        i += 1
        //命名空間(本套件只用預設之 '/', 帶其他命名空間者不放行)
        if (d.charAt(i) === '/') {
            return false
        }
        //ack id
        while (i < d.length && d.charAt(i) >= '0' && d.charAt(i) <= '9') {
            i += 1
        }
        return d.startsWith('["wcv:c",', i)
    }
    catch (err) {
        return false
    }
}


export { checkPacket }
export default checkPacket
