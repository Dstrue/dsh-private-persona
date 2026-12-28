// 自检：不连宿主，直接把记忆模块和 patch 文本过一遍。
//
//   node verify.mjs
//
// 检查内容：
//   1. src/*.js 能被 import（语法 + 导出齐全）
//   2. 记忆模块的全流程：空文件 → 滚动摘要 → 固定区 → 去重 → 溢出归档 → 变量读回
//   3. 星见从当前 standard 派生：只改 persona.prefix 并多一条 starwatcher-memory 行
//   4. cordis.patch.yml 只挂 bootstrap，不再内嵌工具面或已移除的 workflow 包
//   5. 人设文件已更名为 persona-starwatcher-hoshimi.md，只引用已注册的变量
//   6. 所有测试都在临时目录里跑，不碰真实 DSH_HOME
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = (rel) => fileURLToPath(new URL(rel, import.meta.url));
const results = [];
function check(label, fn) {
  try {
    fn();
    results.push(['ok', label]);
  } catch (err) {
    results.push(['fail', `${label}: ${err?.message ?? err}`]);
  }
}

async function checkAsync(label, fn) {
  try {
    await fn();
    results.push(['ok', label]);
  } catch (err) {
    results.push(['fail', `${label}: ${err?.message ?? err}`]);
  }
}

// 用临时 DSH_HOME + 临时工作区，绝不动主人真实记忆
const sandboxHome = mkdtempSync(join(tmpdir(), 'starwatcher-verify-'));
process.env.DSH_HOME = sandboxHome;
const sandboxWorkspace = mkdtempSync(join(tmpdir(), 'starwatcher-ws-'));
process.env.DSH_WORKSPACE_DIR = sandboxWorkspace;
// 双保险：显式把 scope 解析器钉到沙箱，防止继承真实工作区

const memory = await import('./src/memory.js');
memory.setScopeResolver(() => sandboxWorkspace);
const index = await import('./src/index.js');
const { PRESET } = await import('./src/presets.js');

const FILE = PRESET.memoryFile;
const day = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

check('导出的插件接口齐全', () => {
  assert.equal(typeof memory.apply, 'function');
  assert.deepEqual(memory.inject, ['systemPrompt', 'tools']);
  assert.equal(typeof memory.name, 'string');
  assert.equal(typeof index.default.apply, 'function');
  assert.deepEqual(index.default.inject, ['systemPrompt', 'tools']);
});

check('模块被导入时没有写文件（纯副作用检查）', () => {
  assert.equal(existsSync(memory.memoryPath(FILE)), false);
});

check('空记忆不注入内容', () => {
  const { text } = memory.composeMemory(FILE, {});
  assert.equal(text, '');
});

check('写入第一条滚动摘要会建文件并自增编号', () => {
  const a = memory.appendRolling(FILE, '第一轮：确认了 1 m 口径 550 nm 衍射极限约 0.14″', { turnLimit: 3, detailLimit: 2 });
  assert.equal(a.id, 'R0001');
  assert.equal(a.count, 1);
  assert.equal(a.archived, 0);
  const b = memory.appendRolling(FILE, '第二轮：主人在做 Hα 图像处理', { turnLimit: 3, detailLimit: 2 });
  assert.equal(b.id, 'R0002');
  assert.equal(b.count, 2);
});

check('注入正文里能看到滚动摘要与文件路径横幅', () => {
  const { text } = memory.composeMemory(FILE, { turnLimit: 3, detailLimit: 2 });
  assert.match(text, /R0001/);
  assert.match(text, /R0002/);
  const banner = memory.memorySectionText(FILE, 16000, 3);
  assert.match(banner, /文件：/);
});

