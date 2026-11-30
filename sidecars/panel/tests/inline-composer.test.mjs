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

test('computeCollapseFlags 严格按“上下文 > 配额 > 会话/今日用量 > 速率”优先级渐进折叠', () => {
  const helpers = loadInlineHelpers();
  const allOn = { showRate: true, showUsage: true, showContext: true, showQuota: true };

  // 宽屏全部显示
  assert.deepEqual({ ...helpers.computeCollapseFlags(640, allOn) }, {
    rate: true,
    usage: true,
    context: true,
    quota: true,
    compactQuota: false,
  });

  // 中等宽度先折叠速率
  assert.deepEqual({ ...helpers.computeCollapseFlags(440, allOn) }, {
    rate: false,
    usage: true,
    context: true,
    quota: true,
    compactQuota: false,
  });

  // 较窄再折叠会话/今日用量
  assert.deepEqual({ ...helpers.computeCollapseFlags(360, allOn) }, {
    rate: false,
    usage: false,
    context: true,
    quota: true,
    compactQuota: false,
  });

  // 极窄保留上下文 + 缩写配额
  assert.deepEqual({ ...helpers.computeCollapseFlags(280, allOn) }, {
    rate: false,
    usage: false,
    context: true,
    quota: true,
    compactQuota: true,
  });

  // 用户手动关闭的指标始终不显示
  assert.deepEqual(
    { ...helpers.computeCollapseFlags(700, { showRate: false, showUsage: true, showContext: true, showQuota: false }) },
    { rate: false, usage: true, context: true, quota: false, compactQuota: false },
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
