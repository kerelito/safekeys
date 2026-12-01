const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter, once } = require('node:events');
const { WebSocket } = require('ws');
const { attachDeviceWebSocketTransport } = require('../server/services/deviceWebSocketTransport');

test('return command reaches ESP32 after tag verification result', async () => {
  const service = new EventEmitter();
  const pending = [{ id: 'return-action', type: 'RETURN_ITEM', locker: 2 }];
  service.getDeviceConfig = async () => ({ configVersion: 1 });
  service.markDeviceDisconnected = async () => {};
  service.deliverPendingRemoteActions = async () => pending.splice(0);
  service.processDeviceEnvelope = async envelope => {
    if (envelope.type === 'tag.verify') {
      service.emit('remote-action-queued');
      await new Promise(resolve => setTimeout(resolve, 10));
      return { tagVerification: { returnStarted: true } };
    }
    return { ok: true };
  };
  const server = http.createServer();
  const transport = attachDeviceWebSocketTransport(server, service, { deviceApiKey: 'test-device-key' });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/device/ws?deviceId=esp32-main`, {
    headers: { 'x-device-key': 'test-device-key' }
  });
  try {
    await once(ws, 'open');
    const received = [];
    const commandReceived = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Return command was not delivered')), 2000);
      ws.on('message', raw => {
        const type = JSON.parse(raw.toString()).type;
        received.push(type);
        if (type === 'commands') { clearTimeout(timer); resolve(); }
      });
    });
    ws.send(JSON.stringify({ type: 'tag.verify', deviceId: 'esp32-main', messageId: 'scan-1', seq: 1,
      payload: { tagId: 'A1B2C3D4' } }));
    await commandReceived;
    assert.ok(received.includes('tag.verify.result'), received.join(', '));
    assert.ok(received.indexOf('tag.verify.result') < received.indexOf('commands'), received.join(', '));
  } finally {
    ws.close();
    await once(ws, 'close');
    transport.close();
    await new Promise(resolve => server.close(resolve));
  }
});
