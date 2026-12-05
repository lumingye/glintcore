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
}

export type PhoneAction =
  | { type: 'ready' | 'sync' | 'unpair' | 'redraw' | 'clearCache' | 'copyDiagnostics' | 'exactAlarms' }
  | { type: 'pair'; url: string; code: string }
  | { type: 'widget'; id: string; manager?: ManagerMode; cardId?: string }
  | { type: 'card'; id: string; discarded: boolean }
  | { type: 'rule'; id: string; enabled: boolean }
  | { type: 'setting'; name: 'chimeOnPush' | 'notifyBar' | 'quietHours'; value: boolean }
  | { type: 'agentName'; value: string }
  | { type: 'calibrate'; x: number; y: number };

declare global {
  interface Window {
    GlintPhone?: { send: (json: string) => void };
    glintPhoneUpdate?: (json: string) => void;
    glintPhoneMessage?: (message: string) => void;
    glintPhoneBack?: () => boolean;
  }
}

export function sendPhoneAction(action: PhoneAction) {
  window.GlintPhone?.send(JSON.stringify(action));
}
