export {};

const { getAmbientSendContext, runWithSendContext } = require('./context');
const { error } = require('./model');

function forCurrentAccount() {
    if (!process.env.FARM_ACCOUNT_ID) throw error('RANCH_ACCOUNT_REQUIRED', '牧场操作缺少账号标识');

    async function spend<T>(plan: any, run: () => Promise<T>): Promise<T> {
        for (const cost of plan.costs) {
            const balance = plan.balances.find((row: any) => row.resourceKey === cost.resourceKey);
            if (!balance || balance.state !== 'known') throw error('RANCH_BALANCE_UNKNOWN', '牧场资源余额未确认');
            if (BigInt(balance.total) - BigInt(balance.locked) < BigInt(cost.amount)) {
                throw error('INSUFFICIENT_BALANCE', '牧场可用资源余额不足');
            }
        }
        let sent = 0;
        let first: { service: string; method: string } | undefined;
        const parent = getAmbientSendContext();
        try {
            return await runWithSendContext({
                check: (service: string, method: string) => parent?.check(service, method) || null,
                onSent: (service: string, method: string) => {
                    sent++;
                    first ??= { service, method };
                    parent?.onSent(service, method);
                },
            }, run);
        } catch (cause: any) {
            // 一次操作发出后若结果不明，只向调用方报告，不保存待处理记录或重发。
            const rejected = sent === 1 && cause.name === 'GatewayError'
                && cause.serviceName === first?.service && cause.methodName === first?.method;
            if (sent > 0 && !rejected) cause.outcomeUnknown = true;
            throw cause;
        }
    }
    // 调用方已持有上游自动操作锁，整个报价与写入共用同一串行任务。
    return { withLock: <T>(run: () => Promise<T>) => run(), spend };
}

module.exports = { forCurrentAccount };
