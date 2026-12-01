const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const { createSystemUpdateService } = require('../dist/services/system-update');
const historyAuthorEmail = 'test@example.invalid';

function createRepo(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-system-update-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const write = (file, contents) => {
        const target = path.join(root, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, contents);
    };
    git('init', '-b', 'mobile');
    git('config', 'user.email', historyAuthorEmail);
    git('config', 'user.name', 'Test');
    git('config', 'commit.gpgSign', 'false');
    git('remote', 'add', 'origin', '.');
    for (const dir of ['.', 'web', 'core', 'packages/session-contract']) write(`${dir}/package.json`, '{}');
    write('turbo.json', '{}');
    write('tools/service-control.mjs', '');
    write('web/dist/version.json', '{"buildId":"prebuilt"}');
    write('core/src/index.ts', 'export {};');
    write('core/data/accounts.json', '[]');
    git('add', '.');
    git('commit', '-m', 'Initial version');
    git('update-ref', 'refs/remotes/origin/mobile', 'HEAD');
    git('branch', '--set-upstream-to=origin/mobile');

    const launched = [];
    const service = createSystemUpdateService({
        repoRoot: root,
        runtimeDir: path.join(root, 'runtime'),
        releasesDir: path.join(root, 'releases'),
        controlManaged: true,
        invocationId: '',
        isPackaged: false,
        isDocker: false,
        gitHistoryAuthorEmail: historyAuthorEmail,
        spawnRunner: (_command, args) => {
            launched.push(args.slice(1));
            const child = new EventEmitter();
            child.unref = () => {};
            queueMicrotask(() => child.emit('spawn'));
            return child;
        },
    });
    return { root, git, launched, service, write };
}

test('locally rebuilt artifacts allow applying HEAD without pulling or stashing', async (t) => {
    const { launched, service, write } = createRepo(t);
    write('web/dist/version.json', '{"buildId":"local"}');
    write('core/data/accounts.json', '[{}]');

    const status = await service.getStatus();
    assert.equal(status.behindCount, 0);
    assert.equal(status.needsApply, true);
    assert.deepEqual(status.dirtyFiles, [' M web/dist/version.json']);
    assert.deepEqual(status.applyDirtyFiles, []);
    assert.equal(status.canApply, true);
    assert.equal((await service.pullUpdates()).pulled, false);

    const { job } = await service.applyUpdate({ pullFirst: false });
    assert.equal(job.status, 'running');
    assert.deepEqual(launched, [['update', 'all']]);
});

test('pulling a newer commit preserves conflicting local build outputs and leaves runtime data alone', async (t) => {
    const { git, service, write } = createRepo(t);
    git('switch', '-c', 'incoming');
    write('web/dist/version.json', '{"buildId":"remote"}');
    write('web/dist/new.js', 'remote chunk');
    git('add', 'web/dist');
    git('commit', '-m', 'New release');
    git('switch', 'mobile');
    git('update-ref', 'refs/remotes/origin/incoming', 'incoming');
    git('branch', '--set-upstream-to=origin/incoming');
    write('web/dist/version.json', '{"buildId":"local"}');
    write('web/dist/new.js', 'local chunk');
    write('core/data/accounts.json', '[{}]');
    write('notes.txt', 'local notes');

    const status = await service.getStatus();
    assert.equal(status.canPull, true);
    assert.equal(status.canApply, true);
    const result = await service.pullUpdates();
    assert.equal(result.pulled, true);
    assert.equal(result.status.behindCount, 0);
    assert.equal(result.status.dirtyFiles.length, 0);
    assert.equal(git('diff', '--name-only').trim(), 'core/data/accounts.json');
    assert.equal(git('ls-files', '--others').includes('notes.txt'), true);
    assert.equal(git('show', 'stash@{0}:web/dist/version.json'), '{"buildId":"local"}');
    assert.equal(git('show', 'stash@{0}^3:web/dist/new.js'), 'local chunk');
    assert.equal(git('show', 'stash@{0}:core/data/accounts.json'), '[]');
});

test('unstaged source edits and staged output edits still block applying HEAD', async (t) => {
    const { git, launched, service, write } = createRepo(t);
    write('web/dist/version.json', '{"buildId":"local"}');
    write('core/src/index.ts', 'export const changed = true;');

    let status = await service.getStatus();
    assert.deepEqual(status.applyDirtyFiles, [' M core/src/index.ts']);
    assert.equal(status.canApply, false);
    await assert.rejects(service.applyUpdate({ pullFirst: false }), { code: 'DIRTY_WORKTREE' });

    write('core/src/index.ts', 'export {};');
    git('add', 'web/dist/version.json');
    status = await service.getStatus();
    assert.deepEqual(status.applyDirtyFiles, ['M  web/dist/version.json']);
    assert.equal(status.canApply, false);
    await assert.rejects(service.applyUpdate({ pullFirst: false }), { code: 'DIRTY_WORKTREE' });
    assert.deepEqual(launched, []);
});

