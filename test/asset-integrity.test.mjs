import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { CoreApp } from "../server/core.mjs";
import { testWorkDir } from "./support/workdir.mjs";
import {
  b64,
  makeJpeg,
  makeOtf,
  makePng,
  makeTtf,
  makeWebpVp8,
  makeWebpVp8l,
  makeWebpVp8x,
} from "./support/media.mjs";

const newApp = (t, name) => {
  const work = testWorkDir(t, name);
  const app = new CoreApp({
    dbPath: resolve(work.dir, name + ".sqlite"),
    clock: () => 1700000000000,
  });
  work.addCleanup(() => app.close());
  return { app, work };
};
const png = b64(makePng(64, 64));
const ttf = b64(makeTtf());
const randomBytes = b64(Buffer.from(Array.from({ length: 256 }, (_, i) => (i * 37 + 11) % 256)));

test("assets: random bytes claiming image/png are rejected (no MIME fallback)", (t) => {
  const { app } = newApp(t, "asset-random-png");
  assert.throws(
    () => app.uploadAsset({ name: "x.png", mimeType: "image/png", dataBase64: randomBytes }),
    /magic|type/i,
  );
});

test("assets: random bytes claiming font/ttf are rejected", (t) => {
  const { app } = newApp(t, "asset-random-ttf");
  assert.throws(
    () => app.uploadAsset({ name: "x.ttf", mimeType: "font/ttf", dataBase64: randomBytes }),
    /magic|type/i,
  );
});

test("assets: truncated PNG is rejected", (t) => {
  const { app } = newApp(t, "asset-truncated-png");
  const full = makePng(32, 32);
  for (const cut of [12, 24, 40]) {
    assert.throws(
      () =>
        app.uploadAsset({
          name: "cut.png",
          mimeType: "image/png",
          dataBase64: b64(full.subarray(0, cut)),
        }),
      /truncat|incomplete|invalid/i,
      "cut at " + cut + " must be rejected",
    );
  }
});

test("assets: oversized JPEG dimensions are rejected and normal ones accepted", (t) => {
  const { app } = newApp(t, "asset-jpeg");
  assert.throws(
    () =>
      app.uploadAsset({
        name: "big.jpg",
        mimeType: "image/jpeg",
        dataBase64: b64(makeJpeg(20000, 20000)),
      }),
    /dimension/i,
  );
  const ok = app.uploadAsset({
    name: "ok.jpg",
    mimeType: "image/jpeg",
    dataBase64: b64(makeJpeg(320, 240)),
  });
  assert.equal(ok.asset.mimeType, "image/jpeg");
  assert.equal(ok.asset.width, 320);
  assert.equal(ok.asset.height, 240);
});

test("assets: WebP VP8, VP8L and VP8X containers are dimension-checked", (t) => {
  const { app } = newApp(t, "asset-webp");
  for (const [label, build] of [
    ["VP8", makeWebpVp8],
    ["VP8L", makeWebpVp8l],
    ["VP8X", makeWebpVp8x],
  ]) {
    const small = app.uploadAsset({
      name: label + "-small.webp",
      mimeType: "image/webp",
      dataBase64: b64(build(200, 100)),
    });
    assert.equal(small.asset.width, 200, label + " width");
    assert.equal(small.asset.height, 100, label + " height");
    assert.throws(
      () =>
        app.uploadAsset({
          name: label + "-big.webp",
          mimeType: "image/webp",
          dataBase64: b64(build(9000, 9000)),
        }),
      /dimension/,
      label + " oversized must be rejected",
    );
  }
});

test("assets: declared MIME must match real magic bytes", (t) => {
  const { app } = newApp(t, "asset-mime-magic");
  assert.throws(
    () => app.uploadAsset({ name: "lie.jpg", mimeType: "image/jpeg", dataBase64: png }),
    /match|MIME/i,
  );
  assert.throws(
    () => app.uploadAsset({ name: "lie.ttf", mimeType: "font/ttf", dataBase64: png }),
    /match|MIME/i,
  );
  const ok = app.uploadAsset({ name: "truth.png", mimeType: "image/png", dataBase64: png });
  assert.equal(ok.asset.mimeType, "image/png");
});

test("assets: strict base64 rejects illegal characters, truncation and bad padding", (t) => {
  const { app } = newApp(t, "asset-base64");
  for (const bad of [
    png.slice(0, 40) + "!",
    png.slice(0, 40) + "@@",
    png.slice(0, -4) + "====",
    png.slice(0, 40) + " .",
    "!!!!",
  ]) {
    assert.throws(
      () => app.uploadAsset({ name: "bad.png", mimeType: "image/png", dataBase64: bad }),
      /base64/i,
    );
  }
});

test("assets: request text length is bounded before decode", (t) => {
  const { app } = newApp(t, "asset-too-large");
  const huge = "A".repeat(12 * 1024 * 1024);
  assert.throws(
    () => app.uploadAsset({ name: "huge.png", mimeType: "image/png", dataBase64: huge }),
    /large|length/i,
  );
});

