const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { promisify } = require('node:util');

const exec = promisify(execFile);
const repoRoot = path.resolve(__dirname, '../..');
const { inspectInstallation } = require('../src/services/update-plan.js');
const oldHostId = 'host-20261128213000-4c355ed8-4e94';
const oldBackendId = 'backend-20261128213000-4c355ed8-2cf0';
const oldWebId = 'web-20261128213000-4c355ed8-4079';

function writeFile(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
}

// Used both to seed the checkout's prebuilt files and by the fake Turbo build.
function writeWebOutput(root, version) {
    writeFile(path.join(root, 'index.html'), `<!doctype html><script type="module" src="/assets/app-${version}.js"></script>`);
    writeFile(path.join(root, 'assets', `app-${version}.js`), 'export {};');
    writeFile(path.join(root, 'version.json'), JSON.stringify({ buildId: version, inputHash: `web-${version}` }));
}

function runFakeTurbo() {
    const version = fs.readFileSync('target-version', 'utf8');
    if (process.argv.includes('--dry=json')) {
        console.log(JSON.stringify({ tasks: [
            { directory: 'web', task: 'build', hash: `web-${version}` },
            { directory: 'core', task: 'build', hash: `backend-${version}` },
            { directory: 'core', task: 'host-fingerprint', hash: 'host-fingerprint' },
        ] }));
        return;
    }
    const filters = process.argv.filter(arg => arg.startsWith('--filter='));
    fs.appendFileSync('build-log', `${filters.join(' ')}\n`);
    if (filters.includes('--filter=./web')) writeWebOutput('web/dist', version);
    if (filters.includes('--filter=./core')) writeFile('core/dist/build-fingerprint', `backend-${version}`);
}

function runStubHost() {
    const net = require('node:net');
    const crypto = require('node:crypto');
    const { acquireExclusiveLock, encodeFrame, FrameDecoder, resolveSessionSocketEndpoint, SESSION_IPC_VERSION } = require('@qq-farm-bot/session-contract');
    const hostInstanceId = crypto.randomUUID();
    const releaseId = process.env.FARM_RELEASE_ID;
    const runtime = process.env.FARM_RUNTIME_DIR;
    const { endpoint } = resolveSessionSocketEndpoint(process.env.FARM_SESSION_SOCKET);
    const lock = acquireExclusiveLock(path.join(runtime, 'session-host.lock'), {
        role: 'host', instanceId: hostInstanceId, releaseId, nonce: crypto.randomUUID(),
    });
    const responses = {
        hello: { pid: process.pid, hostInstanceId, releaseId, ipcVersion: SESSION_IPC_VERSION },
        status: { ready: true },
        listSessions: { sessions: [] },
    };
    const server = net.createServer(socket => {
        const decoder = new FrameDecoder(frame => {
            socket.write(encodeFrame({ kind: 'res', id: frame.id, ok: true, result: responses[frame.op] }));
        }, error => socket.destroy(error));
        socket.on('data', data => decoder.push(data));
    });
    server.listen(endpoint);
    process.on('SIGTERM', () => {
        lock.release();
        server.close();
    });
}

function runStubBackend() {
    const http = require('node:http');
    const crypto = require('node:crypto');
    const { acquireExclusiveLock } = require('@qq-farm-bot/session-contract');
    const runtime = process.env.FARM_RUNTIME_DIR;
    const releaseId = process.env.FARM_RELEASE_ID;
    const fingerprint = fs.readFileSync(path.join(__dirname, 'dist/build-fingerprint'), 'utf8');
    if (fs.existsSync(path.join(runtime, `reject-${fingerprint}`))) process.exit(42);
    const backendInstanceId = crypto.randomUUID();
    const lock = acquireExclusiveLock(path.join(runtime, 'backend-writer.lock'), {
        role: 'backend', instanceId: backendInstanceId, releaseId, nonce: crypto.randomUUID(),
    });
    const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
    const pointerFile = path.join(runtime, 'active-web.json');
    const initialWebHash = fs.existsSync(pointerFile) ? readJson(path.join(readJson(pointerFile).webRoot, 'version.json')).inputHash : '';
    const server = http.createServer((_request, response) => {
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify({
            ok: true,
            initialWebHash,
            serviceSummary: { backendInstanceId, backendReleaseId: releaseId, hostRunning: true },
        }));
    });
    server.listen(Number(process.env.ADMIN_PORT), '127.0.0.1');
    process.on('SIGTERM', () => {
        lock.release();
        server.close();
    });
}

