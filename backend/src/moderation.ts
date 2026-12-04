/**
 * 위험·욕설 표현 검사 (OpenAI Moderation API).
 *
 * 사용자가 쓴 글을 검사해서, 위험·욕설 표현으로 판정되면 호출한 쪽(service)이 DB에 플래그를 남긴다.
 * 메시지를 막거나 고치지 않는다. 검사에 실패해도 대화는 그대로 이어진다.
 * OPENAI_API_KEY가 없으면 검사하지 않는다.
 */
export interface ModerationResult {
  flagged: boolean;
  /** 판정된 분류 (예: harassment, hate, violence, self-harm) */
  categories: string[];
}

export interface Moderator {
  readonly name: string;
  check(text: string): Promise<ModerationResult>;
}

const CLEAN: ModerationResult = { flagged: false, categories: [] };

/** 검사하지 않는다 (API 키가 없을 때) */
export class NoModerator implements Moderator {
  readonly name = 'off';
  async check(): Promise<ModerationResult> {
    return CLEAN;
  }
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export interface OpenAIModeratorOptions {
  model?: string;
  timeoutMs?: number;
  fetch?: FetchLike;
}

/** POST https://api.openai.com/v1/moderations */
export class OpenAIModerator implements Moderator {
  readonly name: string;
  private model: string;
  private timeoutMs: number;
  private fetch: FetchLike;

  constructor(
    private apiKey: string,
    { model = 'omni-moderation-latest', timeoutMs = 5000, fetch: fetchImpl = fetch as unknown as FetchLike }: OpenAIModeratorOptions = {},
  ) {
    this.model = model;
    this.timeoutMs = timeoutMs;
    this.fetch = fetchImpl;
    this.name = `openai:${model}`;
  }

  async check(text: string): Promise<ModerationResult> {
    const res = await this.fetch('https://api.openai.com/v1/moderations', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: this.model, input: text }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`moderation request failed (${res.status})`);
    const body = (await res.json()) as { results?: { flagged?: boolean; categories?: Record<string, boolean> }[] };
    const result = body.results?.[0];
    if (!result?.flagged) return CLEAN;
    const categories = Object.entries(result.categories ?? {})
      .filter(([, on]) => on)
      .map(([name]) => name);
    // 판정은 됐는데 분류가 비어 있으면 기록할 수 있게 이름을 하나 넣는다
    return { flagged: true, categories: categories.length ? categories : ['flagged'] };
  }
}

export function createModerator(env: Record<string, string | undefined> = process.env): Moderator {
  if (!env.OPENAI_API_KEY) return new NoModerator();
  return new OpenAIModerator(env.OPENAI_API_KEY, { model: env.MODERATION_MODEL || undefined });
}
