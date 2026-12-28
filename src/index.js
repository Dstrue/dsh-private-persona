/**
 * dsh-private-persona —— 私有 Agent 预设集的入口（当前只有「星见」）。
 *
 * 预设由 `src/bootstrap.js` 在启动时从官方 standard 预设动态派生
 * （id / name / description / order / plugins），只替换人设并插入本包的记忆行；
 * 该记忆行挂载本包入口，由它注册记忆变量与两个写入工具。
 *
 * Host 侧本文件复用 `./memory.js` 并导出人设/元信息，不自己实现任何服务。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PRESET, presetById } from './presets.js';
import { apply as applyMemory, inject as memoryInject } from './memory.js';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

/** 预设清单与工具函数原样转发，供校验脚本和调试复用。 */
export { PRESET, presetById } from './presets.js';
export { derivePreset } from './bootstrap.js';
export * as memory from './memory.js';

/** 预设 id。 */
export const PRESET_ID = PRESET.id;

/** 人设正文（src/persona-starwatcher-hoshimi.md）。 */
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
