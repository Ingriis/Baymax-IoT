const localProxy = globalThis.location?.origin === 'http://127.0.0.1:8081';
const localHost = ['localhost', '127.0.0.1'].includes(globalThis.location?.hostname);
const publishedVoiceEndpoint = globalThis.document?.querySelector?.('meta[name="baymax-voice-endpoint"]')?.content;
const voiceEndpoint = localProxy ? '/dev/voice/interpret' :
  localHost ? 'http://127.0.0.1:8001/voice/interpret' :
  publishedVoiceEndpoint?.startsWith('https://') ? publishedVoiceEndpoint : undefined;

export const CONFIG = Object.freeze({
  apiBaseUrl: localProxy ? 'http://127.0.0.1:8081/dev/iot/' : 'https://vehiculo-iot-ingrid.duckdns.org/',
  wsUrl: 'wss://vehiculo-iot-ingrid.duckdns.org/ws/vehicles/1',
  vehicleId: 1,
  wakePhrase: 'Oye Baymax',
  maxDurationMs: 7800,
  proposalTtlMs: 20000,
  voiceEndpoint,
  initialControlState: Object.freeze({ mode: 'Local', state: 'Desarmado' }),
});
