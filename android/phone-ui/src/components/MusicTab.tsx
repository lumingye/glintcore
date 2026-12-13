// 音乐页：AI 建的歌单 → 歌单里的歌 → 正在播放（封面、能拖的进度条、同步歌词）。
// 真正放歌的是 Android 那边的播放服务；这里只发命令、显示状态。进度条在这里按时间自己走，
// 只在开始、暂停、跳转、换歌时由 Android 校准一次。
//
// 小播放条＋完整播放页、点歌词跳转的样子参考了 gobly2333/Freq（MIT，Copyright (c) 2026 Cici and Sunnymilk）。
// 只借了做法，代码是重新写的。完整许可证见仓库 THIRD_PARTY_NOTICES.md。
import { useEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown, ChevronLeft, ListMusic, Settings, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward } from 'lucide-react';
import type { MusicPrefs, PhoneAction } from '../phoneState';
import type { T } from '../i18n';

interface Track { id: string; title: string; artist: string; album: string; cover: string; durationMs: number; from?: string; note?: string }
interface ListInfo { id: string; name: string; updatedAt: number }
interface OpenList { id: string; name: string; tracks: Track[] | null; error?: string }
interface MusicState {
  track: Track | null;
  positionMs: number;
  durationMs: number;
  at: number;
  playing: boolean;
  buffering: boolean;
  index: number;
  count: number;
  repeat: number;
  shuffle: boolean;
  listId: string;
  error: string | null;
}
interface Line { ms: number; text: string; tr?: string }

type Palette = Record<'canvas' | 'surface' | 'sheet' | 'subtle' | 'textPrimary' | 'textSecondary' | 'textTertiary' | 'hairline' | 'accentBg' | 'accentText' | 'err', string>;

const coverSrc = (url: string, px: number) => (url ? `/music-cover?u=${encodeURIComponent(`${url}?param=${px}y${px}`)}` : '');

function fmt(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** LRC → lines sorted by time; a translation (if any) is joined by timestamp. */
export function parseLrc(lrc: string, tlrc = ''): Line[] {
  const read = (src: string) => {
    const out: [number, string][] = [];
    for (const raw of src.split(/\r?\n/)) {
      const re = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
      const times: number[] = [];
      let end = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(raw)) && m.index === end) {
        const frac = m[3] ? Number(m[3].padEnd(3, '0').slice(0, 3)) : 0;
        times.push(Number(m[1]) * 60000 + Number(m[2]) * 1000 + frac);
        end = re.lastIndex;
      }
      const text = raw.slice(end).trim();
      if (times.length && text) for (const ms of times) out.push([ms, text]);
    }
    return out;
  };
  const tr = new Map(read(tlrc));
  return read(lrc)
    .sort((a, b) => a[0] - b[0])
    .map(([ms, text]) => ({ ms, text, tr: tr.get(ms) }));
}

function Cover({ url, px, size, radius, c }: { url: string; px: number; size: number | string; radius: number; c: Palette }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [url]);
  return (
    <div className="shrink-0 overflow-hidden flex items-center justify-center" style={{ width: size, height: size, borderRadius: radius, backgroundColor: c.subtle }}>
      {url && !broken ? (
        <img src={coverSrc(url, px)} alt="" className="w-full h-full object-cover" onError={() => setBroken(true)} draggable={false} />
      ) : (
        <ListMusic className="w-1/3 h-1/3" strokeWidth={1.5} style={{ color: c.textTertiary }} />
      )}
    </div>
  );
}

/** Where playback is now, moving by itself between updates from Android. */
function useLivePosition(st: MusicState | null) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!st?.playing) return;
    const id = window.setInterval(() => setTick((n) => n + 1), 250);
    return () => window.clearInterval(id);
  }, [st?.playing, st?.at]);
  if (!st?.track) return 0;
  const p = st.positionMs + (st.playing ? Date.now() - st.at : 0);
  return Math.min(Math.max(0, p), st.durationMs || p);
}

