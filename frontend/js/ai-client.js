const sampleRate = 16000;

export async function encodeWav(blob) {
  const context = new OfflineAudioContext(1, 1, sampleRate);
  const decoded = await context.decodeAudioData(await blob.arrayBuffer());
  const samples = decoded.getChannelData(0);
  if (!samples.length || samples.length > sampleRate * 8) {
    throw new Error('La grabación debe contener audio y durar como máximo ocho segundos.');
  }
  const bytes = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(bytes);
  const writeTag = (offset, tag) => {
    for (let i = 0; i < tag.length; i++) view.setUint8(offset + i, tag.charCodeAt(i));
  };
  writeTag(0, 'RIFF');
  view.setUint32(4, bytes.byteLength - 8, true);
  writeTag(8, 'WAVE');
  writeTag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeTag(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, sample * (sample < 0 ? 32768 : 32767), true);
  }
  return new Blob([bytes], {type: 'audio/wav'});
}

export async function interpretClip({url, provider, blob, transcript, signal}) {
  const body = new FormData();
  body.append('allowed_commands', JSON.stringify([
    'ENCENDER', 'APAGAR', 'AVANZAR', 'RETROCEDER',
    'AVANZAR_IZQUIERDA', 'AVANZAR_DERECHA',
    'RETROCEDER_IZQUIERDA', 'RETROCEDER_DERECHA',
    'SUBIR_HORQUILLAS', 'BAJAR_HORQUILLAS', 'LUCES', 'SONIDO', 'DETENER',
  ]));
  if (transcript) body.append('transcript', transcript);
  else body.append('audio', await encodeWav(blob), 'instruccion.wav');
  body.append('provider', provider);
  const response = await fetch(url, {
    method: 'POST', body, signal,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(typeof result?.detail === 'string' ? result.detail : `Error HTTP ${response.status}.`);
  }
  if (typeof result?.valido !== 'boolean' || typeof result.transcripcion !== 'string') {
    throw new Error('La respuesta de interpretación es inválida.');
  }
  return result;
}
