const test = require('node:test');
const assert = require('node:assert/strict');

const { mountWxLoginRoutes } = require('../dist/controllers/admin/wx-login-routes');
const { WxLoginService } = require('../dist/services/wx-login/service');
const { CookieJar } = require('../dist/services/wx-login/channels/http');

const taskPath = '/api/wx-login/tasks';

function harness(t) {
    t.mock.method(WxLoginService.prototype, 'createQrSession', async (channel) => ({
        session: { channel, state: 'state', uuid: 'qr', jar: new CookieJar() },
        qr: Buffer.from('qr'),
    }));
    const routes = new Map();
    const app = Object.fromEntries(['get', 'post', 'delete'].map(method => [
        method, (path, handler) => routes.set(method + path, handler),
    ]));
    mountWxLoginRoutes(app);
    async function request(method, path = '', taskId = '') {
        const res = {
            statusCode: 200,
            status(code) { this.statusCode = code; return this; },
            json(body) { this.body = body; return this; },
        };
        const route = routes.get(method + taskPath + (taskId ? '/:taskId' : '') + path);
        await route({ params: { taskId }, body: { channel: 'gameassist' } }, res);
        return res;
    }
    return request;
}

test('确认与取码要求正确的会话阶段，重复确认只交换一次', async (t) => {
    const request = harness(t);
    const { body: { data } } = await request('post');
    const { task_id: id } = data;
    assert.equal(data.channel, 'gameassist');
    try {
        assert.equal((await request('post', '/confirm', id)).statusCode, 409);
        t.mock.method(WxLoginService.prototype, 'poll', async () => 'authorized');
        assert.equal((await request('get', '/status', id)).body.data.status, 'authorized');

        const confirm = t.mock.method(WxLoginService.prototype, 'confirm', async () => {});
        assert.equal((await request('post', '/code', id)).statusCode, 409);
        const results = await Promise.all([request('post', '/confirm', id), request('post', '/confirm', id)]);
        assert.deepEqual(results.map(res => res.body.data.status), ['ready_for_code', 'ready_for_code']);
        assert.equal(confirm.mock.callCount(), 1);
    } finally {
        await request('delete', '', id);
    }
});

test('授权轮询返回时二维码已过期，任务不可确认', async (t) => {
    const request = harness(t);
    let now = 500_000;
    t.mock.method(Date, 'now', () => now);
    t.mock.method(WxLoginService.prototype, 'poll', async () => {
        now += 110_000;
        return 'authorized';
    });
    const { body: { data: { task_id: id } } } = await request('post');
    assert.equal((await request('get', '/status', id)).statusCode, 404);
    assert.equal((await request('post', '/confirm', id)).statusCode, 404);
});