async function createInstallation(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-start-pair-'));
    let stop;
    t.after(async () => {
        // Stop only processes started under this fixture's runtime and port.
        if (stop) await stop();
        fs.rmSync(root, { recursive: true, force: true });
    });
    const write = (relative, data) => writeFile(path.join(root, relative), data);
    const writeJson = (relative, data) => write(relative, JSON.stringify(data));
    const readJson = relative => JSON.parse(fs.readFileSync(path.join(root, relative), 'utf8'));
    const copy = (source, destination) => fs.cpSync(source, path.join(root, destination), { recursive: true });
    const moduleSource = fn => `const fs = require('node:fs');\nconst path = require('node:path');\n(${fn})();\n`;

    for (const file of [
        'tools/service-control.mjs', 'tools/prebuilt-artifacts.cjs', 'tools/publish-dist.cjs', 'tools/github-proxy.cjs',
        'core/src/services/update-plan.js', 'core/src/services/release-compat.js',
    ]) {
        copy(path.join(repoRoot, file), file);
    }
    const contractFiles = path.join(repoRoot, 'packages/session-contract/dist');
    copy(contractFiles, 'packages/session-contract/dist');
    const contractPackage = 'core/node_modules/@qq-farm-bot/session-contract';
    copy(contractFiles, `${contractPackage}/dist`);
    writeJson(`${contractPackage}/package.json`, { main: 'dist/index.js' });

    for (const [dir, bin] of [['.', 'turbo'], ['core', 'tsc'], ['web', 'vite'], ['packages/session-contract', 'tsc']]) {
        writeJson(`${dir}/package.json`, {});
        write(`${dir}/node_modules/.bin/${bin}${process.platform === 'win32' ? '.cmd' : ''}`, '');
    }
    write('node_modules/.modules.yaml', '');
    const installation = inspectInstallation(root);
    fs.mkdirSync(path.dirname(installation.file), { recursive: true });
    fs.writeFileSync(installation.file, installation.fingerprint);
    write('node_modules/turbo/bin/turbo', `const fs = require('node:fs');\nconst path = require('node:path');\n${writeFile}\n${writeWebOutput}\n(${runFakeTurbo})();\n`);
    write('fake-pnpm.cjs', `const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
if (process.argv.includes('install')) {
    if (process.cwd() !== __dirname) {
        for (const dir of ['.', 'core', 'web', 'packages/session-contract']) {
            const dependencies = path.join(dir, 'node_modules');
            fs.cpSync(path.join(__dirname, dependencies), dependencies, { recursive: true });
        }
    }
} else if (process.argv.includes('deploy')) {
    fs.cpSync('core', process.argv.at(-1), { recursive: true });
} else if (process.argv.includes('build')) {
    const build = spawnSync(process.execPath, [
        'node_modules/turbo/bin/turbo', '--filter=./web', '--filter=./core',
    ], { stdio: 'inherit' });
    process.exitCode = build.status ?? 1;
} else {
    process.exitCode = 1;
}
`);
    const fakePnpm = path.join(root, process.platform === 'win32' ? 'fake-pnpm.cmd' : 'fake-pnpm');
    if (process.platform === 'win32') {
        fs.writeFileSync(fakePnpm, `@"${process.execPath}" "%~dp0fake-pnpm.cjs" %*\r\n`);
    } else {
        fs.writeFileSync(fakePnpm, '#!/usr/bin/env node\nrequire("./fake-pnpm.cjs");\n', { mode: 0o755 });
    }

    write('core/client.js', moduleSource(runStubBackend));
    write('core/dist/session/host.js', moduleSource(runStubHost));
    write('core/dist/session/gateway-worker.js', '');
    write('core/dist/core/worker.js', '');
    write('core/dist/runtime/runtime-engine.js', '');
    write('core/dist/host-fingerprint', 'host-fingerprint');
    write('core/dist/config/config.js', "const DEFAULT_CLIENT_VERSION = 'QQ-test';\nconst DEFAULT_WX_CLIENT_VERSION = 'WX-test';");
    for (const file of [
        'gameConfig/ItemInfo.json', 'gameConfig/Plant.json', 'gameConfig/plant_images/manifest.json',
        'proto/activitypb.proto', 'proto/ranchlabpb.proto', 'proto/ranchdecorpb.proto', 'proto/restaurantpb.proto',
        'utils/tsdk.wasm', 'utils/tsdk-wx.wasm',
    ]) {
        write(`core/src/${file}`, 'fixture');
        write(`core/dist/resources/${file}`, 'fixture');
    }
    const setTarget = (version, withArtifacts = true) => {
        write('target-version', version);
        if (withArtifacts) {
            write('core/dist/build-fingerprint', `backend-${version}`);
            writeWebOutput(path.join(root, 'web/dist'), version);
        }
    };
    setTarget('A');
    copy(path.join(root, 'core'), `releases/host/${oldHostId}`);
    copy(path.join(root, 'core'), `releases/backend/${oldBackendId}`);
    copy(path.join(root, 'web/dist'), `releases/web/${oldWebId}`);
    writeJson(`releases/backend/${oldBackendId}/release-meta.json`, {
        releaseId: oldBackendId,
        pairedWebReleaseId: oldWebId,
    });
    const slot = active => ({ active, previous: null, history: [active] });
    writeJson('runtime/active-releases.json', {
        host: slot(oldHostId),
        backend: slot(oldBackendId),
        web: slot(oldWebId),
    });
    writeJson('runtime/active-web.json', {
        releaseId: oldWebId,
        webRoot: path.join(root, 'releases', 'web', oldWebId),
        fallbackRoots: [],
    });

    const server = http.createServer();
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const port = server.address().port;
    await new Promise(resolve => server.close(resolve));
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('FARM_')));
    Object.assign(env, {
        ADMIN_PORT: String(port),
        FARM_PNPM_BIN: fakePnpm,
        FARM_DATA_DIR: path.join(root, 'data'),
        FARM_RELEASES_DIR: path.join(root, 'releases'),
        FARM_RUNTIME_DIR: path.join(root, 'runtime'),
        FARM_START_TIMEOUT_MS: '4000',
        FARM_STOP_TIMEOUT_MS: '2500',
    });
    const run = (...args) => exec(process.execPath, ['tools/service-control.mjs', ...args], {
        cwd: root, env, timeout: 15000,
    });
    stop = () => run('stop', 'all');
    const getStatus = async () => JSON.parse((await run('status', '--json')).stdout);
    const getHttpStatus = () => new Promise((resolve, reject) => {
        http.get({ hostname: '127.0.0.1', port, path: '/api/game-version' }, response => {
            response.setEncoding('utf8');
            let body = '';
            response.on('data', data => body += data);
            response.on('error', reject);
            response.on('end', () => resolve(JSON.parse(body)));
        }).on('error', reject);
    });
    const builds = () => fs.existsSync(path.join(root, 'build-log')) ? fs.readFileSync(path.join(root, 'build-log'), 'utf8') : '';
    const pin = () => fs.existsSync(path.join(root, 'runtime/panel-rollback.json')) ? readJson('runtime/panel-rollback.json') : null;
    return { root, run, getStatus, getHttpStatus, setTarget, builds, pin };
}

