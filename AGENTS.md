# AGENTS.md — 鲸醒面板（JingXing Panel）二次开发指南

本文件面向人类开发者与 AI 编程助手（Antigravity / Claude Code / Codex / Cursor 等），用于快速理解工程结构、通信协议、扩展配方与避坑红线。

---

## 1. 项目概览与架构

- **定位**：面向本地 QQ AI 伙伴生态（`qq-bridge` + `DSH` + `SnowLuma`，可选 `ComfyUI` / `TTS`）的轻量 Windows 桌面控制面板。
- **技术栈**：
  - **桌面宿主**：`.NET 8` (`net8.0-windows`) `WinForms` + `Microsoft.Web.WebView2` 单文件应用（无外部服务端进程，所有探活仅读本地状态文件与 `127.0.0.1` TCP/HTTP）。
  - **前端 UI**：**零构建工具链**（无 npm/vite/webpack），纯原生 `HTML + CSS + JS` 作为 `EmbeddedResource` 内嵌在 exe 中（运行时比对哈希后解包至同级 `ui/`，并在 `<cache>/ui-manifest.json` 记下基线；若检测到手改会自动先备份到 `backups/ui-*/`）。
  - **配置文件**：exe 同级 `config.json`（首次启动若不存在，由 `AutoDetector` 扫描运行进程、环境变量与常用目录后自动生成；保存时合并保留原 JSON 中的未知扩展键，坏文件会备份至 `backups/` 而不覆盖）。

```text
+-------------------------------------------------------------------+
| MainForm (WinForms + WebView2, PerMonitorV2, 无边框原生拖拽/托盘) |
|  ├── 每 3s 调用 Probe.BuildStatus() -> PostWebMessage("status")   |
|  ├── OnWebMessage -> HandleWebMessage()                           |
|  │     ├── 同步操作 -> 直接返回非 null 字符串给前端 result          |
|  │     └── 耗时操作 -> RunWithProgress() 后台跑，自身返回 null     |
|  └── 内嵌 EmbeddedResource ui/* -> 释放至同级 ui/ 并以本地文件加载      |
+-------------------------------------------------------------------+
          ^  PostWebMessageAsJson                   | window.chrome.webview.postMessage
          |  status / config / progress / result    v { action, ... }
+-------------------------------------------------------------------+
| src/ui/ (index.html + md3.css + app.js)                           |
|  ├── 6 页 Bento: dash / schedule / log / theme / settings / about  |
|  ├── 独立堆叠通知列 (#toast-stack + pendingOps 每秒计秒)           |
|  ├── 自适应模块显隐 (effFeatures: comfyui / tts / sleep / backup) |
|  ├── MD3 动态取色 (支持 View Transition 圆形扩散涟漪)              |
|  └── v3 三层 Canvas 动效 (ambient-stage / hero-fx / click-fx)     |
+-------------------------------------------------------------------+
```

---

## 2. 仓库目录与核心符号索引

