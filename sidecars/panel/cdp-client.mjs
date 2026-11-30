/**
 * 零依赖本机回环 CDP（Chrome DevTools Protocol）传输与调试目标发现客户端。
 *
 * @author Ateng
 * @since 2026-11-30
 */

import { createHash, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import { get as httpGet } from 'node:http';
import { createConnection } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseValidPort } from './store.mjs';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const DEFAULT_CDP_PORT = 9222;
const HTTP_TIMEOUT_MS = 2000;
const WS_CONNECT_TIMEOUT_MS = 3000;
const RPC_DEFAULT_TIMEOUT_MS = 4000;
const MAX_HTTP_BODY_BYTES = 2 * 1024 * 1024;
const MAX_WS_FRAME_BYTES = 8 * 1024 * 1024;
const EXCLUDED_URL_RE = /^(?:devtools|chrome-extension|chrome|edge|vscode-webview|about|data|blob):/i;
const EXCLUDED_TITLE_RE = /^(?:DevTools|Developer Tools|Token Lens)(?:\s|-|$)/i;

/**
 * 校验并解析仅允许本机回环的 ws:// WebSocket 调试地址。
 *
 * @param {string} rawUrl 原始 WebSocket URL
 * @return {{ hostname: string, port: number, path: string }|null}
 */
export function parseLoopbackWsUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'ws:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!LOOPBACK_HOSTS.has(host)) return null;
    const port = Number(parsed.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    const cleanHost = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
    return {
      hostname: cleanHost,
      port,
      path: `${parsed.pathname || '/'}${parsed.search || ''}`,
    };
  } catch {
    return null;
  }
}

/**
 * 解析 Electron / Chromium DevToolsActivePort 文件内容。
 *
 * @param {string} text 文件文本
 * @return {{ port: number, browserPath: string|null }|null}
 */
export function parseDevToolsActivePortText(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return null;
  const port = parseValidPort(lines[0]);
  if (!port) return null;
  const browserPath = lines[1] && lines[1].startsWith('/') ? lines[1] : null;
  return { port, browserPath };
}

/**
 * 推导当前操作系统下 Antigravity 可能存放 DevToolsActivePort 的用户数据目录列表。
 *
 * @param {object} [opts] 路径选项
 * @param {string} [opts.platform=process.platform] 平台标识
 * @param {NodeJS.ProcessEnv} [opts.env=process.env] 环境变量
 * @param {string} [opts.home=homedir()] 用户主目录
 * @param {string} [opts.productName='antigravity'] 产品目录名
 * @return {string[]}
 */
export function resolveAntigravityUserDataDirs({
  platform = process.platform,
  env = process.env,
  home = homedir(),
  productName = 'antigravity',
} = {}) {
  const names = productName === 'antigravity-ide'
    ? ['Antigravity IDE', 'Antigravity']
    : ['Antigravity', 'Antigravity IDE'];

  const roots = [];
  if (platform === 'win32') {
    const appData = env.APPDATA || join(home, 'AppData', 'Roaming');
    for (const name of names) roots.push(join(appData, name));
  } else if (platform === 'darwin') {
    const appSupport = join(home, 'Library', 'Application Support');
    for (const name of names) roots.push(join(appSupport, name));
  } else {
    const xdgConfig = env.XDG_CONFIG_HOME || join(home, '.config');
    for (const name of names) roots.push(join(xdgConfig, name));
  }
  return [...new Set(roots)];
}

/**
 * 判断 CDP Target 是否属于可注入的 Antigravity 主窗口页面。
 *
 * @param {object} target /json/list 返回的 Target 对象
 * @return {boolean}
 */
export function isMainAntigravityPageTarget(target) {
  if (!target || typeof target !== 'object') return false;
  if (target.type !== 'page') return false;
  if (!parseLoopbackWsUrl(target.webSocketDebuggerUrl)) return false;

  const url = typeof target.url === 'string' ? target.url.trim() : '';
  const title = typeof target.title === 'string' ? target.title.trim() : '';
  if (EXCLUDED_URL_RE.test(url)) return false;
  if (title && EXCLUDED_TITLE_RE.test(title)) return false;
  return true;
}

