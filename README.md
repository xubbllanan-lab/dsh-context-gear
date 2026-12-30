# Context Gear (dsh-context-gear)

> GitHub: https://github.com/xubbllanan-lab/dsh-context-gear

**DeepSeek Harness (DSH 0.4)** 会话级上下文窗口档位插件：在思考强度按钮旁加一个 `300K` / `600K` / `1M` 按钮，点一下弹出渐变滑杆浮层；支持 **Auto 自动按压力调档 + 超窗自动降档保护**，也支持手动锁档微调。**只对当前会话临时生效，绝不改写你的全局模型配置。**

> English summary: Context Gear adds a session-scoped context window switch (`300K` / `600K` / `1M`, decimal tokens) next to `dsh-claude-style`'s reasoning-effort button. It features an Auto mode (pressure-based hysteresis band selection, upstream overflow step-down with learned ceiling, intra-300K safety budget) and a manual mode that locks/unlocks in place without window jumps. Overrides are applied per-session via `AsyncLocalStorage`-scoped `prepareCall` / `resolveModelInfo` wrapping — your root `cordis.patch.yml` and model defaults (e.g. 400K) are never modified. Built and tested to coexist cleanly with `dsh-claude-style`, `dsh-token-optimizer`, `dsh-context`, `dsh-cost-meter`, `dsh-model-extension`, and safe hot-plug.

---

## 界面预览

| Auto 自动调节（锁滑块，浅绿渐变，深绿 `Auto` 字无白泡） | 手动 300K（白 → 浅蓝） |
| :---: | :---: |
| ![Auto 浮层](screenshots/auto-green.png) | ![手动 300K 浮层](screenshots/manual-300k.png) |
| **手动 600K（白 → 蓝）** | **手动 1M（白 → 深蓝 + 像素粒子 + 发光旋钮）** |
| ![手动 600K 浮层](screenshots/manual-600k.png) | ![手动 1M 浮层](screenshots/manual-1m-particles.png) |

- 按钮位置：紧挨 `dsh-claude-style` 的思考强度按钮（`Low` / `Max` 等）右侧、上下文圆环左侧。
- 按钮文字：始终只显示当前生效档位 `300K` / `600K` / `1M`（关闭“本会话临时窗口”时显示淡色 `默认`）。
  - **小绿点**：Auto 正在自动选档。
  - **小橙点**：触发过超窗保护，当前处于 **300K 档内安全限幅**（例如窗口实际限幅到 240K，按钮仍显示 `300K`，具体生效值在浮层里写明）。
  - 手动模式无圆点。

---

## 功能与规则

### 1. 手动与 Auto 的关系：彻底不打架（双向原地切换，零跳变）

- **开启 Auto 时锁滑块**：
  - 滑块不能拖、键盘方向键无效、下方 `300K / 600K / 1M` 预设按钮全部禁用。
  - **服务端同样上锁**：即便绕过前端直接发请求传 `gear`，后端也会忽略。轨道只显示深绿色 `Auto` 字样。
- **关闭 Auto 解锁滑块**：在当前 Auto 生效的档位**原地解锁**（比如 Auto 正在 300K，关掉 Auto 就是手动 300K，窗口不会跳一下）。
- **重新打开 Auto**：在当前手动档位**原地重锁**（比如手动 1M 时打开 Auto，界面仍停在 1M 不跳回 300K），等到下一次真正发模型请求前，再由 Auto 按最新压力平滑调档。

### 2. Auto 自动调档策略（透明、带滞回不抖动）

Auto 在每次模型请求的 `agent/pre-step` 阶段读取宿主 `tokenMeter` 实测到的上下文 token 数，按下面的滞回区间选档：

| 当前 Auto 档位 | 升档条件 | 降档条件 | 保持不动的缓冲区间 |
| --- | --- | --- | --- |
| **300K**（省额度优先） | `> 170K` → 600K；`≥ 360K` → 直跳 1M | — | — |
| **600K** | `> 350K` → 1M | `< 130K` → 300K | `130K ~ 170K` 维持 600K |
| **1M**（长上下文保留细节，推迟压缩） | — | `< 275K` → 600K；`< 130K` → 300K | `275K ~ 350K` 维持 1M |