| 路径 | 职责与核心符号 |
|---|---|
| [global.json](global.json) | 锁定 `.NET 8.0` SDK（配合 `rollForward: latestFeature`） |
| [config.example.json](config.example.json) | 配置模板与默认端口/模块开关示例 |
| [src/JingXingPanel.csproj](src/JingXingPanel.csproj) | 项目文件，`EmbeddedResource` 声明内嵌前端 4 个文件 |
| [src/Config.cs](src/Config.cs) | `AppConfig`（含 `DshDesktopExe`）、`PortConfig`、`FeatureConfig`、`AutoDetector`（环境嗅探）、`ConfigStore`（配置读写） |
| [src/Updater.cs](src/Updater.cs) | `Updater`、`UpdateCheckResult`（GitHub Releases 检查、PE/SHA256 校验与 PowerShell 自替换重启） |
| [src/Program.cs](src/Program.cs) | `Probe`（状态采集与模块自适应判定）、`Actions`（进程启停/DSH 桌面端控制/HTTP 控制）、`Native`（Win32 P/Invoke）、`MainForm`（窗口/托盘/WebView2 IPC）、`Program`（单实例/CLI：`--demo`、`--sniff-test`、`--check-update-test`） |
| [src/ui/index.html](src/ui/index.html) | 页面 DOM 骨架；按钮通过 `data-act="<action>"` 绑定后端动作，含三层 Canvas（`#ambient-stage` / `#hero-fx-canvas` / `#click-fx-canvas`）、停止确认窗 `#stop-modal-backdrop` 与 `#toast-stack` |
| [src/ui/md3.css](src/ui/md3.css) | Material 3 Expressive 样式表（动态调色 CSS 变量、`.m3e-group` 连接按钮组、`.jx-modal`、`.ambient-stage` / `.hero-fx-canvas` / `.click-fx-canvas`、6 主题 Hero 径向底色与 `.toast-pill`） |
| [src/ui/app.js](src/ui/app.js) | 状态渲染 `render(s)`、v3 主题动效与点击特效引擎 `ambientEngine`、`syncServiceNodeUI()`、堆叠通知 `pendingOps` / `OP_META`、日志解析 `renderLogs()` 与设置页表单逻辑 |

---

## 3. Host ↔ WebView2 双向通信协议

### 3.1 前端 → 宿主（`post({ action, ... })`）

在 `MainForm.HandleWebMessage`（[src/Program.cs](src/Program.cs)）分发：

| `action` | 同步/异步 | 说明 |
|---|---|---|
| `refresh` | 同步 | 推送 `windowState`、`config`、`status` |
| `restartAll` / `stopAll` / `restartBridge` | 异步 (`RunWithProgress`) | 启停全部服务（`stopAll` 接收 `{ closeDsh }` 可选一并关闭 DSH 桌面端）或仅热重启桥接 |
| `bridgeStart` / `bridgeStop` / `dshStart` / `dshStop` / `dshRestart` / `slStart` / `slStop` / `slRestart` | 异步 (`RunWithProgress`) | 4 张服务节点卡片右上角开关单独启停与独立重启（含桥接 `restartBridge`） |
| `comfyStart` / `comfyStop` / `comfyRestart` | 异步 (`RunWithProgress`) | 通过桥接 `/api/socialV2/comfy` 启停或重启 ComfyUI，并轮询端口等待就绪 |
| `backup` | 异步 (`RunWithProgress`) | 执行 `cfg.BackupScript`（支持 `.js`/`.mjs`/`.ps1`/可执行文件）并等待完成 |
| `wake` | 同步 HTTP | 调用桥接 `/api/socialV2/wake`，并用 `FormatBridgeJson` 转为中文短句 |
| `getSchedule` | 异步 (`Task.Run`) | 读取 `todos.json`、`activity-log.jsonl`、`sleep-log.jsonl`、`night-rhythm.json`、`rest.json` 与 `social-v2.json` 生成日程视图数据 |
| `log` | 同步读文件 | 读取 `auto-out.log` 或 `bridge.log` 末尾 200 行 |
| `getConfig` / `redetectConfig` / `saveConfig` | 同步 | 环境页读取、重新嗅探、保存 `config.json` 并立即热生效 |
| `browseFolder` / `browseFile` | 同步弹窗 | 打开系统文件/目录选择器并回发 `pickedPath` |
| `openDsh` / `openBridge` / `openSnowluma` / `openFolder` | 同步 | 打开 DSH（`target: "app"` 拉起已配置的 `dshDesktopExe`，否则或 `"web"` 用浏览器打开控制台）、桥接、SnowLuma 或目录 |
| `checkUpdate` / `applyUpdate` / `openReleases` | 异步 / 同步 | 检查 GitHub Releases 新版、下载校验自替换重启、打开 Releases 页面 |
| `min` / `max` / `close` / `dragStart` / `resizeStart` / `theme` / `cycleTheme` / `railWidth` / `jsError` | 同步 | 窗口控制、标题栏暗亮色同步与前端错误日志 |

