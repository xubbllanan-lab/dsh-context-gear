# Context Gear（`dsh-context-gear`）

DeepSeek Harness（DSH）会话级上下文窗口调节插件：在输入框底栏提供 **`300K` / `600K` / `1M`** 三档手动窗口和按会话真实 token 自动选档的 **`Auto`**。

- **只影响当前会话**：通过 `AsyncLocalStorage` 在 `prepareCall` 和 `resolveModelInfo`（含压缩摘要子调用）里按会话 ID 临时替换 `contextWindow`，**绝不写入根 `cordis.patch.yml`**，也不改模型列表默认窗口。
- **零运行时依赖、零构建脚本**：纯预构建 ESM（`lib/`），MIT 开源。

## 界面预览

以下为当前版本 v0.2.14 真实界面实拍（高清裁剪，仅保留思考强度按钮、本插件按钮、上下文圆环与本插件弹窗区域）：

| Auto 自动调节（默认） | 手动 300K（省额度优先） |
| --- | --- |
| ![Auto 自动调节弹窗](./screenshots/v0.2.14-auto.png) | ![手动 300K 弹窗](./screenshots/v0.2.14-300k.png) |
| **手动 600K（均衡）** | **手动 1M（长上下文拉满）** |
| ![手动 600K 弹窗](./screenshots/v0.2.14-600k.png) | ![手动 1M 弹窗与满轨点阵带](./screenshots/v0.2.14-1m.png) |

**三档落档撞击火星实拍（小圆点从杠杆轮廓向外四散，300K 12 颗 / 600K 32 颗 / 1M 64 颗）：**

![三档落档撞击火星对比](./screenshots/v0.2.14-burst-3gears.png)

**工具栏按钮规则示意：**

![工具栏按钮：Auto 与手动档对比](./screenshots/toolbar-buttons.png)

---

## 核心功能

### 1. 四位置磁吸旋钮 + 预设按钮（Auto 不锁滑块）

- 轨道从左到右四个档位：**`Auto`（最左，0 位）→ `300K` → `600K` → `1M`（最右）**。
- 支持三种操作方式，手感一致：
  - **悬停弹出（v0.2.10 起）**：鼠标移到按钮上即自动弹出面板；移入面板保持展开，移出按钮和面板约 0.3 秒后自动收起；点击按钮则固定展开（再点一次、按 `Esc` 或点面板外部都会关闭）。
  - **拖旋钮**：带磁吸定位，拖到档位之间松手会吸附到最近档位；按住拖动时顶部标题实时预览目标档位。
  - **磁吸滑行手感（v0.2.6 起）**：旋钮滑向目标档位时**越远离档位越慢、越接近档位越快**（前段慢起步、临近档位加速吸附落位），且整体更快——相邻档约 `177ms`、跨全轨约 `252ms`（此前为 `279ms` / `385ms`）。
  - **点预设按钮**：弹窗下方 `Auto` / `300K` / `600K` / `1M` 四个按钮直接点击切换。
  - **键盘**：聚焦轨道后用 `←` / `→`（或 `↓` / `↑`）逐档移动，`Home` 回 Auto，`End` 到 1M。
- **Auto 与手动自由切换**：
  - 在 Auto 下把旋钮拖到任一数值档（或点击 `300K` / `600K` / `1M` 预设），**直接切到该手动档锁定**（服务端落库为 `auto: false, gear: 对应档`）。
  - 点 `Auto` 预设或把旋钮拖回最左 `Auto` 档，立即回到自动模式。

### 2. Auto 逻辑：读真实 token 自动选档（带缓冲带、不锁死）

Auto 使用 DSH `tokenMeter` 测量**当前会话**真实上下文 token 用量，按滞回阈值选档（升档线和降档线错开，避免在临界点反复横跳）：

| 当前 Auto 所在档 | 升到上一档 / 下一档条件 | 降档条件 |
| --- | --- | --- |
| 在 **300K** | 已用 **≥ 90K** → 升 600K；已用 **≥ 220K** → 升 1M | — |
| 在 **600K** | 已用 **> 220K** → 升 1M | 已用 **< 60K** → 降 300K |
| 在 **1M** | — | 已用 **< 170K**（且 ≥ 60K）→ 降 600K；已用 **< 60K** → 直接降 300K |

