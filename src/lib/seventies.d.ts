// The drawn art of Yuzu (Seventies print). The file beside this one comes from the drawn-art work and is never edited here.
export const BOX: string;
export const PRINT: Record<string, string>;
export function drawing(key: string): string;
export function printSvg(key: string, opt?: { size?: number; label?: string; cls?: string }): string;
export function keyOf(emoji: string): string;
export function signSvg(x: string, opt?: { size?: number; label?: string; cls?: string }): string;
