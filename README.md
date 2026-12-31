# Context Gear（`dsh-context-gear`）

**当前版本：v0.2.26**（2026-12-31）——**系统默认手光标 + 精确落点滑行**版本：①**光标改为系统默认手形（`cursor: pointer`）**：轨道、内部子元素、拖拽全局态以及按钮/预设按钮统一使用 CSS `cursor: pointer`（Windows 原生 `IDC_HAND` 系统链接手光标），**彻底移除全部内嵌手型图片与光标 CSS 变量**，鼠标移到滑块上就是你电脑系统默认的那只手；②**拖动三规则保持定稿**：鼠标指向哪一档旋钮就滑向哪一档（同一次按住不松手可在多档间连续往返跟随），每次落点精确停在档位点上、绝不停在两档中间缝隙，松手提交指向档位并触发杠杆轮廓火星；③**磁吸滑行提速**：凸缓动 `0.62p + 0.38p²`、时长 `clamp(46 + dist × 0.24, 55, 105)ms`（约 55–105ms），越接近档位吸附越快；④**前端代码精简**：去掉冗余拖拽锁档状态变量与重复样式计算。单元测试 **11/11** 通过。
DeepSeek Harness（DSH）会话级上下文窗口调节插件：在输入框底栏提供 **`300K` / `600K` / `1M`** 三档手动窗口。**v0.2.15 起彻底移除 Auto**，只保留手动档，避免自动换档打穿提示词前缀缓存。

- **只影响当前会话**：通过 `AsyncLocalStorage` 在 `prepareCall` 和 `resolveModelInfo`（含压缩摘要子调用）里按会话 ID 临时替换 `contextWindow`，**绝不写入根 `cordis.patch.yml`**，也不改模型列表默认窗口。
- **零运行时依赖、零构建脚本**：纯预构建 ESM（`lib/`），MIT 开源。

## 界面预览（v0.2.26 最新实拍）

以下 **4 张 v0.2.26** 界面图片全部取自本版本在家庭电脑正式 DSH 窗口实拍的全新截图（`dsh-claude-style@0.25.0`），未拿旧版本截图改名充数（旧 `v0.2.22-live-*`、`v0.2.21-live-*`、`v0.2.18-*` 等历史图保留归档不删除，全部收在下方 `<details>` 历史归档区）：

**1. 手动三档实拍对比（300K 左档 / 600K 居中 / 1M 右档弹窗实拍拼图）：**

![v0.2.26 手动三档实拍拼图](./screenshots/v0.2.26-live-three-tiers.png)

**2. 光标说明（系统默认手光标）：**

- 鼠标移到滑块轨道、旋钮或预设按钮上时，显示的是**系统默认手型光标**（CSS `cursor: pointer` / `cursor: pointer !important`，在 Windows 即系统 `IDC_HAND` 链接手光标），插件代码内不再嵌入任何光标图片或自定义热点；
- 外观完全跟随你电脑系统本身设置的鼠标方案与清晰度，原生锐利。

**3. 三档弹窗单独高清实拍（含杠杆位置、点阵条带与“本会话临时窗口”开关）：**

| 手动 300K（左档杠杆） | 手动 600K（居中杠杆） |
| --- | --- |
| ![手动 300K 弹窗](./screenshots/v0.2.26-live-300k.png) | ![手动 600K 弹窗](./screenshots/v0.2.26-live-600k.png) |

**手动 1M（右档杠杆，长上下文拉满）：**

![手动 1M 弹窗](./screenshots/v0.2.26-live-1m.png)

<details>
<summary>历史版本截图归档（v0.2.21 / v0.2.18 及更早版本实拍，仅存档，不代表当前版本）</summary>

以下 v0.2.22 历史实拍图仅作归档（其中 grab-cursor 图展示的内嵌 Phosphor 手光标已在 v0.2.26 移除，当前已改为系统默认手光标），文件保留不删除：

![v0.2.22 手动三档实拍拼图](./screenshots/v0.2.22-live-three-tiers.png)

![v0.2.22 定制手型光标（张开手与握紧手）](./screenshots/v0.2.22-live-grab-cursor.png)

