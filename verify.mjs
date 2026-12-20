// 自检：不连宿主，直接把记忆模块和 patch 文本过一遍。
//
//   node verify.mjs
//
// 检查内容：
//   1. src/*.js 能被 import（语法 + 导出齐全）
//   2. 记忆模块的全流程：空文件 → 滚动摘要 → 固定区 → 去重 → 溢出归档 → 变量读回
//   3. cordis.patch.yml 与 src/presets.js 的 id / name / description / 记忆配置不漂移
//   4. 人设没引用未注册的变量，且 patch 里确实引用 starwatcher_memory
//   5. 所有测试都在临时目录里跑，不碰真实 DSH_HOME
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

check('patch 与 presets.js 不漂移', () => {
  const patch = readFileSync(here('./cordis.patch.yml'), 'utf8');
  assert.match(patch, new RegExp(`id: preset-${PRESET.id}`), 'patch 里要有 preset-<id> 行');
  assert.match(patch, new RegExp(`\\n        id: ${PRESET.id}\\n`), 'patch 里要有 config.id');
  assert.ok(patch.includes(`name: ${PRESET.name}`), 'patch 里要有 config.name');
  assert.ok(patch.includes(PRESET.description), 'patch 里要有 config.description');
  assert.ok(patch.includes(`order: ${PRESET.order}`), 'patch 里要有 config.order');
  assert.ok(patch.includes(`name: 'dsh-private-persona'`), 'patch 要挂载本包');
  assert.ok(patch.includes(`file: ${PRESET.memoryFile}`), 'patch 记忆文件名要对');
  assert.ok(patch.includes(`variableName: ${PRESET.memoryVariable}`), 'patch 记忆变量名要对');
  assert.ok(patch.includes(`logToolName: ${PRESET.logTool}`), 'patch 摘要工具名要对');
  assert.ok(patch.includes(`noteToolName: ${PRESET.noteTool}`), 'patch 固定区工具名要对');
  assert.ok(patch.includes(`{{${PRESET.memoryVariable}}}`), '人设必须引用记忆变量');
  assert.ok(!patch.includes('complete: true'), '标准模式不应再设 complete');
  assert.ok(!patch.includes('includeRuntimeContext: false'), '标准模式要保留运行时上下文');
  for (const row of ['time-context', 'tool-fs', 'tool-jobs', 'skill-filesystem', 'compaction', 'delegation', 'tool-web', 'tool-cordis', 'tool-document']) {
    assert.ok(patch.includes(`- id: ${row}`), `工具面缺少 standard 的 ${row} 行`);
  }
});

check('人设正文与 patch 摘要一致地提到两个写入工具', () => {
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

rmSync(sandboxHome, { recursive: true, force: true });
rmSync(sandboxWorkspace, { recursive: true, force: true });

const failed = results.filter(([s]) => s === 'fail');
for (const [s, label] of results) console.log(`${s === 'ok' ? 'PASS' : 'FAIL'}  ${label}`);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
if (failed.length > 0) process.exitCode = 1;