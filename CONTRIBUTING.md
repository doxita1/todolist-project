# 参与日清开发

## 准备环境

使用 Node.js 24 和 pnpm 11.28.5，在仓库根目录运行 `pnpm install --frozen-lockfile`。Playwright 移动用例需要 Chromium，首次运行前执行 `pnpm exec playwright install chromium`。Windows 桌面打包和生产冒烟需要 Windows 图形桌面。编译 Android APK 需要 JDK 21 和 Android SDK 36。

## 代码放在哪里

| 目录 | 职责 |
| --- | --- |
| [src/shared/](src/shared/) | 双端共享的数据模型、日期与估时解析、命令、复盘统计、备份校验与合并。改数据结构时，一并检查旧备份的读取和合并。 |
| [src/main/](src/main/) | Electron 主进程、preload、IPC 和原子文件存储，管理窗口、托盘、快捷键与原生通知。 |
| [src/renderer/](src/renderer/) | 共享 React 界面、主题和交互。平台接口在 [platform/](src/renderer/platform/)，供桌面、原生 Android 和浏览器使用。 |
| [android/](android/) | Capacitor Android 工程、原生存储桥接和系统集成。修改共享 UI 后，通过同步命令复制生产资源。 |

## 本地开发与验证

`pnpm dev` 启动桌面开发窗口。用 `pnpm exec vite` 可预览网页，`/?platform=android` 固定为手机布局。`pnpm build:main` 和 `pnpm build:renderer` 可分别构建两侧。如修改应用图标，运行 `node scripts/icons.mjs` 重新生成各平台尺寸。

仓库的完整验证顺序如下。E2E 使用已构建的页面，Windows 冒烟需要同一版本的两种 EXE。

```sh
pnpm typecheck
pnpm test:unit
pnpm build
pnpm android:sync
pnpm test:e2e
pnpm build:win
pnpm test:win
```

定位问题时可单跑 `pnpm test:e2e:desktop` 或 `pnpm test:e2e:mobile`。桌面用例通过 Electron 启动，手机用例使用 390 × 844 触屏 Chromium。原生行为有变化时，请在 PR 中说明真机或模拟器的系统版本与实测结果。CI 的 Linux、Windows 与 Android 构建步骤见[构建工作流](.github/workflows/ci-build.yml)。

## 提交 PR

- 说明原先的行为、这次的变化和复现或验收步骤。有对应 issue 时附上编号。
- 行为修复可在 [tests/unit/](tests/unit/) 或 [tests/e2e/](tests/e2e/) 增补能覆盖该问题的用例。涉及存储或同步时，使用脱敏样例验证旧数据。
- 列出实际运行的命令和结果，注明尚待 CI 或设备验证的项目。界面改动附上受影响主题、桌面或手机尺寸的对比图。
- 面向用户的变化同步更新 [README](README.md) 或[更新日志](CHANGELOG.md)。提交源码和必要资源，构建输出保留在本地或 CI 制品中。