- **点 Auto 当场实测落档**：每次用户**主动**点/拖选 Auto（哪怕本来就在 Auto 模式），宿主立即重新读取 `tokenMeter` 实测 token、清空之前学到的安全上限，并直接落到匹配档位——例如当前会话已用 `120K` 时重按 Auto，当场落到 `600K`，不再一律先跳 `300K`。（后台被动轮询只读取状态，不会擅自清除安全上限。）
- **压力暂时测不到时**：保持当前 Auto 档位不乱动（例如刚开的新草稿还没发出请求、token 统计未就绪时）；每轮 `agent/pre-step` 测量会把本轮新收到、尚未写入会话的用户消息通过 `estimateMessage` 一并计入，不会因为少算本轮输入而落错档。
- **弹窗实时解释“为什么这么选”**：状态行直接显示真实测量值与下一步规则，例如：
  - `本会话已用 120K tokens → 自动选 600K（低于 60K 降 300K，超 220K 升 1M）`
  - 超窗保护限幅中还会显示限幅值与“连续 5 轮正常放宽，或重按 Auto 重试”。

### 3. 上游超窗保护：自动降档 + 学得安全上限 + 自动/手动双恢复

仅在 **Auto 开启**时生效；**手动模式下遇到超窗报错绝不偷偷改你的档位**，只在弹窗给出橙色提示。

1. **阶梯降档**：上游报 context length 超窗时，`1M → 600K → 300K` 逐级往下压，并记住本会话安全上限 `autoCeiling`，保证 Auto 不会马上又弹回刚被拒绝的窗口。
2. **300K 档内安全限幅**：如果在上游限制下连 300K 都超，会在 300K 档内继续收紧内部安全预算 `240K → 192K → 150K → 128K`（下限为配置项 `minimumWindow`，默认 `128000`）。处于安全限幅（`safetyWindow`）时，工具栏按钮仍为绿色 `Auto`，但右侧圆点由绿色变为**琥珀色**。
3. **连续正常自动放宽**：Auto 下**连续 5 轮请求正常**（无超窗、无中止/报错）就自动放宽一级限制——先把 300K 内限幅逐级放宽（`128K → 150K → 192K → 240K → 恢复满 300K`），再放宽档位上限 `autoCeiling`（`300K → 600K → 1M`）。任何一次报错或中止都会把连续正常计数清零重算。
4. **原生窗口保护（Auto 任意档位）**：Auto 的生效窗口始终受本次请求的真实模型原生窗口封顶（`min(档位, safetyWindow, 原生窗口)`），覆盖 262K / 400K / 512K 等所有小中窗口——首轮请求、切换模型、`prepareCall` / `resolveModelInfo` 刚拿到适配器元数据时都先学习本次原生窗口再套档，不会发出大于模型能力的窗口；安全限幅放宽后也仍受原生窗口封顶。上游超窗后的降档按**实际生效窗口**（而非仅按档位标签）向下收紧，例如 600K 档被 262K 原生窗口封顶后超窗，会直接收紧到 240K，不会只把标签改回 300K 再用同样的 262K 重试一次。手动模式仍可强制选择高于原生窗口的档位（由上游报错提示）。
5. **一键重试**：任何时候手动重按一次 `Auto`，立即清除已学到的 `autoCeiling` / `safetyWindow` 并重新实测 token 落档，给模型一次重新尝试的机会。

### 4. 工具栏按钮文案规则

- **临时窗口开启 + Auto 模式**：按钮显示绿色 **`Auto`**（`#15803d`）+ 右侧圆点（正常为绿点 `#22c55e`，超窗保护限幅中为琥珀色 `#f59e0b`）。悬停提示会写明当前 Auto 实际生效窗口（如 `Auto · 300K`）。
- **临时窗口开启 + 手动模式**：按钮显示 **`300K` / `600K` / `1M`**，无圆点。
- **关闭“本会话临时窗口”开关**：立即停用本会话临时窗口覆盖、回到模型默认窗口；按钮保留当前数值并置灰、去掉圆点；重新打开开关即恢复原来的档位/Auto 模式。

### 5. 圆点矩阵与火星动效（不遮挡圆点）

