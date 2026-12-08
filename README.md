# Baymax

Proyecto independiente para interpretar instrucciones de voz en español, validar una propuesta y registrar comandos con la API IoT.

## Arranque local

Abre `frontend/index.html` con Live Server o ejecuta `python dev_server.py` desde la raíz y visita `http://127.0.0.1:8081/`. La interfaz abre en modo local y desarmado. Pulsa Activar escucha, di «Oye Baymax», espera el aviso y pronuncia una orden. Finaliza manualmente o espera el límite de ocho segundos. El navegador puede usar un servicio remoto para reconocer la frase de activación. El clip grabado se puede reproducir en la página o enviar al proveedor con Interpretar. El resultado de IA es una propuesta. En modo local las órdenes válidas se simulan directamente por voz. En REST se envían directamente las órdenes válidas precedidas por la frase de activación.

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
- `POST /voice/interpret` devuelve una propuesta mediante Gemini o Groq. El envío de comandos queda para la siguiente etapa. Las claves van en el entorno del servicio en EC2 y GitHub Pages sirve el frontend.
- En CONTROL, voz será una fuente seleccionable junto al joystick, visión y sensores. Se reutilizará el adaptador REST y se cancelará cualquier propuesta pendiente con DETENER al cambiar de fuente.

## Configurar interpretación con IA

1. Copia `backend/.env.example` a `backend/.env`.
2. Configura la clave y el modelo de un proveedor gratuito habilitado en tu cuenta. Gemini necesita `GEMINI_API_KEY` y `GEMINI_MODEL` (audio y JSON). Groq necesita `GROQ_API_KEY` y `GROQ_CHAT_MODEL` (salida JSON), además del modelo de transcripción de la plantilla. Consulta [AI Studio](https://aistudio.google.com/apikey) y [Groq Console](https://console.groq.com/keys).
3. Reinicia FastAPI, selecciona el proveedor y graba una instrucción. Para probar desde Swagger, elige el proveedor y adjunta un WAV PCM. Las claves quedan en el servidor.
4. Para teléfono, el frontend y el auxiliar deben servirse por HTTPS. Configura la URL HTTPS de `/voice/interpret` en la etiqueta `baymax-voice-endpoint` de `frontend/index.html` y autoriza el origen exacto en `VOICE_ALLOWED_ORIGINS`. En el proxy limita también la carga de solicitud a 2 MB más un margen para multipart.

El navegador convierte el clip a WAV PCM mono de 16 bits y 16 kHz antes de enviarlo. El servicio es público cuando tiene una URL HTTPS. Limita las solicitudes y comprueba el formato, tamaño y duración del audio antes de consultar IA. Valida la propuesta contra el catálogo activo y devuelve el código real como texto. Las cargas y transcripciones no se guardan como archivos de la aplicación.

Desde `backend/`, ejecuta `.\.venv\Scripts\python.exe -m unittest -v` para verificar el contrato con el catálogo y los proveedores simulados, sin usar cuotas.

## Prueba de interpretación con Groq

Un audio sintético en español de México con «Sube las horquillas» obtuvo HTTP 200, transcripción «Sube las horquillas.», código activo 5 y propuesta de 725 ms. La solicitud completa tardó aproximadamente 7,2 s en esa prueba. El resultado se comprobó contra el catálogo real; la prueba concluyó en la propuesta. Falta repetir el flujo desde el micrófono del navegador.

## Ejecución por voz

En modo local, una orden válida precedida por «Oye Baymax» activa un pulso simulado de 500 a 1000 ms. En modo REST, cada orden validada se envía directamente tras la activación por voz. **DETENER** termina la simulación de inmediato y desarma el control. Una propuesta vencida, un cambio de proveedor, una nueva grabación, un fallo o la página oculta invalidan la propuesta. Para mantener todo simulado, mantén seleccionado **Local**.

## Prueba local de REST y WSS

Con FastAPI activo, ejecuta `python dev_server.py` desde la raíz y abre [Baymax en localhost](http://127.0.0.1:8081/). La API de AWS acepta el origen de GitHub Pages, pero rechaza los orígenes de Live Server y localhost. El servidor de desarrollo escucha solo en loopback y reenvía las rutas necesarias para probar la integración. GitHub Pages usará REST y WSS directos cuando se publique.

Con el hardware desconectado, selecciona **REST** en el selector de modo, espera API y WSS, activa la escucha y pronuncia una orden precedida por «Oye Baymax». Compara la aceptación HTTP con el evento `movement` en el cliente WSS. **DETENER** funciona sin IA. Si hay una escritura en curso, el control se desarma enseguida y la orden de parada queda priorizada tras esa petición o su timeout. Si se pierde la red, el evento o la parada pueden quedar sin confirmar.

La prueba con el cliente WSS independiente recibió `initial_state`, HTTP 201 al enviar una única orden DETENER y un evento `movement` coincidente con vehículo 1, ID 9 y código 9. Aún falta la matriz de pruebas con todas las órdenes por voz.

## Publicación

[Repositorio](https://github.com/Ingriis/Baymax-IoT) · [Frontend en GitHub Pages](https://ingriis.github.io/Baymax-IoT/)

GitHub Pages publica `main` desde la raíz. La portada enlaza a `frontend/` y Jekyll excluye el backend, el servidor de desarrollo y las pruebas. Para activar la interpretación pública, despliega FastAPI detrás de un proxy HTTPS en EC2, configura la URL en la etiqueta `baymax-voice-endpoint` y autoriza el origen `https://ingriis.github.io` en `VOICE_ALLOWED_ORIGINS`. Mantén las claves en el entorno del servidor. CORS controla qué orígenes pueden usar la API desde un navegador. El límite de solicitudes reduce el consumo de la cuota.

## Uso sin desplazamiento

Baymax usa una pantalla. Selecciona **Local** o **REST** en la pantalla principal. El nombre del proveedor abre las opciones de voz. Con el servicio disponible, el clip se interpreta automáticamente al finalizar. El modo Local aplica la propuesta directamente en la simulación. El modo REST envía la orden sin clic adicional. **DETENER** permanece en el encabezado; el indicador de conexión abre los diagnósticos en modo REST.

La página publicada usa el servicio HTTPS en EC2 mediante la ruta `/baymax/voice/interpret`. Caddy quita el prefijo `/baymax` y reenvía la solicitud al FastAPI de Baymax en el puerto local 8001.

## Escucha continua

Puedes decir «Oye Baymax, sube las horquillas» seguido. El navegador reconoce la frase de activación y envía la transcripción de la instrucción. Si dices solo «Oye Baymax», se conserva el flujo de grabación de audio. Tras terminar un pulso local o REST, cancelar o rechazar una solicitud, Baymax vuelve a esperar la frase de activación sin tocar otro botón. DETENER o Desactivar escucha cierran la sesión. La frase seguida requiere actualizar el backend de EC2 a la misma versión del frontend.

Se admiten hasta dos acciones separadas por «y» o «luego» en la misma frase. Se valida la secuencia completa antes de iniciar y se ejecuta una acción a la vez, con DETENER entre pulsos REST. Una orden inválida anula toda la secuencia. DETENER descarta las acciones pendientes.

Con la escucha activa, una frase completa con «Oye Baymax» puede quedar pendiente mientras se interpreta o ejecuta otra. La cola conserva una sola instrucción; DETENER, «Oye Baymax, detente» y los fallos invalidan lo que seguía.