![手动 1M 弹窗](./screenshots/v0.2.22-live-1m.png)


以下 `v0.2.21-live-*` 图片属于 v0.2.21 历史版本（旧粗边手型光标已被 v0.2.22 取代），文件保留归档不删除：

![历史归档：v0.2.21 三档图](./screenshots/v0.2.21-live-three-tiers.png)

![历史归档：v0.2.21 旧粗边抓手图](./screenshots/v0.2.21-live-grab-cursor.png)

![历史归档：v0.2.21 300K](./screenshots/v0.2.21-live-300k.png)

![历史归档：v0.2.21 600K](./screenshots/v0.2.21-live-600k.png)

![历史归档：v0.2.21 1M](./screenshots/v0.2.21-live-1m.png)



以下 `v0.2.18-*` 图片属于历史版本（其中部分与更早版本字节相同，不再作为当前版本预览展示），文件保留归档不删除：

![历史归档：v0.2.18 300K](./screenshots/v0.2.18-300k.png)

![历史归档：v0.2.18 600K](./screenshots/v0.2.18-600k.png)

![历史归档：v0.2.18 1M](./screenshots/v0.2.18-1m.png)

![历史归档：v0.2.18 三档火星](./screenshots/v0.2.18-burst-3gears.png)

</details>

---

## 核心功能

### 1. 三位置磁吸旋钮 + 预设按钮（手动三档）

- 轨道从左到右三个档位：**`300K`（最左）→ `600K` → `1M`（最右）**。
- 支持三种操作方式，手感一致：
  - **悬停弹出（v0.2.10 起）**：鼠标移到按钮上即自动弹出面板；移入面板保持展开，移出按钮和面板约 0.3 秒后自动收起；点击按钮则固定展开（再点一次、按 `Esc` 或点面板外部都会关闭）。从思考强度按钮移过来时，即使对方弹窗还在收起尾巴，本按钮也会持续重试直到立即弹出（v0.2.14 修复）。
  - **拖旋钮（v0.2.21 定稿拖动规则，沿用至 v0.2.26）**：鼠标指向哪一档，滑块就滑向哪一档（同一次按住不松手可在多档间连续左右来回跟随）；旋钮始终只向精确档位坐标吸附，绝不停在两个档位中间。拖动时鼠标为系统默认手光标（CSS `cursor: pointer`），跟 Windows 链接手光标一致。
  - **磁吸滑行手感（55–105ms）**：旋钮滑向目标档位采用凸缓动 `0.62p + 0.38p²` 与自适应时长 `clamp(46 + dist × 0.24, 55, 105)ms`（越接近档位吸附越快），点底部预设按钮同样平滑落档。
  - **点预设按钮**：弹窗下方 `300K` / `600K` / `1M` 三个按钮直接点击切换。
  - **键盘**：聚焦轨道后用 `←` / `→`（或 `↓` / `↑`）逐档移动，`Home` 到 300K，`End` 到 1M。

### 2. 手动窗口与上游超窗

- **手动档位就是当前会话实际发送的上下文窗口**；换档后对当前会话立即生效，重启 DSH 或关闭“本会话临时窗口”开关则回到模型默认窗口。
- **上游报 context length 超窗时绝不偷偷改你的档位**，只在弹窗给出橙色提示，由你手动降到安全档位。
- 所选档位高于模型目录默认窗口时，状态行会提示超窗风险；请手动选不高于默认窗口的档位。
- **Auto 已彻底移除（v0.2.15）**：宿主不再接受 `auto: true` 请求（返回 400）；旧配置里的 `autoByDefault` 一律按 `false` 处理；界面只保留 `300K / 600K / 1M`。

### 3. 工具栏按钮文案规则

- **临时窗口开启**：按钮显示 **`300K` / `600K` / `1M`**，无圆点。
- **关闭“本会话临时窗口”开关**：立即停用本会话临时窗口覆盖、回到模型默认窗口；按钮保留当前数值并置灰；重新打开开关即恢复原来的档位。

### 4. 圆点矩阵与火星动效（不遮挡圆点）

