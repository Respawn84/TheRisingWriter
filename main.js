const { app, BrowserWindow, ipcMain, Menu, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs').promises;
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);
require('dotenv').config();
const { registerOllamaHandlers } = require('./ollama/ipc');
const { DEFAULT_MODEL: DEFAULT_OLLAMA_MODEL } = require('./ollama/client');

let mainWindow;

function createWindow() {
  const isMac = process.platform === 'darwin';

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js')
    },
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 18 }, // centrados en sidebar-traffic-zone de 52px
    backgroundColor: isMac ? '#00000000' : '#1e1e1e',
    transparent: isMac,
    ...(isMac && {
      vibrancy: 'under-window',
      visualEffectState: 'active'
    })
  });

  mainWindow.loadFile('index.html');

  if (process.argv.includes('--dev')) {
    mainWindow.webContents.openDevTools();
  }

  mainWindow.webContents.once('did-finish-load', async () => {
    const props = await readProperties();
    const lastProject = props.lastProject;
    const lastFile = props.lastFile || null;

    if (lastProject) {
      try {
        await fs.access(lastProject);
        mainWindow.webContents.send('restore-session', { projectPath: lastProject, filePath: lastFile });
      } catch {
        // El proyecto ya no existe en disco, ignorar
      }
    }
  });

  createMenu();
}

function createMenu() {
  const template = [
    {
      label: 'Archivo',
      submenu: [
        {
          label: 'Nuevo proyecto...',
          accelerator: 'CmdOrCtrl+Shift+N',
          click: () => mainWindow.webContents.send('new-project')
        },
        { type: 'separator' },
        {
          label: 'Abrir carpeta...',
          accelerator: 'CmdOrCtrl+O',
          click: openProjectFolder
        },
        {
          label: 'Abrir proyecto...',
          accelerator: 'CmdOrCtrl+P',
          click: openProjectFile
        },
        {
          label: 'Cerrar proyecto',
          accelerator: 'CmdOrCtrl+Shift+W',
          click: () => mainWindow.webContents.send('close-project')
        },
        {
          label: 'Reparar proyecto...',
          click: () => mainWindow.webContents.send('repair-project')
        },
        { type: 'separator' },
        {
          label: 'Guardar',
          accelerator: 'CmdOrCtrl+S',
          click: () => mainWindow.webContents.send('save-file')
        },
        { type: 'separator' },
        {
          label: 'Exportar a ePub...',
          accelerator: 'CmdOrCtrl+Shift+E',
          click: () => mainWindow.webContents.send('export-epub')
        },
        { type: 'separator' },
        {
          label: 'Configuración...',
          accelerator: 'CmdOrCtrl+,',
          click: () => mainWindow.webContents.send('show-app-settings')
        },
        { type: 'separator' },
        { role: 'quit', label: 'Salir' }
      ]
    },
    {
      label: 'Editar',
      submenu: [
        { role: 'undo', label: 'Deshacer' },
        { role: 'redo', label: 'Rehacer' },
        { type: 'separator' },
        { role: 'cut', label: 'Cortar' },
        { role: 'copy', label: 'Copiar' },
        { role: 'paste', label: 'Pegar' },
        { role: 'selectAll', label: 'Seleccionar todo' },
        { type: 'separator' },
        {
          label: 'Buscar y Reemplazar...',
          accelerator: 'CmdOrCtrl+F',
          click: () => mainWindow.webContents.send('show-find-replace')
        }
      ]
    },
    {
      label: 'Ver',
      submenu: [
        { role: 'reload', label: 'Recargar' },
        { role: 'toggleDevTools', label: 'Herramientas' },
        { type: 'separator' },
        { role: 'resetZoom', label: 'Zoom normal' },
        { role: 'zoomIn', label: 'Acercar' },
        { role: 'zoomOut', label: 'Alejar' }
      ]
    },
    {
      label: 'IA',
      submenu: [
        {
          label: 'Configuración...',
          accelerator: 'CmdOrCtrl+Shift+I',
          click: () => mainWindow.webContents.send('show-ai-config')
        },
        {
          label: 'Prompts...',
          click: () => mainWindow.webContents.send('show-prompts-config')
        },
        {
          label: 'Estadísticas...',
          accelerator: 'CmdOrCtrl+Shift+U',
          click: () => mainWindow.webContents.send('show-usage-stats')
        },
        {
          label: 'Costes de la API...',
          click: () => mainWindow.webContents.send('show-cost-report')
        }
      ]
    },
    {
      label: 'Git',
      submenu: [
        {
          label: 'Commit y Push...',
          accelerator: 'CmdOrCtrl+Shift+G',
          click: () => mainWindow.webContents.send('show-git-commit')
        },
        { type: 'separator' },
        {
          label: 'Pull',
          click: () => mainWindow.webContents.send('git-pull-request')
        }
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function openProjectFolder() {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory'],
    title: 'Seleccionar carpeta del proyecto'
  });

  if (!result.canceled && result.filePaths.length > 0) {
    const projectPath = result.filePaths[0];
    await saveLastProject(projectPath);
    mainWindow.webContents.send('project-folder-opened', projectPath);
  }
}

async function openProjectFile() {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    title: 'Seleccionar fichero del proyecto',
  },
  [{ name: 'Fichero de Proyecto', extensions: ['json'] }] //Filtro de extensiones
);

  if (!result.canceled && result.filePaths.length > 0) {
    const projectPath = result.filePaths[0];
    await saveLastProject(projectPath);
    mainWindow.webContents.send('project-file-opened', projectPath);
  }
}

// === IPC HANDLERS - SISTEMA DE ARCHIVOS ===

ipcMain.handle('read-directory', async (event, dirPath) => {
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    const filteredEntries = entries.filter(e => !e.name.startsWith('.'));
    
    const items = await Promise.all(
      filteredEntries.map(async (entry) => {
        const fullPath = path.join(dirPath, entry.name);
        const stats = await fs.stat(fullPath);
        
        return {
          name: entry.name,
          path: fullPath,
          isDirectory: entry.isDirectory(),
          isFile: entry.isFile(),
          size: stats.size,
          modified: stats.mtime
        };
      })
    );

    return items.sort((a, b) => {
      if (a.isDirectory && !b.isDirectory) return -1;
      if (!a.isDirectory && b.isDirectory) return 1;
      return a.name.localeCompare(b.name);
    });
  } catch (error) {
    console.error('Error leyendo directorio:', error);
    return [];
  }
});

