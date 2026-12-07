/** A local calendar date in YYYY-MM-DD form. */
export type DateKey = string;
export type TodoBucket = 'day' | 'inbox';
export type TodoStatus = 'pending' | 'completed' | 'carried_over' | 'dropped';
export type TodoPriority = 'normal' | 'high';
export const TASK_RECURRENCES = ['daily', 'weekdays', 'weekly', 'monthly'] as const;
export type TaskRecurrence = typeof TASK_RECURRENCES[number];

export interface SubTask {
  id: string;
  title: string;
  completed: boolean;
}

export interface TodoItem {
  id: string;
  bucket: TodoBucket;
  date: DateKey | null;
  title: string;
  note?: string;
  dueTime?: string;
  tags: string[];
  subtasks: SubTask[];
  status: TodoStatus;
  priority: TodoPriority;
  order: number;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  originDate?: DateKey;
  carriedFromId?: string;
  carriedToDate?: DateKey;
  carriedToId?: string;
  carryOverCount: number;
  focusSeconds?: number;
  recurrence?: TaskRecurrence;
  nextSpawnedId?: string;
  estimateMinutes?: number;
  dropReason?: string;
  templateId?: string;
}

export type TodoPatch = Partial<Pick<TodoItem, 'title' | 'note' | 'priority' | 'tags'>> & {
  dueTime?: string | null;
  estimateMinutes?: number | null;
  recurrence?: TaskRecurrence | null;
};

export interface TrashedTodo {
  item: TodoItem;
  deletedAt: string;
}

export type UpcomingDayGroup = { date: DateKey; items: TodoItem[] };
export type UpcomingAgenda = {
  totalPending: number;
  next7Count: number;
  laterCount: number;
  groups: UpcomingDayGroup[];
};

/** ISO weekday: 1 = Monday ... 7 = Sunday */
export type WeekdayNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type TemplateSchedule =
  | { kind: 'daily' }
  | { kind: 'weekdays' }
  | { kind: 'weekends' }
  | { kind: 'custom'; days: WeekdayNumber[] };

export type TemplatePatch = Partial<Pick<DailyTemplate, 'title' | 'tags' | 'priority' | 'enabled' | 'schedule'>> &
  Pick<TodoPatch, 'dueTime' | 'estimateMinutes'>;

export interface DailyTemplate {
  updatedAt?: string;
  dueTime?: string;
  estimateMinutes?: number;
  schedule: TemplateSchedule;
  id: string;
  title: string;
  tags: string[];
  priority: TodoPriority;
  enabled: boolean;
  createdAt: string;
}

export const DAILY_MOODS = ['smooth', 'fulfilled', 'calm', 'tired'] as const;
export type DailyMood = typeof DAILY_MOODS[number];

export interface DailySummary {
  date: DateKey;
  note?: string;
  reflection: string;
  nextDayFocus: string;
  mood?: DailyMood;
  reviewedAt?: string;
  updatedAt: string;
}

export interface DailySummaryPatch {
  note?: string;
  reflection?: string;
  nextDayFocus?: string;
  mood?: DailyMood | null;
  markReviewed?: boolean;
}

export type UiDensity = 'compact' | 'comfortable' | 'spacious';
export type FontScale = 'small' | 'normal' | 'large';
export const SOUND_STYLES = ['auto', 'soft', 'crystal', 'marimba'] as const;
export type SoundStyle = typeof SOUND_STYLES[number];

export interface AppSettings {
  fontScale: FontScale;
  density: UiDensity;
  theme: 'light' | 'dark' | 'miku' | 'miku-dark' | 'system';
  alwaysOnTop: boolean;
  compactMode: boolean;
  minimizeToTray: boolean;
  launchAtStartup: boolean;
  completionSound: boolean;
  soundStyle: SoundStyle;
  reducedMotion: boolean;
  globalQuickAddShortcut: string;
  sidebarCollapsed: boolean;
}

export interface AppData {
  version: 1;
  todos: TodoItem[];
  trash?: TrashedTodo[];
  templates: DailyTemplate[];
  summaries: Record<DateKey, DailySummary>;
  settings: AppSettings;
}

export interface ParsedQuickInput {
  dueTime?: string;
  recurrence?: TaskRecurrence;
  estimateMinutes?: number;
  title: string;
  tags: string[];
  priority: TodoPriority;
  date?: DateKey;
  dateLabel?: string;
}

export type BatchAddItem = Pick<TodoItem, 'title' | 'bucket' | 'date' | 'priority' | 'tags' | 'estimateMinutes' | 'recurrence' | 'dueTime'> & {
  completed?: boolean;
};

export interface DayStats {
  pendingEstimateMinutes: number;
  focusSeconds: number;
  total: number;
  pending: number;
  completed: number;
  carriedOver: number;
  dropped: number;
  /** Rounded percentage from 0 to 100. */
  completionRate: number;
}

export interface CalendarDayIndicator extends DayStats {
  date: DateKey;
  reviewed: boolean;
  hasSummary: boolean;
}

export type HeatmapLevel = 0 | 1 | 2 | 3 | 4;

export interface HeatmapDay {
  date: DateKey;
  total: number;
  completed: number;
  pending: number;
  reviewed: boolean;
  completionRate: number;
  level: HeatmapLevel;
  cleared: boolean;
}

export interface TagInsight {
  tag: string;
  total: number;
  completed: number;
  /** Fraction of tasks with this tag that were completed (0–1). */
  ratio: number;
}

export interface InsightsReport {
  anchorDate: DateKey;
  currentStreak: number;
  reviewStreak: number;
  bestStreak: number;
  clearedToday: boolean;
  completedLast28: number;
  /** Completed tasks per ISO weekday, Monday through Sunday. */
  weekdayCompleted: [number, number, number, number, number, number, number];
  /** First peak ISO weekday (1–7), or null when the window has no completions. */
  bestWeekday: number | null;
  focusSecondsLast28: number;
  activeDaysLast28: number;
  heatmap: HeatmapDay[];
  topTags: TagInsight[];
}

export interface DailyReport {
  date: DateKey;
  focusSeconds: number;
  stats: DayStats;
  completedItems: TodoItem[];
  pendingItems: TodoItem[];
  carriedOverItems: TodoItem[];
  droppedItems: TodoItem[];
  summary: DailySummary | null;
}

export interface FocusedTaskEntry {
  id: string;
  title: string;
  date: DateKey | null;
  focusSeconds: number;
}

interface SummaryReport {
  topFocused: FocusedTaskEntry[];
  focusSeconds: number;
  start: DateKey;
  end: DateKey;
  stats: DayStats;
  completedItems: TodoItem[];
  pendingItems: TodoItem[];
  carriedOverItems: TodoItem[];
  droppedItems: TodoItem[];
  reflections: DailySummary[];
  markdown: string;
}

export interface WeeklySummaryReport extends SummaryReport {
  dates: DateKey[];
}

export interface MonthlySummaryReport extends SummaryReport {
  year: number;
  month: number;
  label: string;
  activeDays: number;
  clearedDays: number;
  moodCounts: Record<DailyMood, number>;
  topTags: TagInsight[];
}

export interface SearchHit {
  matchedDayNote?: boolean;
  type: 'todo' | 'summary';
  id: string;
  date: DateKey | null;
  bucket: TodoBucket | null;
  title: string;
  snippet: string;
  status?: TodoStatus;
  priority?: TodoPriority;
}

export interface CalendarCell {
  dateKey: DateKey;
  dayOfMonth: number;
  inCurrentMonth: boolean;
}
