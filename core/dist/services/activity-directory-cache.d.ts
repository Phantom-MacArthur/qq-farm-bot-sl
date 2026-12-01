export type ActivityDirectorySpace = 'farm' | 'ranch';
interface ActivityDirectoryCatalog {
    activities: unknown[];
    scannedAt: number;
}
export declare function getCachedActivityDirectory(space: ActivityDirectorySpace): ActivityDirectoryCatalog | null;
export declare function cacheActivityDirectory(space: ActivityDirectorySpace, snapshot: {
    activities?: unknown;
}): void;
export {};
//# sourceMappingURL=activity-directory-cache.d.ts.map