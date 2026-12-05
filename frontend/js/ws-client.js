export function createWsClient(config, {onState, onEvent}, Socket = globalThis.WebSocket) {
  const url = new URL(config.wsUrl);
  if (url.protocol !== 'wss:') throw new Error('La conexión requiere WSS.');
  let socket;
  let timer;
  let enabled = false;
  let retries = 0;

  function connect() {
    if (!enabled) return;
    onState(retries ? 'reconnecting' : 'connecting');
    const current = new Socket(url.href);
    socket = current;
    current.addEventListener('open', () => {
      if (socket !== current) return;
      retries = 0;
      onState('online');
    });
    current.addEventListener('message', ({data}) => {
      if (socket !== current) return;
      let event;
      try { event = JSON.parse(data); }
      catch { return; }
      const vehicle = event?.type === 'initial_state' ? event.state?.id_vehiculo : event?.id_vehiculo;
      if (Number(vehicle) === config.vehicleId && ['movement', 'initial_state'].includes(event.type)) {
        onEvent(event);
      }
    });
    current.addEventListener('error', () => {
      if (socket !== current) return;
      onState('offline');
      current.close();
    });
    current.addEventListener('close', () => {
      if (socket !== current) return;
      socket = undefined;
      if (!enabled) return;
      onState('offline');
      timer = setTimeout(connect, Math.min(1000 * 2 ** Math.min(retries++, 4), 15000));
    });
  }

  return {
    start() {
      if (enabled) return;
      enabled = true;
      connect();
    },
    stop() {
      enabled = false;
      const current = socket;
      socket = undefined;
      clearTimeout(timer);
      current?.close();
      onState('offline');
    },
  };
}