test("assets: zero size, extreme aspect ratio and pixel overflow are rejected", (t) => {
  const { app } = newApp(t, "asset-dims");
  assert.throws(
    () =>
      app.uploadAsset({
        name: "zero.png",
        mimeType: "image/png",
        dataBase64: b64(makePng(64, 64, { zeroSize: true })),
      }),
    /dimension/i,
  );
  assert.throws(
    () =>
      app.uploadAsset({
        name: "wide.png",
        mimeType: "image/png",
        dataBase64: b64(makePng(4000, 30)),
      }),
    /aspect|dimension/i,
  );
  assert.throws(
    () =>
      app.uploadAsset({
        name: "tall.webp",
        mimeType: "image/webp",
        dataBase64: b64(makeWebpVp8x(3000, 5000)),
      }),
    /aspect|dimension|memory/i,
  );
});

test("assets: fonts require a parseable sfnt table directory", (t) => {
  const { app } = newApp(t, "asset-font");
  assert.throws(
    () =>
      app.uploadAsset({
        name: "bad-num.ttf",
        mimeType: "font/ttf",
        dataBase64: b64(makeTtf({ corrupt: "numTables" })),
      }),
    /font/i,
  );
  assert.throws(
    () =>
      app.uploadAsset({
        name: "bad-off.ttf",
        mimeType: "font/ttf",
        dataBase64: b64(makeTtf({ corrupt: "offset" })),
      }),
    /font/i,
  );
  assert.throws(
    () =>
      app.uploadAsset({
        name: "bad-len.ttf",
        mimeType: "font/ttf",
        dataBase64: b64(makeTtf({ corrupt: "length" })),
      }),
    /font/i,
  );
  const okTtf = app.uploadAsset({ name: "real.ttf", mimeType: "font/ttf", dataBase64: ttf });
  assert.equal(okTtf.asset.mimeType, "font/ttf");
  const okOtf = app.uploadAsset({
    name: "real.otf",
    mimeType: "font/otf",
    dataBase64: b64(makeOtf()),
  });
  assert.equal(okOtf.asset.mimeType, "font/otf");
});

test("assets: duplicate hash dedupes and names are path-sanitized", (t) => {
  const { app } = newApp(t, "asset-dedupe");
  const first = app.uploadAsset({ name: "one.png", mimeType: "image/png", dataBase64: png });
  const second = app.uploadAsset({ name: "two.png", mimeType: "image/png", dataBase64: png });
  assert.equal(second.created, false);
  assert.equal(second.asset.id, first.asset.id);
  const weird = app.uploadAsset({
    name: "../../etc/passwd.png",
    mimeType: "image/jpeg",
    dataBase64: b64(makeJpeg(20, 20)),
  });
  assert.match(weird.asset.name, /^[a-zA-Z0-9._-]+$/);
  assert.ok(!weird.asset.name.includes(".."));
});

test("references: orphan report is read-only and lists both sides", (t) => {
  const { app, work } = newApp(t, "ref-orphan");
  const used = app.uploadAsset({ name: "used.png", mimeType: "image/png", dataBase64: png }).asset;
  const lonely = app.uploadAsset({
    name: "lonely.png",
    mimeType: "image/png",
    dataBase64: b64(makePng(8, 8)),
  }).asset;
  app.putScreenCard({ id: "p1", title: "p1", html: "<p>x</p>", files: { "bg.png": used.id } }, "test");
  writeFileSync(resolve(app.assetRoot(), "ghost.bin"), Buffer.from("orphan"));
  const report = app.assetOrphanReport();
  assert.deepEqual(
    report.unreferencedAssets.map((a) => a.id),
    [lonely.id],
  );
  assert.deepEqual(report.orphanFiles, ["ghost.bin"]);
  assert.ok(existsSync(resolve(app.assetRoot(), "ghost.bin")), "report must not delete files");
  assert.ok(app.getAsset(lonely.id), "report must not delete rows");
  assert.equal(
    report.unreferencedAssets.length +
      app.db
        .prepare("SELECT COUNT(*) n FROM asset_references WHERE owner_type='screen_card'")
        .get().n,
    1 + 1,
  );
});

