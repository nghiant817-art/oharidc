<script setup lang="ts">
import { ref } from 'vue';
import { useAutoQuest } from '@/composables/use-auto-quest';
import { useFetchGameList } from '@/composables/fetch-gamelist';
import { useGlobalState } from '@/composables/app-state';
import type { AutoQuestPhase } from '@/types/types';

const showToken = ref(false);

const { gameDB, allFetchDone, fetchGameList, isLoadingGH, isLoadingDiscord } = useFetchGameList();
const { logs, clearLogs } = useGlobalState();
const {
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
} = useAutoQuest();

function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function progressPercent(remaining: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, ((total - remaining) / total) * 100));
}

function phaseLabel(phase: AutoQuestPhase): string {
  switch (phase) {
    case 'idle':
      return 'Chờ';
    case 'enrolling':
      return 'Đang Start quest...';
    case 'running_16m':
      return `Đang chạy (${initialMinutes.value}p)`;
    case 'checking':
      return 'Đang check status...';
    case 'running_5m':
      return `Chạy thêm (${retryMinutes.value}p)`;
    case 'completed':
      return 'Hoàn thành';
    case 'missing_game':
      return 'Thiếu game';
    case 'failed':
      return 'Lỗi';
  }
}

function phaseBadgeClass(phase: AutoQuestPhase): string {
  switch (phase) {
    case 'running_16m':
      return 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-200';
    case 'running_5m':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200';
    case 'enrolling':
    case 'checking':
      return 'bg-sky-100 text-sky-800 dark:bg-sky-900/60 dark:text-sky-200';
    case 'completed':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200';
    case 'missing_game':
    case 'failed':
      return 'bg-red-100 text-red-800 dark:bg-red-900/60 dark:text-red-200';
    default:
      return 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-200';
  }
}

function logColorClass(type: string): string {
  switch (type) {
    case 'error':
      return 'text-red-500 dark:text-red-400';
    case 'warning':
      return 'text-amber-600 dark:text-amber-400';
    case 'debug':
      return 'text-gray-400 dark:text-gray-500';
    default:
      return 'text-gray-700 dark:text-gray-300';
  }
}

function formatTime(date: Date | null): string {
  if (!date) return 'Chưa quét';
  return date.toLocaleTimeString('vi-VN');
}

function toggleAutoTracking() {
  if (isAutoTracking.value) {
    stopAutoTracking();
  } else {
    startAutoTracking(() => gameDB.value);
  }
}
</script>

