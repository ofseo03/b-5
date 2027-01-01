import { describe, expect, it } from 'vitest';
import { decidePartnerStudyGroup, dueSurveyPhases, isSurveyEligible } from '@/bfive/lib/survey';
import { buildRoomView, canSeeMessageRow, tokiThreadOfRow, toMessageDto, type MessageRow, type RoomRow } from '@/server/bfive/helpers';
import { planMessageRings } from '@/server/bfive/realtime';
import { buildPersonaSystemPrompt } from '@/server/bfive/ai';
import type { MockProfile } from '@/bfive/types';
const room: RoomRow = { id:'r', initiator_id:'a', partner_id:'b', mode:'persona', persona_turns:2, partner_persona_turns:1, study_group:'B', partner_study_group:'B', real_requested_at:'2026-12-14T00:00:00Z', real_started_at:null, closed_at:null, closed_by:null, created_at:'2026-12-14T00:00:00Z' };
const message = (over: Partial<MessageRow>): MessageRow => ({ id:1, room_id:'r', sender_type:'user', sender_user_id:'b', persona_user_id:null, phase:'persona', kind:null, audience_id:null, body:'비공개 대화', created_at:room.created_at, ...over });
const profile = { id:'a', nickname:'상대', animal:null, intro:'소개' };
const status = { eligible:true, recorded:[], role:'partner' as const, room:{ mode:'persona' as const, group:null, requested:true }, realMessageCount:0, myRealMessageCount:0 };
describe('main #44 두 토키 대화 공개 규칙',()=>{
 it('수락 전 요청받은 사람의 메시지와 상대 토키 답은 본인만 읽고 알림을 받는다',()=>{
  const rows=[message({}),message({id:2,sender_type:'persona',sender_user_id:null,persona_user_id:'a'})];
  for(const row of rows){expect(tokiThreadOfRow(room,row)).toBe('partner');expect(canSeeMessageRow(room,row,'a')).toBe(false);expect(canSeeMessageRow(room,row,'b')).toBe(true);expect(canSeeMessageRow(room,row,'outsider')).toBe(false);}
  expect(planMessageRings(room,rows)).toEqual([{userId:'b',type:'message',roomId:'r',ids:['1','2']}]);
 });
 it('수락 후 두 대화는 공개되지만 audience 안내는 계속 본인에게만 보인다',()=>{
  const real={...room,mode:'real'};
  expect(canSeeMessageRow(real,message({}),'a')).toBe(true);
  expect(canSeeMessageRow(real,message({sender_type:'system',audience_id:'b'}),'a')).toBe(false);
  expect(canSeeMessageRow(real,message({sender_type:'system',audience_id:'b'}),'b')).toBe(true);
 });
 it('요청 전 상대는 요청한 사람의 대화도 볼 수 없다',()=>{
  const before={...room,real_requested_at:null};
  const row=message({sender_user_id:'a'});
  expect(canSeeMessageRow(before,row,'b')).toBe(false);
  expect(canSeeMessageRow(room,row,'b')).toBe(true);
 });
 it('수락 전 요청한 사람에게 상대의 별도 대화 횟수를 노출하지 않는다',()=>{
  expect(buildRoomView(room,'a',profile).partnerPersonaTurns).toBe(0);
  expect(buildRoomView(room,'b',profile).partnerPersonaTurns).toBe(1);
  expect(buildRoomView({...room,mode:'real'},'a',profile).partnerPersonaTurns).toBe(1);
 });
 it('토키 주인을 보는 사람 기준으로 구분한다',()=>{
  const row=message({sender_type:'persona',sender_user_id:null,persona_user_id:'a'});
  expect(toMessageDto(row,'a').personaOf).toBe('me');
  expect(toMessageDto(row,'b').personaOf).toBe('partner');
 });
});
describe('main #44 요청받은 사람 설문',()=>{
 it('토키 대화 1회면 B, 대화 없이 수락하면 A, 결정 전·과거 방은 null',()=>{
  expect(decidePartnerStudyGroup({partnerStudyGroup:null,partnerPersonaTurns:1},false)).toBe('B');
  expect(decidePartnerStudyGroup({partnerStudyGroup:null,partnerPersonaTurns:0},true)).toBe('A');
  expect(decidePartnerStudyGroup({partnerStudyGroup:null,partnerPersonaTurns:0},false)).toBeNull();
  expect(decidePartnerStudyGroup({partnerStudyGroup:'A',partnerPersonaTurns:2},false)).toBe('A');
 });
 it('받은 요청의 사전은 요청 후 수락 전에만 나온다',()=>{
  expect(dueSurveyPhases(status)).toEqual(['pre']);
  expect(dueSurveyPhases({...status,room:{...status.room,requested:false}})).toEqual([]);
  expect(dueSurveyPhases({...status,room:{...status.room,mode:'real'}})).toEqual([]);
 });
 it('역할별 처음 3개이며 순번 없는 요청과 가상 계정·가상 요청자는 제외한다',()=>{
  expect(isSurveyEligible({isMock:false,initiatorIsMock:false,matchIndex:2})).toBe(true);
  expect(isSurveyEligible({isMock:false,initiatorIsMock:false,matchIndex:3})).toBe(false);
  expect(isSurveyEligible({isMock:false,initiatorIsMock:false,matchIndex:null})).toBe(false);
  expect(isSurveyEligible({isMock:true,initiatorIsMock:false,matchIndex:0})).toBe(false);
  expect(isSurveyEligible({isMock:false,initiatorIsMock:true,matchIndex:0})).toBe(false);
 });
 it('사후는 응답자 메시지 3개, 후속은 본인 B·합계 10개부터다',()=>{
  const real={...status,room:{mode:'real' as const,group:'B' as const,requested:true},realMessageCount:10};
  expect(dueSurveyPhases({...real,myRealMessageCount:2})).toEqual(['followup']);
  expect(dueSurveyPhases({...real,myRealMessageCount:3})).toEqual(['post','followup']);
  expect(dueSurveyPhases({...real,myRealMessageCount:3,room:{...real.room,group:'A'}})).toEqual(['post']);
 });
 it('기능 이전 수락된 방의 미정 그룹에는 사후·후속을 받지 않는다',()=>{
  expect(dueSurveyPhases({...status,room:{mode:'real',group:null,requested:true},realMessageCount:20,myRealMessageCount:10})).toEqual([]);
 });
});
describe('main #44 토키의 역할',()=>{
 it('받은 사람과 말하는 토키는 먼저 요청한 주인의 역할을 알고 수락을 압박하지 않는다',()=>{
  const p:MockProfile={...profile,opener:'안녕',persona:{hobbies:['산책'],personality:['차분함'],tone:'존댓말',values:[],ideal:''}};
  expect(buildPersonaSystemPrompt(p,true)).toContain('먼저 상대에게 관심을 보내 실제 대화를 요청');
  expect(buildPersonaSystemPrompt(p,true)).toContain('수락해 달라고 조르거나 부담을 주지 않습니다');
  expect(buildPersonaSystemPrompt(p,false)).toContain('본인이 이 대화를 읽어 보고 받을지 정합니다');
 });
});