/**
 * 通过本机 HTTP /json/list 拉取当前调试端口下的目标列表。
 *
 * @param {number} port 本机回环调试端口
 * @param {number} [timeoutMs=HTTP_TIMEOUT_MS] 请求超时毫秒数
 * @return {Promise<Array<object>>}
 */
export function fetchLoopbackTargets(port, timeoutMs = HTTP_TIMEOUT_MS) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return Promise.resolve([]);
  }
  return new Promise((resolve, reject) => {
    const req = httpGet(
      {
        hostname: '127.0.0.1',
        port,
        path: '/json/list',
        agent: false,
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`CDP /json/list HTTP ${res.statusCode}`));
          return;
        }
        const chunks = [];
        let totalBytes = 0;
        let settled = false;
        const fail = (err) => {
          if (settled) return;
          settled = true;
          req.destroy();
          reject(err);
        };
        res.on('error', fail);
        res.on('data', (chunk) => {
          totalBytes += chunk.length;
          if (totalBytes > MAX_HTTP_BODY_BYTES) {
            fail(new Error('CDP /json/list payload too large'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (settled) return;
          settled = true;
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            resolve(Array.isArray(parsed) ? parsed : []);
          } catch (err) {
            reject(err);
          }
        });
      },
    );
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`CDP /json/list timeout on port ${port}`));
    });
  });
}

/**
 * 按“显式配置/环境变量 -> DevToolsActivePort -> 默认端口 9222”三级有限探测可用 CDP 端口与主窗口目标。
 *
 * @param {object} [opts] 探测参数
 * @param {number|null} [opts.explicitPort=null] 用户偏好配置的显式端口
 * @param {NodeJS.ProcessEnv} [opts.env=process.env] 环境变量
 * @param {string[]} [opts.userDataDirs] 用户数据目录候选列表
 * @param {string} [opts.productName='antigravity'] 产品目录名
 * @param {Function} [opts.readFileFn] 文件读取注入（用于单测）
 * @param {Function} [opts.fetchTargetsFn] 目标列表拉取注入（用于单测）
 * @return {Promise<{ port: number|null, source: string|null, targets: Array<object> }>}
 */
export async function discoverCdpTargets({
  explicitPort = null,
  env = process.env,
  userDataDirs = null,
  productName = 'antigravity',
  readFileFn = (path) => readFile(path, 'utf8'),
  fetchTargetsFn = fetchLoopbackTargets,
} = {}) {
  const candidates = [];
  const seenPorts = new Set();
  const addCandidate = (port, source) => {
    const valid = parseValidPort(port);
    if (!valid || seenPorts.has(valid)) return;
    seenPorts.add(valid);
    candidates.push({ port: valid, source });
  };

  addCandidate(explicitPort, 'preference');
  addCandidate(env?.ANTIGRAVITY_CDP_PORT, 'env');
  addCandidate(env?.REMOTE_DEBUGGING_PORT, 'env');

  const dirs = Array.isArray(userDataDirs)
    ? userDataDirs
    : resolveAntigravityUserDataDirs({ env, productName });

  for (const dir of dirs) {
    try {
      const content = await readFileFn(join(dir, 'DevToolsActivePort'));
      const parsed = parseDevToolsActivePortText(content);
      if (parsed) addCandidate(parsed.port, 'DevToolsActivePort');
    } catch {
      // 文件不存在或无权限读取时静默跳过
    }
  }

  addCandidate(DEFAULT_CDP_PORT, 'default');

  for (const cand of candidates) {
    try {
      const rawTargets = await fetchTargetsFn(cand.port);
      if (!Array.isArray(rawTargets)) continue;
      const filtered = rawTargets.filter(isMainAntigravityPageTarget);
      if (filtered.length > 0 || rawTargets.length > 0) {
        return { port: cand.port, source: cand.source, targets: filtered };
      }
    } catch {
      // 当前候选端口不可达时继续下一候选
    }
  }

  return { port: null, source: null, targets: [] };
}