async function assertReady(installation, version) {
    const { root, getStatus, getHttpStatus } = installation;
    const status = await getStatus();
    assert.equal(status.host.state, 'ready');
    assert.equal(status.backend.state, 'ready');
    assert.equal(status.web.source, 'pointer');
    assert.equal(status.web.releaseId, status.releases.web.active);
    assert.equal(status.backend.releaseId, status.releases.backend.active);
    assert.equal(fs.readFileSync(path.join(root, 'releases/backend', status.backend.releaseId, 'dist/build-fingerprint'), 'utf8'), `backend-${version}`);
    assert.equal(JSON.parse(fs.readFileSync(path.join(status.web.webRoot, 'version.json'), 'utf8')).inputHash, `web-${version}`);
    assert.equal((await getHttpStatus()).initialWebHash, `web-${version}`);
    return status;
}

test('cold start deploys newer matching worktree artifacts without building', async t => {
    const installation = await createInstallation(t);
    installation.setTarget('B');
    await installation.run('start');
    const status = await assertReady(installation, 'B');
    assert.notEqual(status.backend.releaseId, oldBackendId);
    assert.notEqual(status.web.releaseId, oldWebId);
    assert.equal(installation.builds(), '');
});

test('start stages the newer pair before restarting an online backend and retains the host', async t => {
    const installation = await createInstallation(t);
    await installation.run('start');
    const previous = await assertReady(installation, 'A');
    installation.setTarget('B');
    await installation.run('start');
    const current = await assertReady(installation, 'B');
    assert.equal(current.host.hostInstanceId, previous.host.hostInstanceId);
    assert.notEqual(current.backend.backendInstanceId, previous.backend.backendInstanceId);
    assert.equal(installation.builds(), '');
});

