import { createHash, randomUUID } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  unlinkSync,
  existsSync,
} from "node:fs";
import { join } from "node:path";

const LIMIT = 8 * 1024 * 1024;
// Strict base64: canonical alphabet, correct padding, no inner whitespace.
const BASE64_STRICT = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const MAX_PIXELS = 16_000_000; // 16 MP
const MAX_DECODED_BYTES = 64 * 1024 * 1024; // conservative decode budget (4 bytes/px)
const MAX_ASPECT = 20;
const IMAGE_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);
const FONT_MIME = new Set(["font/ttf", "font/otf", "application/x-font-ttf"]);
const AUDIO_MIME = new Set(["audio/mpeg", "audio/wav", "audio/ogg", "audio/mp4", "audio/webm"]);
const MIME = new Map([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/webp", "webp"],
  ["font/ttf", "ttf"],
  ["font/otf", "otf"],
  ["application/x-font-ttf", "ttf"],
  ["audio/mpeg", "mp3"],
  ["audio/wav", "wav"],
  ["audio/ogg", "ogg"],
  ["audio/mp4", "m4a"],
  ["audio/webm", "webm"],
]);

function sniff(buf) {
  if (buf.length < 12) return null;
  if (buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (buf.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return "image/jpeg";
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP")
    return "image/webp";
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WAVE")
    return "audio/wav";
  if (buf.toString("ascii", 0, 4) === "OggS") return "audio/ogg";
  if (buf.toString("ascii", 0, 3) === "ID3" || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0))
    return "audio/mpeg";
  if (buf.toString("ascii", 4, 8) === "ftyp") return "audio/mp4";
  if (buf.toString("ascii", 0, 4) === "\x1a\x45\xdf\xa3") return "audio/webm";
  if (buf.toString("ascii", 0, 4) === "OTTO") return "font/otf";
  if (
    buf.length >= 4 &&
    (buf.readUInt32BE(0) === 0x00010000 || buf.toString("ascii", 0, 4) === "true")
  )
    return "font/ttf";
  return null;
}

// PNG dimensions come from IHDR; the file must carry IHDR + at least one IDAT + IEND.
function pngDimensions(buf) {
  if (buf.length < 33) throw new Error("PNG is truncated before the header completes");
  if (buf.toString("ascii", 12, 16) !== "IHDR") throw new Error("PNG IHDR chunk is missing");
  const chunks = [];
  let offset = 8;
  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString("ascii", offset + 4, offset + 8);
    if (offset + 8 + length + 4 > buf.length) throw new Error("PNG is truncated inside a chunk");
    chunks.push(type);
    offset += 12 + length;
    if (type === "IEND") break;
  }
  if (!chunks.includes("IDAT")) throw new Error("PNG is truncated: no image data chunk");
  if (!chunks.includes("IEND")) throw new Error("PNG is truncated before IEND");
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

// JPEG dimensions come from the first SOF marker (SOF0..SOF15 except DHT/JPG/DAC).
function jpegDimensions(buf) {
  let offset = 2;
  while (offset + 4 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset++;
      continue;
    }
    const marker = buf[offset + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9) break;
    const length = buf.readUInt16BE(offset + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (offset + 9 > buf.length) throw new Error("JPEG SOF segment is truncated");
      return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7) };
    }
    if (length < 2 || offset + 2 + length > buf.length) break;
    offset += 2 + length;
  }
  throw new Error("JPEG frame header (SOF) not found");
}

