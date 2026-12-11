export type PermissionStateResult = 'granted' | 'denied' | 'prompt' | 'unknown';

export async function queryMediaPermission(
  name: 'camera' | 'microphone'
): Promise<PermissionStateResult> {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
    return 'unknown';
  }

  try {
    const status = await navigator.permissions.query({
      name: name as PermissionName,
    });
    return status.state;
  } catch {
    return 'unknown';
  }
}

export function formatMediaError(
  error: unknown,
  deviceLabel: 'camera' | 'microphone'
): { code: 'denied' | 'unavailable' | 'error'; message: string } {
  if (!window.isSecureContext) {
    return {
      code: 'error',
      message: `${deviceLabel === 'camera' ? 'Camera' : 'Microphone'} access requires a secure HTTPS connection (or localhost).`,
    };
  }

  if (error instanceof DOMException) {
    switch (error.name) {
      case 'NotAllowedError':
      case 'PermissionDeniedError':
        return {
          code: 'denied',
          message: `${deviceLabel === 'camera' ? 'Camera' : 'Microphone'} permission was denied. Please enable it in your browser site settings and try again.`,
        };
      case 'NotFoundError':
      case 'DevicesNotFoundError':
        return {
          code: 'unavailable',
          message: `No ${deviceLabel} was detected on this device.`,
        };
      case 'NotReadableError':
      case 'TrackStartError':
        return {
          code: 'error',
          message: `Your ${deviceLabel} is currently in use by another application or could not be read.`,
        };
      case 'OverconstrainedError':
        return {
          code: 'unavailable',
          message: `The requested ${deviceLabel} mode is not supported on this device.`,
        };
      default:
        return {
          code: 'error',
          message: error.message || `Failed to access ${deviceLabel}.`,
        };
    }
  }

  if (error instanceof Error) {
    return { code: 'error', message: error.message };
  }

  return {
    code: 'error',
    message: `An unexpected error occurred while accessing the ${deviceLabel}.`,
  };
}