test("backup: legacy name is explicit database-only and full backup contains asset bytes", (t) => {
  const { app, work } = newApp(t, "backup-full");
  const asset = app.uploadAsset({ name: "cake.png", mimeType: "image/png", dataBase64: png }).asset;
  const font = app.uploadAsset({ name: "f.ttf", mimeType: "font/ttf", dataBase64: ttf }).asset;
  app.putScreenCard({ id: "birthday", title: "生日", html: "<p>cake</p>", files: { "bg.png": asset.id, "f.ttf": font.id } }, "test");
  const dbOnly = app.backupDatabaseTo(resolve(work.dir, "db-only.sqlite"));
  assert.ok(existsSync(dbOnly));
  const fullDir = resolve(work.dir, "full-backup");
  const manifest = app.fullBackupTo(fullDir);
  assert.equal(manifest.format, "glint-full-backup");
  assert.ok(manifest.files.length >= 3, "db + 2 assets must be listed");
  assert.ok(existsSync(resolve(fullDir, "glint-core.sqlite")));
  assert.ok(existsSync(resolve(fullDir, "assets", asset.id + ".bin")));
  assert.ok(existsSync(resolve(fullDir, "assets", font.id + ".bin")));
  for (const f of manifest.files) {
    const bytes = readFileSync(resolve(fullDir, f.path));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), f.sha256);
  }
  assert.ok(!existsSync(resolve(fullDir, "owner-token.txt")), "credentials never ship in a backup");
  const sanitized = new DatabaseSync(resolve(fullDir, "glint-core.sqlite"));
  assert.equal(
    sanitized.prepare("SELECT COUNT(*) n FROM credentials").get().n,
    0,
    "credentials table must be empty",
  );
  assert.equal(sanitized.prepare("SELECT COUNT(*) n FROM assets").get().n, 2);
  sanitized.close();
});

test("backup: restore survives deleting the live data and verifies every hash", (t) => {
  const { app, work } = newApp(t, "backup-restore");
  const asset = app.uploadAsset({ name: "cake.png", mimeType: "image/png", dataBase64: png }).asset;
  const font = app.uploadAsset({ name: "f.ttf", mimeType: "font/ttf", dataBase64: ttf }).asset;
  app.putScreenCard({ id: "birthday", title: "生日", html: "<p>cake</p>", files: { "bg.png": asset.id, "f.ttf": font.id } }, "test");
  const fullDir = resolve(work.dir, "full");
  app.fullBackupTo(fullDir);
  const originalAssetBytes = readFileSync(resolve(app.assetRoot(), asset.id + ".bin"));
  app.close();
  rmSync(resolve(app.dataDir, "assets"), { recursive: true, force: true });
  rmSync(app.dbPath);
  const revived = new CoreApp({ dbPath: app.dbPath, clock: () => 1700000000000 });
  work.addCleanup(() => revived.close());
  const result = revived.restoreFullFrom(fullDir);
  assert.equal(result.restored, true);
  assert.equal(revived.getScreenCard("birthday").fileAssets["bg.png"], asset.id);
  assert.deepEqual(
    revived.readAsset(asset.id).data,
    originalAssetBytes,
    "asset bytes must survive byte-for-byte",
  );
  assert.equal(revived.readAsset(font.id).asset.mimeType, "font/ttf");
});

test("backup: tampered, missing, extra and unknown-version backups are rejected without touching live data", (t) => {
  const { app, work } = newApp(t, "backup-reject");
  const asset = app.uploadAsset({ name: "cake.png", mimeType: "image/png", dataBase64: png }).asset;
  app.putScreenCard({ id: "birthday", title: "生日", html: "<p>cake</p>", files: { "bg.png": asset.id } }, "test");
  const fullDir = resolve(work.dir, "full");
  app.fullBackupTo(fullDir);
  const manifestPath = resolve(fullDir, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

  const tampered = resolve(work.dir, "tampered");
  cpSync(fullDir, tampered);
  const victim = manifest.files.find((f) => f.path.startsWith("assets/"));
  const target = resolve(tampered, victim.path);
  writeBytes(target, flipByte(readFileSync(target)));
  assert.throws(() => app.restoreFullFrom(tampered), /hash|tamper/i);

  const missing = resolve(work.dir, "missing");
  cpSync(fullDir, missing);
  rmSync(resolve(missing, victim.path));
  assert.throws(() => app.restoreFullFrom(missing), /missing/i);

  const extra = resolve(work.dir, "extra");
  cpSync(fullDir, extra);
  writeBytes(resolve(extra, "assets", "surprise.bin"), Buffer.from("nope"));
  assert.throws(() => app.restoreFullFrom(extra), /unexpected|extra/i);

  const future = resolve(work.dir, "future");
  cpSync(fullDir, future);
  const m2 = JSON.parse(readFileSync(resolve(future, "manifest.json"), "utf8"));
  m2.version = 99;
  writeBytes(resolve(future, "manifest.json"), Buffer.from(JSON.stringify(m2)));
  assert.throws(() => app.restoreFullFrom(future), /version/i);

  assert.ok(app.getAsset(asset.id), "live asset row untouched after rejections");
  assert.ok(
    existsSync(resolve(app.assetRoot(), asset.id + ".bin")),
    "live asset file untouched after rejections",
  );
});

function cpSync(from, to) {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const src = resolve(from, entry.name),
      dst = resolve(to, entry.name);
    if (entry.isDirectory()) cpSync(src, dst);
    else writeFileSync(dst, readFileSync(src));
  }
}
const writeBytes = (path, data) => writeFileSync(path, data);
const flipByte = (buf) => Buffer.from(buf.map((b, i) => (i === 0 ? b ^ 0xff : b)));