test('Git history uses the tracked branch first-parent chain and keeps the requested page snapshot', async (t) => {
    const { git, service, write } = createRepo(t);
    const initial = git('rev-parse', 'HEAD').trim();
    git('branch', 'upstream-feature');
    write('mobile.txt', 'release settings');
    git('add', 'mobile.txt');
    git('commit', '-m', 'Configure mobile release');
    const mobile = git('rev-parse', 'HEAD').trim();
    git('switch', 'upstream-feature');
    git('commit', '--allow-empty', '-m', 'Upstream feature');
    const side = git('rev-parse', 'HEAD').trim();
    git('switch', 'mobile');
    git('merge', '--no-ff', '-m', 'Publish upstream changes', 'upstream-feature');
    const published = git('rev-parse', 'HEAD').trim();
    git('update-ref', 'refs/remotes/origin/mobile', published);
    git('commit', '--allow-empty', '-m', 'Not published yet');
    const unpublished = git('rev-parse', 'HEAD').trim();

    const history = await service.listGitHistory();
    assert.equal(history.branch, 'origin/mobile');
    assert.equal(history.head, published);
    assert.deepEqual(history.commits.map(entry => entry.commit), [published, mobile, initial]);
    assert.equal(history.commits[0].subject, 'Publish upstream changes');
    assert.ok(Number.isFinite(history.commits[0].committedAt));
    assert.equal(history.nextOffset, null);
    assert.equal(history.shallow, false);
    await assert.rejects(service.listGitHistory({ head: side }), { code: 'NOT_PUBLISHED_COMMIT' });
    await assert.rejects(service.listGitHistory({ head: unpublished }), { code: 'NOT_PUBLISHED_COMMIT' });
    await assert.rejects(service.listGitHistory({ offset: '-1' }), { code: 'INVALID_GIT_HISTORY_PAGE' });

    const synced = await service.listGitHistory({ refresh: true });
    assert.equal(synced.head, unpublished);
    assert.equal(git('rev-parse', 'HEAD').trim(), unpublished);
    const oldPage = await service.listGitHistory({ head: history.head, offset: '1' });
    assert.deepEqual(oldPage.commits.map(entry => entry.commit), [mobile, initial]);
});

test('Git history matches the author email before paginating published commits', async (t) => {
    const { git, service } = createRepo(t);
    git('commit', '--allow-empty', '--author=Test <test@exampleXinvalid>', '-m', 'Other author at page boundary');
    for (let index = 1; index <= 29; index++) {
        git('commit', '--allow-empty', '-m', `My release ${index}`);
    }
    git('-c', 'user.email=deployment@example.invalid', 'commit', '--allow-empty',
        `--author=Old display name <${historyAuthorEmail.toUpperCase()}>`, '-m', 'Release with old display name');
    git('commit', '--allow-empty', '--author=Test <other@example.invalid>', '-m', 'Other author at branch tip');
    const published = git('rev-parse', 'HEAD').trim();
    git('update-ref', 'refs/remotes/origin/mobile', published);
    git('config', 'user.email', 'deployment@example.invalid');

    const history = await service.listGitHistory();
    assert.equal(history.head, published);
    assert.equal(history.commits.length, 30);
    assert.equal(history.commits[0].subject, 'Release with old display name');
    assert.equal(history.commits.at(-1).subject, 'My release 1');
    assert.equal(history.nextOffset, 30);
    const next = await service.listGitHistory({ head: history.head, offset: history.nextOffset });
    assert.deepEqual(next.commits.map(entry => entry.subject), ['Initial version']);
    assert.equal(next.nextOffset, null);
});

test('Git rollback launches the dedicated job only for a published first-parent commit', async (t) => {
    const { git, launched, service, write } = createRepo(t);
    const original = git('rev-parse', 'HEAD').trim();
    git('commit', '--allow-empty', '-m', 'Local work');
    const unpublished = git('rev-parse', 'HEAD').trim();
    write('core/src/index.ts', 'export const changed = true;');

    await assert.rejects(service.rollbackGitCommit(original.slice(0, 7)), { code: 'INVALID_GIT_COMMIT' });
    await assert.rejects(service.rollbackGitCommit(unpublished), { code: 'NOT_PUBLISHED_COMMIT' });
    assert.deepEqual(launched, []);

    const { job, status } = await service.rollbackGitCommit(original);
    assert.equal(job.status, 'running');
    assert.equal(job.targetCommit, original.slice(0, 7));
    assert.equal(status.deployBusy, true);
    assert.deepEqual(launched, [['rollback', 'git', '--commit', original]]);
    assert.equal(git('rev-parse', 'HEAD').trim(), unpublished);
    assert.equal(git('diff', '--name-only').trim(), 'core/src/index.ts');
});

test('syncing a shallow deployment fetches the full publication history without pulling', async (t) => {
    const source = createRepo(t);
    const oldest = source.git('rev-parse', 'HEAD').trim();
    source.git('commit', '--allow-empty', '-m', 'Version at installation');
    const installed = source.git('rev-parse', 'HEAD').trim();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-git-history-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    execFileSync('git', ['clone', '--depth=1', '--branch', 'mobile', pathToFileURL(source.root).href, root], { stdio: 'pipe' });
    source.git('commit', '--allow-empty', '-m', 'Next release');
    const latest = source.git('rev-parse', 'HEAD').trim();
    const service = createSystemUpdateService({
        repoRoot: root,
        runtimeDir: path.join(root, 'runtime'),
        releasesDir: path.join(root, 'releases'),
        controlManaged: true,
        invocationId: '',
        isPackaged: false,
        isDocker: false,
        gitHistoryAuthorEmail: historyAuthorEmail,
    });

    const before = await service.listGitHistory();
    assert.equal(before.shallow, true);
    assert.deepEqual(before.commits.map(item => item.commit), [installed]);
    const synced = await service.listGitHistory({ refresh: true });
    assert.equal(synced.shallow, false);
    assert.deepEqual(synced.commits.map(item => item.commit), [latest, installed, oldest]);
    assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), installed);
});
