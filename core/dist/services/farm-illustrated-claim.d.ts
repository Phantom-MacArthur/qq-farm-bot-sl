type Book = 1 | 2 | 3;
export interface AutomaticIllustratedClaim {
    accountId: string;
    canContinue: () => boolean;
}
export interface IllustratedClaimSendOptions {
    beforeSend: () => Error | null;
    onSent: () => void;
}
export declare function submitAutomaticIllustratedClaim<T>(automation: AutomaticIllustratedClaim, book: Book, progress: {
    eligible: number[];
    claimed: number[];
}, route: {
    service: string;
    method: string;
}, send: (options: IllustratedClaimSendOptions) => Promise<{
    value: T;
    claimed: number[];
}>): Promise<T | null>;
export {};
//# sourceMappingURL=farm-illustrated-claim.d.ts.map