# Voz IoT

Proyecto independiente para interpretar instrucciones de voz en español, mostrar una propuesta confirmable y registrar comandos con la API IoT.

## Arranque local

Abre `frontend/index.html` con Live Server o ejecuta `python -m http.server 8080 --directory frontend` desde la raíz y visita `http://localhost:8080/`. La interfaz inicial abre en modo local y desarmado.

Para iniciar el servicio auxiliar en PowerShell, ejecuta desde la raíz:

```powershell
Set-Location backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8001
```

Abre [Swagger local](http://127.0.0.1:8001/docs). En Linux usa `.venv/bin/python`. Solo se requiere Python con pip y un navegador con módulos JavaScript. Registra navegador y dispositivo durante las pruebas de micrófono. En teléfono usa HTTPS.

## Integración prevista

- El vehículo 1 es la Carretilla Elevadora IoT. El catálogo se consulta en `GET /vehicles/1/commands`. DETENER se envía por `POST /vehicles/1/movements` con `{"command_id":9}`. El campo `command_id` corresponde a `id_comando`. [Swagger existente](https://vehiculo-iot-ingrid.duckdns.org/docs).
- WSS `wss://vehiculo-iot-ingrid.duckdns.org/ws/vehicles/1`. La prueba previa recibió `initial_state` y `movement` después de HTTP 201 con el hardware desconectado.
- El futuro `POST /voice/interpret` devolverá una propuesta mediante un adaptador de Gemini o Groq. Captura, proveedores y envío de comandos quedan para las siguientes etapas. Las claves van en el entorno de EC2 y GitHub Pages sirve el frontend.
- En CONTROL, voz será una fuente seleccionable junto al joystick, visión y sensores. Se reutilizará el adaptador REST y se cancelará cualquier propuesta pendiente con DETENER al cambiar de fuente.
