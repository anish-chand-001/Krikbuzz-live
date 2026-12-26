/**
 * Pure browser microphone capability, permission-state, MIME negotiation,
 * and error classification helpers for the Krikbuzz Live Voice Assistant.
 */

export type MicPermissionState =
  | 'unsupported'
  | 'unknown'
  | 'prompt'
  | 'requesting'
  | 'granted'
  | 'denied'
  | 'error';

export type MicBrowserPlatform = 'chrome_desktop' | 'chrome_mobile' | 'safari_ios' | 'safari_desktop' | 'other';

export interface MicCapabilityCheck {
  supported: boolean;
  reason: 'ok' | 'insecure_context' | 'no_media_devices' | 'no_media_recorder';
  message: string | null;
}

export interface MicErrorInfo {
  nextState: MicPermissionState;
  code:
    | 'permission_denied'
    | 'permission_dismissed'
    | 'no_device'
    | 'device_busy'
    | 'constraints_error'
    | 'insecure_context'
    | 'unknown_error';
  message: string;
  showSettingsGuide: boolean;
}

export const PREFERRED_AUDIO_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
] as const;

export function checkMicCapability(win?: Window | null): MicCapabilityCheck {
  const target = win === undefined ? (typeof window !== 'undefined' ? window : null) : win;
  if (!target) {
    return { supported: false, reason: 'no_media_devices', message: 'Voice recording requires a browser.' };
  }
  if (target.isSecureContext === false) {
    return {
      supported: false,
      reason: 'insecure_context',
      message: 'Microphone access requires a secure HTTPS connection (or localhost during local testing). Use text input instead.',
    };
  }
  const hasGetUserMedia = Boolean(
    target.navigator?.mediaDevices && typeof target.navigator.mediaDevices.getUserMedia === 'function'
  );
  if (!hasGetUserMedia) {
    return {
      supported: false,
      reason: 'no_media_devices',
      message: 'This browser does not support microphone capture. Use the text box below to ask about the match.',
    };
  }
  const hasRecorder = typeof (target as Window & { MediaRecorder?: unknown }).MediaRecorder !== 'undefined';
  if (!hasRecorder) {
    return {
      supported: false,
      reason: 'no_media_recorder',
      message: 'Audio recording is not supported in this browser version. Use the text box below instead.',
    };
  }
  return { supported: true, reason: 'ok', message: null };
}

export function pickSupportedAudioMime(
  recorderCtor?: { isTypeSupported?: (mime: string) => boolean } | null
): string | undefined {
  const ctor =
    recorderCtor === undefined
      ? typeof MediaRecorder !== 'undefined'
        ? MediaRecorder
        : null
      : recorderCtor;
  if (!ctor || typeof ctor.isTypeSupported !== 'function') return undefined;
  return PREFERRED_AUDIO_MIME_TYPES.find(mime => {
    try {
      return ctor.isTypeSupported!(mime);
    } catch {
      return false;
    }
  });
}

export function fileExtensionForMime(mime: string | undefined): string {
  const lower = (mime ?? '').toLowerCase();
  if (lower.includes('ogg')) return 'ogg';
  if (lower.includes('mp4') || lower.includes('m4a') || lower.includes('aac')) return 'm4a';
  if (lower.includes('wav')) return 'wav';
  return 'webm';
}

export function detectBrowserPlatform(userAgent?: string): MicBrowserPlatform {
  const ua = userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isAndroid = /Android/i.test(ua);
  const isChrome = /Chrome|CriOS/i.test(ua) && !/Edg\//i.test(ua);
  const isSafari = /Safari/i.test(ua) && !/Chrome|CriOS|Android/i.test(ua);
  if (isIos && isSafari) return 'safari_ios';
  if (isSafari) return 'safari_desktop';
  if (isAndroid && isChrome) return 'chrome_mobile';
  if (isChrome) return 'chrome_desktop';
  return 'other';
}

