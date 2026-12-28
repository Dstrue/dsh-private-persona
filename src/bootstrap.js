/**
 * 运行时从已注册的官方 standard 预设派生「星见」预设。
 *
 * DSH 0.4.0-rc.1 的 agent-preset 只有自己的 `plugins` 全量列表，没有
 * `extends` / 继承。这里不再把 standard 的工具面抄进 cordis.patch.yml：
 * 每次 DSH 启动时读取当前已注册的 standard 定义，深拷贝它的 plugins，
 * 只改 persona.prefix，再在 persona 后插入一条 starwatcher-memory 行。
 * standard 升级后新增或移除的工具会自动跟着变；本包只维护差异部分。
 *
 * 这是本地兼容层：标准注册表没有公开“读取另一个定义”的方法，
 * 因而读取的是运行时已注册定义（definitions Map）。若未来 DSH 改了
 * 注册表内部结构，这里会报出明确错误，而不是静默使用过期工具清单。
 */
import { readFile } from 'node:fs/promises';
import { DEFAULT_DETAIL_LIMIT, DEFAULT_TURN_LIMIT, MEMORY_MAX_CHARS } from './memory.js';
import { PRESET } from './presets.js';

export const name = 'private-persona-presets';
export const inject = ['agentPresets'];

const STANDARD_ID = 'standard';
const WAIT_TIMEOUT_MS = 30_000;
const POLL_MS = 200;
const RECHECK_MS = 1_000;

/** 读取当前 DSH 注册的 standard 插件列表（返回原始定义，不修改）。 */
function standardPlugins(registry) {
  const records = registry?.definitions;
  if (typeof records?.get !== 'function') return undefined;
  const record = records.get(STANDARD_ID);
  const plugins = record?.config?.plugins;
  return Array.isArray(plugins) ? plugins : undefined;
}

/** 读人设文件并把 YAML `|-` 块标量会剥掉的结尾换行归一化。 */
async function loadPersona(preset) {
  let text = await readFile(new URL(preset.personaFile, import.meta.url), 'utf8');
  text = text.replace(/\r\n/g, '\n');
  if (text.endsWith('\n')) text = text.slice(0, -1);
  return text;
}

/** 「星见」唯一的增量：读变量 + 两个写入工具，记忆落在会话工作区。 */
function memoryRow(preset) {
  return {
    id: 'starwatcher-memory',
    name: 'dsh-private-persona',
    config: {
      row: 'memory',
      file: preset.memoryFile,
      scope: preset.memoryScope,
      variableName: preset.memoryVariable,
      logToolName: preset.logTool,
      noteToolName: preset.noteTool,
      maxChars: MEMORY_MAX_CHARS,
      turnLimit: DEFAULT_TURN_LIMIT,
      detailLimit: DEFAULT_DETAIL_LIMIT,
    },
  };
}

/**
 * 由 standard 的 plugins 生成可直接交给 agentPresets.register 的定义。
 * @param {readonly object[]} basePlugins 当前已注册 standard 的原始 plugins
 * @returns {Promise<object>} 星见预设定义
 */
export async function derivePreset(basePlugins) {
  if (!Array.isArray(basePlugins)) throw new TypeError('standard.plugins 不是数组');
  const personaIndex = basePlugins.findIndex((row) => row?.id === 'persona');
  if (personaIndex < 0) throw new Error('当前 standard 预设没有 id=persona 的行，无法注入星见人设');

  const rows = structuredClone(basePlugins);
  const persona = rows[personaIndex];
  const inheritedConfig = persona.config && typeof persona.config === 'object' && !Array.isArray(persona.config)
    ? persona.config
    : {};
  persona.config = { ...inheritedConfig, prefix: await loadPersona(PRESET) };
  rows.splice(personaIndex + 1, 0, memoryRow(PRESET));

  return {
    id: PRESET.id,
    name: PRESET.name,
    description: PRESET.description,
    order: PRESET.order,
    plugins: rows,
  };
}

/** 默认导出给 Cordis Loader；在 DSH 启动时运行一次，随后轻量轮询 standard 的变化。 */
export async function apply(ctx) {
  const registry = ctx.agentPresets;
  let stopped = false;
  let timer;
  let active;
  let applying = false;
  let lastSignature;

  const warn = (message, error) => {
    try {
      ctx.logger?.warn?.(`[starwatcher] ${message}`, error ?? '');
    } catch {
      // 日志不可用不能反过来让预设注册失败
    }
  };

  const cleanup = async () => {
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
    const previous = active;
    active = undefined;
    if (previous) {
      try {
        await previous();
      } catch (error) {
        warn('注销星见预设失败', error);
      }
    }
  };
  ctx.effect(() => () => cleanup(), 'starwatcher.inherit');

  const startedAt = Date.now();
  while (!stopped && standardPlugins(registry) === undefined) {
    if (Date.now() - startedAt > WAIT_TIMEOUT_MS) {
      throw new Error('等待官方 standard 预设注册超时；星见预设未挂载（未找到 agentPresets.definitions 中的 standard）');
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  if (stopped) return;

  async function reconcile() {
    if (stopped || applying) return;
    const current = standardPlugins(registry);
    if (current === undefined) return;
    const signature = JSON.stringify(current);
    if (signature === lastSignature) return;

    applying = true;
    try {
      // 先完整生成定义（人设读失败时保留上一版，不把旧预设先拆掉）。
      const definition = await derivePreset(current);
      if (stopped) return;

      // DSH 的 preset id 唯一：standard 变化后先注销旧派生，再按新列表重注册。
      // 已有会话继续持有各自启动时的 revision，不影响正在跑的 Agent。
      const previous = active;
      active = undefined;
      if (previous) await previous();

      const dispose = await registry.register(definition);
      if (stopped) {
        await dispose();
        return;
      }
      active = dispose;
      lastSignature = signature;
      ctx.logger?.info?.(`[starwatcher] 已从 standard 派生 ${definition.id}（${current.length} 条 inherited rows）`);
    } finally {
      applying = false;
    }
  }

  // 首次失败要让 Loader 把 bootstrap 行标成 failed，因此这里不吞异常。
  await reconcile();

  // standard 若因 HMR / 配置更新而改变，派生预设跟着重建；停止时由 cleanup 清掉定时器。
  const tick = async () => {
    try {
      await reconcile();
    } catch (error) {
      warn('按 standard 更新预设失败', error);
    } finally {
      if (!stopped) {
        timer = setTimeout(tick, RECHECK_MS);
        timer.unref?.();
      }
    }
  };
  timer = setTimeout(tick, RECHECK_MS);
  timer.unref?.();
}

export default { name, inject, apply };