### 3.2 宿主 → 前端（`PostWebMessageAsJson`）

| `type` | 关键载荷 | 前端处理位置（[src/ui/app.js](src/ui/app.js)） |
|---|---|---|
| `status` | `{ data: <Probe.BuildStatus() JSON> }` | 调用 `render(m.data)` 刷新全部卡片与模块显隐 |
| `schedule` | `{ data: <Probe.BuildSchedule() JSON> }` | 更新「日程」页（周/日/列表视图、迷你月历与待办列表） |
| `config` | `{ data, report, features }` | 更新「环境配置」页表单、探测徽章与 pack 候选 |
| `pickedPath` | `{ field, path }` | 填回对应的 `#cfg-<field>` 输入框 |
| `hostAccent` | `{ systemAccent }` | 同步 Windows 系统强调色 |
| `windowState` | `{ maximized }` | 切换最大化按钮图标 |
| `visibility` | `{ hidden }` | 托盘隐藏/最小化时置位 `hostHidden` 并冻结前端动效 |
| `appVersion` / `updateInfo` / `updateProgress` / `updateError` | `{ version }` / `{ data, silent }` / `{ text, pct }` | 内置更新当前版本、检查结果、下载进度与错误提示 |
| `progress` | `{ action, text, pct }` | 异步动作进行中上报（前端当前由 `pendingOps` 自动维持秒数胶囊，若未标记 pending 会自动补标） |
| `result` | `{ action, text }` | 对 `pendingOps` 中的动作调用 `finishOpPending(action, text)` 收起对应胶囊；其余动作弹出 `toast` |

---

## 4. 高频二次开发配方

### 配方 A：新增一个状态指标或仪表盘卡片
1. 在 `src/Program.cs` 的 `Probe.BuildStatus()` 读取对应文件或探测端口，把字段挂到返回的 `JsonObject o` 上。
2. 如需支持「有则显示、无则隐藏」，在 `src/Config.cs` 的 `FeatureConfig` 和 `Probe.ResolveFeatureFlags()` 注册开关，并在 `app.js` 的 `applyFeatureVisibility()` 控制节点显隐。
3. 在 `src/ui/index.html` 的 `#page-dash > .bento` 中按 12 栏栅格（`col-3` / `col-4` / `col-6` / `col-12`）添加 `<article class="card ...">`。
4. 在 `src/ui/app.js` 的 `render(s)` 更新对应 DOM，同时在 `DEMO_STATUS` 补充演示数据，确保 `--demo` 模式正常预览。

### 配方 B：新增一个需要等待的异步按钮（带「xx中…」与独立秒数通知）
1. 在 `src/Program.cs` 的 `Actions` 新增静态方法 `MyTaskWithProgress(Action<string, int> report)`，完成后返回简短中文结论。
2. 在 `MainForm.HandleWebMessage` 的 `switch` 加 `"myAction" => RunWithProgress(action, Actions.MyTaskWithProgress)`。
3. 在 `src/ui/index.html` 按钮上添加 `data-act="myAction"`（建议同时写 `data-idle-label`、`data-loading-label` 和 `<span class="btn-lbl">`）。
4. 在 `src/ui/app.js` 的 `OP_META` 注册元数据，并在 `DEMO` 分支补上演示模拟：
   ```js
   myAction: { idle: '开始任务', loading: '处理中…', toastTitle: '正在处理任务', hero: false }
   ```
   前端会自动获得：**按钮防重入锁定 + 旋转图标 + 独立底部堆叠计时胶囊 + 完成后自动淡出**。

### 配方 C：新增配置项并暴露到「环境」页
1. 在 `src/Config.cs` 的 `AppConfig` 增加属性，并在 `config.example.json` 补充默认值。
2. 如可自动嗅探，在 `AutoDetector.TryDetect(...)` 填充探测值与 `DetectReport` 来源描述。
3. 在 `src/ui/index.html` 的 `#page-settings` 添加 `<input id="cfg-<field>">`，在 `src/ui/app.js` 的 `renderConfig()` 与 `collectConfigPayload()` 读写该字段。

