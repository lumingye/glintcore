export type AppTheme = 'light' | 'dark';
export type AppStateMode = 'connected' | 'unpaired' | 'syncing' | 'offline' | 'empty_widgets';
export type ManagerMode = 'agent' | 'user' | 'shared';

export interface WidgetRule {
  id: string;
  label: string;
  enabled: boolean;
}

export interface WidgetItem {
  id: string;
  number: number;
  size: string;
  manager: ManagerMode;
  cardId: string | null;
  lastUpdated: string;
  rules: WidgetRule[];
  cardRules: WidgetRule[];
}

export interface CardRecord {
  id: string;
  name: string;
  sizeKb: number;
  updatedAt: string;
  discarded: boolean;
  revision: string;
  selectable?: boolean;
  /** 跟着这张卡走的提醒（选卡时马上显示这张卡自己的） */
  rules?: WidgetRule[];
}

export interface LogEntry {
  time: string;
  level: 'INFO' | 'SYNC' | 'DRAW' | 'WARN';
  message: string;
}
