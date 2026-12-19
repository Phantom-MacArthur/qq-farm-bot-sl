'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { command, ARTIFACT_PATHS, distBranch, validateArtifacts, validateDistTree, withTemporaryIndex } = require('./prebuilt-artifacts.cjs');
const { buildEnv, targetFingerprints, turboArgs } = require('../core/src/services/update-plan.js');

async function main() {
    const root = path.resolve(__dirname, '..');
    const branch = distBranch(root);
    const git = (args, env) => command(root, 'git', args, { env }).trim();
    const current = git(['symbolic-ref', '--quiet', '--short', 'HEAD']);
    if (current === branch) throw new Error('请从源码分支发布预构建产物');
    if (git(['status', '--porcelain'])) throw new Error('请提交工作区改动后再发布 dist');
    const source = git(['rev-parse', 'HEAD']);
    if (!process.argv.includes('--no-build')) {
        command(root, process.execPath, [...turboArgs(root, ['web', 'backend']), '--force'], {
            inherit: true, env: buildEnv(),
        });
    }
    const fingerprints = await targetFingerprints(root);
    if (git(['rev-parse', 'HEAD']) !== source || git(['status', '--porcelain'])) {
        throw new Error('构建期间源码版本发生变化，请重新发布');
    }
    stageResources(root);
    validateArtifacts(root, fingerprints);
    const gitDir = git(['rev-parse', '--absolute-git-dir']);
    const commit = withTemporaryIndex(gitDir, env => {
        git(['read-tree', '--empty'], env);
        git(['add', '-f', '--', ...ARTIFACT_PATHS,
            ':(exclude)core/dist/bin', ':(exclude)web/dist/.previous-web'], env);
        const tree = git(['write-tree'], env);
        validateDistTree(root, tree);
        return git(['commit-tree', tree, '-m', `dist: build for ${source.slice(0, 7)}\n\nsource: ${source}`], env);
    });
    git(['update-ref', `refs/heads/${branch}`, commit]);
    if (!process.argv.includes('--no-push')) {
        command(root, 'git', ['push', '--force-with-lease', 'origin', `refs/heads/${branch}:refs/heads/${branch}`], { inherit: true });
    }
    console.log(`预构建产物 ${branch} @ ${commit.slice(0, 7)} 对应源码 ${source}`);
}

function stageResources(root) {
    const source = path.join(root, 'core/src');
    const destination = path.join(root, 'core/dist/resources');
    fs.rmSync(destination, { recursive: true, force: true });
    fs.mkdirSync(path.join(destination, 'utils'), { recursive: true });
    for (const directory of ['gameConfig', 'proto']) {
        fs.cpSync(path.join(source, directory), path.join(destination, directory), { recursive: true });
    }
    for (const file of ['tsdk.wasm', 'tsdk-wx.wasm']) {
        fs.copyFileSync(path.join(source, 'utils', file), path.join(destination, 'utils', file));
    }
}

main().catch(error => {
    console.error(`[publish-dist] ${error.message}`);
    process.exitCode = 1;
});
