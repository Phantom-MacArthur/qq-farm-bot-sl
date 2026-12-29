const assert = require('node:assert/strict');
const test = require('node:test');
const { types, loadProto } = require('../dist/utils/proto');

test('雪乡围炉组信息没有规则时从客户端活动配置加载主规则与特殊祈愿说明', async t => {
    await loadProto();
    const network = require('../dist/utils/network');
    t.mock.method(network, 'sendMsgAsync', async (_service, method) => {
        if (method === 'GetGroup') {
            const group = { activity: { activity_id: 2026122201, extra: '{}' } };
            return { body: types.GetGroupReply.encode({ group }).finish() };
        }
        assert.equal(method, 'Bag');
        return { body: types.BagReply.encode({ item_bag: { items: [] } }).finish() };
    });
    const { createWinterWishActivityService } = require('../dist/services/activity-center/winter-wish');
    const { rules } = await createWinterWishActivityService().getWinterWishActivity();
    assert.ok(rules.includes('【祈愿规则】'));
    assert.ok(rules.includes('【特殊祈愿说明】'));
    assert.ok(rules.every(line => !line.includes('<b>')));
});
