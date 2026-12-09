/// <reference types="vite/client" />

/** 빌드할 때 넣는 환경 변수 */
interface ImportMetaEnv {
  /** 백엔드 주소. 없으면 데모 모드 */
  readonly VITE_API_URL?: string;
  /** 데모 모드 관리자 키의 SHA-256 (16진수 64자). 없으면 데모 모드 관리자 화면이 열리지 않는다 */
  readonly VITE_ADMIN_KEY_HASH?: string;
}
