import { createServerFn } from "@tanstack/react-start";
import type { ReportReason } from "../data/reportReasons";
import type { AnimalId, Answer, Gender } from "../types";

type FnResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: { status: number; code: string; message: string } };

async function run<T>(fn: () => Promise<T>): Promise<FnResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (err) {
    if (
      err &&
      typeof err === "object" &&
      "status" in err &&
      "code" in err &&
      typeof (err as { status: unknown }).status === "number" &&
      typeof (err as { code: unknown }).code === "string"
    ) {
      const e = err as { status: number; code: string; message?: string };
      return {
        ok: false,
        error: { status: e.status, code: e.code, message: e.message ?? "요청을 처리하지 못했어요." },
      };
    }
    console.error("[bfive]", err);
    return {
      ok: false,
      error: { status: 500, code: "internal", message: "잠시 후 다시 시도해 주세요." },
    };
  }
}

export const bfiveSignUpFn = createServerFn({ method: "POST" })
  .inputValidator((input: { nickname: string; photo: string; password: string; gender: Gender; age: number }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      return svc.signUp(data.nickname, data.photo, data.password, data.gender, data.age);
    }),
  );

export const bfiveLoginFn = createServerFn({ method: "POST" })
  .inputValidator((input: { nickname: string; password: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      return svc.login(data.nickname, data.password);
    }),
  );

export const bfiveGetMeFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      return svc.getMe(data.token);
    }),
  );

export const bfiveSetAgeFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string; age: number }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      return svc.setAge(data.token, data.age);
    }),
  );

export const bfiveChangePasswordFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string; currentPassword: string; newPassword: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      return svc.changePassword(data.token, data.currentPassword, data.newPassword);
    }),
  );

export const bfiveGetRefineFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      return svc.getRefine(data.token);
    }),
  );

export const bfiveNextRefineQuestionFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      return svc.nextRefineQuestion(data.token);
    }),
  );

export const bfiveAnswerRefineFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string; text: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      return svc.answerRefine(data.token, data.text);
    }),
  );

export const bfiveSetOpenerFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string; text: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      await svc.setOpener(data.token, data.text);
      return true;
    }),
  );

export const bfiveGetIntroFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      return svc.getIntro(data.token);
    }),
  );

export const bfiveSuggestIntrosFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      return svc.suggestIntros(data.token);
    }),
  );

export const bfiveSetIntroFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string; text: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      return (await svc.setIntro(data.token, String(data.text ?? ""))).intro;
    }),
  );

export const bfiveDeleteMeFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      await svc.deleteMe(data.token);
      return true;
    }),
  );

export const bfiveGetOnboardingFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      return svc.getOnboarding(data.token);
    }),
  );

export const bfiveAnswerOnboardingFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string; answer: Answer }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      return svc.answerOnboarding(data.token, data.answer);
    }),
  );

export const bfiveRecommendationsFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      return svc.recommendations(data.token);
    }),
  );

export const bfiveSwipeFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string; targetId: string; liked: boolean }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      return svc.swipeOpen(data.token, data.targetId, data.liked);
    }),
  );

export const bfiveDeferProfileFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string; targetId: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      return svc.deferProfile(data.token, data.targetId);
    }),
  );

export const bfiveResetPassedFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      await svc.resetPassed(data.token);
      return true;
    }),
  );

export const bfiveListRoomsFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      return svc.listRooms(data.token);
    }),
  );

export const bfiveGetRoomFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string; roomId: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      return svc.getRoom(data.token, data.roomId);
    }),
  );

export const bfiveSendMessageFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string; roomId: string; text: string; phase?: "persona" | "real" }) => {
    if (input.phase !== undefined && input.phase !== "persona" && input.phase !== "real") throw new Error("invalid phase");
    return input;
  })
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      return svc.sendMessage(data.token, data.roomId, data.text, data.phase);
    }),
  );

export const bfiveSwitchToRealFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string; roomId: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      return svc.switchToReal(data.token, data.roomId);
    }),
  );

export const bfiveAcceptRealFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string; roomId: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      return svc.acceptReal(data.token, data.roomId);
    }),
  );

export const bfiveDeclineRealFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string; roomId: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      await svc.declineReal(data.token, data.roomId);
      return true;
    }),
  );

export const bfiveBlockFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string; targetId: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      await svc.blockUser(data.token, data.targetId);
      return true;
    }),
  );

