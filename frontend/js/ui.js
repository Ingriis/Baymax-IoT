import { interpretClip } from './ai-client.js?v=comandos-canonicos-1';
import { createCommandController, isProposal } from './command-controller.js?v=secuencia-1';
import { createApiClient } from './api-client.js?v=sin-giros-simples-1';
import { createWsClient } from './ws-client.js';

const element = id => document.getElementById(id);

export function renderControlState({state}) {
  element('state').textContent = state;
}

export function bindVoiceControls(createAudioManager, config) {
  const {wakePhrase, maxDurationMs, voiceEndpoint, proposalTtlMs} = config;
  const api = createApiClient(config);
  const connectionChip = element('open-connection');
  const retry = element('retry-iot');
  let connected = false;
  let wsState = 'offline';
  let catalogReady = false;
  let commands = new Map();

  // Si Baymax está incrustado en CONTROL, sincroniza el gemelo digital con
  // las órdenes que la API ya aceptó. No sustituye el envío REST.
  function notifyParent(commandName) {
    if (window.parent === window || !commandName) return;
    window.parent.postMessage({type: 'control-iot-command', command: commandName}, location.origin);
  }
  let connectionVersion = 0;
  const transport = {
    find: code => commands.get(code),
    stopCommand: () => [...commands.values()].find(entry => entry.name === 'DETENER'),
    ready: () => catalogReady && connected && Boolean(transport.stopCommand()),
    async send(entry) {
      if (!entry) throw new Error('DETENER no está en el catálogo activo.');
      element('http-result').textContent = `Pendiente · ${entry.name}`;
      try {
        const result = await api.send(entry);
        element('http-result').textContent = `HTTP ${result.status} · ${entry.name} · código ${entry.code}`;
        return result;
      } catch (error) {
        element('http-result').textContent = `${entry.name} · ${error.message}`;
        throw error;
      }
    },
  };
  const ws = createWsClient(config, {
    onState(state) {
      const wasConnected = connected;
      wsState = state;
      connected = state === 'online';
      element('ws-status').textContent = {
        connecting: 'Conectando', reconnecting: 'Reconectando', online: 'Conectado', offline: 'Desconectado',
      }[state];
      if (wasConnected && !connected) stopControl('WSS desconectado · Control desarmado.');
      syncInterpretationControls();
    },
    onEvent(event) {
      element('ws-event').textContent = event.type === 'initial_state'
        ? 'initial_state · Estado inicial del vehículo'
        : `movement · vehículo ${event.id_vehiculo} · código ${event.codigo} · ${event.timestamp ?? 'sin hora'}`;
    },
  });
  const toggle = element('listen');
  const finish = element('finish');
  const status = element('voice-status');
  const playback = element('playback');
  let active = false;
  let sessionEnabled = false;
  let resumeAfterMovement = false;
  let hadProposal = false;
  let remainingActions = [];
  let resumeNotice;
  let spokenText;
  let queuedText;
  let recording = false;
  const interpret = element('interpret');
  const cancel = element('cancel-interpretation');
  const provider = element('provider');
  let latestFeedback = status.textContent;
  function refreshFeedback() {
    status.textContent = queuedText ? `${latestFeedback} · Una orden en espera.` : latestFeedback;
  }
  function setFeedback(phase, message) {
    latestFeedback = message;
    refreshFeedback();
    document.querySelector('.console').dataset.phase = phase;
  }
  const unavailableMessage = 'El servicio de interpretación todavía no está configurado para este sitio.';
  if (!voiceEndpoint) {
    element('service-notice').textContent = unavailableMessage;
    provider.disabled = true;
  }
  let audioUrl;
  let clip;
  let pending;
  const transcriptPages = element('transcript-pages');
  const prevPage = element('transcript-prev');
  const nextPage = element('transcript-next');
  let transcript = [];
  let transcriptPage = 0;

  function paintTranscript() {
    element('transcript').textContent = transcript[transcriptPage] || '—';
    transcriptPages.hidden = transcript.length < 2;
    element('transcript-page').textContent = `${transcriptPage + 1} / ${transcript.length}`;
    prevPage.disabled = transcriptPage === 0;
    nextPage.disabled = transcriptPage >= transcript.length - 1;
  }

  function showTranscript(text) {
    const chars = Array.from(text);
    transcript = [];
    for (let offset = 0; offset < chars.length; offset += 64) {
      transcript.push(chars.slice(offset, offset + 64).join(''));
    }
    transcriptPage = 0;
    paintTranscript();
  }

  prevPage.addEventListener('click', () => { transcriptPage--; paintTranscript(); });
  nextPage.addEventListener('click', () => { transcriptPage++; paintTranscript(); });
  const command = createCommandController({
    proposalTtlMs,
    onChange({armed, proposal, movement, stopping}, message, {fault} = {}) {
      if (message?.startsWith('API aceptó el código') && movement) {
        notifyParent(commands.get(String(movement.codigo))?.name);
      } else if (message?.startsWith('DETENER aceptado')) {
        notifyParent('DETENER');
      }
      if (fault) {
        sessionEnabled = false;
        resumeAfterMovement = false;
        remainingActions = [];
        queuedText = undefined;
        if (active) audio.stop();
      }
      element('state').textContent = movement ? 'Orden activa' : armed ? 'Armado' : 'Desarmado';
      element('movement').textContent = movement ? `Código ${movement.codigo} · ${movement.duracion_ms} ms` : 'Ninguno';
      if (!pending) setFeedback(fault ? 'error' : movement ? 'movement' : 'idle', message);
      if (!pending && !proposal && !movement) element('proposal').textContent = '—';
      const leftProposal = hadProposal && !proposal;
      hadProposal = Boolean(proposal);
      syncInterpretationControls();
      if (leftProposal && !movement && !stopping && !resumeAfterMovement) resumeListening();
      if (resumeAfterMovement && !movement && !proposal && !stopping) {
        resumeAfterMovement = false;
        queueMicrotask(continueSequence);
      }
    },
  });

  function continueSequence() {
    if (!sessionEnabled) return;
    if (!remainingActions.length) {
      resumeListening();
      return;
    }
    if (!command.offer(remainingActions.shift())) {
      stopControl('Secuencia cancelada. El comando ya no está disponible.');
      return;
    }
    applyProposal();
  }

  function hasActiveOrder() {
    const {proposal, movement, stopping} = command.snapshot();
    return Boolean(pending || proposal || movement || stopping || remainingActions.length);
  }

  function beginTextOrder(text) {
    clearClip();
    cancelInterpretation();
    spokenText = text;
    syncInterpretationControls();
    void interpretRecording();
  }

  function resumeListening(notice) {
    queueMicrotask(() => {
      if (!sessionEnabled || hasActiveOrder() || document.hidden) return;
      if (queuedText) {
        const next = queuedText;
        queuedText = undefined;
        beginTextOrder(next);
        return;
      }
      if (active) {
        setFeedback('waiting', notice ? `${notice} Di «${wakePhrase}».` : `Di «${wakePhrase}».`);
        return;
      }
      resumeNotice = notice;
      audio.start();
    });
  }

  function syncInterpretationControls() {
    const {proposal, movement, stopping} = command.snapshot();
    connectionChip.hidden = false;
    element('api-status').dataset.state = catalogReady ? 'online' : retry.hidden ? 'pending' : 'error';
    element('ws-status').dataset.state = connected ? 'online' : wsState === 'reconnecting' || wsState === 'offline' ? 'error' : 'pending';
    element('open-voice').hidden = recording || Boolean(pending || movement);
    const label = retry.hidden === false ? 'API sin conexión' :
      !catalogReady || wsState === 'connecting' || wsState === 'reconnecting' ? 'Conectando…' :
      connected ? 'Conectado' : 'WSS desconectado';
    connectionChip.textContent = label;
    connectionChip.dataset.connected = String(transport.ready());
    const canInterpret = voiceEndpoint && (clip || spokenText);
    const busy = Boolean(pending || movement || stopping);
    toggle.hidden = recording || busy || Boolean(proposal);
    finish.hidden = !recording;
    interpret.hidden = !canInterpret || busy || recording || Boolean(proposal);
    cancel.hidden = !pending && !proposal;
    playback.hidden = !audioUrl || recording || busy || Boolean(proposal);
    element('result').hidden = !proposal && !transcript.length;
  }

  function clearResult() {
    showTranscript('');
    for (const id of ['proposal', 'latency']) element(id).textContent = '—';
  }

  function cancelInterpretation(message) {
    pending?.abort();
    pending = undefined;
    command.invalidate(message ?? 'Propuesta descartada.');
    clearResult();
    if (message) setFeedback('idle', message);
    syncInterpretationControls();
  }

  function clearClip() {
    playback.pause();
    playback.removeAttribute('src');
    playback.load();
    playback.hidden = true;
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    audioUrl = undefined;
    clip = undefined;
    spokenText = undefined;
  }

  const audio = createAudioManager({
    wakePhrase,
    maxDurationMs,
    canRecord: () => sessionEnabled && !hasActiveOrder(),
    onState(state, message) {
      active = state !== 'idle' && state !== 'error';
      recording = state === 'recording';
      toggle.textContent = active ? 'Desactivar escucha' : 'Activar escucha';
      toggle.setAttribute('aria-pressed', String(active));
      finish.disabled = state !== 'recording';
      if (state === 'recording') {
        clearClip();
        cancelInterpretation();
      }
      if (state === 'error') {
        sessionEnabled = false;
        queuedText = undefined;
        resumeNotice = undefined;
        clearClip();
        cancelInterpretation();
        command.stop();
      }
      if (!hasActiveOrder() || state === 'error') {
        setFeedback(state, state === 'waiting' && resumeNotice ? `${resumeNotice} ${message}` : message);
      }
      if (state === 'waiting') resumeNotice = undefined;
      syncInterpretationControls();
    },
    onText: voiceEndpoint ? text => {
      if (!sessionEnabled) return;
      if (/^(detente|detener|alto|stop)[.!¡¿?\s]*$/i.test(text)) {
        stopControl('DETENER por voz · Escucha desactivada.', true);
        return;
      }
      if (hasActiveOrder()) {
        if (!queuedText) queuedText = text;
        refreshFeedback();
        return;
      }
      beginTextOrder(text);
    } : undefined,
    onClip(blob) {
      clearClip();
      clip = blob;
      cancelInterpretation(voiceEndpoint ? 'Grabación lista para interpretar.' : unavailableMessage);
      audioUrl = URL.createObjectURL(blob);
      playback.src = audioUrl;
      syncInterpretationControls();
      queueMicrotask(() => {
        if (clip !== blob) return;
        if (voiceEndpoint) void interpretRecording();
        else audio.stop(unavailableMessage);
      });
    },
  });

  if (!audio.supported) {
    toggle.disabled = true;
    setFeedback('error', 'El reconocimiento de voz requiere un navegador compatible y HTTPS o localhost.');
  }
  toggle.addEventListener('click', () => {
    if (active) {
      sessionEnabled = false;
      queuedText = undefined;
      audio.stop();
    } else {
      if (!transport.ready()) {
        setFeedback('error', 'REST aún no está listo. Verifica la API y WSS en Ajustes.');
        return;
      }
      sessionEnabled = true;
      clearClip();
      cancelInterpretation();
      audio.start();
    }
  });
  finish.addEventListener('click', audio.finish);
  playback.addEventListener('play', () => {
    if (active) audio.stop('Escucha pausada durante la reproducción.');
  });
  const settings = element('settings');
  const voiceOptions = element('open-voice');
  const consoleView = document.querySelector('.console');
  const diagnostics = element('settings-connection');
  let dialogTrigger;
  function openDetails(kind, trigger) {
    if (settings.open && dialogTrigger === trigger) { settings.close(); return; }
    dialogTrigger = trigger;
    settings.dataset.panel = kind;
    const showConnection = kind === 'connection';
    diagnostics.hidden = !showConnection;
    element('settings-general').hidden = showConnection;
    element('settings-title').textContent = showConnection ? 'Conexión' : 'Opciones de voz';
    if (!settings.open) settings.show();
    consoleView.hidden = true;
    settings.querySelector('[type="submit"]').focus();
  }
  connectionChip.addEventListener('click', () => openDetails('connection', connectionChip));
  voiceOptions.addEventListener('click', () => openDetails('voice', voiceOptions));
  settings.addEventListener('close', () => {
    consoleView.hidden = false;
    if (document.activeElement !== element('stop')) {
      (dialogTrigger?.hidden ? connectionChip : dialogTrigger)?.focus();
    }
  });
  settings.addEventListener('keydown', event => {
    if (event.key === 'Escape') settings.close();
  });
  provider.addEventListener('change', () => {
    queuedText = undefined;
    const name = provider.selectedOptions[0].textContent;
    voiceOptions.textContent = name;
    voiceOptions.setAttribute('aria-label', `Opciones de voz, ${name}`);
    cancelInterpretation(clip ? 'Grabación lista para interpretar.' : 'Graba una instrucción para comenzar.');
  });
  function stopControl(message, forceRemote = false) {
    sessionEnabled = false;
    resumeAfterMovement = false;
    remainingActions = [];
    queuedText = undefined;
    resumeNotice = undefined;
    if (active) audio.stop();
    clearClip();
    cancelInterpretation(message);
    command.stop(message, {forceRemote});
  }

  async function connectVehicle() {
    const version = ++connectionVersion;
    catalogReady = false;
    retry.hidden = true;
    element('api-status').textContent = 'Consultando catálogo';
    element('rds-status').textContent = 'Verificando';
    element('rds-status').dataset.state = 'pending';
    ws.start();
    syncInterpretationControls();
    void api.databaseHealth().then(available => {
      if (version === connectionVersion) {
        element('rds-status').textContent = available ? 'Activo · conectado' : 'No disponible';
        element('rds-status').dataset.state = available ? 'online' : 'error';
      }
    }, () => {
      if (version === connectionVersion) {
        element('rds-status').textContent = 'Sin verificar';
        element('rds-status').dataset.state = 'error';
      }
    });
    try {
      const current = await api.loadCatalog();
      if (version !== connectionVersion) return;
      commands = current;
      if (!transport.stopCommand()) throw new Error('DETENER no está disponible en el catálogo.');
      catalogReady = true;
      element('api-status').textContent = 'Conectada';
    } catch (error) {
      if (version !== connectionVersion) return;
      element('api-status').textContent = error.message;
      retry.hidden = false;
    }
    syncInterpretationControls();
  }

  retry.addEventListener('click', () => void connectVehicle());
  window.addEventListener('offline', () => stopControl('Red desconectada · Control desarmado.'));
  element('stop').addEventListener('click', () => stopControl('DETENER solicitado · Control desarmado.', true));
  cancel.addEventListener('click', () => {
    queuedText = undefined;
    remainingActions = [];
    clearClip();
    cancelInterpretation('Propuesta o solicitud cancelada.');
    resumeListening('Propuesta cancelada.');
  });
  function applyProposal() {
    if (!sessionEnabled) return;
    if (!transport.ready()) {
      stopControl('Se perdió la conexión REST o WSS. Activa la escucha cuando se recupere.');
      return;
    }
    if (!command.snapshot().armed && !command.arm()) return;
    resumeAfterMovement = true;
    if (!command.confirm()) {
      resumeAfterMovement = false;
      remainingActions = [];
      return;
    }
    clearClip();
    element('proposal').textContent = 'Orden enviada a la API';
    syncInterpretationControls();
  }

  async function interpretRecording() {
    if (interpret.hidden) return;
    cancelInterpretation('Preparando interpretación…');
    const request = new AbortController();
    const start = performance.now();
    pending = request;
    let rejected = false;
    let applyOrder = false;
    syncInterpretationControls();
    setFeedback('interpreting', 'Interpretando la grabación…');
    const timeout = setTimeout(() => request.abort(new Error('La interpretación tardó demasiado.')), 55000);
    try {
      const result = await interpretClip({
        url: voiceEndpoint, provider: provider.value,
        blob: clip, transcript: spokenText, signal: request.signal,
      });
      if (pending !== request) return;
      showTranscript(result.transcripcion || 'Sin voz reconocida');
      let actions = result.valido ? (result.acciones ?? [result]) : [];
      // En Baymax, una orden corta de "girar" se entiende como avance combinado.
      const spoken = String(result.transcripcion || spokenText || '').toLowerCase();
      if (actions.length === 1 && /girar\s+(a\s+la\s+)?derecha/.test(spoken) &&
          !/retroceder|atr[aá]s/.test(spoken)) {
        const combined = [...commands.values()].find(entry => entry.name === 'AVANZAR_DERECHA');
        if (combined) actions = [{...actions[0], codigo: combined.code}];
      }
      const saysRight = /\b(gira|girar|giro)\b.*\b(derecha|derecho)\b/.test(spoken);
      const saysLeft = /\b(gira|girar|giro)\b.*\b(izquierda|izquierdo)\b/.test(spoken);
      const saysOppositeOfRight = /(contrari[oa]|opuest[oa]|otro\s+lado)\s+de\s+la\s+derecha/.test(spoken);
      const saysOppositeOfLeft = /(contrari[oa]|opuest[oa]|otro\s+lado)\s+de\s+la\s+izquierda/.test(spoken);
      if ((actions.length === 0 || actions.length === 1) && (saysLeft || saysOppositeOfRight) &&
          !/retroceder|atr[aá]s/.test(spoken)) {
        const combined = [...commands.values()].find(entry => entry.name === 'AVANZAR_IZQUIERDA');
        if (combined) actions = [{...(actions[0] || {}), codigo: combined.code, duracion_ms: actions[0]?.duracion_ms || 700, transcripcion: result.transcripcion || spoken}];
      }
      if ((actions.length === 0 || actions.length === 1) && (saysRight || saysOppositeOfLeft) && !/retroceder|atr[aá]s/.test(spoken)) {
        const combined = [...commands.values()].find(entry => entry.name === 'AVANZAR_DERECHA');
        if (combined) actions = [{...(actions[0] || {}), codigo: combined.code, duracion_ms: actions[0]?.duracion_ms || 700, transcripcion: result.transcripcion || spoken}];
      }
      const allowed = Array.isArray(actions) && actions.length >= 1 && actions.length <= 2 &&
        actions.every(action => isProposal(action) && transport.find(action.codigo)) &&
        (actions.length === 1 || actions.every(action => transport.find(action.codigo)?.name !== 'DETENER'));
      if (allowed && command.offer(actions[0])) {
        remainingActions = actions.slice(1);
        element('proposal').textContent = `Código ${actions.map(action => action.codigo).join(' → ')}`;
        applyOrder = true;
      } else {
        clearClip();
        clearResult();
        rejected = true;
        toggle.textContent = 'Volver a intentar';
        setFeedback('error', 'No reconocí una orden válida. Prueba con una instrucción corta.');
      }
    } catch (error) {
      if (pending !== request) return;
      clearClip();
      clearResult();
      sessionEnabled = false;
      queuedText = undefined;
      if (active) audio.stop();
      command.stop('Control desarmado por un fallo de interpretación.');
      toggle.textContent = 'Volver a intentar';
      setFeedback('error', request.signal.aborted ? request.signal.reason.message : error.message);
    } finally {
      clearTimeout(timeout);
      if (pending === request) {
        element('latency').textContent = `${Math.round(performance.now() - start)} ms`;
        pending = undefined;
        syncInterpretationControls();
        if (applyOrder) applyProposal();
        if (rejected) resumeListening('No reconocí una orden válida.');
      }
    }
  }
  interpret.addEventListener('click', interpretRecording);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopControl('Control desarmado al ocultar la página.');
  });
  window.addEventListener('pagehide', () => stopControl('Control desarmado al salir de la página.'));
  command.setRemote(transport);
  if (audio.supported) setFeedback('idle', 'Activa la escucha para comenzar.');
  void connectVehicle();
}
