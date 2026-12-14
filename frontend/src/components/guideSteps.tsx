import type { TourStep } from './GuideTour';

/**
 * 화면별 사용법 가이드 내용.
 * target 은 각 화면의 data-tour 값과 맞춘다. optional 단계는 그 요소가 지금 없으면 건너뛴다.
 */

/** 둘러보기: 가입 후 처음 들어올 때. 연습 카드로 네 방향 스와이프를 직접 따라 해 본다 */
export const EXPLORE_STEPS: TourStep[] = [
  {
    id: 'welcome',
    title: '똑똑 사용법을 알려 드릴게요',
    body: (
      <>
        <p>똑똑은 버튼 대신 카드를 <b>밀어서</b> 움직여요.</p>
      </>
    ),
    nextLabel: '시작하기',
  },
  {
    id: 'yes',
    title: '마음에 들면 오른쪽으로 → YES',
    body: (
      <p>
        상대의 <b>AI 토키</b>와 먼저 대화해 볼 수 있어요. 확인 창에서 &lsquo;조금 더 고민할게요&rsquo;를 누르면 그 프로필은 맨
        뒤로 가요.
      </p>
    ),
    practice: 'right',
  },
  {
    id: 'no',
    title: '아니면 왼쪽으로 ← NO',
    body: <p>넘긴 프로필은 프로필을 다 본 뒤 &lsquo;넘긴 프로필 다시 보기&rsquo;로 다시 볼 수 있어요.</p>,
    practice: 'left',
  },
  {
    id: 'chats',
    title: '아래로 밀면 대화방',
    body: <p>AI 토키·실제 상대와 나눈 대화가 모여 있어요. 대화방에서 위로 밀면 둘러보기로 돌아와요.</p>,
    practice: 'down',
  },
  {
    id: 'me',
    title: '위로 밀면 내 카드',
    body: <p>화면 테마, 사용법 다시 보기가 있어요. 내 카드에서 아래로 밀면 돌아와요.</p>,
    practice: 'up',
  },
  {
    id: 'report',
    title: '신고·차단',
    body: <p>불편한 프로필은 카드 아래쪽 이 버튼으로 신고하거나 차단할 수 있어요.</p>,
    target: 'explore-report',
    optional: true,
  },
  {
    id: 'daily',
    title: '오늘 남은 프로필',
    body: <p>하루에 볼 수 있는 프로필 수예요. 다 보면 내일 새 프로필이 와요.</p>,
    target: 'explore-daily',
    optional: true,
  },
  {
    id: 'help',
    title: '다시 설명 보기',
    body: <p>헷갈리면 이 버튼을 눌러 이 화면 설명을 다시 볼 수 있어요. 대화방·내 카드 화면에도 같은 ? 버튼이 있어요.</p>,
    target: 'explore-help',
    optional: true,
  },
  {
    id: 'done',
    title: '준비 끝!',
    body: (
      <p>
        처음 들어가는 화면마다 어디에 무슨 버튼이 있는지 한 번씩 더 알려 드릴게요. 이제 진짜 프로필을 둘러봐요.
      </p>
    ),
    nextLabel: '둘러보기 시작',
  },
];

/** 대화방 목록 */
export const CHATS_STEPS: TourStep[] = [
  {
    id: 'list',
    title: '대화방 목록',
    body: (
      <p>
        Yes를 누른 상대와의 대화방이 여기 모여요. 이름 옆에 점이 있으면 읽지 않은 메시지가 있다는 뜻이에요. &lsquo;실제 대화를 요청했어요&rsquo;라고 보이면 상대가
        실제 대화를 요청한 방이에요.
      </p>
    ),
    target: 'chats-list',
    optional: true,
  },
  {
    id: 'help',
    title: '다시 설명 보기',
    body: <p>이 화면 설명을 다시 보고 싶으면 눌러요.</p>,
    target: 'chats-help',
    optional: true,
  },
  {
    id: 'close',
    title: '✕ 둘러보기로 돌아가기',
    body: <p>맨 아래 ✕를 누르거나 화면을 위로 밀면 프로필 둘러보기로 돌아가요.</p>,
    target: 'chats-close',
    gesture: 'up',
  },
];

