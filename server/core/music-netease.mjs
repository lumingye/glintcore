// 网易云音乐来源（可以整块拿掉：删掉这个文件、不设 GLINT_MUSIC_NETEASE_ENV，音乐扩展就没有歌，别的照常）。
//
// ⚠️ 用的是网易云网页版的非官方接口，不是公开的开放平台。网易云改了规则它就可能失灵；
//    上架应用商店的版本不应带这一块。
//
// 凭证：只从 GLINT_MUSIC_NETEASE_ENV 指向的文件里读（一行 NETEASE_MUSIC_U=...，文件权限 600）。
//       不写进代码、不进 git、不打日志，也不会出现在任何返回给手机或 AI 的内容里。
//       没有凭证也能用，只是会员歌放不了、也不能建歌单。
// 地区：服务器在国外时，网易云不给歌。设 GLINT_MUSIC_NETEASE_REAL_IP 为一个国内 IP，
//       请求里会带上它（X-Real-IP）。这是 yt-dlp、gobly2333/Freq 等项目的通行做法。
// 歌单：AI 建的歌单默认私密（只有账号主人自己看得到）；GLINT_MUSIC_NETEASE_PUBLIC=true 改成公开。
//
// 接口的写法参考了 gobly2333/Freq（MIT，Copyright (c) 2026 Cici and Sunnymilk）的 src/netease-source.js
// 和 Vael-KY/netease-music-mcp（MIT，Copyright (c) 2026 Vael-KY）的歌单接口；只借了接口路径和字段含义，
// 代码是重新写的。完整许可证见 THIRD_PARTY_NOTICES.md。

import { readFileSync, statSync } from "node:fs";

const BASE = "https://music.163.com";
const bad = (msg, status = 502, reason) => Object.assign(new Error(msg), { status, reason });

