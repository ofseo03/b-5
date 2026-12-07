/** 한글 받침 유무에 따라 조사를 고른다. 예: josa('카페', '은', '는') → '카페는' */
export function josa(word: string, withBatchim: string, withoutBatchim: string): string {
  const last = word.charCodeAt(word.length - 1);
  if (last < 0xac00 || last > 0xd7a3) return `${word}${withoutBatchim}`;
  const hasBatchim = (last - 0xac00) % 28 !== 0;
  return `${word}${hasBatchim ? withBatchim : withoutBatchim}`;
}

/**
 * 카드 항목이 문장인지 본다 ("산책을 주로 해요." → 문장, "카페 탐방" → 라벨).
 * 카드는 이제 문장으로 쓰지만, 가상 프로필과 예전에 만든 카드에는 라벨이 남아 있어 둘 다 다룬다.
 */
export function isSentence(text: string): boolean {
  return /(요|[.!?~])$/.test(text.trim());
}
