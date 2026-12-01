// 대화방에서 쓰는 바텀 시트들: 실제 대화로 전환(대화하기), 대화방 나가기
import { useEffect, useState } from "react";
import { Button } from "../../components/ui/Button";
import { Notice } from "../../components/ui/Display";
import { Checkbox, TextArea } from "../../components/ui/Field";
import { Sheet } from "../../components/ui/Sheet";
import type { RoomDetail } from "../../lib/types";

/** 실제 대화 메시지 최대 길이 (backend/src/service.ts MESSAGE_MAX) */
export const MESSAGE_MAX = 300;

// ---------------------------------------------------------------------------
// 대화하기: 같은 방에서 실제 대화로 전환
// ---------------------------------------------------------------------------
export function SwitchSheet({
  open,
  room,
  onClose,
  onSubmit,
}: {
  open: boolean;
  room: RoomDetail;
  onClose: () => void;
  /** 첫 메시지는 선택. 비어 있으면 전환만 한다 */
  onSubmit: (firstMessage: string) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const name = room.partner.nickname;

  // 시트를 열 때마다 공개 확인은 다시 받는다
  useEffect(() => {
    if (open) setAck(false);
  }, [open]);

  const submit = async () => {
    setBusy(true);
    try {
      await onSubmit(text.trim());
      setText("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={`실제 ${name}님과 대화할까요?`}
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            페르소나와 더 이야기할게요
          </Button>
          <Button variant="primary" loading={busy} disabled={!ack} onClick={submit}>
            실제 대화 시작
          </Button>
        </>
      }
    >
      <Notice tone="persona" icon="🤖">
        지금까지는 <strong>AI 페르소나</strong>와 대화했어요. 실제 {name}님은 페르소나와 다를 수 있어요. 새 방을 만들지 않고 <strong>이 채팅방</strong>에서 바로 실제 대화로 이어져요.
      </Notice>
      <TextArea label="첫 메시지 (선택)" value={text} onChange={setText} maxLength={MESSAGE_MAX} showCounter rows={3} placeholder={`${name}님에게 보낼 첫 메시지`} />
      <Checkbox checked={ack} onChange={setAck}>
        지금까지 AI 페르소나와 나눈 대화를 {name}님도 볼 수 있게 되는 것을 확인했어요.
      </Checkbox>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
// 대화방 나가기
// ---------------------------------------------------------------------------
export function LeaveSheet({ open, room, onClose, onLeave }: { open: boolean; room: RoomDetail; onClose: () => void; onLeave: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      await onLeave();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={room.status === "persona" ? "AI 페르소나와의 대화를 끝낼까요?" : "대화방을 나갈까요?"}
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            아니요
          </Button>
          <Button variant="danger" loading={busy} onClick={run}>
            나가기
          </Button>
        </>
      }
    >
      <p className="small muted">나간 대화방은 다시 열 수 없어요. {room.partner.nickname}님은 탐색에 다시 나올 수 있어요.</p>
    </Sheet>
  );
}