### 配方 D：改品牌名 / 主题默认值
- **运行时直接改**：修改 `config.json` 的 `appName` 与 `companionName`，或在「外观」页切换色板/自定义主题色。
- **改默认源码**：改 `src/Config.cs` 默认值与 `src/ui/index.html` 文案；Win32 无边框拖拽区和 12 瓣花瓣波形都在 `src/ui/app.js` 顶部参数区。

### 配方 E：自定义 / 新增主题氛围动效与点击特效（v3 Canvas 引擎）
v3 引擎使用三层轻量化 `<canvas>`（全在 `src/ui/app.js` 的 `ambientEngine` IIFE 与 `src/ui/md3.css` 管理）：
- `#ambient-stage`（`.workspace` 内 `z-index: 0`）：全工作区氛围背景
- `#hero-fx-canvas`（`#hero-card` 内 `z-index: 1`）：Hero 卡片前景层
- `#click-fx-canvas`（`position: fixed; z-index: 200; pointer-events: none`）：全屏顶层点击特效层

**扩展与修改位置：**
1. **色卡 → 场景映射**：修改 `AMBIENT_PRESET_SCENE`、`AMBIENT_SCENE_META` 与 `resolveAmbientScene(choice, hex)`（自定义色与系统色按 HSL 色相分段自动匹配场景）；若新增场景，同步在 `src/ui/md3.css` 添加 `body:not(.ambient-off)[data-ambient-scene="<name>"] .card.hero` 的径向背景。
2. **手调双套色板**：在 `SCENES.<name>` 定义锚点色相 `anchor` 及 `dark` / `light` 两套五色 HSL（`a/b/c/s/w`）。当用户选自定义色时，`buildPalette()` 会按色相差在 `±26°` 内整体旋转，保证配色和谐不发灰。
3. **离屏精灵贴图池**：发光粒子与形状统一通过 `sprite(kind, rgb, rgb2)` 离屏缓存生成（现有 `core`、`glow`、`haze`、`bokeh`、`strip`、`petal`、`leaf`、`flare`），在 `draw()` 中直接用 `blit()` / `blitE()` / `ctx.drawImage()` 绘制。
4. **氛围与前景场景**：在 `IMPL.<name>` 实现 `init(hero)`、`onWake(st, w, h, hero)` 与 `draw(ctx, st, w, h, f)`（`f` 含 `t/dt/hero/ax/ay/px/py/pin/e/r/w/L/A/m`；粒子对象含数值字段 `z` 时会被 `sortByDepth()` 自动按景深排序，`e` 为切主题爆发及 Hero 悬停能量，`r` 为运行过渡强度，`w` 为唤醒脉冲）。
5. **点击特效**：在 `makeClickBurst(sc, x, y, p, L)` 初始化粒子，在 `drawClickBursts(ctx, w, h, dt)` 按 `b.scene` 分支绘制；由全局 `pointerdown` 与 `#swatch-grid .swatch-card[data-seed]` 的 `click`（延时 `45ms` 等新色板生效后）调用 `ambientEngine.burstAt(x, y)`，点击进行中帧率自动升至 `~60fps`，结束即清屏回落。
6. **运行 / 休眠状态差异化演出**：`ambientEngine` 已内置 `runLevel`（向 `heroRunning ? 1 : 0` 指数平滑收敛，`rRate` 启动 `2.2` / 停止 `1.4`，由 `setRunning(running, immediate)` 同步）、`wakeSurge`（停→启切换时置 `1` 并触发 `onWake()`）以及粒子配额渐隐辅助 `slotVis(idx, total, minCnt, r)`，同时在 `loop()` 按 `tempo = lerp(0.32, 1.0, runLevel) * (asleep ? 0.55 : 1)` 调节全场景时间倍率（休眠进一步放缓至 `0.55`），使每套主题在「停止静息 / 唤醒冲击 / 运行 / 小睡」下呈现不同层次的景别密度与速度。
7. **自定义 5 层主题专属 Hero 启停按钮**：`src/ui/index.html` 的 `#hero-toggle` 采用分层 SVG 结构——底层光晕 `.hero-fab-glow`、外圈动态配饰 `#hero-fab-ring-svg`（`.hero-fab-ring`）、剪裁底座 `#hero-fab-svg`（含 `#hero-fab-defs` 主题渐变、`#hero-fab-clip`、`#hero-fab-path` 主体轮廓、被剪裁的 `#hero-fab-art` 主题纹样及 `#hero-fab-rim` 高光边）与顶层图标 `#hero-glyph-play` / `#hero-glyph-pause`。扩改主题按钮时，只需同步调整 `src/ui/app.js` 的 `fabShapePath()`、`buildThemeFabDefs()`、`buildThemeFabArt()`、`buildThemeRingSvg()`、`buildThemeGlyphs()`（由 `syncFabTheme()` 与 `morphFabRatio()` 统一调用 `setFabPathD()` 驱动），并在 `src/ui/md3.css` 的 `body[data-ambient-scene="<name>"] .hero-toggle.stop ...` 中只使用 GPU 合成动画属性（`transform` / `opacity`）。

