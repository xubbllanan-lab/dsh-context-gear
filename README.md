# Context Gear（`dsh-context-gear`）

**当前版本：v0.2.22**（2026-12-31）——手型光标换新 + 细黑描边，并修复按住拖动握紧手图形：①**Phosphor 圆润手型（MIT 许可）**：弃用旧版手绘折线手，改用 [Phosphor Icons](https://github.com/phosphor-icons/core)（MIT 开源许可）的 `hand-fill`（张开手）与 `hand-grabbing-fill`（握紧拳头）专业曲线手型路径，单 `<path>`、白色填充 `#ffffff`；②**细黑描边（实宽约 1.1px）**：外描边降为 `stroke-width="9"`（32px 下约 `1.125px`），去掉旧版 `2.2px` 粗外框和 `1.5px` 粗内指缝线，掌心干净清晰，热点为掌心 `(16, 14)`；③**修复按住拖动仍是张开手的图形错误**：v0.2.21 的 `.dscg-track[data-dragging="true"]` 三条 `grabbing` CSS 规则里误填了张开手的 SVG path（`M216,64v90.93...`），导致按住拖动时光标图形没有变成握拳手；v0.2.22 已把这三条规则全部改为真正的握拳手 path（`M216,104v48...`），**悬停张开手、按住拖动切实切为握拳手、松手恢复张开手**。拖动三规则（指哪档滑哪档、绝不停缝隙、同次按住连续跨档跟随）保持不变。
DeepSeek Harness（DSH）会话级上下文窗口调节插件：在输入框底栏提供 **`300K` / `600K` / `1M`** 三档手动窗口。**v0.2.15 起彻底移除 Auto**，只保留手动档，避免自动换档打穿提示词前缀缓存。

- **只影响当前会话**：通过 `AsyncLocalStorage` 在 `prepareCall` 和 `resolveModelInfo`（含压缩摘要子调用）里按会话 ID 临时替换 `contextWindow`，**绝不写入根 `cordis.patch.yml`**，也不改模型列表默认窗口。
- **零运行时依赖、零构建脚本**：纯预构建 ESM（`lib/`），MIT 开源。

## 界面预览（v0.2.22 最新实拍）

以下 **v0.2.22** 界面图片全部取自本次更新后在家庭电脑正式 DSH 窗口实拍的全新截图（模型 `kimi-k3.2-flash`，`dsh-claude-style@0.25.0`），未拿旧版本截图复制充数（旧 `v0.2.21-live-*`、`v0.2.18-*` 等历史图已移入下方历史归档保留，文件不删除）：

**1. 手动三档实拍对比（300K 左档 / 600K 居中 / 1M 右档弹窗实拍拼图）：**

![v0.2.22 手动三档实拍拼图](./screenshots/v0.2.22-live-three-tiers.png)

**2. 定制手型光标展示（直接取插件内嵌的同一份 SVG 手型路径渲染：左为悬停张开手 grab、右为按住拖动握紧手 grabbing；每侧同时展示 32px 原尺寸置于滑块轨道色背景的效果与矢量放大细节）：**

![v0.2.22 定制手型光标（张开手与握紧手）](./screenshots/v0.2.22-live-grab-cursor.png)

- 光标为内嵌 SVG data URI（`32×32`，`viewBox="0 0 256 256"`），手型路径来自 Phosphor Icons（MIT），单 `<path>` 无内部杂线；
- 白色手掌填充 `#ffffff`、细黑描边 `stroke-width="9"`（32px 实宽约 `1.125px`），圆角连接/线帽，热点 `(16, 14)` 位于掌心；
- 悬停为张开手（`grab` 回退），按住拖动时 `data-dragging="true"` 触发握拳手规则（真正的握拳 path + `grabbing` 回退），松手恢复张开手。

**3. 三档弹窗单独高清实拍（2 倍裁剪，含档位高亮与“本会话临时窗口”开关）：**

| 手动 300K（左档杠杆） | 手动 600K（居中杠杆） |
| --- | --- |
| ![手动 300K 弹窗](./screenshots/v0.2.22-live-300k.png) | ![手动 600K 弹窗](./screenshots/v0.2.22-live-600k.png) |

**手动 1M（右档杠杆，长上下文拉满）：**

![手动 1M 弹窗](./screenshots/v0.2.22-live-1m.png)

<details>
<summary>历史版本截图归档（v0.2.21 / v0.2.18 及更早版本实拍，仅存档，不代表当前版本）</summary>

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
  - **拖旋钮（v0.2.21 定稿拖动规则，沿用至 v0.2.22）**：鼠标指向哪一档，滑块就滑向哪一档（同一次按住不松手可在多档间连续左右来回跟随）；旋钮始终只向精确档位坐标吸附，绝不停在两个档位中间（即使指针停在两档正中间，也会落到中点右侧/对应最近档位点，不会悬停缝隙）。拖动轨道时鼠标为**细黑边张开抓手**，按住变为**握紧拳头手**（v0.2.22 已修复握拳图形与路径）。
  - **磁吸滑行手感（v0.2.6 起）**：旋钮滑向目标档位时**越远离档位越慢、越接近档位越快**（前段慢起步、临近档位加速吸附落位），且整体更快——相邻档约 `177ms`、跨全轨约 `252ms`（此前为 `279ms` / `385ms`）。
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

- **指针指向最近档 + 精确落档（v0.2.21 起定稿、v0.2.22 沿用，取代旧版 `MAGNET_SMOOTH` 连续磁吸曲线）**：拖动时由 `dragDetentIndex` 按指针在轨道可用行程中的位置计算指向档位索引，直接滑向该档精确坐标；同一次按压支持跨多档连续往返跟随，每次落点都是精确档位点（绝不停在档位之间）。松手提交最终指向档位并触发杠杆轮廓火星。
- **细黑描边 Phosphor 手型光标（v0.2.22）**：轨道 `.dscg-track` 与内部子元素使用内嵌 `32×32` SVG 张开手光标（`16 14, grab`，Phosphor `hand-fill` path，白填充 `#ffffff` + 细黑描边 `stroke-width="9"` ≈ 1.125px）；`data-dragging="true"` 时 `.dscg-track[data-dragging="true"]`、`[data-dragging="true"] *` 与 `html:has(...)` 三条规则全部使用真正的握拳手 path（Phosphor `hand-grabbing-fill`）+ `16 14, grabbing`，优先级均高于轨道默认 grab 规则，松手即恢复张开手。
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
dsh plugin --profile desktop add https://github.com/xubbllanan-lab/dsh-context-gear/releases/download/v0.2.22/dsh-context-gear-0.2.22.tgz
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
dsh plugin --profile desktop add https://github.com/xubbllanan-lab/dsh-context-gear/releases/download/v0.2.22/dsh-context-gear-0.2.22.tgz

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

## 开发与测试

```bash
npm test   # 等价于 node --test tests/*.test.mjs
```

`npm test` 只依赖 Node 内置测试运行器，不需要联网装依赖。当前 `v0.2.22` 源码实测 **`tests/manual.test.mjs` 11 项全部通过**，覆盖：

- 档位解析与默认值、手动窗口与有效窗口计算、旧 `autoByDefault` 强制关闭；
- `maxTokens` 输出预算拟合（只减不增并保留余量）；
- HTTP `set` 手动换档、`auto:true` 返回 400 且状态不变、只暴露 3 个手动预设；
- 多会话 `prepareCall` / `resolveModelInfo` ALS 隔离与调用方 `configure` 组合；
- 上游超窗不偷偷改手动档位；
- 卸载精确还原原型属性描述符并注销 HTTP 路由；
- 前端源码契约：6 行圆点、点半径 1.55、行距 4.0、无 Auto 控件，以及指针指向档位落点映射与 Phosphor 细黑描边张开手/握拳手光标契约（含 grabbing 规则必须使用握拳 path 断言）。

## v0.2.22 真机实测记录（2026-12-31，家庭主机 DESKTOP-A50L6OQ Windows）

- **单元测试**：`node --test tests/manual.test.mjs` **11/11 通过**（含 5 处光标规则 `stroke-width="9"` 细黑边、热点 `16 14`、grabbing 三条规则必须使用握拳 path `M216,104v48` 且不得混入张开手 path 的契约断言）。
- **装机生效**：`v0.2.22` 已打包进本机 desktop profile 并重启 DSH 加载，前端 `.dscg-track` 计算样式确认携带 `stroke-width="9"` 与 `16 14` 新热点。
- **光标规则浏览器计算样式（getComputedStyle）实测**：把真实 `.dscg-track` 及内部子元素放入页面运行环境中读取最终计算样式——未按住（`data-dragging` 非 true）时轨道与子元素均为张开手 path（`M216,64v90`，`open=true, sw9=true`）；设置 `data-dragging="true"` 后轨道与子元素 computed cursor **均切实变为握拳手 path**（`M216,104v48`，`fist=true`），松手恢复张开手。v0.2.21 中“grabbing 规则贴错张开手 path 导致按住仍是张开手”的问题已彻底消除。
- **档位切换与精确落点实测**：在正式窗口通过点击弹窗预设按钮切换 `300K / 600K / 1M`，`window.__dshContextGear.getState().gear` 精确返回 `300000 / 600000 / 1000000`，旋钮分别精确吸附在左档、居中、右档档位点（与轨道中心公式 `calc(ratio*100% + 8 - ratio*16px)` 一致），拍完验证图后已恢复初始档位与弹窗关闭状态。
- **说明（如实）**：本次手型光标展示图为插件内嵌同一份 SVG 路径的矢量渲染图（非 Win32 屏幕抓取的鼠标光标截图），滑块界面图为家庭电脑正式 DSH 窗口本次实时截取的弹窗实拍。

## 致谢

- 手型光标路径来自 [Phosphor Icons](https://github.com/phosphor-icons/core)（`hand-fill` / `hand-grabbing-fill`），采用 **MIT License** 授权，内嵌分发符合其许可条款。

## License

[MIT](./LICENSE)