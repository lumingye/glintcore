import { createHash, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { clean, json } from "./helpers.mjs";
export const authAuditMethods = {
  auditHistory(limit = 100) {
    return this.db
      .prepare(
        "SELECT event_id eventId,actor,action,at,metadata FROM audit_events ORDER BY at DESC,event_id DESC LIMIT ?",
      )
      .all(Math.min(500, Math.max(1, Number(limit))))
      .map((e) => ({ ...e, metadata: JSON.parse(e.metadata) }));
  },
  createCredential(name, scopes = ["read"], actor = "owner", { slots = null } = {}) {
    const allowed = new Set([
      "read",
      "content.write",
      "study.write",
      "asset.write",
      "admin",
    ]);
    if (!Array.isArray(scopes) || scopes.some((s) => !allowed.has(s)))
      throw new Error("invalid credential scope");
    if (slots != null && (!Array.isArray(slots) || !slots.length || slots.some((n) => !Number.isInteger(n) || n < 1 || n > 99)))
      throw new Error("slots must be a list of widget numbers 1-99");
    const id = this.id(),
      token = randomBytes(32).toString("base64url"),
      now = this.clock();
    this.db
      .prepare("INSERT INTO credentials(id,name,token_hash,scopes,created_at,revoked_at,slots_json) VALUES(?,?,?,?,?,NULL,?)")
      .run(
        id,
        clean(name, "credential name", 100),
        createHash("sha256").update(token).digest("hex"),
        JSON.stringify(scopes),
        now,
        slots ? JSON.stringify(slots) : null,
      );
    this.audit(actor, "auth.credential.create", { name, scopes, ...(slots ? { slots } : {}) });
    return { id, name, token, scopes, ...(slots ? { slots } : {}), createdAt: now };
  },
  revokeCredential(id, actor = "owner") {
    this.db.prepare("UPDATE credentials SET revoked_at=? WHERE id=?").run(this.clock(), id);
    this.audit(actor, "auth.credential.revoke", { credentialId: id });
  },
  authorize(token, required = "read") {
    if (!token) throw new Error("authentication required");
    const h = createHash("sha256").update(token).digest("hex"),
      r = this.db
        .prepare("SELECT * FROM credentials WHERE token_hash=? AND revoked_at IS NULL")
        .get(h);
    if (!r) throw new Error("invalid credentials");
    const scopes = JSON.parse(r.scopes);
    if (required !== "read" && !scopes.includes(required) && !scopes.includes("admin"))
      throw Object.assign(new Error("insufficient permission: requires " + required), { status: 403, requiredScope: required });
    return { id: r.id, name: r.name, scopes, slots: r.slots_json ? JSON.parse(r.slots_json) : null };
  },
  bootstrapOwner() {
    if (this.db.prepare("SELECT id FROM credentials LIMIT 1").get()) return null;
    const x = this.createCredential(
        "owner",
        ["read", "content.write", "asset.write", "study.write", "admin"],
        "bootstrap",
      ),
      p = resolve(dirname(this.dbPath), "owner-token.txt");
    writeFileSync(p, x.token, { mode: 0o600 });
    return { ...x, tokenPath: p };
  },
};
