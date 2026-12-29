'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { githubFetchAttempts } = require('./github-proxy.cjs');

const ARTIFACT_PATHS = ['core/client.js', 'core/dist', 'web/dist', 'packages/session-contract/dist'];
const CONTRACT_PACKAGE = 'node_modules/@qq-farm-bot/session-contract';
const REQUIRED_FILES = [
    'core/client.js', 'core/dist/core/worker.js', 'core/dist/runtime/runtime-engine.js',
    'core/dist/session/host.js', 'core/dist/session/gateway-worker.js',
    'web/dist/index.html', 'web/dist/version.json',
    'packages/session-contract/dist/index.js', 'packages/session-contract/dist/constants.js',
    'core/dist/resources/gameConfig/ItemInfo.json', 'core/dist/resources/gameConfig/Plant.json',
    'core/dist/resources/gameConfig/plant_images/manifest.json',
    'core/dist/resources/proto/activitypb.proto', 'core/dist/resources/proto/ranchlabpb.proto',
    'core/dist/resources/proto/ranchdecorpb.proto', 'core/dist/resources/proto/restaurantpb.proto',
    'core/dist/resources/utils/tsdk.wasm', 'core/dist/resources/utils/tsdk-wx.wasm',
];

function command(root, bin, args, options = {}) {
    const result = spawnSync(bin, args, {
        cwd: root, env: { ...process.env, ...options.env }, windowsHide: true,
        timeout: options.timeout,
        encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
        stdio: options.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
        const detail = (result.stderr || result.stdout || '').trim();
        throw new Error(`${bin} ${args[0]} 失败${detail ? `：${detail}` : ''}`);
    }
    return result.stdout || '';
}

function validatePath(name, directory) {
    const segments = name.split('/');
    const unsafe = segments.some(part => !part || part === '.' || /[. ]$|[\\:*?"<>|\u0000-\u001f]/.test(part));
    const allowed = ARTIFACT_PATHS.some(rel => name === rel || name.startsWith(rel + '/') || (directory && rel.startsWith(name + '/')));
    const excluded = ['core/dist/bin', 'web/dist/.previous-web'].some(rel => name === rel || name.startsWith(rel + '/'));
    if (unsafe || !allowed || excluded) throw new Error('预构建产物包含不允许的路径');
}

function unpackArchive(root, archive, destination) {
    const source = '.prebuilt.tar.gz';
    fs.copyFileSync(path.resolve(root, archive), path.join(destination, source), fs.constants.COPYFILE_EXCL);
    const args = ['-f', source];
    const env = { TAR_OPTIONS: '', LC_ALL: 'C.UTF-8' };
    const lines = value => value.replace(/\r?\n$/, '').split(/\r?\n/);
    const names = lines(command(destination, 'tar', ['-tz', ...args], { env }));
    const entries = lines(command(destination, 'tar', ['-tvz', ...args], { env }));
    if (names.length !== entries.length) throw new Error('无法确认预构建压缩包的文件清单');
    for (const [index, entry] of entries.entries()) {
        const directory = entry.startsWith('d');
        if (!directory && !entry.startsWith('-')) throw new Error('预构建压缩包只允许普通文件和目录');
        validatePath(names[index].replace(/^\.\//, '').replace(/\/$/, ''), directory);
    }
    command(destination, 'tar', ['-xz', ...args, '--no-same-owner', '--no-same-permissions'], { env });
    fs.unlinkSync(path.join(destination, source));
}

function withTemporaryIndex(directory, action) {
    const temp = fs.mkdtempSync(path.join(directory, '.prebuilt-index-'));
    try {
        return action({ GIT_INDEX_FILE: path.join(temp, 'index') });
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}

function distBranch(root) {
    const branch = process.env.QQ_FARM_DIST_BRANCH || 'dist';
    command(root, 'git', ['check-ref-format', `refs/heads/${branch}`]);
    return branch;
}

function unpackDist(root, destination) {
    const branch = distBranch(root);
    const ref = `refs/remotes/origin/${branch}`;
    const remoteUrl = command(root, 'git', ['remote', 'get-url', 'origin']).trim();
    const fetchArgs = ['fetch', '--no-tags', '--no-write-fetch-head', 'origin', `+refs/heads/${branch}:${ref}`];
    const timeout = Number(process.env.QQ_FARM_GITHUB_ATTEMPT_TIMEOUT_MS) || 120000;
    let lastError;
    for (const attempt of githubFetchAttempts(remoteUrl)) {
        try {
            command(root, 'git', [...attempt.args, ...fetchArgs], { timeout, env: { GIT_TERMINAL_PROMPT: '0' } });
            lastError = undefined;
            break;
        } catch (error) {
            lastError = error;
        }
    }
    if (lastError) {
        const detail = lastError.message.replace(/^git -c 失败[：:]?\s*/, '');
        throw new Error(`git fetch 失败：${detail}`, { cause: lastError });
    }
    const commit = command(root, 'git', ['rev-parse', ref]).trim();
    const message = command(root, 'git', ['show', '-s', '--format=%B', commit]);
    const source = /^source: ([a-f0-9]{40}|[a-f0-9]{64})\r?$/m.exec(message)?.[1];
    if (!source || source !== command(root, 'git', ['rev-parse', 'HEAD']).trim()) {
        throw new Error('dist 产物对应的源码提交与当前 HEAD 不匹配');
    }
    validateDistTree(root, commit);
    withTemporaryIndex(destination, env => {
        command(root, 'git', ['read-tree', commit], { env });
        command(root, 'git', ['-c', 'core.autocrlf=false', 'checkout-index', '-a', `--prefix=${destination.replace(/\\/g, '/')}/`], { env });
    });
}

function validateDistTree(root, tree) {
    const listing = command(root, 'git', ['ls-tree', '-r', '-z', tree]).split('\0').filter(Boolean);
    for (const entry of listing) {
        const match = /^100(?:644|755) blob [a-f0-9]+\t([^\r\n]+)$/.exec(entry);
        if (!match) throw new Error('dist 分支包含不允许的条目类型');
        validatePath(match[1], false);
    }
}

function validateArtifacts(root, fingerprints) {
    const missing = REQUIRED_FILES.filter(rel => !fs.lstatSync(path.join(root, rel), { throwIfNoEntry: false })?.isFile());
    if (missing.length) throw new Error(`缺少预构建产物：${missing.join('、')}`);
    const webDir = path.join(root, 'web/dist');
    const manifest = JSON.parse(fs.readFileSync(path.join(webDir, 'version.json'), 'utf8'));
    const html = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
    const assets = [...html.matchAll(/(?:src|href)=["']\/?(assets\/[^"'?#]+)/g)];
    if (!manifest.buildId || !assets.length || assets.some(([, file]) => {
        validatePath(`web/dist/${file}`, false);
        return !fs.statSync(path.join(webDir, file), { throwIfNoEntry: false })?.isFile();
    })) throw new Error('预构建网页入口或静态资源不完整');
    const backend = path.join(root, 'core/dist');
    const matches = (name, hash) => fs.existsSync(path.join(backend, name)) && fs.readFileSync(path.join(backend, name), 'utf8').trim() === hash;
    if (manifest.inputHash !== fingerprints.web || !matches('build-fingerprint', fingerprints.backend) || !matches('host-fingerprint', fingerprints.host)) {
        throw new Error('预构建产物的构建指纹与当前源码不匹配');
    }
}

module.exports = { ARTIFACT_PATHS, CONTRACT_PACKAGE, command, withTemporaryIndex, distBranch, unpackArchive, unpackDist, validateArtifacts, validateDistTree };