<template>
  <div class="container mx-auto px-4 py-6 space-y-5">
    <!-- Top Header -->
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 class="text-2xl font-bold text-gray-900 dark:text-white">
          oharidc — Auto Quest Parallel Tracker
        </h1>
        <p class="text-sm text-gray-500 dark:text-gray-400">
          Mở đồng thời mọi desktop game quest · Đếm {{ initialMinutes }}p từng tab · Tự tắt &amp; check status · Tự Start / chạy thêm {{ retryMinutes }}p · Báo lỗi Windows.
        </p>
      </div>
      <div class="flex items-center gap-2 text-xs">
        <span
          class="px-2.5 py-1 rounded-full font-medium"
          :class="gameDB.length > 0 ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200' : 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200'"
        >
          {{ isLoadingGH || isLoadingDiscord ? 'Đang tải danh sách game...' : `GameDB: ${gameDB.length} games` }}
          <span v-if="allFetchDone && gameDB.length > 0">✓</span>
        </span>
        <button
          @click="fetchGameList()"
          class="px-3 py-1 rounded-md bg-gray-200 hover:bg-gray-300 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-800 dark:text-white"
        >
          Tải lại GameDB
        </button>
      </div>
    </div>

    <!-- Token & Settings Card -->
    <div class="bg-white dark:bg-gray-800 rounded-lg shadow p-4 space-y-4">
      <div class="space-y-2">
        <label class="block text-sm font-medium text-gray-700 dark:text-gray-200">
          Discord User Token
        </label>
        <div class="flex gap-2">
          <input
            v-model="discordToken"
            :type="showToken ? 'text' : 'password'"
            placeholder="Dán Discord Token của bạn vào đây..."
            class="flex-1 px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
          />
          <button
            @click="showToken = !showToken"
            class="px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700"
          >
            {{ showToken ? 'Ẩn' : 'Hiện' }}
          </button>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500 dark:text-gray-400">
          <label class="inline-flex items-center gap-2 cursor-pointer select-none">
            <input v-model="rememberToken" type="checkbox" class="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500" />
            <span>Lưu token cục bộ trên máy này (localStorage)</span>
          </label>
          <span class="text-amber-600 dark:text-amber-400">
            Lưu ý: Token không tự quét từ file Discord, chỉ gửi trực tiếp tới <code>discord.com</code>. Tự động hóa tài khoản có thể vi phạm ToS Discord.
          </span>
        </div>
      </div>

      <!-- Timing Settings -->
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-gray-200 dark:border-gray-700">
        <div>
          <label class="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1">
            Chạy chính (phút)
          </label>
          <input
            v-model.number="initialMinutes"
            type="number"
            min="1"
            max="120"
            class="w-full px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
          />
        </div>
        <div>
          <label class="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1">
            Chạy thêm nếu chưa xong (phút)
          </label>
          <input
            v-model.number="retryMinutes"
            type="number"
            min="1"
            max="60"
            class="w-full px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
          />
        </div>
        <div>
          <label class="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1">
            Chu kỳ tự động track (phút)
          </label>
          <input
            v-model.number="pollIntervalMinutes"
            type="number"
            min="1"
            max="60"
            class="w-full px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
          />
        </div>
      </div>

      <!-- Action Buttons -->
      <div class="flex flex-wrap items-center gap-2 pt-2">
        <button
          @click="toggleAutoTracking"
          class="px-4 py-2 text-sm font-medium text-white rounded-lg transition-colors"
          :class="isAutoTracking ? 'bg-amber-600 hover:bg-amber-700' : 'bg-indigo-600 hover:bg-indigo-700'"
        >
          {{ isAutoTracking ? 'Dừng Auto Track' : 'Bắt đầu Auto Track & Chạy tất cả' }}
        </button>

        <button
          @click="scanAndRunQuests(gameDB)"
          :disabled="isScanning"
          class="px-4 py-2 text-sm font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white"
        >
          {{ isScanning ? 'Đang quét...' : 'Quét & Chạy ngay' }}
        </button>

        <button
          @click="stopAllGames()"
          class="px-4 py-2 text-sm font-medium rounded-lg bg-red-600 hover:bg-red-700 text-white"
        >
          Tắt toàn bộ game
        </button>

        <button
          @click="testWindowsNotification()"
          class="px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700"
        >
          Test thông báo Windows
        </button>

        <span class="ml-auto text-xs text-gray-500 dark:text-gray-400">
          Lần quét gần nhất: {{ formatTime(lastScanAt) }}
        </span>
      </div>

      <div
        v-if="lastGlobalError"
        class="p-3 rounded-lg text-sm bg-red-50 text-red-700 border border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800"
      >
        {{ lastGlobalError }}
      </div>
    </div>

    <!-- Stats Row -->
    <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
      <div class="bg-white dark:bg-gray-800 rounded-lg shadow p-3">
        <div class="text-xs text-gray-500 dark:text-gray-400">Tổng Desktop Quest</div>
        <div class="text-2xl font-bold text-gray-900 dark:text-white">{{ stats.total }}</div>
      </div>
      <div class="bg-white dark:bg-gray-800 rounded-lg shadow p-3">
        <div class="text-xs text-gray-500 dark:text-gray-400">Đang chạy song song</div>
        <div class="text-2xl font-bold text-indigo-600 dark:text-indigo-400">{{ stats.running }}</div>
      </div>
      <div class="bg-white dark:bg-gray-800 rounded-lg shadow p-3">
        <div class="text-xs text-gray-500 dark:text-gray-400">Hoàn thành</div>
        <div class="text-2xl font-bold text-emerald-600 dark:text-emerald-400">{{ stats.completed }}</div>
      </div>
      <div class="bg-white dark:bg-gray-800 rounded-lg shadow p-3">
        <div class="text-xs text-gray-500 dark:text-gray-400">Thiếu game / Lỗi</div>
        <div class="text-2xl font-bold text-red-600 dark:text-red-400">{{ stats.issues }}</div>
      </div>
    </div>

    <!-- Tracked Quests List -->
    <div class="bg-white dark:bg-gray-800 rounded-lg shadow p-4 space-y-3">
      <h2 class="text-lg font-bold text-gray-900 dark:text-white">
        Danh sách Quest đang theo dõi
      </h2>

      <div v-if="sessions.length === 0" class="text-center py-8 text-sm text-gray-500 dark:text-gray-400">
        Chưa có quest nào. Dán Discord Token và bấm <strong>Bắt đầu Auto Track &amp; Chạy tất cả</strong> để quét.
      </div>

      <div v-else class="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div
          v-for="session in sessions"
          :key="session.quest.id"
          class="border border-gray-200 dark:border-gray-700 rounded-lg p-3.5 space-y-2.5 bg-gray-50/50 dark:bg-gray-900/30"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="font-semibold text-gray-900 dark:text-white truncate">
                {{ session.quest.name }}
              </div>
              <div class="text-xs text-gray-500 dark:text-gray-400">
                {{ session.quest.application_name }} · App ID:
                <span class="font-mono">{{ session.quest.application_id || 'N/A' }}</span>
              </div>
            </div>
            <span
              class="shrink-0 text-xs font-medium px-2.5 py-0.5 rounded-full"
              :class="phaseBadgeClass(session.phase)"
            >
              {{ phaseLabel(session.phase) }}
            </span>
          </div>

          <div class="text-xs text-gray-600 dark:text-gray-300 space-y-1">
            <div v-if="session.matchedExecutable">
              File giả lập:
              <span class="font-mono text-gray-800 dark:text-gray-100">{{ session.matchedExecutable.filename }}</span>
              <span v-if="session.pid" class="ml-2 text-indigo-600 dark:text-indigo-400">PID {{ session.pid }}</span>
            </div>
            <div v-else class="text-red-500 dark:text-red-400">
              Không tìm thấy executable Windows trong GameDB
            </div>
            <div class="flex items-center justify-between">
              <span>
                Tiến độ Discord:
                <strong>{{ Math.floor(session.quest.progress_seconds) }}s</strong> / {{ session.quest.target_seconds }}s
              </span>
              <span>
                Start:
                <strong>{{ session.quest.is_enrolled ? 'Rồi' : 'Chưa' }}</strong>
              </span>
            </div>
          </div>

          <!-- Countdown bar -->
          <div v-if="session.phase === 'running_16m' || session.phase === 'running_5m'" class="space-y-1">
            <div class="flex justify-between text-xs font-mono text-gray-700 dark:text-gray-200">
              <span>{{ session.phase === 'running_16m' ? 'Timer chính' : 'Timer chạy thêm' }}</span>
              <span>{{ formatCountdown(session.remainingSeconds) }}</span>
            </div>
            <div class="w-full h-2 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
              <div
                class="h-full transition-all duration-500"
                :class="session.phase === 'running_16m' ? 'bg-indigo-500' : 'bg-amber-500'"
                :style="{ width: progressPercent(session.remainingSeconds, session.totalSeconds) + '%' }"
              ></div>
            </div>
          </div>

          <div
            v-if="session.lastError"
            class="text-xs p-2 rounded bg-red-50 text-red-700 border border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800"
          >
            {{ session.lastError }}
          </div>

          <div class="flex justify-end gap-2 pt-1">
            <button
              v-if="session.phase === 'running_16m' || session.phase === 'running_5m'"
              @click="stopSingleQuest(session.quest.id)"
              class="px-2.5 py-1 text-xs rounded bg-red-500 hover:bg-red-600 text-white"
            >
              Dừng
            </button>
            <button
              v-if="session.phase === 'idle' || session.phase === 'failed' || session.phase === 'missing_game'"
              @click="retryQuest(session.quest.id, gameDB)"
              class="px-2.5 py-1 text-xs rounded bg-indigo-600 hover:bg-indigo-700 text-white"
            >
              Thử lại
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Live Logs -->
    <div class="bg-white dark:bg-gray-800 rounded-lg shadow p-4 space-y-2">
      <div class="flex items-center justify-between">
        <h2 class="text-sm font-bold text-gray-900 dark:text-white">Nhật ký hoạt động</h2>
        <button
          @click="clearLogs()"
          class="text-xs text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
        >
          Xoá log
        </button>
      </div>
      <div class="max-h-48 overflow-y-auto font-mono text-xs space-y-1 bg-gray-50 dark:bg-gray-900/50 p-2.5 rounded border border-gray-200 dark:border-gray-700">
        <div v-if="logs.length === 0" class="text-gray-400">Chưa có log nào.</div>
        <div v-for="(entry, idx) in logs" :key="idx" :class="logColorClass(entry.type)">
          <span class="text-gray-400">[{{ entry.timestamp.toLocaleTimeString('vi-VN') }}]</span>
          [{{ entry.type.toUpperCase() }}] {{ entry.message }}
        </div>
      </div>
    </div>
  </div>
</template>
