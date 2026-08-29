export {};

declare global {
  interface Window {
    /** 灵光平台提供的运行时 API，在灵光 App 中始终可用 */
    lingguang: {
      startApp?: (options: { appId: string }) => void;
      getUserInfo?: () => Promise<{ nickName?: string; avatar?: string }>;
      getAuthCode?: () => Promise<string>;
      setNavigationBar?: (options: { title?: string }) => void;
      showLoading?: () => void;
      hideLoading?: () => void;
      showToast?: (options: { title: string; icon?: string }) => void;
      _getArtifactId: () => string;
      _getArtifactVersion: () => string;
      _getEnv?: () => string;
    };
    trace_id?: string;
    _flashAppSessionId?: string;
  }
}