---

## 5. 实战避坑红线（改动前必读）

1. **严禁对常驻子进程使用 `RedirectStandardOutput = true` / `RedirectStandardError = true`**
   - **原因**：子进程（如 `qq-bridge`、`SnowLuma`）的 stdout/stderr 一旦绑定在面板进程创建的管道上，**只要面板重启或关闭导致管道关闭**，子进程下一次 `console.log()` 就会直接抛 `Error: EPIPE: broken pipe` 崩溃退出。
   - **正确做法**：像 `Actions.RestartBridge` / `Actions.RestartSnowluma` 一样，通过 `cmd.exe /d /s /c "\"{nodeExe}\" ... >> auto-out.log 2>> auto-err.log"` 直接追加到文件，与面板生命周期彻底解耦。
2. **所有 WinForms / WebView2 跨线程 UI 操作必须经过 `BeginInvoke` + `IsDisposed` 检查**
   - `Task.Run` 后台线程里绝不要直接调 `_web.CoreWebView2.PostWebMessageAsJson(...)`，统一复用 `BeginInvoke` 调度到 UI 线程。
3. **`RunWithProgress` 必须返回 `null`（且 `HandleWebMessage` 仅在 `result != null` 时发同步结果）**
   - 否则点击瞬间会发一条空 `result` 回前端，立刻把刚切换好的「启动中…」按钮和计时胶囊提前重置掉。
4. **不要把桥接原始 JSON 吐给用户**
   - 调用桥接 HTTP 接口（如 `/api/socialV2/wake`、`/api/socialV2/comfy`）后，后端用 `Actions.FormatBridgeJson`、前端用 `formatActionText()` 兜底转成中文短句；仅以底部胶囊 toast 展示，不要往卡片下方塞原始响应体。
5. **WebView2 UI 资源注意双端同步与安全释放**
   - `src/ui/*` 修改后必须同步编译进 exe 的 `EmbeddedResource`；`ExtractUi` 在运行时释放至同级 `ui/`，并通过 `<cache>/ui-manifest.json` 比对哈希，检测到手改过的界面文件会先备份至 `backups/`。
6. **严禁提交本机隐私数据**
   - 公开仓库内绝不能出现真实路径、QQ 号、群号、密钥/Token 或运行态 `config.json` / `cache/` / `dist/`；`config.example.json` 必须保持全脱敏示例值。
7. **严禁将 `IsNonClientRegionSupportEnabled = true` 与连续 CSS 动画混用**
   - 开启后 WebView2 会在每次动画重绘（高刷屏可达 144Hz）高频触发 Win32 非客户区命中区域重算，导致宿主 C# 进程内核态 CPU 暴涨。无边框标题栏拖拽必须关闭该选项并走 `DragStart` -> `Native.ReleaseCapture()` + `WM_NCLBUTTONDOWN`；常驻环境动效只允许使用 GPU 合成属性（`transform` / `opacity`），禁用 `box-shadow` / `stroke-dashoffset` / `filter: blur()` 动画。