- **指针指向最近档 + 精确落档（v0.2.21 起定稿、v0.2.26 沿用，取代旧版 `MAGNET_SMOOTH` 连续磁吸曲线）**：拖动时由 `dragDetentIndex` 按指针在轨道可用行程中的位置计算指向档位索引，直接滑向该档精确坐标；同一次按压支持跨多档连续往返跟随，每次落点都是精确档位点（绝不停在档位之间）。松手提交最终指向档位并触发杠杆轮廓火星。
- **系统默认手光标（v0.2.26 起）**：轨道 `.dscg-track` 与内部子元素、按住拖拽态统一为 `cursor: pointer !important`（Windows 下即系统 `IDC_HAND` 原生链接手光标），工具栏按钮、预设按钮与开关同样使用 `cursor: pointer`；跟随系统光标方案与 DPI，不内嵌任何光标图片。
- **6 行 × Ø3.1 圆点矩阵（v0.2.15）**：每个点是半径 `1.55px` 的实心圆，行距 `4.0px`、列距 `5.0px`，条带高度不变；未点亮空位透出淡灰底（`rgba(15,23,42,0.08)`），与弹窗背景自然融合。
- **手动 300K / 600K / 1M（全轨均匀概率的滚动点阵带）**：整条轨道、6 行、每个网格的生成概率完全一致；每个网格要么有一颗圆点，要么为空透出淡灰底；旋钮右侧仍为灰色空槽（1M 满轨）。
  - 密度按档位分级：**300K 30%**、**600K 50%**、**1M 70%**；
  - 每档所有圆点固定用该档的深色（300K `#0b986e`、600K `#078eb0`、1M `#0932a5`），移动全程颜色、深浅、透明度都不变（不淡入、不渐隐、不闪烁、不随位置变色）。
  - 像传送带一样**往左滚动**：圆点在右边界进入、以该档恒定速度匀速往左移动、到左边界直接消失；档位越高滚得越快，但三档速度克制、不拉开离谱差距（300K 90px/s、600K 120px/s、1M 150px/s，每档 +30px/s，最快/最慢 1.67 倍）。所有点同速，间距恒定不会重叠。
  - **切档过渡（v0.2.14）**：切换档位时旧点阵带按旧密度/旧种子/旧速度交叉淡出，新带淡入，颜色与流速按 320ms smoothstep 同步缓动，位置连续不跳变；`prefers-reduced-motion` 下瞬时切换。
- **档位落档撞击火星（v0.2.8 恢复，速度拉开、不成等速圈）**：
  - 落档瞬间火星（Ø3.4 圆点）从**杠杆（旋钮本体）轮廓** 360° 等分槽位向外直线四散（g=0 无重力），不从弹窗/轨道外框冒；圆点像素位置不画火星（圆点永远在最前）。
  - **速度绝对不一刀切**：每颗火星的速度由独立乱序槽位在区间里均匀铺开（同档最慢→最快约 4 倍：`300K` 13–52、`600K` 24–92、`1M` 35–130 px/s），寿命 = 距离 ÷ 速度（约 0.2–1.5s 不等）→ 同一时刻有的已经飞远、有的刚离开旋钮，散成一片而不是一个难看的空心等速圈。
  - 溅射距离仍按档位分级：`300K` 10–20px、`600K` 20–36px、`1M` 34–52px；数量 12 / 32 / 64 颗；按档位配色；吸附光环仍只是紧贴旋钮的短脉冲，不会外扩成一个边框。
- 遵循系统 `prefers-reduced-motion`（减少动态效果）：开启后旋钮直接落位，关闭磁吸滑行、果冻回弹与磁吸波纹，并关闭 CSS 过渡、吸附光环与滚动带过渡。

### 6. 和“模型列表默认 400K”冲不冲突？

**不冲突，这是两个不同层次的东西：**