export default function MusicTab({ t, c, agent, onAction, backRef }: {
  t: T;
  agent: string;
  c: Palette;
  onAction: (a: PhoneAction) => void;
  backRef: MutableRefObject<(() => boolean) | null>;
}) {
  const [lists, setLists] = useState<ListInfo[] | null>(null);
  const [listsError, setListsError] = useState<string | null>(null);
  const [open, setOpen] = useState<OpenList | null>(null);
  const [full, setFull] = useState(false);
  const [st, setSt] = useState<MusicState | null>(null);
  const [lyric, setLyric] = useState<{ id: string; lines: Line[] } | null>(null);
  const [gear, setGear] = useState(false);
  const [prefs, setPrefs] = useState<MusicPrefs | null>(null);
  const [prefsNote, setPrefsNote] = useState<string | null>(null);
  const openId = useRef<string | null>(null);
  openId.current = open?.id ?? null;

  useEffect(() => {
    window.glintMusicUpdate = (json) => {
      const m = JSON.parse(json);
      if (m.kind === 'lists') {
        setLists(m.lists || []);
        setListsError(m.error || null);
      } else if (m.kind === 'list') {
        if (m.list) {
          if (m.list.id === openId.current) setOpen({ id: m.list.id, name: m.list.name, tracks: m.list.tracks || [] });
        } else if (m.id === openId.current) setOpen((o) => (o ? { ...o, tracks: [], error: m.error } : o));
      } else if (m.kind === 'state') {
        setSt(m.track ? m : null);
      } else if (m.kind === 'prefs') {
        if (m.prefs) setPrefs(m.prefs);
        setPrefsNote(m.error ? t('musicPrefsError') : m.cleared ? t('musicCleared') : null);
      } else if (m.kind === 'lyric') {
        setLyric({ id: m.id, lines: parseLrc(m.lrc || '', m.tlrc || '') });
      }
    };
    onAction({ type: 'musicHello' });
    return () => {
      delete window.glintMusicUpdate;
    };
  }, []);

  backRef.current = () => {
    if (gear) setGear(false);
    else if (full) setFull(false);
    else if (open) setOpen(null);
    else return false;
    return true;
  };

  const trackId = st?.track?.id;
  useEffect(() => {
    if (full && trackId && lyric?.id !== trackId) onAction({ type: 'musicLyric', id: trackId });
  }, [full, trackId]);

  const openGear = () => {
    setGear(true);
    setPrefsNote(null);
    onAction({ type: 'musicPrefsGet' });
  };
  const setPref = (k: keyof MusicPrefs, v: boolean) => {
    setPrefs((p) => (p ? { ...p, [k]: v } : p)); // shown at once; Android pushes the server's answer back
    onAction({ type: 'musicPrefsSet', prefs: { [k]: v } });
  };

  const openList = (l: ListInfo) => {
    setOpen({ id: l.id, name: l.name, tracks: null });
    onAction({ type: 'musicList', id: l.id });
  };

  const pos = useLivePosition(st);

  return (
    <div className="pb-24">
      <AnimatePresence mode="wait" initial={false}>
        {!open ? (
          <motion.div key="lists" initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} className="space-y-2.5">
            <div className="flex justify-end -mb-1">
              <button type="button" onClick={openGear} aria-label={t('musicSettings')} className="w-9 h-9 -mr-2 rounded-full flex items-center justify-center" style={{ color: c.textSecondary }}>
                <Settings className="w-[18px] h-[18px]" strokeWidth={1.6} />
              </button>
            </div>
            {lists === null ? (
              <div className="py-10 text-center text-[13px]" style={{ color: c.textTertiary }}>{t('musicLoading')}</div>
            ) : lists.length === 0 ? (
              <div className="gc-glass rounded-2xl border p-5 mt-1 text-[13px] leading-relaxed" style={{ backgroundColor: c.surface, borderColor: c.hairline, color: c.textSecondary }}>
                {listsError ? listsError : t('musicEmpty', { agent })}
              </div>
            ) : (
              lists.map((l) => (
                <button key={l.id} type="button" onClick={() => openList(l)}
                  className="gc-glass w-full rounded-2xl border px-4 py-3.5 flex items-center gap-3 text-left"
                  style={{ backgroundColor: c.surface, borderColor: c.hairline }}>
                  <ListMusic className="w-5 h-5 shrink-0" strokeWidth={1.6} style={{ color: c.textSecondary }} />
                  <div className="min-w-0 flex-1">
                    <div className="text-[14px] truncate" style={{ color: c.textPrimary }}>{l.name}</div>
                    <div className="font-mono text-[10px] tracking-[0.12em] mt-0.5" style={{ color: c.textTertiary }}>
                      {new Date(l.updatedAt).toLocaleDateString()}
                    </div>
                  </div>
                  {st?.listId === l.id && st.playing && <span className="text-[11px]" style={{ color: c.textSecondary }}>♪</span>}
                </button>
              ))
            )}
          </motion.div>
        ) : (
          <motion.div key={'list-' + open.id} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 16 }}>
            <div className="flex items-center gap-2 mb-3">
              <button type="button" onClick={() => setOpen(null)} aria-label={t('musicBack')} className="w-9 h-9 -ml-2 rounded-full flex items-center justify-center" style={{ color: c.textPrimary }}>
                <ChevronLeft className="w-5 h-5" />
              </button>
              <div className="min-w-0 flex-1 text-[16px] truncate" style={{ fontFamily: 'var(--font-serif)', color: c.textPrimary }}>{open.name}</div>
            </div>
            {open.tracks === null ? (
              <div className="py-10 text-center text-[13px]" style={{ color: c.textTertiary }}>{t('musicLoading')}</div>
            ) : open.error ? (
              <div className="text-[13px] py-6" style={{ color: c.err }}>{open.error}</div>
            ) : (
              <>
                <div className="flex gap-2 mb-3">
                  <button type="button" disabled={!open.tracks.length} onClick={() => onAction({ type: 'musicPlay', listId: open.id, index: 0 })}
                    className="flex-1 h-10 rounded-full flex items-center justify-center gap-1.5 text-[13px]" style={{ backgroundColor: c.accentBg, color: c.accentText }}>
                    <Play className="w-4 h-4" fill="currentColor" /> {t('musicPlayAll')}
                  </button>
                  <button type="button" disabled={!open.tracks.length} onClick={() => onAction({ type: 'musicPlay', listId: open.id, shuffle: true })}
                    className="flex-1 h-10 rounded-full border flex items-center justify-center gap-1.5 text-[13px]" style={{ borderColor: c.hairline, color: c.textPrimary }}>
                    <Shuffle className="w-4 h-4" /> {t('musicShuffle')}
                  </button>
                </div>
                <div className="font-mono text-[10px] tracking-[0.14em] mb-2" style={{ color: c.textTertiary }}>{t('musicSongs', { n: open.tracks.length })}</div>
                <div className="space-y-1">
                  {open.tracks.map((tr, i) => {
                    const current = st?.track?.id === tr.id && st.listId === open.id;
                    return (
                      <button key={tr.id + i} type="button" onClick={() => onAction({ type: 'musicPlay', listId: open.id, index: i })}
                        className="w-full flex items-center gap-3 rounded-xl px-2 py-1.5 text-left"
                        style={{ backgroundColor: current ? c.subtle : 'transparent' }}>
                        <Cover url={tr.cover} px={100} size={40} radius={8} c={c} />
                        <div className="min-w-0 flex-1">
                          <div className="text-[13.5px] truncate" style={{ color: c.textPrimary, fontWeight: current ? 600 : 400 }}>{tr.title}</div>
                          <div className="text-[11.5px] truncate" style={{ color: c.textSecondary }}>{tr.artist}</div>
                        </div>
                        <div className="font-mono text-[10.5px]" style={{ color: c.textTertiary }}>{fmt(tr.durationMs)}</div>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* 小播放条和完整播放页挂在页面最外层：外面那层切换标签的动画带位移，会让「固定在屏幕上」失效 */}
      {createPortal(
        <>
      {/* 小播放条：点开是完整播放页 */}
      {st?.track && !full && (
        <div className="fixed left-4 right-4 z-20" style={{ bottom: 'calc(86px + env(safe-area-inset-bottom))' }}>
          <div role="button" tabIndex={0} onClick={() => setFull(true)}
            className="gc-glass rounded-2xl border px-2.5 py-2 flex items-center gap-2.5 overflow-hidden relative"
            style={{ backgroundColor: c.sheet, borderColor: c.hairline }}>
            <Cover url={st.track.cover} px={100} size={38} radius={8} c={c} />
            <div className="min-w-0 flex-1">
              <div className="text-[13px] truncate" style={{ color: c.textPrimary }}>{st.track.title}</div>
              <div className="text-[11px] truncate" style={{ color: st.error ? c.err : c.textSecondary }}>
                {st.error || (st.track.from ? `♪ ${t('musicPicked', { agent })}${st.track.note ? ' · ' + st.track.note : ''}` : st.track.artist)}
              </div>
            </div>
            <button type="button" aria-label={t('musicPlayPause')} onClick={(e) => { e.stopPropagation(); onAction({ type: 'musicToggle' }); }}
              className="w-10 h-10 rounded-full flex items-center justify-center" style={{ color: c.textPrimary }}>
              {st.playing ? <Pause className="w-5 h-5" fill="currentColor" /> : <Play className="w-5 h-5" fill="currentColor" />}
            </button>
            <div className="absolute left-0 bottom-0 h-[2px]" style={{ width: `${st.durationMs ? (pos / st.durationMs) * 100 : 0}%`, backgroundColor: c.textPrimary, opacity: 0.5 }} />
          </div>
        </div>
      )}

      <AnimatePresence>
        {gear && (
          <MusicPrefsSheet key="prefs" t={t} c={c} agent={agent} prefs={prefs} note={prefsNote} onSet={setPref}
            onClear={() => onAction({ type: 'musicPlaysClear' })} onClose={() => setGear(false)} />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {full && st?.track && (
          <FullPlayer key="full" t={t} c={c} agent={agent} st={st} pos={pos} onAction={onAction} onClose={() => setFull(false)}
            lines={lyric?.id === st.track.id ? lyric.lines : null} />
        )}
      </AnimatePresence>
        </>,
        document.body,
      )}
    </div>
  );
}

const PREF_ROWS: [keyof MusicPrefs, 'musicPrefRecord' | 'musicPrefSees' | 'musicPrefTell' | 'musicPrefQueue' | 'musicPrefLists'][] = [
  ['recordPlays', 'musicPrefRecord'],
  ['agentSeesPlays', 'musicPrefSees'],
  ['tell', 'musicPrefTell'],
  ['agentCanQueue', 'musicPrefQueue'],
  ['agentCanEditLists', 'musicPrefLists'],
];

/** What the AI may do with her music. The switches live on Core, which enforces them. */
function MusicPrefsSheet({ t, c, agent, prefs, note, onSet, onClear, onClose }: {
  t: T;
  c: Palette;
  agent: string;
  prefs: MusicPrefs | null;
  note: string | null;
  onSet: (k: keyof MusicPrefs, v: boolean) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 flex items-end"
      style={{ backgroundColor: 'rgba(0,0,0,0.4)' }} onClick={onClose}>
      <motion.div initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', stiffness: 320, damping: 34 }}
        role="dialog" aria-label={t('musicSettings')} onClick={(e) => e.stopPropagation()}
        className="w-full rounded-t-3xl border px-5 pt-4"
        style={{ backgroundColor: c.sheet, borderColor: c.hairline, color: c.textPrimary, paddingBottom: 'calc(20px + env(safe-area-inset-bottom))' }}>
        <div className="flex items-center justify-between h-9">
          <div className="text-[16px]" style={{ fontFamily: 'var(--font-serif)' }}>{t('musicSettings')}</div>
          <button type="button" onClick={onClose} aria-label={t('musicBack')} className="w-9 h-9 -mr-2 rounded-full flex items-center justify-center" style={{ color: c.textSecondary }}>
            <ChevronDown className="w-5 h-5" />
          </button>
        </div>
        <div className="text-[12px] leading-snug mt-1 mb-2" style={{ color: c.textTertiary }}>{t('musicPrefsHint', { agent })}</div>
        <div className={prefs ? '' : 'opacity-40 pointer-events-none'}>
          {PREF_ROWS.map(([k, label]) => {
            const on = prefs ? prefs[k] : false;
            return (
              <div key={k} className="min-h-[48px] py-2 flex items-center justify-between gap-3 border-b" style={{ borderColor: c.hairline }}>
                <span className="text-[14px]">{t(label, { agent })}</span>
                <button type="button" role="switch" aria-checked={on} aria-label={t(label, { agent })} onClick={() => onSet(k, !on)}
                  className="w-11 h-6 rounded-full p-0.5 transition-colors relative shrink-0 cursor-pointer"
                  style={{ backgroundColor: on ? c.accentBg : c.subtle, border: `1px solid ${on ? c.accentBg : c.hairline}` }}>
                  <motion.span initial={false} animate={{ x: on ? 20 : 0 }} transition={{ duration: 0.2, ease: [0.4, 0, 0.2, 1] }}
                    className="block w-[18px] h-[18px] rounded-full" style={{ backgroundColor: on ? c.accentText : c.textTertiary }} />
                </button>
              </div>
            );
          })}
        </div>
        <div className="mt-4">
          {!confirm ? (
            <button type="button" onClick={() => setConfirm(true)} className="w-full h-10 rounded-full border text-[13px]" style={{ borderColor: c.hairline, color: c.err }}>
              {t('musicClearPlays')}
            </button>
          ) : (
            <div>
              <div className="text-[12.5px] leading-snug mb-2" style={{ color: c.textSecondary }}>{t('musicClearConfirm')}</div>
              <div className="flex gap-2">
                <button type="button" onClick={() => setConfirm(false)} className="flex-1 h-10 rounded-full border text-[13px]" style={{ borderColor: c.hairline, color: c.textPrimary }}>
                  {t('musicCancel')}
                </button>
                <button type="button" onClick={() => { onClear(); setConfirm(false); }} className="flex-1 h-10 rounded-full text-[13px]" style={{ backgroundColor: c.err, color: c.canvas }}>
                  {t('musicClearYes')}
                </button>
              </div>
            </div>
          )}
        </div>
        {note && <div className="text-[12px] mt-3 text-center" style={{ color: c.textSecondary }}>{note}</div>}
      </motion.div>
    </motion.div>
  );
}

function FullPlayer({ t, c, agent, st, pos, lines, onAction, onClose }: {
  t: T;
  agent: string;
  c: Palette;
  st: MusicState;
  pos: number;
  lines: Line[] | null;
  onAction: (a: PhoneAction) => void;
  onClose: () => void;
}) {
  const track = st.track!;
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? pos;
  const current = useMemo(() => {
    if (!lines) return -1;
    let i = -1;
    for (let k = 0; k < lines.length; k++) if (lines[k].ms <= shown + 200) i = k;
    return i;
  }, [lines, Math.floor(shown / 250)]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current?.querySelector<HTMLElement>(`[data-line="${current}"]`);
    if (el && box.current) box.current.scrollTo({ top: el.offsetTop - box.current.clientHeight / 2 + el.clientHeight / 2, behavior: 'smooth' });
  }, [current]);
  const commit = (v: number) => {
    setDrag(null);
    onAction({ type: 'musicSeek', ms: Math.round(v) });
  };
  const RepeatIcon = st.repeat === 1 ? Repeat1 : Repeat;
  return (
    <motion.div initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', stiffness: 320, damping: 34 }}
      className="fixed inset-0 z-40 flex flex-col px-6"
      style={{ backgroundColor: c.canvas, paddingTop: 'calc(12px + env(safe-area-inset-top))', paddingBottom: 'calc(20px + env(safe-area-inset-bottom))' }}>
      <div className="flex items-center justify-between h-11">
        <button type="button" onClick={onClose} aria-label={t('musicBack')} className="w-10 h-10 -ml-2 rounded-full flex items-center justify-center" style={{ color: c.textPrimary }}>
          <ChevronDown className="w-6 h-6" />
        </button>
        <div className="font-mono text-[10px] tracking-[0.16em]" style={{ color: c.textTertiary }}>
          {st.count > 1 ? `${st.index + 1} / ${st.count}` : ''}
        </div>
        <div className="w-10" />
      </div>

      <div className="mt-2 flex justify-center">
        <Cover url={track.cover} px={600} size="min(62vw, 34vh)" radius={18} c={c} />
      </div>

      <div className="mt-5 text-center">
        <div className="text-[19px] leading-snug" style={{ fontFamily: 'var(--font-serif)', color: c.textPrimary }}>{track.title}</div>
        <div className="text-[13px] mt-1 truncate" style={{ color: c.textSecondary }}>{track.artist}</div>
        {track.from && (
          <div className="text-[12.5px] mt-2 leading-snug" style={{ color: c.textPrimary }}>
            ♪ {t('musicPicked', { agent })}{track.note ? <span style={{ color: c.textSecondary }}>{' · ' + track.note}</span> : null}
          </div>
        )}
        {st.error && <div className="text-[12px] mt-1.5" style={{ color: c.err }}>{st.error}</div>}
      </div>

      <div className="mt-5">
        <input type="range" min={0} max={Math.max(1, st.durationMs)} step={1000} value={Math.min(shown, st.durationMs)}
          aria-label={t('musicProgress')}
          onChange={(e) => setDrag(Number(e.target.value))}
          onPointerUp={(e) => commit(Number((e.target as HTMLInputElement).value))}
          onKeyUp={(e) => commit(Number((e.target as HTMLInputElement).value))}
          className="gc-music-range w-full"
          style={{ accentColor: c.textPrimary }} />
        <div className="flex justify-between font-mono text-[10.5px] mt-0.5" style={{ color: c.textTertiary }}>
          <span>{fmt(shown)}</span>
          <span>{st.buffering ? t('musicBuffering') : fmt(st.durationMs)}</span>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between">
        <button type="button" aria-label={t('musicShuffle')} aria-pressed={st.shuffle} onClick={() => onAction({ type: 'musicShuffle', value: !st.shuffle })}
          className="w-11 h-11 rounded-full flex items-center justify-center" style={{ color: st.shuffle ? c.textPrimary : c.textTertiary }}>
          <Shuffle className="w-[18px] h-[18px]" />
        </button>
        <button type="button" aria-label={t('musicPrev')} onClick={() => onAction({ type: 'musicPrev' })} className="w-12 h-12 rounded-full flex items-center justify-center" style={{ color: c.textPrimary }}>
          <SkipBack className="w-6 h-6" fill="currentColor" />
        </button>
        <button type="button" aria-label={t('musicPlayPause')} onClick={() => onAction({ type: 'musicToggle' })}
          className="w-16 h-16 rounded-full flex items-center justify-center" style={{ backgroundColor: c.accentBg, color: c.accentText }}>
          {st.playing ? <Pause className="w-7 h-7" fill="currentColor" /> : <Play className="w-7 h-7 ml-0.5" fill="currentColor" />}
        </button>
        <button type="button" aria-label={t('musicNext')} onClick={() => onAction({ type: 'musicNext' })} className="w-12 h-12 rounded-full flex items-center justify-center" style={{ color: c.textPrimary }}>
          <SkipForward className="w-6 h-6" fill="currentColor" />
        </button>
        <button type="button" aria-label={t('musicRepeat')} onClick={() => onAction({ type: 'musicRepeat', value: st.repeat === 2 ? 1 : st.repeat === 1 ? 0 : 2 })}
          className="w-11 h-11 rounded-full flex items-center justify-center" style={{ color: st.repeat ? c.textPrimary : c.textTertiary }}>
          <RepeatIcon className="w-[18px] h-[18px]" />
        </button>
      </div>

      {/* 歌词：当前这句居中，点一句跳过去 */}
      <div ref={box} className="relative mt-4 flex-1 min-h-0 overflow-y-auto thin-scroll text-center"
        style={{ maskImage: 'linear-gradient(transparent, black 18%, black 82%, transparent)', WebkitMaskImage: 'linear-gradient(transparent, black 18%, black 82%, transparent)' }}>
        {lines === null ? null : lines.length === 0 ? (
          <div className="pt-8 text-[13px]" style={{ color: c.textTertiary }}>{t('musicNoLyric')}</div>
        ) : (
          <div className="py-[40%]">
            {lines.map((l, i) => (
              <button key={i} type="button" data-line={i} onClick={() => onAction({ type: 'musicSeek', ms: l.ms })}
                className="block w-full py-1.5 transition-all duration-300"
                style={{ color: i === current ? c.textPrimary : c.textTertiary, transform: i === current ? 'scale(1.04)' : 'none' }}>
                <span className="text-[14.5px] leading-snug">{l.text}</span>
                {l.tr && <span className="block text-[12px] mt-0.5 opacity-80">{l.tr}</span>}
              </button>
            ))}
          </div>
        )}
      </div>
    </motion.div>
  );
}