8. **Canvas 动效性能、明暗混色与零帧门控红线**
   - 发光粒子必须复用 `sprite()` 离屏缓存，**严禁在 `draw()` 逐帧逐粒子循环内 `createRadialGradient()`**；
   - 暗色模式可用 `f.A`（`'lighter'`）叠亮光晕，浅色模式必须用 `'source-over'` 防止泛白失真；
   - 一切 Canvas 渲染必须受 `shouldRun()` 门控：托盘隐藏（`hostHidden`）、页面不可见（`document.hidden`）、关闭「环境生命动效」（`ambientMotion === false`）或开启系统减弱动画（`prefers-reduced-motion: reduce`）时必须调用 `clearAll()` 清屏并停止 `requestAnimationFrame`（做到真 0 帧待机）；
   - `let hostHidden = false;` 必须声明在 `ambientEngine` 与 `applyMaterialPalette()` 首次调用之前，避免触发 Temporal Dead Zone (`ReferenceError`)。
9. **更新节点端口标签时禁止覆写 `.node-sub` 整行 `innerHTML`**
   - `#node-bridge` / `#node-dsh` / `#node-sl` 的 `.node-sub` 内嵌套了状态圆点、状态文本以及 `#dsh-mode-pill`（M3E 切换按钮组）；`updatePortLabels()` 只更新 `#port-bridge-num` / `#port-dsh-num` / `#port-sl-num` 的 `textContent`，切勿覆盖整行 HTML 导致开关或圆点丢失。

---

## 6. 源码定制用户跟进上游合并 SOP

1. 在改动源码前先检查现有 `config.json` 与外观设置是否就能满足需求。必须改代码时，独立功能尽量放在自定义新文件中，核心文件（`Program.cs`、`app.js`）只留最少调用点。
2. 普通 `dotnet publish` 会默认带 `Custom` 构建标记（禁用「立即更新并重启」，仅提示上游有新版）。如需合并上游官方更新，请在干净的定制分支上创建集成分支：
   ```powershell
   git status --short
   git switch -c integrate/v1.6.0 custom
   git fetch --no-tags upstream refs/tags/v1.6.0
   git merge --no-ff --no-commit FETCH_HEAD
   ```
3. 逐项处理冲突后重新 `dotnet publish` 到新目录测试，确认官网新功能与定制行为均通过后再提交合并。

---

## 7. 编译、测试与发布检查清单

```powershell
# 1. 前端 JS 语法检查
node --check src\ui\app.js

# 2. 本地定制编译（默认 Custom 标记，禁止面板在线覆盖）
dotnet publish src\JingXingPanel.csproj -c Release -r win-x64 -p:SelfContained=false `
  -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -o dist

# 官方维护者发版时追加官方构建身份标记：
#   -p:JingXingBuildFlavor=Official

# 3. 命令行自测嗅探逻辑与更新检查（不弹窗、只读安全）
.\dist\JingXingPanel.exe --sniff-test
.\dist\JingXingPanel.exe --check-update-test
.\dist\JingXingPanel.exe --schedule-test

# 4. 纯前端演示模式（不读写配置、不触碰真实服务）
.\dist\JingXingPanel.exe --demo
```

- 正常框架依赖单文件产物大小应在 **`3.4 ~ 4.0 MB`** 左右；如果变成 `~135 MB`，说明 `-p:SelfContained=false` 没生效；如果运行时报 `Unable to load DLL 'WebView2Loader.dll'`，说明漏了 `-p:IncludeNativeLibrariesForSelfExtract=true`。
- 提交前务必检查 `git status`（确保没有误加 `bin/`、`obj/`、`dist/`、`cache/`、`config.json`）并用正则扫描是否泄露 QQ 号或本机用户路径。
