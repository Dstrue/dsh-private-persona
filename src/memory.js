/**
 * starwatcher-memory —— 「星见」的长期记忆行。
 *
 * 一条记忆行同时做两件事：
 *   1. 读：把记忆文件（默认 <会话工作区>/starwatcher-hoshimi.md）注册成提示变量
 *      {{starwatcher_memory}}，由人设 prefix 引用，于是记忆随人设一起进最终提示。
 *      每次组装都重新读盘，改完文件下一个模型步就生效。
 *   2. 写：注册两个真工具，让 agent 自己往里写——
 *        · sw_memory_log  ：追加一条滚动摘要（自动编号 / 计数 / 超限归档）
 *        · sw_memory_note ：把长期事实塞进固定区的某个小节（不自动删除）
 *
 * 为什么是变量而不是独立 section：变量不占 section 名额、不用管 order，组装时实时读盘；
 * 而且预设模板以后若切回 `complete: true`（minimal 那类），变量通道照样有效。
 *
 * ── 记忆文件格式（区标题单独一行，内容写在标题下面）────────────────
 *
 *     # 固定记忆（不自动删除，定期合并去重）
 *     ## 任务与项目
 *     ## 主人的偏好与设备
 *     ## 已验证的事实与常数
 *     ## 常用文件/路径/命令
 *     ## 待跟进
 *     ## 踩过的坑
 *     # 滚动摘要（最多80条，FIFO）
 *     - R0001 [2026-11-23 09:12] 观测：...
 *     # 最近详细区（最近 5 轮保留更详细摘要或原文）
 *     # 归档索引
 *     - archive/starwatcher-hoshimi/2026-11-23.md（12 条）
 *
 * 固定区永久保留；滚动区超过 turnLimit（默认 80）条时，最旧的滚出并归档到
 * archive/<stem>/YYYY-MM-DD.md，同时在归档索引记一笔。
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

/** Cordis 插件名（loader 诊断用）。 */
export const name = 'starwatcher-memory';

/** 依赖：提示注册表（读）+ 工具注册表（写）。 */
export const inject = ['systemPrompt', 'tools'];

/** 默认记忆文件名（放在 DSH_HOME 下）。 */
export const DEFAULT_MEMORY_FILE = 'starwatcher-hoshimi.md';

/** 默认提示变量名（必须匹配 [a-z][a-z0-9_]*）。 */
export const DEFAULT_VARIABLE = 'starwatcher_memory';

/** 注入正文上限（字符）。超出先丢旧摘要，再丢详细区，最后才截固定区。 */
export const MEMORY_MAX_CHARS = 16000;

/** 滚动摘要上限（条）。固定记忆不占名额。 */
export const DEFAULT_TURN_LIMIT = 80;

/** 最近详细区保留条数。 */
export const DEFAULT_DETAIL_LIMIT = 5;

/** 固定区标题。 */
export const ZONE_FIXED = '# 固定记忆';

/** 滚动摘要区标题。 */
export const ZONE_ROLL = '# 滚动摘要';

/** 最近详细区标题。 */
export const ZONE_DETAIL = '# 最近详细区';

/** 归档索引区标题。 */
export const ZONE_ARCHIVE = '# 归档索引';

/** 固定区小节（顺序即写入顺序）。`sw_memory_note` 的 section 枚举就是它。 */
export const FIXED_SECTIONS = [
  '任务与项目',
  '主人的偏好与设备',
  '已验证的事实与常数',
  '常用文件/路径/命令',
  '待跟进',
  '踩过的坑',
];

/** DSH 家目录：DSH_HOME 优先，否则 ~/.dsh。 */
export function dshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh');
}

/**
 * 记忆落点模式：
 *   `workspace`（默认）—— 落在**当前会话的工作目录**里，跟着工作区走。
 *   `home`              —— 落在 <DSH_HOME>，跨工作区共用一份。
 */
export const DEFAULT_SCOPE = 'workspace';

