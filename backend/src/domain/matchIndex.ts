import { ANALYZERS, cardLabels, cardText, gramCounts, idfValue } from './matching.js';
import type { PersonaCard } from './types.js';

/**
 * 추천용 카드 색인. keywordMatch(me, other, buildIdf(모든 카드))와 같은 점수를 빠르게 낸다.
 *
 * 추천할 때마다 모든 카드의 글자 조각을 다시 만들고 IDF를 새로 세면 사용자 수에 비례해 느려진다
 * (가짜 카드 1만 장에서 요청 한 번에 약 6.7초). 그래서
 * - 카드마다 글자 조각(TF)은 저장할 때 한 번만 만들어 숫자 배열로 둔다
 * - 조각이 몇 장의 카드에 나오는지(df)는 카드를 넣고 뺄 때 고친다
 * - 추천할 때는 바뀐 df로 IDF만 다시 계산하고, 숫자 배열을 훑어 코사인 유사도를 낸다
 * IDF는 늘 지금 색인에 있는 모든 카드 기준이라 새로 가입한 사람도 바로 반영된다.
 *
 * 메모리: 카드 한 장에 약 4~5KB (글자 조각 수 × 6바이트). 지운 카드의 조각 이름은 남는다.
 */

interface Entry {
  card: PersonaCard;
  text: string;
  labels: string[];
  /** 저장소가 쓰는 버전 (예: personas.updated_at). 바뀌었는지 비교할 때만 쓴다 */
  version?: number;
  /** analyzer마다 글자 조각 번호 */
  ids: Int32Array[];
  /** analyzer마다 같은 자리 조각의 등장 횟수 */
  tf: Uint16Array[];
}

export interface IndexedScore {
  key: string;
  score: number;
  /** 공통 라벨 수 (정렬할 때 동점 처리용) */
  commonCount: number;
}

export class MatchIndex {
  private entries = new Map<string, Entry>();
  private gramIds = ANALYZERS.map(() => new Map<string, number>());
  private df: number[][] = ANALYZERS.map(() => []);
  /** 캐시된 IDF. 카드가 바뀌면 비운다 */
  private idfCache: Float64Array[] | null = null;
  /** 내 벡터를 펼쳐 둘 작업용 배열 (조각 번호 → 가중치). 쓰고 나면 0으로 되돌린다 */
  private scratch: Float64Array[] = ANALYZERS.map(() => new Float64Array(0));

  get size(): number {
    return this.entries.size;
  }