/**
 * 将载荷编码为带掩码的 RFC 6455 客户端数据帧。
 *
 * @param {object} opts 帧参数
 * @param {number} [opts.opcode=0x1] WebSocket 操作码
 * @param {Buffer|string} [opts.payload=Buffer.alloc(0)] 载荷数据
 * @param {Buffer} [opts.maskKey] 4 字节掩码密钥（默认随机生成）
 * @return {Buffer}
 */
export function encodeWebSocketFrame({ opcode = 0x1, payload = Buffer.alloc(0), maskKey = null } = {}) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
  const len = body.length;
  const key = Buffer.isBuffer(maskKey) && maskKey.length === 4 ? maskKey : randomBytes(4);

  let headerLen = 2;
  if (len >= 126 && len < 65536) headerLen = 4;
  else if (len >= 65536) headerLen = 10;

  const frame = Buffer.allocUnsafe(headerLen + 4 + len);
  frame[0] = 0x80 | (opcode & 0x0f);
  let offset = 2;
  if (len < 126) {
    frame[1] = 0x80 | len;
  } else if (len < 65536) {
    frame[1] = 0x80 | 126;
    frame.writeUInt16BE(len, 2);
    offset = 4;
  } else {
    frame[1] = 0x80 | 127;
    frame.writeBigUInt64BE(BigInt(len), 2);
    offset = 10;
  }

  key.copy(frame, offset);
  offset += 4;
  for (let i = 0; i < len; i++) {
    frame[offset + i] = body[i] ^ key[i & 3];
  }
  return frame;
}

/**
 * 有状态 RFC 6455 服务端帧解码器，支持 TCP 半包拼接、控制帧穿插与分片合帧。
 */
export class WebSocketFrameDecoder {
  #buffer = Buffer.alloc(0);
  #fragments = [];
  #fragmentOpcode = null;
  #fragmentBytes = 0;
  #maxBytes;

  /**
   * @param {number} [maxBytes=MAX_WS_FRAME_BYTES] 单消息最大字节数上限
   */
  constructor(maxBytes = MAX_WS_FRAME_BYTES) {
    this.#maxBytes = maxBytes;
  }

