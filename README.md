# 日清 · DayClear

日清是一份留在设备上的每日清单。写下「明天 校对手记 ~30m #写作」，任务就排到明天，预留半小时。晚上打开每日总结，把写了一半的事顺延，给明早的自己留一句话。

Windows 桌面版、Android 版和离线 PWA 共用同一套清单与复盘。换设备时，可在「设置 → 账号同步」连接自己的同步服务，也可在「数据备份」使用离线同步码或 JSON 备份。

## 看看日清

### 桌面

| 暖纸浅色 | 深岩暗色 |
| :---: | :---: |
| [![暖纸上的今天清单与便签](docs/screenshots/desktop-light.png)](docs/screenshots/desktop-light.png) | [![同一份今天清单的深岩配色](docs/screenshots/desktop-dark.png)](docs/screenshots/desktop-dark.png) |

| Miku 二次元 | Miku 夜场 |
| :---: | :---: |
| [![Miku 今天页的月历、便签与剩余工时](docs/screenshots/desktop-miku.png)](docs/screenshots/desktop-miku.png) | [![夜场配色的清单、手记与已完成任务](docs/screenshots/desktop-miku-night.png)](docs/screenshots/desktop-miku-night.png) |

| 近期日程 | 右键菜单 |
| :---: | :---: |
| [![按日期分组的未来待办](docs/screenshots/desktop-upcoming.png)](docs/screenshots/desktop-upcoming.png) | [![桌面任务行上的右键操作](docs/screenshots/desktop-context-menu.png)](docs/screenshots/desktop-context-menu.png) |

| 单任务专注 | 每日总结 | 历史洞察 |
| :---: | :---: | :---: |
| [![专注面板里的任务备注与 25 分钟倒计时](docs/screenshots/desktop-focus.png)](docs/screenshots/desktop-focus.png) | [![每日总结里的完成时间线与次日重点](docs/screenshots/desktop-summary.png)](docs/screenshots/desktop-summary.png) | [![历史洞察里的完成热力图、星期节奏与标签统计](docs/screenshots/desktop-insights.png)](docs/screenshots/desktop-insights.png) |

### Android · 390 × 844

| Miku 二次元 · 今天 | Miku 夜场 · 便签 | 近期日程 |
| :---: | :---: | :---: |
| [![昨日重点与后台专注计时](docs/screenshots/android-miku.png)](docs/screenshots/android-miku.png) | [![手机今天页上的便签和链接按钮](docs/screenshots/android-miku-night.png)](docs/screenshots/android-miku-night.png) | [![手机端按天排列的近期任务](docs/screenshots/android-upcoming.png)](docs/screenshots/android-upcoming.png) |

| 长按操作 | 历史洞察 | 每日总结 |
| :---: | :---: | :---: |
| [![从任务行长按打开的底部菜单](docs/screenshots/android-action-sheet.png)](docs/screenshots/android-action-sheet.png) | [![近 28 天热力图、常用标签与历史便签](docs/screenshots/android-insights.png)](docs/screenshots/android-insights.png) | [![手机每日总结里的未完成项、小结与明日重点](docs/screenshots/android-summary.png)](docs/screenshots/android-summary.png) |

## 从记录到复盘

**本周规划**　先看七天各有多少任务和工时，再把待定池里的事点选到合适的一天。见[桌面截图](docs/screenshots/desktop-weekly-plan.png) · [手机截图](docs/screenshots/android-weekly-plan.png)。桌面也可直接把任务拖到侧栏的「今天」或「待定池」。

