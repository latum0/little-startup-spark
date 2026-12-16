import { app, BrowserWindow, dialog, ipcMain, nativeImage, net, protocol, shell } from "electron";
import type { IpcMainInvokeEvent, OpenDialogOptions, SaveDialogOptions } from "electron";
import { existsSync } from "node:fs";
import {
  copyFile,
  cp,
  lstat,
  mkdir,
  readdir,
  rename,
  rm,
  stat,
  statfs,
  writeFile,
} from "node:fs/promises";
import { createWriteStream } from "node:fs";
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  parse,
  relative,
  resolve,
  resolve as resolvePath,
  sep,
} from "node:path";
import { randomUUID } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { Readable, Transform } from "node:stream";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import initSqlJs from "sql.js";
import type WebTorrent from "webtorrent";
import { NexusDatabase } from "./database.cjs";
import { FitGirlCatalog } from "./fitgirl.cjs";
import { removeCompletedRepack, safeGameFolderName } from "./installer-cleanup.cjs";
import { isConfidentSteamMatch, rankSteamSearchResults } from "./artwork.js";
import type {
  AppSettings,
  DownloadItem,
  DownloadProgress,
  FitGirlGameDetail,
  LibraryGame,
  MetadataRecord,
  TorrentStatus,
  StorageGameUsage,
  StorageOverview,
} from "./shared.cjs";

const appScheme = "nexus";
const appOrigin = `${appScheme}://app`;
const devServerUrl = process.env.NEXUS_DEV_SERVER_URL ?? "http://127.0.0.1:5173";
let database: NexusDatabase;
let torrentClient: WebTorrent;
let recommendationCache: {
  games: {
    id: string;
    title: string;
    category: string;
    cover: string;
    href: string;
    price: string;
  }[];
  fetchedAt: number;
} | null = null;
const activeDownloads = new Map<string, AbortController>();
const selectedDirectories = new Set<string>();
const fitGirlCatalog = new FitGirlCatalog();

function getWindowsProcessIds(imageName: string): Promise<Set<number>> {
  return new Promise((resolve) => {
    execFile(
      "tasklist",
      ["/FI", `IMAGENAME eq ${imageName}`, "/FO", "CSV", "/NH"],
      (error, stdout) => {
        if (error) {
          resolve(new Set());
          return;
        }
        const ids = [...stdout.matchAll(/"[^"]+","(\d+)"/g)].map((match) => Number(match[1]));
        resolve(new Set(ids));
      },
    );
  });
}

async function trackWindowsShellLaunchedGame(id: string, imageName: string, before: Set<number>) {
  const delay = (milliseconds: number) =>
    new Promise((resolve) => setTimeout(resolve, milliseconds));
  const deadline = Date.now() + 2 * 60 * 1000;
  let sessionIds = new Set<number>();
  while (Date.now() < deadline) {
    const current = await getWindowsProcessIds(imageName);
    sessionIds = new Set([...current].filter((processId) => !before.has(processId)));
    if (sessionIds.size) break;
    await delay(1500);
  }
  if (!sessionIds.size) return;

  const startedAt = Date.now();
  while (sessionIds.size) {
    await delay(5000);
    const current = await getWindowsProcessIds(imageName);
    sessionIds = new Set([...sessionIds].filter((processId) => current.has(processId)));
  }
  database.addPlaytime(id, (Date.now() - startedAt) / 1000);
}

async function launchWithWindowsShell(id: string, executablePath: string): Promise<void> {
  const imageName = basename(executablePath);
  const runningBeforeLaunch = await getWindowsProcessIds(imageName);
  const error = await shell.openPath(executablePath);
  if (error) throw new Error(error);
  database.markPlayed(id);
  void trackWindowsShellLaunchedGame(id, imageName, runningBeforeLaunch);
}

async function measureDirectoryBytes(root: string): Promise<number> {
  const pending = [root];
  let totalBytes = 0;
  while (pending.length) {
    const current = pending.pop()!;
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const entryPath = join(current, entry.name);
      if (entry.isDirectory()) pending.push(entryPath);
      else if (entry.isFile()) totalBytes += (await lstat(entryPath)).size;
    }
  }
  return totalBytes;
}

protocol.registerSchemesAsPrivileged([
  { scheme: appScheme, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

function isTrustedFrame(url: string): boolean {
  return url.startsWith(`${appOrigin}/`) || url.startsWith(`${devServerUrl}/`);
}

function assertTrustedSender(event: IpcMainInvokeEvent): void {
  if (!isTrustedFrame(event.senderFrame?.url ?? "")) throw new Error("Untrusted IPC sender");
}

function registerHandler<T>(
  channel: string,
  schema: z.ZodType<T>,
  handler: (data: T, event: IpcMainInvokeEvent) => unknown,
): void {
  ipcMain.handle(channel, (event, ...args: unknown[]) => {
    assertTrustedSender(event);
    const parsed = schema.safeParse(args[0]);
    if (!parsed.success) throw new Error(`Invalid request for ${channel}`);
    return handler(parsed.data, event);
  });
}

const noInput = z.undefined();
const gameIdInput = z.string().uuid();
const collectionNameInput = z.string().trim().min(1).max(40);
const collectionRenameInput = z.object({ id: z.string().uuid(), name: collectionNameInput });
const collectionMembershipInput = z.object({
  collectionId: z.string().uuid(),
  gameId: z.string().uuid(),
});
const gameJournalInput = z.object({
  id: z.string().uuid(),
  notes: z.string().max(5000),
  rating: z.number().int().min(1).max(5).nullable(),
});
const directoryKindInput = z.enum(["download", "install"]);
const settingsInput = z.object({
  downloadDirectory: z.string().min(1).max(2048),
  installDirectory: z.string().min(1).max(2048),
});
const gameUpdateInput = z.object({
  id: z.string().uuid(),
  details: z.object({
    title: z.string().trim().min(1).max(120),
    description: z.string().max(5000),
    genre: z.string().max(120),
    releaseDate: z.string().max(80),
    developer: z.string().max(200),
    publisher: z.string().max(200),
  }),
});
const metadataIdInput = z.number().int().positive();
const downloadUrlInput = z.string().url().max(4096);
const externalMetadataInput = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(5000),
  genre: z.string().max(120),
  releaseDate: z.string().max(80),
  developer: z.string().max(200),
  publisher: z.string().max(200),
  cover: z.string().url().max(2048).nullable(),
});
const gameFavoriteInput = z.object({ id: z.string().min(1).max(200), isFavorite: z.boolean() });
const gameFinishedInput = z.object({ id: z.string().min(1).max(200), isFinished: z.boolean() });
const gameUpNextInput = z.object({ id: z.string().min(1).max(200), isUpNext: z.boolean() });
const fitGirlSlugInput = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[a-z0-9][a-z0-9-]*$/i);
const gameDownloadTitleInput = z.string().trim().min(1).max(200);
const torrentUrlInput = z
  .string()
  .min(1)
  .max(16384)
  .refine(
    (value) =>
      value.startsWith("magnet:") || value.startsWith("http://") || value.startsWith("https://"),
    { message: "Unsupported torrent URL" },
  );
const torrentAddInput = z.object({
  url: torrentUrlInput,
  savePath: z.string().min(1).max(2048),
  gameTitle: z.string().trim().min(1).max(200),
});

function defaultSettings(): AppSettings {
  const root = join(app.getPath("home"), "Games", "NEXUS");
  return { downloadDirectory: join(app.getPath("downloads"), "NEXUS"), installDirectory: root };
}

