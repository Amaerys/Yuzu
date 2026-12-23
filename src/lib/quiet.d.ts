export interface SharedKey { access_token: string; exp: number; email: string; own: boolean }
interface Ask { clientId: string; scope: string; hint?: string; narrow?: boolean }
export const SAY: Record<string, any>;
export function sharedOn(): boolean;
export function signOutShared(key?: { access_token?: string; own?: boolean } | null): boolean;
export function quietBusy(): boolean;
export function quietReset(): void;
export function quietToken(o: Ask): Promise<SharedKey | null>;
export function keepFresh(o: { minutesLeft: () => number; renew: () => void }): void;
export function tapSignIn(o: Ask): Promise<SharedKey>;
export const go: { to: (u: string) => void };
export function signInReturn(o?: { email?: string }): Promise<null | { ok: boolean; key?: SharedKey; message?: string }>;
export function topButton(o: { signedIn: boolean; syncing?: boolean }): { word: string; act: "signin" | "sync" | "" };
