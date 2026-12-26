import { describe, expect, it, vi } from 'vitest';
import {
  checkMicCapability,
  classifyMicError,
  detectBrowserPlatform,
  fileExtensionForMime,
  getMicSettingsInstructions,
  pickSupportedAudioMime,
  queryMicPermissionState,
} from './voice-media';

describe('voice-media capability & permission helpers', () => {
  it('flags insecure HTTP context cleanly', () => {
    const cap = checkMicCapability({
      isSecureContext: false,
      navigator: { mediaDevices: { getUserMedia: vi.fn() } },
      MediaRecorder: class {},
    } as unknown as Window);
    expect(cap.supported).toBe(false);
    expect(cap.reason).toBe('insecure_context');
  });

  it('flags missing mediaDevices and missing MediaRecorder', () => {
    expect(
      checkMicCapability({ isSecureContext: true, navigator: {} } as unknown as Window).reason
    ).toBe('no_media_devices');

    expect(
      checkMicCapability({
        isSecureContext: true,
        navigator: { mediaDevices: { getUserMedia: vi.fn() } },
      } as unknown as Window).reason
    ).toBe('no_media_recorder');
  });

  it('reports supported when secure context + getUserMedia + MediaRecorder exist', () => {
    const cap = checkMicCapability({
      isSecureContext: true,
      navigator: { mediaDevices: { getUserMedia: vi.fn() } },
      MediaRecorder: class {},
    } as unknown as Window);
    expect(cap.supported).toBe(true);
    expect(cap.reason).toBe('ok');
  });

  it('selects first supported MediaRecorder MIME type including Safari MP4 fallback', () => {
    const chrome = { isTypeSupported: (m: string) => m === 'audio/webm;codecs=opus' };
    expect(pickSupportedAudioMime(chrome)).toBe('audio/webm;codecs=opus');

    const safari = { isTypeSupported: (m: string) => m === 'audio/mp4' };
    expect(pickSupportedAudioMime(safari)).toBe('audio/mp4');

    const none = { isTypeSupported: () => false };
    expect(pickSupportedAudioMime(none)).toBeUndefined();

    expect(fileExtensionForMime('audio/webm;codecs=opus')).toBe('webm');
    expect(fileExtensionForMime('audio/ogg;codecs=opus')).toBe('ogg');
    expect(fileExtensionForMime('audio/mp4')).toBe('m4a');
  });

  it('queries Permissions API safely and degrades to unknown when unavailable', async () => {
    expect((await queryMicPermissionState({})).state).toBe('unknown');

    const grantedStatus = { state: 'granted' } as PermissionStatus;
    const res = await queryMicPermissionState({
      permissions: { query: vi.fn().mockResolvedValue(grantedStatus) } as unknown as Permissions,
    });
    expect(res.state).toBe('granted');
    expect(res.status).toBe(grantedStatus);

    const throwing = await queryMicPermissionState({
      permissions: {
        query: vi.fn().mockRejectedValue(new TypeError('Unsupported')),
      } as unknown as Permissions,
    });
    expect(throwing.state).toBe('unknown');
  });

  it('classifies permission denial, dismissal, missing device, busy device, and security error', () => {
    const denied = classifyMicError({ name: 'NotAllowedError', message: 'Permission denied' });
    expect(denied.nextState).toBe('denied');
    expect(denied.showSettingsGuide).toBe(true);

    const dismissed = classifyMicError({ name: 'NotAllowedError', message: 'Permission dismissed' });
    expect(dismissed.nextState).toBe('prompt');
    expect(dismissed.code).toBe('permission_dismissed');
    expect(dismissed.showSettingsGuide).toBe(false);

    expect(classifyMicError({ name: 'NotFoundError' }).code).toBe('no_device');
    expect(classifyMicError({ name: 'NotReadableError' }).code).toBe('device_busy');
    expect(classifyMicError({ name: 'SecurityError' }).nextState).toBe('unsupported');
  });

  it('provides browser-specific site settings guidance', () => {
    expect(detectBrowserPlatform('Mozilla/5.0 Chrome/131.0 Safari/537.36')).toBe('chrome_desktop');
    expect(detectBrowserPlatform('Mozilla/5.0 Linux; Android 14 Chrome/131.0 Mobile')).toBe('chrome_mobile');
    expect(detectBrowserPlatform('Mozilla/5.0 iPhone; CPU iPhone OS 18_0 Safari/604.1')).toBe('safari_ios');
    expect(getMicSettingsInstructions('chrome_desktop').steps.length).toBeGreaterThanOrEqual(3);
    expect(getMicSettingsInstructions('safari_ios').label).toContain('Safari');
  });
});
