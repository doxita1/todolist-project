# 日清 · DayClear

DayClear is a local-first daily planner for Windows, Android and the web. All three use the same task and review engine, JSON backup format, and Light, Dark, Miku and System theme preferences. Data stays on each device; use **设置 → 数据备份** to transfer a planner between platforms. Import replaces the current planner rather than merging it.

## Run and build

- Install dependencies with `pnpm install --frozen-lockfile` using the pnpm version in `package.json`.
- Run the desktop app with `pnpm dev`. Package the Windows portable executable with `pnpm build:win`.
- For the browser preview, run `pnpm exec vite` and open `/?platform=android` on its local URL. Without the override the mobile layout starts below 768 px; Electron keeps its desktop layout at all widths.
- For Android, run `pnpm android:sync` after changing the renderer or plugins. Open `android/` in Android Studio, or run `./gradlew assembleDebug` (`.\gradlew.bat assembleDebug` on Windows) from that directory with Java 21 and Android SDK 36. The APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`.

## Storage and verification

Android stores `dayclear-data.json` and its previous valid version inside the app’s private files directory. Capacitor Filesystem writes the temporary file and backup; a fixed-path native commit replaces the primary with one same-directory rename. The web preview uses `dayclear:v1:data` and `dayclear:v1:bak` in local storage. Neither store depends on a network connection.

Run `pnpm typecheck`, `pnpm test:unit`, `pnpm build`, `pnpm exec playwright install chromium`, and `pnpm test:e2e`. Mobile E2E starts its own loopback server and captures five phone views in `.tmp/screenshots/`. It tests mobile Chromium, not an emulator: use a device to check the share sheet, hardware Back, vibration and system bars. The GitHub Actions workflow builds the Windows portable executable and Android debug APK on pushes to `main` or manual dispatch.