- **5 行 × Ø3.4 圆点矩阵**：每个点是半径 `1.7px` 的实心圆（与旧 3×3 小方格同墨量），未点亮空位透出淡灰底（`rgba(15,23,42,0.08)`），与弹窗背景自然融合。
- **填充布局**：
  - **Auto**：圆点满轨镜像排布（两侧向中间对称），整轨均匀绿色闪烁（保持原样，v0.2.9 未改动）。
  - **手动 300K / 600K / 1M（v0.2.9 起：全轨均匀概率的滚动点阵带）**：整条轨道、5 行、每个网格的生成概率完全一致，不再有从左到右的疏密渐变、也不再依赖亮格子；每个网格要么有一颗圆点，要么为空透出淡灰底（`rgba(15,23,42,0.08)`）；旋钮右侧仍为灰色空槽（1M 满轨）。
    - 密度按档位分级：**300K 30%**、**600K 50%**、**1M 70%**；
    - 每档所有圆点固定用该档的深色（300K `#0b986e`、600K `#078eb0`、1M `#0932a5`），移动全程颜色、深浅、透明度都不变（不淡入、不渐隐、不闪烁、不随位置变色）。
    - 像传送带一样**往左滚动**：圆点在右边界进入、以该档恒定速度匀速往左移动、到左边界直接消失；档位越高滚得越快，但三档速度克制、不拉开离谱差距（300K 90px/s、600K 120px/s、1M 150px/s，每档 +30px/s，最快/最慢 1.67 倍）。所有点同速，间距恒定不会重叠。
    - 换档时按新档密度与颜色重新铺点阵；切回 Auto 恢复原 Auto 绿色脉冲矩阵。
- **档位落档撞击火星（v0.2.8 恢复，速度拉开、不成等速圈）**：
  - 落档瞬间火星（Ø3.4 圆点）从**杠杆（旋钮本体）轮廓** 360° 等分槽位向外直线四散（g=0 无重力），不从弹窗/轨道外框冒；圆点像素位置不画火星（圆点永远在最前）；切回 Auto 立即清空。
  - **速度绝对不一刀切**：每颗火星的速度由独立乱序槽位在区间里均匀铺开（同档最慢→最快约 4 倍：`300K` 13–52、`600K` 24–92、`1M` 35–130 px/s），寿命 = 距离 ÷ 速度（约 0.2–1.5s 不等）→ 同一时刻有的已经飞远、有的刚离开旋钮，散成一片而不是一个难看的空心等速圈。
  - 溅射距离仍按档位分级：`300K` 10–20px、`600K` 20–36px、`1M` 34–52px；数量 12 / 32 / 64 颗；按档位配色；吸附光环仍只是紧贴旋钮的短脉冲，不会外扩成一个边框。
- 遵循系统 `prefers-reduced-motion`（减少动态效果）：开启后旋钮直接落位，关闭磁吸滑行、果冻回弹与磁吸波纹，并关闭 CSS 过渡与吸附光环。

### 6. 和“模型列表默认 400K”冲不冲突？

**不冲突，这是两个不同层次的东西：**

- **模型列表里的 400K** 来自全局根配置 `~/.dsh/cordis.patch.yml` 给模型目录登记的 `contextWindow`（常见 `defaultContextWindow: 400000`）。它决定默认情况下的窗口与压缩基准。
- **Context Gear 的 300K / 600K / 1M** 是**当前会话的临时覆盖值**：只在宿主准备模型请求（`prepareCall`）和解析模型信息（`resolveModelInfo`，含压缩摘要子调用）时，通过 `AsyncLocalStorage` 绑定当前会话 ID 临时替换 `contextWindow`。
- 插件**从不写入**根 `cordis.patch.yml`；关闭“本会话临时窗口”开关、停用/卸载插件或重启 DSH，立即回到模型默认窗口。
- **多会话互相独立**：会话 A 设 600K、会话 B 保持 300K（或各跑各的 Auto）可以同时成立，并发压缩子调用的窗口归因也不会串到别的会话（单测已覆盖并发 ALS 隔离）。
- **新会话草稿继承**：在“新会话”草稿页（还没发第一条消息）调好档位，首条消息发出并创建正式会话后会自动继承这套档位；下一张新草稿回到默认配置。
- 三档按十进制计算：`300K = 300,000`，`600K = 600,000`，`1M = 1,000,000`。

