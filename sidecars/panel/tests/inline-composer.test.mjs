/**
 * inline-composer.js 单元测试：借助 vm 沙箱验证幂等防重入、cascadeId 解析、多锚点防误伤、窄窗口折叠优先级及高水位 /compact 填入边界。
 *
 * @author Ateng
 * @since 2026-11-30
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = join(__dirname, '..', 'inline-composer.js');

function loadInlineHelpers() {
  const code = readFileSync(SCRIPT_PATH, 'utf8');
  const sandbox = {
    globalThis: null,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URL,
    URLSearchParams,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    Promise,
    Error,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox, { filename: 'inline-composer.js' });
  return sandbox.__tokenLensInlineHelpers;
}

test('extractCascadeId 与 extractComposerModel 正确解析路由/DOM 并清洗模型标签', () => {
  const helpers = loadInlineHelpers();

  const uuid = 'a1b2c3d4-e5f6-4789-8abc-1234567890ab';
  assert.equal(
    helpers.extractCascadeIdFromLocation({ pathname: `/c/${uuid}`, hash: '', search: '' }),
    uuid,
  );
  assert.equal(
    helpers.extractCascadeIdFromLocation({ pathname: '/', hash: `#/c/${uuid}`, search: '' }),
    uuid,
  );
  assert.equal(
    helpers.extractCascadeIdFromLocation({ pathname: '/workspace', hash: '', search: `?conversationId=${uuid}` }),
    uuid,
  );
  assert.equal(
    helpers.extractCascadeIdFromLocation({ pathname: '/new', hash: '', search: '' }),
    null,
  );

  // 空白新对话中即使全局侧边栏存在其他 [data-cascade-id]，也不能跨区串台拾取
  const sidebarOnlyDoc = {
    querySelector: () => ({ getAttribute: () => uuid }),
  };
  const bareComposer = { getAttribute: () => null, parentElement: null };
  assert.equal(
    helpers.extractCascadeIdFromDom(sidebarOnlyDoc, { pathname: '/new', hash: '', search: '' }, bareComposer),
    null,
  );

  // 当 composer 祖先容器自身携带 data-cascade-id 时正常解析
  const activeComposer = {
    getAttribute: () => null,
    parentElement: { getAttribute: () => uuid, parentElement: null },
  };
  assert.equal(
    helpers.extractCascadeIdFromDom(sidebarOnlyDoc, { pathname: '/new', hash: '', search: '' }, activeComposer),
    uuid,
  );

  assert.equal(helpers.cleanModelText('  Gemini 4 Hydrogen (XHigh) ▾ '), 'Gemini 4 Hydrogen (XHigh)');
});

test('computeCollapseFlags 严格按“上下文 > 配额数字 > 配额刷新进度条 > 会话/今日用量 > 速率”优先级渐进折叠', () => {
  const helpers = loadInlineHelpers();
  const allOn = { showRate: true, showUsage: true, showContext: true, showQuota: true, showQuotaResetBar: true };

  // 宽屏及中等偏宽（420px）全部显示
  assert.deepEqual({ ...helpers.computeCollapseFlags(420, allOn) }, {
    rate: true,
    usage: true,
    context: true,
    quota: true,
    quotaResetBar: true,
    compactQuota: false,
  });

  // 中等宽度（<400）先折叠速率
  assert.deepEqual({ ...helpers.computeCollapseFlags(360, allOn) }, {
    rate: false,
    usage: true,
    context: true,
    quota: true,
    quotaResetBar: true,
    compactQuota: false,
  });

  // 较窄（<330）再折叠配额倒计时进度环与会话/今日用量
  assert.deepEqual({ ...helpers.computeCollapseFlags(300, allOn) }, {
    rate: false,
    usage: false,
    context: true,
    quota: true,
    quotaResetBar: false,
    compactQuota: false,
  });

  // 极窄（<270）保留上下文 + 缩写配额
  assert.deepEqual({ ...helpers.computeCollapseFlags(240, allOn) }, {
    rate: false,
    usage: false,
    context: true,
    quota: true,
    quotaResetBar: false,
    compactQuota: true,
  });

  // 关闭配额或关闭倒计时开关均联动隐藏进度条
  assert.deepEqual(
    { ...helpers.computeCollapseFlags(700, { showRate: false, showUsage: true, showContext: true, showQuota: false, showQuotaResetBar: true }) },
    { rate: false, usage: true, context: true, quota: false, quotaResetBar: false, compactQuota: false },
  );
  assert.deepEqual(
    { ...helpers.computeCollapseFlags(700, { ...allOn, showQuotaResetBar: false }) },
    { rate: true, usage: true, context: true, quota: true, quotaResetBar: false, compactQuota: false },
  );
});

test('isRejectedEditorContext 屏蔽代码行内编辑框与终端浮窗，防止误挂载', () => {
  const helpers = loadInlineHelpers();
  assert.equal(helpers.isExcludedSelectorChain(['monaco-editor', 'inline-edit']), true);
  assert.equal(helpers.isExcludedSelectorChain(['quick-input-widget']), true);
  assert.equal(helpers.isExcludedSelectorChain(['xterm-helper-textarea']), true);
  assert.equal(helpers.isExcludedSelectorChain(['agy-composer-shell', 'agy-composer-footer']), false);
});

test('fillComposerCompactText 仅填入 /compact 并聚焦而不触发表单提交或发送按钮', () => {
  const helpers = loadInlineHelpers();
  let focused = false;
  let dispatchedEvents = [];
  let submitCount = 0;

  const fakeInput = {
    tagName: 'TEXTAREA',
    value: 'draft',
    focus() {
      focused = true;
    },
    dispatchEvent(evt) {
      dispatchedEvents.push(evt.type);
    },
    setSelectionRange() {},
  };

  const ok = helpers.fillComposerText(fakeInput, '/compact', {
    createInputEvent: (type) => ({ type }),
  });

  assert.equal(ok, true);
  assert.equal(fakeInput.value, '/compact');
  assert.equal(focused, true);
  assert.ok(dispatchedEvents.includes('input'));
  assert.equal(submitCount, 0);
});

test('resolveInsertBeforeNode 即使发送按钮无 send 语义属性也能准确插在右侧按钮组前', () => {
  const helpers = loadInlineHelpers();

  const modelWrapper = {
    tagName: 'DIV',
    getAttribute: () => null,
    querySelector: (sel) => (sel.includes('model-selector-trigger') ? {} : null),
  };
  const micBtn = {
    tagName: 'BUTTON',
    previousElementSibling: modelWrapper,
    getAttribute: (k) => (k === 'aria-label' ? 'Voice input' : null),
  };
  const unlabeledSendBtn = {
    tagName: 'BUTTON',
    previousElementSibling: micBtn,
    getAttribute: () => null,
  };
  const toolbar = {
    children: [modelWrapper, micBtn, unlabeledSendBtn],
    querySelector: () => null,
  };

  // 即使 unlabeledSendBtn 没被选择器识别，也能回退末位动作按钮并自动越过麦克风按钮插在左侧
  const anchor = helpers.resolveInsertBeforeNode(toolbar, null);
  assert.equal(anchor, micBtn);
});

test('computeQuotaResetProgress 按 0->1 计算走向重置的已推进比例并在满额待激活或归零时准确标态', () => {
  const helpers = loadInlineHelpers();
  const baseMs = Date.parse('2026-12-01T10:00:00Z');

  // 5h 窗口还剩 2.5h -> 剩余 0.5 / 重置推进 0.5
  const p5h = helpers.computeQuotaResetProgress(
    { window: '5h', isIdleFull: false, resetTime: '2026-12-01T12:30:00Z' },
    baseMs,
    baseMs,
  );
  assert.equal(p5h.isIdleFull, false);
  assert.equal(p5h.needsRefresh, false);
  assert.ok(Math.abs(p5h.remainingRatio - 0.5) < 1e-6);
  assert.ok(Math.abs(p5h.elapsedRatio - 0.5) < 1e-6);

  // 周窗口还剩 1 天 -> 剩余 1/7，重置已推进 6/7（约 85.7%）
  const pWk = helpers.computeQuotaResetProgress(
    { window: 'weekly', isIdleFull: false, resetTime: '2026-12-02T10:00:00Z' },
    baseMs,
    baseMs,
  );
  assert.ok(Math.abs(pWk.remainingRatio - 1 / 7) < 1e-6);
  assert.ok(Math.abs(pWk.elapsedRatio - 6 / 7) < 1e-6);

  // 100% 满额待激活隐藏进度环
  const pIdle = helpers.computeQuotaResetProgress({ window: '5h', isIdleFull: true }, baseMs, baseMs);
  assert.equal(pIdle.isIdleFull, true);
  assert.equal(pIdle.remainingRatio, null);
  assert.equal(pIdle.elapsedRatio, null);

  // 倒计时归零标记 needsRefresh=true，剩余为 0，重置进度为 1
  const pZero = helpers.computeQuotaResetProgress(
    { window: '5h', isIdleFull: false, resetTime: '2026-12-01T09:59:50Z' },
    baseMs,
    baseMs,
  );
  assert.equal(pZero.remainingRatio, 0);
  assert.equal(pZero.elapsedRatio, 1);
  assert.equal(pZero.needsRefresh, true);
});

test('insertCompactIntoComposer 兼容富文本空节点、优先走 execCommand 并严格保护已有草稿', () => {
  const helpers = loadInlineHelpers();

  // 1) 富文本 contenteditable 含零宽字符空占位，走 execCommand('insertText') 写入
  let execCalls = [];
  const richBox = {
    tagName: 'DIV',
    textContent: '\u200B\n',
    innerText: '\u200B\n',
    parentElement: null,
    getAttribute: (k) => (k === 'contenteditable' ? 'true' : k === 'role' ? 'textbox' : null),
    focus() {},
    dispatchEvent() {},
  };
  const fakeDoc = {
    execCommand(cmd, _ui, val) {
      execCalls.push({ cmd, val });
      richBox.textContent = val;
      richBox.innerText = val;
      return true;
    },
  };
  const composerRoot = {
    querySelectorAll: () => [richBox],
    querySelector: () => richBox,
  };

  const resOk = helpers.insertCompactIntoComposer(composerRoot, fakeDoc, { setTimeout: () => 0 });
  assert.equal(resOk.ok, true);
  assert.equal(resOk.mode, 'inserted');
  assert.deepEqual(execCalls, [{ cmd: 'insertText', val: '/compact' }]);
  assert.equal(helpers.readComposerPlainText(richBox), '/compact');

  // 2) 再次点击时识别已存在 /compact 而不重复拼接
  const resAlready = helpers.insertCompactIntoComposer(composerRoot, fakeDoc, { setTimeout: () => 0 });
  assert.equal(resAlready.ok, true);
  assert.equal(resAlready.mode, 'already_present');
  assert.equal(execCalls.length, 1);

  // 3) 输入框已有其他草稿时坚决拒绝覆盖
  richBox.textContent = '请帮我继续排查这段代码';
  richBox.innerText = '请帮我继续排查这段代码';
  const resDraft = helpers.insertCompactIntoComposer(composerRoot, fakeDoc, { setTimeout: () => 0 });
  assert.equal(resDraft.ok, false);
  assert.equal(resDraft.reason, 'has_draft');
  assert.equal(helpers.readComposerPlainText(richBox), '请帮我继续排查这段代码');
});

test('inspectAuxPaneState 与 activateTokenLensPane 遵循单向打开、防误关闭及 + 菜单唤醒语义', async () => {
  const helpers = loadInlineHelpers();

  function makeNode({
    tagName = 'BUTTON',
    id = '',
    text = '',
    attrs = {},
    className = '',
    children = [],
    rect = { top: 20, left: 900, width: 80, height: 24 },
  } = {}) {
    const node = {
      tagName,
      id,
      className,
      textContent: text,
      children,
      parentElement: null,
      offsetParent: {},
      clicked: 0,
      _attrs: new Map(Object.entries(attrs)),
      getAttribute(k) {
        return this._attrs.get(k) ?? null;
      },
      setAttribute(k, v) {
        if (k === 'class') this.className = String(v);
        this._attrs.set(k, String(v));
      },
      getBoundingClientRect: () => rect,
      getClientRects: () => [rect],
      click() {
        this.clicked++;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (cur) => {
          for (const c of cur.children || []) {
            if (matchSel(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
    };
    for (const c of children) c.parentElement = node;
    return node;
  }

  function matchSel(el, sel) {
    return sel.split(',').some((raw) => {
      const s = raw.trim();
      if (s === 'button') return el.tagName === 'BUTTON';
      if (s === '[role="button"]') return el.getAttribute('role') === 'button';
      if (s === '[role="tab"]') return el.getAttribute('role') === 'tab';
      if (s === '[role="tablist"]') return el.getAttribute('role') === 'tablist';
      if (s === '[role="menuitem"]' || s.endsWith('[role="menuitem"]')) return el.getAttribute('role') === 'menuitem';
      if (s.startsWith('iframe') || s.startsWith('webview') || s.endsWith(' iframe') || s.endsWith(' webview')) {
        return el.tagName === 'IFRAME' || el.tagName === 'WEBVIEW';
      }
      if (s.includes('data-sidecar-id="token-lens"')) return el.getAttribute('data-sidecar-id') === 'token-lens';
      if (s.includes('Token Lens')) {
        return /token lens/i.test(`${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''}`);
      }
      return false;
    });
  }

  function makeDoc(rootChildren) {
    const rootNode = makeNode({ tagName: 'BODY', children: rootChildren });
    return {
      querySelectorAll: (sel) => rootNode.querySelectorAll(sel),
      dispatchEvent: () => true,
    };
  }

  // 场景 1：已打开且处于激活态 -> open-active，点击 activate 不得触发任何 click（绝不关闭！）
  const closeChildBtn = makeNode({ attrs: { 'aria-label': 'Close Token Lens' }, text: '×' });
  const activeTab = makeNode({
    tagName: 'DIV',
    text: 'Token Lens',
    attrs: { role: 'tab', 'aria-selected': 'true', 'data-sidecar-id': 'token-lens' },
    children: [closeChildBtn],
  });
  const docActive = makeDoc([makeNode({ tagName: 'DIV', attrs: { role: 'tablist' }, children: [activeTab] })]);
  assert.equal(helpers.inspectAuxPaneState(docActive, { innerWidth: 1280 }).status, 'open-active');
  const activeRes = await helpers.activateTokenLensPane(docActive, { innerWidth: 1280 });
  assert.equal(activeRes.ok, true);
  assert.equal(activeRes.mode, 'already_active');
  assert.equal(activeTab.clicked, 0);
  assert.equal(closeChildBtn.clicked, 0);

  // 场景 2：已打开但在后台页签 -> open-inactive，点击切换到 Token Lens Tab 本身，绝不点关闭按钮
  const reviewTab = makeNode({ tagName: 'BUTTON', text: 'Review', attrs: { role: 'tab', 'aria-selected': 'true' } });
  const bgCloseBtn = makeNode({ attrs: { 'aria-label': 'Close Token Lens' }, text: '×' });
  const inactiveTab = makeNode({
    tagName: 'DIV',
    text: 'Token Lens',
    attrs: { role: 'tab', 'aria-selected': 'false' },
    children: [bgCloseBtn],
  });
  const docBg = makeDoc([makeNode({ tagName: 'DIV', attrs: { role: 'tablist' }, children: [reviewTab, inactiveTab] })]);
  assert.equal(helpers.inspectAuxPaneState(docBg, { innerWidth: 1280 }).status, 'open-inactive');
  const bgRes = await helpers.activateTokenLensPane(docBg, { innerWidth: 1280 });
  assert.equal(bgRes.mode, 'switched_tab');
  assert.equal(inactiveTab.clicked, 1);
  assert.equal(bgCloseBtn.clicked, 0);

  // 场景 3：未打开时排除输入框左下角 "+"，只认右上角 Aux Pane "+" 并在菜单弹出后点击 Token Lens 项
  const composerPlus = makeNode({
    text: '+',
    rect: { top: 760, left: 260, width: 24, height: 24 },
  });
  const fakeComposerRoot = makeNode({ tagName: 'DIV', children: [composerPlus] });
  const msgPill = makeNode({
    text: 'Token Lens',
    attrs: { 'aria-label': 'Token Lens', 'data-message-id': 'msg-1' },
    rect: { top: 320, left: 400, width: 100, height: 24 },
  });
  const menuItems = [];
  const auxAddBtn = makeNode({
    text: '+',
    attrs: { 'aria-label': 'Add Panel Tab' },
    rect: { top: 20, left: 1180, width: 24, height: 24 },
  });
  auxAddBtn.click = () => {
    auxAddBtn.clicked++;
    const item = makeNode({
      text: 'Token Lens',
      attrs: { role: 'menuitem' },
      rect: { top: 50, left: 1100, width: 140, height: 28 },
    });
    menuItems.push(item);
  };
  const auxTablist = makeNode({
    tagName: 'DIV',
    attrs: { role: 'tablist' },
    children: [reviewTab, auxAddBtn],
    rect: { top: 18, left: 820, width: 420, height: 28 },
  });
  const menuWrap = makeNode({ tagName: 'DIV', attrs: { role: 'menu' }, children: menuItems });
  const docClosed = makeDoc([fakeComposerRoot, msgPill, auxTablist, menuWrap]);

  const closedState = helpers.inspectAuxPaneState(docClosed, { innerWidth: 1280 }, fakeComposerRoot);
  assert.equal(closedState.status, 'closed');
  assert.equal(closedState.addBtn, auxAddBtn);
  const openRes = await helpers.activateTokenLensPane(
    docClosed,
    { innerWidth: 1280, setTimeout: (fn) => fn() },
    fakeComposerRoot,
  );
  assert.equal(openRes.ok, true);
  assert.equal(openRes.mode, 'opened_from_menu');
  assert.equal(composerPlus.clicked, 0);
  assert.equal(auxAddBtn.clicked, 1);
  assert.equal(menuItems[0].clicked, 1);

  // 场景 4：既未打开也找不到安全 + 按钮 -> unavailable（隐藏假按钮）
  const docUnavailable = makeDoc([fakeComposerRoot, msgPill]);
  assert.equal(
    helpers.inspectAuxPaneState(docUnavailable, { innerWidth: 1280 }, fakeComposerRoot).status,
    'unavailable',
  );
});

test('computeQuotaRingDashoffset 精确生成从满环到归零的空心圆环 stroke-dashoffset', () => {
  const helpers = loadInlineHelpers();
  const c = 2 * Math.PI * 6.5;
  assert.equal(helpers.computeQuotaRingDashoffset(1), 0);
  assert.equal(helpers.computeQuotaRingDashoffset(0), Number(c.toFixed(2)));
  assert.ok(Math.abs(helpers.computeQuotaRingDashoffset(0.5) - c * 0.5) < 0.05);
  assert.ok(Math.abs(helpers.computeQuotaRingDashoffset(0.25) - c * 0.75) < 0.05);
  assert.equal(helpers.computeQuotaRingDashoffset(-1), Number(c.toFixed(2)));
  assert.equal(helpers.computeQuotaRingDashoffset(2), 0);
});

test('findComposerMountPoint 择优命中包含模型选择器与右侧动作区的共享底栏而非内层窄盒', () => {
  const helpers = loadInlineHelpers();
  const makeEl = (tagName, { testId = null, role = null, children = [] } = {}) => {
    const el = {
      tagName,
      children,
      parentElement: null,
      offsetParent: {},
      getAttribute: (k) => (k === 'data-testid' ? testId : k === 'role' ? role : null),
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            if (match(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
    };
    for (const c of children) c.parentElement = el;
    return el;
  };
  const match = (el, sel) =>
    sel.split(',').some((raw) => {
      const s = raw.trim();
      if (s.startsWith('.')) return String(el.className || '').split(/\s+/).includes(s.slice(1));
      if (s === 'textarea') return el.tagName === 'TEXTAREA';
      if (s === '[data-testid="model-selector-trigger"]') return el.getAttribute('data-testid') === 'model-selector-trigger';
      if (s === '[data-testid="send-button"]') return el.getAttribute('data-testid') === 'send-button';
      if (s === 'button') return el.tagName === 'BUTTON';
      if (s === '[role="button"]') return el.getAttribute('role') === 'button';
      return false;
    });

  const modelBtn = makeEl('BUTTON', { testId: 'model-selector-trigger' });
  const plusBtn = makeEl('BUTTON');
  const leftGroup = makeEl('DIV', { children: [plusBtn, modelBtn] });

  const sendBtn = makeEl('BUTTON', { testId: 'send-button' });
  const rightGroup = makeEl('DIV', { children: [sendBtn] });

  const sharedFooter = makeEl('DIV', { children: [leftGroup, rightGroup] });
  const inputBox = makeEl('TEXTAREA');
  const composerCard = makeEl('DIV', { children: [inputBox, sharedFooter] });
  const doc = {
    querySelectorAll: (sel) => composerCard.querySelectorAll(sel),
  };

  const mount = helpers.findComposerMountPoint(doc);
  assert.ok(mount);
  assert.equal(mount.toolbar, sharedFooter);
  assert.equal(mount.composerRoot, composerCard);
  assert.equal(mount.insertBeforeNode, rightGroup);
});

test('isElementChainVisible 与 findComposerMountPoint 跳过隐藏保活标签并跟随当前聚焦输入框', () => {
  const helpers = loadInlineHelpers();
  const makeNode = (tagName, { testId = null, attrs = {}, style = {}, children = [], rect = { width: 400, height: 32 } } = {}) => {
    const node = {
      tagName,
      children,
      parentElement: null,
      offsetParent: {},
      style: { ...style },
      hidden: Boolean(attrs.hidden),
      getAttribute: (k) => (k === 'data-testid' ? testId : attrs[k] ?? null),
      getBoundingClientRect: () => rect,
      getClientRects: () => (rect.width > 0 && rect.height > 0 ? [rect] : []),
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            if (match(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
    };
    for (const c of children) c.parentElement = node;
    return node;
  };
  const match = (el, sel) =>
    sel.split(',').some((raw) => {
      const s = raw.trim();
      if (s.startsWith('.')) return String(el.className || '').split(/\s+/).includes(s.slice(1));
      if (s === 'textarea') return el.tagName === 'TEXTAREA';
      if (s === '[data-testid="model-selector-trigger"]') return el.getAttribute('data-testid') === 'model-selector-trigger';
      if (s === '[data-testid="send-button"]') return el.getAttribute('data-testid') === 'send-button';
      if (s === 'button') return el.tagName === 'BUTTON';
      if (s === '[role="button"]') return el.getAttribute('role') === 'button';
      return false;
    });

  const buildPane = (idSuffix, style = {}, attrs = {}) => {
    const modelBtn = makeNode('BUTTON', { testId: 'model-selector-trigger', rect: { width: 120, height: 24 } });
    const sendBtn = makeNode('BUTTON', { testId: 'send-button', rect: { width: 24, height: 24 } });
    const toolbar = makeNode('DIV', { children: [modelBtn, sendBtn], rect: { width: 600, height: 28 } });
    const input = makeNode('TEXTAREA', { rect: { width: 600, height: 48 } });
    const card = makeNode('DIV', { attrs: { id: `card-${idSuffix}` }, children: [input, toolbar] });
    const tabPane = makeNode('DIV', { style, attrs, children: [card] });
    return { tabPane, card, toolbar, input };
  };

  // 保活但已通过 CSS display:none 隐藏的旧会话标签，以及另一个可见但未聚焦会话，和一个当前聚焦会话
  const hiddenPane = buildPane('hidden', { display: 'none' });
  const visiblePane1 = buildPane('v1');
  const visiblePane2 = buildPane('v2');
  const body = makeNode('BODY', { children: [hiddenPane.tabPane, visiblePane1.tabPane, visiblePane2.tabPane] });

  const doc = {
    body,
    documentElement: body,
    activeElement: visiblePane2.input,
    contains: (el) => body.contains(el),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
  };

  assert.equal(helpers.isElementChainVisible(hiddenPane.toolbar, doc, {}), false);
  assert.equal(helpers.isElementChainVisible(visiblePane1.toolbar, doc, {}), true);

  // 未隐藏且聚焦于 visiblePane2 时应优先命中 visiblePane2
  const m2 = helpers.findComposerMountPoint(doc, {});
  assert.equal(m2.toolbar, visiblePane2.toolbar);
  assert.equal(m2.composerRoot, visiblePane2.card);

  // 隐藏 visiblePane2（模拟切会话但不卸载 DOM）后应切回唯一可见的 visiblePane1
  visiblePane2.tabPane.setAttribute?.('aria-hidden', 'true');
  visiblePane2.tabPane.style.display = 'none';
  doc.activeElement = visiblePane1.input;
  const m1 = helpers.findComposerMountPoint(doc, {});
  assert.equal(m1.toolbar, visiblePane1.toolbar);
});

test('mountRuntime 在切换保活隐藏会话与后端短暂返回 ok:false 时保持状态栏不消失', async () => {
  const code = readFileSync(SCRIPT_PATH, 'utf8');
  const listeners = new Map();

  const makeEl = (tagName, { id = '', attrs = {}, style = {}, children = [] } = {}) => {
    const el = {
      tagName: tagName.toUpperCase(),
      nodeType: 1,
      id,
      className: '',
      _text: '',
      get textContent() {
        return this.children.length === 0 ? this._text : this._text + this.children.map((c) => c.textContent).join('');
      },
      set textContent(v) {
        this._text = String(v ?? '');
        this.children = [];
      },
      children,
      parentElement: null,
      shadowRoot: null,
      offsetParent: {},
      clientWidth: 640,
      style: { display: '', ...style },
      _attrs: new Map(Object.entries(attrs)),
      setAttribute(k, v) {
        if (k === 'class') this.className = String(v);
        this._attrs.set(k, String(v));
      },
      getAttribute(k) {
        return this._attrs.get(k) ?? null;
      },
      append(...nodes) {
        for (const n of nodes) this.appendChild(n);
      },
      appendChild(node) {
        node.parentElement = this;
        this.children.push(node);
        return node;
      },
      insertBefore(node, ref) {
        node.parentElement = this;
        const idx = ref ? this.children.indexOf(ref) : -1;
        if (idx >= 0) this.children.splice(idx, 0, node);
        else this.children.push(node);
        return node;
      },
      replaceChildren(...nodes) {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      },
      remove() {
        if (!this.parentElement) return;
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
        this.parentElement = null;
      },
      attachShadow() {
        const sr = makeEl('SHADOW-ROOT');
        this.shadowRoot = sr;
        return sr;
      },
      addEventListener() {},
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      getBoundingClientRect: () => ({ width: 640, height: 28 }),
      getClientRects: () => [{ width: 640, height: 28 }],
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            if (match(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
    };
    for (const c of children) c.parentElement = el;
    return el;
  };
  const match = (el, sel) =>
    sel.split(',').some((raw) => {
      const s = raw.trim();
      if (s.startsWith('.')) return String(el.className || '').split(/\s+/).includes(s.slice(1));
      if (s === 'textarea') return el.tagName === 'TEXTAREA';
      if (s === '[data-testid="model-selector-trigger"]') return el.getAttribute('data-testid') === 'model-selector-trigger';
      if (s === '[data-testid="send-button"]') return el.getAttribute('data-testid') === 'send-button';
      if (s === 'button') return el.tagName === 'BUTTON';
      if (s === '[role="button"]') return el.getAttribute('role') === 'button';
      return false;
    });

  const makeTab = (cascadeId, visible = true) => {
    const model = makeEl('BUTTON', { attrs: { 'data-testid': 'model-selector-trigger' } });
    const send = makeEl('BUTTON', { attrs: { 'data-testid': 'send-button' } });
    const toolbar = makeEl('DIV', { children: [model, send] });
    const input = makeEl('TEXTAREA');
    const card = makeEl('DIV', { attrs: { 'data-cascade-id': cascadeId }, children: [input, toolbar] });
    const pane = makeEl('DIV', { style: visible ? {} : { display: 'none' }, children: [card] });
    return { pane, card, toolbar, input };
  };

  const tabA = makeTab('11111111-1111-4111-8111-111111111111', true);
  const tabB = makeTab('22222222-2222-4222-8222-222222222222', false);
  const body = makeEl('BODY', { children: [tabA.pane, tabB.pane] });

  const doc = {
    body,
    documentElement: body,
    readyState: 'complete',
    visibilityState: 'visible',
    activeElement: tabA.input,
    createElement: (tag) => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    contains: (node) => body.contains(node),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    querySelector: (sel) => body.querySelector(sel),
    addEventListener: (evt, fn) => {
      if (!listeners.has(evt)) listeners.set(evt, []);
      listeners.get(evt).push(fn);
    },
    removeEventListener: () => {},
  };

  let callMode = 'ok';
  const sandbox = {
    globalThis: null,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URL,
    URLSearchParams,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    Promise,
    Error,
    document: doc,
    location: { pathname: '/', hash: '', search: '' },
    __tokenLensCall(raw) {
      const req = JSON.parse(raw);
      const res =
        callMode === 'ok'
          ? {
              ok: true,
              hasConversation: true,
              composerModel: 'Gemini 4 Hydrogen',
              preferences: {
                lang: 'zh-CN',
                inlineStatus: { enabled: true, showContext: true, showQuota: true, showQuotaResetBar: true },
              },
              metrics: { usedPercent: 45, alertLevel: 'normal', sessionText: '12万', latestRate: 120 },
              usage: { dailyText: '50万' },
              quota: {
                available: true,
                buckets: [{ window: '5h', remainingPct: 90, alertLevel: 'normal', resetsInSec: 3600 }],
              },
            }
          : { ok: false, error: 'transient_rpc_error' };
      queueMicrotask(() => sandbox.__tokenLensResolve(req.reqId, res));
    },
  };
  sandbox.document.defaultView = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox, { filename: 'inline-composer.js' });

  try {
    await new Promise((r) => setTimeout(r, 25));
    const hostA = tabA.toolbar.children.find((c) => c.id === 'tl-inline-composer-host');
    assert.ok(hostA);
    assert.equal(hostA.style.display, 'inline-flex');
    assert.ok(hostA.shadowRoot.querySelector('.qring'));
    // 5h 窗口还剩 3600s（1h），重置进度已推进 80%（4h/5h），并非剩余额度 90%
    const qringFill = hostA.shadowRoot.querySelector('.qring-fill');
    assert.ok(qringFill);
    const expectedOffset = Number((2 * Math.PI * 6.5 * (1 - 0.8)).toFixed(2));
    assert.ok(Math.abs(Number(qringFill.getAttribute('stroke-dashoffset')) - expectedOffset) <= 0.15);
    const quotaSeg = hostA.shadowRoot.querySelectorAll('.tl-seg').find((s) => s.title && s.title.includes('后重置'));
    assert.ok(quotaSeg && !quotaSeg.title.includes('undefined'));
    // 精简内嵌栏去掉静态前缀，上下文正常水位仅呈现微进度条并将精确占比放入悬停提示
    const pillText = hostA.shadowRoot.querySelector('.tl-pill').textContent;
    assert.equal(pillText.includes('累计'), false);
    assert.equal(pillText.includes('上下文'), false);
    assert.equal(pillText.includes('配额'), false);
    assert.ok(pillText.includes('120.0tok/s'));
    assert.ok(pillText.includes('12万/50万'));
    // 单桶场景保留 5h 短标区分窗口
    assert.ok(pillText.includes('5h90%'));
    const rateSeg = hostA.shadowRoot.querySelectorAll('.tl-seg').find((s) => s.textContent.includes('tok/s'));
    assert.ok(rateSeg && rateSeg.title.includes('120.0 tok/s'));
    const usageSeg = hostA.shadowRoot.querySelectorAll('.tl-seg').find((s) => s.textContent === '12万/50万');
    assert.ok(usageSeg && usageSeg.title.includes('会话累计总计') && usageSeg.title.includes('今日全量总计'));
    const ctxSeg = hostA.shadowRoot.querySelectorAll('.tl-seg').find((s) => s.querySelector('.tl-ctx-bar'));
    assert.ok(ctxSeg);
    assert.equal(ctxSeg.textContent, '');
    assert.ok(ctxSeg.title.includes('45%'));
    assert.equal(pillText.includes('45%'), false);
    const ctxFill = ctxSeg.querySelector('.tl-ctx-fill');
    assert.ok(ctxFill && ctxFill.style.width === '45.0%');

    // 1. 模拟切到 tabB（tabA 仍保留在 DOM 中仅设为 display:none），并触发一次失败响应 -> host 必须迁移到 tabB 且不隐藏
    callMode = 'err';
    tabA.pane.style.display = 'none';
    tabB.pane.style.display = '';
    doc.activeElement = tabB.input;
    for (const fn of listeners.get('focusin') || []) fn({ target: tabB.input });

    await new Promise((r) => setTimeout(r, 25));
    const hostB = tabB.toolbar.children.find((c) => c.id === 'tl-inline-composer-host');
    assert.ok(hostB);
    assert.equal(hostB.style.display, 'inline-flex');
  } finally {
    sandbox.__tokenLensInlineDestroy?.();
  }
});

test('inspectAuxPaneState 兼容新版顶栏 toggle-aux-sidebar 并继续屏蔽侧栏容器', () => {
  const helpers = loadInlineHelpers();
  const makeBtn = (testId, ariaLabel, left = 1788, top = 11) => ({
    tagName: 'BUTTON',
    parentElement: null,
    offsetParent: {},
    getAttribute: (k) => (k === 'data-testid' ? testId : k === 'aria-label' ? ariaLabel : null),
    getBoundingClientRect: () => ({ top, left, width: 28, height: 28 }),
    textContent: '',
  });
  const toggleAuxBtn = makeBtn('toggle-aux-sidebar', 'Toggle Side Panel', 1788, 11);
  const fakeSidebarBtn = makeBtn('sidebar-toggle', 'Toggle Side Panel', 1788, 11);

  const doc = {
    querySelectorAll: (sel) => {
      if (sel === 'button, [role="button"]') return [fakeSidebarBtn, toggleAuxBtn];
      return [];
    },
  };
  const win = { innerWidth: 1920 };
  const state = helpers.inspectAuxPaneState(doc, win, null);
  assert.equal(state.status, 'closed');
  assert.equal(state.expandBtn, toggleAuxBtn);
});

test('mountRuntime 在高水位点亮上下文百分比并在双桶与新对话态彻底去冗余字', async () => {
  const code = readFileSync(SCRIPT_PATH, 'utf8');
  const makeEl = (tagName, { id = '', attrs = {}, style = {}, children = [] } = {}) => {
    const el = {
      tagName: tagName.toUpperCase(),
      nodeType: 1,
      id,
      className: '',
      _text: '',
      get textContent() {
        return this.children.length === 0 ? this._text : this._text + this.children.map((c) => c.textContent).join('');
      },
      set textContent(v) {
        this._text = String(v ?? '');
        this.children = [];
      },
      children,
      parentElement: null,
      shadowRoot: null,
      offsetParent: {},
      clientWidth: 640,
      style: { display: '', ...style },
      _attrs: new Map(Object.entries(attrs)),
      setAttribute(k, v) {
        if (k === 'class') this.className = String(v);
        this._attrs.set(k, String(v));
      },
      getAttribute(k) {
        return this._attrs.get(k) ?? null;
      },
      append(...nodes) {
        for (const n of nodes) this.appendChild(n);
      },
      appendChild(node) {
        node.parentElement = this;
        this.children.push(node);
        return node;
      },
      insertBefore(node, ref) {
        node.parentElement = this;
        const idx = ref ? this.children.indexOf(ref) : -1;
        if (idx >= 0) this.children.splice(idx, 0, node);
        else this.children.push(node);
        return node;
      },
      replaceChildren(...nodes) {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      },
      remove() {
        if (!this.parentElement) return;
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
        this.parentElement = null;
      },
      attachShadow() {
        const sr = makeEl('SHADOW-ROOT');
        this.shadowRoot = sr;
        return sr;
      },
      addEventListener() {},
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      getBoundingClientRect: () => ({ width: 640, height: 28 }),
      getClientRects: () => [{ width: 640, height: 28 }],
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            if (match(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
    };
    for (const c of children) c.parentElement = el;
    return el;
  };
  const match = (el, sel) =>
    sel.split(',').some((raw) => {
      const s = raw.trim();
      if (s.startsWith('.')) return String(el.className || '').split(/\s+/).includes(s.slice(1));
      if (s === 'textarea') return el.tagName === 'TEXTAREA';
      if (s === '[data-testid="model-selector-trigger"]') return el.getAttribute('data-testid') === 'model-selector-trigger';
      if (s === '[data-testid="send-button"]') return el.getAttribute('data-testid') === 'send-button';
      if (s === 'button') return el.tagName === 'BUTTON';
      if (s === '[role="button"]') return el.getAttribute('role') === 'button';
      return false;
    });

  const runCase = async (stateRes, width = 640) => {
    const model = makeEl('BUTTON', { attrs: { 'data-testid': 'model-selector-trigger' } });
    const send = makeEl('BUTTON', { attrs: { 'data-testid': 'send-button' } });
    const toolbar = makeEl('DIV', { children: [model, send] });
    toolbar.clientWidth = width;
    toolbar.getBoundingClientRect = () => ({ width, height: 28 });
    const input = makeEl('TEXTAREA');
    const card = makeEl('DIV', { attrs: { 'data-cascade-id': '33333333-3333-4333-8333-333333333333' }, children: [input, toolbar] });
    const body = makeEl('BODY', { children: [card] });
    const doc = {
      body,
      documentElement: body,
      readyState: 'complete',
      visibilityState: 'visible',
      activeElement: input,
      createElement: (tag) => makeEl(tag),
      createElementNS: (_ns, tag) => makeEl(tag),
      contains: (node) => body.contains(node),
      querySelectorAll: (sel) => body.querySelectorAll(sel),
      querySelector: (sel) => body.querySelector(sel),
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    const sandbox = {
      globalThis: null,
      console,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      URL,
      URLSearchParams,
      Date,
      Math,
      Number,
      String,
      Boolean,
      Array,
      Object,
      JSON,
      Promise,
      Error,
      document: doc,
      location: { pathname: '/', hash: '', search: '' },
      __tokenLensCall(raw) {
        const req = JSON.parse(raw);
        queueMicrotask(() => sandbox.__tokenLensResolve(req.reqId, stateRes));
      },
    };
    sandbox.document.defaultView = sandbox;
    sandbox.globalThis = sandbox;
    vm.runInNewContext(code, sandbox, { filename: 'inline-composer.js' });
    try {
      await new Promise((r) => setTimeout(r, 25));
      const host = toolbar.children.find((c) => c.id === 'tl-inline-composer-host');
      return {
        pillText: host.shadowRoot.querySelector('.tl-pill').textContent,
        segs: host.shadowRoot.querySelectorAll('.tl-seg'),
      };
    } finally {
      sandbox.__tokenLensInlineDestroy?.();
    }
  };

  const basePrefs = {
    lang: 'zh-CN',
    inlineStatus: { enabled: true, showRate: true, showUsage: true, showContext: true, showQuota: true, showQuotaResetBar: true },
  };
  const twoBuckets = [
    { window: '5h', remainingPct: 33, alertLevel: 'warn', resetsInSec: 3600 },
    { window: 'weekly', remainingPct: 83, alertLevel: 'normal', resetsInSec: 2 * 86400 },
  ];

  // 1) 高水位对话态：微进度条附带高亮 78%，双桶配额去「配额」前缀紧排为 33%/83%
  const warnView = await runCase({
    ok: true,
    hasConversation: true,
    preferences: basePrefs,
    metrics: { usedPercent: 78, alertLevel: 'warn', sessionText: '1,410万', latestRate: 259.3 },
    usage: { dailyText: '3.99亿' },
    quota: { available: true, buckets: twoBuckets },
  });
  assert.equal(warnView.pillText, '259.3tok/s·1,410万/3.99亿·78%·33%/83%');

  // 2) 空白新对话态：去「今日」「配额」前缀，仅留 3.99亿 · 33%/83%，且补齐今日全量悬停提示
  const emptyView = await runCase({
    ok: true,
    hasConversation: false,
    preferences: basePrefs,
    metrics: null,
    usage: { dailyText: '3.99亿' },
    quota: { available: true, buckets: twoBuckets },
  });
  assert.equal(emptyView.pillText, '3.99亿·33%/83%');
  assert.equal(emptyView.segs[0].title, '今日全量总计: 3.99亿');

  // 3) 极窄窗口（<270px）：折叠速率/用量/重置环，保留微进度条与 5h 单桶短标
  const narrowView = await runCase(
    {
      ok: true,
      hasConversation: true,
      preferences: basePrefs,
      metrics: { usedPercent: 32, alertLevel: 'normal', sessionText: '1,410万', latestRate: 259.3 },
      usage: { dailyText: '3.99亿' },
      quota: { available: true, buckets: twoBuckets },
    },
    240,
  );
  assert.equal(narrowView.pillText, '·5h33%');
});
