import { contextBridge, ipcRenderer } from "electron";
import type { DesktopBridge, TorrentStatus } from "./shared.cjs";

const bridge: DesktopBridge = {
  getAppVersion: () => ipcRenderer.invoke("app:version") as Promise<string>,
  getLibrary: () =>
    ipcRenderer.invoke("library:list") as Promise<Awaited<ReturnType<DesktopBridge["getLibrary"]>>>,
  getCollections: () =>
    ipcRenderer.invoke("collections:list") as Promise<
      Awaited<ReturnType<DesktopBridge["getCollections"]>>
    >,
  createCollection: (name) =>
    ipcRenderer.invoke("collections:create", name) as Promise<
      Awaited<ReturnType<DesktopBridge["createCollection"]>>
    >,
  renameCollection: (id, name) =>
    ipcRenderer.invoke("collections:rename", { id, name }) as Promise<
      Awaited<ReturnType<DesktopBridge["renameCollection"]>>
    >,
  deleteCollection: (id) => ipcRenderer.invoke("collections:delete", id) as Promise<void>,
  addGameToCollection: (collectionId, gameId) =>
    ipcRenderer.invoke("collections:add-game", { collectionId, gameId }) as Promise<void>,
  removeGameFromCollection: (collectionId, gameId) =>
    ipcRenderer.invoke("collections:remove-game", { collectionId, gameId }) as Promise<void>,
  chooseAndAddGame: () =>
    ipcRenderer.invoke("library:add-from-dialog") as Promise<
      Awaited<ReturnType<DesktopBridge["chooseAndAddGame"]>>
    >,
  chooseAndAddGameFromFolder: () =>
    ipcRenderer.invoke("library:add-from-folder") as Promise<
      Awaited<ReturnType<DesktopBridge["chooseAndAddGameFromFolder"]>>
    >,
  chooseExecutableForGame: (id) =>
    ipcRenderer.invoke("library:set-executable", id) as Promise<
      Awaited<ReturnType<DesktopBridge["chooseExecutableForGame"]>>
    >,
  chooseCoverForGame: (id) =>
    ipcRenderer.invoke("library:choose-cover", id) as Promise<
      Awaited<ReturnType<DesktopBridge["chooseCoverForGame"]>>
    >,
  chooseBackgroundForGame: (id) =>
    ipcRenderer.invoke("library:choose-background", id) as Promise<
      Awaited<ReturnType<DesktopBridge["chooseBackgroundForGame"]>>
    >,
  findGameCover: (id) =>
    ipcRenderer.invoke("library:find-cover", id) as Promise<
      Awaited<ReturnType<DesktopBridge["findGameCover"]>>
    >,
  findGameBackground: (id) =>
    ipcRenderer.invoke("library:find-background", id) as Promise<
      Awaited<ReturnType<DesktopBridge["findGameBackground"]>>
    >,
  setGameFavorite: (id, isFavorite) =>
    ipcRenderer.invoke("library:set-favorite", { id, isFavorite }) as Promise<
      Awaited<ReturnType<DesktopBridge["setGameFavorite"]>>
    >,
  setGameFinished: (id, isFinished) =>
    ipcRenderer.invoke("library:set-finished", { id, isFinished }) as Promise<
      Awaited<ReturnType<DesktopBridge["setGameFinished"]>>
    >,
  setGameUpNext: (id, isUpNext) =>
    ipcRenderer.invoke("library:set-up-next", { id, isUpNext }) as Promise<
      Awaited<ReturnType<DesktopBridge["setGameUpNext"]>>
    >,
  addFitGirlFavorite: (slug) =>
    ipcRenderer.invoke("library:add-fitgirl-favorite", slug) as Promise<
      Awaited<ReturnType<DesktopBridge["addFitGirlFavorite"]>>
    >,
  addFitGirlUpNext: (slug) =>
    ipcRenderer.invoke("library:add-fitgirl-up-next", slug) as Promise<
      Awaited<ReturnType<DesktopBridge["addFitGirlUpNext"]>>
    >,
  addMetadataGame: (id) =>
    ipcRenderer.invoke("library:add-metadata", id) as Promise<
      Awaited<ReturnType<DesktopBridge["addMetadataGame"]>>
    >,
  addExternalMetadata: (input) =>
    ipcRenderer.invoke("library:add-external-metadata", input) as Promise<
      Awaited<ReturnType<DesktopBridge["addExternalMetadata"]>>
    >,
  updateGame: (id, details) =>
    ipcRenderer.invoke("library:update", { id, details }) as Promise<
      Awaited<ReturnType<DesktopBridge["updateGame"]>>
    >,
  saveGameJournal: (id, notes, rating) =>
    ipcRenderer.invoke("library:save-journal", { id, notes, rating }) as Promise<
      Awaited<ReturnType<DesktopBridge["saveGameJournal"]>>
    >,
  removeGame: (id) => ipcRenderer.invoke("library:remove", id) as Promise<void>,
  uninstallGame: (id) => ipcRenderer.invoke("library:uninstall", id) as Promise<void>,
  launchGame: (id) => ipcRenderer.invoke("library:launch", id) as Promise<void>,
  chooseSaveFolder: (id) =>
    ipcRenderer.invoke("library:choose-save-folder", id) as Promise<
      Awaited<ReturnType<DesktopBridge["chooseSaveFolder"]>>
    >,
  openSaveFolder: (id) => ipcRenderer.invoke("library:open-save-folder", id) as Promise<void>,
  backupGameSaves: (id) => ipcRenderer.invoke("library:backup-saves", id) as Promise<string>,
  getSettings: () =>
    ipcRenderer.invoke("settings:get") as Promise<
      Awaited<ReturnType<DesktopBridge["getSettings"]>>
    >,
  getStorageInfo: () =>
    ipcRenderer.invoke("settings:storage") as Promise<
      Awaited<ReturnType<DesktopBridge["getStorageInfo"]>>
    >,
  getStorageOverview: () =>
    ipcRenderer.invoke("settings:storage-overview") as Promise<
      Awaited<ReturnType<DesktopBridge["getStorageOverview"]>>
    >,
  openGameInstallFolder: (id) =>
    ipcRenderer.invoke("library:open-install-folder", id) as Promise<void>,
  chooseDirectory: (kind) =>
    ipcRenderer.invoke("settings:choose-directory", kind) as Promise<string | null>,
  chooseGameDownloadDirectory: (gameTitle) =>
    ipcRenderer.invoke("torrents:choose-directory", gameTitle) as Promise<string | null>,
  saveSettings: (settings) =>
    ipcRenderer.invoke("settings:save", settings) as Promise<
      Awaited<ReturnType<DesktopBridge["saveSettings"]>>
    >,
  getDownloads: () =>
    ipcRenderer.invoke("downloads:list") as Promise<
      Awaited<ReturnType<DesktopBridge["getDownloads"]>>
    >,
  addDownload: (url) =>
    ipcRenderer.invoke("downloads:add", url) as Promise<
      Awaited<ReturnType<DesktopBridge["addDownload"]>>
    >,
  cancelDownload: (id) => ipcRenderer.invoke("downloads:cancel", id) as Promise<void>,
  resumeDownload: (id) => ipcRenderer.invoke("downloads:resume", id) as Promise<void>,
  onDownloadProgress: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      progress: Parameters<typeof callback>[0],
    ) => callback(progress);
    ipcRenderer.on("downloads:progress", listener);
    return () => ipcRenderer.removeListener("downloads:progress", listener);
  },
  getMetadataCatalog: () =>
    ipcRenderer.invoke("metadata:catalog") as Promise<
      Awaited<ReturnType<DesktopBridge["getMetadataCatalog"]>>
    >,
  getFitGirlCatalog: () =>
    ipcRenderer.invoke("fitgirl:catalog") as Promise<
      Awaited<ReturnType<DesktopBridge["getFitGirlCatalog"]>>
    >,
  getFitGirlFavorites: () =>
    ipcRenderer.invoke("fitgirl:favorites") as Promise<
      Awaited<ReturnType<DesktopBridge["getFitGirlFavorites"]>>
    >,
  getFitGirlGameDetail: (slug) =>
    ipcRenderer.invoke("fitgirl:detail", slug) as Promise<
      Awaited<ReturnType<DesktopBridge["getFitGirlGameDetail"]>>
    >,
  getGameRecommendations: () =>
    ipcRenderer.invoke("recommendations:catalog") as Promise<
      Awaited<ReturnType<DesktopBridge["getGameRecommendations"]>>
    >,
  openTorrent: (url) => ipcRenderer.invoke("torrents:open", url) as Promise<void>,

  /* BitTorrent Methods */
  startTorrentDownload: (url, savePath, gameTitle) =>
    ipcRenderer.invoke("torrents:add", { url, savePath, gameTitle }) as Promise<string>,
  getTorrentStatuses: () => ipcRenderer.invoke("torrents:list") as Promise<TorrentStatus[]>,
  pauseTorrent: (infoHash) => ipcRenderer.invoke("torrents:pause", infoHash) as Promise<void>,
  resumeTorrent: (infoHash) => ipcRenderer.invoke("torrents:resume", infoHash) as Promise<void>,
  removeTorrent: (infoHash) => ipcRenderer.invoke("torrents:remove", infoHash) as Promise<void>,
  onTorrentProgress: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, statuses: TorrentStatus[]) =>
      callback(statuses);
    ipcRenderer.on("torrents:progress", listener);
    return () => ipcRenderer.removeListener("torrents:progress", listener);
  },
};

contextBridge.exposeInMainWorld("nexus", bridge);
