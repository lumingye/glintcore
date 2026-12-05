import { createHash } from "node:crypto";
import { parseVoice } from "./voice.mjs";
const day = (ms) => new Date(ms).toISOString().slice(0, 10);
export const clean = (v, n, max = 20000) => {
  if (typeof v !== "string" || !v.trim() || v.length > max)
    throw new Error(n + " must be a non-empty string");
  return v.trim();
};
export const opt = (v, max = 20000) => (v == null || v === "" ? null : clean(v, "text", max));
export const norm = (v) =>
  String(v || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
export const toUrl = (v) => {
  if (!v) return null;
  const u = new URL(v);
  if (!["http:", "https:"].includes(u.protocol))
    throw new Error("only http(s) content links are allowed");
  u.hash = "";
  return u.toString();
};
export const json = (v) => JSON.stringify(v || {});
export const asContent = (r) =>
  r && {
    id: r.id,
    type: r.type,
    source: { type: r.source_type, name: r.source_name, itemId: r.source_item_id },
    dedupeKey: r.dedupe_key,
    title: r.title,
    body: r.body,
    url: r.url,
    mediaUrl: r.media_url,
    agentNote: r.agent_note,
    createdAt: r.created_at,
    displayAt: r.display_at,
    expiresAt: r.expires_at,
    createdBy: r.created_by,
    target: r.target,
    schemaVersion: r.schema_version,
    status: r.status,
    displayedAt: r.displayed_at ?? null,
    consumedAt: r.consumed_at,
    consumedBy: r.consumed_by,
    placement: r.placement || "normal",
    presentation: (() => {
      try {
        return JSON.parse(r.presentation_json || "{}");
      } catch {
        return {};
      }
    })(),
    interaction: (() => {
      try {
        return JSON.parse(r.presentation_json || "{}").interaction || null;
      } catch {
        return null;
      }
    })(),
    voice: parseVoice(r.voice_json),
  };
export const asStudyCard = (r) =>
  r && {
    id: r.id,
    deckId: r.deck_id,
    front: r.front,
    back: r.back,
    cardType: r.card_type,
    language: r.language,
    createdAt: r.created_at,
    createdBy: r.created_by,
    voice: parseVoice(r.voice_json),
  };
export const fingerprint = (title, body) =>
  createHash("sha256")
    .update(norm(title) + "\n" + norm(body))
    .digest("hex");
