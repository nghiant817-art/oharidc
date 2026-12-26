import { createGlobalState } from '@vueuse/core';
import { invoke } from '@tauri-apps/api/core';
import { computed, ref, watch } from 'vue';
import type {
  DiscordQuestSummary,
  Game,
  GameExecutable,
  MatchedExecutableInfo,
  TrackedQuestSession,
} from '@/types/types';
import { useGlobalState } from './app-state';

const TOKEN_STORAGE_KEY = 'oharidc_token';
const ILLEGAL_PATH_CHARS = ['>', '<', ':', '"', '|', '?', '*'];

function isValidExecutablePath(name: string): boolean {
  return !ILLEGAL_PATH_CHARS.some((ch) => name.includes(ch));
}

function splitDirAndFilename(rawName: string): { path: string; filename: string } | null {
  const parts = rawName.split(/\\|\//).filter((p) => p.length > 0);
  if (parts.length === 0) {
    return null;
  }
  const filename = parts[parts.length - 1];
  const dirParts = parts.slice(0, -1);
  return {
    path: dirParts.join('\\'),
    filename,
  };
}

function pickWindowsExecutable(executables: GameExecutable[]): GameExecutable | null {
  const validWin = executables.filter(
    (exe) => exe.os === 'win32' && isValidExecutablePath(exe.name)
  );
  if (validWin.length === 0) {
    return null;
  }
  const nonLauncher = validWin.find((exe) => !exe.is_launcher);
  return nonLauncher ?? validWin[0];
}

export function findMatchingGameAndExecutable(
  quest: DiscordQuestSummary,
  gameDB: Game[]
): MatchedExecutableInfo | null {
  let matchedGame = gameDB.find((g) => String(g.id) === String(quest.application_id));

  if (!matchedGame && quest.application_name) {
    const targetName = quest.application_name.trim().toLowerCase();
    matchedGame = gameDB.find((g) => {
      if (g.name.trim().toLowerCase() === targetName) return true;
      if (g.aliases?.some((alias) => alias.trim().toLowerCase() === targetName)) return true;
      return false;
    });
  }

  if (!matchedGame) {
    return null;
  }

  const exe = pickWindowsExecutable(matchedGame.executables);
  if (!exe) {
    return null;
  }

  const parsed = splitDirAndFilename(exe.name);
  if (!parsed) {
    return null;
  }

  return {
    gameId: String(matchedGame.id),
    gameName: matchedGame.name,
    rawName: exe.name,
    path: parsed.path,
    filename: parsed.filename,
    os: exe.os,
  };
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export const useAutoQuest = createGlobalState(() => {
  const { addLog } = useGlobalState();

  const savedToken = (() => {
    try {
      return localStorage.getItem(TOKEN_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  })();

  const rememberToken = ref(Boolean(savedToken));
  const discordToken = ref(savedToken);

  const initialMinutes = ref(16);
  const retryMinutes = ref(5);
  const pollIntervalMinutes = ref(3);

  const isAutoTracking = ref(false);
  const isScanning = ref(false);
  const lastScanAt = ref<Date | null>(null);
  const lastGlobalError = ref<string | null>(null);
  const sessions = ref<TrackedQuestSession[]>([]);

  let countdownTimer: ReturnType<typeof setInterval> | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let activeGameDBProvider: (() => Game[]) | null = null;
  let lastNotifiedGlobalError = '';

  watch([rememberToken, discordToken], ([remember, token]) => {
    try {
      if (remember && token.trim()) {
        localStorage.setItem(TOKEN_STORAGE_KEY, token.trim());
      } else {
        localStorage.removeItem(TOKEN_STORAGE_KEY);
      }
    } catch {
      // Ignore storage access errors
    }
  });

  const stats = computed(() => {
    const all = sessions.value;
    return {
      total: all.length,
      running: all.filter(
        (s) => s.phase === 'running_16m' || s.phase === 'running_5m' || s.phase === 'enrolling' || s.phase === 'checking'
      ).length,
      completed: all.filter((s) => s.phase === 'completed').length,
      issues: all.filter((s) => s.phase === 'missing_game' || s.phase === 'failed').length,
    };
  });

  async function notifyWindows(title: string, body: string) {
    try {
      await invoke('send_windows_notification', { title, body });
    } catch (err) {
      addLog('error', `Không gửi được thông báo Windows: ${errorMessage(err)}`);
    }
  }

  function findSession(questId: string): TrackedQuestSession | undefined {
    return sessions.value.find((s) => s.quest.id === questId);
  }

  function upsertSession(quest: DiscordQuestSummary): TrackedQuestSession {
    const existing = findSession(quest.id);
    if (existing) {
      existing.quest = quest;
      existing.updatedAt = Date.now();
      return existing;
    }

    const created: TrackedQuestSession = {
      quest,
      phase: 'idle',
      matchedExecutable: null,
      pid: null,
      remainingSeconds: 0,
      totalSeconds: 0,
      lastError: null,
      notifiedMissing: false,
      notifiedFailed: false,
      updatedAt: Date.now(),
    };
    sessions.value = [...sessions.value, created];
    return findSession(quest.id)!;
  }

  async function stopSessionProcess(session: TrackedQuestSession) {
    const pid = session.pid ?? 0;
    const execName = session.matchedExecutable?.filename ?? null;
    if (pid <= 0 && !execName) {
      session.pid = null;
      return;
    }
    try {
      await invoke('stop_process_by_pid', {
        pid,
        exec_name: execName,
      });
      if (pid > 0) {
        addLog('info', `Đã tắt process game "${session.quest.application_name}" (PID ${pid}).`);
      }
    } catch (err) {
      addLog('warning', `Lỗi khi tắt PID ${pid}: ${errorMessage(err)}`);
    } finally {
      session.pid = null;
    }
  }

  async function launchSessionProcess(
    session: TrackedQuestSession,
    durationMinutes: number,
    phase: 'running_16m' | 'running_5m'
  ) {
    const match = session.matchedExecutable;
    if (!match) {
      session.phase = 'missing_game';
      session.lastError = 'Game chưa có trong danh sách detectable của hệ thống.';
      return;
    }

    await invoke('create_fake_game_by_id', {
      app_id: match.gameId,
      path: match.path,
      executable_name: match.filename,
      display_name: match.gameName,
    });

    const pid = await invoke<number>('run_background_process_by_id', {
      app_id: match.gameId,
      name: match.gameName,
      path: match.path,
      executable_name: match.filename,
    });

    const seconds = Math.max(1, Math.round(durationMinutes * 60));
    session.pid = pid;
    session.totalSeconds = seconds;
    session.remainingSeconds = seconds;
    session.phase = phase;
    session.lastError = null;
    session.updatedAt = Date.now();

    addLog(
      'info',
      `Đang chạy song song "${match.gameName}" (${match.filename}, PID ${pid}) trong ${durationMinutes} phút [${phase === 'running_16m' ? 'chạy chính' : 'chạy thêm'}].`
    );
  }

  async function enrollAndLaunch(session: TrackedQuestSession) {
    const token = discordToken.value.trim();
    if (!session.quest.is_enrolled) {
      session.phase = 'enrolling';
      session.lastError = null;
      session.updatedAt = Date.now();
      addLog('info', `Quest "${session.quest.name}" chưa Start -> đang tự động Start...`);
      try {
        await invoke('enroll_discord_quest', {
          token,
          quest_id: session.quest.id,
        });
        session.quest.is_enrolled = true;
        session.quest.enrolled_at = new Date().toISOString();
        addLog('info', `Đã Start thành công quest "${session.quest.name}".`);
      } catch (err) {
        const msg = errorMessage(err);
        session.phase = 'failed';
        session.lastError = msg;
        session.updatedAt = Date.now();
        addLog('error', `Không thể Start quest "${session.quest.name}": ${msg}`);
        if (!session.notifiedFailed) {
          session.notifiedFailed = true;
          await notifyWindows(
            'oharidc - Không thể Start Quest',
            `Quest "${session.quest.name}" (${session.quest.application_name}): ${msg}`
          );
        }
        return;
      }
    }

    try {
      await launchSessionProcess(session, initialMinutes.value, 'running_16m');
    } catch (err) {
      const msg = errorMessage(err);
      session.phase = 'failed';
      session.lastError = msg;
      session.updatedAt = Date.now();
      addLog('error', `Lỗi khởi chạy "${session.quest.application_name}": ${msg}`);
      if (!session.notifiedFailed) {
        session.notifiedFailed = true;
        await notifyWindows(
          'oharidc - Lỗi khởi chạy game',
          `Không chạy được "${session.quest.application_name}" cho quest "${session.quest.name}": ${msg}`
        );
      }
    }
  }

  async function handleQuestTimerComplete(
    session: TrackedQuestSession,
    expiredPhase: 'running_16m' | 'running_5m'
  ) {
    // Transition immediately to guard against duplicate ticks
    session.phase = 'checking';
    session.remainingSeconds = 0;
    session.updatedAt = Date.now();

    const minsLabel = expiredPhase === 'running_16m' ? initialMinutes.value : retryMinutes.value;
    addLog(
      'info',
      `Đã đủ ${minsLabel} phút cho "${session.quest.name}" -> tắt game và kiểm tra trạng thái quest...`
    );

    await stopSessionProcess(session);

    const token = discordToken.value.trim();
    if (!token) {
      session.phase = 'failed';
      session.lastError = 'Thiếu Discord Token để kiểm tra trạng thái quest.';
      return;
    }

    let freshQuests: DiscordQuestSummary[];
    try {
      freshQuests = await invoke<DiscordQuestSummary[]>('fetch_discord_quests', { token });
    } catch (err) {
      const msg = errorMessage(err);
      session.phase = 'failed';
      session.lastError = `Lỗi kiểm tra trạng thái sau ${minsLabel} phút: ${msg}`;
      session.updatedAt = Date.now();
      addLog('error', session.lastError);
      if (!session.notifiedFailed) {
        session.notifiedFailed = true;
        await notifyWindows(
          'oharidc - Lỗi kiểm tra quest',
          `Quest "${session.quest.name}": ${msg}`
        );
      }
      return;
    }

    const fresh = freshQuests.find((q) => q.id === session.quest.id);
    if (!fresh) {
      session.phase = 'completed';
      session.lastError = null;
      session.updatedAt = Date.now();
      addLog('info', `Quest "${session.quest.name}" không còn trong danh sách active -> coi như đã xong/bỏ qua.`);
      return;
    }

    session.quest = fresh;

    if (fresh.is_completed) {
      session.phase = 'completed';
      session.lastError = null;
      session.updatedAt = Date.now();
      addLog('info', `HOÀN THÀNH quest "${fresh.name}" -> bỏ qua.`);
      return;
    }

    if (!fresh.is_enrolled) {
      addLog('warning', `Quest "${fresh.name}" chưa được Start -> tự động Start và chạy lại ${initialMinutes.value} phút.`);
      await enrollAndLaunch(session);
      return;
    }

    // Already enrolled, not yet completed
    if (expiredPhase === 'running_16m') {
      addLog(
        'warning',
        `Quest "${fresh.name}" đã Start nhưng chưa xong sau ${initialMinutes.value}p -> chạy thêm ${retryMinutes.value}p.`
      );
      try {
        await launchSessionProcess(session, retryMinutes.value, 'running_5m');
      } catch (err) {
        const msg = errorMessage(err);
        session.phase = 'failed';
        session.lastError = `Lỗi chạy thêm ${retryMinutes.value}p: ${msg}`;
        session.updatedAt = Date.now();
        await notifyWindows(
          'oharidc - Lỗi chạy thêm quest',
          `Quest "${fresh.name}" (${fresh.application_name}): ${msg}`
        );
      }
      return;
    }

    // expiredPhase === 'running_5m' and still not completed -> report error via Windows notification
    const failMsg = `Quest "${fresh.name}" (${fresh.application_name}) vẫn chưa hoàn thành sau ${initialMinutes.value}p + ${retryMinutes.value}p chạy thêm.`;
    session.phase = 'failed';
    session.lastError = failMsg;
    session.updatedAt = Date.now();
    addLog('error', failMsg);
    if (!session.notifiedFailed) {
      session.notifiedFailed = true;
      await notifyWindows('oharidc - Quest chưa hoàn thành', failMsg);
    }
  }

  function ensureCountdownRunning() {
    if (countdownTimer !== null) return;
    countdownTimer = setInterval(() => {
      for (const session of sessions.value) {
        if (session.phase === 'running_16m' || session.phase === 'running_5m') {
          if (session.remainingSeconds > 0) {
            session.remainingSeconds -= 1;
          }
          if (session.remainingSeconds <= 0) {
            const expiredPhase = session.phase;
            void handleQuestTimerComplete(session, expiredPhase);
          }
        }
      }
    }, 1000);
  }

  function stopCountdownIfIdle() {
    if (isAutoTracking.value) return;
    const anyRunning = sessions.value.some(
      (s) => s.phase === 'running_16m' || s.phase === 'running_5m'
    );
    if (!anyRunning && countdownTimer !== null) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
  }

  async function processSingleQuest(quest: DiscordQuestSummary, gameDB: Game[]) {
    const session = upsertSession(quest);

    if (quest.is_completed) {
      if (session.pid) {
        await stopSessionProcess(session);
      }
      session.phase = 'completed';
      session.remainingSeconds = 0;
      session.lastError = null;
      session.updatedAt = Date.now();
      return;
    }

    // Keep already active / terminal failed sessions untouched during periodic scans
    if (
      session.phase === 'running_16m' ||
      session.phase === 'running_5m' ||
      session.phase === 'enrolling' ||
      session.phase === 'checking' ||
      session.phase === 'failed'
    ) {
      return;
    }

    const match = findMatchingGameAndExecutable(quest, gameDB);
    session.matchedExecutable = match;

    if (!match) {
      const msg = `Game "${quest.application_name}" (App ID: ${quest.application_id}) chưa có trong danh sách detectable của hệ thống.`;
      session.phase = 'missing_game';
      session.lastError = msg;
      session.updatedAt = Date.now();
      if (!session.notifiedMissing) {
        session.notifiedMissing = true;
        addLog('warning', msg);
        await notifyWindows(
          'oharidc - Thiếu game trong hệ thống',
          `Quest "${quest.name}" (${quest.application_name}, App ID: ${quest.application_id}) chưa có trong hệ thống!`
        );
      }
      return;
    }

    await enrollAndLaunch(session);
  }

  async function scanAndRunQuests(gameDB: Game[]) {
    const token = discordToken.value.trim();
    if (!token) {
      lastGlobalError.value = 'Vui lòng nhập Discord Token để theo dõi quest.';
      addLog('warning', lastGlobalError.value);
      return;
    }
    if (isScanning.value) {
      return;
    }

    isScanning.value = true;
    lastGlobalError.value = null;
    ensureCountdownRunning();

    try {
      addLog('info', 'Đang quét danh sách Discord Quests...');
      const allQuests = await invoke<DiscordQuestSummary[]>('fetch_discord_quests', { token });
      const desktopQuests = allQuests.filter((q) => q.is_desktop_game_quest);
      lastScanAt.value = new Date();
      lastNotifiedGlobalError = '';

      addLog(
        'info',
        `Tìm thấy ${desktopQuests.length} desktop game quest (trong tổng số ${allQuests.length} quest).`
      );

      if (gameDB.length === 0) {
        addLog('warning', 'Danh sách game detectable đang trống — có thể sẽ báo thiếu game.');
      }

      // Launch & track ALL active desktop game quests in parallel
      await Promise.allSettled(desktopQuests.map((q) => processSingleQuest(q, gameDB)));
    } catch (err) {
      const msg = errorMessage(err);
      lastGlobalError.value = msg;
      addLog('error', `Lỗi quét quests: ${msg}`);
      if (msg !== lastNotifiedGlobalError) {
        lastNotifiedGlobalError = msg;
        await notifyWindows('oharidc - Lỗi kết nối Discord Quest', msg);
      }
    } finally {
      isScanning.value = false;
      stopCountdownIfIdle();
    }
  }

  function startAutoTracking(getGameDB: () => Game[]) {
    activeGameDBProvider = getGameDB;
    isAutoTracking.value = true;
    ensureCountdownRunning();

    void scanAndRunQuests(getGameDB());

    if (pollTimer !== null) {
      clearInterval(pollTimer);
    }
    const intervalMs = Math.max(1, pollIntervalMinutes.value) * 60 * 1000;
    pollTimer = setInterval(() => {
      if (isAutoTracking.value && activeGameDBProvider) {
        void scanAndRunQuests(activeGameDBProvider());
      }
    }, intervalMs);

    addLog('info', `Đã bật Auto Track (tự quét mỗi ${Math.max(1, pollIntervalMinutes.value)} phút).`);
  }

  function stopAutoTracking() {
    isAutoTracking.value = false;
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    addLog('info', 'Đã dừng Auto Track định kỳ (các game đang chạy vẫn tiếp tục đếm giờ nếu chưa tắt).');
    stopCountdownIfIdle();
  }

  async function stopSingleQuest(questId: string) {
    const session = findSession(questId);
    if (!session) return;
    await stopSessionProcess(session);
    session.phase = 'idle';
    session.remainingSeconds = 0;
    session.totalSeconds = 0;
    session.updatedAt = Date.now();
    stopCountdownIfIdle();
  }

  async function retryQuest(questId: string, gameDB: Game[]) {
    const session = findSession(questId);
    if (!session) return;
    await stopSessionProcess(session);
    session.phase = 'idle';
    session.lastError = null;
    session.notifiedMissing = false;
    session.notifiedFailed = false;
    ensureCountdownRunning();
    await processSingleQuest(session.quest, gameDB);
  }

  async function stopAllGames() {
    try {
      const count = await invoke<number>('stop_all_managed_processes');
      addLog('info', `Đã tắt toàn bộ ${count} process game do oharidc quản lý.`);
    } catch (err) {
      addLog('error', `Lỗi khi tắt toàn bộ game: ${errorMessage(err)}`);
    }
    for (const s of sessions.value) {
      if (s.phase === 'running_16m' || s.phase === 'running_5m' || s.phase === 'enrolling' || s.phase === 'checking') {
        s.phase = 'idle';
      }
      s.pid = null;
      s.remainingSeconds = 0;
      s.totalSeconds = 0;
      s.updatedAt = Date.now();
    }
    stopCountdownIfIdle();
  }

  async function testWindowsNotification() {
    await notifyWindows(
      'oharidc - Test thông báo Windows',
      'Hệ thống thông báo desktop Windows hoạt động bình thường!'
    );
    addLog('info', 'Đã gửi thông báo thử nghiệm tới Windows.');
  }

  return {
    discordToken,
    rememberToken,
    initialMinutes,
    retryMinutes,
    pollIntervalMinutes,
    isAutoTracking,
    isScanning,
    lastScanAt,
    lastGlobalError,
    sessions,
    stats,
    startAutoTracking,
    stopAutoTracking,
    scanAndRunQuests,
    stopSingleQuest,
    retryQuest,
    stopAllGames,
    testWindowsNotification,
  };
});
