# dsh-private-persona · 私有 Agent 预设集

自用的 DeepSeek Harness 预设集合。现在只有一个预设：**星见**（Hoshimi）——一个懂光学、天文、太阳物理的
观测者 Agent，带**跨会话长期记忆**。以后新增的预设也会挂在这个包里。

> 仓库：<https://github.com/Dstrue/dsh-private-persona>
>
> **兼容 DSH 0.4.0-rc.1：** 自 0.2.0 起不再把 standard 的工具清单抄进补丁。启动时由
> `src/bootstrap.js` 从当前已注册的 `standard` 动态派生「星见」，只替换人设并插入记忆行。
> 继承方式和兼容边界见下文「[standard 运行时继承](#standard-运行时继承)」。

装好之后，在 Agent 预设里选 **星见Agent预设** 开新会话即可。

## 预设列表

| 预设 id | 显示名 | 人设 | 记忆文件 |
| --- | --- | --- | --- |
| `starwatcher` | 星见Agent预设 | `src/persona-starwatcher-hoshimi.md` | `starwatcher-hoshimi.md`（会话工作区根目录） |

## 它到底是什么

- **人设**：观测者口吻，低、稳、慢，句子短。光怎么走、星怎么亮、太阳为什么发火是它的主场；含糊其辞是它最不能忍的毛病。
- **专业底盘**：几何/物理光学与像差、衍射极限与 PSF、光谱仪与探测器、seeing 与自适应光学；天球坐标与时间、测光与距离梯、变星；太阳内部与日震学、发电机、黑子与耀斑、CME 与空间天气、各种观测波段与仪器。
- **硬规矩**：不编数据、单位先自查、区分「公式 / 估算 / 实测」、给不确定性、观测安全提示放最前。
- **工具面**：启动时直接继承当前安装的官方 **standard** 预设——shell（pwsh / bash 按平台二选一）、文件读写与检索、任务/待办、定时、技能、目标、计划模式、上下文压缩、子代理、联网查文献、文档工具、插件管理等都会自动跟随宿主升级。
- **思维链语言**：内部思考一律简体中文；回答跟着主人的语言走。

## standard 运行时继承

DSH 0.4.0-rc.1 的 `@deepseek-ai/dsh-agent-preset` 没有 `extends`，也不能通过 `plugins: !!js ...`
返回列表（Schema 要求实际的 `plugins` 数组）。因此这里采用运行时派生：

- `cordis.patch.yml` 只挂一条 Host 行 `private-persona-presets`（`dsh-private-persona/bootstrap`）。
- `src/bootstrap.js` 在每个 DSH 进程启动时等官方 `standard` 注册完成，再以它的原始 `plugins` 为准生成「星见」。
- 仅改两处差异：`persona.prefix` 用 `src/persona-starwatcher-hoshimi.md`；`persona` 后新增
  `starwatcher-memory` 行。其余工具、配置、`!!js` 条件、`isolate` 和分组原样继承。
- 每秒比较 standard 的定义指纹；若宿主通过 HMR 更换了 standard，就注销旧派生并按新列表重注册。
  已创建的会话保留各自启动时的 revision，不会被重建。
- **兼容边界**：读取的是 `agentPresets.definitions` 里的运行时定义，属于兼容实现，不是 DSH 官方扩展协议。
  未来 DSH 若改动该内部结构，bootstrap 会明确报错提示维护，而不会继续使用过时的副本。
  `package.json` 的 `engines.dsh` 为 `^0.4.0-rc.1`：0.4.x 允许加载，未来 0.5 未经适配会先被 DSH 拒绝。

旧版 0.1.1 把旧 standard 的 `plugins` 整份复制进 patch，其中还保留了 `@deepseek-ai/dsh-workflow-ptc`、
`@deepseek-ai/dsh-tool-workflow` 与 `workflowEngine` 隔离。DSH 0.3.0-rc.3 已移除这些包，升级到 0.4.0-rc.1 后
它们报 `never started`，整份预设因此被判 `broken`。现在星见直接继承当前 standard，不再维护工具副本。

## 记忆怎么工作

记忆走两条通道，缺一不可：

| 通道 | 机制 | 说明 |
|---|---|---|
| 读 | 提示变量 `{{starwatcher_memory}}` | 人设 prefix 里引用它。走变量而不是 section：不占 section 名额、不用管 order，组装时实时读盘；以后换模板也不会失效。 |
| 写 | 工具 `sw_memory_log` / `sw_memory_note` | agent 手里必须有笔。只注册变量、不注册工具，记忆会一直停在上一次手写状态。 |

记忆文件默认落在**当前会话工作区的根目录**：`<工作区>\starwatcher-hoshimi.md`。换工作区就是换一份记忆（观测笔记跟着项目走）；想跨工作区共用一份，把 `src/presets.js` 的 `memoryScope` 改成 `home` 并重载即可，那时落在 `<DSH_HOME>/starwatcher-hoshimi.md`。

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
dsh plugin install C:\path\to\dsh-private-persona-0.2.0.tgz
```

**从本地源码目录装**：Plugins 页面 **Add plugin → 本地目录**，选这个仓库目录。

安装后确认 Plugins 里 `dsh-private-persona` 已启用、bootstrap 行 `private-persona-presets` 已激活，
然后**开一个新会话**选「星见Agent预设」（老会话保留它启动时的插件版本，改了也看不到）。

本机开发时也可以用插件管理器直接安装源码目录，profile 会记录为 `link:` 依赖；改源码后重载宿主
或重新启用 bundle 即可生效，无需重新复制 standard。

## 自检

```powershell
node verify.mjs
```

检查项：模块能 import、记忆全流程（写入 / 去重 / 溢出归档 / 压缩 / 变量读回）、星见相对 standard
只改人设并多一条记忆行、standard 增删工具会自动跟随、补丁只挂 bootstrap 不再内嵌工具面或 workflow 包、
人设文件已更名且只引用已注册的变量。全部在临时目录里跑，不碰真实记忆。真实宿主验收需确认注册表里
`starwatcher` 不 `broken`，行数为 standard + 1。

## 文件

| 文件 | 作用 |
|---|---|
| `package.json` | 版本、exports（含 `./bootstrap` 与 `./persona`）、`engines.dsh` |
| `cordis.patch.yml` | 只挂载 Host bootstrap 行 |
| `src/bootstrap.js` | 读取当前 standard → 派生并注册星见预设 |
| `src/persona-starwatcher-hoshimi.md` | 完整人设（观测者手册），由 `src/index.js` 导出 |
| `src/memory.js` | 记忆：变量注入 + 两个写入工具 + 归档 |
| `src/presets.js` | 预设清单（id / 名称 / 记忆文件名 / 变量名 / 工具名） |
| `src/index.js` | 记忆行入口，导出预设元信息与人设正文 |
| `verify.mjs` | 自检脚本 |

## 想改的地方

- 换记忆文件名/变量名/工具名：只改 `src/presets.js` 与 `package.json` 的 `./persona`（若改人设文件名）；
  bootstrap 会据此生成记忆行，verify 会检查派生结果。
- 想让它更「人味」或更「教授味」：改 `src/persona-starwatcher-hoshimi.md`；重载宿主后新会话生效。
- 想加 standard 没有的工具：在 `src/bootstrap.js` 的 `derivePreset()` 里像 `starwatcher-memory` 一样追加增量行；
  不要复制整个 standard 列表。standard 自带的工具升级会自动出现。
- 预设由 bootstrap 动态注册，不是 Loader 里的 `preset-starwatcher` 行，因此不能再用 profile patch 按旧行
  id 覆盖整份 `plugins`；只改本仓库的差异部分即可。