/** 创建本次探针用的临时目录（模块加载时解析一次，之后每条记忆都落这里）。 */
let scopeOverride;
function scopeRoot(scope) {
  if (scope === 'home') return dshHome();
  if (typeof scopeOverride === 'function') {
    const dir = scopeOverride();
    if (typeof dir === 'string' && dir !== '') return dir;
  }
  const fromEnv = process.env.DSH_WORKSPACE_DIR || process.env.DSH_WORKING_DIRECTORY;
  if (fromEnv) return fromEnv;
  return process.cwd();
}

/**
 * 由挂载方提供「当前会话工作目录」的取值函数。
 * 组装的读取和工具写入都走它，所以切了工作目录之后，读写会一起跟过去。
 */
export function setScopeResolver(fn) {
  scopeOverride = fn;
}

/**
 * 解析记忆文件路径。
 *
 * 绝对路径原样使用；相对路径按 {@link DEFAULT_SCOPE} 挂到工作区根或 DSH_HOME 下。
 * 每次调用都重新算，所以在会话里切工作目录后，新写入会落到新工作区。
 */
export function memoryPath(file = DEFAULT_MEMORY_FILE, scope = DEFAULT_SCOPE) {
  const name = file || DEFAULT_MEMORY_FILE;
  if (/^[a-zA-Z]:[\\/]/.test(name) || name.startsWith('/') || name.startsWith('\\')) return name;
  return join(scopeRoot(scope), name);
}

/** 归档子目录名用的 stem（不带扩展名）。 */
export function memoryStem(file = DEFAULT_MEMORY_FILE, scope = DEFAULT_SCOPE) {
  return basename(memoryPath(file, scope)).replace(/\.[^.]+$/, '');
}

/** 本预设的归档目录：<scope 根>/archive/<stem>/。 */
export function archiveDir(file = DEFAULT_MEMORY_FILE, scope = DEFAULT_SCOPE) {
  return join(scopeRoot(scope), 'archive', memoryStem(file, scope));
}

