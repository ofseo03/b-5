const READ_ROOMS_KEY = 'b-five:read-rooms';

function readMap(): Record<string, number> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(READ_ROOMS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function writeMap(map: Record<string, number>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(READ_ROOMS_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}

/** 해당 대화방에서 마지막으로 읽은 메시지 타임스탬프를 조회한다 */
export function getLastRead(roomId: string): number {
  const v = readMap()[roomId];
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/** 대화방의 마지막 읽음 시각을 갱신한다 (기존보다 최신 시각일 때만 반영) */
export function markRoomRead(roomId: string, timestamp: number): void {
  if (!roomId || !Number.isFinite(timestamp)) return;
  const map = readMap();
  const current = typeof map[roomId] === 'number' ? map[roomId] : 0;
  if (timestamp > current) {
    map[roomId] = timestamp;
    writeMap(map);
  }
}

/** 모든 대화방 읽음 기록을 초기화한다 */
export function clearReadRooms(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(READ_ROOMS_KEY);
  } catch {
    /* ignore */
  }
}