| 场景 | 操作 |
| --- | --- |
| 随手记 | 输入「明天」「下周一」或「12-10」排期，用 `#标签` 分类、`!` 标重要、`~30m` 或 `~1.5h` 记估时。输入框会预览解析结果，也可点选日期和标签。粘贴多行 Markdown 清单后，预览并拆成多条待办。 |
| 看今天，也看以后 | 桌面侧栏有「今天 / 近期日程 / 待定池 / 历史总结」。手机底栏有「今天 / 近期 / 待定池 / 总结 / 复盘」，可直接写每日总结。近期日程按天显示待办数与预计工时；有计划时间时，可点「按时间」，未定时任务排在最后。七日周览支持桌面拖放改期，月历可直接选月份。 |
| 接上昨天的思路 | 昨晚写下的次日重点会出现在「昨日定下的重点」，点一下即可加入今天。「今日便签」随写随存，HTTP 和 HTTPS 链接可点开。历史页保留便签摘录。 |
| 整理清单 | 详情里可改日期、估时和标签，调整子步骤顺序、清理已完成步骤，或把一步提升为独立任务。清单可选三档显示密度。今天和待定池都支持筛选与重要优先排序，多选后可批量整理、加标签。桌面右键或手机长按任务可打开操作菜单。 |
| 重复做的事 | 单项任务可设每天、工作日、每周或每月重复，完成后生成下一项。固定清单也可存为模板，按每天、工作日、周末或自选星期生成，回看近 14 天执行记录。 |
| 专心做一件事 | 单任务专注（Focus Spotlight）可选 15、25、45 分钟倒计时、自定 1–180 分钟，或正计时。任务估时在 1–180 分钟内时，首次进入专注会带入这个时长。可直接写任务备注、打开备注链接。收起面板后，浮动计时条和桌面任务栏标题继续显示时间。倒计时结束会发出桌面通知，可点「+5 分继续」开始新一轮，两轮实际时长都计入任务和摘要。 |
| 收尾 | 在每日总结里看完成时间线、选心情、引用今日便签，写下反思与次日重点。未完成项可顺延到明天、下周一或自选日期。遗漏数日时，可集中整理前 7 天的未完成项。日报可复制清单、导出 Markdown，在桌面打印或存为 PDF。 |
| 回看 | 历史总结提供周度、月度智能摘要，可按心情筛选复盘。从 28 天热力图点进某一天，或点击常用 `#标签` 搜索相关记录。`Ctrl+K` 支持多关键词、日期跳转和以 `>` 开头的动作搜索。 |
| 标签与误操作 | 在设置中一次性重命名、合并或移除标签，同步更新相关待办和模板。删除的待办可从 30 天回收站找回。本次会话内的清单、模板和复盘编辑支持最多 25 步撤销与重做。 |
| 换设备与归档 | 复制压缩同步码（`DAYCLEAR1:...`），或导出 JSON，在另一端选择智能合并。两边新增的记录都会保留，同一待办按修改时间取较新版本，本机偏好保留。整份还原可选「完全覆盖恢复」。待办可导出为带 UTF-8 BOM、处理了公式前缀的 CSV，在 Excel 中查看。完整文字归档可导出为 Markdown。 |
| Windows 随手记 | 设置中可录制全局快记快捷键、切换开机启动或打开数据目录。快记浮窗可开「连记」，用 `Alt+1/2` 切换今天与待定池。主窗口记住位置和大小，350 × 540 紧凑便签可置顶、翻看相邻日期。托盘提示随今日进度更新。 |
| Android 单手用 | 右滑切换完成状态，左滑将当天任务顺延或把待定项排入今天。长按打开底部操作面板。滚过输入框后，点悬浮的加号可回到快记。系统返回键逐层收起界面，原生版支持触感反馈、系统分享及状态栏随主题切换。 |

快记支持连续提交和重名提示；便签可提取为待办，子步骤可一次粘贴多行。点任务上的 `#标签` 筛选，或在命令面板复用最近搜索、复制清单。复盘时可将次日重点加入明天，按 `Ctrl+Enter` 收尾；历史页可查看连续复盘天数与星期节奏。

设置里可调整三档字号、减少动画或试听完成提示音。备份支持离线同步二维码、重复待办整理，以及按日期范围导出 CSV / Markdown。

## 本地存储

Windows 将待办原子写入 `data.json`，保留上一版 `data.json.bak`，另用 `window-state.json` 保存窗口状态。在「设置 → 数据备份 → 打开目录」可找到这些文件。Android 由 Capacitor 调用原生存储，在应用私有目录通过临时文件和重命名提交 `dayclear-data.json`，并保留备份。

浏览器版把记录放在当前浏览器的 localStorage。运行生产预览并首次在线加载、缓存完成后，即可断网重开 PWA。部署时通过 HTTPS 提供整个 `dist/`，包括按需加载的页面资源。

## 账号登录与自托管云同步

日清默认直接打开本地清单。未登录时不会联系同步服务，待办、模板与每日复盘均可离线使用。

1. 在装好项目依赖的电脑上，从仓库根目录运行 `pnpm server`，使用期间保持服务运行。默认监听 `0.0.0.0:3789`，数据写入 `data/sync-server/`。启动前可用环境变量 `DAYCLEAR_SYNC_HOST`、`DAYCLEAR_SYNC_PORT` 和 `DAYCLEAR_SYNC_DATA_DIR` 分别指定监听地址、端口和持久化目录。
2. 在日清打开「设置 → 账号同步」。若服务就在当前电脑上，可以直接测试默认地址。Android APK 与电脑连上同一可信 Wi-Fi 后，填写电脑的局域网地址，例如 `http://192.168.1.20:3789`。手机上的 `127.0.0.1` 指向手机自身。若连接失败，检查电脑防火墙是否允许局域网访问该端口。跨公网使用时，通过 HTTPS 反向代理提供服务，并在各设备填写同一 HTTPS 地址。
3. 在一台设备注册，再在另一台登录同一账号。首次同步会合并两端已有的待办、模板、复盘和回收站，主题与显示偏好由本机保留。之后编辑会自动上传，应用打开时会定期拉取其他设备的更改，也可点「立即同步」。断网时继续记录，恢复连接后自动同步。