function webpDimensions(buf) {
  if (buf.length < 25) throw new Error("WebP container is truncated");
  const tag = buf.toString("ascii", 12, 16);
  if (tag === "VP8 ") {
    if (
      buf[20] !== 0x30 ||
      buf[21] !== 0x01 ||
      buf[22] !== 0x00 ||
      buf[23] !== 0x9d ||
      buf[24] !== 0x01 ||
      buf[25] !== 0x2a
    )
      throw new Error("WebP VP8 frame header is invalid");
    return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
  }
  if (tag === "VP8L") {
    if (buf[20] !== 0x2f) throw new Error("WebP VP8L signature is invalid");
    const bits = buf.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (tag === "VP8X") {
    return {
      width: buf.readUIntLE(24, 3) + 1,
      height: buf.readUIntLE(27, 3) + 1,
    };
  }
  throw new Error("WebP must use a VP8, VP8L or VP8X container");
}

// sfnt table directory must parse and every record must stay inside the file.
function validateFontDirectory(buf) {
  if (buf.length < 12) throw new Error("font file is too small for an sfnt header");
  const numTables = buf.readUInt16BE(4);
  if (numTables < 1 || numTables > 255) throw new Error("font table count is out of range");
  const directoryEnd = 12 + numTables * 16;
  if (directoryEnd > buf.length) throw new Error("font table directory is truncated");
  const known = new Set([
    "cmap",
    "head",
    "hhea",
    "hmtx",
    "maxp",
    "name",
    "glyf",
    "loca",
    "CFF ",
    "post",
    "OS/2",
  ]);
  let recognized = 0;
  for (let i = 0; i < numTables; i++) {
    const base = 12 + i * 16;
    const tag = buf.toString("ascii", base, base + 4);
    const offset = buf.readUInt32BE(base + 8);
    const length = buf.readUInt32BE(base + 12);
    if (!/^[\x20-\x7e]{4}$/.test(tag)) throw new Error("font table tag is not printable ASCII");
    if (known.has(tag)) recognized++;
    if (offset < directoryEnd || offset + length > buf.length || length > buf.length)
      throw new Error("font table record points outside the file");
  }
  if (recognized < 2) throw new Error("font table directory has no recognizable font tables");
}

function decodeStrict(text) {
  if (typeof text !== "string" || !text.length) throw new Error("asset data is missing");
  // Bound the request text before allocating any decode buffer.
  if (text.length > Math.ceil((LIMIT * 4) / 3) + 16) throw new Error("asset data is too large");
  if (!BASE64_STRICT.test(text)) throw new Error("asset base64 is malformed");
  const raw = Buffer.from(text, "base64");
  // Round-trip check: lenient decoders silently drop invalid characters.
  if (raw.length === 0 || raw.toString("base64").replace(/=+$/, "") !== text.replace(/=+$/, ""))
    throw new Error("asset base64 is malformed");
  if (raw.length > LIMIT) throw new Error("asset data is too large");
  return raw;
}

function assertDimensions(buf, mime) {
  let width, height;
  if (mime === "image/png") ({ width, height } = pngDimensions(buf));
  else if (mime === "image/jpeg") ({ width, height } = jpegDimensions(buf));
  else if (mime === "image/webp") ({ width, height } = webpDimensions(buf));
  else return { width: null, height: null };
  if (!width || !height || width < 1 || height < 1)
    throw new Error("image dimensions are zero or invalid");
  if (width > 4096 || height > 4096) throw new Error("image dimensions are too large");
  if (Math.max(width, height) / Math.min(width, height) > MAX_ASPECT)
    throw new Error("image aspect ratio is too extreme");
  if (width * height > MAX_PIXELS || width * height * 4 > MAX_DECODED_BYTES)
    throw new Error("image pixel budget or decoded memory is too large");
  return { width, height };
}

// Validate real bytes end to end; returns the trusted metadata for storage.
export function validateAssetBytes(raw, declaredMime) {
  if (!Buffer.isBuffer(raw) || !raw.length || raw.length > LIMIT)
    throw new Error("asset data is missing or too large");
  const detected = sniff(raw);
  if (!detected) throw new Error("asset magic bytes cannot be identified");
  if (declaredMime != null) {
    const normalized = MIME.has(declaredMime) ? declaredMime : null;
    if (!normalized) throw new Error("asset MIME type is not allowed");
    if (normalized !== detected)
      throw new Error("asset MIME type does not match the real file contents");
  }
  if (IMAGE_MIME.has(detected)) {
    const { width, height } = assertDimensions(raw, detected);
    return { mimeType: detected, width, height };
  }
  if (FONT_MIME.has(detected)) {
    validateFontDirectory(raw);
    return { mimeType: detected, width: null, height: null };
  }
  if (AUDIO_MIME.has(detected)) return { mimeType: detected, width: null, height: null };
  throw new Error("asset MIME type is not allowed");
}

const asAsset = (r) =>
  r
    ? {
        id: r.id,
        name: r.name,
        mimeType: r.mime_type,
        sizeBytes: r.size_bytes,
        width: r.width,
        height: r.height,
        sha256: r.sha256,
        createdAt: r.created_at,
        createdBy: r.created_by,
        metadata: JSON.parse(r.metadata || "{}"),
      }
    : null;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const actorLabel = (actor) =>
  actor && typeof actor === "object" ? String(actor.name || actor.id || "agent") : actor;

export const assetMethods = {
  assetRoot() {
    const root = join(this.dataDir, "assets", "originals");
    mkdirSync(root, { recursive: true });
    return root;
  },
  listAssets(limit = 100, filter = {}) {
    const mimeType =
      typeof filter === "string"
        ? filter
        : typeof filter?.mimeType === "string"
          ? filter.mimeType
          : "";
    const prefix = mimeType.replace(/[%_]/g, "").trim();
    const bound = Math.min(200, Math.max(0, Number.isFinite(Number(limit)) ? Number(limit) : 100));
    const rows = prefix
      ? this.db
          .prepare("SELECT * FROM assets WHERE mime_type LIKE ? ORDER BY created_at DESC LIMIT ?")
          .all(prefix + "%", bound)
      : this.db.prepare("SELECT * FROM assets ORDER BY created_at DESC LIMIT ?").all(bound);
    return rows.map((row) => {
      const asset = asAsset(row);
      asset.references = this.db
        .prepare(
          "SELECT owner_type ownerType,owner_id ownerId,role FROM asset_references WHERE asset_id=? ORDER BY owner_type,owner_id,role",
        )
        .all(row.id);
      return asset;
    });
  },
  getAsset(id) {
    if (typeof id !== "string" || !SAFE_ID.test(id)) return null;
    return asAsset(this.db.prepare("SELECT * FROM assets WHERE id=?").get(id));
  },
  assetPath(id) {
    const a = this.getAsset(id);
    if (!a) throw new Error("asset not found");
    return join(this.assetRoot(), id + ".bin");
  },
  readAsset(id) {
    return { asset: this.getAsset(id), data: readFileSync(this.assetPath(id)) };
  },
  uploadAsset(input = {}, actor = "agent") {
    const raw = decodeStrict(input.dataBase64);
    const { mimeType, width, height } = validateAssetBytes(raw, input.mimeType);
    const hash = createHash("sha256").update(raw).digest("hex"),
      old = this.db.prepare("SELECT * FROM assets WHERE sha256=?").get(hash);
    if (old) return { created: false, asset: asAsset(old) };
    const id = randomUUID(),
      now = this.clock(),
      name = String(input.name || id)
        .replace(/[^a-zA-Z0-9._-]/g, "-")
        .replace(/\.\.+/g, ".")
        .slice(0, 120);
    mkdirSync(this.assetRoot(), { recursive: true });
    writeFileSync(join(this.assetRoot(), id + ".bin"), raw, { flag: "wx" });
    try {
      this.db
        .prepare(
          "INSERT INTO assets(id,name,mime_type,size_bytes,width,height,sha256,created_at,created_by,metadata) VALUES(?,?,?,?,?,?,?,?,?,?)",
        )
        .run(
          id,
          name,
          mimeType,
          raw.length,
          width,
          height,
          hash,
          now,
          actorLabel(actor),
          JSON.stringify(this.safeMetadata(input.metadata)),
        );
      this.audit(actor, "asset.upload", { assetId: id, mimeType, sizeBytes: raw.length });
      return { created: true, asset: this.getAsset(id) };
    } catch (e) {
      try {
        unlinkSync(join(this.assetRoot(), id + ".bin"));
      } catch {}
      throw e;
    }
  },
  safeMetadata(meta) {
    if (!meta || typeof meta !== "object" || Array.isArray(meta)) return {};
    const out = {};
    for (const [k, v] of Object.entries(meta).slice(0, 20)) {
      if (typeof v === "string" && v.length <= 300) out[k.slice(0, 50)] = v.slice(0, 300);
      else if (typeof v === "number" || typeof v === "boolean") out[k.slice(0, 50)] = v;
    }
    return out;
  },
  // Replace the JSON fuzzy scan with the structured asset_references table.
  refreshAssetReferences(ownerType, ownerId, payloadJson) {
    this.db
      .prepare("DELETE FROM asset_references WHERE owner_type=? AND owner_id=?")
      .run(ownerType, ownerId);
    let parsed = payloadJson;
    if (typeof parsed === "string") {
      try {
        parsed = JSON.parse(parsed || "{}");
      } catch {
        parsed = {};
      }
    }
    if (!parsed || typeof parsed !== "object") return;
    const insert = this.db.prepare(
      "INSERT OR IGNORE INTO asset_references(asset_id,owner_type,owner_id,role,created_at) VALUES(?,?,?,?,?)",
    );
    for (const [field, role] of [
      ["fontAssetId", "font"],
      ["backgroundAssetId", "background"],
      ["frameAssetId", "frame"],
      ["audioAssetId", "audio"],
    ]) {
      const id = parsed[field];
      if (typeof id === "string" && SAFE_ID.test(id))
        insert.run(id, ownerType, ownerId, role, this.clock());
    }
  },
  deleteAsset(id, actor = "agent") {
    const asset = this.getAsset(id);
    if (!asset) throw new Error("asset not found");
    const ref = this.db
      .prepare("SELECT owner_type,owner_id,role FROM asset_references WHERE asset_id=? LIMIT 1")
      .get(id);
    if (ref) throw new Error("asset is referenced by " + ref.owner_type + " " + ref.owner_id);
    this.db.prepare("DELETE FROM assets WHERE id=?").run(id);
    // The row is gone; a failed unlink only leaves a file the orphan report can list.
    try {
      unlinkSync(join(this.assetRoot(), id + ".bin"));
    } catch (e) {
      this.audit(actor, "asset.delete.file-failed", { assetId: id, error: String(e.message) });
    }
    this.audit(actor, "asset.delete", { assetId: id });
    return { deleted: true, id };
  },
  // Read-only report: never deletes rows or files.
  assetOrphanReport() {
    const unreferencedAssets = this.db
      .prepare(
        "SELECT a.* FROM assets a LEFT JOIN asset_references r ON r.asset_id=a.id WHERE r.asset_id IS NULL ORDER BY a.created_at",
      )
      .all()
      .map(asAsset);
    const known = new Set(
      this.db
        .prepare("SELECT id FROM assets")
        .all()
        .map((r) => r.id),
    );
    const orphanFiles = existsSync(this.assetRoot())
      ? readdirSync(this.assetRoot()).filter(
          (f) => f.endsWith(".bin") && !known.has(f.slice(0, -4)),
        )
      : [];
    const dangling = [];
    for (const row of this.db.prepare("SELECT key,profile_json FROM display_profiles").all()) {
      let p = {};
      try {
        p = JSON.parse(row.profile_json || "{}");
      } catch {}
      for (const field of ["fontAssetId", "backgroundAssetId", "frameAssetId", "audioAssetId"])
        if (typeof p[field] === "string" && !known.has(p[field]))
          dangling.push({ ownerType: "display_profile", ownerId: row.key, assetId: p[field] });
    }
    return { unreferencedAssets, orphanFiles, danglingReferences: dangling };
  },
};
export { asAsset, sniff };