async function initializeDatabase(): Promise<void> {
  await mkdir(app.getPath("userData"), { recursive: true });
  const SQL = await initSqlJs();
  database = new NexusDatabase(join(app.getPath("userData"), "nexus.sqlite"), SQL);
  const settings = database.getSettings(defaultSettings());
  await Promise.all([
    mkdir(settings.downloadDirectory, { recursive: true }),
    mkdir(settings.installDirectory, { recursive: true }),
  ]);
  database.saveSettings(settings);
}

function libraryGameFromSelection(
  executablePath: string,
  installPath = dirname(executablePath),
): LibraryGame {
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    title: basename(executablePath, extname(executablePath)),
    description: "",
    genre: "",
    releaseDate: "",
    developer: "",
    publisher: "",
    cover: null,
    executablePath,
    installPath,
    lastPlayedAt: null,
    createdAt: now,
  };
}

async function selectExecutable(
  parent: BrowserWindow | null,
  defaultPath?: string,
): Promise<string | null> {
  const options: OpenDialogOptions = {
    title: "Select game executable",
    properties: ["openFile"],
    filters: [{ name: "Windows applications", extensions: ["exe"] }],
    ...(defaultPath ? { defaultPath } : {}),
  };
  const result = parent
    ? await dialog.showOpenDialog(parent, options)
    : await dialog.showOpenDialog(options);
  if (result.canceled || result.filePaths.length === 0) return null;
  const executable = result.filePaths[0];
  if (
    !executable ||
    extname(executable).toLowerCase() !== ".exe" ||
    !(await stat(executable)).isFile()
  ) {
    throw new Error("Select a valid Windows executable.");
  }
  return executable;
}

function getMainWindow(event: IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender);
}

function broadcastDownloadProgress(progress: DownloadProgress): void {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send("downloads:progress", progress);
  }
}

async function getMetadataCatalog(): Promise<MetadataRecord[]> {
  const cached = database.getMetadataCache("freetogame:all");
  if (cached) return cached;
  const response = await fetch("https://www.freetogame.com/api/games?platform=all");
  if (!response.ok) throw new Error(`FreeToGame returned HTTP ${response.status}`);
  const records = z
    .array(
      z.object({
        id: z.number(),
        title: z.string(),
        genre: z.string().default(""),
        release_date: z.string().default(""),
        short_description: z.string().default(""),
        developer: z.string().default(""),
        publisher: z.string().default(""),
        thumbnail: z.string().url(),
        game_url: z.string().url(),
      }),
    )
    .parse(await response.json());
  const games: MetadataRecord[] = records.map((record) => ({
    id: record.id,
    title: record.title,
    genre: record.genre,
    releaseDate: record.release_date,
    description: record.short_description,
    developer: record.developer,
    publisher: record.publisher,
    thumbnail: record.thumbnail,
    gameUrl: record.game_url,
  }));
  database.saveMetadataCache("freetogame:all", games);
  return games;
}

async function cacheArtwork(record: MetadataRecord): Promise<string> {
  const url = new URL(record.thumbnail);
  if (url.protocol !== "https:") return record.thumbnail;
  const suffix = extname(url.pathname).toLowerCase();
  const extension = [".jpg", ".jpeg", ".png", ".webp"].includes(suffix) ? suffix : ".jpg";
  const directory = join(app.getPath("userData"), "covers");
  const filename = `${record.id}${extension}`;
  const localPath = join(directory, filename);
  if (!existsSync(localPath)) {
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    const contentType = response.headers.get("content-type") ?? "";
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!response.ok || !contentType.startsWith("image/") || bytes.byteLength > 15 * 1024 * 1024)
      return record.thumbnail;
    await mkdir(directory, { recursive: true });
    await writeFile(localPath, bytes);
  }
  return `${appOrigin}/covers/${filename}`;
}

async function cacheRemoteArtwork(rawUrl: string, key: string): Promise<string | null> {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:") return null;
    const response = await net.fetch(url.toString(), { signal: AbortSignal.timeout(15000) });
    const contentType = response.headers.get("content-type") ?? "";
    if (!response.ok || !contentType.startsWith("image/")) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.byteLength > 15 * 1024 * 1024) return null;
    const extension = contentType.includes("png")
      ? ".png"
      : contentType.includes("webp")
        ? ".webp"
        : ".jpg";
    const directory = join(app.getPath("userData"), "covers");
    const filename = `${key.replace(/[^a-z0-9-]/gi, "-")}${extension}`;
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, filename), bytes);
    return `${appOrigin}/covers/${filename}`;
  } catch {
    return null;
  }
}

async function cacheRemoteCover(rawUrl: string, key: string): Promise<string | null> {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:") return null;
    const response = await net.fetch(url.toString(), { signal: AbortSignal.timeout(15000) });
    const contentType = response.headers.get("content-type") ?? "";
    if (!response.ok || !contentType.startsWith("image/")) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.byteLength > 15 * 1024 * 1024) return null;

    const { width, height } = nativeImage.createFromBuffer(bytes).getSize();
    if (width < 240 || height < 360 || height / width < 1.2) return null;

    const extension = contentType.includes("png")
      ? ".png"
      : contentType.includes("webp")
        ? ".webp"
        : ".jpg";
    const directory = join(app.getPath("userData"), "covers");
    const filename = `${key.replace(/[^a-z0-9-]/gi, "-")}${extension}`;
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, filename), bytes);
    return `${appOrigin}/covers/${filename}`;
  } catch {
    return null;
  }
}

async function cacheFitGirlDetailArtwork(detail: FitGirlGameDetail): Promise<FitGirlGameDetail> {
  const [cover, ...screenshots] = await Promise.all([
    detail.cover
      ? cacheRemoteArtwork(detail.cover, `fitgirl-cover-${detail.id}`).then(
          (cached) => cached ?? detail.cover,
        )
      : Promise.resolve(""),
    ...detail.screenshots.map((image, index) =>
      cacheRemoteArtwork(image, `fitgirl-shot-${detail.id}-${index}`).then(
        (cached) => cached ?? image,
      ),
    ),
  ]);
  return { ...detail, cover, screenshots };
}

function fitGirlImageForRenderer(image: string): string {
  if (!image || image.startsWith(`${appOrigin}/covers/`)) return image;
  return `${appOrigin}/remote-image?url=${encodeURIComponent(image)}`;
}

function validateHttpUrl(value: string): string {
  const url = new URL(value);
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) {
    throw new Error("Only direct HTTP and HTTPS download links are supported.");
  }
  return url.toString();
}