ipcMain.handle('read-file', async (event, filePath) => {
  try {
    const content = await fs.readFile(filePath, 'utf-8');
    return { success: true, content, path: filePath };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('save-file', async (event, filePath, content) => {
  try {
    await fs.writeFile(filePath, content, 'utf-8');
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('open-folder-dialog', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory'],
    title: 'Seleccionar carpeta'
  });

  return result.canceled ? { success: false } : { success: true, path: result.filePaths[0] };
});

ipcMain.handle('create-folder', async (event, folderPath, folderName) => {
  try {
    const newPath = path.join(folderPath, folderName);
    await fs.mkdir(newPath, { recursive: false });
    return { success: true, path: newPath };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('create-file', async (event, filePath, fileName) => {
  try {
    const newPath = path.join(filePath, fileName);
    await fs.writeFile(newPath, '', 'utf-8');
    return { success: true, path: newPath };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('rename-item', async (event, oldPath, newName) => {
  try {
    const newPath = path.join(path.dirname(oldPath), newName);
    await fs.rename(oldPath, newPath);
    return { success: true, path: newPath };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('delete-item', async (event, itemPath) => {
  try {
    const stats = await fs.stat(itemPath);
    if (stats.isDirectory()) {
      await fs.rm(itemPath, { recursive: true, force: true });
    } else {
      await fs.unlink(itemPath);
    }
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('move-item', async (event, itemPath, destinationFolder) => {
  try {
    const fileName = path.basename(itemPath);
    const newPath = path.join(destinationFolder, fileName);
    
    if (path.dirname(itemPath) === destinationFolder) {
      return { success: false, error: 'El destino es el mismo que el origen' };
    }
    
    try {
      await fs.access(newPath);
      return { success: false, error: 'Ya existe un elemento con ese nombre en el destino' };
    } catch {
      // No existe, podemos mover
    }
    
    await fs.rename(itemPath, newPath);
    return { success: true, path: newPath };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

ipcMain.handle('list-folders', async (event, dirPath) => {
  try {
    const folders = [];
    
    // Función recursiva para obtener todas las carpetas
    async function scanDirectory(dir, level = 0) {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      
      for (const entry of entries) {
        if (entry.isDirectory() && !entry.name.startsWith('.')) {
          const fullPath = path.join(dir, entry.name);
          const indent = '-'.repeat(level);
          folders.push({
            name: `${indent}📁 ${entry.name}`,
            path: fullPath,
            level
          });
          // Recursivamente escanear subcarpetas
          await scanDirectory(fullPath, level + 1);
        }
      }
    }
    
    // Agregar raíz primero
    folders.unshift({ name: '📁 Raíz del proyecto', path: dirPath, level: 0 });
    
    // Escanear todas las subcarpetas
    await scanDirectory(dirPath, 1);
    
    return folders;
  } catch (error) {
    console.error('Error listando carpetas:', error);
    return [];
  }
});


// === IPC HANDLERS - GESTION DE PROYECTOS ===
// Handler: Cargar o crear proyecto JSON
ipcMain.handle('load-or-create-project', async (event, dirPath) => {
  try {
    if (!dirPath.endsWith('.json')) {
      // Buscar cualquier .json en la raíz de la carpeta que tenga estructura de proyecto
      const entries = await fs.readdir(dirPath, { withFileTypes: true });
      const jsonFiles = entries.filter(e => e.isFile() && e.name.endsWith('.json'));
      let found = null;
      for (const f of jsonFiles) {
        try {
          const raw = await fs.readFile(path.join(dirPath, f.name), 'utf-8');
          const parsed = JSON.parse(raw);
          if (parsed.version && parsed.configuracion) { found = f.name; break; }
        } catch { /* ignorar ficheros JSON no válidos */ }
      }
      const projectName = path.basename(dirPath);
      dirPath = path.join(dirPath, found || `${projectName}.json`);
    }
    
    const jsonPath = dirPath; // Ahora se pasa directamente la ruta del fichero JSON
    // Intentar leer el JSON existente
    try {
      const content = await fs.readFile(jsonPath, 'utf-8');
      const data = JSON.parse(content);
      return { 
        success: true, 
        path: jsonPath, 
        data: data,
        existed: true 
      };
    } catch (readError) {
      // No existe, crear uno nuevo
      const emptyProject = {
        version: "1.0",
        proyecto: {
          titulo: "",
          autor: "",
          fecha: new Date().toISOString().split('T')[0],
          saga: "",
          fechaPrevista: "",
          rutaPortada: ""
        },
        configuracion: {
          directorios: {
            capitulos: { ruta: "", compilar: true },
            personajes: { ruta: "", compilar: false },
            tramas: { ruta: "", compilar: false },
            mundo: { ruta: "", compilar: false },
            papelera: { ruta: "", compilar: false },
            otros: []
          },
          compilarDirectorios: [],
          omitirEscenas: []
        }
      };
      
      await fs.writeFile(jsonPath, JSON.stringify(emptyProject, null, 2), 'utf-8');
      
      return { 
        success: true, 
        path: jsonPath, 
        data: emptyProject,
        existed: false 
      };
    }
  } catch (error) {
    return { success: false, error: error.message };
  }
});

// Handler: Calcular estadísticas de capítulo
ipcMain.handle('calculate-chapter-stats', async (event, folderPath) => {
  try {
    const entries = await fs.readdir(folderPath, { withFileTypes: true });
    const txtFiles = entries.filter(e => e.isFile() && !e.name.startsWith('.') && e.name.endsWith('.txt'));

    let totalWords = 0;
    for (const file of txtFiles) {
      const content = await fs.readFile(path.join(folderPath, file.name), 'utf-8');
      const trimmed = content.trim();
      totalWords += trimmed === '' ? 0 : trimmed.split(/\s+/).length;
    }

    const scenes = txtFiles.length;
    const avgWordsPerScene = scenes > 0 ? Math.round(totalWords / scenes) : 0;

    return { success: true, scenes, totalWords, avgWordsPerScene };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

// Handler: Calcular frecuencia de palabras de un capítulo
ipcMain.handle('calculate-word-frequency', async (event, folderPath, minLetters = 4) => {
  try {
    const min = Math.max(1, Math.floor(minLetters));
    const entries = await fs.readdir(folderPath, { withFileTypes: true });
    const txtFiles = entries
      .filter(e => e.isFile() && !e.name.startsWith('.') && e.name.endsWith('.txt'))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));

    const freq = {};
    for (const file of txtFiles) {
      const content = await fs.readFile(path.join(folderPath, file.name), 'utf-8');
      const words = content
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z\s'-]/g, ' ')
        .split(/\s+/);
      for (const w of words) {
        const clean = w.replace(/^['-]+|['-]+$/g, '');
        if (clean.length >= min) {
          freq[clean] = (freq[clean] || 0) + 1;
        }
      }
    }

    const sorted = Object.entries(freq)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es'))
      .map(([word, count]) => ({ word, count }));

    return { success: true, words: sorted };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

// Handler: Crear nuevo proyecto con estructura de carpetas
ipcMain.handle('create-new-project', async (event, { parentPath, folderName, titulo, autor }) => {
  try {
    const projectPath = path.join(parentPath, folderName);

    // Verificar que no existe ya
    try {
      await fs.access(projectPath);
      return { success: false, error: 'Ya existe una carpeta con ese nombre en la ruta seleccionada.' };
    } catch { /* no existe, continuar */ }

    // Crear carpeta raíz y subcarpetas
    await fs.mkdir(projectPath, { recursive: true });
    await fs.mkdir(path.join(projectPath, 'capitulos'));
    await fs.mkdir(path.join(projectPath, 'personajes'));
    await fs.mkdir(path.join(projectPath, 'tramas'));
    await fs.mkdir(path.join(projectPath, 'mundo'));

    // Nombre del fichero JSON igual que la carpeta
    const jsonName = folderName.replace(/\s+/g, '-').toLowerCase() + '.json';
    const jsonPath = path.join(projectPath, jsonName);

    const projectData = {
      version: "1.0",
      proyecto: {
        titulo: titulo || folderName,
        autor: autor || "",
        fecha: new Date().toISOString().split('T')[0],
        saga: "",
        fechaPrevista: "",
        rutaPortada: ""
      },
      configuracion: {
        directorios: {
          capitulos: { ruta: path.join(projectPath, 'capitulos'), compilar: true },
          personajes: { ruta: path.join(projectPath, 'personajes'), compilar: false },
          tramas: { ruta: path.join(projectPath, 'tramas'), compilar: false },
          mundo: { ruta: path.join(projectPath, 'mundo'), compilar: false },
          papelera: { ruta: "", compilar: false },
          otros: []
        },
        compilarDirectorios: [],
        omitirEscenas: []
      },
      metadatos: {},
      metadatosTramas: {}
    };

    await fs.writeFile(jsonPath, JSON.stringify(projectData, null, 2), 'utf-8');

    return { success: true, jsonPath, projectPath };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

// Handler: Guardar último fichero abierto
ipcMain.handle('save-last-file', async (event, filePath) => {
  await saveLastFile(filePath);
  return { success: true };
});

// Handler: Guardar proyecto JSON
ipcMain.handle('save-project-json', async (event, jsonPath, data) => {
  try {
    await fs.writeFile(jsonPath, JSON.stringify(data, null, 2), 'utf-8');
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

// Handler: Marcar directorio
ipcMain.handle('mark-directory', async (event, jsonPath, dirPath, tipo) => {
  try {
    // Leer JSON actual
    const content = await fs.readFile(jsonPath, 'utf-8');
    const data = JSON.parse(content);
    
    // Actualizar directorio según tipo
    if (tipo === 'otro') {
      // Agregar a array de otros
      if (!data.configuracion.directorios.otros) {
        data.configuracion.directorios.otros = [];
      }
      
      // Verificar si ya existe
      const exists = data.configuracion.directorios.otros.find(d => d.ruta === dirPath);
      if (!exists) {
        data.configuracion.directorios.otros.push({
          ruta: dirPath,
          mostrar: true
        });
      }
    } else {
      // Actualizar tipo específico
      if (!data.configuracion.directorios[tipo]) {
        data.configuracion.directorios[tipo] = { ruta: "", compilar: false };
      }
      data.configuracion.directorios[tipo].ruta = dirPath;
    }
    
    // Guardar
    await fs.writeFile(jsonPath, JSON.stringify(data, null, 2), 'utf-8');
    
    return { success: true, data: data };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

// Handler: Desmarcar directorio
ipcMain.handle('unmark-directory', async (event, jsonPath, dirPath) => {
  try {
    const content = await fs.readFile(jsonPath, 'utf-8');
    const data = JSON.parse(content);
    
    // Buscar y limpiar en tipos específicos
    const tipos = ['capitulos', 'personajes', 'tramas', 'mundo', 'papelera'];
    for (const tipo of tipos) {
      if (data.configuracion.directorios[tipo]?.ruta === dirPath) {
        data.configuracion.directorios[tipo].ruta = "";
      }
    }
    
    // Quitar de array otros
    if (data.configuracion.directorios.otros) {
      data.configuracion.directorios.otros = data.configuracion.directorios.otros.filter(
        d => d.ruta !== dirPath
      );
    }
    
    // Guardar
    await fs.writeFile(jsonPath, JSON.stringify(data, null, 2), 'utf-8');
    
    return { success: true, data: data };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

// Handler: Obtener tipo de directorio
ipcMain.handle('get-directory-type', async (event, jsonPath, dirPath) => {
  try {
    const content = await fs.readFile(jsonPath, 'utf-8');
    const data = JSON.parse(content);
    
    // Buscar en tipos específicos
    const tipos = ['capitulos', 'personajes', 'tramas', 'mundo', 'papelera'];
    for (const tipo of tipos) {
      if (data.configuracion.directorios[tipo]?.ruta === dirPath) {
        return { success: true, type: tipo };
      }
    }
    
    // Buscar en otros
    if (data.configuracion.directorios.otros) {
      const found = data.configuracion.directorios.otros.find(d => d.ruta === dirPath);
      if (found) {
        return { success: true, type: 'otro' };
      }
    }
    
    return { success: true, type: null };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

// === IPC HANDLERS - CLAUDE AI ===

const PRICING_FILE = path.join(app.getPath('userData'), 'pricing.json');
const LOG_FILE = path.join(app.getPath('userData'), 'usage.log');
const TRACE_LOG_FILE = path.join(app.getPath('userData'), 'ai-trace.log');
const AI_CONFIG_FILE = path.join(app.getPath('userData'), 'ai-config.json');
const PROMPTS_CONFIG_FILE = path.join(app.getPath('userData'), 'prompts-config.json');
const API_BALANCE_FILE = path.join(app.getPath('userData'), 'api-balance.json');

const DEFAULT_MODEL = 'claude-sonnet-4-20250514';

// System prompts por defecto de cada acción de IA. Se usan si el usuario no
// ha guardado los suyos propios en PROMPTS_CONFIG_FILE (editable desde
// IA → Prompts...). Distintos modelos responden distinto a las mismas
// instrucciones, de ahí que sean personalizables por el usuario.
const DEFAULT_PROMPTS = {
  corregir: 'Eres un corrector ortotipográfico de textos literarios en español. ' +
    'Corrige ÚNICAMENTE ortografía, acentuación, puntuación y tipografía ' +
    '(comillas, rayas de diálogo, espacios, guiones). NO cambies palabras, ' +
    'vocabulario, estilo ni estructura. Tu respuesta debe contener EXCLUSIVAMENTE ' +
    'el texto corregido: sin comentarios, sin explicaciones, sin preámbulos y sin ' +
    'comillas que lo envuelvan. Si el texto no contiene ningún error, devuélvelo ' +
    'exactamente igual, carácter por carácter. ' +
    'Si el texto tiene varias líneas, corrige cada línea de forma independiente sin fusionarlas, ' +
    'dividirlas ni eliminarlas: la salida debe tener exactamente el mismo número de líneas que la ' +
    'entrada, en el mismo orden. ' +
    'PROHIBIDO usar asteriscos, guiones bajos, markdown ni ningún marcador para señalar cambios. ' +
    'Devuelve texto plano, sin formato adicional de ningún tipo.',
  sinonimos: 'Eres un diccionario de sinónimos en español. Responde solo con una lista ' +
    'numerada de 5 sinónimos, sin explicaciones ni texto adicional.',
  mejorar: 'Eres un editor literario. Mejora el texto del usuario manteniendo su estilo, ' +
    'voz y significado. Responde EXCLUSIVAMENTE con el texto mejorado, sin comentarios ' +
    'ni preámbulos.',
  expandir: 'Eres un escritor que amplía textos con más detalle, manteniendo el estilo y la ' +
    'coherencia. Responde EXCLUSIVAMENTE con el texto expandido, sin comentarios ni preámbulos.'
};

// Lee los prompts de IA. Para cada acción, usa el valor guardado por el
// usuario si existe y no está vacío; si no, cae al valor por defecto.
async function readPromptsConfig() {
  let stored = {};
  try {
    stored = JSON.parse(await fs.readFile(PROMPTS_CONFIG_FILE, 'utf-8'));
  } catch {
    stored = {};
  }
  const prompts = {};
  for (const action of Object.keys(DEFAULT_PROMPTS)) {
    prompts[action] = (stored[action] && stored[action].trim()) || DEFAULT_PROMPTS[action];
  }
  return prompts;
}

// Lee la configuración de IA (clave + modelo). La clave del fichero tiene
// prioridad; si no existe, se usa la variable de entorno ANTHROPIC_API_KEY.
async function readAIConfig() {
  let stored = {};
  try {
    stored = JSON.parse(await fs.readFile(AI_CONFIG_FILE, 'utf-8'));
  } catch {
    stored = {};
  }
  // Configuración anterior al selector por tarea: el modelo por defecto de
  // entonces (qwen2.5) se sustituye por el actual.
  if (stored.correctionProvider === undefined && stored.ollamaModel === 'qwen2.5:7b-instruct') {
    stored.ollamaModel = DEFAULT_OLLAMA_MODEL;
  }
  return {
    apiKey: stored.apiKey || process.env.ANTHROPIC_API_KEY || '',
    model: stored.model || DEFAULT_MODEL,
    // Proveedor: 'claude' (API Anthropic) u 'ollama' (local).
    // Es el general: corrección y sinónimos tienen el suyo propio.
    provider: stored.provider || 'claude',
    correctionProvider: stored.correctionProvider || stored.provider || 'claude',
    synonymsProvider: stored.synonymsProvider || stored.provider || 'claude',
    ollamaUrl: stored.ollamaUrl || 'http://localhost:11434',
    ollamaModel: stored.ollamaModel || DEFAULT_OLLAMA_MODEL,
    ollamaTemperature: stored.ollamaTemperature !== undefined ? parseFloat(stored.ollamaTemperature) : 0.2,
    // Timeout de la petición de chat a Ollama, en segundos. Modelos más grandes
    // (7B, 14B...) pueden tardar más de los 120s por defecto en máquinas modestas.
    ollamaTimeout: stored.ollamaTimeout !== undefined ? parseInt(stored.ollamaTimeout, 10) : 120,
    // Modo de envío del corrector ortotipográfico: 'full' (toda la escena en una
    // llamada) o 'fragments' (por lotes de fragmentLines líneas). Aplica a ambos
    // proveedores por igual.
    sendMode: stored.sendMode === 'full' ? 'full' : 'fragments',
    fragmentLines: stored.fragmentLines !== undefined ? parseInt(stored.fragmentLines, 10) : 20
  };
}
const PROPERTIES_FILE = path.join(
  app.isPackaged ? path.dirname(app.getPath('exe')) : __dirname,
  'rising-writer.properties'
);

ipcMain.handle('get-api-key', async () => {
  const { apiKey } = await readAIConfig();
  return apiKey;
});

ipcMain.handle('get-ai-config', async () => {
  return await readAIConfig();
});

ipcMain.handle('save-ai-config', async (event, { apiKey, model, provider, correctionProvider, synonymsProvider, ollamaUrl, ollamaModel, ollamaTemperature, ollamaTimeout, sendMode, fragmentLines }) => {
  try {
    await fs.writeFile(
      AI_CONFIG_FILE,
      JSON.stringify({
        apiKey: apiKey || '',
        model: model || DEFAULT_MODEL,
        provider: provider || 'claude',
        correctionProvider: correctionProvider || provider || 'claude',
        synonymsProvider: synonymsProvider || provider || 'claude',
        ollamaUrl: ollamaUrl || 'http://localhost:11434',
        ollamaModel: ollamaModel || DEFAULT_OLLAMA_MODEL,
        ollamaTemperature: ollamaTemperature !== undefined ? parseFloat(ollamaTemperature) : 0.2,
        ollamaTimeout: ollamaTimeout !== undefined ? parseInt(ollamaTimeout, 10) : 120,
        sendMode: sendMode === 'full' ? 'full' : 'fragments',
        fragmentLines: fragmentLines !== undefined ? parseInt(fragmentLines, 10) : 20
      }, null, 2)
    );
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

// Devuelve tanto los prompts activos (guardados o por defecto) como los
// valores por defecto, para que el modal pueda ofrecer "Restaurar por defecto".
ipcMain.handle('get-prompts-config', async () => {
  return { prompts: await readPromptsConfig(), defaults: DEFAULT_PROMPTS };
});

ipcMain.handle('save-prompts-config', async (event, prompts) => {
  try {
    const toSave = {};
    for (const action of Object.keys(DEFAULT_PROMPTS)) {
      toSave[action] = (prompts && prompts[action]) || '';
    }
    await fs.writeFile(PROMPTS_CONFIG_FILE, JSON.stringify(toSave, null, 2));
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

// Lee el saldo restante configurado manualmente por el usuario (ver «Saldo
// restante» en Costes de la API). balance:null significa que no se ha
// configurado todavía, y por tanto no se resta nada tras cada petición.
async function readApiBalance() {
  try {
    const stored = JSON.parse(await fs.readFile(API_BALANCE_FILE, 'utf-8'));
    return {
      balance: typeof stored.balance === 'number' ? stored.balance : null,
      warnThreshold: typeof stored.warnThreshold === 'number' ? stored.warnThreshold : 0,
      updatedAt: stored.updatedAt || null
    };
  } catch {
    return { balance: null, warnThreshold: 0, updatedAt: null };
  }
}

ipcMain.handle('get-api-balance', async () => {
  return await readApiBalance();
});

// Guardar el saldo marca un nuevo punto de referencia (updatedAt): a partir
// de aquí se resta el coste de cada petición y las estadísticas de coste
// acumulado (Estadísticas de Uso) se recalculan solo desde este instante.
ipcMain.handle('save-api-balance', async (event, { balance, warnThreshold }) => {
  try {
    const data = {
      balance: parseFloat(balance) || 0,
      warnThreshold: parseFloat(warnThreshold) || 0,
      updatedAt: new Date().toISOString()
    };
    await fs.writeFile(API_BALANCE_FILE, JSON.stringify(data, null, 2));
    return { success: true, ...data };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

// Resta el coste de una petición real a Claude del saldo configurado. Si no
// hay saldo configurado, no hace nada (no hay referencia de la que restar).
// Avisa al renderer solo al cruzar el umbral hacia abajo, no en cada
// petición mientras el saldo se mantiene por debajo.
async function applyApiBalanceDeduction(cost) {
  const { balance, warnThreshold, updatedAt } = await readApiBalance();
  if (balance === null) return;
  const before = balance;
  const after = before - cost;
  await fs.writeFile(API_BALANCE_FILE, JSON.stringify({ balance: after, warnThreshold, updatedAt }, null, 2));
  if (warnThreshold > 0 && before > warnThreshold && after <= warnThreshold) {
    mainWindow?.webContents.send('low-api-balance', { balance: after, warnThreshold });
  }
}

ipcMain.handle('get-pricing', async () => {
  try {
    const data = await fs.readFile(PRICING_FILE, 'utf-8');
    return JSON.parse(data);
  } catch {
    return { inputPrice: 3.0, outputPrice: 15.0 };
  }
});

ipcMain.handle('save-pricing', async (event, pricing) => {
  try {
    await fs.writeFile(PRICING_FILE, JSON.stringify(pricing, null, 2));
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

async function calculateCost(inputTokens, outputTokens) {
  try {
    const { inputPrice, outputPrice } = JSON.parse(await fs.readFile(PRICING_FILE, 'utf-8'));
    return (inputTokens / 1000000) * inputPrice + (outputTokens / 1000000) * outputPrice;
  } catch {
    return (inputTokens / 1000000) * 3.0 + (outputTokens / 1000000) * 15.0;
  }
}

async function logTransaction(action, inputTokens, outputTokens, cost) {
  const tx = { timestamp: new Date().toISOString(), action, inputTokens, outputTokens, cost };
  try {
    await fs.appendFile(LOG_FILE, JSON.stringify(tx) + '\n');
  } catch (error) {
    console.error('Error logging:', error);
  }
}

// Traza legible de cada petición a la IA: texto enviado y respuesta completa.
async function logAITrace({ action, model, sentText, response, inputTokens, outputTokens, cost }) {
  const entry =
    `===== ${new Date().toISOString()} | ${action} | ${model} =====\n` +
    `--- ENVIADO ---\n${sentText}\n` +
    `--- RESPUESTA ---\n${response}\n` +
    `--- tokens: in=${inputTokens} out=${outputTokens} coste=$${cost.toFixed(6)} ---\n\n`;
  try {
    await fs.appendFile(TRACE_LOG_FILE, entry);
  } catch (error) {
    console.error('Error escribiendo traza IA:', error);
  }
}

ipcMain.handle('get-usage-stats', async () => {
  try {
    const data = await fs.readFile(LOG_FILE, 'utf-8');
    const txs = data.trim().split('\n').filter(l => l).map(l => JSON.parse(l));

    // Los totales se recalculan solo desde la última vez que se fijó el saldo
    // (ver «Saldo restante» en Costes de la API): el log histórico completo
    // sigue intacto y accesible vía «Ver Log», pero el acumulado mostrado aquí
    // se reinicia con cada actualización de saldo en vez de crecer sin límite.
    const { updatedAt } = await readApiBalance();
    const sinceRebase = updatedAt
      ? txs.filter(t => new Date(t.timestamp).getTime() >= new Date(updatedAt).getTime())
      : txs;

    return {
      totalInputTokens: sinceRebase.reduce((s, t) => s + t.inputTokens, 0),
      totalOutputTokens: sinceRebase.reduce((s, t) => s + t.outputTokens, 0),
      totalCost: sinceRebase.reduce((s, t) => s + t.cost, 0),
      recentTransactions: txs.slice(-10).reverse()
    };
  } catch {
    return { totalInputTokens: 0, totalOutputTokens: 0, totalCost: 0, recentTransactions: [] };
  }
});

ipcMain.handle('open-log-file', async () => {
  try {
    await shell.openPath(LOG_FILE);
  } catch (error) {
    console.error('Error abriendo log:', error);
  }
});

ipcMain.handle('open-ai-trace-log', async () => {
  try {
    // Garantizar que el fichero existe antes de abrirlo (aún sin peticiones).
    await fs.appendFile(TRACE_LOG_FILE, '');
    await shell.openPath(TRACE_LOG_FILE);
  } catch (error) {
    console.error('Error abriendo traza IA:', error);
  }
});

// Construye el objeto de peticiones (system + user) para cada acción a partir
// de los prompts configurados por el usuario (o los valores por defecto).
// Compartido entre el proveedor Claude y el proveedor Ollama.
function buildPromptRequests(prompts, selectedText) {
  return {
    corregir: {
      system: prompts.corregir,
      user: selectedText
    },
    sinonimos: {
      system: prompts.sinonimos,
      user: `Palabra o expresión: "${selectedText}"`
    },
    mejorar: {
      system: prompts.mejorar,
      user: selectedText
    },
    expandir: {
      system: prompts.expandir,
      user: selectedText
    }
  };
}

ipcMain.handle('call-claude', async (event, { selectedText, action, maxTokens }) => {
  try {
    const config = await readAIConfig();
    // Los system prompts son configurables por el usuario en IA → Prompts...
    // y se comparten entre el proveedor Claude y el proveedor Ollama.
    const prompts = await readPromptsConfig();

    // Corrección y sinónimos con Ollama tienen su propio canal, con JSON
    // validado (ollama/ipc.js): aquí solo llegan si usan Claude.
    const taskProvider = {
      corregir: config.correctionProvider,
      sinonimos: config.synonymsProvider
    }[action];
    if (taskProvider === 'ollama') {
      return { success: false, error: 'Esta tarea está configurada para Ollama.' };
    }

    if (!taskProvider && config.provider === 'ollama') {
      return await callOllama({ selectedText, action, config, prompts });
    }

    // === Proveedor Claude ===
    const { apiKey, model } = config;
    if (!apiKey) {
      return { success: false, error: 'API Key no configurada. Ábrela en IA → Configuración.' };
    }

    const Anthropic = require('@anthropic-ai/sdk');
    const client = new Anthropic({ apiKey });

    const req = buildPromptRequests(prompts, selectedText)[action] || { system: undefined, user: selectedText };

    const message = await client.messages.create({
      model,
      max_tokens: maxTokens || 2000,
      system: req.system,
      messages: [{ role: 'user', content: req.user }]
    });

    const response = message.content[0].text.trim();
    const { input_tokens, output_tokens } = message.usage;
    const cost = await calculateCost(input_tokens, output_tokens);

    await logTransaction(action, input_tokens, output_tokens, cost);
    await logAITrace({
      action, model,
      sentText: req.user,
      response,
      inputTokens: input_tokens,
      outputTokens: output_tokens,
      cost
    });
    await applyApiBalanceDeduction(cost);

    return { success: true, response, inputTokens: input_tokens, outputTokens: output_tokens, cost };
  } catch (error) {
    console.error('Error Claude:', error);
    return { success: false, error: error.message };
  }
});

// Elimina marcadores markdown que los modelos locales añaden aunque se les prohíba.
// Solo quita el formato (**/*/__ alrededor de palabras); no toca el contenido.
function stripMarkdown(text) {
  return text
    .replace(/\*\*(.+?)\*\*/gs, '$1')   // **negrita**
    .replace(/__(.+?)__/gs, '$1')        // __negrita__
    .replace(/\*(.+?)\*/gs, '$1')        // *cursiva*
    .replace(/_(.+?)_/gs, '$1');         // _cursiva_
}

// Ping de disponibilidad + llamada de chat a Ollama. Compartido por callOllama
// (corrector, con prompts configurables) y detect-auxiliary-verbs (prompt fijo).
async function chatWithOllama({ baseUrl, model, temperature, timeoutMs, messages }) {
  try {
    const ping = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(3000) });
    if (!ping.ok) throw new Error('ping failed');
  } catch {
    return {
      success: false,
      error: `Ollama no responde en ${baseUrl}. Arráncalo con: ollama serve`
    };
  }

  let res;
  try {
    res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages,
        stream: false,
        options: { temperature: temperature !== undefined ? temperature : 0.2 }
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      return {
        success: false,
        error: `Ollama no respondió en ${timeoutMs / 1000}s. El modelo «${model}» puede necesitar más tiempo: ` +
          `sube el timeout en IA → Configuración.`
      };
    }
    throw error;
  }

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    return { success: false, error: `Ollama error ${res.status}: ${body}` };
  }

  const data = await res.json();
  return {
    success: true,
    content: (data.message?.content || '').trim(),
    inputTokens: data.prompt_eval_count || 0,
    outputTokens: data.eval_count || 0
  };
}

async function callOllama({ selectedText, action, config, prompts }) {
  const { ollamaUrl, ollamaModel, ollamaTemperature, ollamaTimeout } = config;
  const baseUrl = ollamaUrl || 'http://localhost:11434';
  const timeoutMs = (ollamaTimeout !== undefined ? ollamaTimeout : 120) * 1000;

  const req = buildPromptRequests(prompts, selectedText)[action] || { system: undefined, user: selectedText };

  const messages = [];
  if (req.system) messages.push({ role: 'system', content: req.system });
  messages.push({ role: 'user', content: req.user });

  const result = await chatWithOllama({ baseUrl, model: ollamaModel, temperature: ollamaTemperature, timeoutMs, messages });
  if (!result.success) return result;

  const response = stripMarkdown(result.content);

  await logAITrace({
    action, model: ollamaModel,
    sentText: req.user,
    response,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    cost: 0
  });

  return {
    success: true,
    response,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    cost: 0
  };
}

// === Detección de verbos auxiliares para el panel de revisión pre-editorial ===
// Respeta el proveedor configurado (Claude u Ollama), igual que el corrector.
// Con Ollama se dispara automáticamente en segundo plano al guardar; con
// Claude requiere un clic explícito del usuario (ver 'manual' en
// renderer/editorialReview.js) para no facturar en cada guardado sin avisar.
const AUXILIARY_VERBS_SYSTEM_PROMPT = `Eres un asistente de análisis lingüístico en español. Se te da un fragmento de texto narrativo. Identifica ÚNICAMENTE construcciones de DOS verbos donde uno funciona como auxiliar del otro (perífrasis verbales):
- Tiempos compuestos con "haber" + participio: "había llegado", "he comido", "habían salido".
- Voz pasiva con "ser" + participio: "fue construido", "era esperado por todos".
- Perífrasis de gerundio con "estar" + gerundio: "estaba corriendo", "está lloviendo".
- Perífrasis modales/aspectuales: "poder"/"deber"/"soler"/"ir a" + infinitivo: "podía hacer", "debía irse", "solía visitar", "iba a llover".

NO incluyas verbos simples conjugados en una sola palabra funcional, aunque sean de uso muy común: "caminaba", "decidió", "se acercó", "corrió", "llegó", "era" (salvo cuando va seguido de un participio en construcción pasiva, como "era esperado"). Si no ves CLARAMENTE dos verbos juntos en relación auxiliar+principal, no lo incluyas.

Devuelve ÚNICAMENTE un JSON con este formato exacto, sin texto adicional, sin explicaciones y sin bloques de código markdown. No pienses en voz alta, no muestres borradores ni correcciones ("espera, reviso de nuevo", "sé más precisa"...): analiza en silencio y escribe solo el JSON final, una única vez.
{"matches": ["fragmento exacto tal como aparece en el texto", ...]}

Si no encuentras ninguna, devuelve {"matches": []}.`;

// Extrae todas las subcadenas "{...}" con llaves balanceadas (ignorando
// llaves dentro de strings), en vez de un regex codicioso: un regex
// /\{[\s\S]*\}/ capturaría desde la primera "{" hasta la ÚLTIMA "}" de todo
// el texto, uniendo por error varios bloques JSON en uno solo si el modelo
// devuelve más de uno (ver más abajo).
function extractBalancedJsonObjects(text) {
  const objects = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escapeNext = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (escapeNext) { escapeNext = false; continue; }
    if (ch === '\\' && inString) { escapeNext = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;

    if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}' && depth > 0) {
      depth--;
      if (depth === 0 && start !== -1) {
        objects.push(text.slice(start, i + 1));
        start = -1;
      }
    }
  }
  return objects;
}

// Tolera fences de markdown y texto extra alrededor del JSON. Algunos
// modelos (incluido Claude) a veces "piensan en voz alta" en el propio texto
// de respuesta y devuelven varios bloques JSON seguidos (borrador,
// corrección, versión final) con prosa entre medias — nos quedamos con el
// ÚLTIMO bloque que parsee correctamente, que es el que el modelo trató como
// su respuesta definitiva.
function parseAuxiliaryVerbsResponse(content) {
  const stripped = content.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();

  const tryParse = (str) => {
    try {
      const parsed = JSON.parse(str);
      return Array.isArray(parsed?.matches) ? parsed.matches.filter(m => typeof m === 'string') : null;
    } catch {
      return null;
    }
  };

  const direct = tryParse(stripped);
  if (direct) return direct;

  const objects = extractBalancedJsonObjects(stripped);
  for (let i = objects.length - 1; i >= 0; i--) {
    const parsed = tryParse(objects[i]);
    if (parsed) return parsed;
  }

  return null;
}

ipcMain.handle('detect-auxiliary-verbs', async (event, { text }) => {
  try {
    const config = await readAIConfig();

    if (config.provider === 'claude') {
      const { apiKey, model } = config;
      if (!apiKey) {
        return { success: false, error: 'API Key no configurada. Ábrela en IA → Configuración.' };
      }

      const Anthropic = require('@anthropic-ai/sdk');
      const client = new Anthropic({ apiKey });

      const message = await client.messages.create({
        model,
        max_tokens: 1024,
        system: AUXILIARY_VERBS_SYSTEM_PROMPT,
        messages: [{ role: 'user', content: text }]
      });

      const content = message.content[0].text.trim();
      const { input_tokens, output_tokens } = message.usage;
      const cost = await calculateCost(input_tokens, output_tokens);

      await logTransaction('detectar-auxiliares', input_tokens, output_tokens, cost);
      await logAITrace({
        action: 'detectar-auxiliares', model,
        sentText: text,
        response: content,
        inputTokens: input_tokens,
        outputTokens: output_tokens,
        cost
      });
      await applyApiBalanceDeduction(cost);

      const matches = parseAuxiliaryVerbsResponse(content);
      if (matches === null) {
        return { success: false, error: 'Respuesta de Claude no interpretable como JSON.' };
      }
      return { success: true, matches };
    }

    const baseUrl = config.ollamaUrl || 'http://localhost:11434';
    const timeoutMs = (config.ollamaTimeout !== undefined ? config.ollamaTimeout : 120) * 1000;

    const result = await chatWithOllama({
      baseUrl,
      model: config.ollamaModel,
      temperature: config.ollamaTemperature,
      timeoutMs,
      messages: [
        { role: 'system', content: AUXILIARY_VERBS_SYSTEM_PROMPT },
        { role: 'user', content: text }
      ]
    });

    if (!result.success) return result;

    const matches = parseAuxiliaryVerbsResponse(result.content);
    if (matches === null) {
      return { success: false, error: 'Respuesta de Ollama no interpretable como JSON.' };
    }

    return { success: true, matches };
  } catch (error) {
    console.error('Error detect-auxiliary-verbs:', error);
    return { success: false, error: error.message };
  }
});

registerOllamaHandlers(ipcMain, { readConfig: readAIConfig, logTrace: logAITrace });

// Handler para verificar disponibilidad de Ollama desde el renderer.
ipcMain.handle('check-ollama', async () => {
  const { ollamaUrl } = await readAIConfig();
  const baseUrl = ollamaUrl || 'http://localhost:11434';
  try {
    const res = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return { available: false };
    const data = await res.json();
    const models = (data.models || []).map(m => m.name);
    return { available: true, models };
  } catch {
    return { available: false };
  }
});

// === EXPORT TO DOCX ===

ipcMain.handle('export-to-docx', async (event, capitulosPath) => {
  try {
    const { Document, Packer, Paragraph, HeadingLevel, PageBreak, TextRun } = require('docx');

    // Diálogo para guardar
    const { filePath, canceled } = await dialog.showSaveDialog({
      title: 'Exportar a Word',
      defaultPath: path.join(capitulosPath, '..', 'novela.docx'),
      filters: [{ name: 'Word Document', extensions: ['docx'] }]
    });

    if (canceled || !filePath) return { success: false, canceled: true };

    // Leer capítulos ordenados
    const capEntries = await fs.readdir(capitulosPath, { withFileTypes: true });
    const capDirs = capEntries
      .filter(e => e.isDirectory() && !e.name.startsWith('.'))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

    const children = [];

    for (const capDir of capDirs) {
      // Salto de página antes de cada capítulo (excepto el primero)
      if (children.length > 0) {
        children.push(new Paragraph({ children: [new PageBreak()] }));
      }

      // Título de capítulo - Heading 1
      children.push(new Paragraph({ text: capDir.name, heading: HeadingLevel.HEADING_1 }));

      // Leer escenas ordenadas
      const capPath = path.join(capitulosPath, capDir.name);
      const sceneEntries = await fs.readdir(capPath, { withFileTypes: true });
      const scenes = sceneEntries
        .filter(e => e.isFile() && !e.name.startsWith('.') && e.name.endsWith('.txt'))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

      for (let i = 0; i < scenes.length; i++) {
        const scene = scenes[i];
        const sceneName = scene.name.replace(/^\d+-/, '').replace(/\.txt$/, '');

        // Nombre de escena - Heading 2
        children.push(new Paragraph({ text: sceneName, heading: HeadingLevel.HEADING_2 }));

        // Contenido de la escena
        const content = await fs.readFile(path.join(capPath, scene.name), 'utf-8');
        const lines = content.split('\n');
        for (const line of lines) {
          children.push(new Paragraph({ text: line.trim() }));
        }

        // Separador entre escenas (no después de la última)
        if (i < scenes.length - 1) {
          children.push(new Paragraph({ text: '* * *', alignment: 'center' }));
        }
      }
    }

    const doc = new Document({ sections: [{ children }] });
    const buffer = await Packer.toBuffer(doc);
    await fs.writeFile(filePath, buffer);

    return { success: true, path: filePath };
  } catch (error) {
    console.error('Error exportando DOCX:', error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('open-image-dialog', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    title: 'Seleccionar imagen de portada',
    filters: [{ name: 'Imágenes', extensions: ['jpg', 'jpeg', 'png', 'gif', 'webp'] }]
  });
  return result.canceled ? { success: false } : { success: true, path: result.filePaths[0] };
});

// === EXPORT TO EPUB ===

function escapeXml(str) {
  return (str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

async function readChaptersForEpub(capitulosPath) {
  const capEntries = await fs.readdir(capitulosPath, { withFileTypes: true });
  const capDirs = capEntries
    .filter(e => e.isDirectory() && !e.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  const chapters = [];

  for (const capDir of capDirs) {
    const capPath = path.join(capitulosPath, capDir.name);
    const sceneEntries = await fs.readdir(capPath, { withFileTypes: true });
    const sceneFiles = sceneEntries
      .filter(e => e.isFile() && !e.name.startsWith('.') && e.name.endsWith('.txt'))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

    const scenes = [];
    for (const sceneFile of sceneFiles) {
      const sceneName = sceneFile.name.replace(/^\d+-/, '').replace(/\.txt$/, '');
      const content = await fs.readFile(path.join(capPath, sceneFile.name), 'utf-8');
      scenes.push({
        title: sceneName,
        paragraphs: content.split('\n').filter(l => l.trim())
      });
    }

    chapters.push({ title: capDir.name, scenes });
  }

  return chapters;
}

function getImageMediaType(ext) {
  const types = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp' };
  return types[ext.toLowerCase()] || 'image/jpeg';
}

async function buildEpubBuffer(chapters, { title, author, rutaPortada }) {
  const JSZip = require('jszip');
  const crypto = require('crypto');
  const zip = new JSZip();

  const bookId = `urn:uuid:${crypto.randomUUID()}`;
  const lang = 'es';
  const modified = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const safeTitle = title || 'Novela';
  const safeAuthor = author || '';

  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE', compressionOptions: { level: 0 } });

  zip.file('META-INF/container.xml', [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">',
    '  <rootfiles>',
    '    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>',
    '  </rootfiles>',
    '</container>'
  ].join('\n'));

  zip.file('OEBPS/Styles/stylesheet.css', [
    'body { font-family: Georgia, serif; margin: 5%; text-align: justify; line-height: 1.6; }',
    'h1 { text-align: center; margin-top: 3em; margin-bottom: 2em; font-size: 1.5em; page-break-before: always; }',
    'h2 { text-align: center; margin-top: 2em; margin-bottom: 1em; font-size: 1.1em; font-weight: normal; font-style: italic; }',
    'p { text-indent: 1.5em; margin: 0; }',
    'p.first { text-indent: 0; }',
    'p.separator { text-align: center; text-indent: 0; margin: 1em 0; }',
    '.cover-page { margin: 0; padding: 0; text-align: center; }',
    '.cover-page img { max-width: 100%; max-height: 100vh; display: block; margin: 0 auto; }'
  ].join('\n'));

  // --- Portada ---
  let hasCover = false;
  let coverFileName = '';
  let coverMediaType = '';

  if (rutaPortada) {
    try {
      const coverData = await fs.readFile(rutaPortada);
      const ext = path.extname(rutaPortada) || '.jpg';
      coverFileName = `cover${ext}`;
      coverMediaType = getImageMediaType(ext);
      zip.file(`OEBPS/Images/${coverFileName}`, coverData);

      zip.file('OEBPS/Text/cover.xhtml', [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<!DOCTYPE html>',
        `<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${lang}">`,
        '<head>',
        '  <meta charset="UTF-8"/>',
        '  <title>Portada</title>',
        '  <link rel="stylesheet" type="text/css" href="../Styles/stylesheet.css"/>',
        '</head>',
        '<body class="cover-page">',
        `  <img src="../Images/${coverFileName}" alt="Portada"/>`,
        '</body>',
        '</html>'
      ].join('\n'));

      hasCover = true;
    } catch (e) {
      console.warn('No se pudo leer la imagen de portada:', e.message);
    }
  }

  // --- Capítulos ---
  const chapterRefs = [];

  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    const fileId = `chapter${String(i + 1).padStart(3, '0')}`;
    const filePath = `Text/${fileId}.xhtml`;

    let bodyContent = `  <h1>${escapeXml(ch.title)}</h1>`;

    for (let si = 0; si < ch.scenes.length; si++) {
      const scene = ch.scenes[si];
      if (ch.scenes.length > 1) {
        bodyContent += `\n  <h2>${escapeXml(scene.title)}</h2>`;
      }
      for (let pi = 0; pi < scene.paragraphs.length; pi++) {
        const cssClass = pi === 0 ? ' class="first"' : '';
        bodyContent += `\n  <p${cssClass}>${escapeXml(scene.paragraphs[pi])}</p>`;
      }
      if (si < ch.scenes.length - 1) {
        bodyContent += '\n  <p class="separator">* * *</p>';
      }
    }

    zip.file(`OEBPS/${filePath}`, [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE html>',
      `<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${lang}">`,
      '<head>',
      '  <meta charset="UTF-8"/>',
      `  <title>${escapeXml(ch.title)}</title>`,
      '  <link rel="stylesheet" type="text/css" href="../Styles/stylesheet.css"/>',
      '</head>',
      '<body>',
      bodyContent,
      '</body>',
      '</html>'
    ].join('\n'));

    chapterRefs.push({ id: fileId, href: filePath, title: ch.title });
  }

  // --- content.opf ---
  const coverManifestItems = hasCover ? [
    `    <item id="cover-image" href="Images/${coverFileName}" media-type="${coverMediaType}" properties="cover-image"/>`,
    '    <item id="cover" href="Text/cover.xhtml" media-type="application/xhtml+xml"/>'
  ] : [];

  const manifestItems = [
    '    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
    '    <item id="stylesheet" href="Styles/stylesheet.css" media-type="text/css"/>',
    ...coverManifestItems,
    ...chapterRefs.map(c => `    <item id="${c.id}" href="${c.href}" media-type="application/xhtml+xml"/>`)
  ].join('\n');

  const spineItems = [
    ...(hasCover ? ['    <itemref idref="cover" linear="no"/>'] : []),
    ...chapterRefs.map(c => `    <itemref idref="${c.id}"/>`)
  ].join('\n');

  const coverMeta = hasCover ? '\n    <meta name="cover" content="cover-image"/>' : '';

  zip.file('OEBPS/content.opf', [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="BookId" xml:lang="${lang}">`,
    '  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">',
    `    <dc:identifier id="BookId">${bookId}</dc:identifier>`,
    `    <dc:title>${escapeXml(safeTitle)}</dc:title>`,
    `    <dc:creator>${escapeXml(safeAuthor)}</dc:creator>`,
    `    <dc:language>${lang}</dc:language>`,
    `    <meta property="dcterms:modified">${modified}</meta>${coverMeta}`,
    '  </metadata>',
    '  <manifest>',
    manifestItems,
    '  </manifest>',
    '  <spine toc="ncx">',
    spineItems,
    '  </spine>',
    '</package>'
  ].join('\n'));

  // --- toc.ncx ---
  const navPoints = chapterRefs.map((c, i) => [
    `    <navPoint id="navPoint-${i + 1}" playOrder="${i + 1}">`,
    `      <navLabel><text>${escapeXml(c.title)}</text></navLabel>`,
    `      <content src="${c.href}"/>`,
    `    </navPoint>`
  ].join('\n')).join('\n');

  zip.file('OEBPS/toc.ncx', [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">',
    '  <head>',
    `    <meta name="dtb:uid" content="${bookId}"/>`,
    '    <meta name="dtb:depth" content="1"/>',
    '    <meta name="dtb:totalPageCount" content="0"/>',
    '    <meta name="dtb:maxPageNumber" content="0"/>',
    '  </head>',
    `  <docTitle><text>${escapeXml(safeTitle)}</text></docTitle>`,
    '  <navMap>',
    navPoints,
    '  </navMap>',
    '</ncx>'
  ].join('\n'));

  // --- nav.xhtml ---
  const navItems = chapterRefs.map(c => `      <li><a href="${c.href}">${escapeXml(c.title)}</a></li>`).join('\n');

  zip.file('OEBPS/nav.xhtml', [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE html>',
    `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}">`,
    '<head>',
    '  <meta charset="UTF-8"/>',
    '  <title>Índice</title>',
    '</head>',
    '<body>',
    '  <nav epub:type="toc" id="toc">',
    '    <h1>Índice</h1>',
    '    <ol>',
    navItems,
    '    </ol>',
    '  </nav>',
    '</body>',
    '</html>'
  ].join('\n'));

  return await zip.generateAsync({ type: 'nodebuffer', mimeType: 'application/epub+zip' });
}

ipcMain.handle('export-to-epub', async (event, { capitulosPath, metadata }) => {
  try {
    const safeName = (metadata.title || 'novela').replace(/[/\\:*?"<>|]/g, '_');

    const { filePath, canceled } = await dialog.showSaveDialog(mainWindow, {
      title: 'Exportar a ePub',
      defaultPath: path.join(capitulosPath, '..', `${safeName}.epub`),
      filters: [{ name: 'Libro ePub', extensions: ['epub'] }]
    });

    if (canceled || !filePath) return { success: false, canceled: true };

    const chapters = await readChaptersForEpub(capitulosPath);
    const buffer = await buildEpubBuffer(chapters, metadata);
    await fs.writeFile(filePath, buffer);

    return { success: true, path: filePath };
  } catch (error) {
    console.error('Error exportando ePub:', error);
    return { success: false, error: error.message };
  }
});

// === ÚLTIMO PROYECTO Y FICHERO ===

async function readProperties() {
  try {
    const content = await fs.readFile(PROPERTIES_FILE, 'utf-8');
    const props = {};
    for (const line of content.split('\n')) {
      const match = line.match(/^([^=]+)=(.+)$/);
      if (match) props[match[1].trim()] = match[2].trim();
    }
    return props;
  } catch {
    return {};
  }
}

async function writeProperties(props) {
  try {
    const content = Object.entries(props).map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
    await fs.writeFile(PROPERTIES_FILE, content, 'utf-8');
  } catch (error) {
    console.error('Error guardando properties:', error);
  }
}

async function saveLastProject(projectPath) {
  const props = await readProperties();
  props.lastProject = projectPath;
  await writeProperties(props);
}

async function saveLastFile(filePath) {
  const props = await readProperties();
  props.lastFile = filePath;
  await writeProperties(props);
}

ipcMain.handle('clear-last-project', async () => {
  const props = await readProperties();
  delete props.lastProject;
  delete props.lastFile;
  await writeProperties(props);
  return { success: true };
});

// === APP SETTINGS ===

ipcMain.handle('get-app-settings', async () => {
  const props = await readProperties();
  return {
    // General
    autosaveMinutes:     parseInt(props.autosaveMinutes || '0', 10),
    wordFreqMinLetters:  parseInt(props.wordFreqMinLetters || '4', 10),
    // Panel de escritura
    editorBg:         props.editorBg         || '',
    editorColor:      props.editorColor      || '',
    editorFontFamily: props.editorFontFamily || '',
    editorFontSize:   props.editorFontSize   || '',
    editorLineHeight: props.editorLineHeight || '',
    editorPadding:    props.editorPadding    || '',
  };
});

ipcMain.handle('save-app-settings', async (_, settings) => {
  const props = await readProperties();

  // General
  if (settings.autosaveMinutes !== undefined) {
    props.autosaveMinutes = String(Math.max(0, Math.floor(settings.autosaveMinutes)));
  }
  if (settings.wordFreqMinLetters !== undefined) {
    props.wordFreqMinLetters = String(Math.max(1, Math.floor(settings.wordFreqMinLetters)));
  }

  // Panel de escritura — almacenar las claves si vienen en el objeto
  const editorKeys = ['editorBg', 'editorColor', 'editorFontFamily', 'editorFontSize', 'editorLineHeight', 'editorPadding'];
  for (const key of editorKeys) {
    if (settings[key] !== undefined) props[key] = String(settings[key]);
  }

  await writeProperties(props);
  return { success: true };
});

// === GIT ===
// Se asume que el directorio del proyecto ya tiene git inicializado y
// la autenticación con el remoto configurada por fuera de la aplicación.

async function runGit(args, cwd) {
  try {
    // core.quotepath=false evita que git escape/entrecomille rutas con tildes u otros caracteres no-ASCII
    const { stdout } = await execFileAsync('git', ['-c', 'core.quotepath=false', ...args], { cwd, maxBuffer: 10 * 1024 * 1024 });
    // Solo se recorta el final: en "git status --porcelain" el espacio inicial de cada
    // línea forma parte del código de estado (p.ej. " M archivo.txt") y no debe perderse.
    return { success: true, stdout: stdout.replace(/\s+$/, '') };
  } catch (error) {
    const message = (error.stderr || error.stdout || error.message || '').toString().trim();
    return { success: false, error: message };
  }
}

function parseGitStatus(porcelain) {
  return porcelain
    .split('\n')
    .filter(line => line.length > 0)
    .map(line => ({ status: line.substring(0, 2), file: line.substring(3) }));
}

ipcMain.handle('git-status', async (event, projectPath) => {
  const result = await runGit(['status', '--porcelain'], projectPath);
  if (!result.success) return { success: false, error: result.error };
  return { success: true, changes: parseGitStatus(result.stdout) };
});

ipcMain.handle('git-commit-and-push', async (event, projectPath, message) => {
  const add = await runGit(['add', '-A'], projectPath);
  if (!add.success) return { success: false, error: add.error };

  const status = await runGit(['status', '--porcelain'], projectPath);
  if (!status.success) return { success: false, error: status.error };

  let committed = false;
  if (status.stdout.length > 0) {
    if (!message || !message.trim()) {
      return { success: false, error: 'El mensaje de commit no puede estar vacío' };
    }
    const commit = await runGit(['commit', '-m', message], projectPath);
    if (!commit.success) return { success: false, error: commit.error };
    committed = true;
  }

  const push = await runGit(['push', '-u', 'origin', 'HEAD'], projectPath);
  if (!push.success) return { success: false, error: push.error, committed };

  return { success: true, committed };
});

ipcMain.handle('git-pull', async (event, projectPath) => {
  const result = await runGit(['pull'], projectPath);
  if (!result.success) return { success: false, error: result.error };
  return { success: true, output: result.stdout };
});

// === APP LIFECYCLE ===

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