/** 新文件骨架。 */
export function memoryTemplate(file = DEFAULT_MEMORY_FILE, turnLimit = DEFAULT_TURN_LIMIT) {
  return `# 星见记忆 · ${file}

> 观测者的长期日志。每次开口前先看这里；只写有用的事实，不复述寒暄。

${ZONE_FIXED}（不自动删除，定期合并去重）

${FIXED_SECTIONS.map((s) => `## ${s}`).join('\n\n')}

${ZONE_ROLL}（最多${turnLimit}条，FIFO）

${ZONE_DETAIL}（最近 ${DEFAULT_DETAIL_LIMIT} 条保留更详细的摘要）

${ZONE_ARCHIVE}

`;
}

/** 去掉底下什么都没写的小标题（骨架预置的空标题不该占位）。 */
function keepPopulatedHeads(lines) {
  const out = [];
  let head = null;
  let body = [];
  const flush = () => {
    if (head !== null && body.some((l) => l.trim() !== '')) {
      if (out.length > 0) out.push('');
      out.push(head, ...body);
    }
    head = null;
    body = [];
  };
  for (const line of lines) {
    if (/^#{2,6}\s+\S/.test(line.trim())) {
      flush();
      head = line;
      continue;
    }
    if (head === null) out.push(line);
    else body.push(line);
  }
  flush();
  return out;
}

/** 一条滚动摘要行 → `{ id, num, text }`；不是 R 行则 null。 */
function parseRollLine(line) {
  const m = /^-\s*(R\d+)\s*(.*)$/.exec(line.trim());
  if (!m) return null;
  return { id: m[1], num: Number(m[1].slice(1)), text: line.trim() };
}

/** 一级标题属于哪个区。 */
function zoneOfTitle(title) {
  if (title.startsWith('固定记忆')) return 'fixed';
  if (title.startsWith('滚动摘要')) return 'roll';
  if (title.startsWith('最近详细区')) return 'detail';
  if (title.startsWith('归档索引')) return 'archive';
  return null;
}

/**
 * 解析记忆文件。
 *
 * 兼容旧格式：没有任何分区标题时，整篇按固定记忆处理（一条不丢）。
 * @returns `{ fixed, roll, detail, archive }`；roll 为 `{id,num,text}[]`。
 */
export function parseMemory(raw) {
  const text = String(raw ?? '').replace(/\r\n?/g, '\n');
  const zones = { fixed: [], roll: [], detail: [], archive: [] };
  let zone = null;
  let sawZone = false;

  for (const line of text.split('\n')) {
    const h1 = /^#\s+(.+?)\s*$/.exec(line);
    if (h1) {
      const z = zoneOfTitle(h1[1]);
      if (z) {
        zone = z;
        sawZone = true;
        continue;
      }
      zone = null;
      continue;
    }
    if (zone === null) continue;
    if (zone === 'fixed') zones.fixed.push(line.replace(/\s+$/, ''));
    else if (zone === 'roll') {
      const r = parseRollLine(line);
      if (r) zones.roll.push(r);
    } else if (zone === 'detail') {
      const t = line.trim();
      if (t !== '' && !t.startsWith('>')) zones.detail.push(line.replace(/\s+$/, ''));
    } else if (zone === 'archive') {
      if (/^-\s+\S/.test(line.trim())) zones.archive.push(line.trim());
    }
  }

  if (!sawZone) {
    const legacy = keepPopulatedHeads(
      text
        .split('\n')
        .map((l) => l.replace(/\s+$/, ''))
        .filter((l) => {
          const t = l.trim();
          if (t === '') return false;
          if (t.startsWith('>')) return false;
          if (/^#\s+/.test(t) && !/^##/.test(t)) return false;
          return true;
        }),
    )
      .join('\n')
      .trim();
    return { fixed: legacy, roll: [], detail: [], archive: [] };
  }

  const fixed = keepPopulatedHeads(
    zones.fixed.filter((l) => {
      const t = l.trim();
      if (t === '') return false;
      if (t.startsWith('>')) return false;
      return true;
    }),
  )
    .join('\n')
    .trim();

  const detail = keepPopulatedHeads(zones.detail.filter((l) => l.trim() !== '')).join('\n').trim();

  return { fixed, roll: zones.roll, detail, archive: zones.archive };
}

/** 渲染整份记忆文件。 */
export function renderMemory(file = DEFAULT_MEMORY_FILE, options = {}) {
  const {
    fixed = '',
    roll = [],
    detail = '',
    archive = [],
    turnLimit = DEFAULT_TURN_LIMIT,
    detailLimit = DEFAULT_DETAIL_LIMIT,
  } = options;

  const rollLines = roll.slice(-turnLimit).map((r) => (typeof r === 'string' ? r : r.text));
  const detailLines = String(detail ?? '')
    .split('\n')
    .filter((l) => l.trim() !== '')
    .slice(-detailLimit);

  return [
    `# 星见记忆 · ${file}`,
    '',
    '> 观测者的长期日志。每次开口前先看这里；只写有用的事实，不复述寒暄。',
    '',
    `${ZONE_FIXED}（不自动删除，定期合并去重）`,
    '',
    fixed.trim(),
    '',
    `${ZONE_ROLL}（最多${turnLimit}条，FIFO）`,
    '',
    rollLines.join('\n'),
    '',
    `${ZONE_DETAIL}（最近 ${detailLimit} 条保留更详细的摘要）`,
    '',
    detailLines.join('\n'),
    '',
    ZONE_ARCHIVE,
    '',
    archive.join('\n'),
    '',
  ].join('\n');
}

