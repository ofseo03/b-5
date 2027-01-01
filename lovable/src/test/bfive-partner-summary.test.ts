import { afterEach, describe, expect, it, vi } from 'vitest';
const fixtures=vi.hoisted(()=>({queries:[] as {table:string;method:string;args:unknown[]}[]}));
vi.mock('@/server/bfive/helpers',()=>({
 requireUser:async()=>({id:'a'}),
 getDb:async()=>({from:(table:string)=>{
  const q:Record<string,unknown>={};
  for(const method of ['select','order','eq','not','or','gte'])q[method]=(...args:unknown[])=>{fixtures.queries.push({table,method,args});return q;};
  q['then']=(resolve:(value:unknown)=>unknown)=>Promise.resolve({data:table==='survey_responses'?[
   {user_id:'a',match_id:'r',phase:'post',q1:1,q2:5,q3:5,q4:null,skipped:false,created_at:'2026-12-14T00:00:00Z',chat_rooms:{initiator_id:'a',partner_id:'b',study_group:'A',partner_study_group:'B'}},
   {user_id:'b',match_id:'r',phase:'post',q1:3,q2:2,q3:4,q4:null,skipped:false,created_at:'2026-12-14T00:00:00Z',chat_rooms:{initiator_id:'a',partner_id:'b',study_group:'A',partner_study_group:'B'}},
  ]:[{match_id:'r',group:'A',partner_group:'B',mode:'real',real_message_count:10,persona_turns:0,partner_persona_turns:2,created_at:'2026-12-01T00:00:00Z',real_requested_at:'2026-12-14T00:00:00Z'}]}).then(resolve);
  return q;
 }}),
}));
import {surveySummary} from '@/server/bfive/survey';
afterEach(()=>{vi.unstubAllEnvs();fixtures.queries.length=0;});
describe('요청한 사람과 요청받은 사람 집계 분리',()=>{
 it('받은 사람은 본인 그룹·대화 횟수·요청 시각을 사용하고 요청자 응답과 섞지 않는다',async()=>{
  vi.stubEnv('ADMIN_PASSWORD','summary-test-password');
  const summary=await surveySummary('token','30d','summary-test-password','partner');
  expect(summary.choice).toEqual({A:0,B:1,undecided:0});
  expect(summary.postByGroup.B.q2).toEqual({mean:2,n:1});
  expect(summary.postByGroup.A.q2.n).toBe(0);
  expect(summary.turnsEffect.buckets[2]?.q2).toEqual({mean:2,n:1});
  expect(fixtures.queries.some(q=>q.table==='match_message_counts'&&q.method==='gte'&&q.args[0]==='real_requested_at')).toBe(true);
  expect(fixtures.queries.some(q=>q.method==='or'&&q.args[0]==='partner_group.not.is.null,mode.eq.persona')).toBe(true);
 });
 it('요청한 사람 집계에는 받은 사람 응답을 포함하지 않는다',async()=>{
  vi.stubEnv('ADMIN_PASSWORD','summary-test-password');
  const summary=await surveySummary('token','all','summary-test-password','initiator');
  expect(summary.choice).toEqual({A:1,B:0,undecided:0});
  expect(summary.postByGroup.A.q2).toEqual({mean:5,n:1});
  expect(summary.postByGroup.B.q2.n).toBe(0);
 });
});
