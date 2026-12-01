import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// 개발 중에는 /api(REST)와 /ws(WebSocket) 요청을 b-5 백엔드(기본 8787번 포트)로 넘긴다.
// 같은 주소처럼 동작하므로 VITE_API_URL 없이도 백엔드와 연결된다.
// 백엔드 주소가 다르면 BACKEND_URL=http://127.0.0.1:9000 npm run dev 처럼 바꾼다.
// vite.config는 Node에서 실행되지만, 브라우저 코드용 tsconfig에는 Node 타입을 넣지 않으므로 필요한 것만 선언한다
declare const process: { env: Record<string, string | undefined> };
const backend = process.env.BACKEND_URL ?? 'http://127.0.0.1:8787';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: backend },
      '/ws': { target: backend, ws: true },
    },
  },
  test: {
    environment: 'node',
  },
});
