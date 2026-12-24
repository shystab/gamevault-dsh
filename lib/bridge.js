import { spawn } from 'node:child_process'
import { resolve, parse } from 'node:path'

export const BRIDGE_TOOL_NAMES = Object.freeze([
  'find_game',
  'dlsite_probe',
  'steam_probe',
  'vault_list',
  'vault_get',
  'vault_missing',
  'vault_validate',
  'vault_identify',
  'vault_stats',
  'vault_doctor',
  'vault_export',
  'vault_card',
  'vault_studio',
  'vault_group',
  'card_alias_resolve',
  'import_scan',
  'import_probe',
  'import_confirm',
])

const BRIDGE_TOOL_SET = new Set(BRIDGE_TOOL_NAMES)
const SAFE_ENV_KEYS = [
  'PATH', 'Path', 'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH',
  'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT',
  'TEMP', 'TMP', 'TMPDIR', 'LOCALAPPDATA', 'PROGRAMDATA',
  'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432',
  'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'GAMEVAULT_VAULT_BASE',
]
const SENSITIVE_FIELD = /^(api[-_]?key|authorization|proxy[-_]?authorization|cookie|set[-_]?cookie|password|secret|access[-_]?token|refresh[-_]?token)$/i

function redactString(value) {
  return String(value)
    .replace(/\b(sk-[a-z0-9_-]{8,})/gi, '[REDACTED]')
    .replace(/\b(Bearer)\s+[a-z0-9._~+/=-]+/gi, '$1 [REDACTED]')
    .replace(/((?:api[-_]?key|authorization|password|secret|access[-_]?token)\s*[:=]\s*)([^\s,;]+)/gi, '$1[REDACTED]')
}

export function redactSensitive(value) {
  if (typeof value === 'string') return redactString(value)
  if (Array.isArray(value)) return value.map(redactSensitive)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
      key,
      SENSITIVE_FIELD.test(key) ? '[REDACTED]' : redactSensitive(item),
    ]))
  }
  return value
}

export function resolveRoot(configRoot = '', env = process.env, cwd = process.cwd()) {
  const selected = configRoot || env.GAMEVAULT_ROOT || resolve(cwd, 'GameVault')
  if (typeof selected !== 'string' || !selected.trim() || selected.includes('\0')) {
    throw new TypeError('GameVault root must be a non-empty path without NUL characters')
  }
  const root = resolve(selected)
  if (root === parse(root).root) {
    throw new Error('GameVault root cannot be a filesystem root')
  }
  return root
}

export function createSafeEnv(env = process.env, root) {
  const safe = {}
  for (const key of SAFE_ENV_KEYS) {
    if (typeof env[key] === 'string') safe[key] = env[key]
  }
  safe.GAMEVAULT_ROOT = root
  safe.PYTHONUTF8 = '1'
  safe.PYTHONIOENCODING = 'utf-8'
  return safe
}

function parseBridgeEnvelope(stdout) {
  try {
    return JSON.parse(stdout)
  } catch {
    // vault.import_game currently prints one "导出 ..." line before the bridge envelope.
    const lastLine = stdout.trim().split(/\r?\n/).at(-1)
    if (!lastLine || lastLine === stdout.trim()) throw new Error('GameVault bridge returned invalid JSON')
    return JSON.parse(lastLine)
  }
}

function responseError(stdout, stderr, code) {
  const detail = redactString(stderr.trim() || stdout.trim()).slice(0, 4000)
  return new Error(`GameVault bridge exited with code ${code}${detail ? `: ${detail}` : ''}`)
}

function bridgeOperationError(error) {
  const message = redactString(error || 'unknown error').slice(0, 4000)
  if (/批量导入需要用户确认|ConfirmationRequired/.test(message)) {
    return new Error('批量导入需要用户确认，但当前 assistant_bridge.py 没有批量批准入口。请在内置 GameVault UI 中确认，或对每个作品分别使用 path 调用 gamevault_import_confirm。')
  }
  return new Error(`GameVault bridge failed: ${message}`)
}

export function createBridge({
  root: configuredRoot = '',
  bridgeTimeoutMs = 120000,
  maxOutputBytes = 4194304,
  spawnImpl = spawn,
  env = process.env,
  cwd = process.cwd(),
} = {}) {
  const root = resolveRoot(configuredRoot, env, cwd)
  const bridgePath = resolve(root, 'assistant_bridge.py')

  return Object.freeze({
    root,
    async run(tool, args = {}) {
      if (!BRIDGE_TOOL_SET.has(tool)) {
        throw new Error(`Bridge tool is not allowed: ${String(tool)}`)
      }
      if (!args || typeof args !== 'object' || Array.isArray(args)) {
        throw new TypeError('Bridge arguments must be an object')
      }
      const payload = JSON.stringify({ tool, arguments: args })

      return new Promise((resolvePromise, rejectPromise) => {
        let child
        let stdout = ''
        let stderr = ''
        let stdoutBytes = 0
        let settled = false
        let timer

        const cleanup = () => clearTimeout(timer)
        const fail = (error) => {
          if (settled) return
          settled = true
          cleanup()
          rejectPromise(error instanceof Error ? error : new Error(String(error)))
        }

        try {
          child = spawnImpl('python', [bridgePath], {
            cwd: root,
            env: createSafeEnv(env, root),
            shell: false,
            windowsHide: true,
            stdio: ['pipe', 'pipe', 'pipe'],
          })
        } catch (error) {
          fail(error)
          return
        }

        child.stdout.setEncoding('utf8')
        child.stderr.setEncoding('utf8')
        child.stdout.on('data', (chunk) => {
          stdoutBytes += Buffer.byteLength(chunk)
          if (stdoutBytes > maxOutputBytes) {
            child.kill()
            fail(new Error(`GameVault bridge output exceeded ${maxOutputBytes} bytes`))
            return
          }
          stdout += chunk
        })
        child.stderr.on('data', (chunk) => {
          if (Buffer.byteLength(stderr) < 65536) stderr += chunk
        })
        child.once('error', (error) => fail(new Error(`Cannot start GameVault bridge: ${redactString(error.message)}`)))
        child.once('close', (code) => {
          if (settled) return
          let envelope
          try {
            envelope = parseBridgeEnvelope(stdout)
          } catch {
            fail(code !== 0
              ? responseError(stdout, stderr, code)
              : new Error('GameVault bridge returned invalid JSON'))
            return
          }
          if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope) || typeof envelope.ok !== 'boolean') {
            fail(new Error('GameVault bridge returned an invalid response envelope'))
            return
          }
          if (!envelope.ok) {
            fail(bridgeOperationError(envelope.error))
            return
          }
          if (code !== 0) {
            fail(responseError(stdout, stderr, code))
            return
          }
          if (!Object.hasOwn(envelope, 'result')) {
            fail(new Error('GameVault bridge success response is missing result'))
            return
          }
          settled = true
          cleanup()
          resolvePromise(redactSensitive(envelope.result))
        })
        child.stdin.once('error', (error) => fail(new Error(`Cannot write to GameVault bridge: ${redactString(error.message)}`)))

        timer = setTimeout(() => {
          child.kill()
          fail(new Error(`GameVault bridge timed out after ${bridgeTimeoutMs} ms`))
        }, bridgeTimeoutMs)
        timer.unref?.()

        try {
          child.stdin.end(payload)
        } catch (error) {
          child.kill()
          fail(error)
        }
      })
    },
  })
}