test('start builds an incomplete frontend even when its fingerprint matches', async t => {
    const installation = await createInstallation(t);
    installation.setTarget('B');
    fs.unlinkSync(path.join(installation.root, 'web/dist/assets/app-B.js'));
    await installation.run('start');
    const status = await assertReady(installation, 'B');
    assert.match(installation.builds(), /--filter=\.\/web/);
    assert.equal(fs.existsSync(path.join(status.web.webRoot, 'assets/app-B.js')), true);
});

test('prebuilt start rejects a stale artifact rather than replacing a running pair', async t => {
    const installation = await createInstallation(t);
    await installation.run('start');
    const previous = await assertReady(installation, 'A');
    installation.setTarget('B', false);
    await assert.rejects(installation.run('start', '--skip-build'));
    const current = await assertReady(installation, 'A');
    assert.equal(current.backend.backendInstanceId, previous.backend.backendInstanceId);
    assert.equal(current.host.hostInstanceId, previous.host.hostInstanceId);
    assert.equal(installation.builds(), '');
});

test('a backend startup failure restores the previous pair and retains the online host', async t => {
    const installation = await createInstallation(t);
    await installation.run('start');
    const previous = await assertReady(installation, 'A');
    installation.setTarget('B');
    fs.writeFileSync(path.join(installation.root, 'runtime/reject-backend-B'), '');
    await assert.rejects(installation.run('start'), /exited prematurely/);
    const restored = await assertReady(installation, 'A');
    assert.equal(restored.backend.releaseId, previous.backend.releaseId);
    assert.equal(restored.web.releaseId, previous.web.releaseId);
    assert.equal(restored.host.hostInstanceId, previous.host.hostInstanceId);
    assert.equal(installation.builds(), '');
});

test('start honors a rollback across full stops until explicit update starts the latest version', async t => {
    const installation = await createInstallation(t);
    await installation.run('start');
    await assertReady(installation, 'A');
    installation.setTarget('B');
    await installation.run('start');
    await assertReady(installation, 'B');
    await installation.run('rollback', 'all');
    const rolledBack = await assertReady(installation, 'A');
    assert.deepEqual(installation.pin(), {
        backendReleaseId: rolledBack.backend.releaseId,
        webReleaseId: rolledBack.web.releaseId,
    });
    await installation.run('stop', 'all');
    await installation.run('start');
    await assertReady(installation, 'A');
    assert.equal(installation.builds(), '');
    await installation.run('stop', 'all');
    await installation.run('update', 'all', '--skip-build');
    await assertReady(installation, 'B');
    assert.equal(installation.pin(), null);
    assert.equal(installation.builds(), '');
});

