const SOURCES = new Set(["default", "recording", "tts", "mute"]);
const TRIGGERS = new Set(["click", "auto"]);

export function normalizeVoice(input) {
  if (input == null) return { source: "default", trigger: "click", audioAssetId: null };
  if (typeof input !== "object" || Array.isArray(input)) throw new Error("voice must be an object");
  const source = SOURCES.has(input.source) ? input.source : "default";
  const trigger = TRIGGERS.has(input.trigger) ? input.trigger : "click";
  let audioAssetId =
    typeof input.audioAssetId === "string" && input.audioAssetId.trim()
      ? input.audioAssetId.trim().slice(0, 100)
      : null;
  if (source === "recording" && !audioAssetId)
    throw new Error("recording voice requires audioAssetId");
  if (source === "tts" || source === "mute") audioAssetId = null;
  return { source, trigger, audioAssetId };
}

export function parseVoice(json) {
  try {
    return normalizeVoice(typeof json === "string" ? JSON.parse(json || "{}") : json);
  } catch {
    return { source: "default", trigger: "click", audioAssetId: null };
  }
}

export function resolvePlayback(voice, profile = {}, text = "") {
  const v = normalizeVoice(voice);
  if (v.source === "mute")
    return { mode: "mute", trigger: v.trigger, generated: false, source: "mute" };
  if (v.source === "recording")
    return {
      mode: "audio",
      assetId: v.audioAssetId,
      trigger: v.trigger,
      generated: false,
      source: "recording",
    };
  if (v.source === "tts")
    return { mode: "tts", trigger: v.trigger, generated: true, source: "tts", text };
  if (profile.audioAssetId)
    return {
      mode: "audio",
      assetId: profile.audioAssetId,
      trigger: v.trigger,
      generated: false,
      source: "profile-audio",
    };
  if (profile.tts && profile.tts.enabled === false)
    return { mode: "mute", trigger: v.trigger, generated: false, source: "default-disabled" };
  if (profile.tts && profile.tts.mode === "service")
    return { mode: "tts", trigger: v.trigger, generated: true, source: "profile-service", text };
  return {
    mode: "system",
    trigger: v.trigger,
    generated: false,
    source: "profile-system",
    text,
    locale: profile.tts?.locale || null,
    voiceId: profile.tts?.voiceId || null,
    rate: profile.tts?.rate ?? 1,
    pitch: profile.tts?.pitch ?? 1,
    engine: profile.tts?.engine || null,
    fallback: profile.tts?.fallback || "default",
  };
}

export const voiceMethods = {
  assertVoiceAsset(voice) {
    const v = normalizeVoice(voice);
    if (v.source !== "recording") return v;
    const asset = this.getAsset(v.audioAssetId);
    if (!asset) throw new Error("voice audioAssetId does not reference an existing asset");
    if (!String(asset.mimeType).startsWith("audio/"))
      throw new Error("voice audioAssetId must reference an audio asset");
    return v;
  },
  setCardVoice(cardId, input, actor = "agent") {
    const card = this.card(cardId);
    if (!card) throw new Error("card not found");
    const voice = this.assertVoiceAsset(input);
    this.db.prepare("UPDATE study_cards SET voice_json=? WHERE id=?").run(JSON.stringify(voice), cardId);
    this.refreshAssetReferences("study_card", cardId, { audioAssetId: voice.audioAssetId });
    this.audit(actor, "study.card.voice", { cardId, source: voice.source, trigger: voice.trigger });
    return this.card(cardId);
  },
  setContentVoice(contentId, input, actor = "agent") {
    const row = this.db.prepare("SELECT id FROM contents WHERE id=?").get(contentId);
    if (!row) throw new Error("content not found");
    const voice = this.assertVoiceAsset(input);
    this.db.prepare("UPDATE contents SET voice_json=? WHERE id=?").run(JSON.stringify(voice), contentId);
    this.refreshAssetReferences("content", contentId, {
      ...(this.findContent({ id: contentId })?.presentation || {}),
      audioAssetId: voice.audioAssetId,
    });
    this.audit(actor, "content.voice", { contentId, source: voice.source, trigger: voice.trigger });
    return this.findContent({ id: contentId });
  },
};