  /**
   * 喂入新到达的 TCP 字节块并输出所有已闭合的完整帧（控制帧或合并后的数据帧）。
   *
   * @param {Buffer} chunk 原始字节流块
   * @return {Array<{ opcode: number, payload: Buffer }>}
   */
  push(chunk) {
    if (!chunk || chunk.length === 0) return [];
    this.#buffer = this.#buffer.length > 0 ? Buffer.concat([this.#buffer, chunk]) : Buffer.from(chunk);
    const messages = [];

    while (this.#buffer.length >= 2) {
      const b0 = this.#buffer[0];
      const b1 = this.#buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;

      if (len === 126) {
        if (this.#buffer.length < 4) break;
        len = this.#buffer.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (this.#buffer.length < 10) break;
        const bigLen = this.#buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(this.#maxBytes)) {
          throw new Error('WebSocket frame exceeds max allowed bytes');
        }
        len = Number(bigLen);
        offset = 10;
      }

      if (len > this.#maxBytes) {
        throw new Error('WebSocket frame exceeds max allowed bytes');
      }

      const maskLen = masked ? 4 : 0;
      const totalLen = offset + maskLen + len;
      if (this.#buffer.length < totalLen) break;

      let payload = Buffer.from(this.#buffer.subarray(offset + maskLen, totalLen));
      if (masked) {
        const maskKey = this.#buffer.subarray(offset, offset + 4);
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= maskKey[i & 3];
        }
      }
      this.#buffer = this.#buffer.subarray(totalLen);

      // RFC 6455 允许控制帧（Ping/Pong/Close）穿插在分片消息中间
      if ((opcode & 0x08) !== 0) {
        messages.push({ opcode, payload });
        continue;
      }

      if (opcode !== 0x0) {
        if (fin) {
          messages.push({ opcode, payload });
        } else {
          this.#fragmentOpcode = opcode;
          this.#fragments = [payload];
          this.#fragmentBytes = payload.length;
        }
        continue;
      }

      // Continuation frame (opcode === 0x0)
      if (this.#fragmentOpcode === null) continue;
      this.#fragmentBytes += payload.length;
      if (this.#fragmentBytes > this.#maxBytes) {
        throw new Error('Fragmented WebSocket message exceeds max allowed bytes');
      }
      this.#fragments.push(payload);
      if (fin) {
        messages.push({
          opcode: this.#fragmentOpcode,
          payload: Buffer.concat(this.#fragments),
        });
        this.#fragmentOpcode = null;
        this.#fragments = [];
        this.#fragmentBytes = 0;
      }
    }

    return messages;
  }
}

/**
 * 轻量单目标 CDP WebSocket JSON-RPC 会话客户端（严格限定本机回环连接）。
 */
export class CdpClient extends EventEmitter {
  #socket;
  #decoder = new WebSocketFrameDecoder();
  #pending = new Map();
  #nextId = 1;
  #closed = false;

  /**
   * 基于已建立的 WebSocket 升级后 TCP Socket 初始化 CDP 会话。
   *
   * @param {import('node:net').Socket} socket 已升级的底层回环 Socket
   * @param {Buffer} [initialBytes=Buffer.alloc(0)] 握手响应附带的剩余预读字节
   */
  constructor(socket, initialBytes = Buffer.alloc(0)) {
    super();
    this.#socket = socket;
    socket.on('data', (chunk) => this.#onData(chunk));
    socket.on('error', (err) => this.#failAll(err));
    socket.on('close', () => this.#onClose());
    if (initialBytes.length > 0) {
      this.#onData(initialBytes);
    }
  }

  /**
   * 连接至本机回环 CDP 页面 WebSocket 调试地址。
   *
   * @param {string} wsUrl ws://127.0.0.1:<port>/devtools/page/...
   * @param {{ timeoutMs?: number }} [opts] 连接参数
   * @return {Promise<CdpClient>}
   */
  static connect(wsUrl, { timeoutMs = WS_CONNECT_TIMEOUT_MS } = {}) {
    const target = parseLoopbackWsUrl(wsUrl);
    if (!target) {
      return Promise.reject(new Error(`Refusing non-loopback or invalid CDP URL: ${wsUrl}`));
    }

    return new Promise((resolve, reject) => {
      const wsKey = randomBytes(16).toString('base64');
      const expectedAccept = createHash('sha1').update(`${wsKey}${WS_GUID}`).digest('base64');
      const socket = createConnection({ host: target.hostname, port: target.port });
      let settled = false;
      let headerBuf = Buffer.alloc(0);

      const timer = setTimeout(() => {
        fail(new Error('CDP WebSocket handshake timeout'));
      }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();

      const cleanupHandshake = () => {
        clearTimeout(timer);
        socket.removeListener('data', onHandshakeData);
        socket.removeListener('error', onHandshakeError);
        socket.removeListener('close', onHandshakeClose);
      };

      const fail = (err) => {
        if (settled) return;
        settled = true;
        cleanupHandshake();
        socket.destroy();
        reject(err);
      };

      const onHandshakeError = (err) => fail(err);
      const onHandshakeClose = () => fail(new Error('CDP socket closed during handshake'));

      const onHandshakeData = (chunk) => {
        headerBuf = Buffer.concat([headerBuf, chunk]);
        const headerEnd = headerBuf.indexOf('\r\n\r\n');
        if (headerEnd < 0) {
          if (headerBuf.length > 16 * 1024) fail(new Error('CDP handshake header too large'));
          return;
        }
        const headerText = headerBuf.subarray(0, headerEnd).toString('utf8');
        const rest = headerBuf.subarray(headerEnd + 4);
        const statusLine = headerText.split('\r\n')[0] || '';
        if (!/^HTTP\/1\.1\s+101\b/i.test(statusLine)) {
          fail(new Error(`CDP handshake failed: ${statusLine}`));
          return;
        }
        const acceptMatch = headerText.match(/^Sec-WebSocket-Accept:\s*(.+)$/im);
        if (!acceptMatch || acceptMatch[1].trim() !== expectedAccept) {
          fail(new Error('Invalid Sec-WebSocket-Accept from CDP target'));
          return;
        }

        settled = true;
        cleanupHandshake();
        resolve(new CdpClient(socket, rest));
      };

      socket.on('error', onHandshakeError);
      socket.on('close', onHandshakeClose);
      socket.on('data', onHandshakeData);
      socket.on('connect', () => {
        const hostHeader = target.hostname.includes(':') ? `[${target.hostname}]:${target.port}` : `${target.hostname}:${target.port}`;
        const reqLines = [
          `GET ${target.path} HTTP/1.1`,
          `Host: ${hostHeader}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${wsKey}`,
          'Sec-WebSocket-Version: 13',
          '',
          '',
        ];
        socket.write(reqLines.join('\r\n'));
      });
    });
  }

  /**
   * 发送 CDP JSON-RPC 命令并等待对应响应。
   *
   * @param {string} method CDP 方法名
   * @param {object} [params={}] 参数对象
   * @param {number} [timeoutMs=RPC_DEFAULT_TIMEOUT_MS] 超时毫秒数
   * @return {Promise<object>}
   */
  send(method, params = {}, timeoutMs = RPC_DEFAULT_TIMEOUT_MS) {
    if (this.#closed) {
      return Promise.reject(new Error('CDP client closed'));
    }
    const id = this.#nextId++;
    const payload = JSON.stringify({ id, method, params });

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`CDP ${method} timeout`));
      }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();

      this.#pending.set(id, { resolve, reject, timer });
      try {
        this.#socket.write(encodeWebSocketFrame({ opcode: 0x1, payload }));
      } catch (err) {
        clearTimeout(timer);
        this.#pending.delete(id);
        reject(err);
      }
    });
  }

  /**
   * 主动关闭 CDP 会话并释放底层 Socket。
   */
  close() {
    if (this.#closed) return;
    this.#closed = true;
    try {
      this.#socket.write(encodeWebSocketFrame({ opcode: 0x8, payload: Buffer.alloc(0) }));
    } catch {
      // 忽略关闭帧写入错误
    }
    this.#socket.destroy();
    this.#failAll(new Error('CDP client closed'));
  }

  get isClosed() {
    return this.#closed;
  }

  #onData(chunk) {
    let frames;
    try {
      frames = this.#decoder.push(chunk);
    } catch (err) {
      this.#failAll(err);
      this.close();
      return;
    }

    for (const frame of frames) {
      if (frame.opcode === 0x8) {
        this.close();
        return;
      }
      if (frame.opcode === 0x9) {
        try {
          this.#socket.write(encodeWebSocketFrame({ opcode: 0xa, payload: frame.payload }));
        } catch {
          // 忽略 PONG 写入失败
        }
        continue;
      }
      if (frame.opcode !== 0x1) continue;

      let msg;
      try {
        msg = JSON.parse(frame.payload.toString('utf8'));
      } catch {
        continue;
      }

      if (Number.isInteger(msg?.id)) {
        const entry = this.#pending.get(msg.id);
        if (!entry) continue;
        this.#pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) {
          entry.reject(new Error(msg.error.message || `CDP error ${msg.error.code ?? ''}`.trim()));
        } else {
          entry.resolve(msg.result || {});
        }
      } else if (typeof msg?.method === 'string') {
        this.emit('event', { method: msg.method, params: msg.params || {} });
      }
    }
  }

  #failAll(err) {
    for (const [id, entry] of this.#pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this.#pending.delete(id);
    }
  }

  #onClose() {
    const wasClosed = this.#closed;
    this.#closed = true;
    this.#failAll(new Error('CDP connection closed'));
    if (!wasClosed) {
      this.emit('close');
    }
  }
}