async function startDownload(id: string): Promise<void> {
  const item = database.getDownload(id);
  if (!item || activeDownloads.has(id)) return;
  const controller = new AbortController();
  activeDownloads.set(id, controller);
  database.updateDownload(id, { state: "downloading", error: null });
  const partialPath = `${item.destinationPath}.part`;

  try {
    await mkdir(dirname(item.destinationPath), { recursive: true });
    const partialStat = existsSync(partialPath) ? await stat(partialPath) : null;
    const offset = partialStat?.size ?? 0;
    const headers: Record<string, string> = offset > 0 ? { Range: `bytes=${offset}-` } : {};
    const response = await fetch(item.url, {
      headers,
      signal: controller.signal,
      redirect: "follow",
    });
    if (!response.ok && response.status !== 206)
      throw new Error(`Download failed with HTTP ${response.status}`);
    if (!response.body) throw new Error("The server returned an empty download.");
    const resumed = offset > 0 && response.status === 206;
    const initialBytes = resumed ? offset : 0;
    const totalFromHeader = Number(response.headers.get("content-length"));
    const rangeTotal = Number(response.headers.get("content-range")?.split("/").at(-1));
    const totalBytes =
      Number.isFinite(rangeTotal) && rangeTotal > 0
        ? rangeTotal
        : Number.isFinite(totalFromHeader) && totalFromHeader > 0
          ? totalFromHeader + initialBytes
          : null;
    let receivedBytes = initialBytes;
    const startedAt = Date.now();
    let lastPersistAt = 0;
    let lastBroadcastAt = 0;
    database.updateDownload(id, { state: "downloading", totalBytes, receivedBytes, error: null });
    const reporter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        receivedBytes += chunk.length;
        const now = Date.now();
        if (now - lastPersistAt >= 1000) {
          database.updateDownload(id, { receivedBytes, totalBytes });
          lastPersistAt = now;
        }
        if (now - lastBroadcastAt >= 200) {
          broadcastDownloadProgress({
            downloadId: id,
            receivedBytes,
            totalBytes,
            bytesPerSecond: Math.round(
              (receivedBytes - initialBytes) / Math.max((now - startedAt) / 1000, 1),
            ),
            state: "downloading",
          });
          lastBroadcastAt = now;
        }
        callback(null, chunk);
      },
    });
    const readable = Readable.fromWeb(response.body as import("node:stream/web").ReadableStream);
    await pipeline(
      readable,
      reporter,
      createWriteStream(partialPath, { flags: resumed ? "a" : "w" }),
      { signal: controller.signal },
    );
    await rename(partialPath, item.destinationPath);
    database.updateDownload(id, { state: "completed", receivedBytes, totalBytes, error: null });
    broadcastDownloadProgress({
      downloadId: id,
      receivedBytes,
      totalBytes,
      bytesPerSecond: 0,
      state: "completed",
    });
  } catch (error) {
    const cancelled = controller.signal.aborted;
    const message = error instanceof Error ? error.message : "Download failed";
    database.updateDownload(id, {
      state: cancelled ? "cancelled" : "failed",
      error: cancelled ? null : message,
    });
    broadcastDownloadProgress({
      downloadId: id,
      receivedBytes: database.getDownload(id)?.receivedBytes ?? 0,
      totalBytes: database.getDownload(id)?.totalBytes ?? null,
      bytesPerSecond: 0,
      state: cancelled ? "cancelled" : "failed",
    });
  } finally {
    activeDownloads.delete(id);
  }
}

async function confirmRepackCleanupAfterInstallerExit(
  savePath: string,
  setupPath: string,
  gameTitle: string,
): Promise<void> {
  const options = {
    type: "question" as const,
    title: "Confirm game installation",
    message: `Did ${gameTitle} finish installing?`,
    detail:
      "NEXUS cannot verify the install location for every repack installer. Keep the downloaded repack files if installation did not finish.",
    buttons: ["Keep repack files", "Yes, delete repack files"],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  };
  const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  const { response } = parent
    ? await dialog.showMessageBox(parent, options)
    : await dialog.showMessageBox(options);
  if (response !== 1) {
    console.info(`Kept repack files for ${gameTitle} at the user's request.`);
    return;
  }

  const removed = await removeCompletedRepack(savePath, setupPath, gameTitle);
  if (removed) console.info(`Removed completed repack files for ${gameTitle}`);
  else console.warn(`Kept repack files for ${gameTitle}: cleanup path was not safe to remove.`);
}

function monitorInstallerProcess(
  installer: ReturnType<typeof spawn>,
  setupPath: string,
  savePath: string,
  gameTitle: string,
  onLaunchError?: (error: Error) => void,
): void {
  let handled = false;
  installer.once("error", (error) => {
    if (handled) return;
    handled = true;
    onLaunchError?.(error);
  });
  installer.once("close", (code, signal) => {
    if (handled) return;
    handled = true;
    if (code === 0 && !signal) {
      void confirmRepackCleanupAfterInstallerExit(savePath, setupPath, gameTitle).catch((error) =>
        console.error(`Could not confirm repack cleanup for ${gameTitle}:`, error),
      );
    } else {
      console.info(
        `Kept repack files for ${gameTitle}; installer exited with code ${code ?? "none"}${signal ? ` (${signal})` : ""}.`,
      );
    }
  });
}

function launchSetupAndTrackCompletion(
  setupPath: string,
  savePath: string,
  gameTitle: string,
): void {
  const installer = spawn(setupPath, [], {
    cwd: dirname(setupPath),
    stdio: "ignore",
    windowsHide: false,
  });
  monitorInstallerProcess(installer, setupPath, savePath, gameTitle, (error) => {
    console.warn(`Could not launch ${gameTitle} setup directly; retrying with elevation:`, error);
    const elevatedInstaller = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$installer = Start-Process -FilePath $env:NEXUS_SETUP_PATH -WorkingDirectory $env:NEXUS_SETUP_CWD -Verb RunAs -Wait -PassThru; exit $installer.ExitCode",
      ],
      {
        cwd: dirname(setupPath),
        env: {
          ...process.env,
          NEXUS_SETUP_PATH: setupPath,
          NEXUS_SETUP_CWD: dirname(setupPath),
        },
        stdio: "ignore",
        windowsHide: true,
      },
    );
    monitorInstallerProcess(elevatedInstaller, setupPath, savePath, gameTitle, (fallbackError) => {
      console.error(`Could not start ${gameTitle} setup:`, fallbackError);
    });
  });
}

