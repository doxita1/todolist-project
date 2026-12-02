# 日清 · DayClear

**日清 DayClear — 极简、纯本地、桌面端与安卓同源的每日待办与复盘工具**

[![构建与验证](https://github.com/doxita1/todolist-project/actions/workflows/ci-build.yml/badge.svg)](https://github.com/doxita1/todolist-project/actions/workflows/ci-build.yml)
[![License MIT](https://img.shields.io/badge/license-MIT-31775b)](LICENSE)
![Windows · Android · PWA](https://img.shields.io/badge/platform-Windows%20%7C%20Android%20%7C%20PWA-246e77)

早上写下「明天 准备周会 #工作 !」，日清会预览日期、标签和重要标记。晚上打开每日总结，把未完成的事顺延，写下明天先做什么。清单和复盘保存在设备上，出门前可以用一份 JSON 把进度带到手机。

## 看看日清

| Warm Paper Light · 暖纸 | Deep Slate Dark · 深岩 | Miku 二次元 |
|:---:|:---:|:---:|
| [![暖纸主题的今天清单](docs/screenshots/desktop-light.png)](docs/screenshots/desktop-light.png) | [![深色主题的今天清单](docs/screenshots/desktop-dark.png)](docs/screenshots/desktop-dark.png) | [![Miku 主题的任务与子步骤](docs/screenshots/desktop-miku.png)](docs/screenshots/desktop-miku.png) |

| 桌面 · 每日总结 | 桌面 · 近 28 天洞察 | 桌面 · 单任务专注 |
|:---:|:---:|:---:|
| [![复盘、未完成项与次日重点](docs/screenshots/desktop-summary.png)](docs/screenshots/desktop-summary.png) | [![完成热力图与常用标签](docs/screenshots/desktop-insights.png)](docs/screenshots/desktop-insights.png) | [![带环形计时器的专注窗口](docs/screenshots/desktop-focus.png)](docs/screenshots/desktop-focus.png) |

| Android · 今天 | Android · 每日总结 | Android · 洞察 |
|:---:|:---:|:---:|
| [![Miku 手机清单](docs/screenshots/android-miku.png)](docs/screenshots/android-miku.png) | [![手机每日复盘面板](docs/screenshots/android-summary.png)](docs/screenshots/android-summary.png) | [![手机历史页热力图](docs/screenshots/android-insights.png)](docs/screenshots/android-insights.png) |

## 从记录到复盘

| 场景 | 操作 |
| --- | --- |
| 记下一件事 | 在「今天」或待定池输入标题，用 `#标签` 归类、`!` 标记重要，展开后可编辑子步骤与备注。支持「明天」「周五」「12-10」等中文日期输入，点掉日期预览即可保留原文。 |
| 安排这一周 | 展开七日周览查看每天的待办量，在桌面拖动任务跨日改期。清单可切换重要优先，多选后一次完成、顺延、移入待定池或删除，误删可整批撤销。 |
| 建立固定节奏 | 模板支持每天、工作日、周末与自选星期。命中当天的模板生成一次，可在设置里立即应用。 |
| 专心做一件事 | Focus Spotlight 把标题、步骤和环形计时器放在一起。选择 15、25、45 分钟倒计时或正计时，完成后回到清单。 |
| 收尾与回顾 | 总结里逐项处理未完成任务，记录反思与次日重点，并复制或导出 Markdown。历史页提供每周摘要、28 天完成热力图、连续日清天数和标签统计，点击日期可回看清单。 |
| 找任务与执行命令 | `Ctrl+K` 打开命令面板，搜索任务和复盘。输入 `>` 查找动作，例如切换主题、打开待定池或导出备份。 |
| 在两台设备间接续 | 从「设置 → 数据备份」导出 JSON，传到另一台设备后选「智能合并导入（跨端同步）」。两端新增项都会保留，同一任务按修改时间取较新版本，本机偏好继续生效。需要用整份备份还原时，选择「完全覆盖恢复」。 |
| 桌面随手记 | 切换紧凑便签模式、置顶窗口或收至托盘。使用全局快记快捷键，无需先切回主窗口。 |
| 手机单手整理 | 右滑切换完成状态，左滑把当天任务顺延或把待定项排入今天。原生 Android 提供触感反馈、系统返回与分享。 |

## 双端架构与存储

Windows 的 Electron 和 Android 的 Capacitor 共用同一套 React UI，以及完整的 `src/shared/` 领域逻辑。浏览器 PWA 也运行这套渲染器。

| 代码入口 | 职责 |
| --- | --- |
| `src/shared/` | 日期解析、待办命令、重复排期、复盘统计、备份校验与合并规则。 |
| `src/renderer/` | 今天、待定池、历史与设置。通过平台接口读写数据，同一主题状态驱动 UI 和浏览器主题色。 |
| `src/main/` | Electron 主进程和 preload 桥接窗口、托盘、快捷键与文件操作。用户数据目录保存 `data.json` 和上一版 `data.json.bak`。 |
| `src/renderer/platform/`、`android/` | Android 使用私有文件 `dayclear-data.json` 和备份，通过临时文件与原生重命名提交。浏览器使用 localStorage，生产版通过 service worker 缓存离线启动所需的页面、代码和图标。 |

## 快速开始

本地验证使用 Node.js 24 和仓库固定的 pnpm 11.28.5。在项目根目录执行

```sh
pnpm install --frozen-lockfile
pnpm dev
```

运行 `pnpm exec vite` 可在浏览器预览；访问 `/?platform=android` 可固定手机布局，默认在宽度小于 768 px 时切换。体验离线 PWA 时先运行 `pnpm build` 和 `pnpm exec vite preview`，用浏览器打开本机预览地址。首次在线加载并缓存完成后即可断网重开。部署到其他设备时，用 HTTPS 提供整个 `dist/` 目录。

### 开发与验证脚本

| 命令 | 用途 |
| --- | --- |
| `node scripts/icons.mjs` | 重建 Windows 六尺寸 ICO、窗口和托盘 PNG、PWA 图标与 Android 启动图标。 |
| `pnpm typecheck`、`pnpm test:unit` | 检查 TypeScript 类型，运行领域、存储与平台单元测试。 |
| `pnpm build:main`、`pnpm build:renderer` | 分别构建 Electron 主进程与 preload、共享 UI 与离线资源。 |
| `pnpm build` | 同时生成 `dist-electron/` 和 `dist/`。 |
| `pnpm test:e2e` | 完成构建后运行全部 Playwright 用例。首次运行前执行 `pnpm exec playwright install chromium`。 |
| `pnpm test:e2e:desktop`、`pnpm test:e2e:mobile` | 分别验证 Electron 或移动 Chromium。手机端布局与离线重开在浏览器中验证，原生分享、系统栏与振动可在 Android 真机体验。 |
| `pnpm build:win`、`pnpm test:win` | 生成 Windows 便携版与解包目录，再启动解包目录中的生产 EXE 检查持久化。 |
| `pnpm android:sync` | 构建共享 UI，将资源和 Capacitor 插件同步到 Android 工程。 |

### 构建 Windows EXE

在 Windows 的项目根目录执行：

```powershell
pnpm build:win
pnpm test:win
```

`release/` 顶层的便携版 EXE 可单文件分发。要直接运行解包版，请保留整个 `release/win-unpacked/`，启动其中的 `日清.exe`。冒烟测试使用临时数据目录，检查「今天」页面、解包后的原生图标、任务写盘、重新启动和进程退出。

### 构建 Android APK

安装 JDK 21 和 Android SDK 36，在仓库根目录同步资源。可用 Android Studio 打开 `android/`，也可在 Windows 执行：

```powershell
pnpm android:sync
cd android
.\gradlew.bat assembleDebug
```

macOS 或 Linux 在 `android/` 中执行 `./gradlew assembleDebug`。调试 APK 位于 `android/app/build/outputs/apk/debug/app-debug.apk`。修改 UI 或插件后，再次同步并构建。在 GitHub Actions 的构建记录中也可下载 Windows 便携版和 Android 调试 APK。

## 桌面快捷键

| 快捷键 | 操作 |
| --- | --- |
| `Ctrl+Shift+Space` | 系统全局快记浮窗，可在设置中修改。 |
| `Ctrl+N` 或 `/` | 聚焦当前清单的输入框。 |
| `Ctrl+K` 或 `Ctrl+F`；`>` | 打开搜索与命令面板；直接进入动作搜索。 |
| `Ctrl+E`；`Alt+←` / `Alt+→` | 打开每日总结；查看前一天或后一天。 |
| `J` / `K` 或 `↓` / `↑` | 在任务列表中向下或向上选择。 |
| `Space` 或 `X`；`S` | 切换完成状态；切换重要标记。 |
| `E` 或 `Enter`；`D`；`F` | 编辑当前任务；展开步骤和备注；进入单任务专注。 |
| `T`；`I` | 把当天任务顺延或把待定项排入今天；移入待定池。 |
| `Delete` 或 `Backspace` | 删除所选任务，可在提示条撤销。 |
| `Esc`；`?` | 清除选择或关闭面板；查看快捷键速查表。 |

查看[更新日志](CHANGELOG.md)与 [MIT 许可证](LICENSE)。
