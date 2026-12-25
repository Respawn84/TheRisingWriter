# Configurar Ollama para The Rising Writer

Ollama te permite usar modelos de IA en local, **sin coste y sin conexión a internet**. The Rising Writer lo integra como alternativa a la API de Claude.

---

## ¿Qué necesitas?

- **macOS 12+** (Apple Silicon o Intel)
- **~7 GB de espacio libre** para el modelo recomendado (qwen3.5:9b)
- **16 GB de RAM** recomendados (el modelo carga en memoria)

---

## 1. Instalar Ollama

Descarga el instalador oficial desde [ollama.com/download](https://ollama.com/download) y ejecuta el `.pkg`. También puedes instalarlo con Homebrew:

```bash
brew install ollama
```

Verifica la instalación:

```bash
ollama --version
```

---

## 2. Descargar un modelo

El modelo por defecto en la app es `qwen3.5:9b`:

```bash
ollama pull qwen3.5:9b
```

Si va lento en tu Mac, prueba el pequeño y escribe su nombre en la configuración:

```bash
ollama pull qwen3.5:4b
```

Comprueba los modelos instalados en cualquier momento:

```bash
ollama list
```

---

## 3. Arrancar Ollama

Ollama necesita estar corriendo antes de usar la IA en la app. Tienes dos opciones:

**Opción A — Inicio automático (recomendado):**
Al instalar Ollama, la app nativa se añade a tus apps de inicio de sesión. Puedes verla y controlarla desde el icono de la barra de menú.

**Opción B — Arrancar manualmente desde terminal:**

```bash
ollama serve
```

Déjalo corriendo en una ventana de terminal mientras usas The Rising Writer.

Puedes verificar que está activo abriendo en el navegador: `http://localhost:11434` — si responde, está listo.

---

## 4. Configurar en The Rising Writer

1. Abre la app y ve a **IA → Configuración**
2. Elige **Ollama (local, gratis)** en **Corrección**, en **Sinónimos** o en ambos. El resto de acciones tiene su propio selector
3. Ajusta los campos:
   - **URL**: `http://localhost:11434` (no toques esto salvo que uses un servidor remoto)
   - **Modelo**: el nombre exacto que devuelve `ollama list`, por ejemplo `qwen3.5:9b`
   - **Temperatura**: solo afecta a mejorar, expandir y verbos auxiliares. Corrección y sinónimos usan siempre `0`
4. La app comprueba automáticamente si Ollama está activo y muestra los modelos disponibles
5. Haz clic en **Guardar**

---

## Cómo funciona la corrección

- Se envía un párrafo cada vez y nada cambia en tu texto hasta que aceptas los cambios y pulsas **Aplicar aceptados**.
- Los párrafos **sospechosos** (cambia el número de palabras o de signos, o una palabra es muy distinta) se ven destacados y quedan fuera de «Aceptar todo».
- Si Ollama falla se muestra el error. El texto nunca se envía a Claude en su lugar.

Para comparar modelos con frases de ejemplo:

```bash
node test/ollama-real.js qwen3.5:4b
```

---

## 5. Temperatura — qué significa

El slider de temperatura controla el grado de variación en las respuestas:

| Valor | Comportamiento |
|-------|---------------|
| `0.0 – 0.2` | Muy determinista. Respuestas estables |
| `0.3 – 0.5` | Equilibrado. Bueno para revisión y mejora de texto |
| `0.6 – 1.0` | Creativo y variable. Útil para expansión |

---

## Solución de problemas

**«Ollama no detectado. Arráncalo con: ollama serve»**
Ollama no está corriendo. Abre Terminal y ejecuta `ollama serve`, o abre la app Ollama desde tu carpeta de Aplicaciones.

**«El modelo … no está instalado»** u **«Ollama error 404»**
El modelo escrito en la configuración no existe o tiene un nombre incorrecto. Comprueba con `ollama list` que el nombre coincide exactamente con lo que tienes en la app.

**La respuesta tarda mucho**
El modelo está cargando por primera vez en RAM (puede tardar 10-20 segundos). Las llamadas siguientes serán más rápidas.

**Respuestas con asteriscos o formato raro (`**palabra**`)**
La app limpia automáticamente el markdown de las respuestas. Si ves esto, actualiza a la última versión.

---

## Usar Claude y Ollama a la vez

Puedes cambiar de proveedor en cualquier momento desde **IA → Configuración**. Usa Ollama para el día a día y cambia a Claude cuando necesites más calidad en una tarea concreta. Cada proveedor guarda su propia configuración de modelo.