test('Git rollback builds an uninstalled mainline commit without changing the checkout', async t => {
    const installation = await createInstallation(t);
    const git = async (...args) => (await exec('git', args, { cwd: installation.root })).stdout.trim();
    await git('init', '-q', '-b', 'phone-release');
    await git('config', 'user.name', 'Release test');
    await git('config', 'user.email', 'release-test@example.invalid');
    await git('config', 'commit.gpgsign', 'false');
    const write = (relative, contents) => writeFile(path.join(installation.root, relative), contents);
    write('package.json', JSON.stringify({ scripts: { build: 'turbo run build' } }));
    write('pnpm-lock.yaml', "lockfileVersion: '9.0'\n");
    write('pnpm-workspace.yaml', 'packages: [core, web, packages/session-contract]\n');
    write('turbo.json', '{"tasks":{"build":{}}}');
    installation.setTarget('I');
    write('core/dist/config/config.js', "const DEFAULT_CLIENT_VERSION = 'QQ-other';\nconst DEFAULT_WX_CLIENT_VERSION = 'WX-test';");
    await git('add', '--', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'turbo.json', 'target-version',
        'web/package.json', 'web/dist', 'core/package.json', 'core/client.js', 'core/dist', 'packages/session-contract/package.json',
        'packages/session-contract/dist');
    await git('commit', '-qm', 'Different client version with compatible IPC');
    const differentClientCommit = await git('rev-parse', 'HEAD');
    installation.setTarget('G', false);
    write('core/dist/config/config.js', "const DEFAULT_CLIENT_VERSION = 'QQ-test';\nconst DEFAULT_WX_CLIENT_VERSION = 'WX-test';");
    await git('add', '--', 'target-version', 'core/dist/config/config.js');
    await git('commit', '-qm', 'Older publication');
    const historicalCommit = await git('rev-parse', 'HEAD');
    await git('switch', '-qc', 'incoming');
    write('upstream-note.txt', 'change from another branch');
    await git('add', 'upstream-note.txt');
    await git('commit', '-qm', 'Internal merged commit');
    const mergedCommit = await git('rev-parse', 'HEAD');
    await git('switch', '-q', 'phone-release');
    installation.setTarget('B');
    await git('add', '--', 'target-version', 'core/dist', 'web/dist');
    await git('commit', '-qm', 'Current publication');
    await git('merge', '--no-ff', 'incoming', '-qm', 'Merge incoming changes');
    const currentCommit = await git('rev-parse', 'HEAD');
    await git('remote', 'add', 'origin', path.join(installation.root, 'unused-remote'));
    await git('update-ref', 'refs/remotes/origin/phone-release', currentCommit);
    await git('branch', '--set-upstream-to=origin/phone-release');
    const worktrees = await git('worktree', 'list', '--porcelain');
    write('local-note.txt', 'keep my working files');

    await installation.run('start');
    const current = await assertReady(installation, 'B');
    await assert.rejects(installation.run('rollback', 'git', '--commit', mergedCommit));
    const stillCurrent = await assertReady(installation, 'B');
    assert.equal(stillCurrent.backend.backendInstanceId, current.backend.backendInstanceId);

    await installation.run('rollback', 'git', '--commit', differentClientCommit);
    const differentClient = await assertReady(installation, 'I');
    assert.equal(differentClient.host.hostInstanceId, current.host.hostInstanceId);

    await installation.run('rollback', 'git', '--commit', historicalCommit);
    const rolledBack = await assertReady(installation, 'G');
    assert.equal(rolledBack.host.hostInstanceId, current.host.hostInstanceId);
    const metadataPath = path.join(installation.root, 'releases/backend', rolledBack.backend.releaseId, 'release-meta.json');
    assert.equal(JSON.parse(fs.readFileSync(metadataPath, 'utf8')).commit, historicalCommit);
    assert.deepEqual(installation.pin(), { backendReleaseId: rolledBack.backend.releaseId, webReleaseId: rolledBack.web.releaseId });
    assert.equal(await git('rev-parse', 'HEAD'), currentCommit);
    assert.equal(await git('worktree', 'list', '--porcelain'), worktrees);
    assert.equal(fs.readFileSync(path.join(installation.root, 'target-version'), 'utf8'), 'B');
    assert.equal(fs.readFileSync(path.join(installation.root, 'local-note.txt'), 'utf8'), 'keep my working files');
    assert.equal(installation.builds(), '');

    await installation.run('start');
    await assertReady(installation, 'G');
    await installation.run('update');
    await assertReady(installation, 'B');
    assert.equal(installation.pin(), null);
});