function registerIpcHandlers(): void {
  registerHandler("app:version", noInput, () => app.getVersion());
  registerHandler("library:list", noInput, () => database.getGames());
  registerHandler("collections:list", noInput, () => database.getCollections());
  registerHandler("collections:create", collectionNameInput, (name) => {
    if (database.getCollections().some((item) => item.name.toLowerCase() === name.toLowerCase())) {
      throw new Error("A collection with that name already exists.");
    }
    return database.createCollection(randomUUID(), name);
  });
  registerHandler("collections:rename", collectionRenameInput, ({ id, name }) => {
    if (
      database
        .getCollections()
        .some((item) => item.id !== id && item.name.toLowerCase() === name.toLowerCase())
    ) {
      throw new Error("A collection with that name already exists.");
    }
    return database.renameCollection(id, name);
  });
  registerHandler("collections:delete", gameIdInput, (id) => database.deleteCollection(id));
  registerHandler("collections:add-game", collectionMembershipInput, ({ collectionId, gameId }) => {
    if (!database.getCollections().some((collection) => collection.id === collectionId)) {
      throw new Error("Collection not found");
    }
    if (!database.getGame(gameId)) throw new Error("Game not found");
    database.addGameToCollection(collectionId, gameId);
  });
  registerHandler(
    "collections:remove-game",
    collectionMembershipInput,
    ({ collectionId, gameId }) => database.removeGameFromCollection(collectionId, gameId),
  );
  registerHandler("library:add-from-dialog", noInput, async (_input, event) => {
    const executable = await selectExecutable(getMainWindow(event));
    if (!executable) return null;
    const duplicate = database
      .getGames()
      .find((game) => game.executablePath?.toLowerCase() === executable.toLowerCase());
    return duplicate ?? database.addGame(libraryGameFromSelection(executable));
  });
  registerHandler("library:add-from-folder", noInput, async (_input, event) => {
    const parent = getMainWindow(event);
    const settings = database.getSettings(defaultSettings());
    const folderOptions: OpenDialogOptions = {
      title: "Select the game's installation folder",
      properties: ["openDirectory"],
      defaultPath: settings.installDirectory,
    };
    const folderResult = parent
      ? await dialog.showOpenDialog(parent, folderOptions)
      : await dialog.showOpenDialog(folderOptions);
    const folder = folderResult.canceled ? null : (folderResult.filePaths[0] ?? null);
    if (!folder) return null;
    const executable = await selectExecutable(parent, folder);
    if (!executable) return null;
    const relativePath = relative(resolve(folder), resolve(executable));
    if (
      !relativePath ||
      relativePath === ".." ||
      relativePath.startsWith(`..${sep}`) ||
      isAbsolute(relativePath)
    ) {
      throw new Error("Choose an executable inside the selected game folder.");
    }
    const duplicate = database
      .getGames()
      .find((game) => game.executablePath?.toLowerCase() === executable.toLowerCase());
    return duplicate ?? database.addGame(libraryGameFromSelection(executable, folder));
  });
  registerHandler("library:set-executable", gameIdInput, async (id, event) => {
    const game = database.getGame(id);
    if (!game) throw new Error("Game not found");
    const executable = await selectExecutable(getMainWindow(event));
    if (!executable) throw new Error("Executable selection was cancelled.");
    return database.setExecutable(id, executable, dirname(executable));
  });
  registerHandler("library:choose-save-folder", gameIdInput, async (id, event) => {
    const game = database.getGame(id);
    if (!game) throw new Error("Game not found");
    const options: OpenDialogOptions = {
      title: `Choose ${game.title} save folder`,
      properties: ["openDirectory"],
      ...(game.savePath ? { defaultPath: game.savePath } : {}),
    };
    const parent = getMainWindow(event);
    const result = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options);
    const folder = result.canceled ? null : (result.filePaths[0] ?? null);
    if (!folder) throw new Error("Save folder selection was cancelled.");
    if (!(await stat(folder).catch(() => null))?.isDirectory()) {
      throw new Error("Choose an existing save folder.");
    }
    return database.setSavePath(id, folder);
  });
  registerHandler("library:open-save-folder", gameIdInput, async (id) => {
    const game = database.getGame(id);
    if (!game?.savePath) throw new Error("Choose a save folder first.");
    if (!(await stat(game.savePath).catch(() => null))?.isDirectory()) {
      throw new Error("The saved folder can’t be found. Choose it again.");
    }
    const error = await shell.openPath(game.savePath);
    if (error) throw new Error(error);
  });
  registerHandler("library:backup-saves", gameIdInput, async (id) => {
    const game = database.getGame(id);
    if (!game?.savePath) throw new Error("Choose a save folder first.");
    const source = resolve(game.savePath);
    if (!(await stat(source).catch(() => null))?.isDirectory()) {
      throw new Error("The saved folder can’t be found. Choose it again.");
    }
    const backupRoot = join(app.getPath("userData"), "save-backups");
    const pathFromSource = relative(source, backupRoot);
    if (
      pathFromSource === "" ||
      (!pathFromSource.startsWith(`..${sep}`) &&
        pathFromSource !== ".." &&
        !isAbsolute(pathFromSource))
    ) {
      throw new Error("The save folder contains NEXUS’s backup location. Choose a smaller folder.");
    }
    const safeTitle = safeGameFolderName(game.title);
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const destination = join(backupRoot, safeTitle, timestamp);
    await mkdir(dirname(destination), { recursive: true });
    await cp(source, destination, { recursive: true, errorOnExist: true, force: false });
    return destination;
  });
  registerHandler("library:remove", gameIdInput, (id) => database.removeGame(id));
  registerHandler("library:uninstall", gameIdInput, async (id) => {
    const game = database.getGame(id);
    if (!game) throw new Error("Game not found");
    if (!game.executablePath || !game.installPath)
      throw new Error("Select the game folder and executable before uninstalling it.");
    const folder = resolve(game.installPath);
    const executable = relative(folder, resolve(game.executablePath));
    const root = parse(folder).root;
    if (
      !executable ||
      executable === ".." ||
      executable.startsWith(`..${sep}`) ||
      folder === root
    ) {
      throw new Error("The saved game folder is not safe to remove.");
    }
    const info = await stat(folder).catch(() => null);
    if (info?.isDirectory()) await rm(folder, { recursive: true, force: true });
    database.removeGame(id);
  });
  registerHandler("library:open-install-folder", gameIdInput, async (id) => {
    const game = database.getGame(id);
    if (!game?.installPath) throw new Error("This game has no installation folder saved.");
    if (!(await stat(game.installPath).catch(() => null))?.isDirectory()) {
      throw new Error("The installation folder can’t be found.");
    }
    const error = await shell.openPath(game.installPath);
    if (error) throw new Error(error);
  });
  registerHandler("library:update", gameUpdateInput, ({ id, details }) =>
    database.updateGame(id, details),
  );
  registerHandler("library:save-journal", gameJournalInput, ({ id, notes, rating }) =>
    database.saveGameJournal(id, notes, rating),
  );
  registerHandler("library:set-favorite", gameFavoriteInput, ({ id, isFavorite }) =>
    database.setFavorite(id, isFavorite),
  );
  registerHandler("library:set-finished", gameFinishedInput, ({ id, isFinished }) =>
    database.setFinished(id, isFinished),
  );
  registerHandler("library:set-up-next", gameUpNextInput, ({ id, isUpNext }) =>
    database.setUpNext(id, isUpNext),
  );
  registerHandler("library:add-fitgirl-favorite", fitGirlSlugInput, async (slug) => {
    const cachedDetail = database.getFitGirlGameDetail(slug);
    const detail = cachedDetail ?? (await fitGirlCatalog.getGameDetail(slug));
    if (!cachedDetail) {
      const localDetail = await cacheFitGirlDetailArtwork(detail);
      database.saveFitGirlGameDetail(localDetail);
    }
    const savedDetail = database.getFitGirlGameDetail(slug) ?? detail;
    const existing = database
      .getGames()
      .find(
        (entry) =>
          entry.title.trim().toLocaleLowerCase() === detail.title.trim().toLocaleLowerCase(),
      );
    if (existing) {
      database.setFavorite(existing.id, true);
      const associated = database.setFitGirlSlug(existing.id, slug);
      if (!associated.cover && savedDetail.cover.startsWith(`${appOrigin}/covers/`)) {
        return database.setCover(existing.id, savedDetail.cover);
      }
      return associated;
    }
    const cover = savedDetail.cover.startsWith(`${appOrigin}/covers/`) ? savedDetail.cover : null;
    return database.addGame({
      id: randomUUID(),
      title: detail.title,
      description: detail.description || "Saved from the FitGirl catalog.",
      genre: detail.genre || "PC Repack",
      releaseDate: detail.releaseYear ? String(detail.releaseYear) : "",
      developer: detail.developer || "FitGirl",
      publisher: detail.publisher || "FitGirl Repacks",
      cover,
      backgroundImage: null,
      isFavorite: true,
      fitGirlSlug: slug,
      executablePath: null,
      installPath: null,
      lastPlayedAt: null,
      createdAt: new Date().toISOString(),
    });
  });
  registerHandler("library:add-fitgirl-up-next", fitGirlSlugInput, async (slug) => {
    const cachedDetail = database.getFitGirlGameDetail(slug);
    const detail = cachedDetail ?? (await fitGirlCatalog.getGameDetail(slug));
    if (!cachedDetail) {
      const localDetail = await cacheFitGirlDetailArtwork(detail);
      database.saveFitGirlGameDetail(localDetail);
    }
    const savedDetail = database.getFitGirlGameDetail(slug) ?? detail;
    const existing = database
      .getGames()
      .find(
        (entry) =>
          entry.title.trim().toLocaleLowerCase() === detail.title.trim().toLocaleLowerCase(),
      );
    if (existing) {
      const associated = database.setFitGirlSlug(existing.id, slug);
      const queued = database.setUpNext(associated.id, true);
      if (!queued.cover && savedDetail.cover.startsWith(`${appOrigin}/covers/`)) {
        return database.setCover(queued.id, savedDetail.cover);
      }
      return queued;
    }
    const cover = savedDetail.cover.startsWith(`${appOrigin}/covers/`) ? savedDetail.cover : null;
    return database.addGame({
      id: randomUUID(),
      title: detail.title,
      description: detail.description || "Saved from the FitGirl catalog.",
      genre: detail.genre || "PC Repack",
      releaseDate: detail.releaseYear ? String(detail.releaseYear) : "",
      developer: detail.developer || "FitGirl",
      publisher: detail.publisher || "FitGirl Repacks",
      cover,
      backgroundImage: null,
      isFavorite: false,
      isUpNext: true,
      fitGirlSlug: slug,
      executablePath: null,
      installPath: null,
      lastPlayedAt: null,
      createdAt: new Date().toISOString(),
    });
  });
  registerHandler("library:choose-cover", gameIdInput, async (id, event) => {
    const game = database.getGame(id);
    if (!game) throw new Error("Game not found");
    const parent = getMainWindow(event);
    const options: OpenDialogOptions = {
      title: `Choose cover for ${game.title}`,
      properties: ["openFile"],
      filters: [{ name: "Game cover image", extensions: ["jpg", "jpeg", "png", "webp"] }],
    };
    const result = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) return game;
    const source = result.filePaths[0];
    const extension = extname(source).toLowerCase();
    if (![".jpg", ".jpeg", ".png", ".webp"].includes(extension)) {
      throw new Error("Choose a JPG, PNG, or WebP image.");
    }
    const imageInfo = await stat(source);
    if (!imageInfo.isFile() || imageInfo.size === 0 || imageInfo.size > 15 * 1024 * 1024) {
      throw new Error("The cover image must be smaller than 15 MB.");
    }
    const filename = `${id}${extension}`;
    const coverDirectory = join(app.getPath("userData"), "covers");
    await mkdir(coverDirectory, { recursive: true });
    await copyFile(source, join(coverDirectory, filename));
    return database.setCover(id, `${appOrigin}/covers/${filename}`);
  });
  registerHandler("library:choose-background", gameIdInput, async (id, event) => {
    const game = database.getGame(id);
    if (!game) throw new Error("Game not found");
    const parent = getMainWindow(event);
    const options: OpenDialogOptions = {
      title: `Choose home background for ${game.title}`,
      properties: ["openFile"],
      filters: [{ name: "Landscape image", extensions: ["jpg", "jpeg", "png", "webp"] }],
    };
    const result = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) return game;
    const source = result.filePaths[0];
    const extension = extname(source).toLowerCase();
    if (![".jpg", ".jpeg", ".png", ".webp"].includes(extension)) {
      throw new Error("Choose a JPG, PNG, or WebP image.");
    }
    const imageInfo = await stat(source);
    if (!imageInfo.isFile() || imageInfo.size === 0 || imageInfo.size > 15 * 1024 * 1024) {
      throw new Error("The background image must be smaller than 15 MB.");
    }
    const filename = `background-custom-${id}${extension}`;
    const artworkDirectory = join(app.getPath("userData"), "covers");
    await mkdir(artworkDirectory, { recursive: true });
    await copyFile(source, join(artworkDirectory, filename));
    return database.setBackgroundImage(id, `${appOrigin}/covers/${filename}`);
  });
  const findSteamArtwork = async (gameId: string, kind: "cover" | "background") => {
    const game = database.getGame(gameId);
    if (!game) throw new Error("Game not found");
    const cleanedTitle = game.title
      .replace(/\[[^\]]*(?:repack|fitgirl|dodi|version|build)[^\]]*\]/gi, " ")
      .replace(/\([^)]*(?:repack|fitgirl|dodi|version|build)[^)]*\)/gi, " ")
      .replace(/\b(?:fitgirl|dodi|repack|portable|preinstalled)\b.*$/i, " ")
      .replace(/\b(?:deluxe|ultimate|complete|definitive|goty)\s+edition\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    const searchTerms = [...new Set([cleanedTitle, game.title].filter(Boolean))];
    const searchResults: { id?: number; name?: string }[] = [];
    let reachedSteam = false;
    for (const term of searchTerms) {
      try {
        const response = await net.fetch(
          `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(term)}&l=english&cc=us`,
          { signal: AbortSignal.timeout(12000) },
        );
        if (!response.ok) continue;
        reachedSteam = true;
        const payload = (await response.json()) as { items?: { id?: number; name?: string }[] };
        searchResults.push(...(payload.items ?? []));
      } catch {
        // Try the next title variant.
      }
    }
    const ranked = rankSteamSearchResults(game.title, searchResults).slice(0, 8);
    const candidate = ranked.find((result) => isConfidentSteamMatch(result.score, game.title));
    if (!candidate) {
      try {
        const fitGirlGames = await fitGirlCatalog.getCatalog();
        const fitGirlMatches = rankSteamSearchResults(
          game.title,
          fitGirlGames.map((item, index) => ({ id: index + 1, name: item.title })),
        );
        const fitGirlMatch = fitGirlMatches.find((item) =>
          isConfidentSteamMatch(item.score, game.title),
        );
        const summary = fitGirlMatch
          ? fitGirlGames.find((item) => item.title === fitGirlMatch.name)
          : undefined;
        if (summary) {
          const urls =
            kind === "cover"
              ? [summary.cover]
              : (await fitGirlCatalog.getGameDetail(summary.id)).screenshots;
          for (const url of urls.filter(Boolean)) {
            const cached =
              kind === "cover"
                ? await cacheRemoteCover(url, `${kind}-${game.id}`)
                : await cacheRemoteArtwork(url, `${kind}-${game.id}`);
            if (cached) {
              return kind === "cover"
                ? database.setCover(gameId, cached)
                : database.setBackgroundImage(gameId, cached);
            }
          }
        }
      } catch {
        // The secondary, unsigned source is best-effort; keep the actionable Steam error.
      }
      if (!ranked.length) {
        throw new Error(
          reachedSteam
            ? "Steam couldn't find this game and FitGirl had no matching artwork. Try the game's full store title, or choose an image from your device."
            : "Steam artwork search could not be reached. Check your connection and try again, or choose an image from your device.",
        );
      }
      throw new Error(
        `Steam returned similar titles (${ranked
          .slice(0, 3)
          .map((r) => r.name)
          .join(
            ", ",
          )}) but none were a safe match. Edit the library title to the game's store title and retry.`,
      );
    }
    for (const result of ranked.filter((item) => item.score >= candidate.score - 0.2).slice(0, 5)) {
      try {
        const response = await net.fetch(
          `https://store.steampowered.com/api/appdetails?appids=${result.id}&cc=us&l=en`,
          { signal: AbortSignal.timeout(12000) },
        );
        if (!response.ok) continue;
        const details = (await response.json()) as Record<
          string,
          {
            success?: boolean;
            data?: {
              background_raw?: string;
              background?: string;
              header_image?: string;
              library_capsule?: string;
              screenshots?: { path_full?: string }[];
            };
          }
        >;
        const data = details[String(result.id)];
        if (!data?.success) continue;
        const urls =
          kind === "cover"
            ? [
                data.data?.library_capsule,
                `https://cdn.akamai.steamstatic.com/steam/apps/${result.id}/library_600x900.jpg`,
              ]
            : [
                data.data?.background_raw,
                data.data?.background,
                ...(data.data?.screenshots ?? []).map((shot) => shot.path_full),
                `https://cdn.akamai.steamstatic.com/steam/apps/${result.id}/library_hero.jpg`,
                data.data?.header_image,
              ];
        for (const url of [...new Set(urls.filter((value): value is string => Boolean(value)))]) {
          const cached =
            kind === "cover"
              ? await cacheRemoteCover(url, `${kind}-${game.id}`)
              : await cacheRemoteArtwork(url, `${kind}-${game.id}`);
          if (cached) {
            return kind === "cover"
              ? database.setCover(gameId, cached)
              : database.setBackgroundImage(gameId, cached);
          }
        }
      } catch {
        // Incomplete Steam data or one unavailable image should not end the search.
      }
    }
    throw new Error(
      `Steam matched ${candidate.name} but didn't provide a downloadable ${kind} image. You can choose one from your device.`,
    );
  };
  registerHandler("library:find-cover", gameIdInput, (id) => findSteamArtwork(id, "cover"));
  registerHandler("library:find-background", gameIdInput, (id) =>
    findSteamArtwork(id, "background"),
  );
  registerHandler("library:launch", gameIdInput, async (id) => {
    const game = database.getGame(id);
    if (!game?.executablePath || !existsSync(game.executablePath))
      throw new Error("Choose a valid executable for this game first.");
    const child = spawn(game.executablePath, [], {
      cwd:
        game.installPath && existsSync(game.installPath)
          ? game.installPath
          : dirname(game.executablePath),
      detached: false,
      stdio: "ignore",
    });
    await new Promise<void>((resolve, reject) => {
      const onError = (error: NodeJS.ErrnoException) => {
        if (process.platform === "win32" && error.code === "EACCES") {
          void launchWithWindowsShell(id, game.executablePath!).then(resolve, reject);
          return;
        }
        reject(error);
      };
      child.once("error", onError);
      child.once("spawn", () => {
        const startedAt = Date.now();
        database.markPlayed(id);
        child.removeListener("error", onError);
        child.on("error", () => undefined);
        child.once("close", () => database.addPlaytime(id, (Date.now() - startedAt) / 1000));
        resolve();
      });
    });
  });
  registerHandler("settings:get", noInput, () => database.getSettings(defaultSettings()));
  registerHandler("settings:storage", noInput, async () => {
    const settings = database.getSettings(defaultSettings());
    const info = await statfs(settings.installDirectory).catch(() => null);
    return info
      ? { totalBytes: info.blocks * info.bsize, freeBytes: info.bavail * info.bsize }
      : { totalBytes: null, freeBytes: null };
  });
  registerHandler("settings:storage-overview", noInput, async (): Promise<StorageOverview> => {
    const settings = database.getSettings(defaultSettings());
    const drive = await statfs(settings.installDirectory).catch(() => null);
    const games: StorageGameUsage[] = [];
    const measuredPaths = new Map<string, Promise<number>>();
    const installedGames = database
      .getGames()
      .filter((game): game is LibraryGame & { installPath: string } =>
        Boolean(game.executablePath && game.installPath),
      );

    for (const game of installedGames) {
      const installPath = resolve(game.installPath);
      const key = process.platform === "win32" ? installPath.toLowerCase() : installPath;
      let measurement = measuredPaths.get(key);
      if (!measurement) {
        measurement = measureDirectoryBytes(installPath);
        measuredPaths.set(key, measurement);
      }
      try {
        games.push({
          id: game.id,
          title: game.title,
          installPath,
          sizeBytes: await measurement,
          error: null,
        });
      } catch {
        games.push({
          id: game.id,
          title: game.title,
          installPath,
          sizeBytes: null,
          error: "Folder is missing or could not be read.",
        });
      }
    }

    const uniqueSizes = new Map<string, number>();
    for (const game of games) {
      if (game.sizeBytes === null) continue;
      const key = process.platform === "win32" ? game.installPath.toLowerCase() : game.installPath;
      uniqueSizes.set(key, game.sizeBytes);
    }

    return {
      installDirectory: settings.installDirectory,
      totalBytes: drive ? drive.blocks * drive.bsize : null,
      freeBytes: drive ? drive.bavail * drive.bsize : null,
      games,
      scannedAt: new Date().toISOString(),
      installedGameBytes: [...uniqueSizes.values()].reduce((sum, bytes) => sum + bytes, 0),
    };
  });
  registerHandler("settings:choose-directory", directoryKindInput, async (kind, event) => {
    const parent = getMainWindow(event);
    const current = database.getSettings(defaultSettings());
    const defaultPath = kind === "download" ? current.downloadDirectory : current.installDirectory;
    const options: OpenDialogOptions = {
      properties: ["openDirectory", "createDirectory"],
      defaultPath,
    };
    const result = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options);
    const selected = result.canceled ? null : (result.filePaths[0] ?? null);
    if (selected) selectedDirectories.add(resolve(selected));
    return selected;
  });
  registerHandler("settings:save", settingsInput, async (settings) => {
    const current = database.getSettings(defaultSettings());
    const safe = {
      downloadDirectory: resolve(settings.downloadDirectory),
      installDirectory: resolve(settings.installDirectory),
    };
    for (const key of ["downloadDirectory", "installDirectory"] as const) {
      if (safe[key] !== resolve(current[key]) && !selectedDirectories.has(safe[key])) {
        throw new Error("Choose folders using the NEXUS folder picker.");
      }
    }
    selectedDirectories.delete(safe.downloadDirectory);
    selectedDirectories.delete(safe.installDirectory);
    await Promise.all([
      mkdir(safe.downloadDirectory, { recursive: true }),
      mkdir(safe.installDirectory, { recursive: true }),
    ]);
    return database.saveSettings(safe);
  });
  registerHandler("downloads:list", noInput, () => database.getDownloads());
  registerHandler("downloads:add", downloadUrlInput, async (rawUrl, event) => {
    const url = validateHttpUrl(rawUrl);
    const settings = database.getSettings(defaultSettings());
    const name = basename(new URL(url).pathname) || "download";
    const options: SaveDialogOptions = {
      defaultPath: join(settings.downloadDirectory, name),
    };
    const parent = getMainWindow(event);
    const result = parent
      ? await dialog.showSaveDialog(parent, options)
      : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return null;
    const item: DownloadItem = {
      id: randomUUID(),
      title: basename(result.filePath),
      url,
      destinationPath: result.filePath,
      totalBytes: null,
      receivedBytes: 0,
      state: "queued",
      error: null,
      createdAt: new Date().toISOString(),
    };
    database.addDownload(item);
    void startDownload(item.id);
    return item;
  });
  registerHandler("downloads:cancel", gameIdInput, (id) => {
    activeDownloads.get(id)?.abort();
    const item = database.getDownload(id);
    if (item && !activeDownloads.has(id)) database.updateDownload(id, { state: "cancelled" });
  });
  registerHandler("downloads:resume", gameIdInput, (id) => {
    const item = database.getDownload(id);
    if (!item || item.state === "completed") throw new Error("Download cannot be resumed.");
    void startDownload(id);
  });
  registerHandler("library:add-metadata", metadataIdInput, async (id) => {
    const record = (await getMetadataCatalog()).find((game) => game.id === id);
    if (!record) throw new Error("Metadata item not found");
    const existing = database
      .getGames()
      .find((game) => game.title.toLocaleLowerCase() === record.title.toLocaleLowerCase());
    if (existing) return existing;
    return database.addGame({
      id: randomUUID(),
      title: record.title,
      description: record.description,
      genre: record.genre,
      releaseDate: record.releaseDate,
      developer: record.developer,
      publisher: record.publisher,
      cover: await cacheArtwork(record),
      executablePath: null,
      installPath: null,
      lastPlayedAt: null,
      createdAt: new Date().toISOString(),
    });
  });
  registerHandler("metadata:catalog", noInput, () => getMetadataCatalog());
  registerHandler("fitgirl:catalog", noInput, async () =>
    (await fitGirlCatalog.getCatalog()).map((game) => ({
      ...game,
      cover: game.cover ? `${appOrigin}/remote-image?url=${encodeURIComponent(game.cover)}` : "",
    })),
  );
  registerHandler("fitgirl:favorites", noInput, () =>
    database
      .getGames()
      .filter((game) => game.isFavorite && game.fitGirlSlug)
      .map((game) => {
        const detail = database.getFitGirlGameDetail(game.fitGirlSlug!);
        return {
          id: game.fitGirlSlug!,
          title: game.title,
          cover: fitGirlImageForRenderer(game.cover || detail?.cover || ""),
          href: detail?.originalUrl || `https://fitgirl-repacks.site/${game.fitGirlSlug}/`,
        };
      }),
  );
  registerHandler("recommendations:catalog", noInput, async () => {
    if (recommendationCache && Date.now() - recommendationCache.fetchedAt < 15 * 60_000) {
      return recommendationCache.games.map((game) => ({
        ...game,
        cover: game.cover ? `${appOrigin}/remote-image?url=${encodeURIComponent(game.cover)}` : "",
      }));
    }
    const [response, chartsResponse] = await Promise.all([
      net.fetch("https://store.steampowered.com/api/featuredcategories/?cc=us&l=en"),
      net
        .fetch("https://api.steampowered.com/ISteamChartsService/GetMostPlayedGames/v1/")
        .catch(() => null),
    ]);
    if (!response.ok) throw new Error(`Steam recommendations unavailable (${response.status})`);
    const payload = (await response.json()) as Record<string, unknown>;
    const categories = [
      ["Top sellers", payload.top_sellers],
      ["New releases", payload.new_releases],
      ["Coming soon", payload.coming_soon],
    ] as const;
    const games = new Map<
      string,
      { id: string; title: string; category: string; cover: string; href: string; price: string }
    >();
    for (const [category, raw] of categories) {
      if (!raw || typeof raw !== "object") continue;
      const items = (raw as { items?: unknown }).items;
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const record = item as Record<string, unknown>;
        const id = String(record.id ?? "");
        const title = typeof record.name === "string" ? record.name : "";
        if (!/^\d+$/.test(id) || !title) continue;
        const cover = [record.header_image, record.large_capsule, record.small_capsule].find(
          (value) => typeof value === "string" && value.startsWith("https://"),
        ) as string | undefined;
        const priceInfo = record.final_price as { final_formatted?: unknown } | undefined;
        const price =
          typeof priceInfo?.final_formatted === "string" ? priceInfo.final_formatted : "";
        const key = `${id}:${category}`;
        games.set(key, {
          id,
          title,
          category,
          cover: cover ?? "",
          href: `https://store.steampowered.com/app/${id}/`,
          price,
        });
      }
    }
    // Steam's public chart endpoint supplies current player rankings; resolve
    // the app names in one batched Store request so the Explore list is useful.
    if (chartsResponse?.ok) {
      try {
        const chartPayload = (await chartsResponse.json()) as {
          response?: { ranks?: { appid?: number; rank?: number }[] };
        };
        const ranks =
          chartPayload.response?.ranks
            ?.filter((entry) => Number.isInteger(entry.appid))
            .slice(0, 100) ?? [];
        const ids = ranks.map((entry) => String(entry.appid));
        if (ids.length) {
          const detailsResponse = await net.fetch(
            `https://store.steampowered.com/api/appdetails?appids=${ids.join(",")}&cc=us&l=en`,
          );
          if (detailsResponse.ok) {
            const details = (await detailsResponse.json()) as Record<
              string,
              { success?: boolean; data?: Record<string, unknown> }
            >;
            for (const entry of ranks) {
              const id = String(entry.appid);
              const game = details[id]?.data;
              if (!game || typeof game.name !== "string") continue;
              const cover =
                typeof game.header_image === "string"
                  ? game.header_image
                  : `https://cdn.akamai.steamstatic.com/steam/apps/${id}/header.jpg`;
              games.set(`${id}:Most played`, {
                id,
                title: game.name,
                category: "Most played",
                cover,
                href: `https://store.steampowered.com/app/${id}/`,
                price: "",
              });
            }
          }
        }
      } catch (error) {
        console.warn("Could not load Steam most-played chart:", error);
      }
    }
    if (games.size === 0) throw new Error("Steam returned no recommendation data");
    recommendationCache = { games: [...games.values()], fetchedAt: Date.now() };
    return recommendationCache.games.map((game) => ({
      ...game,
      cover: game.cover ? `${appOrigin}/remote-image?url=${encodeURIComponent(game.cover)}` : "",
    }));
  });
  registerHandler(
    "fitgirl:detail",
    z
      .string()
      .min(1)
      .max(200)
      .regex(/^[a-z0-9][a-z0-9-]*$/i),
    async (slug) => {
      const detail =
        database.getFitGirlGameDetail(slug) ?? (await fitGirlCatalog.getGameDetail(slug));
      return {
        ...detail,
        cover: fitGirlImageForRenderer(detail.cover),
        screenshots: detail.screenshots.map(fitGirlImageForRenderer),
      };
    },
  );

  registerHandler("library:add-external-metadata", externalMetadataInput, (input) => {
    const existing = database
      .getGames()
      .find((game) => game.title.toLocaleLowerCase() === input.title.toLocaleLowerCase());
    if (existing)
      return !existing.cover && input.cover
        ? database.setCover(existing.id, input.cover)
        : existing;
    return database.addGame({
      id: randomUUID(),
      title: input.title,
      description: input.description,
      genre: input.genre,
      releaseDate: input.releaseDate,
      developer: input.developer,
      publisher: input.publisher,
      cover: input.cover,
      executablePath: null,
      installPath: null,
      lastPlayedAt: null,
      createdAt: new Date().toISOString(),
    });
  });

  registerHandler("torrents:open", torrentUrlInput, async (url) => {
    await shell.openExternal(url);
  });

  registerHandler("torrents:choose-directory", gameDownloadTitleInput, async (gameTitle, event) => {
    const settings = database.getSettings(defaultSettings());
    const parent = getMainWindow(event);
    const options: OpenDialogOptions = {
      title: `Choose download destination for ${gameTitle}`,
      properties: ["openDirectory", "createDirectory"],
      defaultPath: settings.downloadDirectory,
      buttonLabel: "Download here",
    };
    const result = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  /* ─────────────── BitTorrent Handlers ─────────────── */

  registerHandler("torrents:add", torrentAddInput, async ({ url, savePath, gameTitle }) => {
    const resolvedSavePath = resolve(savePath);
    if (
      resolvedSavePath === parse(resolvedSavePath).root ||
      basename(resolvedSavePath).toLocaleLowerCase() !==
        safeGameFolderName(gameTitle).toLocaleLowerCase()
    ) {
      throw new Error("Choose a dedicated folder for this game's download.");
    }
    await mkdir(resolvedSavePath, { recursive: true });
    return new Promise<string>((resolve, reject) => {
      const torrent = torrentClient.add(url, { path: resolvedSavePath });
      torrent.once("done", () => {
        const setup = torrent.files.find(
          (file) => basename(file.path).toLowerCase() === "setup.exe",
        );
        const setupPath = setup ? resolvePath(resolvedSavePath, setup.path) : null;
        // A completed torrent should not keep uploading. Close WebTorrent's chunk
        // store while preserving the downloaded files so setup can inspect them.
        torrent.destroy({}, (closeError) => {
          if (closeError) {
            console.error("Could not release completed torrent files:", closeError);
            return;
          }
          if (!setupPath) return;
          launchSetupAndTrackCompletion(setupPath, resolvedSavePath, gameTitle);
        });
      });
      let settled = false;
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        torrent.destroy();
        reject(new Error("Timed out while reading the torrent. Check the link and try again."));
      }, 60_000);
      const finish = (infoHash: string) => {
        if (settled || !infoHash) return;
        settled = true;
        clearTimeout(timeout);
        resolve(infoHash);
      };
      torrent.on("infoHash", () => finish(torrent.infoHash));
      torrent.on("error", (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        reject(err instanceof Error ? err : new Error(err));
      });
      finish(torrent.infoHash);
    });
  });

  registerHandler("torrents:list", noInput, () => {
    return torrentClient.torrents.map((t) => ({
      infoHash: t.infoHash,
      name: t.name || "Loading...",
      progress: t.progress,
      downloadSpeed: t.downloadSpeed,
      uploadSpeed: t.uploadSpeed,
      numPeers: t.numPeers,
      timeRemaining: t.timeRemaining,
      downloaded: t.downloaded,
      length: t.length || 0,
      savePath: t.path,
      state: t.paused
        ? ("paused" as const)
        : t.done
          ? ("seeding" as const)
          : ("downloading" as const),
    }));
  });

  registerHandler("torrents:pause", z.string(), async (infoHash) => {
    const torrent = await torrentClient.get(infoHash);
    if (torrent) {
      torrent.pause();
      // pause() prevents new peer connections and piece requests, but active wires can
      // continue delivering already-requested pieces. Close them so pausing also stops
      // network traffic; resume() will discover peers again.
      for (const wire of [...torrent.wires]) wire.destroy();
    }
  });

  registerHandler("torrents:resume", z.string(), async (infoHash) => {
    const torrent = await torrentClient.get(infoHash);
    if (torrent) torrent.resume();
  });

  registerHandler("torrents:remove", z.string(), async (infoHash) => {
    const torrent = await torrentClient.get(infoHash);
    if (torrent) {
      torrent.destroy();
    }
  });
}

