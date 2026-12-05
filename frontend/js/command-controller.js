const LOCAL_STOP = '9';
const isProposal = result => result?.valido === true &&
  typeof result.codigo === 'string' && /^[0-9]+$/.test(result.codigo) &&
  typeof result.transcripcion === 'string' && Boolean(result.transcripcion.trim()) &&
  Number.isInteger(result.duracion_ms) && result.duracion_ms >= 500 && result.duracion_ms <= 1000;

export function createCommandController({proposalTtlMs, onChange}) {
  let armed = false;
  let proposal;
  let movement;
  let expiresAt;
  let proposalTimer;
  let movementTimer;
  let remote;
  let flight;
  let stopFlight;

  function snapshot() {
    return {armed, proposal, movement, stopping: Boolean(stopFlight)};
  }

  function discardProposal() {
    clearTimeout(proposalTimer);
    proposal = undefined;
    expiresAt = undefined;
  }

  function invalidate(message) {
    if (!proposal) return;
    discardProposal();
    onChange(snapshot(), message);
  }

  function offer(result) {
    if (movement || stopFlight) return false;
    if (!isProposal(result) || (remote && !remote.find(result.codigo))) {
      invalidate('Propuesta rechazada.');
      return false;
    }
    discardProposal();
    proposal = {...result};
    expiresAt = Date.now() + proposalTtlMs;
    proposalTimer = setTimeout(() => invalidate('La propuesta venció. Graba otra instrucción.'), proposalTtlMs);
    onChange(snapshot(), 'Propuesta lista para confirmar.');
    return true;
  }

  function sendStop(transport) {
    if (stopFlight) return stopFlight;
    // El STOP queda primero en la cola y se envía después de la petición de movimiento
    // en curso para evitar que el movimiento se registre después de su propia parada.
    stopFlight = Promise.resolve(flight).catch(() => {}).then(() => transport.send(transport.stopCommand()));
    const currentStop = stopFlight;
    const settled = message => {
      stopFlight = undefined;
      onChange(snapshot(), message);
    };
    void currentStop.then(
      () => settled('DETENER aceptado por la API.'),
      () => {
        armed = false;
        settled('DETENER sin aceptación confirmada. Verifica la conexión.');
      },
    );
    return currentStop;
  }

  function stop(message = 'DETENER · Control desarmado.', {forceRemote = false} = {}) {
    const shouldSend = remote && (forceRemote || movement || flight);
    clearTimeout(movementTimer);
    discardProposal();
    armed = false;
    movement = undefined;
    const pendingStop = shouldSend ? sendStop(remote) : stopFlight;
    onChange(snapshot(), message);
    return pendingStop;
  }

  function endPulse(operation, transport) {
    movementTimer = setTimeout(() => {
      if (movement !== operation) return;
      movement = undefined;
      if (transport) sendStop(transport);
      onChange(snapshot(), transport ? 'Pulso terminado · Solicitando DETENER.' : 'DETENER · Pulso simulado finalizado.');
    }, operation.duracion_ms);
  }

  function confirm() {
    if (!armed || movement || stopFlight || !proposal || (remote && !remote.ready())) return false;
    if (Date.now() >= expiresAt) {
      invalidate('La propuesta venció. Graba otra instrucción.');
      return false;
    }
    const {codigo, duracion_ms} = proposal;
    const command = remote?.find(codigo);
    if (remote && !command) {
      invalidate('El comando ya no está activo en el catálogo.');
      return false;
    }
    discardProposal();
    if (remote ? command.name === 'DETENER' : codigo === LOCAL_STOP) {
      stop('DETENER · Propuesta confirmada. Control desarmado.', {forceRemote: true});
      return true;
    }
    const operation = {codigo, duracion_ms};
    movement = operation;
    if (!remote) {
      onChange(snapshot(), `Simulación activa · Código ${codigo}.`);
      endPulse(operation);
      return true;
    }

    const transport = remote;
    onChange(snapshot(), `Enviando código ${codigo} a la API…`);
    const currentFlight = transport.send(command);
    flight = currentFlight;
    void currentFlight.then(() => {
      if (flight === currentFlight) flight = undefined;
      if (movement !== operation) return;
      onChange(snapshot(), `API aceptó el código ${codigo}.`);
      endPulse(operation, transport);
    }, () => {
      if (flight === currentFlight) flight = undefined;
      if (movement === operation) stop('Falló la orden REST. Control desarmado.', {forceRemote: true});
    });
    return true;
  }

  return {
    snapshot,
    offer,
    invalidate,
    confirm,
    stop,
    setRemote(transport) {
      stop('Cambio de modo · Control desarmado.');
      remote = transport;
    },
    arm() {
      if (armed || stopFlight || (remote && !remote.ready())) return false;
      armed = true;
      onChange(snapshot(), 'Control armado. Confirma una propuesta vigente para actuar.');
      return true;
    },
  };
}