export function getMicSettingsInstructions(platform: MicBrowserPlatform): {
  label: string;
  steps: string[];
} {
  if (platform === 'chrome_desktop') {
    return {
      label: 'Chrome Desktop',
      steps: [
        'Click the site information icon (sliders or lock) beside the address bar.',
        'Open Site settings.',
        'Change Microphone to Allow.',
        'Reload the page if prompted, then press Tap to Speak.',
      ],
    };
  }
  if (platform === 'chrome_mobile') {
    return {
      label: 'Chrome Mobile (Android)',
      steps: [
        'Tap the site icon beside the address bar and open Permissions.',
        'Turn Microphone on (Allow).',
        'If blocked at the system level, enable Microphone for Chrome in Android Settings → Apps.',
        'Return here and reload the page.',
      ],
    };
  }
  if (platform === 'safari_ios') {
    return {
      label: 'Safari (iPhone / iPad)',
      steps: [
        'Tap the AA or Page Settings icon in the Safari address bar.',
        'Open Website Settings and set Microphone to Allow.',
        'Also confirm Settings → Safari → Microphone is set to Ask or Allow.',
        'Return and tap Try again.',
      ],
    };
  }
  if (platform === 'safari_desktop') {
    return {
      label: 'Safari Desktop',
      steps: [
        'Open Safari → Settings → Websites → Microphone.',
        'Set this site to Allow.',
        'Confirm System Settings → Privacy & Security → Microphone allows Safari.',
        'Reload the page and try again.',
      ],
    };
  }
  return {
    label: 'Browser Site Settings',
    steps: [
      'Open the site permissions icon beside the address bar.',
      'Change Microphone permission to Allow.',
      'Confirm your operating system allows this browser to access your microphone.',
      'Reload the page and try again.',
    ],
  };
}

/**
 * Query Permissions API safely where supported. Returns `unknown` on browsers
 * that do not support `microphone` queries (e.g. older Safari).
 */
export async function queryMicPermissionState(
  nav?: Partial<Navigator> | null
): Promise<{ state: MicPermissionState; status: PermissionStatus | null }> {
  const target = nav === undefined ? (typeof navigator !== 'undefined' ? navigator : null) : nav;
  if (!target?.permissions || typeof target.permissions.query !== 'function') {
    return { state: 'unknown', status: null };
  }
  try {
    const status = await target.permissions.query({ name: 'microphone' as PermissionName });
    if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
      return { state: status.state, status };
    }
    return { state: 'unknown', status };
  } catch {
    return { state: 'unknown', status: null };
  }
}

export function classifyMicError(err: unknown): MicErrorInfo {
  const name =
    err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
  const msg =
    err && typeof err === 'object' && 'message' in err
      ? String((err as { message: unknown }).message)
      : '';

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    // Some browsers distinguish prompt dismissal via message text.
    if (/dismiss/i.test(msg)) {
      return {
        nextState: 'prompt',
        code: 'permission_dismissed',
        message: 'Microphone prompt was closed before choosing. Press Try again when you are ready to speak.',
        showSettingsGuide: false,
      };
    }
    return {
      nextState: 'denied',
      code: 'permission_denied',
      message: "Microphone access is blocked. Enable it in your browser's site settings to use voice.",
      showSettingsGuide: true,
    };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      nextState: 'error',
      code: 'no_device',
      message: 'No microphone was detected on this device. Connect a microphone or use text input below.',
      showSettingsGuide: false,
    };
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return {
      nextState: 'error',
      code: 'device_busy',
      message: 'Your microphone is busy in another app or blocked by system privacy settings. Close other audio apps and try again.',
      showSettingsGuide: true,
    };
  }
  if (name === 'OverconstrainedError' || name === 'AbortError') {
    return {
      nextState: 'error',
      code: 'constraints_error',
      message: 'Microphone could not be started cleanly. Please try again or use text input.',
      showSettingsGuide: false,
    };
  }
  if (name === 'SecurityError') {
    return {
      nextState: 'unsupported',
      code: 'insecure_context',
      message: 'Browser security policy blocked microphone access on this page. Use text input instead.',
      showSettingsGuide: false,
    };
  }
  return {
    nextState: 'error',
    code: 'unknown_error',
    message: 'Could not access your microphone. Please check your device settings or use text input below.',
    showSettingsGuide: false,
  };
}
