import { ApiError } from "./types";

export const NETWORK_ERROR_MESSAGE = "연결이 불안정해요. 인터넷을 확인하고 잠시 뒤 다시 해 주세요.";

/** Translate transport failures separately from application errors, as main's RemoteApi does. */
export async function unwrap<T>(pending: Promise<
  { ok: true; data: T } | { ok: false; error: { status: number; code: string; message: string } }
>): Promise<T> {
  let res: Awaited<typeof pending>;
  try {
    res = await pending;
  } catch {
    throw new ApiError(0, "network", NETWORK_ERROR_MESSAGE);
  }
  if (!res.ok) throw new ApiError(res.error.status, res.error.code, res.error.message);
  return res.data;
}