/** 组装要注入的正文（不含横幅）。返回 `{ text, keptRoll, totalRoll }`。 */
export function composeMemory(file = DEFAULT_MEMORY_FILE, options = {}) {
  const scope = typeof options.scope === 'string' ? options.scope : DEFAULT_SCOPE;
  const maxChars = typeof options.maxChars === 'number' ? options.maxChars : MEMORY_MAX_CHARS;
  const turnLimit = typeof options.turnLimit === 'number' ? options.turnLimit : DEFAULT_TURN_LIMIT;
  const detailLimit = typeof options.detailLimit === 'number' ? options.detailLimit : DEFAULT_DETAIL_LIMIT;

  let raw;
  try {
    raw = readFileSync(memoryPath(file, scope), 'utf8');
  } catch {
    return { text: '', keptRoll: 0, totalRoll: 0 };
  }

  const { fixed, roll, detail, archive } = parseMemory(raw);
  const detailLines = String(detail ?? '')
    .split('\n')
    .filter((l) => l.trim() !== '');

  // 一个字真内容都没有 → 不注入，别白占提示位
  if (fixed === '' && roll.length === 0 && detailLines.length === 0 && archive.length === 0) {
    return { text: '', keptRoll: 0, totalRoll: 0 };
  }

  const totalRoll = roll.length;
  let keptRoll = roll.slice(-turnLimit);
  let keptDetail = detailLines.slice(-detailLimit);
  let keptFixed = fixed;
  let keptArchive = archive;

  const build = () =>
    [
      `${ZONE_FIXED}（不自动删除）`,
      '',
      keptFixed || '（还没记下固定事实）',
      '',
      `${ZONE_ROLL}（${keptRoll.length}/${turnLimit} 条${totalRoll > turnLimit ? ` · 共 ${totalRoll} 条，更早的已滚出` : ''}）`,
      '',
      keptRoll.map((r) => r.text).join('\n'),
      '',
      `${ZONE_DETAIL}（最近 ${keptDetail.length} 条）`,
      '',
      keptDetail.join('\n'),
      '',
      ZONE_ARCHIVE,
      '',
      keptArchive.join('\n'),
    ]
      .join('\n')
      .trim();

  let text = build();
  // 超长：先丢最旧的滚动摘要，再丢详细区，最后才动固定记忆
  while (keptRoll.length > 0 && text.length > maxChars) {
    keptRoll = keptRoll.slice(1);
    text = build();
  }
  while (keptDetail.length > 0 && text.length > maxChars) {
    keptDetail = keptDetail.slice(1);
    text = build();
  }
  if (text.length > maxChars) {
    keptArchive = [];
    keptFixed = `${keptFixed.slice(0, Math.max(0, maxChars - 320))}\n…（固定记忆太长，已截断）`;
    text = build();
  }

  return { text, keptRoll: keptRoll.length, totalRoll };
}

/** 读记忆正文（自检/调试用）。 */
export function readMemory(file = DEFAULT_MEMORY_FILE, maxChars = MEMORY_MAX_CHARS, turnLimit = DEFAULT_TURN_LIMIT) {
  return composeMemory(file, { maxChars, turnLimit }).text;
}

/** 确保记忆文件存在，返回路径。 */
export function ensureMemoryFile(file = DEFAULT_MEMORY_FILE, turnLimit = DEFAULT_TURN_LIMIT, scope = DEFAULT_SCOPE) {
  const p = memoryPath(file, scope);
  if (!existsSync(p)) {
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, memoryTemplate(file, turnLimit), 'utf8');
  }
  return p;
}

/** 下一个可用的 R 编号（四位）。 */
export function nextTurnId(file = DEFAULT_MEMORY_FILE, scope = DEFAULT_SCOPE) {
  let raw = '';
  try {
    raw = readFileSync(memoryPath(file, scope), 'utf8');
  } catch {
    return 'R0001';
  }
  const { roll, detail } = parseMemory(raw);
  let max = 0;
  for (const r of roll) if (r.num > max) max = r.num;
  for (const line of String(detail ?? '').split('\n')) {
    const m = /R(\d+)/.exec(line);
    if (m && Number(m[1]) > max) max = Number(m[1]);
  }
  return `R${String(max + 1).padStart(4, '0')}`;
}

