export const DAY = 86400000;
export const SCHEMA_VERSION = 1;
const ratings = new Set([1, 2, 3, 4]);
const W = [
  0.4, 0.6, 2.4, 5.8, 4.93, 0.94, 0.86, 0.01, 1.49, 0.14, 0.94, 2.1, 0.02, 0.09, 1.23, 1.0, 1.3,
];
const FACTOR = 19 / 81;
const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const clean = (v, n, max = 20000) => {
  if (typeof v !== "string" || !v.trim() || v.length > max)
    throw new Error(n + " must be a non-empty string");
  return v.trim();
};
const opt = (v, max = 20000) => (v == null || v === "" ? null : clean(v, "text", max));
const norm = (v) =>
  String(v || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
const toUrl = (v) => {
  if (!v) return null;
  const u = new URL(v);
  if (!["http:", "https:"].includes(u.protocol))
    throw new Error("only http(s) content links are allowed");
  u.hash = "";
  return u.toString();
};
const j = (v) => JSON.stringify(v || {});
const asContent = (r) =>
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
    consumedAt: r.consumed_at,
    consumedBy: r.consumed_by,
  };
export function schedule(s, rating, now) {
  const elapsed = s.lastReviewAt > 0 ? Math.max(0, (now - s.lastReviewAt) / DAY) : 0;
  const ret =
    s.stability > 0 && elapsed > 0 ? Math.pow(1 + (FACTOR * elapsed) / s.stability, -0.5) : 1;
  let stability, difficulty;
  if (s.reviewCount === 0) {
    stability = [W[0], W[1], W[2], W[3]][rating - 1];
    difficulty = Math.max(1, Math.min(10, W[4] - W[5] * (rating - 3)));
  } else {
    const proposed = W[4] - W[5] * (rating - 3);
    difficulty = Math.max(1, Math.min(10, W[6] * proposed + (1 - W[6]) * s.difficulty));
    const growth =
      s.stability *
      (1 + W[14] * Math.pow(s.stability, -W[11]) * (Math.exp(W[12] * (1 - ret)) - 1) * W[13]);
    if (rating === 1)
      stability = Math.max(
        0.1,
        Math.min(
          W[9] *
            Math.pow(s.difficulty, -W[10]) *
            (Math.pow(s.stability, -W[11]) * (Math.exp(W[12] * (1 - ret)) - 1) * W[13] + 1),
          s.stability * 0.5,
        ),
      );
    else if (rating === 2) stability = growth * W[15];
    else if (rating === 3) stability = growth;
    else stability = growth * W[16];
  }
  const interval = Math.max(1, (stability / FACTOR) * (Math.pow(0.9, -2) - 1));
  return {
    dueAt: now + Math.floor(interval * DAY),
    stability,
    difficulty,
    retrievability: 1,
    reviewCount: s.reviewCount + 1,
    lapseCount: s.lapseCount + (rating === 1 ? 1 : 0),
  };
}
