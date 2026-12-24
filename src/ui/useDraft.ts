import { useEffect } from "react";
import { writeDraft, clearDraft } from "../lib/draft";

/** Keep `value` as the draft under `key` while `keep` is true; remove it once there is nothing to keep. A null key does nothing. */
export function useDraft(key: string | null, value: unknown, keep: boolean) {
  const json = keep ? JSON.stringify(value) : "";
  useEffect(() => { if (!key) return; if (keep) writeDraft(key, JSON.parse(json)); else clearDraft(key); }, [key, json, keep]);
}
