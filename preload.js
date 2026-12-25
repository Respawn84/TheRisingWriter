const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  // Sistema de archivos
  readDirectory: (dirPath) => ipcRenderer.invoke('read-directory', dirPath),
  readFile: (filePath) => ipcRenderer.invoke('read-file', filePath),
  saveFile: (filePath, content) => ipcRenderer.invoke('save-file', filePath, content),
  openFolderDialog: () => ipcRenderer.invoke('open-folder-dialog'),
  createFolder: (path, name) => ipcRenderer.invoke('create-folder', path, name),
  createFile: (filePath, fileName) => ipcRenderer.invoke('create-file', filePath, fileName),
  renameItem: (oldPath, newName) => ipcRenderer.invoke('rename-item', oldPath, newName),
  deleteItem: (itemPath) => ipcRenderer.invoke('delete-item', itemPath),
  moveItem: (itemPath, destinationFolder) => ipcRenderer.invoke('move-item', itemPath, destinationFolder),
  listFolders: (dirPath) => ipcRenderer.invoke('list-folders', dirPath),
  
   // === PROJECT MANAGEMENT ===
  exportToDocx: (capitulosPath) => ipcRenderer.invoke('export-to-docx', capitulosPath),
  exportToEpub: (params) => ipcRenderer.invoke('export-to-epub', params),
  openImageDialog: () => ipcRenderer.invoke('open-image-dialog'),
  loadOrCreateProject: (dirPath) => ipcRenderer.invoke('load-or-create-project', dirPath),
  saveProjectJson: (jsonPath, data) => ipcRenderer.invoke('save-project-json', jsonPath, data),
  markDirectory: (jsonPath, dirPath, tipo) => ipcRenderer.invoke('mark-directory', jsonPath, dirPath, tipo),
  unmarkDirectory: (jsonPath, dirPath) => ipcRenderer.invoke('unmark-directory', jsonPath, dirPath),
  getDirectoryType: (jsonPath, dirPath) => ipcRenderer.invoke('get-directory-type', jsonPath, dirPath),
  
  // Claude AI / Ollama
  getApiKey: () => ipcRenderer.invoke('get-api-key'),
  callClaude: (params) => ipcRenderer.invoke('call-claude', params),
  checkOllama: () => ipcRenderer.invoke('check-ollama'),
  ollamaCorrect: (params) => ipcRenderer.invoke('ollama-correct', params),
  ollamaSynonyms: (params) => ipcRenderer.invoke('ollama-synonyms', params),
  ollamaCancel: (task) => ipcRenderer.invoke('ollama-cancel', task),
  onOllamaProgress: (callback) => ipcRenderer.on('ollama-progress', (_, data) => callback(data)),
  detectAuxiliaryVerbs: (params) => ipcRenderer.invoke('detect-auxiliary-verbs', params),
  
  // Pricing y stats
  getPricing: () => ipcRenderer.invoke('get-pricing'),
  savePricing: (pricing) => ipcRenderer.invoke('save-pricing', pricing),
  getUsageStats: () => ipcRenderer.invoke('get-usage-stats'),
  openLogFile: () => ipcRenderer.invoke('open-log-file'),
  openAITraceLog: () => ipcRenderer.invoke('open-ai-trace-log'),
  getAIConfig: () => ipcRenderer.invoke('get-ai-config'),
  saveAIConfig: (config) => ipcRenderer.invoke('save-ai-config', config),
  getApiBalance: () => ipcRenderer.invoke('get-api-balance'),
  saveApiBalance: (data) => ipcRenderer.invoke('save-api-balance', data),
  onLowApiBalance: (callback) => ipcRenderer.on('low-api-balance', (_, data) => callback(data)),
  getPromptsConfig: () => ipcRenderer.invoke('get-prompts-config'),
  savePromptsConfig: (prompts) => ipcRenderer.invoke('save-prompts-config', prompts),

  // Estadísticas de capítulo
  calculateChapterStats: (folderPath) => ipcRenderer.invoke('calculate-chapter-stats', folderPath),
  calculateWordFrequency: (folderPath, minLetters) => ipcRenderer.invoke('calculate-word-frequency', folderPath, minLetters),

  // Último fichero abierto
  saveLastFile: (filePath) => ipcRenderer.invoke('save-last-file', filePath),

  // Configuración del programa
  getAppSettings: () => ipcRenderer.invoke('get-app-settings'),
  saveAppSettings: (settings) => ipcRenderer.invoke('save-app-settings', settings),

  // Git
  gitStatus: (projectPath) => ipcRenderer.invoke('git-status', projectPath),
  gitCommitAndPush: (projectPath, message) => ipcRenderer.invoke('git-commit-and-push', projectPath, message),
  gitPull: (projectPath) => ipcRenderer.invoke('git-pull', projectPath),
  onShowGitCommit: (callback) => ipcRenderer.on('show-git-commit', callback),
  onGitPullRequest: (callback) => ipcRenderer.on('git-pull-request', callback),

  // Eventos del main
  onProjectFolderOpened: (callback) => ipcRenderer.on('project-folder-opened', (_, path) => callback(path)),
  onProjectFileOpened: (callback) => ipcRenderer.on('project-file-opened', (_, path) => callback(path)),
  onRestoreSession: (callback) => ipcRenderer.on('restore-session', (_, data) => callback(data)),
  onSaveFile: (callback) => ipcRenderer.on('save-file', callback),
  onShowUsageStats: (callback) => ipcRenderer.on('show-usage-stats', callback),
  onShowAIConfig: (callback) => ipcRenderer.on('show-ai-config', callback),
  onShowPromptsConfig: (callback) => ipcRenderer.on('show-prompts-config', callback),
  onShowCostReport: (callback) => ipcRenderer.on('show-cost-report', callback),
  onShowFindReplace: (callback) => ipcRenderer.on('show-find-replace', callback),
  onExportEpub: (callback) => ipcRenderer.on('export-epub', callback),
  onNewProject: (callback) => ipcRenderer.on('new-project', callback),
  createNewProject: (params) => ipcRenderer.invoke('create-new-project', params),
  onCloseProject: (callback) => ipcRenderer.on('close-project', callback),
  onRepairProject: (callback) => ipcRenderer.on('repair-project', callback),
  clearLastProject: () => ipcRenderer.invoke('clear-last-project'),
  onShowAppSettings: (callback) => ipcRenderer.on('show-app-settings', callback)
});
