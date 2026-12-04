import { describe, expect, it, vi } from 'vitest';
import { NoModerator, OpenAIModerator, createModerator } from '../src/moderation.js';

function fakeFetch(body: unknown, ok = true, status = 200) {
  return vi.fn().mockResolvedValue({ ok, status, json: async () => body });
}

describe('위험·욕설 표현 검사 (OpenAI Moderation API)', () => {
  it('글을 조정 API로 보내고, 판정된 분류만 돌려준다', async () => {
    const fetch = fakeFetch({
      results: [{ flagged: true, categories: { harassment: true, hate: false, violence: true }, category_scores: {} }],
    });
    const moderator = new OpenAIModerator('test-key', { fetch });
    expect(await moderator.check('가짜 욕설')).toEqual({ flagged: true, categories: ['harassment', 'violence'] });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/moderations');
    expect(init.headers.Authorization).toBe('Bearer test-key');
    expect(JSON.parse(init.body)).toEqual({ model: 'omni-moderation-latest', input: '가짜 욕설' });
  });

  it('판정되지 않으면 깨끗한 결과, 요청이 실패하면 오류', async () => {
    const clean = new OpenAIModerator('k', { fetch: fakeFetch({ results: [{ flagged: false, categories: { harassment: false } }] }) });
    expect(await clean.check('안녕하세요')).toEqual({ flagged: false, categories: [] });
    const down = new OpenAIModerator('k', { fetch: fakeFetch({}, false, 500) });
    await expect(down.check('안녕하세요')).rejects.toThrow(/500/);
  });

  it('OPENAI_API_KEY가 없으면 검사하지 않는다', async () => {
    expect(createModerator({})).toBeInstanceOf(NoModerator);
    expect(await createModerator({}).check('무엇이든')).toEqual({ flagged: false, categories: [] });
    expect(createModerator({ OPENAI_API_KEY: 'k', MODERATION_MODEL: 'm' }).name).toBe('openai:m');
  });
});