要在各设备停止生成某个模板的待办，请在「每日模板」关闭它的启用开关。模板按条目合并，仅在一台设备移除的模板可能在下次同步时从云端恢复。

服务端用带盐的 `scrypt` 校验密码，仅保存可撤销的会话令牌哈希。客户端单独保存登录会话，密码与令牌均不进入任务数据、JSON 备份或同步码。修改密码后，当前设备获得新令牌，其他设备下次同步时可在账号页重新验证。退出登录会保留全部本地记录。

## 快速开始

使用 Node.js 24、pnpm 11.28.5，在仓库根目录运行

```sh
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` 启动 Windows 桌面开发窗口。`pnpm exec vite` 可在浏览器预览共享界面，访问 `/?platform=android` 可固定为手机布局。体验离线版时，运行 `pnpm build` 后执行 `pnpm exec vite preview`。

### 构建与验证

| 平台 | 本地命令 | 产物与验证 |
| --- | --- | --- |
| Windows x64 | `pnpm build:win`，再运行 `pnpm test:win` | 便携版 `release/日清 0.2.0.exe`，解包版 `release/win-unpacked/日清.exe`（保留整个目录）。冒烟测试分别检查启动、写盘和重启恢复。 |
| Android | `pnpm build:android` | 自动同步最新离线页面并生成 `release/日清-0.2.0-android.apk`。检查清单、DEX、首页和 `sw.js`；安装 Build Tools 36.0.0 后还会验签。此包使用调试签名，不用于商店发布。 |

Android 需要 JDK 21、Android SDK Platform 36 和 Build Tools 36.0.0。可设置 `JAVA_HOME` 和 `ANDROID_HOME`，或将工具链放在 `.tmp/toolchain/jdk/<JDK 目录>/` 与 `.tmp/toolchain/android-sdk/`。首次构建需要能访问 Gradle 和 Maven 仓库；支持 `HTTP_PROXY` / `HTTPS_PROXY`。

开发检查：`pnpm typecheck`、`pnpm test:unit`、`pnpm build`。首次运行端到端测试前执行 `pnpm exec playwright install chromium`；用 `pnpm test:e2e:desktop` 测 Electron，用 `pnpm test:e2e:mobile` 测 Chromium 触屏布局（非真机）。参见[构建工作流](.github/workflows/ci-build.yml)。

## 桌面快捷键与鼠标

| 按键或手势 | 操作 |
| --- | --- |
| `Ctrl+Shift+Space` | 默认全局快记，在设置中可重新录制。浮窗内用 `Alt+1` 记入今天、`Alt+2` 记入待定池。 |
| `Alt+1` 至 `Alt+4` | 完整主窗口内依次打开今天、近期日程、待定池、历史总结。 |
| `Alt+←` / `Alt+→` | 在完整桌面窗口打开所选日期的前一天 / 后一天。 |
| `Alt+T` | 回到今天的每日清单。 |
| `Ctrl+N` 或 `/` | 聚焦快记输入框。 |
| `Ctrl+K` 或 `Ctrl+F` | 打开搜索面板。按 `>` 可直接查找动作。 |
| `Ctrl+E` | 打开每日总结。 |
| `Alt+E` | 展开 / 收起全部任务详情。 |
| `Ctrl+Z` / `Ctrl+Shift+Z` | 撤销 / 重做。光标在文本框中时沿用文字编辑的撤销行为。 |
| `J` / `K` 或 `↓` / `↑` | 在任务间向下 / 向上选择。 |
| `Space` 或 `X`、`S` | 切换选中任务的完成状态，`S` 切换重要标记。 |
| `E` 或 `Enter`、`D`、`F` | 编辑标题，`D` 展开详情，`F` 进入专注。 |
| `T`、`I` | `T` 顺延当天任务或把待定项排入今天，`I` 将任务移入待定池。 |
| `Delete` 或 `Backspace` | 删除所选任务。 |
| 右键任务行 | 打开任务菜单。用 `↑` / `↓` 选择，`Enter` 或 `Space` 执行，`Esc` 收起。 |
| `Esc`、`?` | `Esc` 清除选择或关闭面板，`?` 打开快捷键速查。 |

[更新日志](CHANGELOG.md) · [参与贡献](CONTRIBUTING.md) · [MIT 许可证](LICENSE)