- **模型列表里的 400K** 来自全局根配置 `~/.dsh/cordis.patch.yml` 给模型目录登记的 `contextWindow`（常见 `defaultContextWindow: 400000`）。它决定默认情况下的窗口与压缩基准。
- **Context Gear 的 300K / 600K / 1M** 是**当前会话的临时覆盖值**：只在宿主准备模型请求（`prepareCall`）和解析模型信息（`resolveModelInfo`，含压缩摘要子调用）时，通过 `AsyncLocalStorage` 绑定当前会话 ID 临时替换 `contextWindow`。
- 插件**从不写入**根 `cordis.patch.yml`；关闭“本会话临时窗口”开关、停用/卸载插件或重启 DSH，立即回到模型默认窗口。
- **多会话互相独立**：会话 A 设 600K、会话 B 保持 300K可以同时成立，并发压缩子调用的窗口归因也不会串到别的会话（单测已覆盖并发 ALS 隔离）。
- **新会话草稿继承**：在“新会话”草稿页（还没发第一条消息）调好档位，首条消息发出并创建正式会话后会自动继承这套档位；下一张新草稿回到默认配置。
- 三档按十进制计算：`300K = 300,000`，`600K = 600,000`，`1M = 1,000,000`。

> 注意上游真实硬上限：模型目录写 `400K` 不一定是上游真实上限（有些模型接口实测支持更长上下文，也有接口严格卡在目录值）。手动选 600K / 1M 超过上游真实硬上限时 API 会报 context 错误，这是上游限制而不是按钮坏了；浮层对此有橙色提示，请手动选不高于模型默认窗口的档位。

---

## 与其他插件的适配与共存

以下适配机制在 **DSH `0.4.0-rc.2`** 隔离环境与正式桌面环境验证（v0.2.15 未改动这套共存与互斥机制）：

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
dsh plugin --profile desktop add https://github.com/xubbllanan-lab/dsh-context-gear/releases/download/v0.2.26/dsh-context-gear-0.2.26.tgz
```

也可以先把上面的 `.tgz` 下载到本地固定目录，再执行 `dsh plugin --profile desktop add <本地.tgz路径>`。

### 方式二：从 GitHub 源码安装

```bash
dsh plugin --profile desktop add github:xubbllanan-lab/dsh-context-gear
```

> 源码方式由 pnpm 调用本机 `git` 拉取仓库，要求本机已装 `git` 且能直连 `github.com`。如果你的 `gitconfig` 配置了 `insteadOf` 镜像（改写 `github.com` 地址）且镜像 TLS 握手失败，源码安装会报 `ERR_PNPM_GIT_RESOLVE_FAILED`——改用方式一的 `.tgz` 链接安装即可绕开 git 与镜像配置。

### 装完后的最后一步

重启 DSH（桌面版注意：点窗口右上角 `X` 可能只是最小化到系统托盘，需在托盘图标右键退出后再打开）。重启后在输入框底栏思考强度按钮右边就能看到 **`300K` / `600K` / `1M`** 按钮（默认 `300K` 手动档）。

### English quick start (tested on DSH `0.4.0-rc.2`)

Session-scoped context window switcher for DeepSeek Harness with three manual gears (`300K` / `600K` / `1M`). Auto mode has been removed in v0.2.15. Never touches the model catalog's default window or your root `cordis.patch.yml`.

```sh
# Recommended: install prebuilt tarball from GitHub Release (no git or build scripts required)
dsh plugin --profile desktop add https://github.com/xubbllanan-lab/dsh-context-gear/releases/download/v0.2.26/dsh-context-gear-0.2.26.tgz

# Or install from source (requires local git with direct access to github.com):
# dsh plugin --profile desktop add github:xubbllanan-lab/dsh-context-gear
```

Fully quit DSH from the system tray and start it again. A `300K` button appears next to the reasoning-effort button in the composer bar. Uninstall with `dsh plugin --profile desktop remove dsh-context-gear`, then restart.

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
    completionRatio: 0.25    # maxTokens 占当前生效窗口的比例上限（只减不增，范围 0.05–0.6）
    minimumWindow: 128000    # 内部安全预算下限（tokens，范围 32768–262144；兼容保留）
```

## 更新记录

