/**
 * inline-turn-receipt.js 单元测试：验证相对时间解析、宁缺毋滥对齐防错位、DOM 锚点识别、浮层防误触交互与启停清理。
 *
 * @author Ateng
 * @since 2026-12-01
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const RECEIPT_PATH = join(__dirname, '..', 'inline-turn-receipt.js');

function createFakeStyle() {
  const map = new Map();
  return {
    get display() {
      return map.get('display') || '';
    },
    set display(v) {
      map.set('display', String(v));
    },
    width: '',
  };
}

function matchesSimpleSelector(el, sel) {
  if (sel === '*') return true;
  return sel.split(',').some((rawPart) => {
    const p = rawPart.trim();
    if (!p) return false;
    if (p.startsWith('.')) return el.className.split(/\s+/).includes(p.slice(1));
    if (/^[a-z0-9]+$/i.test(p)) return el.tagName === p.toUpperCase();
    if (p === '[role="button"]') return el.getAttribute('role') === 'button';
    if (p === '[data-tl-turn-receipt]') return el.getAttribute('data-tl-turn-receipt') !== null;
    if (p === '[data-tl-turn-receipt="1"]') return el.getAttribute('data-tl-turn-receipt') === '1';
    if (p === '[data-message-id]') return el.getAttribute('data-message-id') !== null;
    if (p.includes('assistant-message') && /assistant[-_]?message/i.test(el.getAttribute('data-testid') || '')) return true;
    if (p.includes('user-message') && /user[-_]?message/i.test(el.getAttribute('data-testid') || '')) return true;
    if (p.includes('conversation-turn') && /conversation[-_]?turn/i.test(el.getAttribute('data-testid') || '')) return true;
    return false;
  });
}

function createFakeElement(tagName, { id = '', className = '', text = '', attrs = {} } = {}) {
  const el = {
    tagName: tagName.toUpperCase(),
    nodeType: 1,
    id,
    className,
    style: createFakeStyle(),
    children: [],
    parentElement: null,
    shadowRoot: null,
    offsetParent: {},
    _text: text,
    _attrs: new Map(Object.entries(attrs)),
    _listeners: new Map(),
    get childNodes() {
      return this.children;
    },
    get nextSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 ? this.parentElement.children[idx + 1] || null : null;
    },
    get textContent() {
      if (this.children.length === 0) return this._text;
      return this._text + this.children.map((c) => c.textContent).join('');
    },
    set textContent(v) {
      this._text = String(v ?? '');
      this.children = [];
    },
    classList: {
      add(...cls) {
        const cur = new Set(el.className.split(/\s+/).filter(Boolean));
        cls.forEach((c) => cur.add(c));
        el.className = [...cur].join(' ');
      },
      remove(...cls) {
        const drop = new Set(cls);
        el.className = el.className.split(/\s+/).filter((c) => c && !drop.has(c)).join(' ');
      },
      toggle(c, force) {
        const has = this.contains(c);
        const next = force === undefined ? !has : Boolean(force);
        if (next) this.add(c);
        else this.remove(c);
      },
      contains(c) {
        return el.className.split(/\s+/).includes(c);
      },
    },
    getAttribute(k) {
      return this._attrs.get(k) ?? null;
    },
    setAttribute(k, v) {
      this._attrs.set(k, String(v));
    },
    closest(sel) {
      let cur = this;
      while (cur) {
        if (matchesSimpleSelector(cur, sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    append(...nodes) {
      for (const n of nodes) this.appendChild(n);
    },
    appendChild(node) {
      if (node.parentElement) {
        const idx = node.parentElement.children.indexOf(node);
        if (idx >= 0) node.parentElement.children.splice(idx, 1);
      }
      node.parentElement = this;
      this.children.push(node);
      return node;
    },
    insertBefore(newNode, refNode) {
      if (newNode.parentElement) {
        const oldIdx = newNode.parentElement.children.indexOf(newNode);
        if (oldIdx >= 0) newNode.parentElement.children.splice(oldIdx, 1);
      }
      newNode.parentElement = this;
      const idx = refNode ? this.children.indexOf(refNode) : -1;
      if (idx >= 0) this.children.splice(idx, 0, newNode);
      else this.children.push(newNode);
      return newNode;
    },
    replaceChildren(...nodes) {
      for (const c of this.children) c.parentElement = null;
      this.children = [];
      this.append(...nodes);
    },
    remove() {
      if (!this.parentElement) return;
      const idx = this.parentElement.children.indexOf(this);
      if (idx >= 0) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
    },
    contains(target) {
      if (target === this) return true;
      return this.children.some((c) => c.contains(target));
    },
    attachShadow() {
      this.shadowRoot = createFakeElement('shadow-root');
      return this.shadowRoot;
    },
    addEventListener(evt, fn) {
      if (!this._listeners.has(evt)) this._listeners.set(evt, []);
      this._listeners.get(evt).push(fn);
    },
    dispatchEvent(evt) {
      for (const fn of this._listeners.get(evt.type) || []) {
        fn(evt);
      }
    },
    click() {
      this.dispatchEvent({ type: 'click', stopPropagation() {}, preventDefault() {}, target: this });
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (matchesSimpleSelector(child, sel)) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    },
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    },
  };
  return el;
}

function createFakeDocAndWin(body) {
  const docListeners = new Map();
  const copiedTexts = [];
  const doc = {
    body,
    documentElement: body,
    createElement: (tag) => createFakeElement(tag),
    contains: (node) => body.contains(node),
    addEventListener(evt, fn) {
      if (!docListeners.has(evt)) docListeners.set(evt, []);
      docListeners.get(evt).push(fn);
    },
    removeEventListener(evt, fn) {
      const list = docListeners.get(evt) || [];
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    emit(evt) {
      for (const fn of docListeners.get(evt.type) || []) fn(evt);
    },
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    querySelector: (sel) => body.querySelector(sel),
  };
  const win = {
    innerHeight: 900,
    document: doc,
    setTimeout,
    clearTimeout,
    navigator: {
      clipboard: {
        writeText: async (text) => {
          copiedTexts.push(text);
        },
      },
    },
  };
  return { doc, win, copiedTexts };
}

function loadReceiptModule() {
  const code = readFileSync(RECEIPT_PATH, 'utf8');
  const sandbox = {
    globalThis: null,
    console,
    setTimeout,
    clearTimeout,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    Promise,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox, { filename: 'inline-turn-receipt.js' });
  return sandbox.__tokenLensTurnReceipt;
}

function buildAssistantFooter({ timeText, iconLabels = ['Copy', 'Thumbs up', 'Thumbs down'], iconOnlyWithoutLabel = false } = {}) {
  const turnWrap = createFakeElement('div', { attrs: { 'data-message-id': `m-${Math.random()}` } });
  const content = createFakeElement('p', { text: '请执行测试。' });
  const footerRow = createFakeElement('div', { className: 'footer-row' });
  for (const lbl of iconLabels) {
    const btn = createFakeElement('button', iconOnlyWithoutLabel ? {} : { attrs: { 'aria-label': lbl } });
    btn.appendChild(createFakeElement('svg'));
    footerRow.appendChild(btn);
  }
  const timeEl = createFakeElement('span', { text: timeText });
  footerRow.appendChild(timeEl);
  turnWrap.append(content, footerRow);
  return { turnWrap, footerRow, timeEl };
}

test('parseRelativeAgeSec 与 isRelativeAgeCompatible 准确识别相对时间并拦截错位', () => {
  const mod = loadReceiptModule();
  assert.equal(mod.parseRelativeAgeSec('Just now'), 5);
  assert.equal(mod.parseRelativeAgeSec('刚刚'), 5);
  assert.equal(mod.parseRelativeAgeSec('8m ago'), 480);
  assert.equal(mod.parseRelativeAgeSec('12分钟前'), 720);
  assert.equal(mod.parseRelativeAgeSec('2h ago'), 7200);
  assert.equal(mod.parseRelativeAgeSec('3天前'), 3 * 86400);
  assert.equal(mod.parseRelativeAgeSec('Random text'), null);

  const now = Date.parse('2026-12-01T12:00:00Z');
  assert.equal(mod.isRelativeAgeCompatible(480, now - 495_000, now), true);
  assert.equal(mod.isRelativeAgeCompatible(480, now - 2_400_000, now), false); // 8m vs 40m -> 错位拦截
  assert.equal(mod.isRelativeAgeCompatible(5, now - 15_000, now), true);
  assert.equal(mod.isRelativeAgeCompatible(5, now - 600_000, now), false);
});

test('findAssistantFooterAnchors 精准锁定 AI 回复页脚并忽略侧栏、代码框与用户气泡', () => {
  const mod = loadReceiptModule();
  const body = createFakeElement('body');
  const sidebar = createFakeElement('nav', { className: 'sidebar' });
  const sideFooter = buildAssistantFooter({ timeText: '8m ago' });
  sidebar.appendChild(sideFooter.turnWrap);

  const chatPane = createFakeElement('main', { className: 'chat-pane' });
  const userBubble = createFakeElement('div', { attrs: { 'data-testid': 'user-message' } });
  const userRow = createFakeElement('div');
  const userBtn1 = createFakeElement('button', { attrs: { 'aria-label': 'Copy' } });
  const userBtn2 = createFakeElement('button', { attrs: { 'aria-label': 'Edit' } });
  userRow.append(userBtn1, userBtn2, createFakeElement('span', { text: '8m ago' }));
  userBubble.appendChild(userRow);

  const codeBlock = createFakeElement('pre');
  codeBlock.appendChild(createFakeElement('button', { attrs: { 'aria-label': 'Copy' } }));

  const reply1 = buildAssistantFooter({ timeText: '8m ago' });
  const reply2 = buildAssistantFooter({ timeText: 'Just now', iconOnlyWithoutLabel: true });
  const composerRoot = createFakeElement('div', { className: 'composer-root' });
  composerRoot.appendChild(createFakeElement('textarea'));

  chatPane.append(userBubble, codeBlock, reply1.turnWrap, reply2.turnWrap, composerRoot);
  body.append(sidebar, chatPane);

  const { doc } = createFakeDocAndWin(body);
  const anchors = mod.findAssistantFooterAnchors(doc, composerRoot);

  assert.equal(anchors.length, 2);
  assert.equal(anchors[0].footerRow, reply1.footerRow);
  assert.equal(anchors[0].relativeAgeSec, 480);
  assert.equal(anchors[1].footerRow, reply2.footerRow);
  assert.equal(anchors[1].confidence, 'structural');
});

test('alignAnchorsToResponseTurns 遵循宁缺毋滥原则处理运行中尾轮、虚拟滚动与错位中断', () => {
  const mod = loadReceiptModule();
  const now = Date.parse('2026-12-01T12:00:00Z');

  // 1. 尾轮正在运行且界面尚未渲染页脚 -> 前两轮正常对齐不串台
  const anchorsRun = [{ relativeAgeSec: 600 }, { relativeAgeSec: 120 }];
  const turnsRun = [
    { roundIndex: 1, settled: true, endedAtMs: now - 600_000 },
    { roundIndex: 2, settled: true, endedAtMs: now - 120_000 },
    { roundIndex: 3, settled: false, startedAtMs: now - 10_000, endedAtMs: now - 2_000 },
  ];
  const pairsRun = mod.alignAnchorsToResponseTurns(anchorsRun, turnsRun, now);
  assert.deepEqual([...pairsRun].map((p) => p.turn.roundIndex), [1, 2]);

  // 2. 虚拟滚动裁掉了最顶部第 1 轮，当前界面只展示第 2、3 轮 -> 末尾逆序对齐成功
  const anchorsVirt = [{ relativeAgeSec: 300 }, { relativeAgeSec: 60 }];
  const turnsVirt = [
    { roundIndex: 1, settled: true, endedAtMs: now - 1800_000 },
    { roundIndex: 2, settled: true, endedAtMs: now - 300_000 },
    { roundIndex: 3, settled: true, endedAtMs: now - 60_000 },
  ];
  const pairsVirt = mod.alignAnchorsToResponseTurns(anchorsVirt, turnsVirt, now);
  assert.deepEqual([...pairsVirt].map((p) => p.turn.roundIndex), [2, 3]);

  // 3. 中间出现时间错位（第 1 锚点为 20m ago，但第 2 轮实际在 2m 前）-> 立即停止仅保留可信第 3 轮
  const anchorsDrift = [{ relativeAgeSec: 1200 }, { relativeAgeSec: 30 }];
  const turnsDrift = [
    { roundIndex: 1, settled: true, endedAtMs: now - 1200_000 },
    { roundIndex: 2, settled: true, endedAtMs: now - 120_000 },
    { roundIndex: 3, settled: true, endedAtMs: now - 30_000 },
  ];
  const pairsDrift = mod.alignAnchorsToResponseTurns(anchorsDrift, turnsDrift, now);
  assert.deepEqual([...pairsDrift].map((p) => p.turn.roundIndex), [3]);

  // 4. 界面页脚数多于已知回合数 -> 全部放弃，绝不错位
  assert.deepEqual([...mod.alignAnchorsToResponseTurns([{ relativeAgeSec: 60 }, { relativeAgeSec: 10 }], [turnsVirt[2]], now)], []);
});

test('createTurnReceiptController 完整挂载回执、支持 300ms 悬停防误触/点击展开复制、及关闭开关清理', async () => {
  const mod = loadReceiptModule();
  const body = createFakeElement('body');
  const chatPane = createFakeElement('main', { className: 'chat-pane' });
  const reply = buildAssistantFooter({ timeText: 'Just now' });
  const composerRoot = createFakeElement('div', { className: 'composer-root' });
  composerRoot.appendChild(createFakeElement('textarea'));
  chatPane.append(reply.turnWrap, composerRoot);
  body.appendChild(chatPane);

  const { doc, win, copiedTexts } = createFakeDocAndWin(body);
  const ctrl = mod.createTurnReceiptController({
    doc,
    win,
    detectTheme: () => 'light',
  });

  const now = Date.now();
  const state = {
    ok: true,
    hasConversation: true,
    hostTheme: { mode: 'light' },
    responseTurns: [
      {
        roundIndex: 1,
        status: 'completed',
        settled: true,
        source: 'rpc',
        model: 'Gemini 4 Hydrogen (XHigh)',
        models: ['Gemini 4 Hydrogen (XHigh)'],
        startedAtMs: now - 15_000,
        endedAtMs: now - 2_000,
        elapsedText: '13.0s',
        rateText: '64.2 tok/s',
        ttftFirstText: '1.10s',
        ttftTotalText: '1.10s',
        streamingSecText: '6.5s',
        toolSecText: '2.4s',
        uncachedInput: 1200,
        uncachedText: '1.2K',
        cacheRead: 18_000,
        cacheReadText: '18.0K',
        cacheWrite: 0,
        output: 420,
        outputText: '420',
        thinkingText: '120',
        responseText: '300',
        cacheHitRate: 0.9375,
        cacheHitText: '94%',
        cacheHitExactText: '93.8%',
        cacheRebuilt: false,
        retryCount: 0,
        contextUsedTokens: 19_200,
        contextUsedText: '19.2K',
        contextMaxText: '512.0K',
        contextPctText: '4%',
        contextExactPctText: '3.8%',
        contextUsedPercent: 3.75,
        alertLevel: 'normal',
        llmCallCount: 2,
        subagents: { count: 1, totalText: '8.5K', items: [{ role: 'Explorer', model: 'Gemini 3.8 Flash', totalText: '8.5K' }] },
        markdownReceipt: '[Token Lens] #1 · Gemini 4 Hydrogen (XHigh)',
      },
    ],
  };
  const prefs = { lang: 'zh-CN', inlineStatus: { enabled: true, showTurnReceipt: true } };

  ctrl.sync({ state, prefs, failCount: 0, composerRoot });
  const host = reply.footerRow.querySelector('[data-tl-turn-receipt="1"]');
  assert.ok(host);
  const inlineText = host.shadowRoot.querySelector('.tl-tr-btn').textContent;
  assert.ok(inlineText.includes('13.0s'));
  assert.ok(inlineText.includes('64.2 tok/s'));
  assert.ok(inlineText.includes('↑1.2K ↓420'));
  assert.ok(inlineText.includes('缓存 94%'));
  assert.ok(inlineText.includes('上下文 4%'));
  assert.ok(inlineText.includes('子代理×1'));

  // 悬停在 300ms 前不会误闪弹出
  const rootWrap = host.shadowRoot.querySelector('.tl-tr-root');
  const popEl = host.shadowRoot.querySelector('.tl-tr-pop');
  rootWrap.dispatchEvent({ type: 'mouseenter' });
  assert.equal(popEl.classList.contains('hidden'), true);
  await new Promise((r) => setTimeout(r, 340));
  assert.equal(popEl.classList.contains('hidden'), false);
  rootWrap.dispatchEvent({ type: 'mouseleave' });
  await new Promise((r) => setTimeout(r, 260));
  assert.equal(popEl.classList.contains('hidden'), true);

  // 点击固定浮层并点击复制回执
  host.shadowRoot.querySelector('.tl-tr-btn').click();
  assert.equal(popEl.classList.contains('hidden'), false);
  const copyBtn = popEl.querySelector('.tl-btn');
  assert.ok(copyBtn);
  copyBtn.click();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(copiedTexts, ['[Token Lens] #1 · Gemini 4 Hydrogen (XHigh)']);

  // 关闭 showTurnReceipt 后应彻底卸载 DOM 节点
  ctrl.sync({
    state,
    prefs: { lang: 'zh-CN', inlineStatus: { enabled: true, showTurnReceipt: false } },
    failCount: 0,
    composerRoot,
  });
  assert.equal(reply.footerRow.querySelector('[data-tl-turn-receipt="1"]'), null);
  ctrl.destroy();
});

test('findAssistantFooterAnchors 排除无 data-testid 的用户消息页脚 ([just now][Copy][Undo] 及右对齐行) 且绝不误攀升', () => {
  const mod = loadReceiptModule();
  const body = createFakeElement('body');
  const chatPane = createFakeElement('main', { className: 'chat-pane' });
  chatPane.getBoundingClientRect = () => ({ left: 100, right: 900, top: 0, bottom: 800, width: 800, height: 800 });

  // 1. 同一外层回合容器内同时包含无 data-testid 的用户页脚（时间戳在前 + Copy + Undo）与 AI 页脚
  const turn1 = createFakeElement('div', { className: 'turn-block' });
  const userFooterLabeled = createFakeElement('div', { className: 'user-actions' });
  userFooterLabeled.append(
    createFakeElement('span', { text: 'just now' }),
    createFakeElement('button', { attrs: { 'aria-label': 'Copy' } }),
    createFakeElement('button', { attrs: { 'aria-label': 'Undo' } }),
  );
  userFooterLabeled.querySelectorAll('button').forEach((b) => b.appendChild(createFakeElement('svg')));
  const reply1 = buildAssistantFooter({ timeText: 'just now' });
  turn1.append(userFooterLabeled, reply1.turnWrap);

  // 2. 即使按钮全无 aria-label，只要时间戳在前且仅 2 枚图标，仍被判定为用户页脚并中止上溯
  const turn2 = createFakeElement('div', { className: 'turn-block' });
  const userFooterUnlabeled = createFakeElement('div', { className: 'user-actions' });
  const timeUnlabeled = createFakeElement('span', { text: '刚刚' });
  const icon1 = createFakeElement('button');
  icon1.appendChild(createFakeElement('svg'));
  const icon2 = createFakeElement('button');
  icon2.appendChild(createFakeElement('svg'));
  userFooterUnlabeled.append(timeUnlabeled, icon1, icon2);
  const reply2 = buildAssistantFooter({ timeText: '刚刚' });
  turn2.append(userFooterUnlabeled, reply2.turnWrap);

  // 3. 右对齐无赞踩行也应排除
  const rightAlignedRow = createFakeElement('div', { className: 'user-actions-right' });
  rightAlignedRow.getBoundingClientRect = () => ({ left: 740, right: 860, top: 300, bottom: 324, width: 120, height: 24 });
  const btnRight1 = createFakeElement('button', { attrs: { 'aria-label': 'Copy' } });
  btnRight1.appendChild(createFakeElement('svg'));
  const btnRight2 = createFakeElement('button');
  btnRight2.appendChild(createFakeElement('svg'));
  rightAlignedRow.append(btnRight1, btnRight2, createFakeElement('span', { text: 'just now' }));

  const composerRoot = createFakeElement('div', { className: 'composer-root' });
  composerRoot.appendChild(createFakeElement('textarea'));
  chatPane.append(turn1, turn2, rightAlignedRow, composerRoot);
  body.appendChild(chatPane);

  const { doc } = createFakeDocAndWin(body);
  const anchors = mod.findAssistantFooterAnchors(doc, composerRoot);
  assert.equal(anchors.length, 2);
  assert.equal(anchors[0].footerRow, reply1.footerRow);
  assert.equal(anchors[1].footerRow, reply2.footerRow);
});

test('alignAnchorsToResponseTurns 在最新轮长时执行、阶段性 endedAtMs 滞后及预检占位期间保留全部历史回执', () => {
  const mod = loadReceiptModule();
  const now = Date.parse('2026-12-01T12:00:00Z');

  // 1. 尾轮已运行 4 分钟（>180s），阶段性 endedAtMs 距今 170s，界面仍展示 4m ago/just now 页脚 -> 前两轮保持挂载
  const turnsLongRun = [
    { roundIndex: 1, settled: true, endedAtMs: now - 900_000 },
    { roundIndex: 2, settled: true, endedAtMs: now - 600_000 },
    { roundIndex: 3, settled: false, startedAtMs: now - 240_000, endedAtMs: now - 170_000 },
  ];
  const anchorsJustNow = [{ relativeAgeSec: 900 }, { relativeAgeSec: 600 }, { relativeAgeSec: 5 }];
  const pairsLongJustNow = mod.alignAnchorsToResponseTurns(anchorsJustNow, turnsLongRun, now, { isRunning: true });
  assert.deepEqual([...pairsLongJustNow].map((p) => p.turn.roundIndex), [1, 2]);

  const anchors4m = [{ relativeAgeSec: 900 }, { relativeAgeSec: 600 }, { relativeAgeSec: 240 }];
  const pairsLong4m = mod.alignAnchorsToResponseTurns(anchors4m, turnsLongRun, now, { isRunning: true });
  assert.deepEqual([...pairsLong4m].map((p) => p.turn.roundIndex), [1, 2]);

  // 2. 第 3 轮处于预检空档（responseTurns 仅返回前 2 轮已结算数据），界面尾部出现运行态占位页脚 -> 仅忽略尾锚点并保留 [1, 2]
  const turnsPreflight = turnsLongRun.slice(0, 2);
  const pairsPreflight = mod.alignAnchorsToResponseTurns(anchorsJustNow, turnsPreflight, now, { isRunning: true });
  assert.deepEqual([...pairsPreflight].map((p) => p.turn.roundIndex), [1, 2]);

  // 3. 当处于空闲态（isRunning: false 且全部已结算）时，多出未知页脚仍严格返回 []
  assert.deepEqual([...mod.alignAnchorsToResponseTurns(anchorsJustNow, turnsPreflight, now, { isRunning: false })], []);
});

test('createTurnReceiptController 在最新轮运行且出现无标签用户页脚时不清空历史回执', () => {
  const mod = loadReceiptModule();
  const body = createFakeElement('body');
  const chatPane = createFakeElement('main', { className: 'chat-pane' });
  const reply1 = buildAssistantFooter({ timeText: 'just now' });
  const reply2 = buildAssistantFooter({ timeText: 'just now' });
  const userFooter = createFakeElement('div', { className: 'user-actions' });
  const b1 = createFakeElement('button');
  b1.appendChild(createFakeElement('svg'));
  const b2 = createFakeElement('button');
  b2.appendChild(createFakeElement('svg'));
  userFooter.append(createFakeElement('span', { text: 'just now' }), b1, b2);

  const composerRoot = createFakeElement('div', { className: 'composer-root' });
  composerRoot.appendChild(createFakeElement('textarea'));
  chatPane.append(reply1.turnWrap, userFooter, reply2.turnWrap, composerRoot);
  body.appendChild(chatPane);

  const { doc, win } = createFakeDocAndWin(body);
  const ctrl = mod.createTurnReceiptController({
    doc,
    win,
    detectTheme: () => 'light',
  });

  const now = Date.now();
  const mkTurn = (roundIndex, offsetMs, settled = true) => ({
    roundIndex,
    status: settled ? 'completed' : 'running',
    settled,
    source: 'rpc',
    model: 'Gemini 4 Hydrogen (XHigh)',
    models: ['Gemini 4 Hydrogen (XHigh)'],
    startedAtMs: now - offsetMs - 4000,
    endedAtMs: now - offsetMs,
    elapsedText: '4.0s',
    rateText: '120.0 tok/s',
    uncachedText: '2.1K',
    outputText: '34',
    cacheHitRate: 0.9,
    cacheHitText: '90%',
    contextPctText: '4%',
    alertLevel: 'normal',
    retryCount: 0,
    subagents: null,
  });

  ctrl.sync({
    state: {
      ok: true,
      hasConversation: true,
      hostTheme: { mode: 'light' },
      metrics: { isRunning: true },
      responseTurns: [mkTurn(1, 20_000, true), mkTurn(2, 10_000, true)],
    },
    prefs: { lang: 'zh-CN', inlineStatus: { enabled: true, showTurnReceipt: true } },
    failCount: 0,
    composerRoot,
  });

  assert.ok(reply1.footerRow.querySelector('[data-tl-turn-receipt="1"]'));
  assert.ok(reply2.footerRow.querySelector('[data-tl-turn-receipt="1"]'));
  ctrl.destroy();
});

test('findAssistantFooterAnchors 兼容新版 data-testid="agent-response" 包裹结构', () => {
  const mod = loadReceiptModule();
  const body = createFakeElement('body');
  const chatPane = createFakeElement('main', { className: 'chat-pane' });
  const agentResp = createFakeElement('div', { attrs: { 'data-testid': 'agent-response' } });
  const footerRow = createFakeElement('div', { className: 'flex items-center gap-1' });
  const btnCopy = createFakeElement('button', { attrs: { 'aria-label': 'Copy' } });
  btnCopy.appendChild(createFakeElement('svg'));
  const btnUp = createFakeElement('button', { attrs: { 'aria-label': 'Thumbs up' } });
  btnUp.appendChild(createFakeElement('svg'));
  const btnDown = createFakeElement('button', { attrs: { 'aria-label': 'Thumbs down' } });
  btnDown.appendChild(createFakeElement('svg'));
  const timeEl = createFakeElement('span', { text: '2m ago' });
  footerRow.append(btnCopy, btnUp, btnDown, timeEl);
  agentResp.appendChild(footerRow);

  const composerRoot = createFakeElement('div', { className: 'composer-root' });
  composerRoot.appendChild(createFakeElement('textarea'));
  chatPane.append(agentResp, composerRoot);
  body.appendChild(chatPane);

  const { doc } = createFakeDocAndWin(body);
  const anchors = mod.findAssistantFooterAnchors(doc, composerRoot);
  assert.equal(anchors.length, 1);
  assert.equal(anchors[0].footerRow, footerRow);
  assert.equal(anchors[0].confidence, 'high');
});