> 注意上游真实硬上限：模型目录写 `400K` 不一定是上游真实上限（有些模型接口实测支持更长上下文，也有接口严格卡在目录值）。手动选 600K / 1M 超过上游真实硬上限时 API 会报 context 错误，这是上游限制而不是按钮坏了；浮层对此有橙色提示，怕踩错就开 Auto。

---

## 与其他插件的适配与共存

以下适配机制在 **DSH `0.4.0-rc.2`** 隔离环境与正式桌面环境验证（v0.2.14 未改动这套共存与互斥机制）：

| 插件 / 场景 | 适配方式 |
| --- | --- |
| **`dsh-claude-style`**（强适配） | **座位**：优先挂进它的模型座位容器（`.dsh-claude-model-seat`），紧随思考强度按钮（如 `Low`/`Max`）之后、上下文圆环之前，字号/高度/圆角对齐。**弹层互斥**：打开思考强度浮层会自动收起本浮层；本浮层打开时点思考强度也会先关本浮层，绝不叠放、不留残影。**`Escape` 安全**：只有在本浮层打开时才拦截 `Escape` 关闭自己，不会中止正在生成的回复。**无思考强度按钮的模型**：自动并排跟随座位显示。**`dsh-claude-style` 未装或被热停用**：自动回退到原生输入栏插槽内联药丸（`.dscg-inline-wrap`），恢复后自动回座。 |
| **`dsh-model-extension`** | 只往模型目录注册模型元数据（`contextWindow` 等），不接管 `prepareCall` 或压缩阈值；Context Gear 读取的正是目录解析出的窗口，两者分层协作、互不覆盖。 |
| **`dsh-token-optimizer`** | 它按自己的 `thresholdRatio`（默认 `0.625`）和 `headroomTokens` 读取当前窗口计算压缩阈值。Context Gear 不改它的配置，只按会话改请求窗口——因此 **300K 档会自然提前它的压缩触发点来省额度**（默认策略下约 `187.5K` 触发），600K / 1M 推迟压缩以保住长上下文细节。 |
| **`dsh-context` / `dsh-cost-meter`** | 两者的用量分母通常在**下一次真实模型请求发出后**读取会话 `request/context` 事件里的 `contextWindow` 刷新。若某些配置下 `dsh-cost-meter` 按自己的固定目录配置显示，请以本插件按钮/浮层的“当前生效窗口”为准——本插件不伪造会话事件，也不改它们的配置。 |
| **其他输入栏 / 状态栏插件** | 只占用自己独立的座位锚点或标准插槽位次，不修改邻居 DOM；普通点击不做全局 `stopPropagation`，不影响其他按钮和下拉菜单。 |
| **热启用 / 热停用 / 浮层开着热停用** | 卸载清理只移除自己注入的 `<style>`，按钮、锚点、浮层一律交由 React 插槽正常卸载（**绝不手动删除 React 管理的 DOM 节点**，避免 `removeChild` 异常搞崩输入栏）；热停用后 HTTP 路由注销、`prepareCall` / `resolveModelInfo` 精确还原原始属性描述符（有单测覆盖）。 |

---

## 安装

要求：**DSH `>=0.4.0-rc.1 <0.5.0`**（在 `0.4.0-rc.2` 实测），Node `^22.19.0 || >=24.0.0`（直接用 DSH 自带运行时即可，插件运行时零第三方依赖、零构建脚本）。

> 下面命令里的 `--profile desktop` 对应桌面版 profile；CLI / Web 用户把 `desktop` 换成自己的 profile 名（如 `web`）。如果系统 PATH 里没有 `dsh` 命令，可用 DSH 安装目录下的完整路径调用（Windows 桌面版为 `<DSH安装目录>\resources\runtime\cli\bin\dsh.cmd`）。

### 方式一：从 GitHub Release 预构建包安装（推荐，无需 git、无需手动改配置）

一条命令即可（`dsh` 会自动写入 `dependencies` 与 `dsh.profile.bundles`）：

```bash
dsh plugin --profile desktop add https://github.com/xubbllanan-lab/dsh-context-gear/releases/download/v0.2.14/dsh-context-gear-0.2.14.tgz
```

也可以先把上面的 `.tgz` 下载到本地固定目录，再执行 `dsh plugin --profile desktop add <本地.tgz路径>`。