- **压力未知时不盲降**：刚重启还没测到 token 用量时保持当前档位；被动拉取状态接口只套用安全上限，不偷偷换挡。
- **小原生窗口保护**：如果当前模型在目录里登记的窗口本身小于 300K（例如 128K），Auto 不会把它硬撑大到 300K，而是始终限制在该模型原生窗口以内。
- **输出预算保护**：按 `completionRatio`（默认 `0.25`）给 `maxTokens` 设安全上限，只往下收紧、绝不把调用方原本给的 `maxTokens` 改大，并留出 headroom。

### 3. 超窗自动降档与防回弹（仅 Auto 模式）

当上游返回上下文窗口超限类错误（如 `CONTEXT_WINDOW_EXCEEDED` / context length exceeded）时：

1. Auto 在宿主重试之前自动降档：`1M → 600K → 300K`。
2. 如果连 300K 都超（例如上游硬上限只有 200K），会进入 **300K 档内安全预算限幅**，按 `300K → 240K → 192K → 150K → 128K`（受 `minimumWindow` 约束）继续收缩 `contextWindow`，按钮保持 `300K` 并亮**橙色小圆点**，浮层说明当前实际限幅值。
3. **防回弹记忆（`autoCeiling`）**：会话会记住这次学到的安全上限。哪怕后面 `pre-step` 测到 token 用量变小或恢复轮询状态，Auto 也不会立刻弹回刚被上游拒绝的档位反复撞墙。
4. **手动模式绝不乱动**：手动模式下发生超窗不会改你的档位，界面会提示你上游上限不足；你需要自己调回 300K，或打开 Auto 让它自动处理。

### 4. 和“模型列表默认 400K”冲不冲突？

**不冲突，这是两个不同层次的东西：**

- **模型列表里的 400K** 来自全局根配置 `~/.dsh/cordis.patch.yml` 给模型目录登记的 `contextWindow`（很多人的配置里是 `defaultContextWindow: 400000`，多数模型也是 `400000`，个别模型可能是 `500000` 等）。它决定**默认情况下**的窗口与压缩基准。
- **Context Gear 的 300K / 600K / 1M** 是**当前会话的临时覆盖值**：只在宿主准备模型请求（`prepareCall`）和解析模型信息（`resolveModelInfo`，含压缩摘要子调用）时，通过 `AsyncLocalStorage` 绑定当前会话 ID 临时替换 `contextWindow`。
- 插件**从不写入**根 `cordis.patch.yml`；停用“本会话临时窗口”开关、停用/卸载插件或重启 DSH，立即回到模型默认窗口。
- **多会话互相独立**：会话 A 设 600K、会话 B 保持 300K 可以同时成立，压缩子调用的窗口归因也不会串到别的会话。
- **新会话草稿继承**：在“新会话”草稿页（还没发第一条消息）调好档位，首条消息发出并创建正式会话后会自动继承这套档位；下一张新草稿则回到干净的默认值。
- 三档按十进制计算：`300K = 300,000`，`600K = 600,000`，`1M = 1,000,000`。

> 注意上游真实硬上限：模型目录写 `400K` 不一定是上游真实上限（很多接口实测支持 500K 甚至 1M，也有接口严格卡在 400K）。手动选 600K / 1M 超过了上游真实上限时 API 会报 400 context 错误，这是上游限制而不是按钮坏了；浮层对此有明确橙色提示，怕踩错就开 Auto。

---

## 与其他插件的适配与共存

以下均在 **DSH `0.4.0-rc.2`** 隔离环境与正式桌面环境实测验证：

