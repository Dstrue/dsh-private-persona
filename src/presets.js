/**
 * 预设清单（唯一事实来源）。
 *
 * `src/bootstrap.js` 启动时读取这份清单，把星见从当前 DSH 的 standard 预设派生出来；
 * `cordis.patch.yml` 只负责挂载 bootstrap，不再保存重复的预设字段或工具清单。
 */
export const PRESET = {
  id: 'starwatcher',
  name: '星见Agent预设',
  order: 8,
  /** 人设正文（相对本文件）。 */
  personaFile: './persona-starwatcher-hoshimi.md',
  /** 记忆文件（默认放在会话工作区根目录）。 */
  memoryFile: 'starwatcher-hoshimi.md',
  /** 记忆落点：`workspace` 跟着工作区走 / `home` 落在 DSH_HOME。 */
  memoryScope: 'workspace',
  /** 记忆提示变量名。 */
  memoryVariable: 'starwatcher_memory',
  /** 写滚动摘要的工具名。 */
  logTool: 'sw_memory_log',
  /** 写固定区小节的工具名。 */
  noteTool: 'sw_memory_note',
  description:
    '光学 / 天文 / 太阳物理专家人设「星见」+ 跨会话长期记忆。记忆默认落在会话工作区根目录的 starwatcher-hoshimi.md，跟着工作区走；跨工作区想共用一份就切到 home 模式。读走提示变量注入，写靠 sw_memory_log / sw_memory_note 两个工具。',
};

/** 预设 id。 */
export const PRESET_ID = PRESET.id;

/** 按 id 取预设。 */
export function presetById(id) {
  return id === PRESET.id ? PRESET : undefined;
}

export default PRESET;