  keys(): IterableIterator<string> {
    return this.entries.keys();
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  versionOf(key: string): number | undefined {
    return this.entries.get(key)?.version;
  }

  /** 카드를 넣거나 바꾼다. 내용이 같으면 조각을 다시 만들지 않는다 */
  upsert(key: string, card: PersonaCard, version?: number): void {
    const text = cardText(card);
    const prev = this.entries.get(key);
    if (prev && prev.text === text) {
      prev.card = card;
      prev.labels = cardLabels(card);
      prev.version = version;
      return;
    }
    if (prev) this.unlink(prev);

    const ids: Int32Array[] = [];
    const tf: Uint16Array[] = [];
    gramCounts(text).forEach((counts, k) => {
      const idArr = new Int32Array(counts.size);
      const tfArr = new Uint16Array(counts.size);
      let j = 0;
      for (const [gram, count] of counts) {
        let id = this.gramIds[k].get(gram);
        if (id === undefined) {
          id = this.df[k].length;
          this.gramIds[k].set(gram, id);
          this.df[k].push(0);
        }
        this.df[k][id]++;
        idArr[j] = id;
        tfArr[j] = Math.min(count, 0xffff);
        j++;
      }
      ids.push(idArr);
      tf.push(tfArr);
    });
    this.entries.set(key, { card, text, labels: cardLabels(card), version, ids, tf });
    this.idfCache = null;
  }

  remove(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.unlink(entry);
    this.entries.delete(key);
  }

  private unlink(entry: Entry): void {
    entry.ids.forEach((idArr, k) => {
      for (const id of idArr) this.df[k][id]--;
    });
    this.idfCache = null;
  }

  private idf(): Float64Array[] {
    if (this.idfCache) return this.idfCache;
    const n = this.entries.size;
    this.idfCache = this.df.map((dfk) => {
      const out = new Float64Array(dfk.length);
      for (let i = 0; i < dfk.length; i++) out[i] = idfValue(n, dfk[i]);
      return out;
    });
    return this.idfCache;
  }

  /**
   * me와 후보들의 일치도. 색인에 없는 후보 key는 건너뛴다.
   * me는 색인에 없어도 된다 (색인에 없는 조각은 df=1로 본다: keywordMatch와 같음).
   */
  score(me: PersonaCard, keys: Iterable<string>): IndexedScore[] {
    const idf = this.idf();
    const n = this.entries.size;
    const myLabels = new Set(cardLabels(me));

    // 내 TF-IDF 벡터를 조각 번호 자리에 펼친다
    const touched: number[][] = ANALYZERS.map(() => []);
    const myNorm = gramCounts(cardText(me)).map((counts, k) => {
      if (this.scratch[k].length < this.df[k].length) this.scratch[k] = new Float64Array(this.df[k].length * 2);
      const mine = this.scratch[k];
      let norm = 0;
      for (const [gram, count] of counts) {
        const id = this.gramIds[k].get(gram);
        const w = count * (id === undefined ? idfValue(n, 0) : idf[k][id]);
        if (w <= 0) continue;
        norm += w * w;
        if (id !== undefined) {
          mine[id] = w;
          touched[k].push(id);
        }
      }
      return norm;
    });

    const out: IndexedScore[] = [];
    try {
      for (const key of keys) {
        const entry = this.entries.get(key);
        if (!entry) continue;
        let sum = 0;
        for (let k = 0; k < ANALYZERS.length; k++) {
          const ids = entry.ids[k];
          const tf = entry.tf[k];
          const idfK = idf[k];
          const mine = this.scratch[k];
          let dot = 0;
          let norm = 0;
          for (let j = 0; j < ids.length; j++) {
            const id = ids[j];
            const w = tf[j] * idfK[id];
            norm += w * w;
            dot += w * mine[id];
          }
          if (norm && myNorm[k]) sum += dot / (Math.sqrt(myNorm[k]) * Math.sqrt(norm));
        }
        let commonCount = 0;
        for (const l of entry.labels) if (myLabels.has(l)) commonCount++;
        out.push({ key, score: Math.round((sum / ANALYZERS.length) * 100), commonCount });
      }
    } finally {
      touched.forEach((ids, k) => {
        for (const id of ids) this.scratch[k][id] = 0;
      });
    }
    return out;
  }

  /**
   * 추천 순서: 일치도 높은 순 → 공통 라벨 많은 순 → 먼저 가입한 순으로 상위 limit개.
   * 공통점·차이점 목록은 돌려줄 limit개만 만든다.
   */
  rank<C extends { key: string; createdAt: Date }>(
    me: PersonaCard,
    candidates: C[],
    limit: number,
  ): (C & { score: number; common: string[]; different: string[] })[] {
    const byKey = new Map(candidates.map((c) => [c.key, c]));
    return this.score(me, byKey.keys())
      .map((s) => ({ ...s, candidate: byKey.get(s.key)! }))
      .sort(
        (a, b) =>
          b.score - a.score || b.commonCount - a.commonCount || +a.candidate.createdAt - +b.candidate.createdAt,
      )
      .slice(0, limit)
      .map((s) => ({ ...s.candidate, score: s.score, ...this.labels(me, s.key) }));
  }

  /** 공통점·차이점: 상대 라벨 중 나와 겹치는 것, 아닌 것 (keywordMatch와 같음) */
  labels(me: PersonaCard, key: string): { common: string[]; different: string[] } {
    const mine = new Set(cardLabels(me));
    const theirs = this.entries.get(key)?.labels ?? [];
    return { common: theirs.filter((l) => mine.has(l)), different: theirs.filter((l) => !mine.has(l)) };
  }
}