/** 本地时间戳 `YYYY-MM-DD HH:mm`。 */
function localStamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}`;
}

/** `YYYY-MM-DD`（本地）。 */
function localDay(date = new Date()) {
  return localStamp(date).slice(0, 10);
}

/** 把溢出的滚动条目写进 archive/<stem>/YYYY-MM-DD.md，返回索引行（无溢出则 null）。 */
function archiveOverflow(file, overflow, date, scope = DEFAULT_SCOPE) {
  if (overflow.length === 0) return null;
  const dir = archiveDir(file, scope);
  mkdirSync(dir, { recursive: true });
  const day = localDay(date ?? new Date());
  const dest = join(dir, `${day}.md`);
  const header = existsSync(dest) ? '' : `# ${memoryStem(file, scope)} 归档 · ${day}\n\n`;
  appendFileSync(dest, `${header}${overflow.map((r) => (typeof r === 'string' ? r : r.text)).join('\n')}\n`, 'utf8');
  return `- archive/${memoryStem(file, scope)}/${day}.md（${overflow.length} 条）`;
}

/**
 * 追加一条滚动摘要：写进滚动区 + 最近详细区，超出上限的最旧条目归档。
 * @returns `{ id, path, count, archived }`
 */
export function appendRolling(file = DEFAULT_MEMORY_FILE, summary, options = {}) {
  const turnLimit = typeof options.turnLimit === 'number' ? options.turnLimit : DEFAULT_TURN_LIMIT;
  const detailLimit = typeof options.detailLimit === 'number' ? options.detailLimit : DEFAULT_DETAIL_LIMIT;
  const scope = typeof options.scope === 'string' ? options.scope : DEFAULT_SCOPE;
  const p = memoryPath(file, scope);
  ensureMemoryFile(file, turnLimit, scope);

  const { fixed, roll, detail, archive } = parseMemory(readFileSync(p, 'utf8'));
  const id = nextTurnId(file, scope);
  const stamp = options.time ?? localStamp(new Date());
  const line = `- ${id} [${stamp}] ${String(summary).trim()}`;

  const nextRoll = [...roll, { id, num: Number(id.slice(1)), text: line }];
  const overflow = nextRoll.length > turnLimit ? nextRoll.slice(0, nextRoll.length - turnLimit) : [];
  const keptRoll = nextRoll.slice(-turnLimit);

  const indexLine = archiveOverflow(file, overflow, options.date, scope);
  const nextArchive = indexLine ? [...archive, indexLine] : archive;

  const nextDetail = [
    ...String(detail ?? '')
      .split('\n')
      .filter((l) => l.trim() !== ''),
    line,
  ].slice(-detailLimit);

  writeFileSync(
    p,
    renderMemory(file, { fixed, roll: keptRoll, detail: nextDetail, archive: nextArchive, turnLimit, detailLimit }),
    'utf8',
  );
  return { id, path: p, count: keptRoll.length, archived: overflow.length };
}

/**
 * 往固定区的某个小节追加一行（小节不存在就新建）。
 * 同一行已存在时跳过（去重）。返回 `{ section, added, path, fixedChars }`。
 */
export function appendFixed(file = DEFAULT_MEMORY_FILE, section, text, options = {}) {
  const turnLimit = typeof options.turnLimit === 'number' ? options.turnLimit : DEFAULT_TURN_LIMIT;
  const detailLimit = typeof options.detailLimit === 'number' ? options.detailLimit : DEFAULT_DETAIL_LIMIT;
  if (!FIXED_SECTIONS.includes(section)) {
    throw new Error(`section 必须是以下之一：${FIXED_SECTIONS.join(' / ')}`);
  }
  const scope = typeof options.scope === 'string' ? options.scope : DEFAULT_SCOPE;
  const p = memoryPath(file, scope);
  ensureMemoryFile(file, turnLimit, scope);

  const { fixed, roll, detail, archive } = parseMemory(readFileSync(p, 'utf8'));
  const bullet = `- ${String(text).trim().replace(/\s*\n+\s*/g, '；')}`;
  const lines = fixed === '' ? [] : fixed.split('\n');

  const wantHead = `## ${section}`;
  const headIndex = lines.findIndex((l) => l.trim() === wantHead);

  let added = true;
  if (headIndex < 0) {
    if (lines.length > 0) lines.push('');
    lines.push(wantHead, '', bullet);
  } else {
    // 找到该小节的结束位置（下一个 ## 标题或末尾）
    let endIndex = lines.length;
    for (let i = headIndex + 1; i < lines.length; i += 1) {
      if (/^##\s/.test(lines[i].trim())) {
        endIndex = i;
        break;
      }
    }
    const body = lines.slice(headIndex + 1, endIndex);
    if (body.some((l) => l.trim() === bullet)) {
      added = false;
    } else {
      // 去掉尾部空行，追加项目符号，再把空行补回
      let insertAt = endIndex;
      while (insertAt > headIndex + 1 && lines[insertAt - 1].trim() === '') insertAt -= 1;
      lines.splice(insertAt, 0, bullet);
    }
  }

  const nextFixed = keepPopulatedHeads(lines).join('\n').trim();
  writeFileSync(
    p,
    renderMemory(file, { fixed: nextFixed, roll, detail, archive, turnLimit, detailLimit }),
    'utf8',
  );
  return { section, added, path: p, fixedChars: nextFixed.length };
}

