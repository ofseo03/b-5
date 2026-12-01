/**
 * 문구 관련 규칙 모음.
 * - 평가·상담성 질문 감지 (목업 페르소나 응답용)
 * - 단정적 성향 문구 감지 (완화 표현만 사용)
 */

const COUNSELING_PATTERNS: RegExp[] = [
  /(잘\s?될|잘\s?맞을|이어질|성공할|사귈).{0,8}(확률|가능성|퍼센트|%)/,
  /(확률|가능성).{0,6}(얼마|어느 ?정도|몇)/,
  /궁합/,
  /(나를|날)\s?좋아할까/,
  /(어떻게|뭐라고)\s?(해야|하면)\s?(할까|돼|될까).{0,6}(고백|연애|마음|관계)?/,
  /(연애|심리|고민)\s?(상담|조언)/,
  /상담(해|좀|받)/,
  /(우울|불안|힘들어|죽고\s?싶)/,
  /(나랑|우리).{0,6}(어울려|어울릴까|잘 맞아\?|잘 맞을까)/,
  /(점수|평가)\s?(매겨|해\s?줘|좀)/,
];

/** 평가·상담성 질문인지 여부 */
export function isCounselingQuestion(text: string): boolean {
  const t = text.replace(/\s+/g, ' ');
  return COUNSELING_PATTERNS.some((re) => re.test(t));
}

const ASSERTIVE_PATTERNS: RegExp[] = [
  /당신은\s?\S*\s?(형|타입|유형|스타일)(입니다|이에요|예요)/,
  /(너|당신)는\s?\S*(형|타입|유형)(이야|이다|입니다)/,
  /확실히\s?\S+(입니다|이에요|예요)/,
];

/** 단정적 성향 문구가 들어 있는지 검사 (UI 문구 테스트용) */
export function hasAssertiveLabel(text: string): boolean {
  return ASSERTIVE_PATTERNS.some((re) => re.test(text));
}