export function createNeteaseSource(env = process.env, fetchImpl = globalThis.fetch) {
  const credFile = env.GLINT_MUSIC_NETEASE_ENV || "";
  const realIp = env.GLINT_MUSIC_NETEASE_REAL_IP || "";
  const privacy = env.GLINT_MUSIC_NETEASE_PUBLIC === "true" ? "0" : "10";
  let cred = { at: -1, musicU: "" };

  function musicU() {
    if (!credFile) return "";
    try {
      const m = statSync(credFile).mtimeMs;
      if (m !== cred.at) {
        const line = readFileSync(credFile, "utf8")
          .split(/\r?\n/)
          .find((l) => l.startsWith("NETEASE_MUSIC_U="));
        cred = { at: m, musicU: line ? line.slice("NETEASE_MUSIC_U=".length).trim() : "" };
      }
    } catch {
      cred = { at: -1, musicU: "" };
    }
    return cred.musicU;
  }

  async function call(path, form) {
    const headers = {
      "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
      referer: BASE + "/",
      cookie: "os=pc; appver=2.10.0" + (musicU() ? "; MUSIC_U=" + musicU() : ""),
    };
    if (realIp) Object.assign(headers, { "x-real-ip": realIp, "x-forwarded-for": realIp });
    let body;
    if (form) {
      headers["content-type"] = "application/x-www-form-urlencoded";
      body = new URLSearchParams(form).toString();
    }
    let r;
    try {
      r = await fetchImpl(BASE + path, {
        method: form ? "POST" : "GET",
        headers,
        body,
        signal: AbortSignal.timeout(10000),
      });
    } catch (e) {
      throw bad(
        "NetEase did not answer: " + (e.name === "TimeoutError" ? "timeout" : "network error"),
      );
    }
    let j;
    try {
      j = await r.json();
    } catch {
      throw bad("NetEase sent something that is not JSON (HTTP " + r.status + ")");
    }
    return j;
  }

  const need = (j, what) => {
    if (j.code === 301 || j.code === -110)
      throw bad("NetEase login is missing or expired (" + what + ")", 503, "login");
    if (j.code !== 200)
      throw bad(
        "NetEase refused " + what + " (code " + j.code + (j.message ? ": " + j.message : "") + ")",
      );
    return j;
  };
  const needLogin = () => {
    if (!musicU())
      throw bad(
        "NetEase login is not configured on this server; playlists cannot be written",
        503,
        "login",
      );
  };

  const track = (s) => ({
    id: "netease:" + s.id,
    title: s.name,
    artist: (s.ar || s.artists || []).map((a) => a.name).join(" / "),
    album: (s.al || s.album || {}).name || "",
    cover: ((s.al || s.album || {}).picUrl || "").replace(/^http:/, "https:"),
    durationMs: s.dt ?? s.duration ?? 0,
  });

  async function tracks(keys) {
    const out = new Map();
    for (let i = 0; i < keys.length; i += 400) {
      const part = keys.slice(i, i + 400);
      const j = need(
        await call("/api/v3/song/detail", {
          c: JSON.stringify(part.map((id) => ({ id: Number(id) }))),
        }),
        "song details",
      );
      for (const s of j.songs || []) out.set(String(s.id), track(s));
    }
    // keep the playlist order; songs NetEase no longer has are dropped
    return keys.map((k) => out.get(String(k))).filter(Boolean);
  }

  return {
    id: "netease",

    async search(q, limit) {
      const j = need(
        await call(
          "/api/search/get?" +
            new URLSearchParams({ s: q, type: "1", limit: String(limit), offset: "0" }),
        ),
        "search",
      );
      const keys = (j.result?.songs || []).map((s) => String(s.id));
      return keys.length ? tracks(keys) : [];
    },

    tracks: (keys) => tracks(keys.map(String)),

    async streamUrl(key) {
      const j = need(
        await call(
          "/api/song/enhance/player/url?" +
            new URLSearchParams({ ids: "[" + Number(key) + "]", br: "320000" }),
        ),
        "the song address",
      );
      const d = (j.data || [])[0] || {};
      if (d.url && !d.freeTrialInfo)
        return {
          url: d.url.replace(/^http:/, "https:"),
          expiresAt: Date.now() + Math.max(60, Number(d.expi) || 1200) * 1000 - 30000,
          bitrate: d.br || 0,
        };
      // Freq 的做法：拿不到完整的歌就直说为什么，不放 30 秒试听
      if (d.code === -110) throw bad("this song needs a NetEase login", 409, "login");
      if (d.freeTrialInfo || d.fee === 1 || d.fee === 4)
        throw bad("this song needs a NetEase membership", 409, "vip");
      throw bad("NetEase has no playable copy of this song", 409, "unavailable");
    },

    async lyric(key) {
      const j = await call(
        "/api/song/lyric?" + new URLSearchParams({ id: String(Number(key)), lv: "1", tv: "-1" }),
      );
      if (j.code !== 200) return { lrc: "", tlrc: "" };
      return { lrc: j.lrc?.lyric || "", tlrc: j.tlyric?.lyric || "" };
    },

    async listTracks(remoteId) {
      const j = need(
        await call(
          "/api/v6/playlist/detail?" + new URLSearchParams({ id: String(remoteId), n: "1000" }),
        ),
        "the playlist",
      );
      return (j.playlist?.trackIds || []).map((t) => String(t.id));
    },

    async createList(name) {
      needLogin();
      const j = need(await call("/api/playlist/create", { name, privacy }), "creating a playlist");
      const id = j.playlist?.id ?? j.id;
      if (!id) throw bad("NetEase did not say which playlist it created");
      return String(id);
    },

    async addTracks(remoteId, keys) {
      needLogin();
      // 网易云把新加的歌放在最前面，所以倒着传，歌单里的顺序才跟我们给的一样
      const j = await call("/api/playlist/manipulate/tracks", {
        op: "add",
        pid: String(remoteId),
        trackIds: JSON.stringify(keys.map(Number).reverse()),
        imme: "true",
      });
      // 502「歌单内歌曲重复」：上面已经先查过一遍，这里只会在两边同时改时出现，当作已经加上
      if (j.code !== 502) need(j, "adding songs");
    },

    async removeTracks(remoteId, keys) {
      needLogin();
      need(
        await call("/api/playlist/manipulate/tracks", {
          op: "del",
          pid: String(remoteId),
          trackIds: JSON.stringify(keys.map(Number)),
          imme: "true",
        }),
        "removing songs",
      );
    },

    async renameList(remoteId, name) {
      needLogin();
      need(
        await call("/api/playlist/update/name", { id: String(remoteId), name }),
        "renaming the playlist",
      );
    },

    async deleteList(remoteId) {
      needLogin();
      need(
        await call("/api/playlist/remove", { ids: JSON.stringify([Number(remoteId)]) }),
        "deleting the playlist",
      );
    },
  };
}