/**
 * 把滚动区裁到 turnLimit 条、详细区裁到 detailLimit 条（超出的归档）。
 * 固定记忆原样保留。写盘是显式动作，组装热路径不会调用它。
 */
export function pruneMemoryFile(file = DEFAULT_MEMORY_FILE, turnLimit = DEFAULT_TURN_LIMIT, options = {}) {
  const detailLimit = typeof options.detailLimit === 'number' ? options.detailLimit : DEFAULT_DETAIL_LIMIT;
  const scope = typeof options.scope === 'string' ? options.scope : DEFAULT_SCOPE;
  const p = memoryPath(file, scope);
  let raw;
  try {
    raw = readFileSync(p, 'utf8');
  } catch {
    return { path: p, before: 0, after: 0, archived: 0 };
  }
  const { fixed, roll, detail, archive } = parseMemory(raw);
  const overflow = roll.length > turnLimit ? roll.slice(0, roll.length - turnLimit) : [];
  const keptRoll = roll.slice(-turnLimit);
  const keptDetail = String(detail ?? '')
    .split('\n')
    .filter((l) => l.trim() !== '')
    .slice(-detailLimit);

  const indexLine = options.archive === false ? null : archiveOverflow(file, overflow, options.date, scope);
  const nextArchive = indexLine ? [...archive, indexLine] : archive;

  writeFileSync(
    p,
    renderMemory(file, { fixed, roll: keptRoll, detail: keptDetail, archive: nextArchive, turnLimit, detailLimit }),
    'utf8',
  );
  return { path: p, before: roll.length, after: keptRoll.length, archived: overflow.length };
}

/** 组装成带横幅的注入文本（自检/调试用）。 */
export function memorySectionText(
  file = DEFAULT_MEMORY_FILE,
  maxChars = MEMORY_MAX_CHARS,
  turnLimit = DEFAULT_TURN_LIMIT,
) {
  const { text } = composeMemory(file, { maxChars, turnLimit });
  const path = memoryPath(file);
  if (!text) return [`【星见记忆 · ${file}】`, `记忆文件还是空的（或不存在）：${path}`, '可以从这一轮开始正常记录。'].join('\n');
  return [`【星见记忆 · ${file}】`, `文件：${path}`, '', text].join('\n');
}

/**
 * 挂载记忆。
 *
 * config：
 *   - `variableName`  提示变量名（默认 starwatcher_memory）
 *   - `file`          记忆文件名（默认 starwatcher-hoshimi.md）
 *   - `logToolName`   写滚动摘要的工具名（默认 sw_memory_log）
 *   - `noteToolName`  写固定区的工具名（默认 sw_memory_note）
 *   - `maxChars`      注入正文上限（默认 16000）
 *   - `turnLimit`     滚动摘要上限（默认 80）
 *   - `detailLimit`   详细区保留条数（默认 5）
 *   - `scope`         记忆落点：`workspace`（默认，跟着工作区走）/ `home`（<DSH_HOME> 共用）
 *   - `sectionName`   该 section 的名字
 *   - `disabled`      置 true 完全不挂载
 */