/** AI 토키 대화방 (내가 Yes를 누른 쪽) */
export const CHAT_PERSONA_STEPS: TourStep[] = [
  {
    id: 'badge',
    title: 'AI 토키 배지',
    body: (
      <p>
        지금 대화하는 건 상대가 아니라 상대의 <b>AI 토키</b>예요. 실제 상대와 다를 수 있어요. &lsquo;대화하기&rsquo;를 누르기
        전까지 이 대화는 상대에게 보이지 않아요. 내가 쓴 말에서 드러난 내 이야기는 내 토키가 배워요.
      </p>
    ),
    target: 'chat-badge',
    optional: true,
  },
  {
    id: 'composer',
    title: '말 걸기',
    body: <p>여기에 쓰고 &lsquo;전송&rsquo;을 눌러요. AI 토키와는 최대 8번 이야기할 수 있어요.</p>,
    target: 'chat-composer',
    optional: true,
  },
  {
    id: 'talk',
    title: '대화하기',
    body: (
      <p>
        마음이 맞으면 눌러서 실제 대화를 요청해요. 상대가 지금까지의 대화를 읽어 보고 <b>수락해야만</b> 실제 대화로
        넘어가요. 수락하면 <b>이 채팅방</b>에서 실제 상대와 대화가 이어지고, 그전까지는 AI 토키와 계속 이야기할 수 있어요.
        요청을 받은 상대도 정하기 전에 내 AI 토키와 이야기해 볼 수 있어요.
      </p>
    ),
    target: 'chat-talk',
    optional: true,
  },
  {
    id: 'menu',
    title: '⋯ 메뉴',
    body: <p>방 나가기, 차단하기, 신고하기는 여기에 있어요.</p>,
    target: 'chat-menu',
    optional: true,
  },
  {
    id: 'help',
    title: '다시 설명 보기',
    body: <p>이 대화방 설명을 다시 보고 싶으면 눌러요.</p>,
    target: 'chat-help',
    optional: true,
  },
  {
    id: 'close',
    title: '✕ 닫기',
    body: <p>대화방을 닫고 원래 화면인 프로필 둘러보기로 바로 돌아가요.</p>,
    target: 'chat-close',
    optional: true,
  },
  {
    id: 'back',
    title: '← 뒤로',
    body: <p>대화방 목록으로 돌아가요. 대화는 그대로 남아 있어요.</p>,
    target: 'chat-back',
    optional: true,
  },
];

/**
 * 실제 대화 요청을 받은 대화방. 화면이 둘이다: 대화를 읽어 보는 화면(밀기·버튼 세 개)과,
 * 'AI 토키와 대화하기'로 넘어간 화면(요청한 사람의 토키와 대화). 그 화면에 없는 단계는 건너뛴다 (optional)
 */
