#!/usr/bin/env node
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const { RELEASE_META_FILENAME, compareReleaseVersions, pairedWebReleases, readBackupEnabled, readReleaseIpcVersion, readReleaseMeta, readReleaseVersions } = require('../core/src/services/release-compat.js');
const { buildEnv, compareComponents, hostMaintenanceMessage, inspectInstallation, runningComponents, targetFingerprints, turboArgs } = require('../core/src/services/update-plan.js');

const VERBOSE_OUTPUT = process.argv.includes('--verbose')
    || process.argv.includes('-v')
    || process.env.FARM_DEPLOY_VERBOSE === '1';

const BACKEND_RELEASE_HISTORY_LIMIT = 4; // Active release plus three backups.
const RELEASE_HISTORY_LIMIT = Math.max(3, Number.parseInt(process.env.FARM_MAX_RELEASES, 10) || 10);
const PREVIOUS_WEB_ASSETS = '.previous-web';
const UPDATE_JOB_FILE = process.env.FARM_UPDATE_JOB_FILE ? path.resolve(process.env.FARM_UPDATE_JOB_FILE) : '';
delete process.env.FARM_UPDATE_JOB_FILE;
const updateJobRecentLines = [];

function writeUpdateJobPatch(patch = {}, logLine = '') {
    if (!UPDATE_JOB_FILE) return;
    try {
        if (logLine) {
            for (const part of String(logLine).split(/\r?\n/)) {
                const line = part.trim();
                if (!line) continue;
                updateJobRecentLines.push(line);
                if (updateJobRecentLines.length > 30) updateJobRecentLines.shift();
            }
        }
        const existing = readJsonSafe(UPDATE_JOB_FILE) || {};
        const next = {
            ...existing,
            ...patch,
            updatedAt: Date.now(),
            recentLines: updateJobRecentLines.length > 0 ? [...updateJobRecentLines] : (existing.recentLines || []),
        };
        writeJsonAtomic(UPDATE_JOB_FILE, next);
    } catch {}
}

if (UPDATE_JOB_FILE) writeUpdateJobPatch({ pid: process.pid });

let workspaceInstall;
let coreBuild;
let pnpmInvocation;
let bootstrapArtifacts;
let contractEntry = path.join(REPO_ROOT, 'packages/session-contract/dist/index.js');
if (!fs.existsSync(contractEntry)) {
    // The controller can still use the installed host's contract after workspace outputs are cleaned.
    const runtime = process.env.FARM_RUNTIME_DIR || path.join(REPO_ROOT, 'runtime');
    const hostId = readJsonSafe(path.join(runtime, 'session-host.lock'))?.releaseId;
    if (typeof hostId === 'string' && /^host-[\w.-]+$/.test(hostId)) {
        const releases = process.env.FARM_RELEASES_DIR || path.join(REPO_ROOT, 'releases');
        const installed = path.resolve(releases, 'host', hostId, 'node_modules/@qq-farm-bot/session-contract/dist/index.js');
        if (fs.existsSync(installed)) contractEntry = installed;
    }
}
if (['start', 'update', 'rollback'].includes(process.argv[2]) && !fs.existsSync(contractEntry)) {
    try {
        const { flags } = parseFlags(process.argv.slice(3));
        if (['start', 'update'].includes(process.argv[2]) && (flags.prebuilt || flags.archive)) {
            bootstrapArtifacts = await preparePrebuiltUpdate(flags);
            contractEntry = path.join(bootstrapArtifacts.root, 'packages/session-contract/dist/index.js');
        } else {
            await buildComponents(['contract'], '准备基础组件');
        }
    } catch (err) {
        exitWithError(err);
    }
}
if (!fs.existsSync(contractEntry)) {
    exitWithError(new Error('找不到已构建的会话组件。首次部署请运行 start.sh，或用 pnpm build:contract 构建会话组件。'));
}
const contract = require(contractEntry);
const {
    SESSION_IPC_VERSION,
    acquireExclusiveLock,
    encodeFrame,
    FrameDecoder,
    isProcessAlive,
    listAliveBackendChildren,
    readLockMetadata,
    removeStaleLock,
    resolveRuntimePaths,
    resolveWebRootInfo,
} = contract;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function resolvePnpmInvocation() {
    if (process.env.FARM_PNPM_BIN) {
        return { cmd: process.env.FARM_PNPM_BIN, prefixArgs: [] };
    }
    if (process.platform === 'win32') {
        const canRunPnpm = async (candidate) => {
            if (!fs.existsSync(candidate)) return false;
            try {
                await runCommand(candidate, ['--version'], { quiet: true });
                return true;
            } catch {
                return false;
            }
        };

        // pnpm's managed cache can contain a .cmd shim that points to a non-runnable file.
        for (const entry of (process.env.PATH || '').split(path.delimiter)) {
            const dir = entry.replace(/^"|"$/g, '');
            if (!path.isAbsolute(dir)) continue;
            for (const file of ['pnpm.exe', 'pnpm.cmd', 'pnpm.bat']) {
                const candidate = path.join(dir, file);
                if (await canRunPnpm(candidate)) return { cmd: candidate, prefixArgs: [] };
            }
        }

        const localAppData = process.env.LOCALAPPDATA || '';
        if (localAppData) {
            const toolsDir = path.join(localAppData, 'pnpm', '.tools', 'pnpm');
            if (fs.existsSync(toolsDir)) {
                const pkgMgr = String(readJsonSafe(path.join(REPO_ROOT, 'package.json'))?.packageManager || '');
                const preferredVer = pkgMgr.startsWith('pnpm@') ? pkgMgr.slice('pnpm@'.length).split('+')[0] : '';
                const versions = fs.readdirSync(toolsDir)
                    .filter(v => /^\d+\.\d+\.\d+$/.test(v))
                    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
                const ordered = preferredVer && versions.includes(preferredVer)
                    ? [preferredVer, ...versions.filter(v => v !== preferredVer)]
                    : versions;
                for (const ver of ordered) {
                    const candidate = path.join(toolsDir, ver, 'bin', 'pnpm.cmd');
                    if (await canRunPnpm(candidate)) return { cmd: candidate, prefixArgs: [] };
                }
            }
        }
        throw new Error('未找到可运行的 pnpm。请安装 pnpm 并确认 pnpm --version 可运行，或设置 FARM_PNPM_BIN 指向可用的 pnpm。');
    }
    const hasPnpm = await new Promise(resolve => {
        const probe = spawn('pnpm', ['--version'], { stdio: 'ignore' });
        probe.once('error', () => resolve(false));
        probe.once('close', code => resolve(code === 0));
    });
    if (hasPnpm) return { cmd: 'pnpm', prefixArgs: [] };
    return { cmd: 'corepack', prefixArgs: ['pnpm'] };
}

function getControlConfig(env = process.env) {
    const runtimePaths = resolveRuntimePaths({
        env,
        appRoot: path.join(REPO_ROOT, 'core'),
        defaultDataDir: path.join(REPO_ROOT, 'core', 'data'),
        defaultRuntimeDir: path.join(REPO_ROOT, 'runtime'),
        defaultResourceRoot: path.join(REPO_ROOT, 'core', 'src'),
        defaultWebRoot: path.join(REPO_ROOT, 'web', 'dist'),
        defaultShareFilePath: path.join(REPO_ROOT, 'core', 'share.txt'),
    });
    const releasesDir = env.FARM_RELEASES_DIR
        ? path.resolve(env.FARM_RELEASES_DIR)
        : path.join(REPO_ROOT, 'releases');
    const port = Number(env.ADMIN_PORT || env.FARM_PORT || env.PORT || 3007) || 3007;
    const stopTimeoutMs = Math.max(1000, Number(env.FARM_STOP_TIMEOUT_MS) || 15000);
    const startTimeoutMs = Math.max(2000, Number(env.FARM_START_TIMEOUT_MS) || 20000);
    return {
        env,
        contract,
        repoRoot: REPO_ROOT,
        releasesDir,
        hostReleasesDir: path.join(releasesDir, 'host'),
        backendReleasesDir: path.join(releasesDir, 'backend'),
        webReleasesDir: path.join(releasesDir, 'web'),
        dataDir: runtimePaths.dataDir,
        runtimeDir: runtimePaths.runtimeDir,
        hostDataDir: runtimePaths.hostDataDir,
        hostLogDir: runtimePaths.hostLogDir,
        backendLogDir: runtimePaths.backendLogDir,
        socketEndpoint: runtimePaths.sessionSocketEndpoint,
        socketConfigured: runtimePaths.sessionSocketConfigured,
        deployLockPath: path.join(runtimePaths.runtimeDir, 'deploy-operation.lock'),
        hostLockPath: path.join(runtimePaths.runtimeDir, 'session-host.lock'),
        backendLockPath: path.join(runtimePaths.runtimeDir, 'backend-writer.lock'),
        backendChildrenPath: path.join(runtimePaths.runtimeDir, 'backend-children.json'),
        hostPidPath: path.join(runtimePaths.runtimeDir, 'session-host.pid'),
        backendPidPath: path.join(runtimePaths.runtimeDir, 'backend.pid'),
        activeWebPath: runtimePaths.webRootPointerFile,
        shareFilePath: runtimePaths.shareFilePath,
        activeReleasesPath: path.join(runtimePaths.runtimeDir, 'active-releases.json'),
        rollbackPinPath: path.join(runtimePaths.runtimeDir, 'panel-rollback.json'),
        port,
        stopTimeoutMs,
        startTimeoutMs,
    };
}

function writeJsonAtomic(filePath, data) {
    writeFileAtomic(filePath, JSON.stringify(data, null, 2));
}

function writeFileAtomic(filePath, data) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    try {
        fs.writeFileSync(tmp, data);
        fs.renameSync(tmp, filePath);
    } finally {
        fs.rmSync(tmp, { force: true });
    }
}

