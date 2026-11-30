import "server-only";

import { GoogleApiError } from "./calendar";
import type { GmailPart } from "./email-task";

// Gmail API v1, קריאה בלבד (gmail.readonly), ישירות ב-REST. צד שרת בלבד.
const BASE = "https://gmail.googleapis.com/gmail/v1/users/me";

async function gmailFetch<T>(accessToken: string, path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new GoogleApiError(res.status, body.error?.message ?? `Gmail ${res.status}`);
  }
  return (await res.json()) as T;
}

// מזהי הודעות שתואמות לחיפוש (בלי ספאם ואשפה, כברירת המחדל של Gmail)
export async function searchMessageIds(accessToken: string, query: string, max = 50): Promise<string[]> {
  const params = new URLSearchParams({ q: query, maxResults: String(max) });
  const data = await gmailFetch<{ messages?: { id: string }[] }>(accessToken, `/messages?${params}`);
  return (data.messages ?? []).map((m) => m.id);
}

export type GmailMessage = { id: string; internalDate?: string; payload: GmailPart };

export async function getMessage(accessToken: string, id: string): Promise<GmailMessage> {
  return gmailFetch<GmailMessage>(accessToken, `/messages/${encodeURIComponent(id)}?format=full`);
}
