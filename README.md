# dsh-private-persona · 私有 Agent 预设集

自用的 DeepSeek Harness 预设集合。现在只有一个预设：**星见**（Hoshimi）——一个懂光学、天文、太阳物理的
观测者 Agent，带**跨会话长期记忆**。以后新增的预设也会挂在这个包里。

> 仓库：<https://github.com/Dstrue/dsh-private-persona>

装好之后，在 Agent 预设里选 **星见Agent预设** 开新会话即可。

## 预设列表

| 预设 id | 显示名 | 人设 | 记忆文件 |
| --- | --- | --- | --- |
| `starwatcher` | 星见Agent预设 | `src/persona.md` | `starwatcher-hoshimi.md`（会话工作区根目录） |

## 它到底是什么

- **人设**：观测者口吻，低、稳、慢，句子短。光怎么走、星怎么亮、太阳为什么发火是它的主场；含糊其辞是它最不能忍的毛病。
- **专业底盘**：几何/物理光学与像差、衍射极限与 PSF、光谱仪与探测器、seeing 与自适应光学；天球坐标与时间、测光与距离梯、变星；太阳内部与日震学、发电机、黑子与耀斑、CME 与空间天气、各种观测波段与仪器。
- **硬规矩**：不编数据、单位先自查、区分「公式 / 估算 / 实测」、给不确定性、观测安全提示放最前。
- **工具面**：完整沿用官方 **standard** 预设 —— shell（pwsh / bash 按平台二选一）、文件读写与检索、任务/待办、定时、技能、目标、计划模式、上下文压缩、子代理与工作流、联网查文献、Office、插件管理。
- **思维链语言**：内部思考一律简体中文；回答跟着主人的语言走。

## 记忆怎么工作

记忆走两条通道，缺一不可：

| 通道 | 机制 | 说明 |
|---|---|---|
| 读 | 提示变量 `{{starwatcher_memory}}` | 人设 prefix 里引用它。走变量而不是 section：不占 section 名额、不用管 order，组装时实时读盘；以后换模板也不会失效。 |
| 写 | 工具 `sw_memory_log` / `sw_memory_note` | agent 手里必须有笔。只注册变量、不注册工具，记忆会一直停在上一次手写状态。 |

记忆文件默认落在**当前会话工作区的根目录**：`<工作区>\starwatcher-hoshimi.md`。换工作区就是换一份记忆（观测笔记跟着项目走）；想跨工作区共用一份，把 patch 里记忆行的 `scope` 改成 `home` 即可，那时落在 `<DSH_HOME>/starwatcher-hoshimi.md`。

结构：

```text
# 固定记忆（不自动删除，定期合并去重）   ← sw_memory_note 写这里
  ## 任务与项目
  ## 主人的偏好与设备
  ## 已验证的事实与常数
  ## 常用文件/路径/命令
  ## 待跟进
  ## 踩过的坑
# 滚动摘要（最多 80 条，FIFO）          ← sw_memory_log 写这里，自动编号 / 计数
# 最近详细区（最近 5 条）                ← 自动维护
# 归档索引                              ← 溢出条目归档到 archive/starwatcher-hoshimi/YYYY-MM-DD.md
```

- 滚动摘要满了 80 条，最旧的自动滚出并归档，文件本身也会瘦身（agent 空闲时触发）。
- 注入正文超过 16000 字时，先丢最旧的摘要，再丢详细区，最后才截固定区——长期事实永远最后才动。
- 记忆文件是普通 Markdown，主人可以随手改；改了以文件为准。

## 安装

**从 GitHub 装（推荐）**

```bash
dsh plugin install github:Dstrue/dsh-private-persona
```

**从本地打的包装**

```powershell
dsh plugin install C:\path\to\dsh-private-persona-0.1.0.tgz
```

**从本地源码目录装**：Plugins 页面 **Add plugin → 本地目录**，选这个仓库目录。

安装后确认 Plugins 里出现 `preset-starwatcher` 这一行且已激活，然后**开一个新会话**选「星见Agent预设」（老会话保留它启动时的插件版本，改了也看不到）。

## 自检

```powershell
node verify.mjs
```

检查项：模块能 import、记忆全流程（写入 / 去重 / 溢出归档 / 压缩 / 变量读回）、patch 与 `src/presets.js` 不漂移、工具面与 standard 对齐、人设只引用已注册的变量。全部在临时目录里跑，不碰真实记忆。

## 文件

| 文件 | 作用 |
|---|---|
| `cordis.patch.yml` | 预设声明 + 人设 prefix + 记忆行 + 工具面 |
| `src/persona.md` | 完整人设（观测者手册），由 `src/index.js` 导出 |
| `src/memory.js` | 记忆：变量注入 + 两个写入工具 + 归档 |
| `src/presets.js` | 预设清单（id / 名称 / 记忆文件名 / 变量名 / 工具名） |
| `src/index.js` | Host 入口，挂载记忆行 |
| `verify.mjs` | 自检脚本 |

## 想改的地方

- 换记忆文件名/变量名/工具名：改 `src/presets.js` 与 `cordis.patch.yml` 两处（verify 会帮你查漂移）。
- 想让它更「人味」或更「教授味」：改 `src/persona.md` 与 patch 里的「人设」段。
- 想加工具：在 `cordis.patch.yml` 的 `plugins` 里加一行包名即可，`cordis_inspect_list` 能查可用包。