/**
 * 로그인 시도 제한 (비밀번호 무차별 대입 방지).
 * 같은 키(닉네임 등)로 window 안에 max번 틀리면, 가장 오래된 실패가 window를 지날 때까지 막는다.
 * 서버 메모리에 두므로 서버를 여러 대로 늘리면 공유 저장소(Redis 등)로 옮겨야 한다.
 */
export class LoginLimiter {
  private failures = new Map<string, number[]>();

  constructor(
    private max = 5,
    private windowMs = 15 * 60 * 1000,
    private now: () => Date = () => new Date(),
  ) {}

  private recent(key: string): number[] {
    const t = this.now().getTime();
    const list = (this.failures.get(key) ?? []).filter((at) => t - at < this.windowMs);
    if (list.length) this.failures.set(key, list);
    else this.failures.delete(key);
    return list;
  }

  /** 막혀 있으면 다시 시도할 수 있을 때까지 남은 시간(ms), 아니면 0 */
  retryAfterMs(key: string): number {
    const list = this.recent(key);
    if (list.length < this.max) return 0;
    return list[0] + this.windowMs - this.now().getTime();
  }

  fail(key: string) {
    this.failures.set(key, [...this.recent(key), this.now().getTime()]);
  }

  succeed(key: string) {
    this.failures.delete(key);
  }
}
