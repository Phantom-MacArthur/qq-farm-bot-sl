export {};
declare function ensureYishuShareKeysDir(): string;
/**
 * 把任意来源（分享链接、手填、抓包）里的标识规范化成 UUID 形式。
 * 接受带连字符的 UUID、32 位裸十六进制、以及含 share_key=... 的整条链接/文本。
 * 解析不出来返回空串，由调用方决定是报错还是跳过。
 */
declare function normalizeShareKey(input: unknown): string;
declare function isValidShareKey(value: unknown): boolean;
declare function readYishuShareKey(gid: unknown): {
    gid: string;
    shareKey: string;
    activityId: string;
    dateKey: string;
    source: string;
    updatedAt: number;
} | null;
/**
 * 取某 gid 在指定日期（服务器日期，形如 2026-11-28）的分享标识。
 * dateKey 传空表示不校验日期，只读文件里的值（导入功能用）。
 */
declare function findYishuShareKey(gid: unknown, dateKey: string): {
    shareKey: string;
    activityId: string;
} | null;
declare function writeYishuShareKey(gid: unknown, input: {
    shareKey: unknown;
    activityId?: unknown;
    dateKey?: unknown;
    source?: unknown;
}): boolean;
/** 一次读出目录下所有标识，供比价扫描时按 gid 查表，避免每家铺子都读一次盘。 */
declare function listYishuShareKeys(): Map<string, {
    shareKey: string;
    activityId: string;
    dateKey: string;
    source: string;
}>;
/** 删掉某个 gid 的标识：比价列表里「移除这家」走这里。 */
declare function removeYishuShareKey(gid: unknown): boolean;
export { ensureYishuShareKeysDir, normalizeShareKey, isValidShareKey, readYishuShareKey, findYishuShareKey, writeYishuShareKey, listYishuShareKeys, removeYishuShareKey, };
//# sourceMappingURL=yishu-share-keys.d.ts.map