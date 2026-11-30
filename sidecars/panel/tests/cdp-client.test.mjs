/**
 * cdp-client.mjs 单元测试：覆盖回环安全校验、DevToolsActivePort 解析、Target 过滤、RFC 6455 帧编解码及本地握手通信。
 *
 * @author Ateng
 * @since 2026-11-30
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import {
  CdpClient,
  WebSocketFrameDecoder,
  discoverCdpTargets,
  encodeWebSocketFrame,
  isMainAntigravityPageTarget,
  parseDevToolsActivePortText,
  parseLoopbackWsUrl,
} from '../cdp-client.mjs';

function encodeServerFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x80 | opcode, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

function decodeClientFrame(buf) {
  const opcode = buf[0] & 0x0f;
  const masked = (buf[1] & 0x80) !== 0;
  let len = buf[1] & 0x7f;
  let offset = 2;
  if (len === 126) {
    len = buf.readUInt16BE(offset);
    offset += 2;
  } else if (len === 127) {
    len = Number(buf.readBigUInt64BE(offset));
    offset += 8;
  }
  const maskKey = masked ? buf.subarray(offset, offset + 4) : null;
  if (masked) offset += 4;
  const payload = Buffer.from(buf.subarray(offset, offset + len));
  if (maskKey) {
    for (let i = 0; i < payload.length; i++) {
      payload[i] ^= maskKey[i % 4];
    }
  }
  return { opcode, masked, payload, totalLen: offset + len };
}

test('parseLoopbackWsUrl 仅允许本机回环地址并拒绝远端或非 ws 协议', () => {
  assert.deepEqual(parseLoopbackWsUrl('ws://127.0.0.1:9222/devtools/page/1'), {
    hostname: '127.0.0.1',
    port: 9222,
    path: '/devtools/page/1',
  });
  assert.equal(parseLoopbackWsUrl('ws://localhost:9222/devtools/page/1')?.hostname, 'localhost');
  assert.equal(parseLoopbackWsUrl('ws://[::1]:9222/devtools/page/1')?.hostname, '::1');

  assert.equal(parseLoopbackWsUrl('ws://192.168.1.50:9222/devtools/page/1'), null);
  assert.equal(parseLoopbackWsUrl('ws://evil.example.com:9222/devtools/page/1'), null);
  assert.equal(parseLoopbackWsUrl('wss://127.0.0.1:9222/devtools/page/1'), null);
  assert.equal(parseLoopbackWsUrl('http://127.0.0.1:9222/json'), null);
});

test('parseDevToolsActivePortText 与 isMainAntigravityPageTarget 精确过滤调试目标', () => {
  assert.deepEqual(parseDevToolsActivePortText('9333\n/devtools/browser/abc-123\n'), {
    port: 9333,
    browserPath: '/devtools/browser/abc-123',
  });
  assert.equal(parseDevToolsActivePortText('not-a-port\n'), null);
  assert.equal(parseDevToolsActivePortText('99999\n'), null);

  assert.equal(
    isMainAntigravityPageTarget({
      type: 'page',
      title: 'Antigravity - Workspace',
      url: 'vscode-file://vscode-app/workbench.html',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/A1',
    }),
    true,
  );
  // 排除 DevTools、webview、iframe、Sidecar 面板自身与远端地址
  assert.equal(
    isMainAntigravityPageTarget({
      type: 'page',
      title: 'DevTools - vscode-file://workbench.html',
      url: 'devtools://devtools/bundled/inspector.html',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/D1',
    }),
    false,
  );
  assert.equal(
    isMainAntigravityPageTarget({
      type: 'webview',
      title: 'Token Lens',
      url: 'vscode-webview://1234/index.html',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/W1',
    }),
    false,
  );
  assert.equal(
    isMainAntigravityPageTarget({
      type: 'page',
      title: 'Token Lens',
      url: 'http://127.0.0.1:41234/',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/S1',
    }),
    false,
  );
  assert.equal(
    isMainAntigravityPageTarget({
      type: 'page',
      title: 'Remote Page',
      url: 'vscode-file://vscode-app/workbench.html',
      webSocketDebuggerUrl: 'ws://10.0.0.8:9222/devtools/page/R1',
    }),
    false,
  );
});

test('RFC 6455 编解码支持 client mask、扩展长度、分片合帧与半包拼接', () => {
  const maskKey = Buffer.from([0x11, 0x22, 0x33, 0x44]);
  const encoded = encodeWebSocketFrame({
    opcode: 0x1,
    payload: Buffer.from('{"id":1}', 'utf8'),
    maskKey,
  });
  const decodedClient = decodeClientFrame(encoded);
  assert.equal(decodedClient.opcode, 0x1);
  assert.equal(decodedClient.masked, true);
  assert.equal(decodedClient.payload.toString('utf8'), '{"id":1}');

  // 服务端分片帧 + 大于 126 字节载荷 + 拆包喂入解码器
  const longText = 'A'.repeat(400);
  const f1 = Buffer.concat([Buffer.from([0x01, 126, 0, 200]), Buffer.from(longText.slice(0, 200))]);
  const f2 = Buffer.concat([Buffer.from([0x80, 126, 0, 200]), Buffer.from(longText.slice(200))]);
  const ping = encodeServerFrame(0x9, Buffer.from('hi'));
  const combined = Buffer.concat([f1, ping, f2]);

  const decoder = new WebSocketFrameDecoder();
  const events = [];
  for (let i = 0; i < combined.length; i += 17) {
    events.push(...decoder.push(combined.subarray(i, i + 17)));
  }

  assert.equal(events.length, 2);
  assert.equal(events[0].opcode, 0x9);
  assert.equal(events[0].payload.toString('utf8'), 'hi');
  assert.equal(events[1].opcode, 0x1);
  assert.equal(events[1].payload.toString('utf8'), longText);
});

test('discoverCdpTargets 按显式端口 -> DevToolsActivePort -> 9222 顺序探测并过滤目标', async () => {
  const probedPorts = [];
  const res = await discoverCdpTargets({
    explicitPort: null,
    env: {},
    userDataDirs: ['/fake/antigravity'],
    readFileFn: async (p) => {
      if (p.includes('DevToolsActivePort')) return '9335\n/devtools/browser/1\n';
      throw new Error('ENOENT');
    },
    fetchTargetsFn: async (port) => {
      probedPorts.push(port);
      if (port === 9335) {
        return [
          {
            id: 'page-1',
            type: 'page',
            title: 'Antigravity',
            url: 'vscode-file://vscode-app/workbench.html',
            webSocketDebuggerUrl: 'ws://127.0.0.1:9335/devtools/page/page-1',
          },
          {
            id: 'devtools-1',
            type: 'page',
            title: 'DevTools',
            url: 'devtools://devtools/bundled/inspector.html',
            webSocketDebuggerUrl: 'ws://127.0.0.1:9335/devtools/page/devtools-1',
          },
        ];
      }
      return [];
    },
  });

  assert.deepEqual(probedPorts, [9335]);
  assert.equal(res.port, 9335);
  assert.equal(res.source, 'DevToolsActivePort');
  assert.equal(res.targets.length, 1);
  assert.equal(res.targets[0].id, 'page-1');
});

test('CdpClient 完成真实本机回环 WebSocket 握手、RPC 收发、事件推送与 PING 自动回复', async () => {
  const server = createServer();
  const sockets = new Set();
  const receivedFromClient = [];

  server.on('upgrade', (req, socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    const key = req.headers['sec-websocket-key'];
    const accept = createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');

    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '',
        '',
      ].join('\r\n'),
    );

    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const frame = decodeClientFrame(buf);
        if (buf.length < frame.totalLen) break;
        buf = buf.subarray(frame.totalLen);
        if (frame.opcode === 0x8) {
          socket.end();
          return;
        }
        if (frame.opcode === 0xa) {
          receivedFromClient.push({ type: 'pong', text: frame.payload.toString('utf8') });
          continue;
        }
        if (frame.opcode === 0x1) {
          const msg = JSON.parse(frame.payload.toString('utf8'));
          receivedFromClient.push({ type: 'rpc', msg });
          if (msg.method === 'Runtime.addBinding') {
            socket.write(encodeServerFrame(0x1, Buffer.from(JSON.stringify({ id: msg.id, result: {} }))));
            // 随后主动推一条绑定事件和一次 PING
            socket.write(
              encodeServerFrame(
                0x1,
                Buffer.from(
                  JSON.stringify({
                    method: 'Runtime.bindingCalled',
                    params: { name: '__tokenLensCall', payload: '{"reqId":"1"}' },
                  }),
                ),
              ),
            );
            socket.write(encodeServerFrame(0x9, Buffer.from('hb')));
          } else {
            socket.write(encodeServerFrame(0x1, Buffer.from(JSON.stringify({ id: msg.id, result: { ok: true } }))));
          }
        }
      }
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const client = await CdpClient.connect(`ws://127.0.0.1:${port}/devtools/page/test`);
    const events = [];
    client.on('event', (evt) => events.push(evt));

    const res = await client.send('Runtime.addBinding', { name: '__tokenLensCall' });
    assert.deepEqual(res, {});

    // 等待服务端推送事件与 PING/PONG 交换完成
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(events.length, 1);
    assert.equal(events[0].method, 'Runtime.bindingCalled');
    assert.equal(events[0].params.name, '__tokenLensCall');
    assert.ok(receivedFromClient.some((item) => item.type === 'pong' && item.text === 'hb'));

    client.close();
  } finally {
    for (const s of sockets) s.destroy();
    await new Promise((resolve) => server.close(resolve));
  }
});