async function serveRenderer(): Promise<void> {
  const rendererDirectory = app.isPackaged
    ? join(process.resourcesPath, "renderer")
    : join(app.getAppPath(), ".output", "public");

  await protocol.handle(appScheme, async (request) => {
    const requestUrl = new URL(request.url);
    if (requestUrl.pathname === "/remote-image") {
      const source = new URL(requestUrl.searchParams.get("url") ?? "");
      if (source.protocol !== "https:" || !source.hostname.includes(".")) {
        return new Response("Invalid image URL", { status: 400 });
      }
      try {
        const response = await net.fetch(source.toString(), {
          headers: { Referer: "https://fitgirl-repacks.site/" },
        });
        const contentType = response.headers.get("content-type") ?? "";
        if (!response.ok || !contentType.startsWith("image/")) {
          return new Response("Image unavailable", { status: 404 });
        }
        const bytes = Buffer.from(await response.arrayBuffer());
        if (bytes.byteLength > 15 * 1024 * 1024)
          return new Response("Image too large", { status: 413 });
        return new Response(bytes, {
          headers: { "Content-Type": contentType, "Cache-Control": "public, max-age=86400" },
        });
      } catch {
        return new Response("Image unavailable", { status: 502 });
      }
    }
    const requestedPath = decodeURIComponent(requestUrl.pathname).replace(/^\/+/, "");
    const isCover = requestedPath.startsWith("covers/");
    const baseDirectory = isCover ? join(app.getPath("userData"), "covers") : rendererDirectory;
    const relativePath = isCover
      ? requestedPath.slice("covers/".length)
      : requestedPath || "_shell.html";
    const candidate = resolve(baseDirectory, relativePath);
    const insideDirectory =
      candidate === baseDirectory || candidate.startsWith(`${baseDirectory}${sep}`);
    const filePath =
      insideDirectory && existsSync(candidate) ? candidate : join(rendererDirectory, "_shell.html");
    return net.fetch(pathToFileURL(filePath).toString());
  });
}

