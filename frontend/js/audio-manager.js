const normalize = text => text.toLowerCase().normalize('NFD')
  .replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function isWakePhrase(text, wakePhrase) {
  return normalize(text) === normalize(wakePhrase);
}

export function createAudioManager({ wakePhrase, maxDurationMs, onState, onClip, onText, canRecord = () => true }) {
  const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
  const supported = Boolean(globalThis.isSecureContext && Recognition &&
    globalThis.MediaRecorder && navigator.mediaDevices?.getUserMedia);
  let session;

  function stop(message = 'Escucha desactivada.', state = 'idle') {
    const current = session;
    session = undefined;
    if (current) {
      clearTimeout(current.timer);
      clearTimeout(current.restart);
      current.recognition?.abort();
      if (current.recorder?.state === 'recording') current.recorder.stop();
      current.stream?.getTracks().forEach(track => track.stop());
    }
    onState(state, message);
  }

  function fail(message) {
    stop(message, 'error');
  }

  function listen(current) {
    if (session !== current) return;
    const recognition = new Recognition();
    current.recognition = recognition;
    recognition.lang = 'es-MX';
    recognition.continuous = true;
    recognition.interimResults = false;
    let recordAfterRecognition = false;
    const handled = new Set();
    recognition.onstart = () => {
      if (session === current) onState('waiting', `Di «${wakePhrase}».`);
    };
    recognition.onresult = event => {
      if (session !== current || recordAfterRecognition) return;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (!result.isFinal || handled.has(i)) continue;
        handled.add(i);
        const source = result[0].transcript;
        const words = [...source.matchAll(/[\p{L}\p{M}\p{N}]+/gu)];
        const keyword = normalize(wakePhrase).split(' ');
        if (words.length < keyword.length || !keyword.every((word, index) => normalize(words[index][0]) === word)) continue;
        const nextWord = words[keyword.length];
        if (nextWord && onText) {
          onText(source.slice(nextWord.index).trim());
          if (session !== current) return;
        } else if (!nextWord && canRecord()) {
          recordAfterRecognition = true;
          recognition.stop();
          return;
        }
      }
    };
    recognition.onerror = ({error}) => {
      if (session !== current || error === 'no-speech') return;
      if (error === 'not-allowed') {
        // Chrome móvil puede rechazar SpeechRecognition aunque el micrófono tenga permiso.
        // En ese caso grabamos el clip directamente y lo enviamos al intérprete.
        current.directRecording = true;
        recognition.abort();
        void record(current, 'El reconocimiento de voz no está disponible. Habla ahora; grabando directamente.');
        return;
      }
      const messages = {
        'not-allowed': 'El micrófono está bloqueado. Permítelo en el navegador y vuelve a activar la escucha.',
        'service-not-allowed': 'El navegador bloqueó el servicio de reconocimiento de voz.',
        'audio-capture': 'No hay un micrófono disponible. Conéctalo y vuelve a intentarlo.',
        network: 'El servicio de reconocimiento de voz no responde. Revisa tu conexión.',
        'language-not-supported': 'El navegador no admite el reconocimiento en español.',
        aborted: 'La escucha se interrumpió. Puedes activarla de nuevo.',
      };
      fail(messages[error] ?? 'No se pudo continuar con el reconocimiento de voz.');
    };
    recognition.onend = () => {
      if (session !== current) return;
      current.recognition = undefined;
      if (recordAfterRecognition && !current.directRecording) void record(current);
      else current.restart = setTimeout(() => listen(current), 350);
    };
    try {
      recognition.start();
    } catch {
      fail('No se pudo iniciar el reconocimiento de voz.');
    }
  }

  async function record(current, message = 'Frase detectada. Preparando el micrófono…') {
    onState('starting', message);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (session !== current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      current.stream = stream;
      const recorder = new MediaRecorder(stream);
      current.recorder = recorder;
      const chunks = [];
      recorder.ondataavailable = ({data}) => { if (data.size) chunks.push(data); };
      recorder.onerror = () => {
        if (session === current) fail('Falló la grabación del micrófono.');
      };
      recorder.onstop = () => {
        clearTimeout(current.timer);
        stream.getTracks().forEach(track => track.stop());
        if (session !== current) return;
        current.stream = current.recorder = undefined;
        const audio = new Blob(chunks, {type: recorder.mimeType || chunks[0]?.type});
        if (audio.size > 2_000_000) {
          fail('El audio supera 2 MB. Intenta con una frase más corta.');
          return;
        }
        if (audio.size) onClip(audio);
        onState('starting', audio.size ? 'Grabación lista. Volviendo a escuchar…' : 'No se capturó audio.');
        current.restart = setTimeout(() => listen(current), 350);
      };
      recorder.start();
      current.timer = setTimeout(finish, maxDurationMs);
      onState('recording', 'Habla ahora. Estoy grabando tu instrucción.');
    } catch {
      if (session === current) fail('No se pudo grabar. Revisa el permiso del micrófono.');
    }
  }

  function finish() {
    if (session?.recorder?.state !== 'recording') return;
    clearTimeout(session.timer);
    session.recorder.stop();
  }

  return {
    supported,
    start() {
      if (!supported || session) return;
      session = {};
      onState('starting', 'Iniciando la escucha…');
      listen(session);
    },
    finish,
    stop,
  };
}