| 插件 / 场景 | 适配方式与实测结论 |
| --- | --- |
| **`dsh-claude-style`**（强适配） | **座位**：优先挂进它的模型座位容器（`.dsh-claude-model-seat`），紧随思考强度按钮之后、圆环之前，字号/高度/圆角与 `Low`/`Max` 对齐。**弹层互斥**：打开 `Low`/`Max` 浮层会自动收起本浮层；本浮层打开时点思考强度也会先关本浮层，绝不叠放、不留残影。**`Escape` 安全**：只有在本浮层打开时才拦截 `Escape` 关闭自己，不会把正在生成的回复中止掉。**无思考强度按钮的模型**：自动并排跟随座位显示。**`dsh-claude-style` 未装或被热停用**：自动回退到原生输入栏插槽内联药丸（`.dscg-inline-wrap`），恢复后自动回座。 |
| **`dsh-model-extension`** | 该插件只往模型目录注册模型元数据（`contextWindow` 等），不接管 `prepareCall` 或压缩阈值；Context Gear 读取的正是目录解析出的窗口，两者分层协作、互不覆盖。 |
| **`dsh-token-optimizer`** | 它用自己的 `thresholdRatio`（默认 `0.625`）和 `headroomTokens` 等策略读取当前窗口算压缩阈值。Context Gear 不改它的配置，只按会话改请求窗口——因此 **300K 档会自然提前它的压缩触发点来省额度**（例如默认策略下约 `187.5K` 触发），600K / 1M 推迟压缩以保住长上下文细节。 |
| **`dsh-context` / `dsh-cost-meter`** | 两者的用量分母通常在**下一次真实模型请求发出后**读取会话 `request/context` 事件里的 `contextWindow` 刷新（真机实测底栏与洞察条同步显示 `116K / 300K`）。若某些配置下 `dsh-cost-meter` 按它自己的固定目录配置显示，请以本插件按钮/浮层的“当前生效窗口”为准——本插件不伪造会话事件，也不改它们的配置。 |
| **其他输入栏 / 状态栏插件**（如 `dsh-prompt-enhance`、`dsh-free-search`、`dsh-unlag` 等） | 只占用自己独立的座位锚点或标准插槽位次，不修改邻居 DOM；普通点击不做全局 `stopPropagation`，不影响其他按钮和下拉菜单。 |
| **热启用 / 热停用 / 浮层开着热停用** | 卸载清理只移除自己注入的 `<style>`，所有按钮、锚点、浮层一律交由 React 插槽正常卸载（**绝不手动删除 React 管理的 DOM 节点**，从根上杜绝 `removeChild` 异常把 `conversation.composer.bar` 搞崩）。热停用后 HTTP 路由注销、`prepareCall` / `resolveModelInfo` 精确还原原始属性描述符，输入框全程存活可正常发消息；连续多轮热启停后状态干净（内存态重置回默认）。 |

---

## 安装

要求：**DSH `>=0.4.0-rc.1 <0.5.0`**（在 `0.4.0-rc.2` 实测），Node `^22.19.0 || >=24.0.0`（直接用 DSH 自带运行时即可，插件运行时零第三方依赖、零构建脚本）。

> 下面命令里的 `--profile desktop` 对应桌面版 profile；CLI / Web 用户把 `desktop` 换成自己的 profile 名（如 `web`）。如果系统 PATH 里没有 `dsh` 命令，可用 DSH 安装目录下的完整路径调用（Windows 桌面版为 `<DSH安装目录>\resources\runtime\cli\bin\dsh.cmd`）。

### 方式一：从 GitHub Release 预构建包安装（推荐，无需 git、无需手动改配置）

一条命令即可（已在干净 profile 实测约 5 秒完成，自动写入 `dependencies` 与 `dsh.profile.bundles`）：

```bash
dsh plugin --profile desktop add https://github.com/xubbllanan-lab/dsh-context-gear/releases/download/v0.2.0/dsh-context-gear-0.2.0.tgz
```

也可以先把上面的 `.tgz` 下载到本地固定目录，再执行 `dsh plugin --profile desktop add <本地.tgz路径>`（本地路径安装同样实测通过）。

### 方式二：从 GitHub 源码安装

```bash
dsh plugin --profile desktop add github:xubbllanan-lab/dsh-context-gear
```

> 源码方式由 pnpm 调用本机 `git` 拉取仓库，要求本机已装 `git` 且能直连 `github.com`。如果你的 `gitconfig` 配置了 `insteadOf` 镜像（例如改写 `github.com` 地址）且镜像 TLS 握手失败，源码安装会报 `ERR_PNPM_GIT_RESOLVE_FAILED`——改用方式一的 `.tgz` 链接安装即可完全绕开 git 与镜像配置。

### 装完后的最后一步

重启 DSH（桌面版注意：点窗口右上角 `X` 只是最小化到系统托盘，需在托盘图标右键退出后再打开，或按你平时的彻底重启方式操作）。重启后在输入框底栏思考强度按钮右边就能看到 `300K` 按钮（默认开启 Auto 自动调节）。

