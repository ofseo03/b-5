// 로그인 상태(me)와 공통 설정(meta)을 화면 전체에 나눠 준다.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, ApiError, onTokenChange } from "../lib/api";
import { realtime } from "../lib/realtime";
import type { Me, Meta } from "../lib/types";

interface AuthValue {
  me: Me | null;
  meta: Meta | null;
  loading: boolean;
  setMe: (me: Me | null) => void;
  refresh: () => Promise<Me | null>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const res = await api.me();
      setMe(res.me);
      return res.me;
    } catch (err) {
      // 토큰이 없거나 만료됐으면 로그아웃 상태로 둔다. 그 밖의 오류(네트워크 등)는 상태를 바꾸지 않는다
      if (err instanceof ApiError && err.status === 401) setMe(null);
      return null;
    }
  }, []);

  useEffect(() => {
    Promise.all([refresh(), api.meta().then(setMeta).catch(() => undefined)]).finally(() => setLoading(false));
  }, [refresh]);

  // 다른 곳에서 토큰이 지워지면(401 응답 등) 로그인 화면으로 돌아가도록 me를 비운다
  useEffect(() => onTokenChange((token) => !token && setMe(null)), []);

  // 로그인 상태일 때만 실시간 연결
  useEffect(() => {
    if (me) realtime.connect();
    else realtime.disconnect();
  }, [me?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      realtime.disconnect();
      setMe(null);
    }
  }, []);

  const value = useMemo(() => ({ me, meta, loading, setMe, refresh, logout }), [me, meta, loading, refresh, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("AuthProvider 안에서만 쓸 수 있어요.");
  return ctx;
}

/** 로그인된 화면에서만 사용 (me가 반드시 있음) */
export function useMe(): Me {
  const { me } = useAuth();
  if (!me) throw new Error("로그인이 필요해요.");
  return me;
}