function applyContentSecurityPolicy(window: BrowserWindow): void {
  window.webContents.session.webRequest.onHeadersReceived((details, callback) => {
    if (!details.url.startsWith(`${appOrigin}/`)) {
      callback({});
      return;
    }
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [
          "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: https:; font-src 'self' data: https://fonts.gstatic.com; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
        ],
      },
    });
  });
}

async function createMainWindow(): Promise<void> {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1280,
    minHeight: 720,
    frame: false,
    fullscreen: true,
    autoHideMenuBar: true,
    backgroundColor: "#0b0b0b",
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  window.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    if (input.key === "F11") {
      event.preventDefault();
      window.setFullScreen(!window.isFullScreen());
    } else if (input.key === "Escape" && window.isFullScreen()) {
      window.setFullScreen(false);
    }
  });

  applyContentSecurityPolicy(window);
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (url.startsWith(`${appOrigin}/`) || url.startsWith(`${devServerUrl}/`)) return;
    event.preventDefault();
    if (url.startsWith("https://") || url.startsWith("http://")) void shell.openExternal(url);
  });

  if (app.isPackaged) {
    await window.loadURL(`${appOrigin}/`);
  } else {
    await window.loadURL(devServerUrl);
  }
}

let lastTorrentBroadcast = 0;
function broadcastTorrentProgress(): void {
  if (!torrentClient || torrentClient.torrents.length === 0) return;
  const now = Date.now();
  if (now - lastTorrentBroadcast < 1000) return;
  lastTorrentBroadcast = now;

  const statuses: TorrentStatus[] = torrentClient.torrents.map((t) => ({
    infoHash: t.infoHash,
    name: t.name || "Loading...",
    progress: t.progress,
    downloadSpeed: t.downloadSpeed,
    uploadSpeed: t.uploadSpeed,
    numPeers: t.numPeers,
    timeRemaining: t.timeRemaining,
    downloaded: t.downloaded,
    length: t.length || 0,
    savePath: t.path,
    state: t.paused ? "paused" : t.done ? "seeding" : "downloading",
  }));

  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send("torrents:progress", statuses);
  }
}

app
  .whenReady()
  .then(async () => {
    await initializeDatabase();
    const { default: WebTorrentClient } = await import("webtorrent");
    torrentClient = new WebTorrentClient({
      maxConns: 50,
    });
    setInterval(broadcastTorrentProgress, 1000);
    registerIpcHandlers();
    if (app.isPackaged) await serveRenderer();
    await createMainWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) void createMainWindow();
    });
  })
  .catch((error: unknown) => {
    console.error("NEXUS failed to start", error);
    app.quit();
  });

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