### 方式二：从 GitHub 源码安装

```bash
dsh plugin --profile desktop add github:xubbllanan-lab/dsh-context-gear
```

> 源码方式由 pnpm 调用本机 `git` 拉取仓库，要求本机已装 `git` 且能直连 `github.com`。如果你的 `gitconfig` 配置了 `insteadOf` 镜像（改写 `github.com` 地址）且镜像 TLS 握手失败，源码安装会报 `ERR_PNPM_GIT_RESOLVE_FAILED`——改用方式一的 `.tgz` 链接安装即可绕开 git 与镜像配置。

### 装完后的最后一步

重启 DSH（桌面版注意：点窗口右上角 `X` 可能只是最小化到系统托盘，需在托盘图标右键退出后再打开）。重启后在输入框底栏思考强度按钮右边就能看到 **`Auto`** 按钮（默认开启 Auto 自动调节）。

### English quick start (tested on DSH `0.4.0-rc.2`)

Session-scoped context window switcher for DeepSeek Harness with three manual gears (`300K` / `600K` / `1M`) and a live-token `Auto` mode (measured via `tokenMeter`, with hysteresis thresholds, overflow safety caps that relax after 5 clean rounds, and one-click Auto reset). Never touches the model catalog's default window or your root `cordis.patch.yml`.

```sh
# Recommended: install prebuilt tarball from GitHub Release (no git or build scripts required)
dsh plugin --profile desktop add https://github.com/xubbllanan-lab/dsh-context-gear/releases/download/v0.2.14/dsh-context-gear-0.2.14.tgz

# Or install from source (requires local git with direct access to github.com):
# dsh plugin --profile desktop add github:xubbllanan-lab/dsh-context-gear
```

Fully quit DSH from the system tray and start it again. A green `Auto` button appears next to the reasoning-effort button in the composer bar. Uninstall with `dsh plugin --profile desktop remove dsh-context-gear`, then restart.

---

### 卸载

一条命令即可（自动清理 `dependencies` 和 `dsh.profile.bundles` 中的条目），然后重启 DSH：

```bash
dsh plugin --profile desktop remove dsh-context-gear
```

卸载后所有模型窗口立即回到根 `cordis.patch.yml` 里的默认设置，不会留下任何窗口覆盖。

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
    completionRatio: 0.25    # maxTokens 占当前生效窗口的比例上限（只减不增，范围 0.05–0.6）
    minimumWindow: 128000    # Auto 超窗降档在 300K 档内继续收缩的下限（tokens，范围 32768–262144）
```

## 开发与测试

```bash
npm test   # 等价于 node --test tests/*.test.mjs
```

`npm test` 只依赖 Node 内置测试运行器，不需要联网装依赖。当前 `v0.2.14` 源码实测 **`tests/host.test.mjs` 23 项全部通过**，覆盖：

- 档位解析与默认值、Auto / 手动窗口分离与有效窗口计算；
- Auto 压力阈值策略（90K / 220K 升档、60K / 170K 滞回缓冲带，边界防抖动）；
- 超窗阶梯 `1M → 600K → 300K → 240K → 192K → 150K → 128K` 与 `autoCeiling` 单调不回弹、连续 5 轮正常向上放宽（报错/中止清零计数）；
- `maxTokens` 输出预算拟合（只减不增并保留余量）；
- 主动点 Auto 当场实测 token 落档（含 `120K → 600K` 用例、重按 Auto 清除已学安全上限），被动状态轮询不误清上限；
- 原生窗口保护（262K 首轮、400K 中窗口、512K 切模型、`resolveModelInfo` 路径、`prepareCall`/`resolveModelInfo` 调用前仍为旧 catalog 的竞态）、超窗按实际生效窗口收紧且仅限 Auto、手动模式不被自动改档；`agent/pre-step` 计入本轮 claimed 用户消息、切换模型后状态优先当前 selection；
- 多会话 `prepareCall` / `resolveModelInfo` ALS 隔离与并发压缩子调用归因、调用方 `configure` 组合、`stream` 参数兼容；
- 卸载精确还原原型属性描述符并注销 HTTP 路由、HTTP 信任边界（跨站请求 / 伪造 Host / 外部 Origin 拦截）。

## License

[MIT](./LICENSE)