export const CHAT_REQUEST_STEPS: TourStep[] = [
  {
    id: 'card',
    title: '실제 대화 요청을 받았어요',
    body: (
      <p>
        상대가 내 <b>AI 토키</b>와 나눈 대화예요. 읽어 보고 <b>오른쪽으로 밀면 수락</b>, <b>왼쪽으로 밀면 거절</b>이에요.
        둘러보기의 Yes/No와 같은 방향이에요.
      </p>
    ),
    target: 'request-card',
    gesture: 'right',
    optional: true,
  },
  {
    id: 'toki',
    title: '상대의 AI 토키와 먼저 이야기해 봐요',
    body: (
      <p>
        정하기 전에 &lsquo;AI 토키와 대화하기&rsquo;를 누르면 요청한 상대의 <b>AI 토키</b>와 이야기해 볼 수 있어요. 최대 8번, 한
        번에 100자까지예요. 이 대화는 수락하기 전까지 상대에게 보이지 않아요. AI 토키는 실제 상대와 다를 수 있고, 내가 쓴
        말에서 드러난 내 이야기는 내 토키가 배워요.
      </p>
    ),
    target: 'request-toki',
    optional: true,
  },
  {
    id: 'toki-chat',
    title: '상대의 AI 토키에게 말 걸기',
    body: (
      <p>
        요청한 상대의 <b>AI 토키</b>에게 말을 걸어 보세요. 최대 8번, 한 번에 100자까지예요. 이 대화는 수락하기 전까지
        상대에게 보이지 않아요. AI 토키는 실제 상대와 다를 수 있고, 내가 쓴 말에서 드러난 내 이야기는 내 토키가 배워요.
      </p>
    ),
    target: 'chat-composer',
    optional: true,
  },
  {
    id: 'buttons',
    title: '거절하거나 실제 대화로',
    body: (
      <p>
        &lsquo;거절&rsquo;을 누르면 이 방이 닫혀요. 그 옆 초록 버튼 &lsquo;실제 상대와 대화하기&rsquo;(테스트용 가상 프로필이면
        &lsquo;가상 프로필과 대화하기&rsquo;)를 누르면 수락해서 <b>이 채팅방</b>에서 대화가 시작돼요. AI 토키와 이야기하지 않고
        바로 눌러도 돼요.
      </p>
    ),
    target: 'request-bar',
    optional: true,
  },
  {
    id: 'help',
    title: '다시 설명 보기',
    body: <p>이 대화방 설명을 다시 보고 싶으면 눌러요.</p>,
    target: 'chat-help',
    optional: true,
  },
  {
    id: 'close',
    title: '✕ 닫기',
    body: <p>대화방을 닫고 원래 화면인 프로필 둘러보기로 바로 돌아가요.</p>,
    target: 'chat-close',
    optional: true,
  },
];

/** 실제 상대와 대화하는 방 */
export const CHAT_REAL_STEPS: TourStep[] = [
  {
    id: 'composer',
    title: '실제 상대와 대화 중이에요',
    body: <p>이제부터는 AI 토키가 아니라 실제 상대에게 메시지가 가요. 여기에 쓰고 &lsquo;전송&rsquo;을 눌러요.</p>,
    target: 'chat-composer',
    optional: true,
  },
  {
    id: 'menu',
    title: '⋯ 메뉴',
    body: <p>방 나가기, 차단하기, 신고하기는 여기에 있어요.</p>,
    target: 'chat-menu',
    optional: true,
  },
  {
    id: 'help',
    title: '다시 설명 보기',
    body: <p>이 대화방 설명을 다시 보고 싶으면 눌러요.</p>,
    target: 'chat-help',
    optional: true,
  },
  {
    id: 'close',
    title: '✕ 닫기',
    body: <p>대화방을 닫고 원래 화면인 프로필 둘러보기로 바로 돌아가요.</p>,
    target: 'chat-close',
    optional: true,
  },
  {
    id: 'back',
    title: '← 뒤로',
    body: <p>대화방 목록으로 돌아가요. 대화는 그대로 남아 있어요.</p>,
    target: 'chat-back',
    optional: true,
  },
];

/** 내 카드(마이) */
export const ME_STEPS: TourStep[] = [
  {
    id: 'theme',
    title: '화면 테마',
    body: <p>기기 설정·라이트·다크 중에서 골라요.</p>,
    target: 'me-theme',
    optional: true,
  },
  {
    id: 'replay',
    title: '사용법 다시 보기',
    body: <p>모든 화면의 가이드를 처음부터 다시 봐요. 누르면 둘러보기에서 연습 카드부터 다시 시작해요.</p>,
    target: 'me-guide',
    optional: true,
  },
  {
    id: 'logout',
    title: '로그아웃',
    body: <p>이 기기에서만 나가요. 계정과 토키, 대화방은 그대로 있어서 같은 닉네임과 비밀번호로 다시 들어올 수 있어요.</p>,
    target: 'me-logout',
    optional: true,
  },
  {
    id: 'help',
    title: '다시 설명 보기',
    body: <p>이 화면 설명만 다시 보고 싶으면 위쪽 ? 버튼을 눌러요.</p>,
    target: 'me-help',
    optional: true,
  },
  {
    id: 'close',
    title: '돌아가기',
    body: <p>✕를 누르거나 화면을 아래로 밀면 프로필 둘러보기로 돌아가요.</p>,
    target: 'me-close',
    optional: true,
    gesture: 'down',
  },
];