### English quick start (tested on DSH `0.4.0-rc.2`)

Install prebuilt package from GitHub Release (no git or build scripts required; `dsh` adds the bundle to `dsh.profile.bundles` automatically):

```sh
dsh plugin --profile desktop add https://github.com/xubbllanan-lab/dsh-context-gear/releases/download/v0.2.0/dsh-context-gear-0.2.0.tgz
# Or for source install (requires local git with direct access to github.com):
# dsh plugin --profile desktop add github:xubbllanan-lab/dsh-context-gear
```

Fully quit DSH from the system tray and start it again. A `300K` button appears next to the reasoning-effort button in the composer bar. Uninstall with `dsh plugin --profile desktop remove dsh-context-gear`, then restart.

---

### 卸载

一条命令即可（已实测会自动清理 `dependencies` 和 `dsh.profile.bundles` 中的条目），然后重启 DSH：

```bash
dsh plugin --profile desktop remove dsh-context-gear
```

卸载后所有模型窗口立即回到你根 `cordis.patch.yml` 里的默认设置，不会留下任何窗口覆盖。

---
## 可选配置

如需改默认值，可在加载本插件的 patch 行里配置 `config`（或在 profile `cordis.patch.yml` 中对应条目下写 `config`），**只影响新会话的初始状态**，且依然不会改动任何模型的全局 `contextWindow`：

```yaml
- id: dsh-context-gear
  name: dsh-context-gear
  config:
    defaultGear: 300K        # 新会话初始档位: "300K" | "600K" | "1M"
    enabledByDefault: true   # 新会话是否默认开启“本会话临时窗口”
    autoByDefault: true      # 新会话是否默认开启 Auto 自动调节
    completionRatio: 0.25    # maxTokens 占当前生效窗口的比例上限（只减不增）
    minimumWindow: 128000    # Auto 超窗降档在 300K 档内继续收缩的下限（tokens）
```

---

## 开发与测试

```bash
npm test   # 等价于 node --test tests/*.test.mjs
```

`npm test` 只依赖 Node 内置测试运行器，不需要联网装依赖。

### 已执行的测试矩阵（DSH `0.4.0-rc.2`）

- **Host 单元测试（14 项全过）**：档位解析与默认值、Auto/手动窗口分离、滞回阈值、超窗阶梯 `1M→600K→300K→240K→192K→150K→128K` 与 `autoCeiling` 单调不回弹、`maxTokens` 拟合只减不增、服务端锁手动档、原地解锁与原地重锁（含压力未知原地保持）、128K 小原生窗口保护、多会话隔离、与调用方 `configure` 组合、`stream` 参数兼容、并发会话压缩子调用 ALS 归因、卸载精确还原原型描述符、HTTP 信任边界（跨站/伪造 Host/外部 Origin 拦截）。
- **隔离环境端到端（39 项全过）**：座位顺序与零重叠、四种轨道渐变与 Auto 无泡样式、1M 粒子挂载与关闭即销毁、Auto 锁滑块/预设/键盘、原地解锁与原地重锁、与 `Low` 浮层双向互斥、超窗 240K 安全限幅与防回弹、底栏与侧栏显示跟随。
- **边界与热启停（27 项全过）**：新会话草稿选 600K 首条消息后继承、下一张草稿复位；多会话切换互不污染；无 `Low` 模型与 `dsh-claude-style` 热启停的内联回退切换；**浮层打开状态下热停用本插件零 DOM 残留、输入框保持可用、模型调用正常，连续两轮热启停后恢复**，全程零 `pageerror`、零 `removeChild`/`NotFoundError` 报错。
- **正式桌面真机核验（11 项全过）**：在同时装有 `dsh-claude-style`、`dsh-model-extension`、`dsh-token-optimizer`、`dsh-context`、`dsh-cost-meter` 等全部常用插件的真实桌面 profile 上，用系统真实鼠标点击逐项验证锁档、解锁、三档切换、原地重锁、临时窗口开关、与思考强度浮层互斥；验证前后根 `cordis.patch.yml` 与 profile `package.json` 哈希不变，全程未向模型发送测试消息。

## License

[MIT](./LICENSE)