function readJsonSafe(filePath) {
    try {
        if (!fs.existsSync(filePath)) return null;
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch {
        return null;
    }
}

function readPidFile(pidPath) {
    try {
        if (!fs.existsSync(pidPath)) return 0;
        const n = Number(fs.readFileSync(pidPath, 'utf8').trim());
        return Number.isSafeInteger(n) && n > 0 ? n : 0;
    } catch {
        return 0;
    }
}

function readActiveReleases(cfg) {
    const raw = fs.existsSync(cfg.activeReleasesPath) ? JSON.parse(fs.readFileSync(cfg.activeReleasesPath, 'utf8')) : {};
    const rollback = fs.existsSync(cfg.rollbackPinPath) ? JSON.parse(fs.readFileSync(cfg.rollbackPinPath, 'utf8')) : null;
    return {
        host: raw.host || { active: null, previous: null, history: [] },
        backend: raw.backend || { active: null, previous: null, history: [] },
        web: raw.web || { active: null, previous: null, history: [] },
        rollback,
    };
}

function nextReleaseSlot(slot, releaseId, keepBackups = true, discardedId = null, restoring = false, historyLimit = RELEASE_HISTORY_LIMIT) {
    const history = [releaseId, ...(slot.history || []).filter(id => id !== releaseId && id !== discardedId)];
    const previous = keepBackups && slot.active && slot.active !== releaseId ? slot.active : history[1] || null;
    return {
        active: releaseId, previous, history: keepBackups ? history.slice(0, historyLimit) : history,
        restoredBackup: !keepBackups && (releaseId === slot.active ? slot.restoredBackup : restoring) || undefined,
        updatedAt: Date.now(),
    };
}

function recordActiveRelease(cfg, kind, releaseId) {
    const { rollback, ...state } = readActiveReleases(cfg);
    state[kind] = nextReleaseSlot(state[kind], releaseId, true, null, false, kind === 'backend' ? BACKEND_RELEASE_HISTORY_LIMIT : RELEASE_HISTORY_LIMIT);
    writeJsonAtomic(cfg.activeReleasesPath, state);
    return { ...state, rollback };
}

function writeBackendReleaseMeta(backendRel, pairedWebReleaseId, revision) {
    if (!revision) {
        const git = spawnSync('git', ['log', '-1', '--format=%H%n%h%n%s'], { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true });
        const [commit = '', shortCommit = '', commitSubject = ''] = git.status === 0 ? git.stdout.trim().split(/\r?\n/) : [];
        revision = { commit, shortCommit, commitSubject };
    }
    writeJsonAtomic(path.join(backendRel.dir, RELEASE_META_FILENAME), {
        releaseId: backendRel.releaseId,
        createdAt: Date.now(),
        ...revision,
        pairedWebReleaseId,
    });
}

function createReleaseId(prefix = '', shortCommit) {
    const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
    let sha = shortCommit || 'local';
    if (!shortCommit) {
        const git = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' });
        if (git.status === 0 && git.stdout.trim()) sha = git.stdout.trim();
    }
    const rand = crypto.randomBytes(2).toString('hex');
    return `${prefix ? `${prefix}-` : ''}${stamp}-${sha}-${rand}`;
}

function sendHostIpc(endpoint, requests, timeoutMs = 1500) {
    return new Promise((resolve, reject) => {
        const socket = net.createConnection(endpoint);
        const results = {};
        let index = 0;
        let settled = false;

        const finish = (err, value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            try { socket.destroy(); } catch {}
            if (err) reject(err);
            else resolve(value);
        };

        const timer = setTimeout(() => finish(Object.assign(new Error('Host IPC timeout'), { code: 'HOST_IPC_TIMEOUT' })), timeoutMs);
        timer.unref?.();

        const sendNext = () => {
            if (index >= requests.length) {
                finish(null, results);
                return;
            }
            const req = requests[index];
            socket.write(encodeFrame({ kind: 'req', id: `c_${index}`, op: req.op, params: req.params || {} }));
        };

        const decoder = new FrameDecoder(
            (frame) => {
                if (!frame || frame.kind !== 'res') return;
                const req = requests[index];
                if (!req) return;
                if (!frame.ok) {
                    const err = Object.assign(new Error(frame?.error?.message || `IPC ${req.op} failed`), {
                        code: frame?.error?.code || 'HOST_IPC_ERROR',
                    });
                    finish(err);
                    return;
                }
                results[req.key || req.op] = frame.result;
                index += 1;
                sendNext();
            },
            (err) => finish(err),
        );

        socket.on('error', err => finish(err));
        socket.on('connect', sendNext);
        socket.on('data', chunk => decoder.push(chunk));
    });
}

function httpGetJson(url, timeoutMs = 1500) {
    return new Promise((resolve, reject) => {
        const req = http.get(url, { timeout: timeoutMs }, (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', chunk => { body += chunk; });
            res.on('end', () => {
                if ((res.statusCode || 500) >= 400) {
                    reject(Object.assign(new Error(`HTTP ${res.statusCode}`), { statusCode: res.statusCode, body }));
                    return;
                }
                try {
                    resolve(JSON.parse(body || '{}'));
                } catch (err) {
                    reject(err);
                }
            });
        });
        req.on('timeout', () => {
            req.destroy(Object.assign(new Error('HTTP timeout'), { code: 'HTTP_TIMEOUT' }));
        });
        req.on('error', reject);
    });
}

async function probeHost(cfg) {
    const lock = readLockMetadata(cfg.hostLockPath);
    const pidFile = readPidFile(cfg.hostPidPath);
    const lockAlive = Boolean(lock && isProcessAlive(lock.pid, lock.processStart));
    const pidAlive = Boolean(pidFile && isProcessAlive(pidFile));

    let ipc = null;
    let ipcErr = null;
    try {
        ipc = await sendHostIpc(cfg.socketEndpoint, [
            {
                key: 'hello',
                op: 'hello',
                params: {
                    ipcVersion: (lockAlive && lock.releaseId && readReleaseIpcVersion(path.join(cfg.hostReleasesDir, lock.releaseId))) || SESSION_IPC_VERSION,
                    role: 'control',
                    instanceId: `ctrl_${process.pid}`,
                },
            },
            { key: 'status', op: 'status' },
            { key: 'sessions', op: 'listSessions' },
        ], 1500);
    } catch (err) {
        ipcErr = err;
    }

    if (ipc) {
        const hello = ipc.hello || {};
        if (lockAlive && (Number(hello.pid) !== Number(lock.pid) || hello.hostInstanceId !== lock.instanceId)) {
            return { state: 'conflict', lock, pidFile, ipc, reason: `IPC host PID (${hello.pid}) does not match lock PID (${lock.pid})` };
        }
        if (!lockAlive) {
            return { state: 'conflict', lock, pidFile, ipc, reason: `Host IPC responded (pid=${hello.pid}) without matching active session-host.lock` };
        }
        return {
            state: ipc.status?.ready ? 'ready' : 'starting',
            pid: Number(hello.pid || lock.pid),
            hostInstanceId: String(hello.hostInstanceId || lock.instanceId || ''),
            releaseId: String(hello.releaseId || lock.releaseId || ''),
            ipcVersion: Number(hello.ipcVersion || 0),
            sessions: Array.isArray(ipc.sessions?.sessions) ? ipc.sessions.sessions : [],
            status: ipc.status,
            lock,
            pidFile,
        };
    }

    if (lockAlive || pidAlive) {
        const holderPid = lockAlive ? lock.pid : pidFile;
        return {
            state: 'starting',
            pid: holderPid,
            hostInstanceId: lock?.instanceId || '',
            releaseId: lock?.releaseId || '',
            lock,
            pidFile,
            reason: ipcErr?.message || 'Host process exists but IPC not yet ready',
        };
    }

    return { state: 'absent', pid: 0, lock, pidFile, sessions: [] };
}

async function probeBackend(cfg) {
    const lock = readLockMetadata(cfg.backendLockPath);
    const pidFile = readPidFile(cfg.backendPidPath);
    const lockAlive = Boolean(lock && isProcessAlive(lock.pid, lock.processStart));
    const aliveChildren = listAliveBackendChildren(cfg.backendChildrenPath);

    let httpStatus = null;
    let httpErr = null;
    try {
        httpStatus = await httpGetJson(`http://127.0.0.1:${cfg.port}/api/game-version`, 1500);
    } catch (err) {
        httpErr = err;
    }

    if (httpStatus && httpStatus.ok !== false) {
        const summary = httpStatus.serviceSummary || {};
        const httpInstanceId = String(summary.backendInstanceId || '');
        if (!lockAlive || !httpInstanceId || httpInstanceId !== lock.instanceId) {
            return {
                state: 'conflict',
                pid: lock?.pid || 0,
                lock,
                pidFile,
                aliveChildren,
                httpStatus,
                reason: `HTTP /api/game-version responded with instanceId=${httpInstanceId || 'none'}, mismatch with backend-writer.lock (instance=${lock?.instanceId || 'none'}, pid=${lock?.pid || 'none'})`,
            };
        }
        return {
            state: 'ready',
            pid: Number(lock.pid),
            backendInstanceId: String(httpInstanceId || lock.instanceId || ''),
            releaseId: String(summary.backendReleaseId || lock.releaseId || ''),
            hostConnected: Boolean(summary.hostRunning),
            httpStatus,
            lock,
            pidFile,
            aliveChildren,
        };
    }

    if (lockAlive || aliveChildren.length > 0 || (pidFile && isProcessAlive(pidFile))) {
        return {
            state: 'starting',
            pid: lockAlive ? lock.pid : pidFile,
            backendInstanceId: lock?.instanceId || '',
            releaseId: lock?.releaseId || '',
            lock,
            pidFile,
            aliveChildren,
            reason: httpErr?.message || 'Backend lock/children active; HTTP status not yet ready',
        };
    }

    return { state: 'absent', pid: 0, lock, pidFile, aliveChildren: [] };
}

function stripAnsi(text) {
    return String(text || '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
}

function truncateForColumns(text, maxCols) {
    if (!Number.isFinite(maxCols) || maxCols <= 8) return text;
    let width = 0;
    let out = '';
    for (const ch of text) {
        const code = ch.codePointAt(0) || 0;
        const w = code > 0x7f ? 2 : 1;
        if (width + w >= maxCols) {
            return out.length > 0 ? `${out.slice(0, -1)}…` : '';
        }
        out += ch;
        width += w;
    }
    return out;
}

function extractProgressHint(line) {
    if (!line) return null;
    let match;
    if (/transforming\.{0,3}/i.test(line)) return '正在编译页面';
    if ((match = line.match(/(\d+)\s+modules transformed/i))) return `已编译 ${match[1]} 个页面文件`;
    if (/rendering chunks/i.test(line)) return '正在打包页面文件';
    if (/computing gzip size/i.test(line)) return '正在整理发布文件';
    if ((match = line.match(/built in\s+([0-9.]+(?:ms|s))/i))) return `页面打包完成（${match[1]}）`;
    if (/cache hit/i.test(line)) return '已复用上次的编译结果';
    if (/qq-farm-bot:build:.*tsc/i.test(line)) return '正在编译服务端代码';
    if ((match = line.match(/Progress:\s*resolved\s+(\d+),\s*reused\s+(\d+),\s*downloaded\s+(\d+),\s*added\s+(\d+)/i))) {
        return `已检查 ${match[1]} 项依赖，已复用 ${match[2]} 项，已下载 ${match[3]} 项`;
    }
    if ((match = line.match(/Packages:\s*\+(\d+)/i)) || (match = line.match(/\|\s*\+(\d+)\s*\++/i))) {
        return `正在安装 ${match[1]} 项依赖`;
    }
    return null;
}

async function withProgress(label, run) {
    const startedAt = performance.now();
    const elapsed = () => ((performance.now() - startedAt) / 1000).toFixed(1);
    const heartbeatMs = Math.max(100, Number(process.env.FARM_PROGRESS_INTERVAL_MS) || 10000);
    const isTty = !VERBOSE_OUTPUT && Boolean(process.stderr.isTTY);
    const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
    let frameIdx = 0;
    let detail = '';
    let lastLoggedAt = performance.now();

    const renderTty = () => {
        const cols = (process.stderr.columns || 100) - 1;
        const raw = `[发布] ${frames[frameIdx]} ${label}${detail ? ` · ${detail}` : ''} (${elapsed()}s)`;
        process.stderr.write(`\r\x1b[2K${truncateForColumns(raw, cols)}`);
    };

    const updateDetail = (next) => {
        const cleaned = String(next || '').trim();
        if (!cleaned || cleaned === detail) return;
        detail = cleaned;
        writeUpdateJobPatch({ status: 'running', phase: label, detail }, `${label}：${detail}（${elapsed()} 秒）`);
        if (VERBOSE_OUTPUT) return;
        if (isTty) {
            renderTty();
            return;
        }
        lastLoggedAt = performance.now();
        console.error(`[发布] ${label} · ${detail}（已用时 ${elapsed()} 秒）`);
    };

    writeUpdateJobPatch({ status: 'running', phase: label, detail: '' }, `开始${label}…`);

    let timer;
    if (VERBOSE_OUTPUT) {
        console.error(`[发布] ${label}…`);
        timer = setInterval(() => console.error(`[发布] ${label}，已用时 ${elapsed()} 秒`), heartbeatMs);
    } else if (isTty) {
        renderTty();
        timer = setInterval(() => {
            frameIdx = (frameIdx + 1) % frames.length;
            renderTty();
        }, 200);
    } else {
        console.error(`[发布] ${label}…`);
        timer = setInterval(() => {
            if (performance.now() - lastLoggedAt < heartbeatMs) return;
            lastLoggedAt = performance.now();
            console.error(`[发布] ${label}${detail ? ` · ${detail}` : ''}，已用时 ${elapsed()} 秒`);
        }, Math.max(50, Math.min(2000, heartbeatMs)));
    }
    timer.unref?.();

    try {
        const result = await run({ updateDetail });
        clearInterval(timer);
        writeUpdateJobPatch({ status: 'running', phase: label, detail }, `已完成「${label}」（${elapsed()} 秒）`);
        if (isTty) {
            process.stderr.write(`\r\x1b[2K[发布] ✓ ${label} (${elapsed()}s)\n`);
        } else {
            console.error(`[发布] 已完成「${label}」，用时 ${elapsed()} 秒`);
        }
        return result;
    } catch (err) {
        clearInterval(timer);
        writeUpdateJobPatch({ status: 'running', phase: label, detail }, `「${label}」失败（${elapsed()} 秒）`);
        if (isTty) {
            process.stderr.write(`\r\x1b[2K[发布] ✗ ${label} 失败 (${elapsed()}s)\n`);
        } else {
            console.error(`[发布] 「${label}」失败，用时 ${elapsed()} 秒`);
        }
        if (!VERBOSE_OUTPUT && err?.commandOutput && !err._outputPrinted) {
            console.error(err.commandOutput);
            err._outputPrinted = true;
        }
        throw err;
    } finally {
        clearInterval(timer);
    }
}

function runCommand(cmd, args, options = {}) {
    const useShell = process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(cmd);
    const captureOutput = !options.quiet && !VERBOSE_OUTPUT;
    const command = useShell
        ? [cmd, ...args].map(a => (/[\s"&|<>^()]/.test(a) ? `"${String(a).replace(/"/g, '\\"')}"` : String(a))).join(' ')
        : cmd;
    return new Promise((resolve, reject) => {
        const child = spawn(command, useShell ? [] : args, {
            cwd: options.cwd || REPO_ROOT,
            env: options.env || process.env,
            stdio: options.quiet ? 'ignore' : ['ignore', captureOutput ? 'pipe' : 'inherit', captureOutput ? 'pipe' : 'inherit'],
            shell: useShell,
            windowsHide: true,
        });
        const capturedLines = [];
        if (captureOutput) {
            const attachStream = (stream) => {
                if (!stream) return;
                stream.setEncoding('utf8');
                let rem = '';
                const handleLine = (rawLine) => {
                    const cleaned = stripAnsi(rawLine).trim();
                    if (!cleaned) return;
                    capturedLines.push(cleaned);
                    if (capturedLines.length > 80) capturedLines.shift();
                    const hint = extractProgressHint(cleaned);
                    if (hint) options.onProgress?.(hint);
                };
                stream.on('data', (chunk) => {
                    rem += chunk;
                    const parts = rem.split(/\r\n|\n|\r/);
                    rem = parts.pop() ?? '';
                    for (const part of parts) handleLine(part);
                });
                stream.on('end', () => {
                    if (rem) {
                        handleLine(rem);
                        rem = '';
                    }
                });
            };
            attachStream(child.stdout);
            attachStream(child.stderr);
        }
        child.once('error', reject);
        child.once('close', (code, signal) => {
            if (code === 0) {
                resolve();
                return;
            }
            const err = new Error(`Command failed (${signal || code}): ${cmd} ${args.join(' ')}`);
            if (capturedLines.length > 0) {
                err.commandOutput = capturedLines.slice(-50).join('\n');
            }
            reject(err);
        });
    });
}

async function runPnpm(args, options = {}) {
    const pnpm = await (pnpmInvocation ??= resolvePnpmInvocation());
    return runCommand(pnpm.cmd, [...pnpm.prefixArgs, ...args], options);
}

function ensureBuildDependencies() {
    return workspaceInstall ??= (async () => {
        const install = inspectInstallation(REPO_ROOT);
        if (!install.needed) return;
        await withProgress('安装所需依赖', progress => runPnpm(['install', '--frozen-lockfile', '--prod=false', '--prefer-offline'], { onProgress: progress.updateDetail }));
        const installed = inspectInstallation(REPO_ROOT);
        if (!installed.valid) throw new Error('依赖安装完成后仍缺少必要组件，请检查网络或手动执行 pnpm install。');
        fs.mkdirSync(path.dirname(install.file), { recursive: true });
        fs.writeFileSync(install.file, installed.fingerprint);
    })();
}

async function buildComponents(components, label, workspaceDir = REPO_ROOT) {
    if (workspaceDir === REPO_ROOT) await ensureBuildDependencies();
    const pnpm = await (pnpmInvocation ??= resolvePnpmInvocation());
    const env = buildEnv(pnpm.cmd);
    const args = turboArgs(workspaceDir, components);
    if (!VERBOSE_OUTPUT) args.push('--output-logs=new-only');
    return withProgress(label, progress => runCommand(process.execPath, args, { cwd: workspaceDir, env, onProgress: progress.updateDetail }));
}

function buildCore() {
    return coreBuild ??= buildComponents(['backend'], '编译服务端和游戏连接服务');
}

function assertPathIsolatedFromWorkspace(candidateDir, entryFiles, requiredPackages) {
    const resolvedCandidate = fs.realpathSync(path.resolve(candidateDir));
    const forbiddenRoots = ['core', 'packages', 'web', 'node_modules']
        .map(rel => path.join(REPO_ROOT, rel))
        .filter(p => fs.existsSync(p))
        .map(p => fs.realpathSync(p).toLowerCase());

    const checkRealPath = (targetPath, label) => {
        const real = fs.realpathSync(targetPath);
        const lower = real.toLowerCase();
        for (const root of forbiddenRoots) {
            if (lower === root || lower.startsWith(`${root}${path.sep}`.toLowerCase())) {
                throw new Error(`Isolation violation for ${label}: ${real} resolves inside mutable workspace ${root}`);
            }
        }
        return real;
    };

    for (const rel of entryFiles) {
        const abs = path.join(resolvedCandidate, rel);
        if (!fs.existsSync(abs)) {
            throw new Error(`Candidate release is missing required entry file: ${abs}`);
        }
        checkRealPath(abs, rel);
    }

    for (const pkgName of requiredPackages) {
        const pkgEntry = require.resolve(pkgName, { paths: [resolvedCandidate] });
        checkRealPath(pkgEntry, `package:${pkgName}`);
    }

    const nmDir = path.join(resolvedCandidate, 'node_modules');
    if (fs.existsSync(nmDir)) {
        const scanTopModules = (dir) => {
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                if (entry.name === '.pnpm' || entry.name === '.bin') continue;
                const full = path.join(dir, entry.name);
                if (entry.name.startsWith('@') && entry.isDirectory()) {
                    scanTopModules(full);
                    continue;
                }
                checkRealPath(full, `node_modules/${entry.name}`);
            }
        };
        scanTopModules(nmDir);
    }
}

async function deployPnpmPackage(filterName, candidateDir, onProgress, workspaceDir = REPO_ROOT) {
    const targetArg = process.platform === 'win32'
        && path.parse(candidateDir).root.toLowerCase() === path.parse(workspaceDir).root.toLowerCase()
        ? path.relative(workspaceDir, candidateDir)
        : candidateDir;

    // Across Windows drive letters pnpm --legacy cannot resolve a relative destination;
    // stage on REPO_ROOT's drive inside releases/.pnpm-staging first when needed.
    if (process.platform === 'win32'
        && path.parse(candidateDir).root.toLowerCase() !== path.parse(workspaceDir).root.toLowerCase()) {
        const staging = path.join(workspaceDir, 'releases', `.pnpm-staging-${process.pid}-${Date.now()}`);
        try {
            fs.mkdirSync(path.dirname(staging), { recursive: true });
            const relStage = path.relative(workspaceDir, staging);
            await runPnpm(['--config.prefer-offline=true', '--filter', filterName, 'deploy', '--prod', '--legacy', relStage], { cwd: workspaceDir, onProgress });
            await fs.promises.cp(staging, candidateDir, { recursive: true, dereference: true });
        } finally {
            fs.rmSync(staging, { recursive: true, force: true });
        }
        return;
    }

    await runPnpm(['--config.prefer-offline=true', '--filter', filterName, 'deploy', '--prod', '--legacy', targetArg], { cwd: workspaceDir, onProgress });
}

function createReleaseDirectory(releasesDir, releaseId) {
    fs.mkdirSync(releasesDir, { recursive: true });
    const dir = path.join(releasesDir, releaseId);
    fs.mkdirSync(dir);
    return dir;
}

function removeRelease(dir) {
    try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
        return true;
    } catch (err) {
        logUpdate(`清理 ${dir} 失败：${err.message}`);
        return false;
    }
}

async function stageRelease(releasesDir, releaseId, populate) {
    const dir = createReleaseDirectory(releasesDir, releaseId);
    try {
        await populate(dir);
        return { releaseId, dir };
    } catch (err) {
        removeRelease(dir);
        throw err;
    }
}

async function stageHostRelease(cfg, options = {}) {
    const releaseId = options.releaseId || createReleaseId('host');
    const candidateDir = createReleaseDirectory(cfg.hostReleasesDir, releaseId);
    if (options.stageFrom) {
        const src = path.resolve(options.stageFrom);
        if (!fs.existsSync(src)) throw new Error(`Host staging source does not exist: ${src}`);
        await withProgress('复制游戏连接服务', () => fs.promises.cp(src, candidateDir, { recursive: true, dereference: true }));
    } else {
        if (!options.skipBuild) {
            await buildCore();
        }
        await withProgress('打包游戏连接服务', progress => deployPnpmPackage('qq-farm-bot', candidateDir, progress.updateDetail));
        assertPathIsolatedFromWorkspace(candidateDir, ['dist/session/host.js', 'dist/session/gateway-worker.js'], ['@qq-farm-bot/session-contract']);
    }
    await runCommand(process.execPath, ['--check', path.join(candidateDir, 'dist/session/host.js')]);
    return { releaseId, dir: candidateDir };
}

async function stageWebRelease(cfg, options = {}) {
    if (!options.skipBuild && !options.stageFrom) {
        await buildComponents(['web'], '编译网页端');
    }
    const sourceDir = options.stageFrom ? path.resolve(options.stageFrom) : path.join(REPO_ROOT, 'web', 'dist');
    if (!fs.statSync(path.join(sourceDir, 'index.html'), { throwIfNoEntry: false })?.isFile()) {
        throw new Error(`Built web output missing index.html at ${sourceDir}`);
    }
    const releaseId = options.releaseId || createReleaseId('web');
    const { webRoot, fallbackRoots } = resolveWebRootInfo(cfg.runtimeDir, path.join(REPO_ROOT, 'web', 'dist'), cfg.env);
    const previousDir = [webRoot, ...fallbackRoots].find(dir => fs.existsSync(path.join(dir, 'index.html')));
    const staged = await stageRelease(cfg.webReleasesDir, releaseId, dir =>
        withProgress('保存网页端文件', () => fs.promises.cp(sourceDir, dir, {
            recursive: true, dereference: true, filter: file => file !== path.join(sourceDir, PREVIOUS_WEB_ASSETS),
        })));
    return { ...staged, previousDir };
}

function webFallbackRoots(web, removingPrevious) {
    if (!web.previousDir || web.previousDir === web.dir) return [];
    if (!removingPrevious) return [web.previousDir];
    // Open tabs may request lazy chunks after the switch. Keep only missing assets from one generation.
    const oldAssets = path.join(web.previousDir, 'assets');
    if (!fs.existsSync(oldAssets)) return [];
    const fallback = path.join(web.dir, PREVIOUS_WEB_ASSETS);
    // A rollback can select a release that previously supplied its own fallback.
    fs.rmSync(fallback, { recursive: true, force: true });
    fs.cpSync(oldAssets, path.join(fallback, 'assets'), {
        recursive: true,
        mode: fs.constants.COPYFILE_FICLONE,
        filter: file => fs.statSync(file).isDirectory() || !fs.existsSync(path.join(web.dir, 'assets', path.relative(oldAssets, file))),
    });
    return [fallback];
}

function activateReleases(cfg, { backend, web, previousBackend, keepBackups = true, restoring = false, confirmedBackendId, clearRollback = false }) {
    const { rollback: previousRollback, ...previous } = readActiveReleases(cfg);
    const next = { ...previous };
    const savedBackend = previous.backend.restoredBackup && previous.backend.active;
    const discardedBackend = previousBackend && !keepBackups && previousBackend.releaseId !== savedBackend && previousBackend.releaseId !== backend.releaseId
        ? previousBackend : null;
    if (backend) next.backend = nextReleaseSlot(previous.backend, backend.releaseId, keepBackups, discardedBackend?.releaseId, restoring, BACKEND_RELEASE_HISTORY_LIMIT);

    let discardedWeb = null;
    let pair = null;
    let pointer;
    if (web) {
        const id = web.previousDir && path.relative(cfg.webReleasesDir, web.previousDir);
        const savedWeb = previous.web.restoredBackup && previous.web.active;
        const confirmedBackend = resolveReleaseDir(cfg.backendReleasesDir, confirmedBackendId);
        if (confirmedBackend) {
            const meta = readReleaseMeta(confirmedBackend.dir);
            const oldConfirmations = Array.isArray(meta?.confirmedWebReleaseIds) ? meta.confirmedWebReleaseIds : [];
            const confirmedWebReleaseIds = oldConfirmations
                .filter(id => id !== web.releaseId && resolveReleaseDir(cfg.webReleasesDir, id));
            const nextMeta = { ...meta, releaseId: confirmedBackendId, confirmedWebReleaseIds: [web.releaseId, ...confirmedWebReleaseIds] };
            pair = { file: path.join(confirmedBackend.dir, RELEASE_META_FILENAME), meta, nextMeta };
        }
        if (!keepBackups && id !== web.releaseId && /^web-[\w.-]+$/.test(id)) {
            let replacedPairId;
            if (pair && confirmedBackendId !== savedBackend && (!pair.meta?.pairedWebReleaseId || pair.meta.pairedWebReleaseId === id)) {
                pair.nextMeta.pairedWebReleaseId = web.releaseId;
                replacedPairId = confirmedBackendId;
            }
            const refs = backendWebReferences(cfg, [discardedBackend?.releaseId, replacedPairId]);
            if (id !== savedWeb && !refs.includes(id)) discardedWeb = id;
        }
        next.web = nextReleaseSlot(previous.web, web.releaseId, keepBackups, discardedWeb, restoring);
        pointer = { releaseId: web.releaseId, webRoot: web.dir, fallbackRoots: webFallbackRoots(web, Boolean(discardedWeb)), updatedAt: Date.now() };
    }

    // Older running packages can rewrite active-releases.json when cleaning up backups.
    // Keep the explicit rollback decision in a separate file they do not manage.
    const nextRollback = restoring
        ? { backendReleaseId: next.backend.active, webReleaseId: next.web.active }
        : clearRollback ? null : previousRollback;
    // Publish the web pointer last. Both old packages remain usable if any write fails.
    let stateWritten = false;
    let pairWritten = false;
    let rollbackWritten = false;
    try {
        if (pair) {
            writeJsonAtomic(pair.file, pair.nextMeta);
            pairWritten = true;
        }
        writeJsonAtomic(cfg.activeReleasesPath, next);
        stateWritten = true;
        if (nextRollback !== previousRollback) {
            writeJsonAtomic(cfg.rollbackPinPath, nextRollback);
            rollbackWritten = true;
        }
        if (web) writeJsonAtomic(cfg.activeWebPath, pointer);
    } catch (err) {
        if (rollbackWritten) writeJsonAtomic(cfg.rollbackPinPath, previousRollback);
        if (stateWritten) writeJsonAtomic(cfg.activeReleasesPath, previous);
        if (pairWritten) {
            if (pair.meta) writeJsonAtomic(pair.file, pair.meta);
            else fs.rmSync(pair.file, { force: true });
        }
        throw err;
    }
    const backendRemoved = !discardedBackend || removeRelease(discardedBackend.dir);
    if (discardedWeb && backendRemoved) removeRelease(web.previousDir);
}

async function prepareDeploymentArtifacts(cfg, flags) {
    if (!flags.prebuilt && !flags.archive) return flags;
    const artifacts = bootstrapArtifacts || await preparePrebuiltUpdate(flags);
    cfg.env.QQ_FARM_PREBUILT = '1';
    return {
        ...flags, artifacts, 'skip-build': true,
        'stage-web-from': path.join(artifacts.root, 'web/dist'),
    };
}

async function preparePrebuiltUpdate(flags) {
    if (!flags.prebuilt || (flags.archive !== undefined && (typeof flags.archive !== 'string' || !flags.archive))) {
        throw new Error('用法：bash update.sh --prebuilt [--archive <构建压缩包.tar.gz>]');
    }
    if (flags['stage-web-from'] || flags['stage-backend-from'] || flags['stage-host-from']) {
        throw new Error('--prebuilt 和 --stage-*-from 不能同时指定');
    }
    const { unpackArchive, unpackDist, validateArtifacts } = require('./prebuilt-artifacts.cjs');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-prebuilt-'));
    process.once('exit', () => {
        try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
    });
    await withProgress(flags.archive ? '解包预构建产物' : '同步 dist 分支产物', () => {
        if (flags.archive) unpackArchive(REPO_ROOT, flags.archive, root);
        else unpackDist(REPO_ROOT, root);
    });
    await ensureBuildDependencies();
    const fingerprints = await targetFingerprints(REPO_ROOT);
    validateArtifacts(root, fingerprints);
    return { root, fingerprints };
}

function installPrebuiltBackend(candidateDir, source) {
    const { CONTRACT_PACKAGE } = require('./prebuilt-artifacts.cjs');
    const candidate = fs.realpathSync(candidateDir);
    const contractDir = fs.realpathSync(path.join(candidate, CONTRACT_PACKAGE));
    const relative = path.relative(candidate, contractDir);
    if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
        throw new Error('会话协议包指向发布目录之外');
    }
    for (const [origin, destination] of [
        ['core/dist', path.join(candidate, 'dist')],
        ['packages/session-contract/dist', path.join(contractDir, 'dist')],
    ]) {
        fs.rmSync(destination, { recursive: true, force: true });
        fs.cpSync(path.join(source, origin), destination, { recursive: true });
    }
    const client = path.join(candidate, 'client.js');
    fs.rmSync(client, { force: true });
    fs.copyFileSync(path.join(source, 'core/client.js'), client);
}

async function stageBackendRelease(cfg, options = {}) {
    const releaseId = options.releaseId || createReleaseId('backend');
    return stageRelease(cfg.backendReleasesDir, releaseId, async candidateDir => {
        if (options.stageFrom) {
            const src = path.resolve(options.stageFrom);
            if (!fs.existsSync(src)) throw new Error(`Backend staging source does not exist: ${src}`);
            await withProgress('复制服务端文件', () => fs.promises.cp(src, candidateDir, { recursive: true, dereference: true }));
        } else {
            if (!options.skipBuild) await buildCore();
            await withProgress('打包服务端', async progress => {
                await deployPnpmPackage('qq-farm-bot', candidateDir, progress.updateDetail, options.workspaceDir);
                if (options.prebuilt) installPrebuiltBackend(candidateDir, options.prebuilt);
            });
            assertPathIsolatedFromWorkspace(candidateDir, ['client.js', 'dist/core/worker.js'], ['@qq-farm-bot/session-contract']);
        }
        const entryJs = path.join(candidateDir, 'client.js');
        if (!fs.existsSync(entryJs)) {
            throw new Error(`Candidate backend missing client.js: ${entryJs}`);
        }
        await runCommand(process.execPath, ['--check', entryJs]);
    });
}

function resolveReleaseDir(baseDir, releaseId) {
    if (typeof releaseId !== 'string' || !releaseId.startsWith(path.basename(baseDir) + '-') || !/^[\w.-]+$/.test(releaseId)) return null;
    const dir = path.join(baseDir, releaseId);
    return fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() ? { releaseId, dir } : null;
}

function inspectPanelPair(cfg, releases) {
    const backendId = releases.backend.active;
    const backend = resolveReleaseDir(cfg.backendReleasesDir, backendId);
    const web = resolveReleaseDir(cfg.webReleasesDir, releases.web.active);
    const webInfo = resolveWebRootInfo(cfg.runtimeDir, path.join(REPO_ROOT, 'web', 'dist'), cfg.env);
    const meta = backend && readJsonSafe(path.join(backend.dir, RELEASE_META_FILENAME));
    const confirmedWebIds = Array.isArray(meta?.confirmedWebReleaseIds) ? meta.confirmedWebReleaseIds : [];
    const expectedWebIds = [meta?.pairedWebReleaseId, ...confirmedWebIds].filter(Boolean);
    const pinned = releases.rollback?.backendReleaseId === backendId && releases.rollback?.webReleaseId === web?.releaseId;
    const paired = backend && web && isFile(path.join(backend.dir, 'client.js')) && isFile(path.join(web.dir, 'index.html'))
        && (pinned || (meta?.releaseId === backendId && expectedWebIds.includes(web.releaseId)));
    const pointerMatches = paired && webInfo.source === 'pointer'
        && webInfo.releaseId === web.releaseId && webInfo.webRoot === web.dir;
    return {
        backend,
        web,
        webInfo,
        paired,
        pointerMatches,
        detail: `服务端 ${backendId || '无'}，配套网页 ${expectedWebIds.join(' / ') || '无记录'}，已选网页 ${releases.web.active || '无'}，实际网页 ${webInfo.releaseId || '无'}（${webInfo.webRoot}）`,
    };
}

function isFile(file) {
    return fs.statSync(file, { throwIfNoEntry: false })?.isFile() || false;
}

function readBuildStamp(dir, file) {
    const stamp = path.join(dir, 'dist', file);
    return isFile(stamp) ? fs.readFileSync(stamp, 'utf8').trim() : '';
}

function panelFingerprint(kind, dir) {
    if (!dir) return '';
    if (kind === 'web') {
        const entry = path.join(dir, 'index.html');
        if (!isFile(entry)) return '';
        const html = fs.readFileSync(entry, 'utf8');
        const links = html.matchAll(/(?:src|href)=["'](\/?assets\/[^"'?#]+)/g);
        for (const [, file] of links) {
            if (!isFile(path.resolve(dir, file.replace(/^\//, '')))) return '';
        }
        return readJsonSafe(path.join(dir, 'version.json'))?.inputHash || '';
    }
    return ['client.js', 'dist/core/worker.js'].every(file => isFile(path.join(dir, file)))
        ? readBuildStamp(dir, 'build-fingerprint') : '';
}

async function prepareCurrentPanel(cfg, pair, flags, staged) {
    await ensureBuildDependencies();
    const fingerprints = flags.artifacts?.fingerprints || await targetFingerprints(REPO_ROOT);
    const sources = {
        web: path.resolve(flags['stage-web-from'] || path.join(REPO_ROOT, 'web', 'dist')),
        backend: path.resolve(flags['stage-backend-from'] || path.join(flags.artifacts?.root || REPO_ROOT, 'core')),
    };
    const needed = ['web', 'backend'].filter(kind => panelFingerprint(kind, pair[kind]?.dir) !== fingerprints[kind]);
    const needsBuild = () => needed.filter(kind => panelFingerprint(kind, sources[kind]) !== fingerprints[kind]);
    const build = needsBuild();
    const invalidPrebuilt = kind => flags['skip-build'] || flags[`stage-${kind}-from`];
    if (build.some(invalidPrebuilt)) {
        throw new Error(`前后端发布包配对验证失败。${pair.detail}。预构建产物缺失或与当前源码不匹配（${build.filter(invalidPrebuilt).join('、')}）。`);
    }
    if (build.length) {
        await buildComponents(build, '构建当前版本的面板产物');
        const invalid = needsBuild();
        if (invalid.length) throw new Error(`构建后的面板产物与当前源码不匹配（${invalid.join('、')}）。`);
    }
    if (needed.includes('web')) {
        staged.web = await stageWebRelease(cfg, { skipBuild: true, stageFrom: flags['stage-web-from'] });
    }
    const targetWeb = staged.web || pair.web;
    if (needed.includes('backend')) {
        staged.backend = await stageBackendRelease(cfg, {
            skipBuild: true, stageFrom: flags['stage-backend-from'], prebuilt: flags.artifacts?.root,
        });
        writeBackendReleaseMeta(staged.backend, targetWeb.releaseId);
    }
    const backend = staged.backend || pair.backend;
    if (panelFingerprint('web', targetWeb.dir) !== fingerprints.web || panelFingerprint('backend', backend.dir) !== fingerprints.backend) {
        throw new Error('前后端发布包与准备时的构建指纹不一致，请重新执行启动或更新。');
    }
    const web = staged.web || (!pair.pointerMatches ? { ...targetWeb, previousDir: pair.webInfo.webRoot } : undefined);
    return { backend, web, confirmedBackendId: web && !staged.backend ? backend.releaseId : undefined, fingerprints };
}

function cleanupStaleUnixSocket(cfg, hostState) {
    if (process.platform === 'win32') return;
    if (hostState.state !== 'absent') return;
    if (fs.existsSync(cfg.socketEndpoint)) {
        if (!fs.lstatSync(cfg.socketEndpoint).isSocket()) throw new Error('IPC path is not a socket');
        fs.unlinkSync(cfg.socketEndpoint);
    }
}

function buildRoleEnv(cfg, role, releaseInfo) {
    const base = {
        ...cfg.env,
        NODE_ENV: cfg.env.NODE_ENV || 'production',
        FARM_DATA_DIR: cfg.dataDir,
        FARM_RUNTIME_DIR: cfg.runtimeDir,
        FARM_SESSION_SOCKET: cfg.socketConfigured,
        FARM_HOST_DATA_DIR: cfg.hostDataDir,
        FARM_HOST_LOG_DIR: cfg.hostLogDir,
        FARM_BACKEND_LOG_DIR: cfg.backendLogDir,
        FARM_RELEASE_ID: releaseInfo.releaseId,
        ADMIN_PORT: String(cfg.port),
    };
    if (role === 'backend') {
        base.FARM_SHARE_FILE = cfg.shareFilePath;
        base.FARM_WEB_ROOT_POINTER = cfg.activeWebPath;
        base.FARM_REPO_ROOT = cfg.repoRoot;
        base.FARM_RELEASES_DIR = cfg.releasesDir;
        base.FARM_CONTROL_MANAGED = '1';
    }
    return base;
}

function spawnDetachedService({ command, args, cwd, env, logFile, pidFile }) {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    fs.mkdirSync(path.dirname(pidFile), { recursive: true });
    const outFd = fs.openSync(logFile, 'a');
    let child;
    try {
        child = spawn(command, args, {
            cwd,
            env,
            detached: true,
            stdio: ['ignore', outFd, outFd],
            windowsHide: true,
        });
    } finally {
        fs.closeSync(outFd);
    }
    if (!child.pid) throw new Error(`Failed to spawn ${command}`);
    fs.writeFileSync(pidFile, `${child.pid}\n`, 'utf8');
    child.unref();
    return child.pid;
}

async function waitForHostReady(cfg, expectedPid = 0) {
    const deadline = Date.now() + cfg.startTimeoutMs;
    while (Date.now() < deadline) {
        if (expectedPid > 0 && !isProcessAlive(expectedPid)) {
            throw new Error(`session-host process pid=${expectedPid} exited before becoming ready`);
        }
        const host = await probeHost(cfg);
        if (host.state === 'ready' && (!expectedPid || host.pid === expectedPid)) return host;
        if (host.state === 'conflict') throw new Error(host.reason);
        await sleep(150);
    }
    throw new Error(`Timed out waiting for session-host readiness (${cfg.startTimeoutMs}ms)`);
}

async function waitForBackendReady(cfg, expectedPid, expectedHost) {
    const expectedOnlineSessionIds = expectedHost.sessions.filter(s => s.lifecycle === 'ONLINE').map(s => s.sessionId);
    const label = expectedOnlineSessionIds.length
        ? `恢复 ${expectedOnlineSessionIds.length} 个在线账号`
        : '等待服务端就绪';
    return withProgress(label, async () => {
        const deadline = Date.now() + cfg.startTimeoutMs;
        while (Date.now() < deadline) {
            if (expectedPid > 0 && !isProcessAlive(expectedPid)) {
                throw new Error(`backend process pid=${expectedPid} exited prematurely`);
            }
            const backend = await probeBackend(cfg);
            if (backend.state === 'conflict') throw new Error(backend.reason);
            if (backend.state === 'ready' && backend.pid === expectedPid && backend.hostConnected) {
                const host = await probeHost(cfg);
                if (host.state === 'ready' && host.hostInstanceId === expectedHost.hostInstanceId) {
                    const byId = new Map(host.sessions.map(s => [s.sessionId, s]));
                    const allReattached = expectedOnlineSessionIds.every((id) => {
                        const s = byId.get(id);
                        return s?.lifecycle === 'ONLINE' && s.businessState === 'ACTIVE' && s.attachedBackendId === backend.backendInstanceId;
                    });
                    if (allReattached) return backend;
                }
            }
            await sleep(150);
        }
        throw new Error(`Timed out waiting for backend HTTP & session attach readiness (${cfg.startTimeoutMs}ms)`);
    });
}

function cleanupBackendStateFiles(cfg) {
    removeStaleLock(cfg.backendLockPath);
    try {
        if (fs.existsSync(cfg.backendPidPath)) fs.unlinkSync(cfg.backendPidPath);
    } catch {}
    try {
        if (fs.existsSync(cfg.backendChildrenPath) && listAliveBackendChildren(cfg.backendChildrenPath).length === 0) {
            fs.unlinkSync(cfg.backendChildrenPath);
        }
    } catch {}
}

async function stopBackendProcess(cfg, spawnedPid = 0) {
    const backend = await probeBackend(cfg);
    if (backend.state === 'conflict') {
        throw new Error(`Refusing to stop backend on conflict: ${backend.reason}`);
    }
    const targetPids = new Set();
    if (backend.lock && isProcessAlive(backend.lock.pid, backend.lock.processStart)) targetPids.add(backend.lock.pid);
    if (spawnedPid && isProcessAlive(spawnedPid)) targetPids.add(spawnedPid);
    if (backend.pidFile && isProcessAlive(backend.pidFile) && !targetPids.has(backend.pidFile)) {
        throw new Error('Backend PID file points to a live process without matching writer ownership');
    }

    for (const pid of targetPids) {
        try { process.kill(pid, 'SIGTERM'); } catch {}
    }

    const deadline = Date.now() + cfg.stopTimeoutMs;
    while (Date.now() < deadline) {
        const mainAlive = [...targetPids].some(pid => isProcessAlive(pid));
        const childrenAlive = listAliveBackendChildren(cfg.backendChildrenPath);
        const lock = readLockMetadata(cfg.backendLockPath);
        const lockHeld = Boolean(lock && isProcessAlive(lock.pid, lock.processStart));
        if (!mainAlive && childrenAlive.length === 0 && !lockHeld) {
            cleanupBackendStateFiles(cfg);
            return { stopped: true, forced: false };
        }
        await sleep(100);
    }

    for (const pid of targetPids) {
        if (isProcessAlive(pid)) {
            try { process.kill(pid, 'SIGKILL'); } catch {}
        }
    }
    for (const child of listAliveBackendChildren(cfg.backendChildrenPath)) {
        try { process.kill(child.pid, 'SIGKILL'); } catch {}
    }
    const afterKillDeadline = Date.now() + 3000;
    while (Date.now() < afterKillDeadline) {
        const mainAlive = [...targetPids].some(pid => isProcessAlive(pid));
        const childrenAlive = listAliveBackendChildren(cfg.backendChildrenPath);
        const lock = readLockMetadata(cfg.backendLockPath);
        if (!mainAlive && childrenAlive.length === 0 && !isProcessAlive(lock?.pid, lock?.processStart)) {
            cleanupBackendStateFiles(cfg);
            return { stopped: true, forced: true };
        }
        await sleep(100);
    }
    throw new Error('Backend or its workers are still running after the stop timeout');
}

async function stopHostProcess(cfg) {
    const host = await probeHost(cfg);
    if (host.state === 'conflict') {
        throw new Error(`Refusing to stop session-host on conflict: ${host.reason}`);
    }
    if (host.state === 'absent') {
        cleanupStaleUnixSocket(cfg, host);
        removeStaleLock(cfg.hostLockPath);
        try { if (fs.existsSync(cfg.hostPidPath)) fs.unlinkSync(cfg.hostPidPath); } catch {}
        return { stopped: true, forced: false };
    }
    const targetPid = host.pid || host.lock?.pid || host.pidFile;
    if (targetPid && (!host.lock || host.lock.pid !== targetPid || !isProcessAlive(targetPid, host.lock.processStart))) {
        throw new Error('Host PID file points to a live process without matching host ownership');
    }
    const targetAlive = () => isProcessAlive(targetPid, host.lock?.processStart);
    if (targetAlive()) {
        try { process.kill(targetPid, 'SIGTERM'); } catch {}
    }
    const deadline = Date.now() + cfg.stopTimeoutMs;
    while (Date.now() < deadline) {
        const lock = readLockMetadata(cfg.hostLockPath);
        const alive = targetAlive() || isProcessAlive(lock?.pid, lock?.processStart);
        if (!alive) {
            removeStaleLock(cfg.hostLockPath);
            try { if (fs.existsSync(cfg.hostPidPath)) fs.unlinkSync(cfg.hostPidPath); } catch {}
            return { stopped: true, forced: false };
        }
        await sleep(100);
    }
    if (targetAlive()) {
        try { process.kill(targetPid, 'SIGKILL'); } catch {}
        const afterKillDeadline = Date.now() + 2000;
        while (Date.now() < afterKillDeadline && targetAlive()) {
            await sleep(100);
        }
    }
    const lock = readLockMetadata(cfg.hostLockPath);
    if (targetAlive() || isProcessAlive(lock?.pid, lock?.processStart)) {
        throw new Error('Session host is still running after the stop timeout');
    }
    removeStaleLock(cfg.hostLockPath);
    try { if (fs.existsSync(cfg.hostPidPath)) fs.unlinkSync(cfg.hostPidPath); } catch {}
    return { stopped: true, forced: true };
}

function pruneOldReleases(releasesDir, slotState, keepCount = RELEASE_HISTORY_LIMIT, references = []) {
    if (!fs.existsSync(releasesDir)) return;
    const pinned = new Set([slotState?.active, slotState?.previous, ...references]);
    for (const id of (slotState?.history || []).slice(0, keepCount)) pinned.add(id);
    for (const entry of fs.readdirSync(releasesDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        if (entry.name.startsWith('.')) continue;
        if (pinned.has(entry.name)) continue;
        try { fs.rmSync(path.join(releasesDir, entry.name), { recursive: true, force: true }); } catch {}
    }
}

function backendWebReferences(cfg, exclude = []) {
    const backends = fs.existsSync(cfg.backendReleasesDir)
        ? fs.readdirSync(cfg.backendReleasesDir, { withFileTypes: true })
            .filter(entry => entry.isDirectory() && entry.name.startsWith('backend-') && !exclude.includes(entry.name))
            .map(entry => entry.name)
        : [];
    return pairedWebReleases(cfg.backendReleasesDir, backends);
}

function pruneWebReleases(cfg) {
    const refs = backendWebReferences(cfg);
    const web = resolveWebRootInfo(cfg.runtimeDir, path.join(REPO_ROOT, 'web/dist'), cfg.env);
    for (const dir of [web.webRoot, ...web.fallbackRoots]) refs.push(path.relative(cfg.webReleasesDir, dir));
    pruneOldReleases(cfg.webReleasesDir, readActiveReleases(cfg).web, RELEASE_HISTORY_LIMIT, refs);
}

function parseFlags(args) {
    const positional = [];
    const flags = {};
    for (let i = 0; i < args.length; i += 1) {
        const arg = args[i];
        if (arg === '-h') {
            flags.h = true;
            continue;
        }
        if (arg === '-v') {
            flags.verbose = true;
            continue;
        }
        if (!arg.startsWith('--')) {
            positional.push(arg);
            continue;
        }
        const eqIdx = arg.indexOf('=');
        if (eqIdx > 0) {
            flags[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1);
            continue;
        }
        const key = arg.slice(2);
        const next = args[i + 1];
        if (['release', 'web-release', 'commit', 'archive', 'stage-host-from', 'stage-backend-from', 'stage-web-from'].includes(key) && next && !next.startsWith('-')) {
            flags[key] = next;
            i += 1;
        } else {
            flags[key] = true;
        }
    }
    return { positional, flags };
}

function withDeployLock(cfg, fn) {
    const handle = acquireExclusiveLock(cfg.deployLockPath, {
        role: 'deploy',
        instanceId: `deploy_${process.pid}`,
        nonce: crypto.randomUUID(),
    });
    return Promise.resolve()
        .then(() => fn(handle))
        .finally(() => {
            try { handle.release(); } catch {}
        });
}

async function followLogs(cfg) {
    const hostLog = path.join(cfg.hostLogDir, 'session-host.log');
    const backendLog = path.join(cfg.backendLogDir, 'service.log');
    const seen = new Map([[hostLog, 0], [backendLog, 0]]);
    for (const file of seen.keys()) {
        if (fs.existsSync(file)) {
            const stat = fs.statSync(file);
            const start = Math.max(0, stat.size - 4096);
            seen.set(file, stat.size);
            const fd = fs.openSync(file, 'r');
            const buf = Buffer.alloc(stat.size - start);
            fs.readSync(fd, buf, 0, buf.length, start);
            fs.closeSync(fd);
            if (buf.length > 0) process.stdout.write(buf.toString('utf8'));
        }
    }
    let stopped = false;
    const stopTail = () => { stopped = true; };
    process.on('SIGINT', stopTail);
    process.on('SIGTERM', stopTail);
    console.log('Following logs (Ctrl-C only exits log viewer; services keep running)...');
    while (!stopped) {
        for (const [file, offset] of seen.entries()) {
            if (!fs.existsSync(file)) continue;
            const size = fs.statSync(file).size;
            if (size < offset) {
                seen.set(file, 0);
                continue;
            }
            if (size > offset) {
                const len = size - offset;
                const fd = fs.openSync(file, 'r');
                const buf = Buffer.alloc(len);
                fs.readSync(fd, buf, 0, len, offset);
                fs.closeSync(fd);
                process.stdout.write(buf.toString('utf8'));
                seen.set(file, size);
            }
        }
        await sleep(300);
    }
}

async function startHostForBackend(cfg, releases, backend, flags) {
    cleanupStaleUnixSocket(cfg, { state: 'absent' });
    let hostRel = resolveReleaseDir(cfg.hostReleasesDir, releases.host.active);
    const ipcVersion = readReleaseIpcVersion(backend.dir);
    const hostFingerprint = readBuildStamp(backend.dir, 'host-fingerprint');
    if (!ipcVersion) throw new Error('服务端发布包缺少游戏连接协议版本。');
    if (!hostRel || readReleaseIpcVersion(hostRel.dir) !== ipcVersion || !isFile(path.join(hostRel.dir, 'dist/session/host.js'))
        || (hostFingerprint && readBuildStamp(hostRel.dir, 'host-fingerprint') !== hostFingerprint)) {
        hostRel = await stageHostRelease(cfg, { stageFrom: flags['stage-host-from'] || backend.dir });
        if (readReleaseIpcVersion(hostRel.dir) !== ipcVersion) {
            removeRelease(hostRel.dir);
            throw new Error('游戏连接服务发布包与目标服务端的协议版本不一致。');
        }
    }
    const hostPid = spawnDetachedService({
        command: process.execPath,
        args: [path.join(hostRel.dir, 'dist/session/host.js')],
        cwd: hostRel.dir,
        env: buildRoleEnv(cfg, 'host', hostRel),
        logFile: path.join(cfg.hostLogDir, 'service.log'),
        pidFile: cfg.hostPidPath,
    });
    const host = await withProgress('启动游戏连接服务', () => waitForHostReady(cfg, hostPid));
    if (hostRel.releaseId !== releases.host.active) {
        const recorded = recordActiveRelease(cfg, 'host', hostRel.releaseId);
        pruneOldReleases(cfg.hostReleasesDir, recorded.host, 2);
    }
    return host;
}

async function deployCurrentPanel(cfg, flags, { explicitUpdate = false } = {}) {
    const releases = readActiveReleases(cfg);
    const pair = inspectPanelPair(cfg, explicitUpdate ? { ...releases, rollback: null } : releases);
    const rollback = !explicitUpdate && releases.rollback;
    const keepBackups = readBackupEnabled(cfg.runtimeDir);
    const staged = {};
    let startedHost;
    try {
        let panel;
        if (rollback) {
            if (!pair.paired || rollback.backendReleaseId !== pair.backend?.releaseId || rollback.webReleaseId !== pair.web?.releaseId) {
                throw new Error(`回滚版本的发布包配对验证失败。${pair.detail}。请执行 bash ./update.sh all 切换到当前代码。`);
            }
            panel = {
                backend: pair.backend,
                web: !pair.pointerMatches ? { ...pair.web, previousDir: pair.webInfo.webRoot } : undefined,
            };
            logUpdate(`使用回滚后的服务端 ${pair.backend.releaseId} 和网页端 ${pair.web.releaseId}。`);
        } else {
            panel = await prepareCurrentPanel(cfg, pair, flags, staged);
        }

        let host = await probeHost(cfg);
        let running = await probeBackend(cfg);
        if (host.state === 'conflict') throw new Error(`Host conflict: ${host.reason}`);
        if (running.state === 'conflict') throw new Error(`Backend conflict: ${running.reason}`);
        if (host.state === 'starting') throw new Error(`session-host already exists (pid=${host.pid}) but IPC is not ready yet; wait and inspect status.`);
        if (host.state === 'absent') {
            if (running.state !== 'absent') {
                await withProgress('停止未连接游戏服务的后端', () => stopBackendProcess(cfg));
                running = { state: 'absent' };
            }
            host = await startHostForBackend(cfg, releases, panel.backend, flags);
            startedHost = host;
        } else {
            if (panel.fingerprints) {
                const hostRel = resolveReleaseDir(cfg.hostReleasesDir, host.releaseId);
                const hash = hostRel ? readBuildStamp(hostRel.dir, 'host-fingerprint') : '';
                const maintenance = hash === panel.fingerprints.host ? '' : hostMaintenanceMessage(hash ? 'changed' : 'unknown');
                if (maintenance) logUpdate(maintenance);
            }
            if (running.state === 'starting') running = await waitForBackendReady(cfg, running.pid, host);
        }

        const options = { web: panel.web, confirmedBackendId: panel.confirmedBackendId, keepBackups, clearRollback: explicitUpdate };
        if (!explicitUpdate || running.state !== 'ready' || !running.hostConnected || running.releaseId !== panel.backend.releaseId) {
            const backend = await swapBackendToRelease(cfg, panel.backend, host, options);
            logUpdate(`面板服务已启动（后端 pid=${backend.pid}，游戏连接服务 pid=${host.pid}）。`);
        } else if (panel.web || releases.rollback) {
            activateReleases(cfg, options);
            logUpdate(panel.web ? '网页端已切换至当前版本。' : '已恢复当前版本。');
        } else {
            logUpdate('已运行当前版本。');
        }
        if (keepBackups) {
            const recorded = readActiveReleases(cfg);
            if (staged.backend) pruneOldReleases(cfg.backendReleasesDir, recorded.backend, BACKEND_RELEASE_HISTORY_LIMIT);
            if (staged.web) pruneWebReleases(cfg);
        }
        return 0;
    } catch (err) {
        const recorded = readActiveReleases(cfg);
        const current = readLockMetadata(cfg.backendLockPath);
        const backendAlive = isProcessAlive(readPidFile(cfg.backendPidPath));
        const pendingWeb = readJsonSafe(cfg.activeWebPath)?.releaseId;
        const unconfirmedBackend = backendAlive && !current?.releaseId;
        if (staged.backend && !unconfirmedBackend && current?.releaseId !== staged.backend.releaseId && recorded.backend.active !== staged.backend.releaseId) {
            removeRelease(staged.backend.dir);
        }
        if (staged.web && pendingWeb !== staged.web.releaseId && recorded.web.active !== staged.web.releaseId) {
            removeRelease(staged.web.dir);
        }
        if (startedHost && !backendAlive) {
            const host = await probeHost(cfg);
            if (host.state === 'ready' && host.hostInstanceId === startedHost.hostInstanceId && !host.sessions.length) {
                await stopHostProcess(cfg).catch(stopError => console.error(stopError.message));
            }
        }
        throw err;
    }
}

async function cmdStart(cfg, flags) {
    if (flags.rebuild || flags['force-build']) {
        console.error('已移除 start --rebuild/--force-build。请运行 bash ./start.sh 自动准备当前版本。');
        return 1;
    }
    const exitCode = await withDeployLock(cfg, async () => deployCurrentPanel(cfg, await prepareDeploymentArtifacts(cfg, flags)));
    if (flags.follow) await followLogs(cfg);
    return exitCode;
}

async function cmdStatus(cfg, flags) {
    const host = await probeHost(cfg);
    const backend = await probeBackend(cfg);
    const releases = readActiveReleases(cfg);
    const webInfo = resolveWebRootInfo(cfg.runtimeDir, path.join(REPO_ROOT, 'web', 'dist'), cfg.env);
    const payload = {
        ok: host.state !== 'conflict' && backend.state !== 'conflict',
        host: {
            state: host.state,
            pid: host.pid || 0,
            hostInstanceId: host.hostInstanceId || '',
            releaseId: host.releaseId || '',
            ipcVersion: host.ipcVersion || 0,
            reason: host.reason || '',
        },
        backend: {
            state: backend.state,
            pid: backend.pid || 0,
            backendInstanceId: backend.backendInstanceId || '',
            releaseId: backend.releaseId || '',
            hostConnected: Boolean(backend.hostConnected),
            aliveChildrenCount: backend.aliveChildren?.length || 0,
            reason: backend.reason || '',
        },
        sessions: host.sessions || [],
        releases,
        web: webInfo,
        locks: {
            deploy: readLockMetadata(cfg.deployLockPath),
            host: readLockMetadata(cfg.hostLockPath),
            backend: readLockMetadata(cfg.backendLockPath),
        },
    };
    if (flags.json) {
        console.log(JSON.stringify(payload, null, 2));
    } else {
        console.log(`session-host : ${payload.host.state} (pid=${payload.host.pid || '-'}, instance=${payload.host.hostInstanceId || '-'}, release=${payload.host.releaseId || '-'})`);
        console.log(`backend      : ${payload.backend.state} (pid=${payload.backend.pid || '-'}, instance=${payload.backend.backendInstanceId || '-'}, release=${payload.backend.releaseId || '-'}, hostConnected=${payload.backend.hostConnected})`);
        console.log(`webRoot      : ${webInfo.webRoot} (release=${webInfo.releaseId || '-'}, source=${webInfo.source})`);
        console.log(`sessions     : ${payload.sessions.length} (${payload.sessions.map(s => `${s.accountId}:${s.lifecycle}/${s.businessState}`).join(', ') || 'none'})`);
    }
    return 0;
}

async function swapBackendToRelease(cfg, targetRel, expectedHost, options = {}) {
    const hostState = await probeHost(cfg);
    if (hostState.state !== 'ready' || hostState.hostInstanceId !== expectedHost.hostInstanceId) {
        throw new Error('构建期间会话宿主已改变，请重新执行更新。');
    }
    const prevRunningId = (await probeBackend(cfg)).releaseId;
    const prevRel = resolveReleaseDir(cfg.backendReleasesDir, prevRunningId || readActiveReleases(cfg).backend.active);

    assertBackendIpc(targetRel.dir, hostState);

    const { web } = options;
    const previousPointer = web && fs.existsSync(cfg.activeWebPath) ? fs.readFileSync(cfg.activeWebPath) : null;
    await withProgress('停止旧版服务', () => stopBackendProcess(cfg));

    const backendLogFile = path.join(cfg.backendLogDir, 'service.log');
    let newPid = 0;
    let pointerChanged = false;
    try {
        if (web) {
            writeJsonAtomic(cfg.activeWebPath, {
                releaseId: web.releaseId,
                webRoot: web.dir,
                fallbackRoots: webFallbackRoots(web, false),
                updatedAt: Date.now(),
            });
            pointerChanged = true;
        }
        newPid = spawnDetachedService({
            command: process.execPath,
            args: [path.join(targetRel.dir, 'client.js')],
            cwd: targetRel.dir,
            env: buildRoleEnv(cfg, 'backend', targetRel),
            logFile: backendLogFile,
            pidFile: cfg.backendPidPath,
        });
        const backend = await waitForBackendReady(cfg, newPid, hostState);
        activateReleases(cfg, { backend: targetRel, previousBackend: prevRel, ...options });
        return backend;
    } catch (err) {
        if (newPid) await stopBackendProcess(cfg, newPid);
        if (pointerChanged) {
            if (previousPointer) writeFileAtomic(cfg.activeWebPath, previousPointer);
            else fs.rmSync(cfg.activeWebPath, { force: true });
        }
        if (prevRunningId && prevRel) {
            logUpdate(`切换失败，正在恢复原服务端：${err.message}`);
            const rbPid = spawnDetachedService({
                command: process.execPath,
                args: [path.join(prevRel.dir, 'client.js')],
                cwd: prevRel.dir,
                env: buildRoleEnv(cfg, 'backend', prevRel),
                logFile: backendLogFile,
                pidFile: cfg.backendPidPath,
            });
            await waitForBackendReady(cfg, rbPid, hostState);
        }
        throw err;
    }
}

function assertBackendIpc(dir, host) {
    const ipc = readReleaseIpcVersion(dir);
    if (ipc !== host.ipcVersion) {
        throw new Error(`服务端与在线的游戏连接服务不兼容（所需协议版本 ${ipc || '未知'}，在线版本 ${host.ipcVersion}），已取消切换。`);
    }
}

async function cmdUpdate(cfg, positional, flags) {
    const target = (positional[0] || 'all').toLowerCase();
    if (!['all', 'backend', 'web'].includes(target)) {
        throw new Error(`Unsupported update target: ${target}. Use all, backend, or web.`);
    }

    return withDeployLock(cfg, async () => {
        flags = await prepareDeploymentArtifacts(cfg, flags);
        if (target === 'all' || readActiveReleases(cfg).rollback) {
            return deployCurrentPanel(cfg, flags, { explicitUpdate: true });
        }
        const keepBackups = readBackupEnabled(cfg.runtimeDir);
        const requested = [target];
        const fromSource = requested.filter(key => !flags['skip-build'] && !flags[`stage-${key}-from`]);
        let running;
        let fingerprints;
        let selected = requested;
        if (fromSource.length) {
            await ensureBuildDependencies();
            fingerprints = await targetFingerprints(REPO_ROOT);
            running = runningComponents(cfg);
            const plan = compareComponents(fingerprints, running);
            selected = requested.filter(key => !fromSource.includes(key) || plan[key]);
            const maintenance = hostMaintenanceMessage(plan.host);
            if (maintenance) logUpdate(maintenance);
        }
        if (!selected.length) {
            const components = target === 'web' ? '网页端' : '服务端';
            logUpdate(`${components}无需更新。`);
            return 0;
        }
        const host = selected.includes('backend') ? await probeHost(cfg) : null;
        if (host && host.state !== 'ready') {
            throw new Error(`无法更新服务端：游戏连接服务当前未就绪（${host.reason || '请先执行 bash ./start.sh 启动服务'}）。`);
        }
        const build = selected.filter(key => fromSource.includes(key));
        if (build.length) {
            await buildComponents(
                build,
                target === 'web' ? '编译网页端' : '编译服务端',
            );
        }
        if (host && !flags.artifacts) assertBackendIpc(path.resolve(flags['stage-backend-from'] || path.join(REPO_ROOT, 'core')), host);
        let web;
        let backend;
        try {
            if (selected.includes('web')) web = await stageWebRelease(cfg, { skipBuild: true, stageFrom: flags['stage-web-from'] });
            if (host) {
                backend = await stageBackendRelease(cfg, {
                    skipBuild: true, stageFrom: flags['stage-backend-from'], prebuilt: flags.artifacts?.root,
                });
                const matchingWebId = fromSource.includes('backend') && running.web.hash === fingerprints.web ? running.web.id : '';
                writeBackendReleaseMeta(backend, web?.releaseId || matchingWebId);
                const beforeSwap = await probeHost(cfg);
                if (beforeSwap.state !== 'ready' || beforeSwap.hostInstanceId !== host.hostInstanceId) {
                    throw new Error('准备新版期间，游戏连接服务发生了变化，已取消切换。');
                }
                await swapBackendToRelease(cfg, backend, beforeSwap, { web, keepBackups });
            } else {
                const confirmedBackendId = fromSource.includes('web') && running.backend?.hash === fingerprints.backend
                    ? running.backend.id : undefined;
                activateReleases(cfg, { web, keepBackups, confirmedBackendId });
            }
        } catch (err) {
            // A failed stop may leave the candidate backend running with its paired web files.
            const recorded = readActiveReleases(cfg);
            if (!backend || (readLockMetadata(cfg.backendLockPath)?.releaseId !== backend.releaseId && recorded.backend.active !== backend.releaseId)) {
                if (backend) removeRelease(backend.dir);
                if (web && web.releaseId !== recorded.web.active) removeRelease(web.dir);
            }
            throw err;
        }
        if (keepBackups) {
            if (backend) pruneOldReleases(cfg.backendReleasesDir, readActiveReleases(cfg).backend, BACKEND_RELEASE_HISTORY_LIMIT);
            if (web) pruneWebReleases(cfg);
        }
        if (backend) logUpdate('服务端已切换至新版，游戏连接保持在线。');
        if (web) logUpdate('网页端已切换至新版。');
        if (!keepBackups) logUpdate('已关闭备份，本次更新不新增历史版本。');
        return 0;
    });
}

function logUpdate(message) {
    console.log(message);
    writeUpdateJobPatch({}, message);
}

async function cmdStop(cfg, positional) {
    const target = (positional[0] || '').toLowerCase();
    if (!target || !['backend', 'host', 'all'].includes(target)) {
        console.error('Usage: bash ./stop.sh <backend|host|all>');
        console.error('为避免误断游戏连接，请指定要停止的服务：');
        console.error('  bash ./stop.sh backend  只停后端，游戏挂机保持在线');
        console.error('  bash ./stop.sh all      全部停止（后端 + 会话宿主，会断开游戏）');
        console.error('  bash ./stop.sh host     只停会话宿主（会断开游戏）');
        return 1;
    }

    await withDeployLock(cfg, async () => {
        if (target === 'backend' || target === 'all') {
            await withProgress('停止面板服务', () => stopBackendProcess(cfg));
        }
        if (target === 'host' || target === 'all') {
            await withProgress('停止游戏连接服务', () => stopHostProcess(cfg));
        }
    });
    if (target === 'backend') {
        console.log('后端已停止，游戏连接仍在会话宿主中保持在线。');
    } else if (target === 'host') {
        console.log('会话宿主已停止，在线游戏连接已断开。');
    } else {
        console.log('全部服务已停止，在线游戏连接已断开。');
    }
    return 0;
}

function resolveGitRollbackCommit(value) {
    const commit = typeof value === 'string' ? value.toLowerCase() : '';
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) {
        throw new Error('请使用 bash ./rollback.sh git --commit <完整提交号>。');
    }
    const gitRead = (args) => {
        const result = spawnSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true });
        return result.status === 0 ? result.stdout.trim() : '';
    };
    const upstream = gitRead(['rev-parse', '--symbolic-full-name', '@{upstream}']);
    if (!upstream.startsWith('refs/remotes/')) {
        throw new Error('当前分支没有配置远程跟踪分支，无法按 Git 提交回滚。');
    }
    const tip = gitRead(['rev-parse', '--verify', `${upstream}^{commit}`]);
    const distance = tip && gitRead(['rev-list', '--count', '--first-parent', `${commit}..${tip}`, '--']);
    if (!/^\d+$/.test(distance) || gitRead(['rev-parse', '--verify', `${tip}~${distance}`]) !== commit) {
        throw new Error('该提交不在当前远程跟踪分支的主线历史中。');
    }
    const [shortCommit, commitSubject = ''] = gitRead(['log', '-1', '--format=%h%n%s', commit, '--']).split(/\r?\n/);
    return { commit, shortCommit: shortCommit || commit.slice(0, 8), commitSubject };
}

async function withGitRollbackWorkspace(cfg, commit, prepare) {
    fs.mkdirSync(cfg.releasesDir, { recursive: true });
    const parent = fs.realpathSync(cfg.releasesDir);
    const workspace = fs.mkdtempSync(path.join(parent, '.git-rollback-'));
    let registered = false;
    try {
        await withProgress('检出目标 Git 提交', progress =>
            runCommand('git', ['-c', 'core.longpaths=true', 'worktree', 'add', '--detach', workspace, commit], { onProgress: progress.updateDetail }));
        registered = true;
        return await prepare(workspace);
    } finally {
        if (registered || fs.existsSync(path.join(workspace, '.git'))) {
            try {
                await runCommand('git', ['-c', 'core.longpaths=true', 'worktree', 'remove', '--force', workspace]);
            } catch (err) {
                logUpdate(`Git 清理临时工作树失败，将尝试删除残留目录：${err.message}`);
            }
        }
        try {
            if (fs.existsSync(workspace) && path.dirname(fs.realpathSync(workspace)) === parent) {
                fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
            }
        } catch (err) {
            logUpdate(`清理临时 Git 工作目录失败：${err.message}`);
        }
    }
}

async function prepareGitRollbackArtifacts(workspace) {
    if (!isFile(path.join(workspace, 'pnpm-lock.yaml')) || !isFile(path.join(workspace, 'packages/session-contract/package.json'))) {
        throw new Error('目标提交缺少安装所需的锁文件或会话协议，无法在线回滚。');
    }
    await withProgress('安装目标提交的构建依赖', progress =>
        runPnpm(['install', '--frozen-lockfile', '--prod=false', '--prefer-offline'], { cwd: workspace, onProgress: progress.updateDetail }));

    const sources = { web: path.join(workspace, 'web', 'dist'), backend: path.join(workspace, 'core') };
    if (isFile(path.join(workspace, 'node_modules/turbo/bin/turbo'))) {
        const fingerprints = await targetFingerprints(workspace);
        const build = ['web', 'backend'].filter(kind => panelFingerprint(kind, sources[kind]) !== fingerprints[kind]);
        if (build.length) {
            await buildComponents(build, '构建目标提交的面板产物', workspace);
        }
        if (!isFile(path.join(workspace, 'packages/session-contract/dist/index.js'))) {
            await buildComponents(['contract'], '构建目标提交的会话协议', workspace);
        }
        return { sources, fingerprints };
    }

    // Older builds do not stamp their artifacts. Build from a clean set of generated files.
    for (const rel of ['core/client.js', 'core/dist', 'web/dist', 'packages/session-contract/dist']) {
        const file = path.join(workspace, rel);
        const parent = fs.realpathSync(path.dirname(file));
        const relative = path.relative(workspace, parent);
        if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
            throw new Error(`目标提交的构建目录不在临时工作目录中：${rel}`);
        }
        fs.rmSync(path.join(parent, path.basename(file)), { recursive: true, force: true });
    }
    await withProgress('构建目标提交的前后端', progress =>
        runPnpm(['run', 'build'], { cwd: workspace, onProgress: progress.updateDetail }));
    return { sources };
}

function assertGitRollbackReleaseIsolated(dir) {
    const root = fs.realpathSync(dir);
    const pending = [root];
    while (pending.length) {
        const parent = pending.pop();
        for (const entry of fs.readdirSync(parent, { withFileTypes: true })) {
            const file = path.join(parent, entry.name);
            if (entry.isDirectory()) pending.push(file);
            if (entry.isSymbolicLink()) {
                const relative = path.relative(root, fs.realpathSync(file));
                if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
                    throw new Error(`目标服务端包仍依赖包外文件：${file}`);
                }
            }
        }
    }
}

async function cmdRollbackGit(cfg, commit) {
    return withDeployLock(cfg, async () => {
        const revision = resolveGitRollbackCommit(commit);
        const host = await probeHost(cfg);
        if (host.state !== 'ready') {
            throw new Error(`游戏连接服务尚未就绪（${host.state}），无法在线回滚。`);
        }
        const running = await probeBackend(cfg);
        if (running.state !== 'ready' && running.state !== 'absent') {
            throw new Error(`服务端尚未就绪（${running.state}），无法在线回滚。`);
        }
        const releases = readActiveReleases(cfg);
        const active = resolveReleaseDir(cfg.backendReleasesDir, running.releaseId || releases.backend.active);
        const baseline = active && readReleaseVersions(active.dir);
        if (!baseline) throw new Error('无法读取当前运行版本的兼容性信息，已取消回滚。');
        const keepBackups = readBackupEnabled(cfg.runtimeDir);
        let web;
        let backend;
        try {
            await withGitRollbackWorkspace(cfg, revision.commit, async (workspace) => {
                const { sources, fingerprints } = await prepareGitRollbackArtifacts(workspace);
                web = await stageWebRelease(cfg, {
                    stageFrom: sources.web,
                    releaseId: createReleaseId('web', revision.shortCommit),
                });
                backend = await stageBackendRelease(cfg, {
                    skipBuild: true,
                    workspaceDir: workspace,
                    releaseId: createReleaseId('backend', revision.shortCommit),
                });
                assertGitRollbackReleaseIsolated(backend.dir);
                if (fingerprints && (panelFingerprint('web', web.dir) !== fingerprints.web
                    || panelFingerprint('backend', backend.dir) !== fingerprints.backend)) {
                    throw new Error('已准备的前后端产物与目标 Git 提交不一致，已取消回滚。');
                }
                const compat = compareReleaseVersions(readReleaseVersions(backend.dir), baseline, host.ipcVersion);
                if (!compat.compatible) throw new Error(`拒绝回滚至不兼容版本：${compat.reasons.join('；')}`);
                writeBackendReleaseMeta(backend, web.releaseId, revision);
            });
            await swapBackendToRelease(cfg, backend, host, { web, keepBackups, restoring: true });
        } catch (err) {
            const recorded = readActiveReleases(cfg);
            const current = readLockMetadata(cfg.backendLockPath);
            const unconfirmedBackend = isProcessAlive(readPidFile(cfg.backendPidPath)) && !current?.releaseId;
            if (backend && !unconfirmedBackend && current?.releaseId !== backend.releaseId && recorded.backend.active !== backend.releaseId) {
                removeRelease(backend.dir);
            }
            if (web && readJsonSafe(cfg.activeWebPath)?.releaseId !== web.releaseId && recorded.web.active !== web.releaseId) {
                removeRelease(web.dir);
            }
            throw err;
        }
        logUpdate(`已回滚到 Git 提交 ${revision.shortCommit}，网页端和服务端已切换。`);
        return 0;
    });
}

function getRollbackWebRelease(cfg, releaseId) {
    if (typeof releaseId !== 'string' || !/^web-[\w.-]+$/.test(releaseId)) {
        throw new Error('缺少对应的前端版本。可单独回滚后端，或使用 --web-release 指定前端版本。');
    }
    const release = resolveReleaseDir(cfg.webReleasesDir, releaseId);
    if (!release || !isFile(path.join(release.dir, 'index.html'))) {
        throw new Error(`Target web release missing: ${releaseId}`);
    }
    const { webRoot, fallbackRoots } = resolveWebRootInfo(cfg.runtimeDir, path.join(REPO_ROOT, 'web', 'dist'), cfg.env);
    const previousDir = [webRoot, ...fallbackRoots].find(dir => isFile(path.join(dir, 'index.html')));
    return { ...release, previousDir };
}

async function cmdRollback(cfg, positional, flags) {
    const target = (positional[0] || 'backend').toLowerCase();
    if (target === 'git') return cmdRollbackGit(cfg, flags.commit);
    if (!['all', 'backend', 'web'].includes(target)) {
        throw new Error(`Unsupported rollback target: ${target}. Use all, backend, web, or git --commit <sha>.`);
    }
    return withDeployLock(cfg, async () => {
        const keepBackups = readBackupEnabled(cfg.runtimeDir);
        const releases = readActiveReleases(cfg);
        const slot = target === 'web' ? (releases.web || {}) : (releases.backend || {});
        const targetId = typeof flags.release === 'string' && flags.release ? flags.release : slot.previous;
        if (!targetId) {
            throw new Error(`No previous ${target === 'all' ? 'backend' : target} release recorded to roll back to (pass --release <id>).`);
        }
        if (target === 'web') {
            const backend = resolveReleaseDir(cfg.backendReleasesDir, releases.backend.active);
            const lock = readLockMetadata(cfg.backendLockPath);
            if (!backend || !isFile(path.join(backend.dir, 'client.js'))
                || (lock && isProcessAlive(lock.pid, lock.processStart) && lock.releaseId !== backend.releaseId)) {
                throw new Error('无法确认当前服务端发布包，请配套回滚前后端。');
            }
            activateReleases(cfg, { web: getRollbackWebRelease(cfg, targetId), keepBackups, restoring: true });
            console.log(`Rolled back web to ${targetId}.`);
            return 0;
        }
        if (typeof targetId !== 'string' || !/^backend-[\w.-]+$/.test(targetId)) {
            throw new Error('无效的后端发布目录名称');
        }
        const host = await probeHost(cfg);
        if (host.state !== 'ready') throw new Error(`session-host is ${host.state}; cannot attach rolled-back backend.`);
        const rel = resolveReleaseDir(cfg.backendReleasesDir, targetId);
        if (!rel) throw new Error(`Target backend release missing: ${targetId}`);

        const activeId = readLockMetadata(cfg.backendLockPath)?.releaseId || releases.backend?.active;
        const currentDir = activeId ? resolveReleaseDir(cfg.backendReleasesDir, activeId)?.dir : path.join(REPO_ROOT, 'core');
        const compat = compareReleaseVersions(readReleaseVersions(rel.dir), readReleaseVersions(currentDir), host.ipcVersion);
        if (!compat.compatible) throw new Error(`拒绝回滚至不兼容版本：${compat.reasons.join('；')}`);

        const web = target === 'all'
            ? getRollbackWebRelease(cfg, flags['web-release'] || readReleaseMeta(rel.dir)?.pairedWebReleaseId)
            : null;
        if (!web) {
            const currentWeb = resolveReleaseDir(cfg.webReleasesDir, releases.web.active);
            const pointer = resolveWebRootInfo(cfg.runtimeDir, path.join(REPO_ROOT, 'web', 'dist'), cfg.env);
            if (!currentWeb || !isFile(path.join(currentWeb.dir, 'index.html'))
                || pointer.source !== 'pointer' || pointer.releaseId !== currentWeb.releaseId || pointer.webRoot !== currentWeb.dir) {
                throw new Error('无法确认当前网页发布包，请配套回滚前后端。');
            }
        }
        await runCommand(process.execPath, ['--check', path.join(rel.dir, 'client.js')]);
        await swapBackendToRelease(cfg, rel, host, { web, keepBackups, restoring: true });
        if (web) {
            logUpdate(`已回滚网页端和服务端（${targetId.split('-')[2] || targetId}），挂机中的游戏连接保持在线。`);
            return 0;
        }
        logUpdate(`已回滚服务端（${targetId.split('-')[2] || targetId}），挂机中的游戏连接保持在线。`);
        return 0;
    });
}

async function cmdHostHealthcheck(cfg) {
    const host = await probeHost(cfg);
    console.log(JSON.stringify({
        ok: host.state === 'ready',
        state: host.state,
        pid: host.pid || 0,
        hostInstanceId: host.hostInstanceId || '',
        reason: host.reason || '',
    }));
    return host.state === 'ready' ? 0 : 1;
}

async function main() {
    const argv = process.argv.slice(2);
    const subcommand = argv[0];
    if (!subcommand || subcommand === '-h' || subcommand === '--help') {
        console.log('Usage: service-control.mjs <start|status|update|stop|rollback|host-healthcheck> [options] [--verbose]');
        process.exit(0);
    }

    const { positional, flags } = parseFlags(argv.slice(1));
    let exitCode = 0;
    if (flags.help || flags.h) {
        console.log('Usage: service-control.mjs <start|status|update|stop|rollback|host-healthcheck> [options] [--verbose]');
    } else {
        const cfg = getControlConfig(process.env);
        switch (subcommand) {
            case 'start':
                exitCode = await cmdStart(cfg, flags);
                break;
            case 'status':
                exitCode = await cmdStatus(cfg, flags);
                break;
            case 'update':
                exitCode = await cmdUpdate(cfg, positional, flags);
                break;
            case 'stop':
                exitCode = await cmdStop(cfg, positional);
                break;
            case 'rollback':
                exitCode = await cmdRollback(cfg, positional, flags);
                break;
            case 'host-healthcheck':
                exitCode = await cmdHostHealthcheck(cfg);
                break;
            default:
                console.error(`Unknown subcommand: ${subcommand}`);
                exitCode = 1;
        }
    }
    if (exitCode === 0) {
        const donePhase = subcommand === 'rollback' ? '回滚已完成' : subcommand === 'update' ? '更新已完成' : '已完成';
        writeUpdateJobPatch({ status: 'succeeded', phase: donePhase, detail: '', finishedAt: Date.now(), exitCode: 0, error: '' });
    } else {
        writeUpdateJobPatch({ status: 'failed', finishedAt: Date.now(), exitCode, error: `操作退出码 ${exitCode}` });
    }
    process.exit(exitCode);
}

function exitWithError(err) {
    if (!VERBOSE_OUTPUT && err?.commandOutput && !err._outputPrinted) {
        console.error(err.commandOutput);
        err._outputPrinted = true;
    }
    writeUpdateJobPatch(
        { status: 'failed', finishedAt: Date.now(), exitCode: 1, error: String(err?.message || err) },
        err?.commandOutput ? String(err.commandOutput).split(/\r?\n/).slice(-8).join('\n') : '',
    );
    console.error(`[service-control] ${err?.message || err}`);
    process.exit(1);
}

main().catch(exitWithError);