check('固定区写入 + 同一条去重', () => {
  const first = memory.appendFixed(FILE, '主人的偏好与设备', '主人常用 0.4 m 折反射 + Hα 滤光片', {});
  assert.equal(first.added, true);
  const again = memory.appendFixed(FILE, '主人的偏好与设备', '主人常用 0.4 m 折反射 + Hα 滤光片', {});
  assert.equal(again.added, false);
  const other = memory.appendFixed(FILE, '已验证的事实与常数', '太阳有效温度 5772 K', {});
  assert.equal(other.added, true);
  const { fixed } = memory.parseMemory(readFileSync(memory.memoryPath(FILE), 'utf8'));
  assert.match(fixed, /## 主人的偏好与设备/);
  assert.match(fixed, /## 已验证的事实与常数/);
  assert.match(fixed, /5772 K/);
});

check('非法小节名会抛错（工具层会拒）', () => {
  assert.throws(() => memory.appendFixed(FILE, '不存在的小节', 'x', {}));
});

check('滚动区超过上限时最旧的归档，文件本身也瘦身', () => {
  for (let i = 0; i < 5; i += 1) memory.appendRolling(FILE, `压力测试第 ${i} 条`, { turnLimit: 3, detailLimit: 2 });
  const raw = readFileSync(memory.memoryPath(FILE), 'utf8');
  const { roll, archive } = memory.parseMemory(raw);
  assert.equal(roll.length, 3, '滚动区必须被裁到 3 条');
  const dayFile = join(memory.archiveDir(FILE), `${day()}.md`);
  assert.equal(existsSync(dayFile), true, '溢出的条目必须落到归档文件');
  const archivedText = readFileSync(dayFile, 'utf8');
  assert.match(archivedText, /压力测试第 0 条/);
  // R0001/R0002 已滚出，固定区必须还在
  assert.match(raw, /5772 K/);
  assert.ok(archive.length >= 1, '归档索引要记一笔');
});

check('注入长度上限会先丢旧摘要而不是丢固定区', () => {
  const { text } = memory.composeMemory(FILE, { maxChars: 900, turnLimit: 80, detailLimit: 2 });
  assert.ok(text.length <= 900, `注入正文应被压到 900 字内，实际 ${text.length}`);
  assert.match(text, /5772 K|固定记忆/);
});

check('cordis.patch.yml 只挂 bootstrap，不内嵌 standard 或 workflow 工具', () => {
  const patch = readFileSync(here('./cordis.patch.yml'), 'utf8');
  assert.match(patch, /id: private-persona-presets/, 'patch 要挂 bootstrap 行');
  assert.match(patch, /name: 'dsh-private-persona\/bootstrap'/, 'patch 要指到 ./bootstrap 导出');
  assert.equal((patch.match(/^\s*- id:/gm) ?? []).length, 1, 'patch 只应声明一个 bootstrap 插件行');
  for (const forbidden of [
    '@deepseek-ai/dsh-workflow-ptc',
    '@deepseek-ai/dsh-tool-workflow',
    '@deepseek-ai/dsh-tool-pwsh',
    '@deepseek-ai/dsh-tool-fs',
    '@deepseek-ai/dsh-skill-filesystem',
    'workflowEngine:',
  ]) {
    assert.ok(!patch.includes(forbidden), `patch 不应再复制工具面：${forbidden}`);
  }
  assert.ok(!patch.includes('{{starwatcher_memory}}'), '人设已移入 src/*.md，不应再重复写在 patch');
});

check('人设文件已更名且正文提到两个写入工具', () => {
  assert.equal(PRESET.personaFile, './persona-starwatcher-hoshimi.md');
  assert.equal(existsSync(here('./src/persona-starwatcher-hoshimi.md')), true);
  assert.equal(existsSync(here('./src/persona.md')), false, '旧 persona.md 不应继续存在');
  const persona = index.personaText;
  assert.ok(persona.includes(PRESET.logTool), '人设要提到 sw_memory_log');
  assert.ok(persona.includes(PRESET.noteTool), '人设要提到 sw_memory_note');
  assert.ok(persona.includes(PRESET.memoryFile), '人设要提到记忆文件名');
  assert.ok(persona.includes(`{{${PRESET.memoryVariable}}}`), '人设要引用记忆变量');
});

check('人设只引用已注册的变量', () => {
  const referenced = [...index.personaText.matchAll(/\{\{([^{}]*)\}\}/g)].map((m) => m[1].trim());
  for (const name of referenced) assert.equal(name, PRESET.memoryVariable, `未知变量 {{${name}}}`);
});

check('默认落在工作区根目录，不再写 DSH_HOME', () => {
  assert.ok(memory.memoryPath(FILE).startsWith(sandboxWorkspace), '默认应在工作区');
  assert.ok(!memory.memoryPath(FILE).startsWith(sandboxHome), '默认不该再落到 DSH_HOME');
  assert.ok(memory.memoryPath(FILE, 'home').startsWith(sandboxHome), 'home 模式应落在 DSH_HOME');
  assert.ok(memory.archiveDir(FILE).startsWith(sandboxWorkspace), '归档也应跟工作区走');
});

const STANDARD = [
  { id: 'persona', name: '@deepseek-ai/dsh-persona', config: { prefix: 'official standard prefix', complete: false } },
  { id: 'progress-updates', name: '@deepseek-ai/dsh-progress-updates' },
  {
    id: 'planning',
    name: 'cordis:group',
    group: true,
    isolate: { planMode: true },
    config: [{ id: 'plan-mode', name: '@deepseek-ai/dsh-plan-mode', config: { section: 'official plan text\n' } }],
  },
  { id: 'tool-bash', name: '@deepseek-ai/dsh-tool-bash', disabled: { __jsExpr: "process.platform === 'win32'" } },
  { id: 'tool-plugin-market', name: '@deepseek-ai/dsh-plugin-market/tools', disabled: true },
];

await checkAsync('星见从 standard 派生：只改人设并插入自己的记忆行', async () => {
  const original = structuredClone(STANDARD);
  const definition = await index.derivePreset(STANDARD);
  assert.deepEqual(STANDARD, original, '不能修改传入的 standard 定义');
  assert.equal(definition.id, PRESET.id);
  assert.equal(definition.name, PRESET.name);
  assert.equal(definition.description, PRESET.description);
  assert.equal(definition.order, PRESET.order);
  assert.equal(definition.plugins.length, STANDARD.length + 1);

  const memoryIndex = definition.plugins.findIndex((row) => row.id === 'starwatcher-memory');
  assert.equal(memoryIndex, 1, 'starwatcher-memory 紧跟在 persona 后面');
  assert.deepEqual(definition.plugins[memoryIndex], {
    id: 'starwatcher-memory',
    name: 'dsh-private-persona',
    config: {
      row: 'memory',
      file: PRESET.memoryFile,
      scope: 'workspace',
      variableName: PRESET.memoryVariable,
      logToolName: PRESET.logTool,
      noteToolName: PRESET.noteTool,
      maxChars: memory.MEMORY_MAX_CHARS,
      turnLimit: memory.DEFAULT_TURN_LIMIT,
      detailLimit: memory.DEFAULT_DETAIL_LIMIT,
    },
  });

  const actual = structuredClone(definition.plugins);
  actual.splice(memoryIndex, 1);
  actual[0].config.prefix = 'official standard prefix';
  assert.deepEqual(actual, STANDARD, '除人设和记忆行外，必须与 standard 完全一致');

  const expectedPersona = index.personaText.replace(/\r\n/g, '\n').replace(/\n$/, '');
  assert.equal(definition.plugins[0].config.prefix, expectedPersona, '人设应来自更名后的完整人设文件');
});

await checkAsync('standard 新增或移除工具时星见自动跟随', async () => {
  const grown = [...structuredClone(STANDARD), { id: 'future-tool', name: '@deepseek-ai/future-tool' }];
  const grownDefinition = await index.derivePreset(grown);
  assert.ok(grownDefinition.plugins.some((row) => row.id === 'future-tool'));
  assert.equal(grownDefinition.plugins.length, grown.length + 1);

  const shrunk = structuredClone(STANDARD).filter((row) => row.id !== 'tool-bash');
  const shrunkDefinition = await index.derivePreset(shrunk);
  assert.equal(shrunkDefinition.plugins.some((row) => row.id === 'tool-bash'), false);
  assert.equal(shrunkDefinition.plugins.length, shrunk.length + 1);
});

rmSync(sandboxHome, { recursive: true, force: true });
rmSync(sandboxWorkspace, { recursive: true, force: true });

const failed = results.filter(([s]) => s === 'fail');
for (const [s, label] of results) console.log(`${s === 'ok' ? 'PASS' : 'FAIL'}  ${label}`);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
if (failed.length > 0) process.exitCode = 1;