export const bfiveUnblockFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string; targetId: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      await svc.unblockUser(data.token, data.targetId);
      return true;
    }),
  );

export const bfiveListBlocksFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      return svc.listBlocks(data.token);
    }),
  );

export const bfiveReportFn = createServerFn({ method: "POST" })
  .inputValidator(
    (input: { token: string; targetId: string; roomId?: string; reason: ReportReason; detail?: string }) => input,
  )
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      await svc.reportUser(data.token, {
        targetId: data.targetId,
        ...(data.roomId ? { roomId: data.roomId } : {}),
        reason: data.reason,
        ...(data.detail !== undefined ? { detail: data.detail } : {}),
      });
      return true;
    }),
  );

export const bfiveLeaveRoomFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string; roomId: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      await svc.leaveRoom(data.token, data.roomId);
      return true;
    }),
  );
// ---------------------------------------------------------------- 설문 (불확실성 감소 이론, A/B 실험)
const SURVEY_PHASES = ["pre", "post", "followup"] as const;
const SURVEY_RANGES = ["7d", "30d", "all"] as const;

function score(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 5) throw new Error("invalid score");
  return v;
}

export const bfiveGetSurveyFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string; roomId: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/survey");
      return svc.surveyStatus(data.token, data.roomId);
    }),
  );

export const bfiveSubmitSurveyFn = createServerFn({ method: "POST" })
  .inputValidator(
    (input: {
      token: string;
      roomId: string;
      answer: { phase: string; skipped?: boolean; q1?: number | null; q2?: number | null; q3?: number | null; q4?: number | null };
    }) => {
      const a = input.answer;
      if (!SURVEY_PHASES.includes(a.phase as (typeof SURVEY_PHASES)[number])) throw new Error("invalid phase");
      return {
        token: input.token,
        roomId: input.roomId,
        answer: {
          phase: a.phase as (typeof SURVEY_PHASES)[number],
          skipped: Boolean(a.skipped),
          q1: score(a.q1),
          q2: score(a.q2),
          q3: score(a.q3),
          q4: score(a.q4),
        },
      };
    },
  )
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/survey");
      return svc.submitSurvey(data.token, data.roomId, data.answer);
    }),
  );

/** 관리자 모드: 설문 결과 집계 (로그인 + ADMIN_PASSWORD). ADMIN_PASSWORD가 없으면 404 */
export const bfiveSurveySummaryFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string; range?: string; adminPassword?: string; role?: string }) => ({
    token: input.token,
    range: (SURVEY_RANGES.includes(input.range as (typeof SURVEY_RANGES)[number]) ? input.range : "all") as (typeof SURVEY_RANGES)[number],
    adminPassword: String(input.adminPassword ?? ""),
    role: input.role === "partner" ? "partner" as const : "initiator" as const,
  }))
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/survey");
      return svc.surveySummary(data.token, data.range, data.adminPassword, data.role);
    }),
  );

/** 관리자 신고 내역 (로그인 + ADMIN_PASSWORD, 최신순 50건) */
export const bfiveAdminReportsFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string; adminPassword?: string; cursor?: { createdAt: string; id: string } | null }) => ({
    token: input.token,
    adminPassword: String(input.adminPassword ?? ""),
    cursor: input.cursor ?? null,
  }))
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/adminRecords");
      return svc.adminReports(data.token, data.adminPassword, data.cursor);
    }),
  );

/** 관리자 자동 감지 기록 (로그인 + ADMIN_PASSWORD, 감지된 메시지 원문만 포함) */
export const bfiveAdminModerationFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string; adminPassword?: string; cursor?: { createdAt: string; id: string } | null }) => ({
    token: input.token,
    adminPassword: String(input.adminPassword ?? ""),
    cursor: input.cursor ?? null,
  }))
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/adminRecords");
      return svc.adminModeration(data.token, data.adminPassword, data.cursor);
    }),
  );

/** 실시간 알림 채널 이름: 로그인한 본인 것만 알려 준다 (내용 없는 "다시 읽기" 신호만 오간다) */
export const bfiveRealtimeChannelFn = createServerFn({ method: "POST" })
  .inputValidator((input: { token: string }) => input)
  .handler(async ({ data }) =>
    run(async () => {
      const svc = await import("@/server/bfive/service");
      return svc.realtimeChannel(data.token);
    }),
  );
