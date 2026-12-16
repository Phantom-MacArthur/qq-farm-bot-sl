import crypto from 'node:crypto';
import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
import { WxLoginService } from '../../services/wx-login/service';
import type { ScanStatus, WxLoginSession } from '../../services/wx-login/service';

export { };

const wxLoginAdapter = require('../../services/wx-login/adapter');
const { listChannels, getChannel, isChannelAvailable } = require('../../services/wx-login/channels/registry');

const TARGET_APP_ID = 'wx5306c5978fdb76e4';
const TASK_TTL_MS = 110_000;
type Status = ScanStatus | 'ready_for_code' | 'failed';
type Action = 'poll' | 'confirm' | 'code';
interface Task {
    id: string;
    accountId: string;
    expiresAt: number;
    expiryTimer?: NodeJS.Timeout;
    status: Status;
    session: WxLoginSession;
    qr: Buffer;
    code?: string;
    pending?: { action: Action; result: Promise<void> };
}
const tasks = new Map<string, Task>();
const wxLogin = new WxLoginService();

function destroy(task: Task): void {
    clearTimeout(task.expiryTimer);
    wxLogin.destroy(task.session);
    task.code = undefined;
    tasks.delete(task.id);
}
function publicTask(task: Task) {
    const channel = getChannel(task.session.channel);
    return {
        task_id: task.id,
        app_id: TARGET_APP_ID,
        status: task.status,
        channel: channel.id,
        channel_label: channel.label,
        can_refresh: channel.canRefresh,
        expires_at: Math.floor(task.expiresAt / 1000),
    };
}

function requireActiveTask(task: Task | undefined, res: Response): task is Task {
    if (task && Date.now() < task.expiresAt && tasks.get(task.id) === task) return true;
    if (task) destroy(task);
    res.status(404).json({ ok: false, error: '二维码任务已取消或过期，请重新获取' });
    return false;
}

function findTask(req: Request, res: Response): Task | null {
    const task = tasks.get(String(req.params.taskId || ''));
    return requireActiveTask(task, res) ? task : null;
}

async function createTask(accountId: string, channelId?: string): Promise<Task> {
    const { session, qr } = await wxLogin.createQrSession(channelId);
    const task: Task = {
        id: crypto.randomBytes(32).toString('hex'), accountId, expiresAt: Date.now() + TASK_TTL_MS,
        status: 'waiting', session, qr,
    };
    tasks.set(task.id, task);
    task.expiryTimer = setTimeout(() => destroy(task), TASK_TTL_MS);
    task.expiryTimer.unref();
    return task;
}

async function runTaskAction(task: Task, res: Response, action: Action, operation: () => Promise<void>): Promise<boolean> {
    if (task.pending && task.pending.action !== action) {
        res.status(409).json({ ok: false, error: '微信扫码任务正在处理，请稍后重试' });
        return false;
    }
    if (!task.pending) {
        task.pending = { action, result: operation().finally(() => { task.pending = undefined; }) };
    }
    try {
        await task.pending.result;
        return requireActiveTask(task, res);
    } catch (error: any) {
        if (!requireActiveTask(task, res)) return false;
        task.status = 'failed';
        destroy(task);
        res.status(502).json({ ok: false, error: error.message });
        return false;
    }
}

