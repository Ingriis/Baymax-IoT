export const CONFIG = Object.freeze({
  apiBaseUrl: 'https://vehiculo-iot-ingrid.duckdns.org',
  wsUrl: 'wss://vehiculo-iot-ingrid.duckdns.org/ws/vehicles/1',
  vehicleId: 1,
  initialControlState: Object.freeze({ mode: 'Local', state: 'Desarmado' }),
});
