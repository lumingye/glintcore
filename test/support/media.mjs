import { deflateSync } from "node:zlib";

// Minimal CRC-32 (IEEE 802.3) used by PNG chunks.
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length, 0);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([head, body, tail]);
};

// Real, structurally valid PNG (color type 2, RGB) with an IHDR-derived size.
export function makePng(width, height, { truncateAt = null, zeroSize = false } = {}) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(zeroSize ? 0 : width, 0);
  ihdr.writeUInt32BE(zeroSize ? 0 : height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type RGB
  const row = Buffer.alloc(1 + width * 3, 0xfe);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return truncateAt == null ? png : png.subarray(0, truncateAt);
}

// JPEG with well-formed APP0, SOF0, SOS and EOI segments; SOF0 carries the size.
export function makeJpeg(width, height) {
  const app0 = Buffer.alloc(18); // FFE0 + len 0x0010 + JFIF payload
  app0[0] = 0xff;
  app0[1] = 0xe0;
  app0.writeUInt16BE(16, 2);
  app0.write("JFIF\0", 4, "ascii");
  const sof = Buffer.alloc(13); // FFC0 + len 11 + 9-byte payload
  sof[0] = 0xff;
  sof[1] = 0xc0;
  sof.writeUInt16BE(11, 2);
  sof[4] = 8; // precision
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  sof[9] = 1; // one component
  sof[10] = 1;
  sof[11] = 0x11;
  sof[12] = 0;
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x0a, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00]);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    app0,
    sof,
    sos,
    Buffer.from([0xff, 0xd9]),
  ]);
}

// WebP VP8 (lossy): RIFF/WEBP + "VP8 " chunk; keyframe tag, start code, 14-bit size.
export function makeWebpVp8(width, height) {
  const payload = Buffer.alloc(10);
  payload[0] = 0x30;
  payload[1] = 0x01;
  payload[2] = 0x00; // keyframe tag
  payload[3] = 0x9d;
  payload[4] = 0x01;
  payload[5] = 0x2a; // start code
  payload.writeUInt16LE(width & 0x3fff, 6);
  payload.writeUInt16LE(height & 0x3fff, 8);
  const chunk = Buffer.alloc(8);
  chunk.write("VP8 ", 0, "ascii");
  chunk.writeUInt32LE(payload.length, 4);
  const header = Buffer.alloc(12);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(4 + chunk.length + payload.length, 4);
  header.write("WEBP", 8, "ascii");
  return Buffer.concat([header, chunk, payload]);
}

// WebP VP8L (lossless): signature byte 0x2f followed by 14-bit packed size.
export function makeWebpVp8l(width, height) {
  const payload = Buffer.alloc(5);
  payload[0] = 0x2f; // lossless signature
  const bits = ((width - 1) & 0x3fff) | ((((height - 1) & 0x3fff) << 14) >>> 0);
  payload.writeUInt32LE(bits >>> 0, 1);
  const chunk = Buffer.alloc(8);
  chunk.write("VP8L", 0, "ascii");
  chunk.writeUInt32LE(payload.length, 4);
  const header = Buffer.alloc(12);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(4 + chunk.length + payload.length, 4);
  header.write("WEBP", 8, "ascii");
  return Buffer.concat([header, chunk, payload]);
}

// WebP VP8X (extended): flags + 3 reserved bytes + 24-bit canvas size stored minus one.
export function makeWebpVp8x(width, height) {
  const payload = Buffer.alloc(10); // flags(1) + reserved(3) + W(3) + H(3)
  payload[0] = 0x10; // canvas flag
  payload.writeUIntLE((width - 1) & 0xffffff, 4, 3);
  payload.writeUIntLE((height - 1) & 0xffffff, 7, 3);
  const chunk = Buffer.alloc(8);
  chunk.write("VP8X", 0, "ascii");
  chunk.writeUInt32LE(payload.length, 4);
  const header = Buffer.alloc(12);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(4 + chunk.length + payload.length, 4);
  header.write("WEBP", 8, "ascii");
  return Buffer.concat([header, chunk, payload]);
}

// Minimal sfnt with a parseable table directory (TTF flavor).
export function makeTtf({ numTables = 2, corrupt = null } = {}) {
  const tables = [
    { tag: "head", data: Buffer.alloc(54, 1) },
    { tag: "maxp", data: Buffer.alloc(32, 1) },
  ].slice(0, Math.max(1, Math.min(16, numTables)));
  const declared = corrupt === "numTables" ? 0x7fff : tables.length;
  const offsetBase = 12 + tables.length * 16;
  const records = [];
  let cursor = offsetBase;
  for (const t of tables) {
    const record = Buffer.alloc(16);
    record.write(t.tag, 0, "ascii");
    record.writeUInt32BE(0, 4); // checksum
    record.writeUInt32BE(corrupt === "offset" ? 0xffff0000 : cursor, 8);
    record.writeUInt32BE(corrupt === "length" ? 0xffff0000 : t.data.length, 12);
    records.push(record);
    cursor += t.data.length;
  }
  const header = Buffer.alloc(12);
  header.writeUInt32BE(0x00010000, 0);
  header.writeUInt16BE(declared, 4);
  header.writeUInt16BE(0, 6);
  header.writeUInt16BE(0, 8);
  header.writeUInt16BE(0, 10);
  return Buffer.concat([header, ...records, ...tables.map((t) => t.data)]);
}

// OTF flavor: 'OTTO' with a CFF + head table directory.
export function makeOtf() {
  const cff = Buffer.from("dummy-cff-payload", "ascii");
  const head = Buffer.alloc(54, 1);
  const records = Buffer.alloc(32);
  records.write("CFF ", 0, "ascii");
  records.writeUInt32BE(0, 4);
  records.writeUInt32BE(12 + 32, 8);
  records.writeUInt32BE(cff.length, 12);
  records.write("head", 16, "ascii");
  records.writeUInt32BE(0, 20);
  records.writeUInt32BE(12 + 32 + cff.length, 24);
  records.writeUInt32BE(head.length, 28);
  const header = Buffer.alloc(12);
  header.write("OTTO", 0, "ascii");
  header.writeUInt16BE(2, 4);
  return Buffer.concat([header, records, cff, head]);
}

export function makeWav(fill = 0x7f) {
  const data = Buffer.alloc(16, fill);
  const buf = Buffer.alloc(44 + data.length);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + data.length, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(8000, 24);
  buf.writeUInt32LE(8000, 28);
  buf.writeUInt16LE(1, 32);
  buf.writeUInt16LE(8, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(data.length, 40);
  data.copy(buf, 44);
  return buf;
}

export const b64 = (buf) => Buffer.from(buf).toString("base64");
