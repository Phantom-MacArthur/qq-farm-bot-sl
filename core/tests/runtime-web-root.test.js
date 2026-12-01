const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const coreDir = path.resolve(__dirname, '..');
const workspaceWeb = path.join(coreDir, '..', 'web', 'dist');

function readWebRoots(t, { source = true, managed = false, override = '' } = {}) {
    const runtime = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-runtime-web-'));
    t.after(() => fs.rmSync(runtime, { recursive: true, force: true }));
    const releaseWeb = path.join(runtime, 'deployed-web');
    const customWeb = path.join(runtime, 'custom-web');
    const pointer = path.join(runtime, 'active-web.json');
    const customPointer = path.join(runtime, 'custom-web.json');
    fs.writeFileSync(pointer, JSON.stringify({ webRoot: releaseWeb }));
    fs.writeFileSync(customPointer, JSON.stringify({ webRoot: customWeb }));

    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('FARM_')));
    env.FARM_RUNTIME_DIR = runtime;
    if (managed) env.FARM_CONTROL_MANAGED = '1';
    if (override === 'pointer') env.FARM_WEB_ROOT_POINTER = customPointer;
    if (override === 'directory') env.FARM_WEB_ROOT = customWeb;

    const modulePath = source ? './src/config/runtime-paths.ts' : './dist/config/runtime-paths.js';
    const output = execFileSync(process.execPath, [
        ...(source ? ['--import', 'tsx'] : []),
        '-e',
        `const { getRuntimePaths, getWebRootInfo } = require(${JSON.stringify(modulePath)}); console.log(JSON.stringify([getRuntimePaths().webRoot, getWebRootInfo().webRoot]));`,
    ], { cwd: coreDir, env, encoding: 'utf8' });
    return { roots: JSON.parse(output), releaseWeb, customWeb };
}

test('source development uses the workspace web even with a saved deployment pointer', (t) => {
    const { roots } = readWebRoots(t);
    assert.deepEqual(roots, [workspaceWeb, workspaceWeb]);
});

test('managed and compiled processes keep using the saved deployment pointer', (t) => {
    for (const options of [{ managed: true }, { source: false }]) {
        const { roots, releaseWeb } = readWebRoots(t, options);
        assert.deepEqual(roots, [releaseWeb, releaseWeb]);
    }
});

test('source development honors explicit web pointer and directory overrides', (t) => {
    for (const override of ['pointer', 'directory']) {
        const { roots, customWeb } = readWebRoots(t, { override });
        assert.deepEqual(roots, [customWeb, customWeb]);
    }
});
