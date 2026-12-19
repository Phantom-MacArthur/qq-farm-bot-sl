import type { ReleasesSummary, RollbackReleaseItem } from './release-manager';

const { execFile, spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { isProcessAlive, readLockMetadata } = require('@qq-farm-bot/session-contract');
const { getRuntimePaths, isPackaged } = require('../config/runtime-paths');
const { writeJsonFileAtomic } = require('./json-db');
const { UPDATE_SETTINGS_FILENAME, readBackupEnabled } = require('./release-compat');
const releaseManager = require('./release-manager');
const { inspectInstallation, installStamp, targetFingerprints, runningComponents, compareComponents, hostMaintenanceMessage } = require('./update-plan');
const buildOutputPaths = ['core/client.js', 'core/dist', 'web/dist', 'packages/session-contract/dist'];
const gitHistoryPageSize = 30;
// Use the fork owner's author identity on deployments without a Git user configured.
const defaultGitHistoryAuthorEmail = '2015301500007@whu.edu.cn';
const fullGitCommitRe = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;

export interface IncomingCommitInfo {
    hash: string;
    shortHash: string;
    subject: string;
    author: string;
    timestampMs: number;
}

interface GitHistoryOptions {
    offset?: unknown;
    head?: unknown;
    refresh?: boolean;
}

export interface PanelUpdateJobState {
    id: string;
    pid?: number;
    status: 'running' | 'succeeded' | 'failed';
    phase: string;
    detail?: string;
    startedAt: number;
    updatedAt: number;
    finishedAt?: number;
    exitCode?: number | null;
    error?: string;
    fromCommit?: string;
    targetCommit?: string;
    recentLines: string[];
}

export interface SystemUpdateStatus {
    mode: 'source' | 'docker' | 'binary' | 'unknown';
    gitSupported: boolean;
    unsupportedReason: string;
    applySupported: boolean;
    applyUnsupportedReason: string;
    branch: string;
    detached: boolean;
    commit: string;
    shortCommit: string;
    commitSubject: string;
    startupCommit: string;
    needsApply: boolean;
    updateHint: string;
    hostMaintenance: string;
    upstream: string;
    upstreamCommit: string;
    distCommit: string;
    remote: string;
    remoteBranch: string;
    behindCount: number;
    aheadCount: number;
    dirtyFiles: string[];
    applyDirtyFiles: string[];
    incomingCommits: IncomingCommitInfo[];
    canCheck: boolean;
    canPull: boolean;
    canApply: boolean;
    deployBusy: boolean;
    lastCheckedAt: number | null;
    lastCheckError: string;
    lastPulledAt: number | null;
    job: PanelUpdateJobState | null;
    releases: RollbackReleaseItem[];
    releasesSummary: ReleasesSummary;
    keepBackups: boolean;
}

export interface SystemUpdateServiceOptions {
    repoRoot?: string | null;
    runtimeDir?: string;
    releasesDir?: string;
    isPackaged?: boolean;
    isDocker?: boolean;
    invocationId?: string;
    controlManaged?: boolean;
    spawnRunner?: typeof spawn;
    execGit?: (cwd: string, args: string[]) => Promise<string>;
    gitHistoryAuthorEmail?: string;
    now?: () => number;
}

function createUpdateError(message: string, statusCode = 400, code = 'SYSTEM_UPDATE_ERROR'): Error {
    return Object.assign(new Error(message), { statusCode, code });
}

function execGitOnce(cwd: string, args: string[], timeout = 25000): Promise<string> {
    return new Promise((resolve, reject) => {
        execFile('git', args, {
            cwd,
            env: {
                ...process.env,
                GIT_TERMINAL_PROMPT: '0',
                LC_ALL: 'C',
            },
            timeout,
            maxBuffer: 2 * 1024 * 1024,
            windowsHide: true,
        }, (err: any, stdout: string, stderr: string) => {
            if (!err) {
                resolve(String(stdout || ''));
                return;
            }
            const detail = String(stderr || stdout || err.message || 'Git 执行失败').trim();
            reject(Object.assign(new Error(detail), { code: err.code || 'GIT_EXEC_FAILED' }));
        });
    });
}

async function defaultExecGit(cwd: string, args: string[]): Promise<string> {
    if (!['fetch', 'pull', 'ls-remote'].includes(args[0])) return execGitOnce(cwd, args);
    const remote = args.slice(1).find(arg => !arg.startsWith('-')) || 'origin';
    const url = (await execGitOnce(cwd, ['remote', 'get-url', remote]).catch(() => '')).trim();
    const helper = path.join(cwd, 'tools', 'github-proxy.cjs');
    if (!fs.existsSync(helper)) return execGitOnce(cwd, args);
    const { githubFetchAttempts } = require(helper);
    const timeout = Number(process.env.QQ_FARM_GIT_EXEC_TIMEOUT_MS) || 120000;
    let lastError: unknown;
    for (const attempt of githubFetchAttempts(url)) {
        try {
            return await execGitOnce(cwd, [...attempt.args, ...args], timeout);
        } catch (error) {
            lastError = error;
        }
    }
    throw lastError;
}

function resolveSourceRepoRoot(appRoot: string, explicitRoot?: string | null): string | null {
    const candidates: string[] = [];
    if (explicitRoot) candidates.push(path.resolve(explicitRoot));
    if (process.env.FARM_REPO_ROOT) candidates.push(path.resolve(process.env.FARM_REPO_ROOT));
    candidates.push(path.resolve(appRoot, '..'));
    candidates.push(path.resolve(appRoot, '..', '..', '..'));

    for (const candidate of candidates) {
        if (!candidate) continue;
        try {
            if (fs.existsSync(path.join(candidate, '.git'))) {
                return candidate;
            }
        } catch {
            // ignore inaccessible candidates
        }
    }
    return null;
}

function createSystemUpdateService(options: SystemUpdateServiceOptions = {}) {
    const now = options.now || Date.now;
    const execGit = options.execGit || defaultExecGit;
    const spawnRunner = options.spawnRunner || spawn;
    const gitHistoryAuthorEmail = options.gitHistoryAuthorEmail ?? defaultGitHistoryAuthorEmail;

    let lastCheckedAt: number | null = null;
    let lastCheckError = '';
    let lastPulledAt: number | null = null;
    let operationLock: Promise<any> = Promise.resolve();

    const withOpMutex = async <T>(fn: () => Promise<T>): Promise<T> => {
        const previous = operationLock;
        let release!: () => void;
        operationLock = new Promise<void>((resolve) => {
            release = resolve;
        });
        await previous.catch(() => {});
        try {
            return await fn();
        } finally {
            release();
        }
    };

    const getPaths = () => {
        const paths = getRuntimePaths();
        const runtimeDir = options.runtimeDir ? path.resolve(options.runtimeDir) : paths.runtimeDir;
        return { ...paths, runtimeDir };
    };

    const detectEnv = async () => {
        const paths = getPaths();
        const packaged = options.isPackaged ?? isPackaged;
        const docker = options.isDocker ?? (process.env.FARM_RELEASE_ID === 'docker' || fs.existsSync('/.dockerenv'));
        const repoRoot = packaged || docker ? null : resolveSourceRepoRoot(paths.appRoot, options.repoRoot);

        if (packaged) {
            return {
                paths,
                mode: 'binary' as const,
                repoRoot: null,
                gitSupported: false,
                unsupportedReason: '当前以独立可执行文件运行，不支持在网页内检查或拉取 Git 更新。',
                applySupported: false,
                applyUnsupportedReason: '独立可执行文件不支持网页内在线更新。',
            };
        }
        if (docker) {
            return {
                paths,
                mode: 'docker' as const,
                repoRoot: null,
                gitSupported: false,
                unsupportedReason: '当前运行在 Docker 容器中，请重建镜像或执行 docker compose up -d --build --no-deps qq-farm-bot 更新。',
                applySupported: false,
                applyUnsupportedReason: 'Docker 容器请通过镜像重建更新，不支持容器内自更新。',
            };
        }
        if (!repoRoot) {
            return {
                paths,
                mode: 'unknown' as const,
                repoRoot: null,
                gitSupported: false,
                unsupportedReason: '未找到 Git 仓库根目录（.git），当前运行方式不支持检查更新。',
                applySupported: false,
                applyUnsupportedReason: '未找到 Git 仓库根目录，无法执行在线更新。',
            };
        }

        let gitReady = true;
        try {
            await execGit(repoRoot, ['--version']);
        } catch {
            gitReady = false;
        }
        if (!gitReady) {
            return {
                paths,
                mode: 'source' as const,
                repoRoot,
                gitSupported: false,
                unsupportedReason: '运行环境中未安装 git 或不可执行，无法检查更新。',
                applySupported: false,
                applyUnsupportedReason: '运行环境中未找到 git 命令。',
            };
        }

        const serviceControlPath = path.join(repoRoot, 'tools', 'service-control.mjs');
        const hasControlScript = fs.existsSync(serviceControlPath);
        const invocationId = options.invocationId ?? process.env.INVOCATION_ID ?? '';
        const controlManaged = options.controlManaged ?? (process.env.FARM_CONTROL_MANAGED === '1');

        let applySupported = false;
        let applyUnsupportedReason = '';
        if (!hasControlScript) {
            applyUnsupportedReason = '缺少 tools/service-control.mjs，拉取代码后请手动重启服务。';
        } else if (invocationId) {
            applyUnsupportedReason = '当前服务由 systemd 托管，可先在网页拉取代码，再到终端执行更新或重启。';
        } else if (!controlManaged) {
            applyUnsupportedReason = '仅通过 start.sh 启动的后台托管模式支持网页一键更新；当前可先拉取代码，再执行 bash ./update.sh all 或重启生效。';
        } else {
            applySupported = true;
        }

        return {
            paths,
            mode: 'source' as const,
            repoRoot,
            gitSupported: true,
            unsupportedReason: '',
            applySupported,
            applyUnsupportedReason,
        };
    };

    const getJobFilePath = (runtimeDir: string) => path.join(runtimeDir, 'panel-update-job.json');
    const getJobLogPath = (runtimeDir: string) => path.join(runtimeDir, 'panel-update-job.log');

    const isDeployLockAlive = (runtimeDir: string): boolean => {
        const lock = readLockMetadata(path.join(runtimeDir, 'deploy-operation.lock'));
        return Boolean(lock && isProcessAlive(lock.pid, lock.processStart));
    };

    const readJobState = (runtimeDir: string): PanelUpdateJobState | null => {
        const jobFile = getJobFilePath(runtimeDir);
        try {
            if (!fs.existsSync(jobFile)) return null;
            const parsed = JSON.parse(fs.readFileSync(jobFile, 'utf8'));
            if (!parsed || typeof parsed !== 'object' || !parsed.status) return null;
            const job: PanelUpdateJobState = {
                id: String(parsed.id || ''),
                pid: Number(parsed.pid) || undefined,
                status: parsed.status === 'succeeded' || parsed.status === 'failed' ? parsed.status : 'running',
                phase: String(parsed.phase || ''),
                detail: parsed.detail ? String(parsed.detail) : undefined,
                startedAt: Number(parsed.startedAt) || 0,
                updatedAt: Number(parsed.updatedAt) || 0,
                finishedAt: Number(parsed.finishedAt) || undefined,
                exitCode: typeof parsed.exitCode === 'number' ? parsed.exitCode : undefined,
                error: parsed.error ? String(parsed.error) : undefined,
                fromCommit: parsed.fromCommit ? String(parsed.fromCommit) : undefined,
                targetCommit: parsed.targetCommit ? String(parsed.targetCommit) : undefined,
                recentLines: Array.isArray(parsed.recentLines) ? parsed.recentLines.map((l: unknown) => String(l)).slice(-30) : [],
            };
            if (job.status === 'running') {
                const pidAlive = Boolean(job.pid && isProcessAlive(job.pid));
                const lockAlive = isDeployLockAlive(runtimeDir);
                const ageMs = now() - (job.startedAt || 0);
                if (!pidAlive && !lockAlive && ageMs > 3000) {
                    const failedJob: PanelUpdateJobState = {
                        ...job,
                        status: 'failed',
                        finishedAt: now(),
                        error: job.error || '后台任务意外中断，详细日志见 runtime/panel-update-job.log',
                    };
                    try {
                        writeJsonFileAtomic(jobFile, failedJob);
                    } catch {
                        // ignore write error during status read
                    }
                    return failedJob;
                }
            }
            return job;
        } catch {
            return null;
        }
    };

    const inspectRepoLocal = async (repoRoot: string) => {
        const branchRaw = (await execGit(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
        const detached = !branchRaw || branchRaw === 'HEAD';
        const branch = detached ? '' : branchRaw;
        const commit = (await execGit(repoRoot, ['rev-parse', 'HEAD'])).trim();
        const shortCommit = (await execGit(repoRoot, ['rev-parse', '--short', 'HEAD'])).trim();
        const commitSubject = (await execGit(repoRoot, ['log', '-1', '--format=%s', 'HEAD']).catch(() => '')).trim();
        const upstream = detached
            ? ''
            : (await execGit(repoRoot, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']).catch(() => '')).trim();

        let remote = '';
        let remoteBranch = '';
        if (upstream) {
            const cfgRemote = (await execGit(repoRoot, ['config', '--get', `branch.${branch}.remote`]).catch(() => '')).trim();
            if (cfgRemote && upstream.startsWith(`${cfgRemote}/`)) {
                remote = cfgRemote;
                remoteBranch = upstream.slice(cfgRemote.length + 1);
            } else {
                const slash = upstream.indexOf('/');
                remote = slash > 0 ? upstream.slice(0, slash) : '';
                remoteBranch = slash > 0 ? upstream.slice(slash + 1) : '';
            }
        }

        // Some deployments track account data and settings that the running service writes back to disk.
        const statusArgs = [
            'status', '--porcelain=v1', '--untracked-files=no', '--',
            ':(top,exclude,literal)core/data/accounts.json',
            ':(top,exclude,literal)core/data/account-configs',
            ':(top,exclude,literal)core/data/store.json',
        ];
        const statusLines = (raw: string) => raw.split(/\r?\n/).map(line => line.trimEnd()).filter(Boolean);
        const dirtyFiles = statusLines(await execGit(repoRoot, statusArgs));
        let applyDirtyFiles = dirtyFiles;
        // Unstaged build outputs can be regenerated after their local contents are saved before a pull.
        if (dirtyFiles.length && dirtyFiles.every(line => /^ [MD] /.test(line))) {
            applyDirtyFiles = statusLines(await execGit(repoRoot, [
                ...statusArgs,
                ...buildOutputPaths.map(file => `:(top,exclude,literal)${file}`),
            ]));
        }

        const distRef = `refs/remotes/origin/${process.env.QQ_FARM_DIST_BRANCH || 'dist'}`;
        const distCommit = (await execGit(repoRoot, ['rev-parse', '--verify', '--short=7', distRef]).catch(() => '')).trim();
        const upstreamCommit = upstream ? (await execGit(repoRoot, ['rev-parse', '--short=7', '@{u}'])).trim() : '';
        let aheadCount = 0;
        let behindCount = 0;
        let incomingCommits: IncomingCommitInfo[] = [];
        if (upstream) {
            const countsRaw = (await execGit(repoRoot, ['rev-list', '--left-right', '--count', 'HEAD...@{u}'])).trim();
            const [aheadStr = '0', behindStr = '0'] = countsRaw.split(/\s+/);
            aheadCount = Math.max(0, Number(aheadStr) || 0);
            behindCount = Math.max(0, Number(behindStr) || 0);
            if (behindCount > 0) {
                const logRaw = await execGit(repoRoot, [
                    'log',
                    '--format=%H%x1f%h%x1f%s%x1f%an%x1f%ct',
                    '-n',
                    '10',
                    'HEAD..@{u}',
                ]).catch(() => '');
                incomingCommits = logRaw
                    .split(/\r?\n/)
                    .filter(Boolean)
                    .map((line) => {
                        const [hash = '', shortHash = '', subject = '', author = '', secStr = '0'] = line.split('\x1F');
                        return {
                            hash,
                            shortHash,
                            subject,
                            author,
                            timestampMs: (Number(secStr) || 0) * 1000,
                        };
                    });
            }
        }

        return {
            branch,
            detached,
            commit,
            shortCommit,
            commitSubject,
            upstream,
            upstreamCommit,
            distCommit,
            remote,
            remoteBranch,
            aheadCount,
            behindCount,
            dirtyFiles: dirtyFiles.slice(0, 50),
            applyDirtyFiles: applyDirtyFiles.slice(0, 50),
            incomingCommits,
        };
    };

    const assertUpdatableBranch = (repo: Pick<SystemUpdateStatus, 'detached' | 'upstream' | 'remote' | 'remoteBranch' | 'applyDirtyFiles' | 'aheadCount'>): void => {
        if (repo.detached || !repo.upstream || !repo.remote || !repo.remoteBranch) {
            throw createUpdateError('当前分支未关联远程跟踪分支，或处于游离 HEAD 状态', 400, 'NO_UPSTREAM');
        }
        if (repo.applyDirtyFiles.length > 0) {
            throw createUpdateError(`工作区存在未提交的本地修改（${repo.applyDirtyFiles[0]}）`, 409, 'DIRTY_WORKTREE');
        }
        if (repo.aheadCount > 0) {
            throw createUpdateError('当前分支包含未推送的本地提交', 409, 'BRANCH_DIVERGED');
        }
    };

    const getReleasesDirForEnv = (envInfo: Awaited<ReturnType<typeof detectEnv>>): string => {
        if (envInfo.mode === 'docker' || envInfo.mode === 'binary') return '';
        return releaseManager.resolveReleasesDir(envInfo.repoRoot || options.repoRoot || null, options.releasesDir);
    };

    let repoSnapshot: Awaited<ReturnType<typeof inspectRepoLocal>>;
    let targetsKey = '';
    let targets: Promise<Record<'web' | 'backend' | 'host', string> | null> | null = null;
    let releasesData = { releases: [] as RollbackReleaseItem[], summary: releaseManager.createEmptySummary() };

    const getStatus = async (refresh = false): Promise<SystemUpdateStatus> => {
        const envInfo = await detectEnv();
        const job = readJobState(envInfo.paths.runtimeDir);
        const deployBusy = job?.status === 'running' || isDeployLockAlive(envInfo.paths.runtimeDir);
        const releasesDir = getReleasesDirForEnv(envInfo);
        const keepBackups = readBackupEnabled(envInfo.paths.runtimeDir);
        if (releasesDir && !deployBusy) {
            releasesData = await releaseManager.listReleases({
                repoRoot: envInfo.repoRoot,
                runtimeDir: envInfo.paths.runtimeDir,
                releasesDir,
                appRoot: envInfo.paths.appRoot,
                applySupported: envInfo.applySupported,
                deployBusy,
                execGit,
            });
        }

        if (!envInfo.gitSupported || !envInfo.repoRoot) {
            return {
                mode: envInfo.mode,
                gitSupported: false,
                unsupportedReason: envInfo.unsupportedReason,
                applySupported: false,
                applyUnsupportedReason: envInfo.applyUnsupportedReason,
                branch: '',
                detached: false,
                commit: '',
                shortCommit: '',
                commitSubject: '',
                startupCommit: '',
                needsApply: false,
                updateHint: '',
                hostMaintenance: '',
                upstream: '',
                upstreamCommit: '',
                distCommit: '',
                remote: '',
                remoteBranch: '',
                behindCount: 0,
                aheadCount: 0,
                dirtyFiles: [],
                applyDirtyFiles: [],
                incomingCommits: [],
                canCheck: false,
                canPull: false,
                canApply: false,
                deployBusy,
                lastCheckedAt,
                lastCheckError,
                lastPulledAt,
                job,
                releases: releasesData.releases,
                releasesSummary: releasesData.summary,
                keepBackups,
            };
        }

        const root = envInfo.repoRoot;
        if (refresh || !repoSnapshot || !deployBusy) {
            repoSnapshot = await inspectRepoLocal(root);
        }
        const repo = repoSnapshot;
        const activeBackend = releasesData.releases.find(item => item.isActive);
        const startupCommit = activeBackend?.commit || activeBackend?.shortCommit || '';
        let needsApply = false;
        let updateHint = '';
        let hostMaintenance = '';
        if (envInfo.applySupported && fs.existsSync(path.join(root, 'turbo.json'))) {
            // CLI rollbacks can change the serving releases at any time.
            const stampTime = fs.statSync(path.join(root, installStamp), { throwIfNoEntry: false })?.mtimeMs;
            const key = `${root}:${repo.commit}:${stampTime}:${Boolean(repo.applyDirtyFiles.length)}`;
            if (!deployBusy && (refresh || !targets || key !== targetsKey)) {
                targetsKey = key;
                targets = inspectInstallation(root).needed ? Promise.resolve(null) : targetFingerprints(root);
            }
            const hashes = await targets;
            if (hashes) {
                const live = runningComponents({ repoRoot: root, releasesDir, runtimeDir: envInfo.paths.runtimeDir });
                const plan = compareComponents(hashes, live);
                needsApply = plan.web || plan.backend;
                const components = [plan.web && '网页端', plan.backend && '服务端'].filter(Boolean).join('和');
                if (needsApply) updateHint = `${components}有新内容待生效。`;
                hostMaintenance = hostMaintenanceMessage(plan.host);
            } else if (!deployBusy) {
                needsApply = true;
                updateHint = '需要准备构建依赖后才能检查网页端和服务端是否有更新。';
            }
        }
        const canCheck = Boolean(!repo.detached && repo.upstream);
        const canPull = Boolean(
            canCheck
            && !deployBusy
            && repo.behindCount > 0
            && repo.aheadCount === 0
            && repo.applyDirtyFiles.length === 0,
        );
        const canApply = Boolean(
            envInfo.applySupported
            && !deployBusy
            && canCheck
            && !repo.aheadCount
            && (canPull || (needsApply && !repo.applyDirtyFiles.length)),
        );

        return {
            mode: envInfo.mode,
            gitSupported: true,
            unsupportedReason: '',
            applySupported: envInfo.applySupported,
            applyUnsupportedReason: envInfo.applyUnsupportedReason,
            branch: repo.branch,
            detached: repo.detached,
            commit: repo.commit,
            shortCommit: repo.shortCommit,
            commitSubject: repo.commitSubject,
            startupCommit,
            needsApply,
            updateHint,
            hostMaintenance,
            upstream: repo.upstream,
            upstreamCommit: repo.upstreamCommit,
            distCommit: repo.distCommit,
            remote: repo.remote,
            remoteBranch: repo.remoteBranch,
            behindCount: repo.behindCount,
            aheadCount: repo.aheadCount,
            dirtyFiles: repo.dirtyFiles,
            applyDirtyFiles: repo.applyDirtyFiles,
            incomingCommits: repo.incomingCommits,
            canCheck,
            canPull,
            canApply,
            deployBusy,
            lastCheckedAt,
            lastCheckError,
            lastPulledAt,
            job,
            releases: releasesData.releases,
            releasesSummary: releasesData.summary,
            keepBackups,
        };
    };

    const runCheckUnlocked = async (completeHistory = false): Promise<SystemUpdateStatus> => {
        const envInfo = await detectEnv();
        if (!envInfo.gitSupported || !envInfo.repoRoot) {
            throw createUpdateError(envInfo.unsupportedReason || '当前运行方式不支持检查更新', 400, 'UNSUPPORTED_ENVIRONMENT');
        }
        const repo = await inspectRepoLocal(envInfo.repoRoot);
        if (repo.detached || !repo.upstream || !repo.remote) {
            throw createUpdateError('当前分支未关联远程跟踪分支，或处于游离 HEAD 状态', 400, 'NO_UPSTREAM');
        }
        try {
            const shallow = completeHistory
                && (await execGit(envInfo.repoRoot, ['rev-parse', '--is-shallow-repository'])).trim() === 'true';
            const args = shallow ? ['fetch', '--prune', '--unshallow'] : ['fetch', '--prune'];
            await execGit(envInfo.repoRoot, [...args, '--', repo.remote]);
            lastCheckedAt = now();
            lastCheckError = '';
        } catch (err: any) {
            lastCheckedAt = now();
            lastCheckError = err?.message || '检查远程更新失败';
            throw createUpdateError(`检查远程更新失败：${lastCheckError}`, 400, 'GIT_FETCH_FAILED');
        }
        return getStatus(true);
    };

    const getPublishedBranch = async (repoRoot: string) => {
        const branch = (await execGit(repoRoot, ['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => '')).trim();
        const trackingRef = (await execGit(repoRoot, ['rev-parse', '--symbolic-full-name', '@{u}']).catch(() => '')).trim();
        if (!branch || !trackingRef.startsWith('refs/remotes/')) {
            throw createUpdateError('当前分支没有配置远程跟踪分支', 400, 'NO_UPSTREAM');
        }
        return { branch, trackingRef };
    };

    const getPublishedHead = async (repoRoot: string, trackingRef: string) => {
        const head = (await execGit(repoRoot, ['rev-parse', '--verify', `${trackingRef}^{commit}`]).catch(() => '')).trim();
        if (!fullGitCommitRe.test(head)) {
            throw createUpdateError('未找到跟踪分支的提交，请同步远程记录后再试', 409, 'NO_PUBLISHED_HEAD');
        }
        return head;
    };

    const assertPublishedCommit = async (repoRoot: string, head: string, commit: string) => {
        if (commit === head) return;
        // Walk only first parents for the distance, then verify the exact commit at that distance.
        const distance = (await execGit(repoRoot, ['rev-list', '--count', '--first-parent', `${commit}..${head}`]).catch(() => '')).trim();
        if (/^\d+$/.test(distance)) {
            const ancestor = (await execGit(repoRoot, ['rev-parse', '--verify', `${head}~${distance}`]).catch(() => '')).trim();
            if (ancestor === commit) return;
        }
        throw createUpdateError('该提交不在当前发布分支的主线上，请刷新 Git 历史后再试', 409, 'NOT_PUBLISHED_COMMIT');
    };

    const listGitHistory = (historyOptions: GitHistoryOptions = {}) => withOpMutex(async () => {
        const envInfo = await detectEnv();
        if (!envInfo.gitSupported || !envInfo.repoRoot) {
            throw createUpdateError(envInfo.unsupportedReason || '当前运行方式不支持查看 Git 历史', 400, 'UNSUPPORTED_ENVIRONMENT');
        }
        const repoRoot = envInfo.repoRoot;
        const rawOffset = historyOptions.offset ?? 0;
        const offset = typeof rawOffset === 'string' && /^\d+$/.test(rawOffset) ? Number(rawOffset) : rawOffset;
        if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > 0x7fffffff - gitHistoryPageSize) {
            throw createUpdateError('Git 历史页码无效', 400, 'INVALID_GIT_HISTORY_PAGE');
        }
        const requestedHead = historyOptions.head;
        if (requestedHead !== undefined && (typeof requestedHead !== 'string' || !fullGitCommitRe.test(requestedHead))) {
            throw createUpdateError('Git 历史提交标识无效', 400, 'INVALID_GIT_COMMIT');
        }

        const { branch, trackingRef } = await getPublishedBranch(repoRoot);
        if (historyOptions.refresh) {
            const remote = (await execGit(repoRoot, ['config', '--get', `branch.${branch}.remote`]).catch(() => '')).trim();
            if (!remote || remote === '.') {
                throw createUpdateError('当前分支没有配置远程跟踪分支', 400, 'NO_UPSTREAM');
            }
            try {
                const shallow = (await execGit(repoRoot, ['rev-parse', '--is-shallow-repository'])).trim() === 'true';
                const args = shallow ? ['fetch', '--prune', '--unshallow'] : ['fetch', '--prune'];
                await execGit(repoRoot, [...args, '--', remote]);
            } catch (err: any) {
                throw createUpdateError(`同步 Git 历史失败：${err?.message || '拉取远程记录失败'}`, 400, 'GIT_FETCH_FAILED');
            }
        }
        const latestHead = await getPublishedHead(repoRoot, trackingRef);
        const head = typeof requestedHead === 'string' ? requestedHead.toLowerCase() : latestHead;
        await assertPublishedCommit(repoRoot, latestHead, head);
        const [log, shallow] = await Promise.all([
            execGit(repoRoot, [
                'log', '--first-parent', '--no-show-signature', '--encoding=UTF-8',
                '--fixed-strings', '--regexp-ignore-case', `--author=<${gitHistoryAuthorEmail}>`, `--skip=${offset}`,
                `--max-count=${gitHistoryPageSize + 1}`, '--format=%H%x00%h%x00%ct%x00%s', head, '--',
            ]),
            execGit(repoRoot, ['rev-parse', '--is-shallow-repository']),
        ]);
        const entries = log.trimEnd() ? log.trimEnd().split(/\r?\n/) : [];
        return {
            branch: trackingRef.slice('refs/remotes/'.length),
            head,
            commits: entries.slice(0, gitHistoryPageSize).map((line) => {
                const [commit, shortCommit, committedAt, subject = ''] = line.split('\0');
                return { commit, shortCommit, committedAt: Number(committedAt) * 1000, subject };
            }),
            nextOffset: entries.length > gitHistoryPageSize ? offset + gitHistoryPageSize : null,
            shallow: shallow.trim() === 'true',
        };
    });

    const runPullUnlocked = async (): Promise<{
        pulled: boolean;
        fromCommit: string;
        toCommit: string;
        status: SystemUpdateStatus;
    }> => {
        const envInfo = await detectEnv();
        if (!envInfo.gitSupported || !envInfo.repoRoot) {
            throw createUpdateError(envInfo.unsupportedReason || '当前运行方式不支持拉取更新', 400, 'UNSUPPORTED_ENVIRONMENT');
        }
        const currentJob = readJobState(envInfo.paths.runtimeDir);
        if (currentJob?.status === 'running' || isDeployLockAlive(envInfo.paths.runtimeDir)) {
            throw createUpdateError('当前已有部署或更新任务正在运行，请稍候完成后再试', 409, 'UPDATE_BUSY');
        }
        const repo = await inspectRepoLocal(envInfo.repoRoot);
        assertUpdatableBranch(repo);
        if (repo.behindCount === 0) {
            return {
                pulled: false,
                fromCommit: repo.shortCommit,
                toCommit: repo.shortCommit,
                status: await getStatus(true),
            };
        }

        const fromCommit = repo.shortCommit;
        let savedBuildOutputs = false;
        if (repo.dirtyFiles.length) {
            try {
                const files = (await execGit(envInfo.repoRoot, [
                    'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--',
                    ...buildOutputPaths.map(file => `:(top,literal)${file}`),
                ])).split('\0');
                const outputPaths = buildOutputPaths.filter(output => files.some(file => file === output || file.startsWith(`${output}/`)));
                if (outputPaths.length) {
                    await execGit(envInfo.repoRoot, [
                        '-c', 'user.name=QQ Farm Bot', '-c', 'user.email=update@localhost',
                        'stash', 'push', '--include-untracked', '-m', `QQ Farm Bot: ${fromCommit} build outputs before update`, '--',
                        ...outputPaths.map(file => `:(top,literal)${file}`),
                    ]);
                    savedBuildOutputs = true;
                }
            } catch (err: any) {
                throw createUpdateError(`暂存本地构建产物失败：${err?.message || err}`, 400, 'GIT_BUILD_OUTPUT_STASH_FAILED');
            }
        }
        try {
            await execGit(envInfo.repoRoot, ['pull', '--ff-only', repo.remote, repo.remoteBranch]);
            lastPulledAt = now();
        } catch (err: any) {
            const hint = savedBuildOutputs ? '。本地构建产物已保存在 Git stash 中' : '';
            throw createUpdateError(`拉取代码失败：${err?.message || 'git pull 执行失败'}${hint}`, 400, 'GIT_PULL_FAILED');
        }
        const nextStatus = await getStatus(true);
        return {
            pulled: nextStatus.shortCommit !== fromCommit,
            fromCommit,
            toCommit: nextStatus.shortCommit,
            status: nextStatus,
        };
    };

    const checkForUpdates = () => withOpMutex(() => runCheckUnlocked(true));
    const pullUpdates = () => withOpMutex(runPullUnlocked);

    const launchDetachedControlJob = async (params: {
        envInfo: Awaited<ReturnType<typeof detectEnv>>;
        args: string[];
        jobIdPrefix: string;
        phase: string;
        recentLine: string;
        fromCommit: string;
        targetCommit: string;
    }): Promise<PanelUpdateJobState> => {
        const runtimeDir = params.envInfo.paths.runtimeDir;
        fs.mkdirSync(runtimeDir, { recursive: true });
        const jobFile = getJobFilePath(runtimeDir);
        const logFile = getJobLogPath(runtimeDir);
        const startedAt = now();
        const initialJob: PanelUpdateJobState = {
            id: `${params.jobIdPrefix}_${crypto.randomUUID().slice(0, 8)}`,
            status: 'running',
            phase: params.phase,
            detail: '',
            startedAt,
            updatedAt: startedAt,
            fromCommit: params.fromCommit,
            targetCommit: params.targetCommit,
            recentLines: [params.recentLine],
        };
        const controlScript = path.join(params.envInfo.repoRoot!, 'tools', 'service-control.mjs');
        const outFd = fs.openSync(logFile, 'w');
        try {
            writeJsonFileAtomic(jobFile, initialJob);
            const childEnv: NodeJS.ProcessEnv = {
                ...process.env,
                NODE_ENV: process.env.NODE_ENV || 'production',
                FARM_DATA_DIR: params.envInfo.paths.dataDir,
                FARM_RUNTIME_DIR: runtimeDir,
                FARM_HOST_DATA_DIR: params.envInfo.paths.hostDataDir,
                FARM_HOST_LOG_DIR: params.envInfo.paths.hostLogDir,
                FARM_BACKEND_LOG_DIR: params.envInfo.paths.backendLogDir,
                FARM_SESSION_SOCKET: params.envInfo.paths.sessionSocketConfigured,
                FARM_UPDATE_JOB_FILE: jobFile,
            };
            const resolvedReleasesDir = getReleasesDirForEnv(params.envInfo);
            if (resolvedReleasesDir) {
                childEnv.FARM_RELEASES_DIR = resolvedReleasesDir;
            }
            const child = spawnRunner(process.execPath, [controlScript, ...params.args], {
                cwd: params.envInfo.repoRoot!,
                env: childEnv,
                detached: true,
                stdio: ['ignore', outFd, outFd],
                windowsHide: true,
            });
            await new Promise<void>((resolve, reject) => {
                child.once('error', reject);
                child.once('spawn', resolve);
            });
            initialJob.pid = child.pid;
            child.unref();
        } catch (err: any) {
            const failedJob: PanelUpdateJobState = {
                ...initialJob,
                status: 'failed',
                finishedAt: now(),
                error: err?.message || '无法启动操作进程',
            };
            writeJsonFileAtomic(jobFile, failedJob);
            throw createUpdateError(`启动后台任务失败：${err?.message || err}`, 500, 'SPAWN_UPDATE_FAILED');
        } finally {
            fs.closeSync(outFd);
        }
        return initialJob;
    };

    const applyUpdate = (applyOptions: { pullFirst?: boolean } = {}) => withOpMutex(async () => {
        const envInfo = await detectEnv();
        if (!envInfo.gitSupported || !envInfo.repoRoot) {
            throw createUpdateError(envInfo.unsupportedReason || '当前运行方式不支持更新', 400, 'UNSUPPORTED_ENVIRONMENT');
        }
        if (!envInfo.applySupported) {
            throw createUpdateError(envInfo.applyUnsupportedReason || '当前运行方式不支持网页内一键在线更新', 400, 'APPLY_UNSUPPORTED');
        }
        const currentJob = readJobState(envInfo.paths.runtimeDir);
        if (currentJob?.status === 'running' || isDeployLockAlive(envInfo.paths.runtimeDir)) {
            throw createUpdateError('已有部署或更新任务正在运行，请稍候查看进度', 409, 'UPDATE_BUSY');
        }

        const pullFirst = applyOptions.pullFirst !== false;
        let statusNow = pullFirst ? await runCheckUnlocked() : await getStatus(true);
        if (pullFirst && statusNow.behindCount > 0) statusNow = (await runPullUnlocked()).status;
        assertUpdatableBranch(statusNow);
        if (statusNow.deployBusy) {
            throw createUpdateError('已有部署或更新任务正在运行，请稍候查看进度', 409, 'UPDATE_BUSY');
        }
        if (!statusNow.needsApply) {
            return { job: null, status: statusNow };
        }

        const initialJob = await launchDetachedControlJob({
            envInfo,
            args: process.env.QQ_FARM_PREBUILT === '1' ? ['update', 'all', '--prebuilt'] : ['update', 'all'],
            jobIdPrefix: 'upd',
            phase: '正在准备更新',
            recentLine: '正在启动更新任务…',
            fromCommit: statusNow.startupCommit.slice(0, 7),
            targetCommit: statusNow.shortCommit,
        });

        return {
            job: initialJob,
            status: await getStatus(),
        };
    });

    const rollbackRelease = (releaseId: unknown) => withOpMutex(async () => {
        const envInfo = await detectEnv();
        if (!envInfo.gitSupported || !envInfo.repoRoot) {
            throw createUpdateError(envInfo.unsupportedReason || '当前运行方式不支持回滚', 400, 'UNSUPPORTED_ENVIRONMENT');
        }
        if (!envInfo.applySupported) {
            throw createUpdateError(envInfo.applyUnsupportedReason || '当前运行方式不支持网页内版本回滚', 400, 'APPLY_UNSUPPORTED');
        }
        const targetId = typeof releaseId === 'string' ? releaseId.trim() : '';
        if (!/^backend-[\w.-]+$/.test(targetId)) {
            throw createUpdateError('无效的历史版本标识', 400, 'INVALID_RELEASE_ID');
        }

        const statusNow = await getStatus();
        if (statusNow.deployBusy) {
            throw createUpdateError('已有部署或更新任务正在运行，请稍候查看进度', 409, 'UPDATE_BUSY');
        }
        const target = statusNow.releases.find(item => item.releaseId === targetId);
        if (!target) {
            throw createUpdateError('未找到指定的历史版本备份', 404, 'RELEASE_NOT_FOUND');
        }
        if (target.isActive) {
            throw createUpdateError('目标版本已在运行中，无需回滚', 400, 'ALREADY_ACTIVE_RELEASE');
        }
        if (!target.compat.compatible) {
            throw createUpdateError(`该版本与当前在线环境不兼容，无法回滚：${target.compat.reasons.join('；')}`, 409, 'INCOMPATIBLE_RELEASE');
        }

        const args = target.pairedWebReleaseId
            ? ['rollback', 'all', '--release', target.releaseId, '--web-release', target.pairedWebReleaseId]
            : ['rollback', 'backend', '--release', target.releaseId];

        const initialJob = await launchDetachedControlJob({
            envInfo,
            args,
            jobIdPrefix: 'rbk',
            phase: '正在准备回滚',
            recentLine: '正在启动回滚任务…',
            fromCommit: statusNow.startupCommit.slice(0, 7),
            targetCommit: target.shortCommit || target.releaseId,
        });

        return {
            job: initialJob,
            status: { ...statusNow, job: initialJob, deployBusy: true, canPull: false, canApply: false },
        };
    });

    const rollbackGitCommit = (value: unknown) => withOpMutex(async () => {
        const envInfo = await detectEnv();
        if (!envInfo.gitSupported || !envInfo.repoRoot) {
            throw createUpdateError(envInfo.unsupportedReason || '当前运行方式不支持回滚', 400, 'UNSUPPORTED_ENVIRONMENT');
        }
        if (!envInfo.applySupported) {
            throw createUpdateError(envInfo.applyUnsupportedReason || '当前运行方式不支持网页内版本回滚', 400, 'APPLY_UNSUPPORTED');
        }
        if (typeof value !== 'string' || !fullGitCommitRe.test(value)) {
            throw createUpdateError('请指定完整的 Git 提交标识', 400, 'INVALID_GIT_COMMIT');
        }
        const commit = value.toLowerCase();
        const { trackingRef } = await getPublishedBranch(envInfo.repoRoot);
        const head = await getPublishedHead(envInfo.repoRoot, trackingRef);
        await assertPublishedCommit(envInfo.repoRoot, head, commit);

        const statusNow = await getStatus();
        if (statusNow.deployBusy) {
            throw createUpdateError('已有部署或更新任务正在运行，请稍候查看进度', 409, 'UPDATE_BUSY');
        }
        const active = statusNow.startupCommit.toLowerCase();
        const job = await launchDetachedControlJob({
            envInfo,
            args: ['rollback', 'git', '--commit', commit],
            jobIdPrefix: 'rbk',
            phase: '正在准备 Git 回滚',
            recentLine: '正在准备所选提交的前后端…',
            fromCommit: active.slice(0, 7),
            targetCommit: commit.slice(0, 7),
        });
        return { job, status: { ...statusNow, job, deployBusy: true, canPull: false, canApply: false } };
    });

    const deleteReleases = (payload: { releaseIds?: unknown; cleanOrphans?: unknown } = {}) => withOpMutex(async () => {
        const envInfo = await detectEnv();
        if (envInfo.mode === 'docker' || envInfo.mode === 'binary') {
            throw createUpdateError(envInfo.unsupportedReason || '当前运行方式不支持清理历史发布目录', 400, 'UNSUPPORTED_ENVIRONMENT');
        }
        const currentJob = readJobState(envInfo.paths.runtimeDir);
        if (currentJob?.status === 'running' || isDeployLockAlive(envInfo.paths.runtimeDir)) {
            throw createUpdateError('当前已有部署或更新任务正在运行，请稍候完成后再试', 409, 'UPDATE_BUSY');
        }
        const releasesDir = getReleasesDirForEnv(envInfo);
        if (!releasesDir) {
            throw createUpdateError('未配置历史发布目录（releases）', 400, 'RELEASES_DIR_UNAVAILABLE');
        }

        const result = await releaseManager.deleteReleases({
            runtimeDir: envInfo.paths.runtimeDir,
            releasesDir,
            appRoot: envInfo.paths.appRoot,
            releaseIds: payload.releaseIds,
            cleanOrphans: payload.cleanOrphans === true,
        });

        return {
            ...result,
            status: await getStatus(),
        };
    });

    const setBackupEnabled = (enabled: unknown) => withOpMutex(async () => {
        if (enabled !== true) {
            throw createUpdateError('历史版本备份已默认启用', 400, 'INVALID_BACKUP_SETTING');
        }
        const envInfo = await detectEnv();
        if (envInfo.mode === 'docker' || envInfo.mode === 'binary') {
            throw createUpdateError(envInfo.unsupportedReason || '当前运行方式不支持修改备份设置', 400, 'UNSUPPORTED_ENVIRONMENT');
        }
        writeJsonFileAtomic(path.join(envInfo.paths.runtimeDir, UPDATE_SETTINGS_FILENAME), { keepBackups: enabled });
        return { keepBackups: enabled };
    });

    return {
        getStatus,
        checkForUpdates,
        pullUpdates,
        applyUpdate,
        rollbackRelease,
        listGitHistory,
        rollbackGitCommit,
        deleteReleases,
        setBackupEnabled,
    };
}

const defaultSystemUpdateService = createSystemUpdateService();

module.exports = {
    createSystemUpdateService,
    getSystemUpdateStatus: () => defaultSystemUpdateService.getStatus(),
    checkSystemUpdates: () => defaultSystemUpdateService.checkForUpdates(),
    pullSystemUpdates: () => defaultSystemUpdateService.pullUpdates(),
    applySystemUpdate: (options?: { pullFirst?: boolean }) => defaultSystemUpdateService.applyUpdate(options),
    rollbackSystemRelease: (releaseId: unknown) => defaultSystemUpdateService.rollbackRelease(releaseId),
    listSystemGitHistory: (options?: GitHistoryOptions) => defaultSystemUpdateService.listGitHistory(options),
    rollbackSystemGitCommit: (commit: unknown) => defaultSystemUpdateService.rollbackGitCommit(commit),
    deleteSystemReleases: (payload?: { releaseIds?: unknown; cleanOrphans?: unknown }) => defaultSystemUpdateService.deleteReleases(payload),
    setSystemBackupEnabled: (enabled: unknown) => defaultSystemUpdateService.setBackupEnabled(enabled),
};
