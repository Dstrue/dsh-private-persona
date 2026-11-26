/**
 * dsh-private-persona —— 私有 Agent 预设集的入口（当前只有「星见」）。
 *
 * 行为全部由 `cordis.patch.yml` 声明：一条 `@deepseek-ai/dsh-agent-preset` 行
 * （预设本体：id / name / description / order / plugins），其中挂载本包一行
 * `dsh-private-persona`，由它注册记忆变量与两个写入工具。
 *
 * Host 侧本文件只复用 `./memory.js`，不自己实现任何服务。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PRESET, presetById } from './presets.js';
import { apply as applyMemory, inject as memoryInject } from './memory.js';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

/** 预设清单与工具函数原样转发，供校验脚本和调试复用。 */
export { PRESET, presetById } from './presets.js';
export * as memory from './memory.js';

/** 预设 id。 */
export const PRESET_ID = PRESET.id;

/** 人设正文（persona.md）。 */
export const personaText = read(PRESET.personaFile);

/**
 * Host 行为：mount 本包时只做一件事 —— 挂记忆行。
 */
function applyEntry(ctx, config = {}) {
  return applyMemory(ctx, config);
}

export default {
  name: 'dsh-private-persona',
  // inject 是静态声明，只能写作用域里一直存在的服务名，否则整个预设会卡在 invalid。
  inject: [...new Set(memoryInject)],
  apply: applyEntry,
};