- **v0.2.26（2026-12-31）**：①**光标改为系统默认手光标**：`.dscg-track`、`.dscg-track *` 与 `data-dragging="true"` 全局规则统一改为 `cursor: pointer !important`，工具栏按钮、预设档位按钮与开关恢复原生 `cursor: pointer`，删除全部内嵌手型光标图片变量与 SVG data URI；②**保持精确落点与快速滑行**：指针最近档映射保持“指哪档滑哪档、同次按住连续跨档、绝不停缝隙”，滑行时长 `clampNum(46 + dist * 0.24, 55, 105)`ms、凸缓动 `0.62p + 0.38p²`；③**精简前端交互代码**，移除多余的指针起始坐标状态；④更新测试为系统手光标契约，`tests/manual.test.mjs` **11/11 通过**，重拍 4 张本版真机实拍图。
- **v0.2.23–v0.2.25（2026-12-31，内部迭代版本）**：针对拖动档位跟随、滑行速度与光标样式做了多轮内部试验（曾试验内嵌手型光标与热点调整），最终在 v0.2.26 定稿收敛为**系统默认手光标（无自定义图片）**与快速精确落点滑行。
- **v0.2.22（2026-12-31）**：曾采用细黑描边 Phosphor 手型光标并修复按住时光标图形优先级；拖动三规则自 v0.2.21 定稿沿用至今。**注：内嵌手型光标已在 v0.2.26 被系统默认光标取代。**
- **v0.2.15–v0.2.21**：彻底移除 Auto 上下文模式（仅保留 `300K / 600K / 1M` 手动档，避免打穿提示词前缀缓存）；引入 6 行紧凑圆点矩阵、横向滚动条带、落档撞击杠杆轮廓火星、悬停即弹出与切档 320ms 平滑过渡。

## 开发与测试

```bash
npm test   # 等价于 node --test tests/*.test.mjs
```

`npm test` 只依赖 Node 内置测试运行器，不需要联网装依赖。当前 `v0.2.26` 源码实测 **`tests/manual.test.mjs` 11 项全部通过**，覆盖：

- 档位解析与默认值、手动窗口与有效窗口计算、旧 `autoByDefault` 强制关闭；
- `maxTokens` 输出预算拟合、HTTP 手动换档、`auto:true` 返回 400；
- 多会话 `prepareCall` / `resolveModelInfo` ALS 隔离与上游超窗不改档；
- 卸载精确还原原型属性描述符；前端 6 行圆点契约、指针落点映射与系统默认手光标（`cursor: pointer`、无自定义光标图片）契约。

## v0.2.26 真机实测记录（2026-12-31，家庭电脑 Windows）

- **单元测试**：`node --test tests/manual.test.mjs` **11/11** 通过，包含系统手光标契约断言：不含自定义光标 CSS 变量与内嵌光标图片、无 `cursor: default` 残留、轨道与子元素及拖拽态均为 `cursor: pointer !important`。
- **装机生效**：`v0.2.26` 在本机 desktop profile 运行并重启 DSH 后正常加载；手动切换 300K / 600K / 1M 后状态与显示同步，截图完成后已恢复初始 300K 与弹窗关闭状态。
- **光标计算样式实测**：在正式窗口页面内读取弹窗中 `.dscg-track` 的 `getComputedStyle(el).cursor`，实测返回 **`"pointer"`**（Windows 原生链接手光标）；源码中自定义光标变量与内嵌图片数量均为 **0**。
- **落点精度**：点击 `300K` / `600K` / `1M` 后旋钮分别精确停在左、中、右档位点（`300000` / `600000` / `1000000`），拖动时按指针目标档位落点、绝不停在中间缝隙。
- **图片说明**：当前展示的 4 张 `v0.2.26-live-*` 均为本次在家庭电脑正式 DSH 窗口实时截取的弹窗实拍；系统鼠标指针本身不在屏幕截图内，历史版本的合成手型展示图仅保留在上方历史归档区。

## 致谢

- v0.2.26 起鼠标光标为操作系统原生手光标（CSS `cursor: pointer` 调用系统 `IDC_HAND`），不再内嵌任何第三方光标图片；历史版本曾使用 Phosphor Icons（MIT）手型路径仅作为归档记录。

## License

[MIT](./LICENSE)