test('预构建压缩包可更新前后端，坏包和指纹不符时保留在线版本', async t => {
    const installation = await createInstallation(t);
    const { root, run, setTarget, builds } = installation;
    await run('start');
    const initial = await assertReady(installation, 'A');
    setTarget('B');
    await exec('tar', ['-czf', 'panel.tar.gz', 'core/client.js', 'core/dist', 'web/dist', 'packages/session-contract/dist'], { cwd: root });
    setTarget('A');
    setTarget('B', false);

    await run('update', '--prebuilt', '--archive', 'panel.tar.gz');
    const current = await assertReady(installation, 'B');
    assert.equal(current.host.hostInstanceId, initial.host.hostInstanceId);
    assert.equal(fs.readFileSync(path.join(root, 'core/dist/build-fingerprint'), 'utf8'), 'backend-A');
    assert.equal(builds(), '');

    fs.writeFileSync(path.join(root, 'broken.tar.gz'), 'invalid archive');
    await assert.rejects(run('update', '--prebuilt', '--archive', 'broken.tar.gz'), /tar -tz 失败/);
    setTarget('C', false);
    await assert.rejects(run('update', '--prebuilt', '--archive', 'panel.tar.gz'), /构建指纹与当前源码不匹配/);
    const unchanged = await assertReady(installation, 'B');
    assert.equal(unchanged.backend.backendInstanceId, current.backend.backendInstanceId);
});

test('dist 分支可更新前后端，提交不符和拉取失败时保留在线版本', async t => {
    const installation = await createInstallation(t);
    const { root, run, setTarget, builds } = installation;
    const git = (...args) => exec('git', args, { cwd: root });
    await run('start');
    const initial = await assertReady(installation, 'A');
    setTarget('B');
    await git('init', '-b', 'main');
    await git('config', 'user.name', 'Fixture');
    await git('config', 'user.email', 'fixture@example.invalid');
    fs.writeFileSync(path.join(root, '.gitignore'), '*\n');
    await git('add', '-f', 'target-version');
    await git('commit', '-m', 'source B');
    await git('init', '--bare', 'remote.git');
    await git('remote', 'add', 'origin', 'remote.git');
    await exec(process.execPath, ['tools/publish-dist.cjs', '--no-build'], { cwd: root });
    setTarget('A');
    setTarget('B', false);

    await run('update', '--prebuilt');
    const current = await assertReady(installation, 'B');
    assert.equal(current.host.hostInstanceId, initial.host.hostInstanceId);
    assert.equal(builds(), '');

    setTarget('C', false);
    await git('commit', '-am', 'source C');
    await assert.rejects(run('update', '--prebuilt'), /源码提交与当前 HEAD 不匹配/);
    await git('remote', 'set-url', 'origin', 'missing.git');
    await assert.rejects(run('update', '--prebuilt'), /git fetch 失败/);
    const unchanged = await assertReady(installation, 'B');
    assert.equal(unchanged.backend.backendInstanceId, current.backend.backendInstanceId);
});

test('首次免编译更新使用压缩包内的会话协议组件', async t => {
    const installation = await createInstallation(t);
    const { root, run, setTarget, builds } = installation;
    setTarget('B');
    await exec('tar', ['-czf', 'panel.tar.gz', 'core/client.js', 'core/dist', 'web/dist', 'packages/session-contract/dist'], { cwd: root });
    fs.unlinkSync(path.join(root, 'packages/session-contract/dist/index.js'));
    await run('update', '--prebuilt', '--archive', 'panel.tar.gz');
    await assertReady(installation, 'B');
    assert.equal(builds(), '');
    assert.equal(fs.existsSync(path.join(root, 'packages/session-contract/dist/index.js')), false);
});
