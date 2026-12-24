export interface FixItem { kind: string; id: string; title?: string; hush?: boolean }
export interface FeedbackOptions {
  key: string; app: string; name: string; version: string; screen?: () => string; signedIn: () => boolean;
  api: (url: string, opts?: any) => Promise<any>; look?: Record<string, string>; note?: string; pictures?: boolean;
}
export interface Feedback { row(): HTMLElement; open(item?: FixItem | null): HTMLElement; flush(o?: { now?: boolean }): Promise<boolean>; waiting(): number; read(): any }
export const TITLE: string;
export function cleanItem(x: unknown): any;
export function clean(d: unknown): { items: any[]; gone: Record<string, number> };
export function merge(a: unknown, b: unknown): { items: any[]; gone: Record<string, number> };
export function createFeedback(o: FeedbackOptions): Feedback;
export function about(item: FixItem, icon?: string): { label: string; icon: string; run: () => void } | null;
export function openFix(item?: FixItem | null): HTMLElement | undefined;
export function fixRow(): HTMLElement | null;