function mountWxLoginRoutes(app: Application, _ctx: AdminContext): void {

    // 渠道列表由注册表下发：顺序、展示名、失效标记都在后端一处维护。
    app.get('/api/wx-login/channels', (_req, res) => {
        res.json({ ok: true, data: { channels: listChannels(), default_channel: getChannel().id } });
    });

    app.post('/api/wx-login/tasks', async (req, res) => {
        if (req.body?.app_id && req.body.app_id !== TARGET_APP_ID) return res.status(400).json({ ok: false, error: 'Unsupported app_id' });
        const requested = req.body?.channel;
        if (requested !== undefined && typeof requested !== 'string') return res.status(400).json({ ok: false, error: 'Unsupported channel' });
        if (typeof requested === 'string' && requested && !listChannels().some((item: any) => item.id === requested)) {
            return res.status(400).json({ ok: false, error: 'Unsupported channel' });
        }
        // 失效渠道在界面上已置灰，这里再挡一次，避免绕过前端拿到必然失败的二维码。
        if (typeof requested === 'string' && requested && !isChannelAvailable(requested)) {
            return res.status(400).json({ ok: false, error: '该扫码渠道已停用，请改用腾讯手游助手或雷电模拟器' });
        }
        try {
            const task = await createTask(String(req.body?.account_id ?? '').trim(), typeof requested === 'string' ? requested : undefined);
            res.json({ ok: true, data: { ...publicTask(task), qr_url: `/api/wx-login/tasks/${task.id}/qr` } });
        } catch (error: any) {
            res.status(502).json({ ok: false, error: error.message });
        }
    });
    app.get('/api/wx-login/tasks/:taskId/qr', (req, res) => { const task = findTask(req, res); if (task) res.type('jpeg').send(task.qr); });
    app.delete('/api/wx-login/tasks/:taskId', (req, res) => {
        const taskId = String(req.params.taskId || '');
        const task = tasks.get(taskId);
        // 取码后二维码任务会结束，关闭弹窗仍需释放尚未保存的凭证。
        const released = wxLoginAdapter.releasePendingWxInfo(taskId);
        if (!task && !released) return res.status(404).json({ ok: false, error: 'Login task not found or expired' });
        if (task) destroy(task);
        return res.json({ ok: true });
    });
    app.get('/api/wx-login/tasks/:taskId/status', async (req, res) => {
        const task = findTask(req, res);
        if (!task) return;
        if (task.status !== 'authorized' && task.status !== 'ready_for_code') {
            const active = await runTaskAction(task, res, 'poll', async () => {
                task.status = await wxLogin.poll(task.session);
            });
            if (!active) return;
        }
        const data = publicTask(task);
        if (task.status === 'cancelled' || task.status === 'expired') destroy(task);
        res.json({ ok: true, data });
    });
    app.post('/api/wx-login/tasks/:taskId/confirm', async (req, res) => {
        const task = findTask(req, res);
        if (!task) return;
        if (task.status === 'ready_for_code') return res.json({ ok: true, data: publicTask(task) });
        if (task.status !== 'authorized') return res.status(409).json({ ok: false, error: '请先扫描二维码并确认授权' });
        const active = await runTaskAction(task, res, 'confirm', async () => {
            await wxLogin.confirm(task.session);
            task.status = 'ready_for_code';
        });
        if (active) res.json({ ok: true, data: publicTask(task) });
    });
    app.post('/api/wx-login/tasks/:taskId/code', async (req, res) => {
        const task = findTask(req, res);
        if (!task) return;
        if (task.status !== 'ready_for_code') return res.status(409).json({ ok: false, error: '请先确认微信授权' });
        const active = await runTaskAction(task, res, 'code', async () => {
            task.code = await wxLogin.issueCode(task.session, TARGET_APP_ID);
        });
        if (!active || !requireActiveTask(task, res)) return;
        try {
            if (!task.code) throw new Error('未获取到微信登录 Code');
            // Code 已取得，长效凭据留在服务端等待账号保存。
            wxLoginAdapter.registerPendingWxInfo(task.id, {
                accountId: task.accountId,
                wxid: task.session.openid || '',
                refreshtoken: task.session.refreshtoken || '',
                accesstoken: task.session.accesstoken || '',
                loginBuffer: task.session.loginBuffer || '',
                wxLoginGuid: String(task.session.providerData?.guid || ''),
                nickname: task.session.nickname || '',
                wxLoginProvider: getChannel(task.session.channel).id,
                expiresIn: task.session.expires_in,
                expiresAt: task.session.expires_at,
            });
            const data = {
                session_id: task.id,
                openid: task.session.openid,
                app_id: TARGET_APP_ID,
                code: task.code,
                nickname: task.session.nickname || '',
                err_msg: 'login:ok',
            };
            destroy(task);
            res.json({ ok: true, data });
        } catch (error: any) {
            task.status = 'failed';
            if (tasks.get(task.id) === task) destroy(task);
            res.status(502).json({ ok: false, error: error.message });
        }
    });
}
module.exports = { mountWxLoginRoutes };