export function apply(ctx, config = {}) {
  if (config.disabled === true) return;

  const file = typeof config.file === 'string' && config.file ? config.file : DEFAULT_MEMORY_FILE;
  const maxChars = typeof config.maxChars === 'number' ? config.maxChars : MEMORY_MAX_CHARS;
  const turnLimit = typeof config.turnLimit === 'number' ? config.turnLimit : DEFAULT_TURN_LIMIT;
  const detailLimit = typeof config.detailLimit === 'number' ? config.detailLimit : DEFAULT_DETAIL_LIMIT;
  const scopeName = typeof config.scope === 'string' && config.scope ? config.scope : DEFAULT_SCOPE;
  const variableName =
    typeof config.variableName === 'string' && config.variableName ? config.variableName : DEFAULT_VARIABLE;
  const logToolName =
    typeof config.logToolName === 'string' && config.logToolName ? config.logToolName : 'sw_memory_log';
  const noteToolName =
    typeof config.noteToolName === 'string' && config.noteToolName ? config.noteToolName : 'sw_memory_note';

  // 工作区模式：从 workingDirectory 服务读「这个会话当前在哪」，拿不到再退回进程目录。
  if (scopeName !== 'home') {
    setScopeResolver(() => {
      try {
        const wd = ctx.get('workingDirectory');
        const agent = ctx.get('agents')?.currentInitiator?.();
        if (wd && agent && typeof wd.get === 'function') return wd.get(agent.session ?? agent);
      } catch {
        // 拿不到就用下面的兜底
      }
      return process.env.DSH_WORKSPACE_DIR || process.env.DSH_WORKING_DIRECTORY || process.cwd();
    });
  }

  /** 每次组装重新读盘：改完文件下一步就生效；文件不存在也要给出绝对路径。 */
  const read = () => {
    const path = memoryPath(file, scopeName);
    try {
      const { text } = composeMemory(file, { maxChars, turnLimit, detailLimit, scope: scopeName });
      if (!text) {
        return [`【星见记忆 · ${file}】`, `文件：${path}`, '（现在还是空的 —— 想到什么就用 `' + logToolName + '` 记下来。）'].join('\n');
      }
      return `【星见记忆 · ${file}】\n文件：${path}\n\n${text}`;
    } catch (err) {
      return [`【星见记忆 · ${file}】`, `文件：${path}`, `（这次没读出来：${String(err?.message ?? err)}）`].join('\n');
    }
  };

  // 读通道：变量。人设 prefix 里写了 {{variableName}}。
  // 少了 systemPrompt 服务时只警告，不把整个预设判成 invalid。
  ctx.effect(() => {
    const prompt = ctx.systemPrompt;
    if (typeof prompt?.variable !== 'function') {
      console.warn(`[starwatcher-memory] 当前作用域没有 systemPrompt.variable，记忆 ${file} 这一轮不会自动注入`);
      return () => {};
    }
    return prompt.variable(variableName, read);
  }, `starwatcher-memory.variable(${variableName})`);

  // 写通道一：滚动摘要。
  ctx.effect(() => {
    const tools = ctx.tools;
    if (typeof tools?.register !== 'function') {
      console.warn(`[starwatcher-memory] 当前作用域没有 tools.register，写入工具 ${logToolName} 未注册`);
      return () => {};
    }
    return tools.register({
      name: logToolName,
      description: [
        `往你自己的记忆文件 ${file} 的「滚动摘要」区追加一条本轮记录。`,
        '',
        `用途：每轮对话记一条，长对话先精简再记。上限 ${turnLimit} 条，超出自动归档，所以一条只写一句话。`,
        `格式建议：「做了什么 + 结论/发现」，6~60 字，不要复述全文。`,
        `长期事实（项目背景、偏好、已验证的常数、路径、踩坑）请用 ${noteToolName} 写进固定区，不要塞这里。`,
      ].join('\n'),
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          summary: {
            type: 'string',
            description: '一句话摘要（6~60 字）。例如「主人在算 1 m 口径 550 nm 的衍射极限，结论 0.14″」。',
          },
        },
        required: ['summary'],
      },
      output: {
        // dsh-tools 的 JSON-Schema 方言要求 required 在对象层级，不能写在单个属性上。
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string' },
            path: { type: 'string' },
            count: { type: 'integer' },
            limit: { type: 'integer' },
            archived: { type: 'integer' },
          },
          required: ['id', 'path', 'count', 'limit', 'archived'],
        },
        render: (_args, value) => [
          {
            type: 'text',
            text: `已记下 ${value.id}（${value.count}/${value.limit} 条）${value.archived ? `，${value.archived} 条旧记录已归档` : ''}`,
          },
        ],
      },
      async execute(args) {
        const summary = typeof args?.summary === 'string' ? args.summary.trim() : '';
        if (!summary) throw new Error('summary 不能为空');
        const { id, path, count, archived } = appendRolling(file, summary, { turnLimit, detailLimit, scope: scopeName });
        return { id, path, count, limit: turnLimit, archived };
      },
      presentCall: (args) => ({
        card: 'generic',
        title: '记一条观测日志',
        kind: 'other',
        rawInput: args.summary,
      }),
    });
  }, `starwatcher-memory.tool(${logToolName})`);

  // 写通道二：固定区小节（长期保留）。
  ctx.effect(() => {
    const tools = ctx.tools;
    if (typeof tools?.register !== 'function') {
      console.warn(`[starwatcher-memory] 当前作用域没有 tools.register，写入工具 ${noteToolName} 未注册`);
      return () => {};
    }
    return tools.register({
      name: noteToolName,
      description: [
        `把一条值得长期保留的事实写进 ${file} 的「固定记忆」区。固定区不自动删除、不计入 ${turnLimit} 条上限。`,
        '',
        '适合写：项目背景与目标、主人的偏好与观测设备、已验证的结论与常数、常用文件路径与命令、待跟进事项、踩过的坑。',
        '一条写一件事，写成可以独立读懂的短句；同一行重复写会被自动跳过。',
      ].join('\n'),
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          section: {
            type: 'string',
            enum: [...FIXED_SECTIONS],
            description: '写进哪一小节。',
          },
          text: {
            type: 'string',
            description: '一条事实（建议 10~120 字）。例：「主人常用 0.4 m 折反射 + Hα 656.3 nm 滤光片，视宁度一般 2″」。',
          },
        },
        required: ['section', 'text'],
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            section: { type: 'string' },
            added: { type: 'boolean' },
            path: { type: 'string' },
            fixedChars: { type: 'integer' },
          },
          required: ['section', 'added', 'path', 'fixedChars'],
        },
        render: (_args, value) => [
          {
            type: 'text',
            text: value.added
              ? `已写入固定区「${value.section}」（固定区共 ${value.fixedChars} 字）`
              : `固定区「${value.section}」已经有这一条了，没有重复写`,
          },
        ],
      },
      async execute(args) {
        const section = typeof args?.section === 'string' ? args.section.trim() : '';
        const text = typeof args?.text === 'string' ? args.text.trim() : '';
        if (!text) throw new Error('text 不能为空');
        if (!FIXED_SECTIONS.includes(section)) {
          throw new Error(`section 必须是以下之一：${FIXED_SECTIONS.join(' / ')}`);
        }
        return appendFixed(file, section, text, { turnLimit, detailLimit, scope: scopeName });
      },
      presentCall: (args) => ({
        card: 'generic',
        title: '写进长期记忆',
        kind: 'other',
        rawInput: args.text,
      }),
    });
  }, `starwatcher-memory.tool(${noteToolName})`);

  // 每轮结束（agent 转 idle）时，把超限的滚动条目归档并瘦身文件。
  ctx.effect(
    () =>
      typeof ctx.on === 'function' &&
      ctx.on('agent/status', ({ status }) => {
        if (status !== 'idle') return;
        try {
          const { totalRoll } = composeMemory(file, { maxChars, turnLimit, detailLimit, scope: scopeName });
          if (totalRoll > turnLimit) pruneMemoryFile(file, turnLimit, { detailLimit, scope: scopeName });
        } catch {
          // 整理失败不影响对话
        }
      }),
    `starwatcher-memory.trim(${file})`,
  );

}

export default { name, inject, apply };