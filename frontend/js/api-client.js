export function createApiClient({apiBaseUrl, vehicleId}, fetcher = globalThis.fetch) {
  const blockedCommands = new Set(['GIRAR_IZQUIERDA', 'GIRAR_DERECHA']);
  const base = new URL(apiBaseUrl);
  if ((base.protocol !== 'https:' && base.href !== 'http://127.0.0.1:8081/dev/iot/') || !Number.isSafeInteger(vehicleId) || vehicleId < 1) {
    throw new Error('Configuración inválida de API o vehículo.');
  }
  const vehiclePath = `/vehicles/${vehicleId}`;
  async function request(path, options) {
    const response = await fetcher(new URL(path.replace(/^\//, ''), base), {
      ...options,
      signal: AbortSignal.timeout(4500),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (data === null) throw new Error('La API no devolvió JSON válido.');
    return {status: response.status, data};
  }

  return {
    async loadCatalog() {
      const [vehicle, catalog] = await Promise.all([
        request(vehiclePath),
        request(`${vehiclePath}/commands`),
      ]);
      if (Number(vehicle.data.id_vehiculo) !== vehicleId || !Array.isArray(catalog.data)) {
        throw new Error('Vehículo o catálogo inesperado.');
      }
      const commands = new Map();
      for (const item of catalog.data) {
        const id = Number(item.id_comando);
        const code = String(item.codigo);
        if (Number(item.id_vehiculo) === vehicleId && Number(item.activo) === 1 &&
            Number.isSafeInteger(id) && id > 0 && /^[0-9]+$/.test(code) &&
            typeof item.nombre === 'string' && !blockedCommands.has(item.nombre)) {
          if (commands.has(code)) throw new Error('El catálogo tiene códigos duplicados.');
          commands.set(code, {id, code, name: item.nombre});
        }
      }
      return commands;
    },
    async databaseHealth() {
      const {data} = await request('/health/database');
      return data.status === 'available';
    },
    async send(command) {
      const result = await request(`${vehiclePath}/movements`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({command_id: command.id}),
      });
      if (result.status !== 201 || Number(result.data.id_vehiculo) !== vehicleId ||
          Number(result.data.id_comando) !== command.id || String(result.data.codigo) !== command.code) {
        throw new Error('La respuesta HTTP no coincide con el comando enviado.');
      }
      return result;
    },
  };
}
