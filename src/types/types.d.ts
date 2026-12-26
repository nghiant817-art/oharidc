
export interface GameExecutable {
  is_launcher: boolean;
  name: string;
  os: string;
  filename?: string;
  path?: string;
  segments?: number;
  is_running?: boolean;
  is_installed?: boolean;
}
export interface Game {
    uid?: string;
    id: string;
    name: string;
    executables: GameExecutable[];
    aliases?: string[];
    themes?: string[];
    is_running?: boolean;
    is_installed?: boolean;
}

export interface GameActionsProvider {
  canPlayGame: (game: Game | null) => boolean;
  isGameInstalled: (game: Game | null) => boolean;
  isExecutableRunning: (executable: GameExecutable) => boolean;
  isGameExecutableInstalled: (executable: GameExecutable) => boolean;
}

export interface DiscordQuestSummary {
  id: string;
  name: string;
  application_id: string;
  application_name: string;
  task_types: string[];
  is_desktop_game_quest: boolean;
  target_seconds: number;
  progress_seconds: number;
  enrolled_at: string | null;
  completed_at: string | null;
  expires_at: string | null;
  is_enrolled: boolean;
  is_completed: boolean;
}

export type AutoQuestPhase =
  | 'idle'
  | 'enrolling'
  | 'running_16m'
  | 'checking'
  | 'running_5m'
  | 'completed'
  | 'missing_game'
  | 'failed';

export interface MatchedExecutableInfo {
  gameId: string;
  gameName: string;
  rawName: string;
  path: string;
  filename: string;
  os: string;
}

export interface TrackedQuestSession {
  quest: DiscordQuestSummary;
  phase: AutoQuestPhase;
  matchedExecutable: MatchedExecutableInfo | null;
  pid: number | null;
  remainingSeconds: number;
  totalSeconds: number;
  lastError: string | null;
  notifiedMissing: boolean;
  notifiedFailed: boolean;
  updatedAt: number;
}