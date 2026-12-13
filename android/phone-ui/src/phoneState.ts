import type { AppStateMode, AppTheme, CardRecord, LogEntry, ManagerMode, WidgetItem } from './model';

export interface PhoneState {
  theme: AppTheme;
  mode: AppStateMode;
  serverUrl: string;
  paired: boolean;
  pairing: boolean;
  error: string | null;
  agentName: string;
  widgets: WidgetItem[];
  cards: CardRecord[];
  renderedCacheKb: number;
  logs: LogEntry[];
  chimeOnPush: boolean;
  notifyBar: boolean;
  quietHours: boolean;
  exactAlarms: boolean;
  scaleX: number;
  scaleY: number;
  diagnostics: [string, string][];
  /** Language the Android side resolved: 'en' (fallback), 'zh', 'zh-Hant', 'ja', 'ko', 'de', 'fr', 'es'. */
  lang?: import('./i18n').Lang;
  /** What the user picked in Settings: 'system' or a tag from LANG_CHOICES ('en', 'zh-Hans', …). */
  langChoice?: string;
  /** The server has music switched on (GLINT_DLC=music): show the music tab. */
  music?: boolean;
}

export interface MusicPrefs {
  recordPlays: boolean;
  agentSeesPlays: boolean;
  tell: boolean;
  agentCanQueue: boolean;
  agentCanEditLists: boolean;
}

export type PhoneAction =
  | { type: 'ready' | 'sync' | 'unpair' | 'redraw' | 'clearCache' | 'copyDiagnostics' | 'exactAlarms' }
  | { type: 'pair'; url: string; code: string }
  | { type: 'widget'; id: string; manager?: ManagerMode; cardId?: string }
  | { type: 'card'; id: string; discarded: boolean }
  | { type: 'rule'; id: string; enabled: boolean }
  | { type: 'setting'; name: 'chimeOnPush' | 'notifyBar' | 'quietHours'; value: boolean }
  | { type: 'agentName'; value: string }
  | { type: 'lang'; value: string }
  | { type: 'calibrate'; x: number; y: number }
  | { type: 'musicHello' | 'musicToggle' | 'musicNext' | 'musicPrev' }
  | { type: 'musicList' | 'musicLyric'; id: string }
  | { type: 'musicPlay'; listId: string; index?: number; shuffle?: boolean }
  | { type: 'musicSeek'; ms: number }
  | { type: 'musicRepeat'; value: number }
  | { type: 'musicShuffle'; value: boolean }
  | { type: 'musicPrefsGet' | 'musicPlaysClear' }
  | { type: 'musicPrefsSet'; prefs: Partial<MusicPrefs> };

declare global {
  interface Window {
    GlintPhone?: { send: (json: string) => void };
    glintPhoneUpdate?: (json: string) => void;
    glintPhoneMessage?: (message: string) => void;
    glintPhoneBack?: () => boolean;
    /** Android pushes music data here: { kind: 'lists' | 'list' | 'state' | 'lyric', ... }. */
    glintMusicUpdate?: (json: string) => void;
    /** Android asks the UI to open a page (the music widget opens 'music'). */
    glintPhoneOpen?: (page: string) => void;
  }
}

export function sendPhoneAction(action: PhoneAction) {
  window.GlintPhone?.send(JSON.stringify(action));
}
