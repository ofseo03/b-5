import { LocalApi } from './local';
import { RemoteApi } from './remote';
import type { Api } from './types';

/**
 * VITE_API_URL이 있으면 백엔드 API를, 없으면 브라우저 안 데모 모드를 쓴다.
 * 예: VITE_API_URL=http://localhost:8787 npm run dev
 */
export function createApi(): Api {
  const url = import.meta.env.VITE_API_URL as string | undefined;
  return url ? new RemoteApi(url) : new LocalApi();
}

export * from './types';
