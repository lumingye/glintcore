import React, { useState, useMemo, useId, useEffect, useRef } from 'react';
import { motion, AnimatePresence, LayoutGroup, MotionConfig, animate } from 'motion/react';
import type { Variants } from 'motion/react';
import {
  LayoutGrid,
  HardDrive,
  SlidersHorizontal,
  ChevronRight,
  ChevronDown,
  RefreshCw,
  RotateCcw,
  Trash2,
  WifiOff,
  Server,
  Terminal,
  ArrowRight,
  Sparkles,
  Plus,
  X,
} from 'lucide-react';
import type { WidgetItem, ManagerMode } from '../model';
import type { PhoneAction, PhoneState } from '../phoneState';
import GlintCoreWordmark from './GlintCoreWordmark';
import { AsciiDissolve, AsciiSpinner, AsciiSyncBar, ScrambleText } from './AsciiMotion';

export type PhoneTab = 'widgets' | 'storage' | 'settings';

const TAB_ORDER: PhoneTab[] = ['widgets', 'storage', 'settings'];

/** Tab content slides in the direction of travel with a soft blur. */
const TAB_VARIANTS: Variants = {
  enter: (dir: number) => ({ opacity: 0, x: dir * 28, filter: 'blur(4px)' }),
  center: {
    opacity: 1,
    x: 0,
    filter: 'blur(0px)',
    transition: { duration: 0.34, ease: [0.22, 1, 0.36, 1] },
  },
  exit: (dir: number) => ({
    opacity: 0,
    x: dir * -18,
    filter: 'blur(3px)',
    transition: { duration: 0.16, ease: 'easeIn' },
  }),
};

interface AndroidPhoneAppProps {
  state: PhoneState;
  onAction: (action: PhoneAction) => void;
  message: { text: string } | null;
  fill: boolean;
}

