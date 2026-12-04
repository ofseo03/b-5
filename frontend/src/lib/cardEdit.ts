import type { PersonaCard } from '../types';
import { josa } from './josa';
import { detectPersonalInfo, hasAssertiveLabel } from './safety';

/**
 * 페르소나 카드 직접 수정 규칙 (서버 backend/src/domain/cardEdit.ts와 같음 — 한쪽을 바꾸면 다른 쪽도 맞춘다).
 * 고정 형식(취미·성격·말투·가치관·하루 + 한 줄 소개)은 유지하고, 항목 수·길이·개인정보·단정 표현만 검사한다.
 */
export const CARD_LIMITS = {
  hobbies: { max: 5, itemMax: 20 },
  personality: { min: 1, max: 3, itemMax: 60 },
  values: { max: 3, itemMax: 20 },
  tone: { max: 80 },
  ideal: { max: 200 },
  intro: { max: 60 },
} as const;

/** 고칠 수 있는 카드: 5칸 + 한 줄 소개(= 상태 메시지) */
export type CardEdit = PersonaCard & { intro: string };

export type CardField = keyof CardEdit;

export interface CardEditError {
  field: CardField;
  code: 'too_many' | 'too_few' | 'too_long' | 'required' | 'personal_info' | 'assertive_label';
  message: string;
}

const LABEL: Record<CardField, string> = {
  hobbies: '취미',
  personality: '성격',
  tone: '말투',
  values: '소중히 여기는 것',
  ideal: '함께 보내고 싶은 하루',
  intro: '한 줄 소개',
};

const cleanList = (xs: string[]) => Array.from(new Set(xs.map((x) => x.trim()).filter(Boolean)));

/** 공백 정리·중복 제거한 카드 */
export function normalizeCard(input: CardEdit): CardEdit {
  return {
    hobbies: cleanList(input.hobbies),
    personality: cleanList(input.personality),
    values: cleanList(input.values),
    tone: input.tone.trim(),
    ideal: input.ideal.trim(),
    intro: input.intro.trim(),
  };
}

/** 첫 번째 문제를 돌려준다. 문제가 없으면 null */
export function validateCard(card: CardEdit): CardEditError | null {
  const lists = ['hobbies', 'personality', 'values'] as const;
  for (const field of lists) {
    const limit = CARD_LIMITS[field];
    const items = card[field];
    if ('min' in limit && items.length < limit.min) {
      return { field, code: 'too_few', message: `${josa(LABEL[field], '은', '는')} ${limit.min}개 이상 남겨 주세요.` };
    }
    if (items.length > limit.max) {
      return { field, code: 'too_many', message: `${josa(LABEL[field], '은', '는')} ${limit.max}개까지 적을 수 있어요.` };
    }
    if (items.some((x) => x.length > limit.itemMax)) {
      return { field, code: 'too_long', message: `${LABEL[field]} 항목은 ${limit.itemMax}자 이내로 적어 주세요.` };
    }
  }
  if (!card.tone) return { field: 'tone', code: 'required', message: '말투를 적어 주세요.' };
  for (const field of ['tone', 'ideal', 'intro'] as const) {
    if (card[field].length > CARD_LIMITS[field].max) {
      return { field, code: 'too_long', message: `${josa(LABEL[field], '은', '는')} ${CARD_LIMITS[field].max}자 이내로 적어 주세요.` };
    }
  }
  for (const field of Object.keys(LABEL) as CardField[]) {
    const value = card[field];
    const text = Array.isArray(value) ? value.join(' ') : value;
    const pii = detectPersonalInfo(text);
    if (pii.length) {
      return { field, code: 'personal_info', message: `${LABEL[field]}에 ${pii.join(', ')}(으)로 보이는 내용이 있어요. 지워 주세요.` };
    }
    if (hasAssertiveLabel(text)) {
      return {
        field,
        code: 'assertive_label',
        message: `"○○형입니다" 같은 단정 표현 대신 "이런 경향이 보여요"처럼 적어 주세요.`,
      };
    }
  }
  return null;
}
