import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join, resolve, sep } from 'node:path'
import pkg from '../package.json' with { type: 'json' }

const windows = process.platform === 'win32'
const root = resolve(import.meta.dirname, '..')
const android = join(root, 'android')
const tools = join(root, '.tmp', 'toolchain')
const env = { ...process.env }
const directory = path => statSync(path, { throwIfNoEntry: false })?.isDirectory()
const file = path => statSync(path, { throwIfNoEntry: false })?.isFile()
const executable = name => windows ? `${name}.exe` : name

function run(command, args, options = {}) {
  const child = spawnSync(command, args, { cwd: root, env, stdio: 'inherit', encoding: 'utf8', ...options })
  if (child.error) throw child.error
  if (child.status !== 0) throw new Error(`${command} failed (${child.signal ?? child.status})`)
  return child.stdout
}

run(windows ? 'pnpm android:sync' : 'pnpm', windows ? [] : ['android:sync'], { shell: windows })

const jdkRoot = join(tools, 'jdk')
const validJdk = path => path && file(join(path, 'bin', executable('java'))) && file(join(path, 'bin', executable('jar')))
const java = validJdk(env.JAVA_HOME) ? env.JAVA_HOME : directory(jdkRoot) && readdirSync(jdkRoot).sort().map(name => join(jdkRoot, name)).find(validJdk)
if (!java) throw new Error('Set JAVA_HOME to a JDK 21 installation or unpack it under .tmp/toolchain/jdk/.')

const candidates = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT, join(tools, 'android-sdk'), ...(windows
  ? [env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Android', 'Sdk')]
  : [join(homedir(), 'Android', 'Sdk'), join(homedir(), 'Library', 'Android', 'sdk')])]
const sdk = candidates.find(path => path && file(join(path, 'platforms', 'android-36', 'android.jar')))
if (!sdk) throw new Error('Install Android SDK Platform 36 and Build Tools 36.0.0; set ANDROID_HOME or use .tmp/toolchain/android-sdk/.')

const properties = join(android, 'local.properties')
const text = existsSync(properties) ? readFileSync(properties, 'utf8') : ''
const entry = /^[\t ]*sdk\.dir[\t ]*[:=][\t ]*(.*)$/m
const existing = text.match(entry)?.[1].trim().replace(/\\u([\da-f]{4})|\\(.)/gi, (_, hex, char) => hex ? String.fromCharCode(parseInt(hex, 16)) : char)
if (!existing || !directory(resolve(android, existing))) {
  const value = resolve(sdk).split(sep).join('/').replaceAll('\\', '\\\\').replace(/[^\x20-\x7e]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)
  const line = `sdk.dir=${value}`
  writeFileSync(properties, entry.test(text) ? text.replace(entry, () => line) : `${text}${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`)
}

env.JAVA_HOME = resolve(java)
env.ANDROID_HOME = env.ANDROID_SDK_ROOT = resolve(sdk)
const pathKey = Object.keys(env).find(key => windows && key.toUpperCase() === 'PATH') ?? 'PATH'
env[pathKey] = [join(java, 'bin'), join(sdk, 'platform-tools'), env[pathKey]].join(delimiter)
const options = []
if (env.HTTP_PROXY || env.HTTPS_PROXY) {
  options.push('-Dhttp.nonProxyHosts=localhost|127.0.0.1')
  for (const protocol of ['http', 'https']) {
    const proxy = new URL(env[`${protocol.toUpperCase()}_PROXY`] || env.HTTPS_PROXY || env.HTTP_PROXY)
    if (!['http:', 'https:'].includes(proxy.protocol) || !/^[\w.:[\]-]+$/.test(proxy.hostname)) throw new Error('Expected an HTTP(S) proxy URL with a valid hostname.')
    options.push(`-D${protocol}.proxyHost=${proxy.hostname}`, `-D${protocol}.proxyPort=${proxy.port || (proxy.protocol === 'https:' ? 443 : 80)}`)
  }
  env.GRADLE_OPTS = [env.GRADLE_OPTS, ...options.map(option => `"${option}"`)].filter(Boolean).join(' ')
}
if (windows) run(['gradlew.bat assembleDebug --no-daemon', ...options.map(option => `"${option}"`)].join(' '), [], { cwd: android, shell: true })
else run('sh', ['./gradlew', 'assembleDebug', '--no-daemon', ...options], { cwd: android })

const built = join(android, 'app/build/outputs/apk/debug/app-debug.apk')
if (!file(built)) throw new Error(`Gradle did not produce ${built}`)
const apk = join(root, 'release', `日清-${pkg.version}-android.apk`)
mkdirSync(dirname(apk), { recursive: true })
copyFileSync(built, apk)
const entries = new Set(run(join(java, 'bin', executable('jar')), ['tf', apk], { stdio: ['ignore', 'pipe', 'inherit'] }).split(/\r?\n/))
for (const name of ['AndroidManifest.xml', 'classes.dex', 'assets/public/index.html', 'assets/public/sw.js']) {
  if (!entries.has(name)) throw new Error(`Missing APK entry: ${name}`)
}
console.log('Verified manifest, DEX, web entry point and offline service worker.')
const buildTools = join(sdk, 'build-tools', '36.0.0')
const signer = join(buildTools, windows ? 'apksigner.bat' : 'apksigner')
if (!file(signer)) console.warn('Signature verification skipped: install Android Build Tools 36.0.0.')
else if (windows) run('apksigner.bat verify --verbose --print-certs "%DAYCLEAR_APK%"', [], { cwd: buildTools, env: { ...env, DAYCLEAR_APK: apk }, shell: true })
else run(signer, ['verify', '--verbose', '--print-certs', apk])
console.log(`${apk} (${(statSync(apk).size / 1e6).toFixed(2)} MB)`)