export default function AndroidPhoneApp({ state, onAction, message, fill }: AndroidPhoneAppProps) {
  const { theme, agentName, widgets, cards, renderedCacheKb, logs, chimeOnPush, notifyBar, quietHours } = state;
  const [[activeTab, tabDir], setTabState] = useState<[PhoneTab, number]>(['widgets', 0]);
  const setActiveTab = (next: PhoneTab) =>
    setTabState(([prev]) => [
      next,
      TAB_ORDER.indexOf(next) >= TAB_ORDER.indexOf(prev) ? 1 : -1,
    ]);
  // Namespaces layoutIds so several phones on one page never animate into each other
  const layoutScope = useId();
  const [clearing, setClearing] = useState<{ kb: number; progress: number } | null>(null);
  const [editingWidgetId, setEditingWidgetId] = useState<string | null>(null);
  const [widgetDraft, setWidgetDraft] = useState<Partial<Pick<WidgetItem, 'manager' | 'cardId'>>>({});
  // 弹窗里拨过的提醒开关，按「确定」才一起保存
  const [ruleDraft, setRuleDraft] = useState<Record<string, boolean>>({});
  const [storageSubtab, setStorageSubtab] = useState<'active' | 'discarded'>('active');
  const [debugOpen, setDebugOpen] = useState(false);
  const [serverSheetOpen, setServerSheetOpen] = useState(false);
  const [agentSheetOpen, setAgentSheetOpen] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const [widgetFilter, setWidgetFilter] = useState<'all' | ManagerMode>('all');
  const [scaleX, setScaleX] = useState(String(state.scaleX));
  const [scaleY, setScaleY] = useState(String(state.scaleY));
  const [draftUrl, setDraftUrl] = useState(state.serverUrl);
  const [pairCode, setPairCode] = useState('');
  const [tempAgentName, setTempAgentName] = useState(agentName);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const cacheAnimation = useRef<{ stop: () => void } | null>(null);
  const stateMode = repairing ? 'unpaired' : state.mode;
  const serverUrl = state.serverUrl;
  const interactive = true;
  const compactFrame = false;

  const isDark = theme === 'dark';

  // Palette matching exact design tokens
  const c = useMemo(
    () => ({
      canvas: isDark ? '#0C0C0B' : '#FCFCFA',
      surface: isDark ? 'rgba(30,30,28,0.55)' : 'rgba(255,255,255,0.66)',
      sheet: isDark ? 'rgba(24,24,22,0.9)' : 'rgba(255,255,255,0.9)',
      subtle: isDark ? 'rgba(243,243,239,0.06)' : 'rgba(22,22,21,0.04)',
      textPrimary: isDark ? '#F3F3EF' : '#161615',
      textSecondary: isDark ? '#9C9C95' : '#6B6B65',
      textTertiary: isDark ? '#66665F' : '#A3A39C',
      hairline: isDark ? 'rgba(243,243,239,0.08)' : 'rgba(22,22,21,0.07)',
      accentBg: isDark ? '#F3F3EF' : '#161615',
      accentText: isDark ? '#0C0C0B' : '#FCFCFA',
      ok: isDark ? '#74C69D' : '#2D6A4F',
      err: isDark ? '#E07A7A' : '#B43E3E',
      errBg: isDark ? 'rgba(224,122,122,0.10)' : 'rgba(180,62,62,0.06)',
    }),
    [isDark]
  );

  const activeCards = useMemo(() => cards.filter((item) => !item.discarded), [cards]);
  const discardedCards = useMemo(() => cards.filter((item) => item.discarded), [cards]);
  const totalCardKb = useMemo(
    () => cards.reduce((sum, item) => sum + item.sizeKb, 0),
    [cards]
  );
  const shownCacheKb = clearing ? clearing.kb : renderedCacheKb;
  const totalStorageKb = totalCardKb + shownCacheKb;

  function showToast(msg: string) {
    window.clearTimeout(toastTimer.current);
    setToast(msg);
    toastTimer.current = window.setTimeout(() => setToast(null), 2400);
  }

  useEffect(() => {
    if (message) showToast(message.text);
  }, [message]);
  useEffect(() => () => {
    window.clearTimeout(toastTimer.current);
    cacheAnimation.current?.stop();
  }, []);
  useEffect(() => {
    if (state.paired && !state.pairing && !state.error) setRepairing(false);
  }, [state.paired, state.pairing, state.error]);
  useEffect(() => {
    window.glintPhoneBack = () => {
      if (editingWidgetId) setEditingWidgetId(null);
      else if (serverSheetOpen) setServerSheetOpen(false);
      else if (agentSheetOpen) setAgentSheetOpen(false);
      else if (repairing && !state.pairing) setRepairing(false);
      else if (activeTab !== 'widgets') setActiveTab('widgets');
      else return false;
      return true;
    };
    return () => { delete window.glintPhoneBack; };
  }, [editingWidgetId, serverSheetOpen, agentSheetOpen, repairing, state.pairing, activeTab]);

  const formatKb = (kb: number) => {
    if (kb >= 1024) return `${(kb / 1024).toFixed(2)} MB`;
    return `${kb} KB`;
  };

  const managerLabel = (mode: ManagerMode) => {
    if (mode === 'agent') return `${agentName} 管`;
    if (mode === 'user') return '我管';
    return '一起管';
  };

  const selectedWidget = widgets.find((w) => w.id === editingWidgetId);
  const editingWidget = selectedWidget ? { ...selectedWidget, ...widgetDraft } : null;
  const handleUpdateWidget = (patch: typeof widgetDraft) => setWidgetDraft((prev) => ({ ...prev, ...patch }));
  const commitWidget = () => {
    if (!selectedWidget) return;
    onAction({ type: 'widget', id: selectedWidget.id, manager: widgetDraft.manager, cardId: widgetDraft.cardId ?? undefined });
    for (const [id, enabled] of Object.entries(ruleDraft)) onAction({ type: 'rule', id, enabled });
    setRuleDraft({});
    setEditingWidgetId(null);
  };
  const handleToggleDiscard = (id: string, discarded: boolean) => onAction({ type: 'card', id, discarded });

  const handleClearCache = () => {
    if (cacheAnimation.current) return;
    if (renderedCacheKb === 0) {
      showToast('渲染缓存已是空的');
      return;
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      onAction({ type: 'clearCache' });
      return;
    }
    cacheAnimation.current = animate(0, 1, {
      duration: 1.1,
      ease: [0.4, 0, 0.2, 1],
      onUpdate: (p) => setClearing({ kb: Math.round(renderedCacheKb * (1 - p)), progress: p }),
      onComplete: () => {
        setClearing(null);
        cacheAnimation.current = null;
        onAction({ type: 'clearCache' });
      },
    });
  };
  const handleTriggerSync = () => onAction({ type: 'sync' });
  const handleRedrawAll = () => onAction({ type: 'redraw' });
  const startRePair = () => {
    setServerSheetOpen(false);
    setPairCode('');
    setRepairing(true);
  };

  const handlePairSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (state.pairing) return;
    const code = pairCode.replace(/[-\s]/g, '');
    if (!/^\d{6}$/.test(code)) {
      showToast('输入 6 位配对码');
      return;
    }
    setPairCode('');
    onAction({ type: 'pair', url: draftUrl.trim(), code });
  };

  const displayWidgets = widgets.filter((widget) => widgetFilter === 'all' || widgetFilter === widget.manager);

  return (
    <MotionConfig reducedMotion="user">
    <LayoutGroup id={layoutScope}>
    <div
      className={`relative mx-auto overflow-clip select-none flex flex-col transition-colors duration-300 ${
        isDark ? 'gc-dark' : ''
      } ${
        fill
          ? 'w-full h-[100dvh]'
          : compactFrame
            ? 'w-[360px] h-[740px] rounded-[34px] border shadow-[0_18px_50px_-30px_rgba(0,0,0,0.25)]'
            : 'w-[360px] h-[760px] rounded-[40px] border shadow-[0_30px_80px_-34px_rgba(0,0,0,0.28)]'
      }`}
      style={{
        backgroundColor: c.canvas,
        color: c.textPrimary,
        borderColor: isDark ? '#262623' : '#E9E9E4',
      }}
    >
      {/* Atmosphere: soft light pools behind the glass + paper fibre grain */}
      <div className="pointer-events-none absolute inset-0 z-0" aria-hidden="true">
        <div
          className="absolute -top-24 -right-20 w-[300px] h-[300px] rounded-full"
          style={{
            background: isDark
              ? 'radial-gradient(circle, rgba(243,243,239,0.07) 0%, rgba(243,243,239,0) 70%)'
              : 'radial-gradient(circle, rgba(196,192,180,0.30) 0%, rgba(196,192,180,0) 70%)',
          }}
        />
        <div
          className="absolute top-[42%] -left-28 w-[320px] h-[320px] rounded-full"
          style={{
            background: isDark
              ? 'radial-gradient(circle, rgba(243,243,239,0.045) 0%, rgba(243,243,239,0) 70%)'
              : 'radial-gradient(circle, rgba(206,210,206,0.32) 0%, rgba(206,210,206,0) 70%)',
          }}
        />
        <svg className="absolute top-14 -right-16 w-[260px] h-[260px]" viewBox="0 0 260 260" fill="none">
          <ellipse
            cx="130"
            cy="130"
            rx="118"
            ry="54"
            transform="rotate(-22 130 130)"
            stroke={isDark ? 'rgba(243,243,239,0.06)' : 'rgba(22,22,21,0.06)'}
          />
        </svg>
        <div className="paper-grain absolute inset-0" style={{ opacity: isDark ? 0.22 : 0.4 }} />
      </div>

      {/* Android Status Bar (real system bar in fill mode, so only reserve the safe area) */}
      {fill ? (
        <div className="shrink-0" style={{ height: 'max(env(safe-area-inset-top), 14px)' }} />
      ) : (
      <div
        className="relative shrink-0 h-10 px-6 flex items-center justify-between text-[11.5px] font-mono z-20"
        style={{ color: c.textPrimary }}
      >
        <span className="font-medium tracking-tight">10:34</span>
        {/* Minimal camera punch-hole */}
        <div
          className="w-3 h-3 rounded-full"
          style={{ backgroundColor: isDark ? '#050504' : '#1A1A18', opacity: 0.85 }}
        />
        <div className="flex items-center gap-1.5 opacity-80">
          <span className="text-[10px]">5G</span>
          <div
            className="w-[18px] h-[9px] rounded-[2.5px] border p-[1.5px] flex items-center"
            style={{ borderColor: c.textPrimary }}
          >
            <div
              className="h-full w-[72%] rounded-[1px]"
              style={{ backgroundColor: c.textPrimary }}
            />
          </div>
        </div>
      </div>
      )}

      {/* UNPAIRED / FIRST LAUNCH FLOW */}
      {stateMode === 'unpaired' ? (
        <div className="relative z-10 flex-1 flex flex-col justify-between px-6 pt-8 pb-8 overflow-y-auto thin-scroll">
          <div>
            {/* Minimal coordinate eyebrow */}
            <div className="flex items-center justify-between text-[10px] font-mono tracking-[0.14em] uppercase mb-8">
              <span style={{ color: c.textTertiary }}>FIRST SETUP · 00</span>
              <span style={{ color: c.textTertiary }}>SELF-HOSTED</span>
            </div>

            <GlintCoreWordmark
              variant="phone"
              theme={theme}
              subtitle="光隙核心"
              metaLeft="OPEN SOURCE · ANDROID"
              metaRight="自托管 · 桌面卡片中枢"
            />

            <p
              className="mt-7 text-[13px] leading-[1.8]"
              style={{ color: c.textSecondary }}
            >
              连接你自己的服务器后，{agentName} 放置的卡片会直接呈现在手机桌面小组件上。无需注册账号。
            </p>

            {/* Subtle hairline dot ornament */}
            <div
              className="my-6 flex items-center gap-2 font-mono text-[10px] tracking-[0.22em]"
              style={{ color: c.textTertiary }}
            >
              <span>01</span>
              <span className="flex-1 h-[1px]" style={{ backgroundColor: c.hairline }} />
              <span>PAIRING</span>
            </div>

            {/* Pairing Form */}
            <form onSubmit={handlePairSubmit} className="space-y-3.5">
              <div>
                <label
                  className="block text-[11px] font-mono tracking-[0.08em] uppercase mb-1.5"
                  style={{ color: c.textSecondary }}
                >
                  服务器地址 · SERVER URL
                </label>
                <input
                  type="text"
                  value={draftUrl}
                  onChange={(e) => setDraftUrl(e.target.value)}
                  aria-label="服务器地址"
                  inputMode="url"
                  placeholder="https://your-server.example"
                  className="w-full h-12 rounded-xl border px-3.5 text-[13.5px] font-mono outline-none transition-colors"
                  style={{
                    backgroundColor: c.surface,
                    borderColor: c.hairline,
                    color: c.textPrimary,
                  }}
                />
              </div>

              <div>
                <label
                  className="block text-[11px] font-mono tracking-[0.08em] uppercase mb-1.5"
                  style={{ color: c.textSecondary }}
                >
                  配对码 · PAIRING CODE
                </label>
                <input
                  type="text"
                  value={pairCode}
                  onChange={(e) => setPairCode(e.target.value)}
                  aria-label="配对码"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="输入服务器生成的 6 位配对码"
                  className="w-full h-12 rounded-xl border px-3.5 text-[15px] font-mono tracking-[0.2em] outline-none transition-colors"
                  style={{
                    backgroundColor: c.surface,
                    borderColor: c.hairline,
                    color: c.textPrimary,
                  }}
                />
              </div>

              {/* Architectural Primary CTA inspired by Reference 2 */}
              <button
                type="submit"
                className="mt-2 w-full h-12 rounded-xl px-4 flex items-center justify-between text-[14px] font-medium transition-opacity hover:opacity-90 active:scale-[0.99] cursor-pointer"
                style={{
                  backgroundColor: c.accentBg,
                  color: c.accentText,
                }}
              >
                <span>{state.pairing ? '正在配对' : '配对并连接服务器'}</span>
                {state.pairing ? <AsciiSpinner /> : <ArrowRight className="w-4 h-4" />}
              </button>
              {state.error && <p role="status" className="text-[12px]" style={{ color: c.err }}>{state.error}</p>}
              {repairing && !state.pairing && <button type="button" className="text-[13px]" onClick={() => setRepairing(false)}>取消</button>}
            </form>
          </div>

          <div
            className="pt-4 border-t flex items-center justify-between text-[11px]"
            style={{ borderColor: c.hairline, color: c.textTertiary }}
          >
            <span>仅连接自托管实例</span>
            <span className="font-mono">NO ACCOUNT</span>
          </div>
        </div>
      ) : (
        <>
          {/* MAIN APP HEADER */}
          <div className="relative z-10 shrink-0 px-5 pt-2 pb-4">
          <div className="h-8 flex items-center justify-between">
            <GlintCoreWordmark variant="bar" theme={theme} />

            {/* Subtle Live Connection Indicator Pill */}
            <button
              type="button"
              onClick={() => {
                if (!interactive) return;
                if (stateMode === 'offline') {
                  handleTriggerSync();
                } else {
                  setActiveTab('settings');
                }
              }}
              className="gc-glass h-7 rounded-full border px-2.5 inline-flex items-center gap-1.5 text-[11px] transition-colors cursor-pointer"
              style={{
                backgroundColor: c.surface,
                borderColor: c.hairline,
                color:
                  stateMode === 'offline'
                    ? c.err
                    : stateMode === 'syncing'
                      ? c.textPrimary
                      : c.textSecondary,
              }}
            >
              {stateMode === 'syncing' ? (
                <span className="w-3 text-center text-[11px] leading-none">
                  <AsciiSpinner />
                </span>
              ) : (
                <span
                  className="w-1.5 h-1.5 rounded-full"
                  style={{
                    backgroundColor: stateMode === 'offline' ? c.err : c.ok,
                  }}
                />
              )}
              <span>
                {stateMode === 'syncing'
                  ? '同步中'
                  : stateMode === 'offline'
                    ? '连不上'
                    : '已连接'}
              </span>
            </button>
          </div>

          {/* Page title */}
          <div className="mt-5 flex items-end justify-between">
            <h1
              className="text-[25px] font-medium tracking-[0.08em] leading-none"
              style={{ fontFamily: 'var(--font-serif)', color: c.textPrimary }}
            >
              <ScrambleText
                text={
                  activeTab === 'widgets' ? '小组件' : activeTab === 'storage' ? '卡片和存储' : '设置'
                }
              />
            </h1>
            <div
              className="text-right font-mono text-[9.5px] leading-[1.5] tracking-[0.14em]"
              style={{ color: c.textTertiary }}
            >
              <div>
                {activeTab === 'widgets' && '01 / 03'}
                {activeTab === 'storage' && '02 / 03'}
                {activeTab === 'settings' && '03 / 03'}
              </div>
              <div>
                {activeTab === 'widgets' && `WIDGETS · ${displayWidgets.length}`}
                {activeTab === 'storage' && formatKb(totalStorageKb)}
                {activeTab === 'settings' && 'PREFERENCES'}
              </div>
            </div>
          </div>
          </div>

          {/* STATUS BANNERS (Syncing / Offline) */}
          <AnimatePresence initial={false}>
                    {stateMode === 'syncing' && (
              <motion.div
                key="sync-banner"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="relative z-10 px-4 overflow-hidden shrink-0"
              >
                <div
                  className="gc-glass mb-3 rounded-2xl border px-3.5 py-3"
                  style={{
                    backgroundColor: c.surface,
                    borderColor: c.hairline,
                  }}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="text-[12.5px] font-medium">正在同步卡片与桌面组件</div>
                    <span className="text-[10.5px]" style={{ color: c.textSecondary }}>
                      <AsciiSpinner variant="moon" />
                    </span>
                  </div>
                  <div className="mt-2" data-motion="ascii-sync">
                    <AsciiSyncBar color={c.textSecondary} />
                  </div>
                  <div
                    className="mt-1 text-[10px] font-mono truncate"
                    style={{ color: c.textTertiary }}
                  >
                    {serverUrl}
                  </div>
                </div>
              </motion.div>
            )}

            {stateMode === 'offline' && (
              <motion.div
                key="offline-banner"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="relative z-10 px-4 overflow-hidden shrink-0"
              >
                <div
                  className="gc-glass mb-3 rounded-2xl border p-3.5"
                  style={{
                    backgroundColor: c.errBg,
                    borderColor: isDark ? 'rgba(224,122,122,0.28)' : 'rgba(180,62,62,0.22)',
                  }}
                >
                  <div className="flex items-start gap-2.5">
                    <WifiOff className="w-4 h-4 mt-0.5 shrink-0" style={{ color: c.err }} />
                    <div className="flex-1 min-w-0">
                      <div className="text-[13px] font-medium" style={{ color: c.err }}>
                        连不上服务器
                      </div>
                      <div
                        className="mt-0.5 text-[11.5px] leading-relaxed"
                        style={{ color: c.textSecondary }}
                      >
                        {state.error ?? '连接失败'}。桌面继续显示本地缓存。
                      </div>
                      <div className="mt-2.5 flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleTriggerSync}
                          className="h-8 rounded-lg px-3 text-[12px] font-medium cursor-pointer transition-opacity hover:opacity-85"
                          style={{ backgroundColor: c.accentBg, color: c.accentText }}
                        >
                          重试连接
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveTab('settings');
                            setDraftUrl(serverUrl);
                            setServerSheetOpen(true);
                          }}
                          className="h-8 rounded-lg border px-3 text-[12px] cursor-pointer"
                          style={{
                            borderColor: c.hairline,
                            backgroundColor: c.surface,
                            color: c.textPrimary,
                          }}
                        >
                          检查地址
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* MAIN SCROLLABLE CONTENT AREA */}
          <div className="relative z-10 flex-1 overflow-y-auto thin-scroll px-4 pb-24">
            <AnimatePresence mode="wait" custom={tabDir}>
              {/* TAB 1: WIDGETS */}
              {activeTab === 'widgets' && (
                <motion.div
                  key="tab-widgets"
                  custom={tabDir}
                  variants={TAB_VARIANTS}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  className="space-y-2.5"
                >
                  {widgets.length === 0 ? (
                    /* EMPTY WIDGETS STATE */
                    <div
                      className="gc-glass rounded-2xl border p-5 mt-1"
                      style={{ backgroundColor: c.surface, borderColor: c.hairline }}
                    >
                      {/* Abstract Schematic Home-Screen Wireframe (NOT a card preview!) */}
                      <div
                        className="rounded-xl border p-4 mb-4 flex items-center justify-center"
                        style={{ backgroundColor: c.canvas, borderColor: c.hairline }}
                      >
                        <div className="w-[152px] grid grid-cols-4 gap-2">
                          {/* Dashed empty widget slot */}
                          <div
                            className="col-span-4 h-12 rounded-lg border border-dashed flex items-center justify-center gap-1.5"
                            style={{ borderColor: c.textTertiary }}
                          >
                            <Sparkles className="w-3 h-3 opacity-65 animate-glint-pulse" />
                            <span className="font-mono text-[9.5px] tracking-wider opacity-65">
                              GLINTCORE SLOT
                            </span>
                          </div>
                          {[0, 1, 2, 3].map((dot) => (
                            <div
                              key={dot}
                              className="h-6 rounded-md"
                              style={{ backgroundColor: c.subtle }}
                            />
                          ))}
                        </div>
                      </div>

                      <h2
                        className="text-[16px] font-medium"
                        style={{ fontFamily: 'var(--font-serif)' }}
                      >
                        桌面上还没有小组件
                      </h2>
                      <p
                        className="mt-1 text-[12.5px] leading-relaxed"
                        style={{ color: c.textSecondary }}
                      >
                        卡片只显示在手机桌面上，请先添加一个小组件：
                      </p>

                      <ol className="mt-3.5 space-y-2.5">
                        {[
                          '回到手机桌面，长按任意空白处',
                          '点开「小组件」，找到 GlintCore',
                          '拖放到桌面后，回到这里即可选择谁来管',
                        ].map((step, i) => (
                          <li key={i} className="flex items-start gap-2.5 text-[12.5px]">
                            <span
                              className="w-5 h-5 rounded-full border font-mono text-[10.5px] flex items-center justify-center shrink-0 mt-0.5"
                              style={{ borderColor: c.hairline, color: c.textSecondary }}
                            >
                              {i + 1}
                            </span>
                            <span style={{ color: c.textPrimary }}>{step}</span>
                          </li>
                        ))}
                      </ol>

                      <button
                        type="button"
                        onClick={() => {
                          if (!interactive) return;
                          handleTriggerSync();
                        }}
                        className="mt-5 w-full h-11 rounded-xl border flex items-center justify-center gap-2 text-[13px] font-medium transition-colors cursor-pointer"
                        style={{
                          borderColor: c.textPrimary,
                          color: c.textPrimary,
                          backgroundColor: 'transparent',
                        }}
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>刷新检测桌面小组件</span>
                      </button>
                    </div>
                  ) : (
                    <>
                      <div
                        className="px-1 pb-1 flex items-center justify-between text-[11px]"
                        style={{ color: c.textTertiary }}
                      >
                        <span>点按条目修改「谁管」或切换卡片</span>
                        <span className="font-mono">NO PREVIEW</span>
                      </div>

                      <div className="flex flex-wrap gap-1 py-1" aria-label="按管理方式过滤">
                          {(['all', 'agent', 'user', 'shared'] as const).map((filter) => (
                            <button key={filter} type="button" aria-pressed={widgetFilter === filter}
                              className="min-h-10 rounded-full px-3 text-[12px]"
                              style={{ backgroundColor: widgetFilter === filter ? c.subtle : 'transparent', color: c.textPrimary }}
                              onClick={() => setWidgetFilter(filter)}>{filter === 'all' ? '全部' : managerLabel(filter)}</button>
                          ))}
                        </div>
                        {displayWidgets.length === 0 && <p className="py-4 text-[13px]" style={{ color: c.textSecondary }}>这一栏没有小组件</p>}
                        {displayWidgets.map((widget, index) => {
                        const linkedCard = cards.find(
                          (item) => item.id === widget.cardId && !item.discarded
                        );
                        return (
                          <motion.button
                            key={widget.id}
                            layout
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.06 + index * 0.06, duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
                            type="button"
                            onClick={() => { setWidgetDraft({}); setRuleDraft({}); setEditingWidgetId(widget.id); }}
                            className="gc-glass w-full text-left rounded-2xl border p-4 transition-all active:scale-[0.99] cursor-pointer"
                            style={{
                              backgroundColor: c.surface,
                              borderColor: c.hairline,
                            }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span
                                  className="font-mono text-[11.5px] font-medium px-2 py-0.5 rounded-md"
                                  style={{
                                    backgroundColor: c.subtle,
                                    color: c.textPrimary,
                                  }}
                                >
                                  {widget.number} 号
                                </span>
                                <span
                                  className="font-mono text-[11px]"
                                  style={{ color: c.textTertiary }}
                                >
                                  {widget.size}
                                </span>
                              </div>

                              {/* Who manages pill: fixed to the widest label, text centred, so switching never drifts */}
                              <span
                                className="relative inline-grid place-items-center overflow-hidden rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors duration-300"
                                style={{
                                  borderColor:
                                    widget.manager === 'agent' ? c.textPrimary : c.hairline,
                                  color:
                                    widget.manager === 'agent'
                                      ? c.textPrimary
                                      : c.textSecondary,
                                }}
                              >
                                {(['agent', 'user', 'shared'] as const).map((mode) => (
                                  <span
                                    key={`sizer-${mode}`}
                                    className="invisible [grid-area:1/1] whitespace-nowrap"
                                    aria-hidden="true"
                                  >
                                    {managerLabel(mode)}
                                  </span>
                                ))}
                                <AnimatePresence initial={false}>
                                  <motion.span
                                    key={widget.manager}
                                    className="[grid-area:1/1] whitespace-nowrap"
                                    initial={{ y: 3, opacity: 0 }}
                                    animate={{ y: 0, opacity: 1 }}
                                    exit={{ y: -3, opacity: 0 }}
                                    transition={{ duration: 0.3, ease: 'easeInOut' }}
                                  >
                                    {managerLabel(widget.manager)}
                                  </motion.span>
                                </AnimatePresence>
                              </span>
                            </div>

                            <div className="mt-3 flex items-end justify-between gap-3">
                              <div className="min-w-0">
                                <div
                                  className="text-[10.5px]"
                                  style={{ color: c.textTertiary }}
                                >
                                  当前显示卡片
                                </div>
                                <div className="relative mt-0.5 h-[22px] overflow-hidden text-[15px] font-medium">
                                  <AnimatePresence mode="popLayout" initial={false}>
                                    <motion.div
                                      key={linkedCard?.id ?? 'none'}
                                      className="truncate"
                                      initial={{ y: 18, opacity: 0, filter: 'blur(3px)' }}
                                      animate={{ y: 0, opacity: 1, filter: 'blur(0px)' }}
                                      exit={{ y: -18, opacity: 0, filter: 'blur(3px)' }}
                                      transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                                    >
                                      {linkedCard ? linkedCard.name : '未指定卡片'}
                                    </motion.div>
                                  </AnimatePresence>
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <span
                                  className="font-mono text-[10.5px]"
                                  style={{ color: c.textTertiary }}
                                >
                                  {widget.lastUpdated}
                                </span>
                                <ChevronRight
                                  className="w-4 h-4"
                                  style={{ color: c.textTertiary }}
                                />
                              </div>
                            </div>
                          </motion.button>
                        );
                      })}

                      {/* Quiet foot hint */}
                      <div
                        className="pt-3 px-1 flex items-center justify-between text-[11px]"
                        style={{ color: c.textTertiary }}
                      >
                        <span>长按手机桌面可增删小组件</span>
                        <span className="font-mono">· · +</span>
                      </div>
                    </>
                  )}
                </motion.div>
              )}

              {/* TAB 2: CARDS & STORAGE */}
              {activeTab === 'storage' && (
                <motion.div
                  key="tab-storage"
                  custom={tabDir}
                  variants={TAB_VARIANTS}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  className="space-y-4"
                >
                  {/* Storage Summary Card */}
                  <div
                    className="gc-glass rounded-2xl border p-4"
                    style={{ backgroundColor: c.surface, borderColor: c.hairline }}
                  >
                    <div className="flex items-baseline justify-between">
                      <div>
                        <div
                          className="text-[11px]"
                          style={{ color: c.textSecondary }}
                        >
                          本机共占用空间
                        </div>
                        <div
                          className="mt-0.5 text-[30px] leading-none tracking-tight"
                          style={{ fontFamily: 'var(--font-display)' }}
                        >
                          {formatKb(totalStorageKb)}
                        </div>
                      </div>
                      <div className="text-right font-mono text-[10.5px] leading-[1.6]" style={{ color: c.textTertiary }}>
                        <div>卡片 {formatKb(totalCardKb)}</div>
                        <div>画好的图 {formatKb(shownCacheKb)}</div>
                      </div>
                    </div>

                    {/* Minimal Hairline Segmented Usage Bar */}
                    <div
                      className="mt-3.5 h-1.5 w-full rounded-full overflow-hidden flex"
                      style={{ backgroundColor: c.subtle }}
                    >
                      <motion.div
                        className="h-full"
                        transition={{ duration: clearing ? 0 : 0.5 }}
                        animate={{
                          width: `${
                            totalStorageKb > 0
                              ? Math.round((totalCardKb / totalStorageKb) * 100)
                              : 0
                          }%`,
                        }}
                        style={{ backgroundColor: c.textPrimary }}
                      />
                      <motion.div
                        className="h-full"
                        transition={{ duration: clearing ? 0 : 0.5 }}
                        animate={{
                          width: `${
                            totalStorageKb > 0
                              ? (shownCacheKb / totalStorageKb) * 100
                              : 0
                          }%`,
                        }}
                        style={{ backgroundColor: c.textTertiary }}
                      />
                    </div>

                    <button
                      type="button"
                      onClick={handleClearCache}
                      className="mt-3.5 w-full h-10 rounded-xl border px-3 flex items-center justify-between text-[12.5px] font-medium transition-colors cursor-pointer"
                      style={{
                        borderColor: c.hairline,
                        backgroundColor: c.canvas,
                        color: shownCacheKb > 0 ? c.textPrimary : c.textTertiary,
                      }}
                    >
                      {clearing ? (
                        <span className="flex items-center gap-2 text-[11.5px]" data-motion="cache-dissolve">
                          <AsciiDissolve progress={clearing.progress} />
                        </span>
                      ) : (
                        <span className="flex items-center gap-2">
                          <Trash2 className="w-3.5 h-3.5 opacity-70" />
                          清理画好的图
                        </span>
                      )}
                      <span className="font-mono text-[11px]">
                        {formatKb(shownCacheKb)}
                      </span>
                    </button>
                  </div>

                  {/* Active vs Discarded Segmented Control */}
                  <div
                    className="grid grid-cols-2 rounded-xl p-1"
                    style={{ backgroundColor: c.subtle }}
                  >
                    {(
                      [
                        { key: 'active', label: `手机上存的卡 (${activeCards.length})` },
                        { key: 'discarded', label: `不要的 (${discardedCards.length})` },
                      ] as const
                    ).map((seg) => {
                      const isSelected = storageSubtab === seg.key;
                      return (
                        <button
                          key={seg.key}
                          type="button"
                          onClick={() => setStorageSubtab(seg.key)}
                          className="relative h-9 rounded-lg text-[12px] font-medium transition-colors cursor-pointer"
                          style={{
                            color: isSelected ? c.textPrimary : c.textSecondary,
                          }}
                        >
                          {isSelected && (
                            <motion.span
                              layoutId="storage-seg"
                              transition={{ type: 'spring', stiffness: 480, damping: 38 }}
                              className="absolute inset-0 rounded-lg"
                              style={{ backgroundColor: c.sheet }}
                            />
                          )}
                          <span className="relative">{seg.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Text-Only Card List (Strictly NO previews or thumbnails) */}
                  <div
                    className="gc-glass rounded-2xl border overflow-hidden divide-y"
                    style={{
                      backgroundColor: c.surface,
                      borderColor: c.hairline,
                    }}
                  >
                    {(storageSubtab === 'active' ? activeCards : discardedCards).length === 0 ? (
                      <div
                        className="py-10 text-center text-[12.5px]"
                        style={{ color: c.textTertiary }}
                      >
                        {storageSubtab === 'active' ? '手机上暂无已存卡片' : '暂无不要的卡片'}
                      </div>
                    ) : (
                      <AnimatePresence initial={false} mode="popLayout">
                      {(storageSubtab === 'active' ? activeCards : discardedCards).map((card) => (
                        <motion.div
                          layout
                          key={card.id}
                          initial={{ opacity: 0, x: storageSubtab === 'active' ? -24 : 24 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{
                            opacity: 0,
                            x: storageSubtab === 'active' ? 36 : -36,
                            filter: 'blur(3px)',
                            transition: { duration: 0.22 },
                          }}
                          transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
                          className="px-4 py-3.5 flex items-center justify-between gap-3"
                          style={{ borderColor: c.hairline }}
                        >
                          <div className="min-w-0">
                            <div className="text-[14.5px] font-medium truncate">
                              {card.name}
                            </div>
                            <div
                              className="mt-0.5 flex items-center gap-2 font-mono text-[11px]"
                              style={{ color: c.textTertiary }}
                            >
                              <span>{formatKb(card.sizeKb)}</span>
                              <span>·</span>
                              <span>{card.updatedAt}</span>
                            </div>
                          </div>

                          {storageSubtab === 'active' ? (
                            <button
                              type="button"
                              onClick={() => handleToggleDiscard(card.id, true)}
                              className="shrink-0 h-8 rounded-lg border px-2.5 text-[11.5px] transition-colors cursor-pointer"
                              style={{
                                borderColor: c.hairline,
                                color: c.textSecondary,
                              }}
                            >
                              不要这张
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleToggleDiscard(card.id, false)}
                              className="shrink-0 h-8 rounded-lg px-3 inline-flex items-center gap-1 text-[11.5px] font-medium transition-opacity hover:opacity-85 cursor-pointer"
                              style={{
                                backgroundColor: c.accentBg,
                                color: c.accentText,
                              }}
                            >
                              <RotateCcw className="w-3 h-3" />
                              恢复
                            </button>
                          )}
                        </motion.div>
                      ))}
                      </AnimatePresence>
                    )}
                  </div>
                </motion.div>
              )}

              {/* TAB 3: SETTINGS */}
              {activeTab === 'settings' && (
                <motion.div
                  key="tab-settings"
                  custom={tabDir}
                  variants={TAB_VARIANTS}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  className="space-y-4"
                >
                  {/* Server & Pairing Group */}
                  <div>
                    <div
                      className="px-1 mb-1.5 font-mono text-[10px] tracking-[0.12em] uppercase"
                      style={{ color: c.textTertiary }}
                    >
                      SERVER &amp; PAIRING
                    </div>
                    <div
                      className="gc-glass rounded-2xl border overflow-hidden divide-y"
                      style={{ backgroundColor: c.surface, borderColor: c.hairline }}
                    >
                      <button
                        type="button"
                        onClick={() => { setDraftUrl(serverUrl); setServerSheetOpen(true); }}
                        className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <Server className="w-3.5 h-3.5 opacity-60" />
                            <span className="text-[14px] font-medium">服务器地址与配对</span>
                          </div>
                          <div
                            className="mt-1 font-mono text-[11.5px] truncate"
                            style={{ color: c.textSecondary }}
                          >
                            {serverUrl}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className="text-[11px]"
                            style={{ color: stateMode === 'offline' ? c.err : c.ok }}
                          >
                            {stateMode === 'offline' ? '已断开' : '已配对'}
                          </span>
                          <ChevronRight className="w-4 h-4" style={{ color: c.textTertiary }} />
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (!interactive) return;
                          setTempAgentName(agentName);
                          setAgentSheetOpen(true);
                        }}
                        className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left cursor-pointer"
                        style={{ borderColor: c.hairline }}
                      >
                        <div>
                          <div className="text-[14px] font-medium">助手称呼</div>
                          <div
                            className="mt-0.5 text-[11.5px]"
                            style={{ color: c.textTertiary }}
                          >
                            用于「{agentName} 管」与推送提示
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span
                            className="rounded-md px-2 py-0.5 text-[12px] font-medium"
                            style={{ backgroundColor: c.subtle }}
                          >
                            {agentName}
                          </span>
                          <ChevronRight className="w-4 h-4" style={{ color: c.textTertiary }} />
                        </div>
                      </button>
                    </div>
                  </div>

                  {/* Three Toggles Group */}
                  <div>
                    <div
                      className="px-1 mb-1.5 font-mono text-[10px] tracking-[0.12em] uppercase"
                      style={{ color: c.textTertiary }}
                    >
                      NOTIFICATIONS
                    </div>
                    <div
                      className="gc-glass rounded-2xl border overflow-hidden divide-y"
                      style={{ backgroundColor: c.surface, borderColor: c.hairline }}
                    >
                      {[
                        {
                          label: `${agentName} 放了东西时叮一声`,
                          checked: chimeOnPush,
                          onChange: (value: boolean) => onAction({ type: 'setting', name: 'chimeOnPush', value }),
                        },
                        {
                          label: '通知栏也提醒一下',
                          checked: notifyBar,
                          onChange: (value: boolean) => onAction({ type: 'setting', name: 'notifyBar', value }),
                        },
                        {
                          label: '夜里 0 点到 8 点不响',
                          checked: quietHours,
                          onChange: (value: boolean) => onAction({ type: 'setting', name: 'quietHours', value }),
                        },
                      ].map((row) => (
                        <div
                          key={row.label}
                          className="px-4 min-h-[52px] py-2.5 flex items-center justify-between gap-3"
                          style={{ borderColor: c.hairline }}
                        >
                          <span className="text-[14px]">{row.label}</span>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={row.checked}
                            aria-label={row.label}
                            onClick={() => interactive && row.onChange(!row.checked)}
                            className="w-11 h-6 rounded-full p-0.5 transition-colors relative shrink-0 cursor-pointer"
                            style={{
                              backgroundColor: row.checked ? c.accentBg : c.subtle,
                              border: `1px solid ${row.checked ? c.accentBg : c.hairline}`,
                            }}
                          >
                            <motion.span
                              initial={false}
                              animate={{ x: row.checked ? 20 : 0 }}
                              transition={{ duration: 0.2, ease: [0.4, 0, 0.2, 1] }}
                              className="block w-[18px] h-[18px] rounded-full"
                              style={{
                                backgroundColor: row.checked ? c.accentText : c.textTertiary,
                              }}
                            />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="gc-glass rounded-2xl border" style={{ backgroundColor: c.surface, borderColor: c.hairline }}>
                    <button type="button" className="w-full px-4 min-h-12 flex items-center justify-between gap-2 text-[13px]"
                      onClick={() => onAction({ type: 'exactAlarms' })}>
                      <span>定时卡按时出现</span>
                      <span style={{ color: c.textSecondary }}>{state.exactAlarms ? '已允许' : '去设置'}</span>
                    </button>
                  </div>

                  {/* Collapsible Debug Accordion (Hidden by default) */}
                  <div
                    className="gc-glass rounded-2xl border overflow-hidden"
                    style={{ backgroundColor: c.surface, borderColor: c.hairline }}
                  >
                    <button
                      type="button"
                      onClick={() => interactive && setDebugOpen((v) => !v)}
                      className="w-full px-4 h-12 flex items-center justify-between text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        <Terminal className="w-3.5 h-3.5" style={{ color: c.textTertiary }} />
                        <span className="text-[13.5px]" style={{ color: c.textSecondary }}>
                          调试
                        </span>
                      </div>
                      <motion.div
                        animate={{ rotate: debugOpen ? 180 : 0 }}
                        transition={{ duration: 0.2 }}
                      >
                        <ChevronDown className="w-4 h-4" style={{ color: c.textTertiary }} />
                      </motion.div>
                    </button>

                    <AnimatePresence initial={false}>
                      {debugOpen && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.25 }}
                          className="overflow-hidden border-t"
                          style={{ borderColor: c.hairline }}
                        >
                          <div className="p-4 space-y-3.5">
                            {/* Diagnostics Grid */}
                            <div className="grid grid-cols-2 gap-2 font-mono text-[10.5px]">
                              {state.diagnostics.map(([k, v]) => (
                                <div
                                  key={k}
                                  className="rounded-lg px-2.5 py-2"
                                  style={{ backgroundColor: c.canvas }}
                                >
                                  <div style={{ color: c.textTertiary }}>{k}</div>
                                  <div className="mt-0.5 font-medium">{v}</div>
                                </div>
                              ))}
                            </div>

                            {/* Runtime Log */}
                            <div
                              className="rounded-xl border p-2.5 font-mono text-[10px] leading-[1.6] max-h-28 overflow-y-auto thin-scroll space-y-1"
                              style={{
                                backgroundColor: c.canvas,
                                borderColor: c.hairline,
                                color: c.textSecondary,
                              }}
                            >
                              {logs.map((entry, idx) => (
                                <div key={idx} className="flex gap-1.5">
                                  <span style={{ color: c.textTertiary }}>{entry.time}</span>
                                  <span className="font-medium">[{entry.level}]</span>
                                  <span className="truncate">{entry.message}</span>
                                </div>
                              ))}
                            </div>

                            <div className="grid grid-cols-[1fr_1fr_auto] gap-2 items-end">
                              <label className="text-[11px]">宽度系数
                                <input aria-label="宽度系数" inputMode="decimal" value={scaleX} onChange={(e) => setScaleX(e.target.value)}
                                  className="mt-1 w-full rounded-lg border px-2 py-2 font-mono" style={{ borderColor: c.hairline }} />
                              </label>
                              <label className="text-[11px]">高度系数
                                <input aria-label="高度系数" inputMode="decimal" value={scaleY} onChange={(e) => setScaleY(e.target.value)}
                                  className="mt-1 w-full rounded-lg border px-2 py-2 font-mono" style={{ borderColor: c.hairline }} />
                              </label>
                              <button type="button" className="h-10 rounded-lg border px-2 text-[12px]" style={{ borderColor: c.hairline }}
                                onClick={() => onAction({ type: 'calibrate', x: Number(scaleX), y: Number(scaleY) })}>保存并重画</button>
                            </div>
                            <button type="button" className="w-full h-10 rounded-xl border text-[12.5px]" style={{ borderColor: c.hairline }}
                              onClick={() => onAction({ type: 'copyDiagnostics' })}>复制诊断</button>

                            {/* Sync Now & Redraw All */}
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={handleTriggerSync}
                                className="h-10 rounded-xl text-[12.5px] font-medium cursor-pointer transition-opacity hover:opacity-85"
                                style={{ backgroundColor: c.accentBg, color: c.accentText }}
                              >
                                马上同步
                              </button>
                              <button
                                type="button"
                                onClick={handleRedrawAll}
                                className="h-10 rounded-xl border text-[12.5px] font-medium cursor-pointer transition-colors"
                                style={{
                                  borderColor: c.hairline,
                                  backgroundColor: c.canvas,
                                  color: c.textPrimary,
                                }}
                              >
                                全部重画
                              </button>
                            </div>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* FLOATING CAPSULE BOTTOM TAB BAR (Inspired by Reference 4) */}
          <div
            className="absolute left-4 right-4 z-20 pointer-events-none"
            style={{ bottom: fill ? "calc(16px + env(safe-area-inset-bottom))" : 16 }}
          >
            <nav
              aria-label="主导航"
              className="pointer-events-auto h-[58px] rounded-full border p-1.5 grid grid-cols-3 gc-glass"
              style={{
                backgroundColor: isDark
                  ? 'rgba(26, 26, 24, 0.6)'
                  : 'rgba(255, 255, 255, 0.62)',
                borderColor: c.hairline,
              }}
            >
              {(
                [
                  { id: 'widgets', label: '小组件', icon: LayoutGrid },
                  { id: 'storage', label: '卡片存储', icon: HardDrive },
                  { id: 'settings', label: '设置', icon: SlidersHorizontal },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const isSelected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => interactive && setActiveTab(tab.id)}
                    className="relative rounded-full flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors"
                    style={{
                      color: isSelected ? c.textPrimary : c.textTertiary,
                    }}
                  >
                    {isSelected && (
                      <motion.div
                        layoutId="glint-tab-pill"
                        transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                        className="absolute inset-0 rounded-full"
                        style={{ backgroundColor: c.subtle }}
                      />
                    )}
                    <motion.span
                      className="relative z-10"
                      animate={isSelected ? { y: [0, -3, 0], scale: [1, 1.12, 1] } : { y: 0, scale: 1 }}
                      transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
                    >
                      <Icon className="w-[17px] h-[17px]" strokeWidth={isSelected ? 2 : 1.65} />
                    </motion.span>
                    <span className="relative z-10 text-[10px] font-medium tracking-wide">
                      {tab.label}
                    </span>
                  </button>
                );
              })}
            </nav>
          </div>
        </>
      )}

      {/* BOTTOM SHEET: WIDGET EDITOR (Who Manages + Card Selection) */}
      <AnimatePresence>
        {editingWidget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-30 flex items-end"
            style={{ backgroundColor: isDark ? 'rgba(0,0,0,0.5)' : 'rgba(22,22,21,0.22)' }}
            onClick={() => interactive && setEditingWidgetId(null)}
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 420, damping: 38 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full rounded-t-[24px] border-t backdrop-blur-2xl px-5 pt-3 pb-7 max-h-[78%] overflow-y-auto thin-scroll"
              style={{
                backgroundColor: c.sheet,
                borderColor: c.hairline,
              }}
            >
              {/* Drag Handle */}
              <div
                className="w-9 h-1 rounded-full mx-auto mb-4"
                style={{ backgroundColor: c.hairline }}
              />

              <div className="flex items-center justify-between mb-4">
                <div>
                  <div className="font-mono text-[10.5px]" style={{ color: c.textTertiary }}>
                    WIDGET #{editingWidget.number} · {editingWidget.size}
                  </div>
                  <h3
                    className="text-[18px] font-medium"
                    style={{ fontFamily: 'var(--font-serif)' }}
                  >
                    {editingWidget.number} 号小组件
                  </h3>
                </div>
                <button
                  type="button"
                  aria-label="关闭小组件设置"
                  onClick={() => interactive && setEditingWidgetId(null)}
                  className="w-10 h-10 rounded-full flex items-center justify-center cursor-pointer"
                  style={{ backgroundColor: c.subtle }}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Manager Mode Selector */}
              <div className="mb-5">
                <div
                  className="text-[11.5px] font-medium mb-2"
                  style={{ color: c.textSecondary }}
                >
                  谁来管这块小组件
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'agent', label: `${agentName} 管`, desc: '由助手自动换卡' },
                      { id: 'user', label: '我管', desc: '固定显示所选卡' },
                      { id: 'shared', label: '一起管', desc: '双方均可切换' },
                    ] as const
                  ).map((opt) => {
                    const selected = editingWidget.manager === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleUpdateWidget({ manager: opt.id })}
                        className="relative overflow-hidden rounded-xl border p-2.5 text-left transition-colors duration-200 cursor-pointer"
                        style={{
                          backgroundColor: c.canvas,
                          borderColor: selected ? c.accentBg : c.hairline,
                          color: selected ? c.accentText : c.textPrimary,
                        }}
                      >
                        {selected && (
                          <motion.span
                            layoutId="manager-pick"
                            transition={{ duration: 0.32, ease: [0.4, 0, 0.2, 1] }}
                            className="absolute inset-0"
                            style={{ backgroundColor: c.accentBg }}
                          />
                        )}
                        <div className="relative text-[12.5px] font-medium">{opt.label}</div>
                        <div className="relative mt-0.5 text-[10px] opacity-70 leading-snug">
                          {opt.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Text-Only Card Picker */}
              <div>
                <div
                  className="text-[11.5px] font-medium mb-2"
                  style={{ color: c.textSecondary }}
                >
                  选择显示的卡片（仅名称与大小）
                </div>
                <div
                  className="rounded-xl border divide-y max-h-[210px] overflow-y-auto no-scrollbar"
                  style={{ borderColor: c.hairline, backgroundColor: c.canvas }}
                >
                  {activeCards.filter((card) => card.selectable !== false).map((card) => {
                    const isCurrent = editingWidget.cardId === card.id;
                    return (
                      <button
                        key={card.id}
                        type="button"
                        onClick={() => {
                          if (isCurrent) return;
                          handleUpdateWidget({ cardId: card.id });

                        }}
                        className="relative w-full px-3.5 py-3 flex items-center justify-between text-left cursor-pointer"
                        style={{ borderColor: c.hairline }}
                      >
                        {isCurrent && (
                          <motion.span
                            layoutId="card-pick"
                            transition={{ type: 'spring', stiffness: 420, damping: 36 }}
                            className="absolute inset-0"
                            style={{ backgroundColor: c.subtle }}
                          />
                        )}
                        <div className="relative">
                          <div className="text-[13.5px] font-medium">{card.name}</div>
                          <div
                            className="font-mono text-[10.5px]"
                            style={{ color: c.textTertiary }}
                          >
                            {formatKb(card.sizeKb)} · {card.updatedAt}
                          </div>
                        </div>
                        {isCurrent && (
                          <svg
                            viewBox="0 0 24 24"
                            className="relative w-4 h-4 shrink-0"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <motion.path
                              d="M4.5 12.5l5 5L19.5 7"
                              initial={{ pathLength: 0 }}
                              animate={{ pathLength: 1 }}
                              transition={{ duration: 0.34, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
                            />
                          </svg>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
              {[
                { label: '这个小组件的提醒', rules: selectedWidget?.rules },
                // 选了别的卡，下面马上换成那张卡自己的提醒
                { label: '跟着这张卡片走的提醒', rules: (editingWidget?.cardId && editingWidget.cardId !== selectedWidget?.cardId)
                    ? cards.find((item) => item.id === editingWidget.cardId)?.rules
                    : selectedWidget?.cardRules },
              ].filter(({ rules }) => rules?.length).map(({ label, rules }) => (
                <section key={label} className="mt-4">
                  <h4 className="text-[11.5px] font-medium mb-1" style={{ color: c.textSecondary }}>{label}</h4>
                  {rules?.map((rule) => (
                    (() => {
                      const on = ruleDraft[rule.id] ?? rule.enabled;
                      return (
                    <button key={rule.id} type="button" role="switch" aria-checked={on}
                      className="w-full min-h-12 flex items-center justify-between text-left border-b text-[13px]"
                      style={{ borderColor: c.hairline }}
                      onClick={() => setRuleDraft((prev) => {
                        const next = { ...prev };
                        if (!on === rule.enabled) delete next[rule.id]; else next[rule.id] = !on;
                        return next;
                      })}>
                      <span>{rule.label}</span>
                      <span className="w-10 h-6 p-0.5 rounded-full shrink-0" style={{ backgroundColor: on ? c.accentBg : c.subtle }}>
                        <motion.span className="block w-5 h-5 rounded-full"
                          style={{ backgroundColor: on ? c.accentText : c.textTertiary }}
                          animate={{ x: on ? 16 : 0 }} transition={{ duration: 0.2 }} />
                      </span>
                    </button>
                      );
                    })()
                  ))}
                </section>
              ))}
              <button type="button" onClick={commitWidget} className="mt-4 w-full h-12 rounded-xl text-[13px] font-medium"
                style={{ backgroundColor: c.accentBg, color: c.accentText }}>确定</button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* BOTTOM SHEET: SERVER EDIT */}
      <AnimatePresence>
        {serverSheetOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-30 flex items-end"
            style={{ backgroundColor: isDark ? 'rgba(0,0,0,0.5)' : 'rgba(22,22,21,0.22)' }}
            onClick={() => setServerSheetOpen(false)}
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 420, damping: 38 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full rounded-t-[24px] border-t backdrop-blur-2xl px-5 pt-3 pb-7 space-y-4"
              style={{ backgroundColor: c.sheet, borderColor: c.hairline }}
            >
              <div className="w-9 h-1 rounded-full mx-auto" style={{ backgroundColor: c.hairline }} />
              <h3 className="text-[17px] font-medium" style={{ fontFamily: 'var(--font-serif)' }}>
                服务器地址与配对
              </h3>
              <input
                type="text"
                value={draftUrl}
                onChange={(e) => setDraftUrl(e.target.value)}
                aria-label="新的服务器地址"
                className="w-full h-11 rounded-xl border px-3 text-[13px] font-mono outline-none"
                style={{ backgroundColor: c.canvas, borderColor: c.hairline, color: c.textPrimary }}
              />
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setServerSheetOpen(false);
                    onAction({ type: 'unpair' });
                  }}
                  className="h-11 rounded-xl border text-[13px] cursor-pointer"
                  style={{ borderColor: c.hairline, color: c.err }}
                >
                  解除配对
                </button>
                <button
                  type="button"
                  onClick={() => {
                    startRePair();
                  }}
                  className="h-11 rounded-xl text-[13px] font-medium cursor-pointer"
                  style={{ backgroundColor: c.accentBg, color: c.accentText }}
                >
                  重新配对
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* BOTTOM SHEET: AGENT NAME EDIT */}
      <AnimatePresence>
        {agentSheetOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-30 flex items-end"
            style={{ backgroundColor: isDark ? 'rgba(0,0,0,0.5)' : 'rgba(22,22,21,0.22)' }}
            onClick={() => setAgentSheetOpen(false)}
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 420, damping: 38 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full rounded-t-[24px] border-t backdrop-blur-2xl px-5 pt-3 pb-7 space-y-4"
              style={{ backgroundColor: c.sheet, borderColor: c.hairline }}
            >
              <div className="w-9 h-1 rounded-full mx-auto" style={{ backgroundColor: c.hairline }} />
              <div>
                <h3 className="text-[17px] font-medium" style={{ fontFamily: 'var(--font-serif)' }}>
                  助手称呼
                </h3>
                <p className="mt-0.5 text-[12px]" style={{ color: c.textSecondary }}>
                  默认「AI」，修改后会同步替换应用内所有提示文案
                </p>
              </div>
              <input
                type="text"
                value={tempAgentName}
                onChange={(e) => setTempAgentName(e.target.value)}
                placeholder="例如：AI / 小星 / 助手"
                aria-label="助手称呼"
                maxLength={10}
                className="w-full h-11 rounded-xl border px-3.5 text-[14px] outline-none"
                style={{ backgroundColor: c.canvas, borderColor: c.hairline, color: c.textPrimary }}
              />
              <button
                type="button"
                onClick={() => {
                  const next = tempAgentName.trim() || 'AI';
                  onAction({ type: 'agentName', value: next });
                  setAgentSheetOpen(false);

                }}
                className="w-full h-11 rounded-xl text-[13.5px] font-medium cursor-pointer"
                style={{ backgroundColor: c.accentBg, color: c.accentText }}
              >
                保存称呼
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* SUBTLE FLOATING TOAST */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            className="absolute bottom-[82px] left-5 right-5 z-40 rounded-xl px-3.5 py-2.5 text-[12px] text-center shadow-lg"
            style={{ backgroundColor: c.accentBg, color: c.accentText }}
          >
            {toast}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Android Home Gesture Bar */}
      {!fill && (
      <div className="pointer-events-none absolute bottom-1.5 inset-x-0 flex justify-center z-30">
        <div
          className="w-24 h-1 rounded-full opacity-25"
          style={{ backgroundColor: c.textPrimary }}
        />
      </div>
      )}
    </div>
    </LayoutGroup>
    </MotionConfig>
  );
}
