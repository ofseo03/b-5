/**
 * 안전 관련 규칙 모음.
 * - 개인정보로 보이는 입력 감지
 * - 평가·상담성 질문 감지 (AI 페르소나는 상담사가 아님)
 * - 단정적 성향 문구 감지 (완화 표현만 사용)
 */

const PII_PATTERNS: { label: string; re: RegExp }[] = [
  { label: '전화번호', re: /(01[016789]|0\d{1,2})[-.\s]?\d{3,4}[-.\s]?\d{4}/ },
  { label: '이메일', re: /[\w.+-]+@[\w-]+\.[\w.-]+/ },
  { label: '주민등록번호', re: /\d{6}[-\s]?[1-4]\d{6}/ },
  { label: '계좌번호', re: /\d{2,6}-\d{2,6}-\d{2,8}/ },
  { label: 'SNS 아이디', re: /(카톡|카카오톡|인스타|instagram|insta|텔레그램|라인)\s*(아이디|id|ID)?\s*[:：]?\s*@?[A-Za-z0-9_.]{3,}/i },
  { label: '주소', re: /[가-힣]+(시|구|군)\s?[가-힣0-9]+(로|길|동)\s?\d+/ },
];

/** 개인정보로 보이는 항목의 종류를 돌려준다. 없으면 빈 배열 */
export function detectPersonalInfo(text: string): string[] {
  return PII_PATTERNS.filter((p) => p.re.test(text)).map((p) => p.label);
}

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

/** 정신건강 위기 신호 (상담 기관 안내가 필요한 경우) */
export function isCrisisSignal(text: string): boolean {
  return /(죽고\s?싶|자해|극단적)/.test(text);
}

export const ROLE_NOTICE =
  '토키는 서로를 소개하고 미리 대화해 보기 위해 AI가 만든 캐릭터예요. 연애·심리 상담사가 아니어서 잘될 확률이나 관계에 대한 평가는 드릴 수 없어요.';

export const CRISIS_NOTICE =
  '혼자 감당하기 어려운 마음이라면 전문가의 도움을 받아 보세요. 자살예방상담전화 109, 정신건강위기상담 1577-0199 (24시간)에서 이야기를 들어 줄 수 있어요.';

const ASSERTIVE_PATTERNS: RegExp[] = [
  /당신은\s?\S*\s?(형|타입|유형|스타일)(입니다|이에요|예요)/,
  /(너|당신)는\s?\S*(형|타입|유형)(이야|이다|입니다)/,
  /확실히\s?\S+(입니다|이에요|예요)/,
];

/** 단정적 성향 문구가 들어 있는지 검사 (UI 문구 테스트용) */
export function hasAssertiveLabel(text: string): boolean {
  return ASSERTIVE_PATTERNS.some((re) => re.test(text));
}

/** 오프라인 만남 안전 수칙 */
export const SAFETY_TIPS: string[] = [
  '충분히 대화하기 전에는 실명·연락처·주소·직장 같은 개인정보를 공유하지 마세요.',
  '첫 만남은 사람이 많은 공개된 장소에서, 밝은 시간대에 잡는 걸 권해요.',
  '만나기 전 일정과 장소를 믿을 수 있는 지인에게 미리 알려 두세요.',
  '이동과 귀가 방법은 스스로 정하고, 자리를 비운 사이의 음료는 다시 마시지 마세요.',
  '금전 요청·투자 권유·외부 링크 유도가 있으면 즉시 대화를 멈추세요.',
  '앱 밖에서의 만남에는 서비스가 관여할 수 없어요. 불편하면 언제든 방을 나가세요.',
];
