/**
 * inline-overview.js 单元测试：借助 vm 沙箱与轻量 DOM 桩验证欢迎区安全定位、非破坏隐藏还原、布局渲染及周期交互。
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
const OVERVIEW_PATH = join(__dirname, '..', 'inline-overview.js');

function loadOverviewModule() {
  const code = readFileSync(OVERVIEW_PATH, 'utf8');
  const sandbox = {
    globalThis: null,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    JSON,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox, { filename: 'inline-overview.js' });
  return sandbox.__tokenLensOverview;
}

function createFakeStyle(initial = {}) {
  const map = new Map(Object.entries(initial).map(([k, v]) => [k, { val: v, priority: '' }]));
  return {
    get display() {
      return map.get('display')?.val || '';
    },
    set display(v) {
      map.set('display', { val: v, priority: '' });
    },
    getPropertyValue(k) {
      return map.get(k)?.val || '';
    },
    getPropertyPriority(k) {
      return map.get(k)?.priority || '';
    },
    setProperty(k, val, priority = '') {
      map.set(k, { val: String(val), priority: String(priority || '') });
    },
    removeProperty(k) {
      map.delete(k);
    },
  };
}

function createFakeElement(tagName, { id = '', className = '', text = '', attrs = {} } = {}) {
  const el = {
    tagName: tagName.toUpperCase(),
    id,
    className,
    style: createFakeStyle(),
    children: [],
    parentElement: null,
    shadowRoot: null,
    offsetParent: {},
    clientWidth: 820,
    _text: text,
    _attrs: new Map(Object.entries(attrs)),
    _listeners: new Map(),
    get childNodes() {
      return this.children;
    },
    get nextElementSibling() {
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
    removeAttribute(k) {
      this._attrs.delete(k);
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
    click() {
      for (const fn of this._listeners.get('click') || []) {
        fn({ stopPropagation() {}, preventDefault() {}, target: this });
      }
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

function matchesSimpleSelector(el, sel) {
  if (sel === '*') return true;
  return sel.split(',').some((part) => {
    const p = part.trim();
    if (!p) return false;
    const tagUpper = el.tagName;
    if (/^[a-z0-9]+$/i.test(p)) return tagUpper === p.toUpperCase();
    if (p === '[role="button"]') return el.getAttribute('role') === 'button';
    if (p === '[contenteditable="true"]') return el.getAttribute('contenteditable') === 'true';
    if (p === '[data-message-id]') return el.getAttribute('data-message-id') !== null;
    if (p === '[data-testid="home-greeting"]') return el.getAttribute('data-testid') === 'home-greeting';
    if (p.includes('data-message-id') && el.getAttribute('data-message-id') !== null) return true;
    if (p.includes('welcome') && /welcome/i.test(`${el.className} ${el.getAttribute('data-testid') || ''}`)) return true;
    return false;
  });
}

function buildFakeChatDom({ withActiveMessage = false } = {}) {
  const body = createFakeElement('body');
  const appShell = createFakeElement('div', { className: 'app-shell' });
  const sidebar = createFakeElement('nav', { className: 'sidebar', text: 'Projects' });
  const chatPane = createFakeElement('main', { className: 'chat-pane' });
  const welcomeWrap = createFakeElement('div', { className: 'welcome-box' });
  const logoSvg = createFakeElement('svg');
  const welcomeText = createFakeElement('h2', { text: 'Welcome back, Alice. Where should we pick up?' });
  welcomeWrap.append(logoSvg, welcomeText);

  const composerRoot = createFakeElement('div', { className: 'composer-root' });
  const inputBox = createFakeElement('textarea');
  composerRoot.appendChild(inputBox);

  if (withActiveMessage) {
    const msg = createFakeElement('div', { attrs: { 'data-message-id': 'm-1' }, text: 'Hello' });
    chatPane.append(msg, composerRoot);
  } else {
    chatPane.append(welcomeWrap, composerRoot);
  }

  appShell.append(sidebar, chatPane);
  body.appendChild(appShell);

  const doc = {
    body,
    documentElement: body,
    createElement: (tag) => createFakeElement(tag),
    createElementNS: (_ns, tag) => createFakeElement(tag),
    contains: (node) => body.contains(node),
  };

  return { doc, chatPane, welcomeWrap, composerRoot };
}

test('findEmptyWelcomeTarget 精准定位原生欢迎区并在有对话消息时严格放弃', () => {
  const ov = loadOverviewModule();

  const empty = buildFakeChatDom({ withActiveMessage: false });
  const target = ov.findEmptyWelcomeTarget(empty.doc, empty.composerRoot);
  assert.equal(target, empty.welcomeWrap);

  const active = buildFakeChatDom({ withActiveMessage: true });
  assert.equal(ov.findEmptyWelcomeTarget(active.doc, active.composerRoot), null);
});

test('findEmptyWelcomeTarget 绝不误抓输入框顶部上下文栏且兼容多样化英文问候语', () => {
  const ov = loadOverviewModule();
  const body = createFakeElement('body');
  const mainPane = createFakeElement('main', { className: 'chat-main' });
  mainPane.getBoundingClientRect = () => ({ top: 0, bottom: 900, height: 900, width: 1100 });

  // 上方独立欢迎区（使用新问候语 "Hey Alice, what should we build today?"）
  const upperZone = createFakeElement('div', { className: 'empty-zone' });
  upperZone.getBoundingClientRect = () => ({ top: 0, bottom: 720, height: 720, width: 1100 });
  const welcomeWrap = createFakeElement('div', { className: 'welcome-center' });
  welcomeWrap.getBoundingClientRect = () => ({ top: 280, bottom: 440, height: 160, width: 520 });
  const logoSvg = createFakeElement('svg');
  logoSvg.getBoundingClientRect = () => ({ width: 48, height: 48 });
  const greeting = createFakeElement('h2', { text: 'Hey Alice, what should we build today?' });
  greeting.getBoundingClientRect = () => ({ top: 380, bottom: 420, height: 40, width: 480 });
  welcomeWrap.append(logoSvg, greeting);
  upperZone.appendChild(welcomeWrap);

  // 底部输入框外框（内部含 This Computer 上下文栏 + composerRoot）
  const composerCard = createFakeElement('div', { className: 'composer-card' });
  composerCard.getBoundingClientRect = () => ({ top: 730, bottom: 880, height: 150, width: 680 });
  const chipsRow = createFakeElement('div', { className: 'context-chips' });
  chipsRow.getBoundingClientRect = () => ({ top: 736, bottom: 764, height: 28, width: 650 });
  const chipSvg = createFakeElement('svg');
  chipSvg.getBoundingClientRect = () => ({ width: 14, height: 14 });
  const chipBtn = createFakeElement('button', { text: 'This Computer' });
  chipsRow.append(chipSvg, chipBtn);

  const composerRoot = createFakeElement('div', { className: 'composer-inner' });
  composerRoot.getBoundingClientRect = () => ({ top: 768, bottom: 874, height: 106, width: 650 });
  composerRoot.appendChild(createFakeElement('textarea'));
  composerCard.append(chipsRow, composerRoot);

  mainPane.append(upperZone, composerCard);
  body.appendChild(mainPane);

  const doc = {
    body,
    documentElement: body,
    createElement: (tag) => createFakeElement(tag),
    createElementNS: (_ns, tag) => createFakeElement(tag),
    contains: (node) => body.contains(node),
  };

  const found = ov.findEmptyWelcomeTarget(doc, composerRoot, { innerHeight: 900 });
  assert.equal(found, welcomeWrap);
  assert.equal(composerCard.contains(found), false);
});

test('findEmptyWelcomeTarget 在任意未知问候语+img Logo、有顶部导航且外层存在侧栏时依然稳定定位', () => {
  const ov = loadOverviewModule();
  const body = createFakeElement('body');
  const outerShell = createFakeElement('div', { className: 'workbench-shell' });
  outerShell.getBoundingClientRect = () => ({ top: 0, bottom: 900, left: 0, height: 900, width: 1400 });
  const sidebar = createFakeElement('div', { className: 'sidebar-area', text: 'Projects' });
  sidebar.getBoundingClientRect = () => ({ top: 0, bottom: 900, left: 0, height: 900, width: 240 });

  const mainPane = createFakeElement('div', { className: 'main-chat-column' });
  mainPane.getBoundingClientRect = () => ({ top: 0, bottom: 900, left: 240, height: 900, width: 1160 });

  const topHeader = createFakeElement('div', { className: 'top-chrome' });
  topHeader.getBoundingClientRect = () => ({ top: 0, bottom: 38, left: 240, height: 38, width: 1160 });
  topHeader.appendChild(createFakeElement('button', { text: 'Menu' }));

  const upperZone = createFakeElement('div', { className: 'flex-1-viewport' });
  upperZone.getBoundingClientRect = () => ({ top: 38, bottom: 720, left: 240, height: 682, width: 1160 });
  const welcomeWrap = createFakeElement('div', { className: 'center-hero' });
  welcomeWrap.getBoundingClientRect = () => ({ top: 280, bottom: 420, left: 600, height: 140, width: 440 });
  const logoImg = createFakeElement('img');
  logoImg.getBoundingClientRect = () => ({ width: 44, height: 44 });
  const unknownGreeting = createFakeElement('div', { text: 'Good to see you, Alice. Ready to ship?' });
  unknownGreeting.getBoundingClientRect = () => ({ top: 370, bottom: 400, left: 600, height: 30, width: 440 });
  welcomeWrap.append(logoImg, unknownGreeting);
  upperZone.appendChild(welcomeWrap);

  const composerWrap = createFakeElement('div', { className: 'composer-dock' });
  composerWrap.getBoundingClientRect = () => ({ top: 730, bottom: 880, left: 480, height: 150, width: 680 });
  const composerRoot = createFakeElement('div', { className: 'composer-inner' });
  composerRoot.getBoundingClientRect = () => ({ top: 770, bottom: 874, left: 490, height: 104, width: 660 });
  composerRoot.appendChild(createFakeElement('textarea'));
  composerWrap.appendChild(composerRoot);

  mainPane.append(topHeader, upperZone, composerWrap);
  outerShell.append(sidebar, mainPane);
  body.appendChild(outerShell);

  const doc = {
    body,
    documentElement: body,
    createElement: (tag) => createFakeElement(tag),
    createElementNS: (_ns, tag) => createFakeElement(tag),
    contains: (node) => body.contains(node),
  };

  const found = ov.findEmptyWelcomeTarget(doc, composerRoot, { innerHeight: 900 });
  assert.equal(found, welcomeWrap);
});

test('findEmptyWelcomeTarget 当欢迎区与输入框同处于紧凑居中列（总高<360px）时仍能准确拆分定位', () => {
  const ov = loadOverviewModule();
  const body = createFakeElement('body');
  const outer = createFakeElement('main', { className: 'main-col' });
  outer.getBoundingClientRect = () => ({ top: 0, bottom: 800, left: 220, height: 800, width: 1000 });
  const centeredCol = createFakeElement('div', { className: 'centered-col' });
  centeredCol.getBoundingClientRect = () => ({ top: 240, bottom: 550, left: 380, height: 310, width: 680 });

  const welcomeWrap = createFakeElement('div', { className: 'welcome-wrap' });
  welcomeWrap.getBoundingClientRect = () => ({ top: 240, bottom: 360, left: 480, height: 120, width: 480 });
  welcomeWrap.appendChild(createFakeElement('div', { text: 'Any random greeting text' }));

  const composerCard = createFakeElement('div', { className: 'composer-card' });
  composerCard.getBoundingClientRect = () => ({ top: 400, bottom: 550, left: 380, height: 150, width: 680 });
  const chips = createFakeElement('div');
  chips.getBoundingClientRect = () => ({ top: 406, bottom: 432, left: 390, height: 26, width: 660 });
  chips.appendChild(createFakeElement('button', { text: 'This Computer' }));
  const composerRoot = createFakeElement('div');
  composerRoot.getBoundingClientRect = () => ({ top: 436, bottom: 544, left: 390, height: 108, width: 660 });
  composerRoot.appendChild(createFakeElement('textarea'));
  composerCard.append(chips, composerRoot);

  centeredCol.append(welcomeWrap, composerCard);
  outer.appendChild(centeredCol);
  body.appendChild(outer);

  const doc = {
    body,
    documentElement: body,
    createElement: (tag) => createFakeElement(tag),
    createElementNS: (_ns, tag) => createFakeElement(tag),
    contains: (node) => body.contains(node),
  };

  const found = ov.findEmptyWelcomeTarget(doc, composerRoot, { innerHeight: 800 });
  assert.equal(found, welcomeWrap);
});

test('createOverviewController 非破坏式替换欢迎区、支持五档周期切换并在退场/禁用时无损还原', () => {
  const ov = loadOverviewModule();
  const { doc, chatPane, welcomeWrap, composerRoot } = buildFakeChatDom();
  welcomeWrap.style.display = 'flex';

  const queries = [];
  const win = {
    setInterval: () => 1,
    clearInterval: () => {},
  };

  const ctrl = ov.createOverviewController({
    doc,
    win,
    detectTheme: () => 'dark',
    formatCountdown: () => '2h 15m',
    findHostAuxPaneTrigger: () => null,
    onQueryChange: (period, targetKey) => queries.push({ period, targetKey }),
  });

  const baseState = {
    ok: true,
    hasConversation: false,
    composerModel: 'Gemini 4 Hydrogen (Medium)',
    hostTheme: { mode: 'dark' },
    quota: {
      available: true,
      tierName: 'AI Ultra',
      credits: { promptAvailableText: '14,820', promptMonthlyText: '2.5万', flowAvailableText: '960', flowMonthlyText: '1,000' },
      groups: [
        {
          displayName: 'Gemini Models',
          isActive: true,
          alertLevel: 'normal',
          modelsSummary: 'Gemini 4 Hydrogen / Neon',
          buckets: [{ window: '5h', remainingPct: 100, isIdleFull: true, alertLevel: 'normal' }],
        },
      ],
    },
    overview: {
      preChatContext: { modelDisplay: 'Gemini 4 Hydrogen (Medium)', maxText: '512.0K', maxSource: 'reference' },
      watchdog: { enabled: true, running: true, lsHealthy: true, activeIncidents: [] },
      runningOthers: { count: 1, titles: ['后台任务'] },
      usage: {
        period: 'day',
        seriesPeriod: 'day',
        selectedKey: '2026-12-01',
        isDrilledDown: false,
        selected: { totalText: '2.4万', uncachedText: '1.6千', outputText: '3.1千', cacheReadText: '1.96万', turns: 14, cacheHitRate: 0.924 },
        series: [{ key: '2026-12-01', label: '12-01', totalTokens: 24000, totalText: '2.4万', turns: 14 }],
        byModel: [{ model: 'Gemini 4 Hydrogen', totalText: '1.4万', sharePct: 58 }],
      },
    },
  };

  const prefs = { lang: 'zh-CN', inlineStatus: { enabled: true, showEmptyOverview: true } };
  const shown = ctrl.sync({ state: baseState, prefs, failCount: 0, composerRoot });
  assert.equal(shown, true);
  assert.equal(welcomeWrap.style.getPropertyValue('display'), 'none');
  assert.equal(welcomeWrap.getAttribute('data-tl-hidden-welcome'), '1');

  const hostEl = chatPane.children.find((c) => c.id === ov.OVERVIEW_HOST_ID);
  assert.ok(hostEl);
  const shadowText = hostEl.shadowRoot.textContent;
  assert.ok(shadowText.includes('512.0K'));
  assert.ok(shadowText.includes('Gemini Models'));
  assert.ok(shadowText.includes('全部'));
  assert.ok(shadowText.includes('后台 1 运行中'));

  // 点击「全部」周期按钮
  const periodBtns = hostEl.shadowRoot.querySelectorAll('*').filter((n) => n.className?.includes('ov-period-btn'));
  const allBtn = periodBtns.find((b) => b.textContent === '全部');
  assert.ok(allBtn);
  allBtn.click();
  assert.deepEqual(queries, [{ period: 'all', targetKey: null }]);
  assert.deepEqual({ ...ctrl.getQuery() }, { period: 'all', targetKey: null });

  // 切换到已有会话 -> 看板卸载并无损恢复原生 display: flex
  const hiddenOnChat = ctrl.sync({ state: { ...baseState, hasConversation: true }, prefs, failCount: 0, composerRoot });
  assert.equal(hiddenOnChat, false);
  assert.equal(welcomeWrap.style.getPropertyValue('display'), 'flex');
  assert.equal(welcomeWrap.getAttribute('data-tl-hidden-welcome'), null);
  assert.equal(chatPane.children.some((c) => c.id === ov.OVERVIEW_HOST_ID), false);

  // 重新显示后禁用开关 -> 再次无损恢复
  ctrl.sync({ state: baseState, prefs, failCount: 0, composerRoot });
  ctrl.sync({
    state: baseState,
    prefs: { lang: 'zh-CN', inlineStatus: { enabled: true, showEmptyOverview: false } },
    failCount: 0,
    composerRoot,
  });
  assert.equal(welcomeWrap.style.getPropertyValue('display'), 'flex');
});

test('createOverviewController 将同级分离的 Logo 与问候语一并隐藏/还原并展示账号概览头', () => {
  const ov = loadOverviewModule();
  const body = createFakeElement('body');
  const outerShell = createFakeElement('div', { className: 'workbench-root' });
  outerShell.getBoundingClientRect = () => ({ top: 0, bottom: 900, left: 0, height: 900, width: 1400 });

  const mainPane = createFakeElement('div', { className: 'main-chat-column' });
  mainPane.getBoundingClientRect = () => ({ top: 0, bottom: 900, left: 240, height: 900, width: 1160 });

  const upperZone = createFakeElement('div', { className: 'flex-1-viewport' });
  upperZone.getBoundingClientRect = () => ({ top: 38, bottom: 720, left: 240, height: 682, width: 1160 });

  // Logo 与问候语各自作为 upperZone 的独立直接子节点存在
  const logoNode = createFakeElement('div', { className: 'brand-logo-box' });
  logoNode.style.display = 'block';
  logoNode.getBoundingClientRect = () => ({ top: 240, bottom: 300, left: 780, height: 60, width: 60 });
  logoNode.appendChild(createFakeElement('svg'));

  const greetingNode = createFakeElement('div', { className: 'welcome-headline', text: 'Hey Alice, what should we build today?' });
  greetingNode.style.display = 'flex';
  greetingNode.getBoundingClientRect = () => ({ top: 316, bottom: 352, left: 540, height: 36, width: 520 });

  upperZone.append(logoNode, greetingNode);

  const composerWrap = createFakeElement('div', { className: 'composer-dock' });
  composerWrap.getBoundingClientRect = () => ({ top: 730, bottom: 880, left: 480, height: 150, width: 680 });
  const composerRoot = createFakeElement('div', { className: 'composer-inner' });
  composerRoot.getBoundingClientRect = () => ({ top: 770, bottom: 874, left: 490, height: 104, width: 660 });
  composerRoot.appendChild(createFakeElement('textarea'));
  composerWrap.appendChild(composerRoot);

  mainPane.append(upperZone, composerWrap);
  outerShell.appendChild(mainPane);
  body.appendChild(outerShell);

  const doc = {
    body,
    documentElement: body,
    createElement: (tag) => createFakeElement(tag),
    createElementNS: (_ns, tag) => createFakeElement(tag),
    contains: (node) => body.contains(node),
  };
  const win = { innerHeight: 900, setInterval: () => 1, clearInterval: () => {} };

  const target = ov.findEmptyWelcomeTarget(doc, composerRoot, win);
  assert.equal(target, greetingNode);
  const siblings = [...ov.collectSiblingWelcomeNodes(target, composerRoot, doc, win)];
  assert.equal(siblings.length, 2);
  assert.equal(siblings[0], greetingNode);
  assert.equal(siblings[1], logoNode);

  const ctrl = ov.createOverviewController({
    doc,
    win,
    detectTheme: () => 'light',
    formatCountdown: () => '4h 04m',
    findHostAuxPaneTrigger: () => null,
    onQueryChange: () => {},
  });

  const baseStateObj = {
      ok: true,
      hasConversation: false,
      composerModel: 'Gemini 4 Hydrogen (Medium)',
      hostTheme: { mode: 'light' },
      quota: {
        available: true,
        tierName: 'Google AI Pro',
        credits: { promptAvailableText: '500', promptMonthlyText: '5.0万', flowAvailableText: '100', flowMonthlyText: '15.0万' },
        groups: [
          {
            displayName: 'Gemini Models',
            isActive: true,
            alertLevel: 'normal',
            modelsSummary: 'Gemini 4 Hydrogen',
            buckets: [
              { window: '5h', remainingPct: 87.9, isIdleFull: false, alertLevel: 'normal', burnStatus: 'safe', burnRatePctPerHour: 12.1 },
              { window: 'weekly', remainingPct: 14.0, isIdleFull: false, alertLevel: 'warn', usedPct: 86.0, pacingStatus: 'fast' },
            ],
          },
        ],
      },
      overview: {
        account: { name: 'Alice Mock', emailMasked: 'al***k@example.com', tierName: 'Google AI Pro', planName: 'Pro' },
        preChatContext: { modelDisplay: 'Gemini 4 Hydrogen (Medium)', maxText: '512.0K', maxSource: 'reference' },
        watchdog: { enabled: true, running: true, lsHealthy: true, activeIncidents: [] },
        runningOthers: { count: 0, titles: [] },
        usage: {
          period: 'day',
          seriesPeriod: 'day',
          selectedKey: '2026-12-01',
          isDrilledDown: false,
          selected: { totalText: '1,657万', uncachedText: '47.7万', outputText: '18.6万', cacheReadText: '1,591万', turns: 67, cacheHitRate: 0.971 },
          series: [{ key: '2026-12-01', label: '12-01', totalTokens: 16_570_000, totalText: '1,657万', turns: 67 }],
          byModel: [{ model: 'Gemini 4 Hydrogen', totalText: '1,657万', sharePct: 100 }],
        },
      },
    };
  const basePrefs = { lang: 'zh-CN', inlineStatus: { enabled: true, showEmptyOverview: true } };
  const shown = ctrl.sync({ state: baseStateObj, prefs: basePrefs, failCount: 0, composerRoot });

  assert.equal(shown, true);
  assert.equal(logoNode.style.getPropertyValue('display'), 'none');
  assert.equal(greetingNode.style.getPropertyValue('display'), 'none');
  assert.equal(body.getAttribute('data-tl-home-overview'), '1');

  // 连续多轮轮询/DOM 变更回调不得导致同级 Logo 在 display:none 与 block 间来回跳变
  for (let i = 0; i < 4; i++) {
    const stillShown = ctrl.sync({ state: baseStateObj, prefs: basePrefs, failCount: 0, composerRoot });
    assert.equal(stillShown, true);
    assert.equal(logoNode.style.getPropertyValue('display'), 'none');
    assert.equal(greetingNode.style.getPropertyValue('display'), 'none');
    assert.equal(logoNode.getAttribute('data-tl-hidden-welcome'), '1');
    const hiddenAgain = [...ov.collectSiblingWelcomeNodes(greetingNode, composerRoot, doc, win)];
    assert.equal(hiddenAgain.includes(logoNode), true);
  }

  const hostEl = upperZone.children.find((c) => c.id === ov.OVERVIEW_HOST_ID);
  assert.ok(hostEl);
  const rootWrap = hostEl.shadowRoot.children.find((c) => c.className?.includes('ov-root'));
  assert.equal(rootWrap.style.getPropertyValue('--ov-max-w'), '820px');
  assert.equal(upperZone.getAttribute('data-tl-upper-zone'), '1');
  assert.ok(rootWrap.children.some((c) => c.className?.includes('ov-editorial-grid')));

  const shadowText = hostEl.shadowRoot.textContent;
  assert.ok(shadowText.includes('Alice Mock'));
  assert.ok(shadowText.includes('al***k@example.com'));
  assert.ok(shadowText.includes('Google AI Pro'));
  assert.ok(shadowText.includes('当前模型'));
  assert.equal(shadowText.includes('当前模型所属'), false);
  assert.equal(shadowText.includes('Prompt'), false);
  assert.equal(shadowText.includes('Flow'), false);
  // safe 燃尽速度下沉到 tooltip，仅保留 warn/critical 内联提示以防视觉臃肿
  assert.equal(shadowText.includes('预计重置前安全'), false);
  assert.ok(shadowText.includes('已用 86.0%'));

  // 退场后同级 Logo 与问候语必须一并还原原本的 display，并清理宿主属性
  ctrl.destroy();
  assert.equal(logoNode.style.getPropertyValue('display'), 'block');
  assert.equal(greetingNode.style.getPropertyValue('display'), 'flex');
  assert.equal(body.getAttribute('data-tl-home-overview'), null);
  assert.equal(upperZone.getAttribute('data-tl-upper-zone'), null);
});

test('当宿主 [data-testid="home-greeting"] 作为大容器包裹 .home-greeting-mark 与 .home-greeting-title 时绝不连带隐藏看板本身', () => {
  const ov = loadOverviewModule();
  const body = createFakeElement('body');
  const injectedStyles = [];
  const head = {
    children: injectedStyles,
    appendChild(node) {
      injectedStyles.push(node);
      return node;
    },
  };
  const homeRoot = createFakeElement('div', { className: 'agy-home' });
  homeRoot.getBoundingClientRect = () => ({ top: 0, bottom: 900, left: 220, height: 900, width: 1120 });

  // 高尺寸的 [data-testid="home-greeting"] 容器直接充当 mountParent
  const homeGreetingWrap = createFakeElement('div', { attrs: { 'data-testid': 'home-greeting' } });
  homeGreetingWrap.style.display = 'flex';
  homeGreetingWrap.getBoundingClientRect = () => ({ top: 40, bottom: 700, left: 320, height: 660, width: 900 });

  const markNode = createFakeElement('div', { className: 'home-greeting-mark' });
  markNode.style.display = 'block';
  markNode.getBoundingClientRect = () => ({ top: 260, bottom: 304, left: 740, height: 44, width: 44 });
  markNode.appendChild(createFakeElement('svg'));

  const titleNode = createFakeElement('h1', { className: 'home-greeting-title', text: 'Good to see you, Alice.' });
  titleNode.style.display = 'block';
  titleNode.getBoundingClientRect = () => ({ top: 320, bottom: 354, left: 520, height: 34, width: 480 });

  homeGreetingWrap.append(markNode, titleNode);

  const composerDock = createFakeElement('div', { className: 'composer-dock' });
  composerDock.getBoundingClientRect = () => ({ top: 730, bottom: 880, left: 410, height: 150, width: 720 });
  const composerRoot = createFakeElement('div', { className: 'composer-inner' });
  composerRoot.getBoundingClientRect = () => ({ top: 770, bottom: 874, left: 420, height: 104, width: 700 });
  composerRoot.appendChild(createFakeElement('textarea'));
  composerDock.appendChild(composerRoot);

  homeRoot.append(homeGreetingWrap, composerDock);
  body.appendChild(homeRoot);

  const doc = {
    body,
    head,
    documentElement: body,
    getElementById: (id) => injectedStyles.find((s) => s.id === id) || null,
    createElement: (tag) => createFakeElement(tag),
    createElementNS: (_ns, tag) => createFakeElement(tag),
    contains: (node) => body.contains(node),
  };
  const win = { innerHeight: 900, setInterval: () => 1, clearInterval: () => {} };

  const ctrl = ov.createOverviewController({
    doc,
    win,
    detectTheme: () => 'light',
    formatCountdown: () => '3h 18m',
    findHostAuxPaneTrigger: () => null,
    onQueryChange: () => {},
  });

  const shown = ctrl.sync({
    state: {
      ok: true,
      hasConversation: false,
      composerModel: 'Gemini 4 Hydrogen (Extra High)',
      quota: { available: false, groups: [] },
      overview: {
        account: { name: 'Alice Mock', emailMasked: 'al***k@example.com', tierName: 'Google AI Pro' },
        preChatContext: { modelDisplay: 'Gemini 4 Hydrogen', maxText: '512.0K', maxSource: 'reference' },
        watchdog: { enabled: true, running: true, lsHealthy: true, activeIncidents: [] },
        runningOthers: { count: 0, titles: [] },
        usage: { period: 'day', seriesPeriod: 'day', selectedKey: '2026-12-01', selected: { totalText: '0', turns: 0 }, series: [], byModel: [] },
      },
    },
    prefs: { lang: 'zh-CN', inlineStatus: { enabled: true, showEmptyOverview: true } },
    failCount: 0,
    composerRoot,
  });

  assert.equal(shown, true);
  // 挂载父容器 [data-testid="home-greeting"] 绝不可被隐藏或打标，且宿主 CSS 不得包含将其隐藏的选择器
  assert.equal(homeGreetingWrap.style.getPropertyValue('display'), 'flex');
  assert.equal(homeGreetingWrap.getAttribute('data-tl-hidden-welcome'), null);
  assert.equal(markNode.style.getPropertyValue('display'), 'none');
  assert.equal(titleNode.style.getPropertyValue('display'), 'none');

  const hostStyle = injectedStyles[0];
  assert.ok(hostStyle);
  // 看板激活态 CSS 仅允许定向隐藏 [data-testid="home-greeting"] 下的无类名直属 Logo SVG，绝不可隐藏容器本身
  const overviewRules = hostStyle.textContent
    .split('}')
    .filter((block) => block.includes('data-tl-home-overview'));
  assert.ok(overviewRules.length > 0);
  for (const block of overviewRules) {
    const [selectorText = ''] = block.split('{');
    const greetingSels = selectorText
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.includes('[data-testid="home-greeting"]'));
    for (const sel of greetingSels) {
      assert.match(sel, /\[data-testid="home-greeting"\]\s*>\s*svg$/);
    }
  }
  assert.equal(body.getAttribute('data-tl-home-prehide'), null);
  assert.equal(body.getAttribute('data-tl-home-overview'), '1');
  assert.equal(homeGreetingWrap.getAttribute('data-tl-upper-zone'), '1');

  const mountedHost = homeGreetingWrap.children.find((c) => c.id === ov.OVERVIEW_HOST_ID);
  assert.ok(mountedHost);
  assert.ok(mountedHost.shadowRoot.textContent.includes('Alice Mock'));
  assert.ok(mountedHost.shadowRoot.textContent.includes('al***k@example.com'));

  // 验证 prehide 开关及卸载彻底清理状态属性
  ov.setPrehide(doc, true);
  assert.equal(body.getAttribute('data-tl-home-prehide'), '1');
  ov.setPrehide(doc, false);
  assert.equal(body.getAttribute('data-tl-home-prehide'), null);
  ctrl.destroy();
  assert.equal(homeGreetingWrap.getAttribute('data-tl-upper-zone'), null);
});

test('createOverviewController 接入 auxPaneCtrl 时严格单向唤醒并在 open-active 隐藏面板按钮、保留设置入口', () => {
  const ov = loadOverviewModule();
  const { doc, chatPane, composerRoot } = buildFakeChatDom();
  const win = { setInterval: () => 1, clearInterval: () => {} };

  let currentStatus = 'open-active';
  let activatedCount = 0;
  let openedSettingsTabs = [];

  const ctrl = ov.createOverviewController({
    doc,
    win,
    detectTheme: () => 'light',
    formatCountdown: () => '1h',
    auxPaneCtrl: {
      inspect: () => ({ status: currentStatus }),
      activate: () => {
        activatedCount++;
      },
      openSettings: (tab) => {
        openedSettingsTabs.push(tab);
      },
    },
    onQueryChange: () => {},
  });

  const sampleState = {
    ok: true,
    hasConversation: false,
    composerModel: 'Gemini 4 Hydrogen (Medium)',
    quota: { available: false, groups: [] },
    overview: {
      preChatContext: { modelDisplay: 'Gemini 4 Hydrogen', maxText: '512.0K', maxSource: 'reference' },
      watchdog: { enabled: true, running: true, lsHealthy: true, activeIncidents: [] },
      runningOthers: { count: 0, titles: [] },
      usage: { period: 'day', seriesPeriod: 'day', selectedKey: '2026-12-01', selected: { totalText: '0', turns: 0 }, series: [], byModel: [] },
    },
  };
  const prefs = { lang: 'zh-CN', inlineStatus: { enabled: true, showEmptyOverview: true } };

  // 1) open-active: 隐藏 "面板 ↗" 防止误关，但保留 ⚙ 设置按钮
  ctrl.sync({ state: sampleState, prefs, failCount: 0, composerRoot });
  const hostEl = chatPane.children.find((c) => c.id === ov.OVERVIEW_HOST_ID);
  const btnsActive = hostEl.shadowRoot.querySelectorAll('button').filter((b) => b.className.includes('ov-open-btn'));
  assert.equal(btnsActive.some((b) => b.textContent.includes('面板')), false);
  const gearBtn = btnsActive.find((b) => b.textContent === '⚙');
  assert.ok(gearBtn);
  gearBtn.click();
  assert.deepEqual(openedSettingsTabs, ['inline']);

  // 2) open-inactive: 显示 "切至面板 ↗" 且点击切回
  currentStatus = 'open-inactive';
  ctrl.sync({ state: sampleState, prefs, failCount: 0, composerRoot });
  const btnsInactive = hostEl.shadowRoot.querySelectorAll('button').filter((b) => b.className.includes('ov-open-btn'));
  const switchBtn = btnsInactive.find((b) => b.textContent === '切至面板 ↗');
  assert.ok(switchBtn);
  switchBtn.click();
  assert.equal(activatedCount, 1);

  // 3) closed: 显示 "面板 ↗" 且点击触发打开
  currentStatus = 'closed';
  ctrl.sync({ state: sampleState, prefs, failCount: 0, composerRoot });
  const btnsClosed = hostEl.shadowRoot.querySelectorAll('button').filter((b) => b.className.includes('ov-open-btn'));
  const openBtn = btnsClosed.find((b) => b.textContent === '面板 ↗');
  assert.ok(openBtn);
  openBtn.click();
  assert.equal(activatedCount, 2);

  ctrl.destroy();
});

test('当欢迎页挂载容器被宿主限宽且底部输入框悬浮重叠时自动拓宽、计算底部避让并在卸载时还原', () => {
  const ov = loadOverviewModule();
  const body = createFakeElement('body');
  const injectedStyles = [];
  const head = {
    children: injectedStyles,
    appendChild(node) {
      injectedStyles.push(node);
      return node;
    },
  };

  const chatPane = createFakeElement('main', { className: 'agy-home' });
  chatPane.getBoundingClientRect = () => ({ top: 46, bottom: 1032, left: 275, height: 986, width: 1637 });

  const upperRegion = createFakeElement('div', { className: 'home-upper-region' });
  upperRegion.getBoundingClientRect = () => ({ top: 46, bottom: 900, left: 275, height: 854, width: 1637 });

  const narrowUpper = createFakeElement('div', { className: 'home-narrow-wrap' });
  let upperWidth = 560;
  narrowUpper.getBoundingClientRect = () => ({ top: 46, bottom: 900, left: 814, height: 854, width: upperWidth });
  const greeting = createFakeElement('div', { attrs: { 'data-testid': 'home-greeting' } });
  greeting.style.display = 'flex';
  greeting.getBoundingClientRect = () => ({ top: 200, bottom: 720, left: 820, height: 520, width: 540 });
  const greetingMark = createFakeElement('div', { className: 'home-greeting-mark' });
  greetingMark.style.display = 'block';
  greetingMark.getBoundingClientRect = () => ({ top: 200, bottom: 244, left: 1060, height: 44, width: 44 });
  const greetingTitle = createFakeElement('h1', { className: 'home-greeting-title', text: 'Good afternoon' });
  greetingTitle.style.display = 'block';
  greetingTitle.getBoundingClientRect = () => ({ top: 256, bottom: 296, left: 900, height: 40, width: 380 });
  greeting.append(greetingMark, greetingTitle);
  narrowUpper.appendChild(greeting);
  upperRegion.appendChild(narrowUpper);

  const composerDock = createFakeElement('div', { className: 'composer-dock' });
  composerDock.getBoundingClientRect = () => ({ top: 878, bottom: 1008, left: 710, height: 130, width: 768 });
  const composerRoot = createFakeElement('div', { className: 'composer-inner' });
  composerRoot.getBoundingClientRect = () => ({ top: 880, bottom: 1004, left: 712, height: 124, width: 764 });
  composerRoot.appendChild(createFakeElement('textarea'));
  composerDock.appendChild(composerRoot);

  chatPane.append(upperRegion, composerDock);
  body.appendChild(chatPane);

  const doc = {
    body,
    head,
    documentElement: body,
    getElementById: (id) => injectedStyles.find((s) => s.id === id) || null,
    createElement: (tag) => createFakeElement(tag),
    createElementNS: (_ns, tag) => createFakeElement(tag),
    contains: (node) => body.contains(node),
  };
  const win = {
    innerHeight: 1032,
    setInterval: () => 1,
    clearInterval: () => {},
    getComputedStyle: (el) => ({ maxWidth: el === narrowUpper ? '560px' : 'none' }),
  };

  const ctrl = ov.createOverviewController({
    doc,
    win,
    detectTheme: () => 'light',
    formatCountdown: () => '3h',
    onQueryChange: () => {},
  });

  const payload = {
    state: {
      ok: true,
      hasConversation: false,
      composerModel: 'Gemini Helium Extra High',
      quota: { available: false, groups: [] },
      overview: {
        preChatContext: { modelDisplay: 'Gemini Helium Extra High', maxText: null, maxSource: 'unknown' },
        watchdog: { enabled: true, running: true, lsHealthy: true, activeIncidents: [] },
        runningOthers: { count: 0, titles: [] },
        usage: { period: 'day', seriesPeriod: 'day', selectedKey: '2026-12-26', selected: { totalText: '0', turns: 0 }, series: [], byModel: [] },
      },
    },
    prefs: { lang: 'zh-CN', inlineStatus: { enabled: true, showEmptyOverview: true } },
    failCount: 0,
    composerRoot,
  };

  assert.equal(ctrl.sync(payload), true);
  // upperRegion 充当实际挂点（bottom=900 与输入框 878 重叠 22px -> 避让 50px），narrowUpper 作为被隐藏窄容器的父层也需被解除限宽
  assert.equal(upperRegion.getAttribute('data-tl-upper-zone'), '1');
  assert.equal(upperRegion.style.getPropertyValue('--tl-ov-pad-bottom'), '50px');
  assert.equal(narrowUpper.getAttribute('data-tl-ov-widen'), null);

  // 模拟更贴近真实新版的嵌套：upperRegion 自身被 max-width: 560px 限宽
  win.getComputedStyle = (el) => ({ maxWidth: el === upperRegion ? '560px' : 'none' });
  assert.equal(ctrl.sync(payload), true);
  assert.equal(upperRegion.getAttribute('data-tl-ov-widen'), '1');

  // 模拟宿主拓宽后二次 sync 不应撤回 data-tl-ov-widen 引发震荡
  upperWidth = 1637;
  win.getComputedStyle = () => ({ maxWidth: 'none' });
  assert.equal(ctrl.sync(payload), true);
  assert.equal(upperRegion.getAttribute('data-tl-ov-widen'), '1');

  // 检查宿主 CSS 偏上光学居中（顶部留白封顶）与选中卡片竖向指示条
  const hostStyle = injectedStyles[0];
  assert.ok(hostStyle.textContent.includes('data-tl-ov-widen="1"'));
  assert.ok(hostStyle.textContent.includes('justify-content: flex-start !important'));
  assert.ok(hostStyle.textContent.includes('max-height: 72px !important'));
  assert.ok(hostStyle.textContent.includes('flex: 1.6 1 0 !important'));
  assert.equal(hostStyle.textContent.includes('safe flex-end'), false);
  const mountedHost = upperRegion.children.find((c) => c.id === ov.OVERVIEW_HOST_ID);
  const shadowCss = mountedHost.shadowRoot.children[0].textContent;
  assert.equal(/\.ov-qgroup\.is-selected\s*\{[^}]*border-left/i.test(shadowCss), false);
  assert.ok(shadowCss.includes('.ov-qgroup.is-selected::before'));

  ctrl.destroy();
  assert.equal(upperRegion.getAttribute('data-tl-ov-widen'), null);
  assert.equal(upperRegion.getAttribute('data-tl-upper-zone'), null);
  assert.equal(upperRegion.style.getPropertyValue('--tl-ov-pad-bottom'), '');
});

test('当欢迎节点位于宿主自带 overflow-y:auto 的独立上方滚动区且与底栏不重叠时启用 data-tl-ov-flow、收起空白 spacer 并偏上光学居中', () => {
  const ov = loadOverviewModule();
  const body = createFakeElement('body');
  const injectedStyles = [];
  const head = {
    children: injectedStyles,
    appendChild(node) {
      injectedStyles.push(node);
      return node;
    },
  };

  const agyHome = createFakeElement('div', { className: 'agy-home' });
  agyHome.getBoundingClientRect = () => ({ top: 46, bottom: 1024, left: 275, height: 978, width: 1637 });
  const outerCol = createFakeElement('div', { className: 'w-full h-full flex flex-col items-center overflow-hidden' });
  outerCol.getBoundingClientRect = () => ({ top: 46, bottom: 1024, left: 275, height: 978, width: 1637 });

  const hostScroller = createFakeElement('div', { className: 'w-full flex-1 min-h-0 overflow-y-auto flex flex-col items-center' });
  hostScroller.getBoundingClientRect = () => ({ top: 46, bottom: 882, left: 275, height: 836, width: 1637 });
  const spacer = createFakeElement('div', { className: 'shrink min-h-0 -mb-6' });
  spacer.getBoundingClientRect = () => ({ top: 70, bottom: 312, left: 1094, height: 242, width: 0 });
  const noticeBtn = createFakeElement('button', { text: 'Release Notes' });
  noticeBtn.getBoundingClientRect = () => ({ top: 846, bottom: 870, left: 960, height: 24, width: 120 });

  const greeting = createFakeElement('div', { attrs: { 'data-testid': 'home-greeting' } });
  greeting.style.display = 'flex';
  greeting.getBoundingClientRect = () => ({ top: 312, bottom: 842, left: 291, height: 530, width: 1605 });
  const titleEl = createFakeElement('h1', { className: 'home-greeting-title', text: 'Good afternoon' });
  titleEl.style.display = 'block';
  titleEl.getBoundingClientRect = () => ({ top: 380, bottom: 420, left: 900, height: 40, width: 380 });
  greeting.appendChild(titleEl);
  hostScroller.append(spacer, greeting, noticeBtn);

  const composerDock = createFakeElement('div', { className: 'z-[1] shrink-0 w-full flex flex-col items-center' });
  composerDock.getBoundingClientRect = () => ({ top: 882, bottom: 1024, left: 275, height: 142, width: 1637 });
  const composerRoot = createFakeElement('div', { className: 'surface-composer' });
  composerRoot.getBoundingClientRect = () => ({ top: 882, bottom: 1000, left: 710, height: 118, width: 768 });
  composerRoot.appendChild(createFakeElement('textarea'));
  composerDock.appendChild(composerRoot);

  outerCol.append(hostScroller, composerDock);
  agyHome.appendChild(outerCol);
  body.appendChild(agyHome);

  const doc = {
    body,
    head,
    documentElement: body,
    getElementById: (id) => injectedStyles.find((s) => s.id === id) || null,
    createElement: (tag) => createFakeElement(tag),
    createElementNS: (_ns, tag) => createFakeElement(tag),
    contains: (node) => body.contains(node),
  };
  const win = {
    innerHeight: 1032,
    setInterval: () => 1,
    clearInterval: () => {},
    getComputedStyle: (el) => ({
      maxWidth: 'none',
      overflowY: el === hostScroller ? 'auto' : 'visible',
    }),
  };

  const ctrl = ov.createOverviewController({
    doc,
    win,
    detectTheme: () => 'light',
    formatCountdown: () => '3h',
    onQueryChange: () => {},
  });

  const flowPayload = {
    state: {
      ok: true,
      hasConversation: false,
      composerModel: 'Gemini Helium Extra High',
      quota: { available: false, groups: [] },
      overview: {
        preChatContext: { modelDisplay: 'Gemini Helium Extra High', maxText: null, maxSource: 'unknown' },
        watchdog: { enabled: true, running: true, lsHealthy: true, activeIncidents: [] },
        runningOthers: { count: 0, titles: [] },
        usage: { period: 'day', seriesPeriod: 'day', selectedKey: '2026-12-26', selected: { totalText: '0', turns: 0 }, series: [], byModel: [] },
      },
    },
    prefs: { lang: 'zh-CN', inlineStatus: { enabled: true, showEmptyOverview: true } },
    failCount: 0,
    composerRoot,
  };

  const shown = ctrl.sync(flowPayload);
  assert.equal(shown, true);
  assert.equal(greeting.getAttribute('data-tl-upper-zone'), '1');
  assert.equal(greeting.getAttribute('data-tl-ov-flow'), '1');
  assert.equal(greeting.style.getPropertyValue('--tl-ov-pad-bottom'), '');
  assert.equal(hostScroller.getAttribute('data-tl-upper-zone'), null);
  assert.equal(hostScroller.getAttribute('data-tl-ov-flow'), null);
  assert.equal(hostScroller.getAttribute('data-tl-ov-scroller'), '1');
  assert.equal(spacer.getAttribute('data-tl-ov-spacer'), '1');
  // 交互型/有文案兄弟节点绝不可被误判为空白 spacer 隐藏
  assert.equal(noticeBtn.getAttribute('data-tl-ov-spacer'), null);

  // 连续轮询 sync 稳定保持 spacer 隐藏与滚动区偏上光学居中标记，不发生震荡
  assert.equal(ctrl.sync(flowPayload), true);
  assert.equal(hostScroller.getAttribute('data-tl-ov-scroller'), '1');
  assert.equal(spacer.getAttribute('data-tl-ov-spacer'), '1');
  assert.equal(noticeBtn.getAttribute('data-tl-ov-spacer'), null);

  const css = injectedStyles[0].textContent;
  assert.ok(css.includes('[data-testid="home-greeting"] > svg'));
  assert.ok(css.includes('[data-tl-ov-spacer="1"] { display: none !important; }'));
  assert.ok(css.includes('[data-tl-ov-scroller="1"]::before'));
  assert.ok(css.includes('[data-tl-ov-scroller="1"]::after'));
  assert.ok(css.includes('max-height: 72px !important'));
  assert.ok(css.includes('[data-tl-ov-flow="1"]'));
  assert.ok(css.includes('flex-shrink: 0 !important'));
  assert.ok(css.includes('overflow-y: visible !important'));
  assert.ok(css.includes('padding-bottom: 0 !important'));

  ctrl.destroy();
  assert.equal(greeting.getAttribute('data-tl-ov-flow'), null);
  assert.equal(greeting.getAttribute('data-tl-upper-zone'), null);
  assert.equal(hostScroller.getAttribute('data-tl-ov-scroller'), null);
  assert.equal(spacer.getAttribute('data-tl-ov-spacer'), null);
});

test('冷启动水合期绝不误隐藏 flex-1 外层滚动区，紧凑欢迎区就绪后贴邻底栏仍正常启用偏上光学居中', () => {
  const ov = loadOverviewModule();
  const body = createFakeElement('body');
  const injectedStyles = [];
  const head = {
    children: injectedStyles,
    appendChild(node) {
      injectedStyles.push(node);
      return node;
    },
  };

  const agyHome = createFakeElement('div', { className: 'agy-home' });
  agyHome.getBoundingClientRect = () => ({ top: 46, bottom: 1024, left: 275, height: 978, width: 1637 });
  const outerCol = createFakeElement('div', { className: 'w-full h-full flex flex-col items-center overflow-hidden' });
  outerCol.getBoundingClientRect = () => ({ top: 46, bottom: 1024, left: 275, height: 978, width: 1637 });

  const hostScroller = createFakeElement('div', { className: 'w-full flex-1 min-h-0 overflow-y-auto flex flex-col items-center' });
  hostScroller.style.display = 'flex';
  // 与下方 composerDock 精确在 y=882 贴邻（无悬浮重叠）
  hostScroller.getBoundingClientRect = () => ({ top: 46, bottom: 882, left: 275, height: 836, width: 1637 });
  const spacer = createFakeElement('div', { className: 'shrink min-h-0 -mb-6' });
  spacer.getBoundingClientRect = () => ({ top: 70, bottom: 312, left: 1094, height: 242, width: 0 });
  hostScroller.appendChild(spacer);

  const composerDock = createFakeElement('div', { className: 'z-[1] shrink-0 w-full flex flex-col items-center' });
  composerDock.getBoundingClientRect = () => ({ top: 882, bottom: 1024, left: 275, height: 142, width: 1637 });
  const composerRoot = createFakeElement('div', { className: 'surface-composer' });
  composerRoot.getBoundingClientRect = () => ({ top: 882, bottom: 1000, left: 710, height: 118, width: 768 });
  composerRoot.appendChild(createFakeElement('textarea'));
  composerDock.appendChild(composerRoot);

  outerCol.append(hostScroller, composerDock);
  agyHome.appendChild(outerCol);
  body.appendChild(agyHome);

  const doc = {
    body,
    head,
    documentElement: body,
    getElementById: (id) => injectedStyles.find((s) => s.id === id) || null,
    createElement: (tag) => createFakeElement(tag),
    createElementNS: (_ns, tag) => createFakeElement(tag),
    contains: (node) => body.contains(node),
  };
  const win = {
    innerHeight: 1032,
    setInterval: () => 1,
    clearInterval: () => {},
    getComputedStyle: (el) => ({
      maxWidth: 'none',
      overflowY: el === hostScroller ? 'auto' : 'visible',
      flexGrow: el === hostScroller ? '1' : '0',
    }),
  };

  const ctrl = ov.createOverviewController({
    doc,
    win,
    detectTheme: () => 'light',
    formatCountdown: () => '3h',
    onQueryChange: () => {},
  });

  const payload = {
    state: {
      ok: true,
      hasConversation: false,
      composerModel: 'Gemini Neon Extra High',
      quota: { available: false, groups: [] },
      overview: {
        preChatContext: { modelDisplay: 'Gemini Neon Extra High', maxText: '512.0K', maxSource: 'reference' },
        watchdog: { enabled: true, running: true, lsHealthy: true, activeIncidents: [] },
        runningOthers: { count: 0, titles: [] },
        usage: { period: 'day', seriesPeriod: 'day', selectedKey: '2026-12-29', selected: { totalText: '0', turns: 0 }, series: [], byModel: [] },
      },
    },
    prefs: { lang: 'zh-CN', inlineStatus: { enabled: true, showEmptyOverview: true } },
    failCount: 0,
    composerRoot,
  };

  // 1) 冷启动帧：home-greeting 尚未挂载，严禁把外层 flex-1 hostScroller 当作欢迎节点隐藏
  assert.equal(ov.findEmptyWelcomeTarget(doc, composerRoot, win), null);
  assert.equal(ctrl.sync(payload), false);
  assert.equal(hostScroller.style.getPropertyValue('display'), 'flex');
  assert.equal(hostScroller.getAttribute('data-tl-hidden-welcome'), null);

  // 2) 水合完成帧：紧凑型 [data-testid="home-greeting"]（高 120px）挂入 hostScroller
  const greeting = createFakeElement('div', { attrs: { 'data-testid': 'home-greeting' } });
  greeting.style.display = 'flex';
  greeting.getBoundingClientRect = () => ({ top: 312, bottom: 432, left: 720, height: 120, width: 480 });
  const titleEl = createFakeElement('h1', { className: 'home-greeting-title', text: 'Good afternoon' });
  titleEl.getBoundingClientRect = () => ({ top: 380, bottom: 420, left: 760, height: 40, width: 380 });
  greeting.appendChild(titleEl);
  hostScroller.appendChild(greeting);

  // 即使窗口初始较矮（hostScroller 高仅 280px < 0.45*winHeight），promoteWelcomeWrapper 也不得向上吞入 hostScroller
  hostScroller.getBoundingClientRect = () => ({ top: 46, bottom: 326, left: 275, height: 280, width: 1637 });
  greeting.getBoundingClientRect = () => ({ top: 140, bottom: 260, left: 720, height: 120, width: 480 });
  composerDock.getBoundingClientRect = () => ({ top: 326, bottom: 468, left: 275, height: 142, width: 1637 });
  assert.equal(ov.findEmptyWelcomeTarget(doc, composerRoot, win), greeting);

  // 恢复常规窗口高度（hostScroller.bottom === composerDock.top === 882），挂载后 hostScroller 保持可见并启用 data-tl-ov-scroller
  hostScroller.getBoundingClientRect = () => ({ top: 46, bottom: 882, left: 275, height: 836, width: 1637 });
  greeting.getBoundingClientRect = () => ({ top: 312, bottom: 432, left: 720, height: 120, width: 480 });
  composerDock.getBoundingClientRect = () => ({ top: 882, bottom: 1024, left: 275, height: 142, width: 1637 });
  assert.equal(ctrl.sync(payload), true);
  assert.equal(hostScroller.style.getPropertyValue('display'), 'flex');
  assert.equal(hostScroller.getAttribute('data-tl-hidden-welcome'), null);
  assert.equal(hostScroller.getAttribute('data-tl-ov-scroller'), '1');
  assert.equal(spacer.getAttribute('data-tl-ov-spacer'), '1');
  assert.equal(spacer.getAttribute('data-tl-hidden-welcome'), null);
  assert.equal(greeting.getAttribute('data-tl-hidden-welcome'), '1');
  assert.ok(hostScroller.children.some((c) => c.id === ov.OVERVIEW_HOST_ID));

  ctrl.destroy();
  assert.equal(hostScroller.getAttribute('data-tl-ov-scroller'), null);
  assert.equal(spacer.getAttribute('data-tl-ov-spacer'), null);
  assert.equal(greeting.style.getPropertyValue('display'), 'flex');
});

test('collectSiblingWelcomeNodes 不隐藏纯空白布局占位 spacer，仅收集承载文案或 Logo 媒体的欢迎兄弟', () => {
  const ov = loadOverviewModule();
  const body = createFakeElement('body');
  const sharedCol = createFakeElement('div', { className: 'centered-col' });
  sharedCol.getBoundingClientRect = () => ({ top: 46, bottom: 1024, left: 275, height: 978, width: 1637 });

  const topSpacer = createFakeElement('div', { className: 'top-spacer' });
  topSpacer.getBoundingClientRect = () => ({ top: 46, bottom: 260, left: 275, height: 214, width: 1637 });
  const logoNode = createFakeElement('div', { className: 'brand-logo' });
  logoNode.getBoundingClientRect = () => ({ top: 260, bottom: 304, left: 1060, height: 44, width: 44 });
  logoNode.appendChild(createFakeElement('svg'));
  const greeting = createFakeElement('div', { attrs: { 'data-testid': 'home-greeting' }, text: 'Good afternoon' });
  greeting.getBoundingClientRect = () => ({ top: 312, bottom: 352, left: 820, height: 40, width: 480 });
  const composerDock = createFakeElement('div', { className: 'composer-dock' });
  composerDock.getBoundingClientRect = () => ({ top: 380, bottom: 520, left: 710, height: 140, width: 768 });
  const composerRoot = createFakeElement('div');
  composerRoot.appendChild(createFakeElement('textarea'));
  composerDock.appendChild(composerRoot);
  const bottomSpacer = createFakeElement('div', { className: 'bottom-spacer' });
  bottomSpacer.getBoundingClientRect = () => ({ top: 520, bottom: 1024, left: 275, height: 504, width: 1637 });

  sharedCol.append(topSpacer, logoNode, greeting, composerDock, bottomSpacer);
  body.appendChild(sharedCol);

  const doc = { body, documentElement: body, contains: (n) => body.contains(n) };
  const siblings = ov.collectSiblingWelcomeNodes(greeting, composerRoot, doc, { innerHeight: 1032 });
  assert.equal(siblings.includes(greeting), true);
  assert.equal(siblings.includes(logoNode), true);
  assert.equal(siblings.includes(topSpacer), false);
  assert.equal(siblings.includes(bottomSpacer), false);
});
