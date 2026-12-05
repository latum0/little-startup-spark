import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { SqlJsStatic, SqlValue } from "sql.js";
import type {
  AppSettings,
  DownloadItem,
  GameMetadataInput,
  LibraryGame,
  FitGirlGameDetail,
  GameCollection,
  MetadataRecord,
} from "./shared.cjs";

type QueryParameters = SqlValue[] | Record<string, SqlValue> | null | undefined;

class PersistentSqlite {
  private readonly db: InstanceType<SqlJsStatic["Database"]>;
  private transactionDepth = 0;

  constructor(
    private readonly path: string,
    sql: SqlJsStatic,
  ) {
    const file =
      path !== ":memory:" && existsSync(path) ? new Uint8Array(readFileSync(path)) : undefined;
    this.db = new sql.Database(file);
  }

  pragma(_statement: string): void {
    // sql.js uses an in-memory database; durability is provided by export-to-file after writes.
  }

  exec(sql: string): void {
    this.db.exec(sql);
    this.persist();
  }

  prepare(sql: string) {
    return {
      all: (...args: unknown[]) => this.queryRows(sql, args),
      get: (...args: unknown[]) => this.queryRows(sql, args)[0],
      run: (...args: unknown[]) => this.execute(sql, args),
    };
  }

  transaction<T>(callback: () => T): () => T {
    return () => {
      this.db.run("BEGIN TRANSACTION");
      this.transactionDepth++;
      try {
        const result = callback();
        this.db.run("COMMIT");
        this.transactionDepth--;
        this.persist();
        return result;
      } catch (error) {
        this.db.run("ROLLBACK");
        this.transactionDepth--;
        throw error;
      }
    };
  }

  close(): void {
    this.persist();
    this.db.close();
  }

  private queryRows(sql: string, args: unknown[]): Record<string, unknown>[] {
    const statement = this.db.prepare(sql);
    const values = this.normalize(args);
    if (values) statement.bind(values);
    const rows: Record<string, unknown>[] = [];
    while (statement.step()) rows.push(statement.getAsObject());
    statement.free();
    return rows;
  }

  private execute(sql: string, args: unknown[]): { changes: number } {
    this.db.run(sql, this.normalize(args));
    const changes = this.db.getRowsModified();
    this.persist();
    return { changes };
  }

  private normalize(args: unknown[]): QueryParameters {
    if (args.length === 0) return null;
    if (args.length === 1 && args[0] === undefined) return null;
    if (args.length === 1 && Array.isArray(args[0])) return args[0] as SqlValue[];
    if (args.length === 1 && args[0] !== null && typeof args[0] === "object") {
      return Object.fromEntries(
        Object.entries(args[0] as Record<string, SqlValue>).map(([key, value]) => [
          key.startsWith("@") || key.startsWith(":") || key.startsWith("$") ? key : `@${key}`,
          value,
        ]),
      );
    }
    return args as SqlValue[];
  }

  private persist(): void {
    if (this.path !== ":memory:" && this.transactionDepth === 0) {
      writeFileSync(this.path, this.db.export());
    }
  }
}

export class NexusDatabase {
  private readonly db: PersistentSqlite;

  constructor(path: string, sql: SqlJsStatic) {
    this.db = new PersistentSqlite(path, sql);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS games (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        genre TEXT NOT NULL DEFAULT '',
        release_date TEXT NOT NULL DEFAULT '',
        developer TEXT NOT NULL DEFAULT '',
        publisher TEXT NOT NULL DEFAULT '',
        cover TEXT,
        background_image TEXT,
        is_favorite INTEGER NOT NULL DEFAULT 0,
        is_finished INTEGER NOT NULL DEFAULT 0,
        is_up_next INTEGER NOT NULL DEFAULT 0,
        fitgirl_slug TEXT,
        executable_path TEXT,
        install_path TEXT,
        save_path TEXT,
        personal_notes TEXT NOT NULL DEFAULT '',
        personal_rating INTEGER,
        last_played_at TEXT,
        playtime_seconds INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS games_executable_path ON games(executable_path) WHERE executable_path IS NOT NULL;
      CREATE TABLE IF NOT EXISTS downloads (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        destination_path TEXT NOT NULL,
        total_bytes INTEGER,
        received_bytes INTEGER NOT NULL DEFAULT 0,
        state TEXT NOT NULL,
        error TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS collections (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL COLLATE NOCASE UNIQUE,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS collection_games (
        collection_id TEXT NOT NULL,
        game_id TEXT NOT NULL,
        PRIMARY KEY (collection_id, game_id)
      );
      CREATE TABLE IF NOT EXISTS metadata_cache (
        cache_key TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS fitgirl_game_details (
        slug TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        cached_at TEXT NOT NULL
      );
    `);
    const gameColumns = this.db.prepare("PRAGMA table_info(games)").all();
    if (!gameColumns.some((column) => column.name === "background_image")) {
      this.db.exec("ALTER TABLE games ADD COLUMN background_image TEXT");
    }
    if (!gameColumns.some((column) => column.name === "is_favorite")) {
      this.db.exec("ALTER TABLE games ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0");
    }
    if (!gameColumns.some((column) => column.name === "is_finished")) {
      this.db.exec("ALTER TABLE games ADD COLUMN is_finished INTEGER NOT NULL DEFAULT 0");
    }
    if (!gameColumns.some((column) => column.name === "is_up_next")) {
      this.db.exec("ALTER TABLE games ADD COLUMN is_up_next INTEGER NOT NULL DEFAULT 0");
    }
    if (!gameColumns.some((column) => column.name === "playtime_seconds")) {
      this.db.exec("ALTER TABLE games ADD COLUMN playtime_seconds INTEGER NOT NULL DEFAULT 0");
    }
    if (!gameColumns.some((column) => column.name === "fitgirl_slug")) {
      this.db.exec("ALTER TABLE games ADD COLUMN fitgirl_slug TEXT");
    }
    if (!gameColumns.some((column) => column.name === "save_path")) {
      this.db.exec("ALTER TABLE games ADD COLUMN save_path TEXT");
    }
    if (!gameColumns.some((column) => column.name === "personal_notes")) {
      this.db.exec("ALTER TABLE games ADD COLUMN personal_notes TEXT NOT NULL DEFAULT ''");
    }
    if (!gameColumns.some((column) => column.name === "personal_rating")) {
      this.db.exec("ALTER TABLE games ADD COLUMN personal_rating INTEGER");
    }
    this.db.prepare("UPDATE downloads SET state = 'cancelled' WHERE state = 'downloading'").run();
  }

  getGames(): LibraryGame[] {
    const games = this.db
      .prepare(
        `SELECT id, title, description, genre, release_date AS releaseDate,
      developer, publisher, cover, background_image AS backgroundImage,
      is_favorite AS isFavorite,
      is_finished AS isFinished,
      is_up_next AS isUpNext,
      fitgirl_slug AS fitGirlSlug,
      executable_path AS executablePath, install_path AS installPath, save_path AS savePath,
      personal_notes AS personalNotes, personal_rating AS personalRating,
      last_played_at AS lastPlayedAt, playtime_seconds AS playtimeSeconds,
      created_at AS createdAt FROM games ORDER BY title COLLATE NOCASE`,
      )
      .all() as unknown as (Omit<LibraryGame, "isFavorite" | "isFinished" | "isUpNext"> & {
      isFavorite: number;
      isFinished: number;
      isUpNext: number;
    })[];
    return games.map((game) => ({
      ...game,
      isFavorite: Boolean(game.isFavorite),
      isFinished: Boolean(game.isFinished),
      isUpNext: Boolean(game.isUpNext),
    }));
  }

  getCollections(): GameCollection[] {
    const collections = this.db
      .prepare(
        "SELECT id, name, created_at AS createdAt FROM collections ORDER BY name COLLATE NOCASE",
      )
      .all() as unknown as Omit<GameCollection, "gameIds">[];
    const memberships = this.db
      .prepare("SELECT collection_id AS collectionId, game_id AS gameId FROM collection_games")
      .all() as { collectionId: string; gameId: string }[];
    return collections.map((collection) => ({
      ...collection,
      gameIds: memberships
        .filter((membership) => membership.collectionId === collection.id)
        .map((membership) => membership.gameId),
    }));
  }

  createCollection(id: string, name: string): GameCollection {
    this.db
      .prepare("INSERT INTO collections (id, name, created_at) VALUES (?, ?, ?)")
      .run(id, name, new Date().toISOString());
    return this.getCollections().find((collection) => collection.id === id)!;
  }

  renameCollection(id: string, name: string): GameCollection {
    this.db.prepare("UPDATE collections SET name = ? WHERE id = ?").run(name, id);
    const collection = this.getCollections().find((item) => item.id === id);
    if (!collection) throw new Error("Collection not found");
    return collection;
  }

  deleteCollection(id: string): void {
    this.db.prepare("DELETE FROM collection_games WHERE collection_id = ?").run(id);
    this.db.prepare("DELETE FROM collections WHERE id = ?").run(id);
  }

  addGameToCollection(collectionId: string, gameId: string): void {
    this.db
      .prepare("INSERT OR IGNORE INTO collection_games (collection_id, game_id) VALUES (?, ?)")
      .run(collectionId, gameId);
  }

  removeGameFromCollection(collectionId: string, gameId: string): void {
    this.db
      .prepare("DELETE FROM collection_games WHERE collection_id = ? AND game_id = ?")
      .run(collectionId, gameId);
  }

  getGame(id: string): LibraryGame | undefined {
    const game = this.db
      .prepare(
        `SELECT id, title, description, genre, release_date AS releaseDate,
      developer, publisher, cover, background_image AS backgroundImage,
      is_favorite AS isFavorite,
      is_finished AS isFinished,
      is_up_next AS isUpNext,
      fitgirl_slug AS fitGirlSlug,
      executable_path AS executablePath, install_path AS installPath, save_path AS savePath,
      personal_notes AS personalNotes, personal_rating AS personalRating,
      last_played_at AS lastPlayedAt, playtime_seconds AS playtimeSeconds,
      created_at AS createdAt FROM games WHERE id = ?`,
      )
      .get(id) as unknown as
      | (Omit<LibraryGame, "isFavorite" | "isFinished" | "isUpNext"> & {
          isFavorite: number;
          isFinished: number;
          isUpNext: number;
        })
      | undefined;
    return game
      ? {
          ...game,
          isFavorite: Boolean(game.isFavorite),
          isFinished: Boolean(game.isFinished),
          isUpNext: Boolean(game.isUpNext),
        }
      : undefined;
  }

  addGame(game: LibraryGame): LibraryGame {
    this.db
      .prepare(
        `INSERT INTO games (id, title, description, genre, release_date, developer, publisher,
      cover, background_image, is_favorite, is_finished, is_up_next, fitgirl_slug, executable_path, install_path, created_at) VALUES (@id, @title, @description, @genre,
      @releaseDate, @developer, @publisher, @cover, @backgroundImage, @isFavorite, @isFinished, @isUpNext, @fitGirlSlug, @executablePath, @installPath, @createdAt)`,
      )
      .run({
        ...game,
        backgroundImage: game.backgroundImage ?? null,
        isFavorite: game.isFavorite ? 1 : 0,
        isFinished: game.isFinished ? 1 : 0,
        isUpNext: game.isUpNext ? 1 : 0,
      });
    return this.getGame(game.id)!;
  }

  setExecutable(id: string, executablePath: string, installPath: string): LibraryGame {
    this.db
      .prepare("UPDATE games SET executable_path = ?, install_path = ? WHERE id = ?")
      .run(executablePath, installPath, id);
    const game = this.getGame(id);
    if (!game) throw new Error("Game not found");
    return game;
  }

  setSavePath(id: string, savePath: string): LibraryGame {
    this.db.prepare("UPDATE games SET save_path = ? WHERE id = ?").run(savePath, id);
    const game = this.getGame(id);
    if (!game) throw new Error("Game not found");
    return game;
  }

  setCover(id: string, cover: string): LibraryGame {
    this.db.prepare("UPDATE games SET cover = ? WHERE id = ?").run(cover, id);
    const game = this.getGame(id);
    if (!game) throw new Error("Game not found");
    return game;
  }

  setBackgroundImage(id: string, image: string): LibraryGame {
    this.db.prepare("UPDATE games SET background_image = ? WHERE id = ?").run(image, id);
    const game = this.getGame(id);
    if (!game) throw new Error("Game not found");
    return game;
  }

  setFavorite(id: string, isFavorite: boolean): LibraryGame {
    this.db.prepare("UPDATE games SET is_favorite = ? WHERE id = ?").run(isFavorite ? 1 : 0, id);
    const game = this.getGame(id);
    if (!game) throw new Error("Game not found");
    return game;
  }

  setFinished(id: string, isFinished: boolean): LibraryGame {
    this.db.prepare("UPDATE games SET is_finished = ? WHERE id = ?").run(isFinished ? 1 : 0, id);
    const game = this.getGame(id);
    if (!game) throw new Error("Game not found");
    return game;
  }

  setUpNext(id: string, isUpNext: boolean): LibraryGame {
    this.db.prepare("UPDATE games SET is_up_next = ? WHERE id = ?").run(isUpNext ? 1 : 0, id);
    const game = this.getGame(id);
    if (!game) throw new Error("Game not found");
    return game;
  }

  setFitGirlSlug(id: string, slug: string): LibraryGame {
    this.db.prepare("UPDATE games SET fitgirl_slug = ? WHERE id = ?").run(slug, id);
    const game = this.getGame(id);
    if (!game) throw new Error("Game not found");
    return game;
  }

  getFitGirlGameDetail(slug: string): FitGirlGameDetail | undefined {
    const row = this.db
      .prepare("SELECT payload FROM fitgirl_game_details WHERE slug = ?")
      .get(slug) as { payload: string } | undefined;
    return row ? (JSON.parse(row.payload) as FitGirlGameDetail) : undefined;
  }

  saveFitGirlGameDetail(detail: FitGirlGameDetail): void {
    this.db
      .prepare(
        `INSERT INTO fitgirl_game_details (slug, payload, cached_at) VALUES (?, ?, ?)
         ON CONFLICT(slug) DO UPDATE SET payload = excluded.payload, cached_at = excluded.cached_at`,
      )
      .run(detail.id, JSON.stringify(detail), new Date().toISOString());
  }

  updateGame(id: string, details: GameMetadataInput): LibraryGame {
    this.db
      .prepare(
        `UPDATE games SET title = ?, description = ?, genre = ?, release_date = ?, developer = ?, publisher = ? WHERE id = ?`,
      )
      .run(
        details.title,
        details.description,
        details.genre,
        details.releaseDate,
        details.developer,
        details.publisher,
        id,
      );
    const game = this.getGame(id);
    if (!game) throw new Error("Game not found");
    return game;
  }

  saveGameJournal(id: string, notes: string, rating: number | null): LibraryGame {
    this.db
      .prepare("UPDATE games SET personal_notes = ?, personal_rating = ? WHERE id = ?")
      .run(notes, rating, id);
    const game = this.getGame(id);
    if (!game) throw new Error("Game not found");
    return game;
  }

  removeGame(id: string): void {
    this.db.prepare("DELETE FROM collection_games WHERE game_id = ?").run(id);
    this.db.prepare("DELETE FROM games WHERE id = ?").run(id);
  }

  markPlayed(id: string): void {
    this.db
      .prepare("UPDATE games SET last_played_at = ? WHERE id = ?")
      .run(new Date().toISOString(), id);
  }

  addPlaytime(id: string, seconds: number): void {
    if (seconds <= 0) return;
    this.db
      .prepare("UPDATE games SET playtime_seconds = playtime_seconds + ? WHERE id = ?")
      .run(Math.floor(seconds), id);
  }

  getSettings(defaults: AppSettings): AppSettings {
    const rows = this.db.prepare("SELECT key, value FROM settings").all() as {
      key: string;
      value: string;
    }[];
    return rows.reduce(
      (settings, row) => {
        if (row.key === "downloadDirectory" || row.key === "installDirectory")
          settings[row.key] = row.value;
        return settings;
      },
      { ...defaults },
    );
  }

  saveSettings(settings: AppSettings): AppSettings {
    const save = this.db.prepare(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    );
    const transaction = this.db.transaction(() => {
      save.run("downloadDirectory", settings.downloadDirectory);
      save.run("installDirectory", settings.installDirectory);
    });
    transaction();
    return settings;
  }

  getDownloads(): DownloadItem[] {
    return this.db
      .prepare(
        `SELECT id, title, url, destination_path AS destinationPath, total_bytes AS totalBytes,
      received_bytes AS receivedBytes, state, error, created_at AS createdAt FROM downloads ORDER BY created_at DESC`,
      )
      .all() as unknown as DownloadItem[];
  }

  getDownload(id: string): DownloadItem | undefined {
    return this.db
      .prepare(
        `SELECT id, title, url, destination_path AS destinationPath, total_bytes AS totalBytes,
      received_bytes AS receivedBytes, state, error, created_at AS createdAt FROM downloads WHERE id = ?`,
      )
      .get(id) as unknown as DownloadItem | undefined;
  }

  addDownload(item: DownloadItem): void {
    this.db
      .prepare(
        `INSERT INTO downloads (id, title, url, destination_path, total_bytes, received_bytes, state, error, created_at)
      VALUES (@id, @title, @url, @destinationPath, @totalBytes, @receivedBytes, @state, @error, @createdAt)`,
      )
      .run(item);
  }

  updateDownload(
    id: string,
    update: Partial<Pick<DownloadItem, "totalBytes" | "receivedBytes" | "state" | "error">>,
  ): void {
    const current = this.getDownload(id);
    if (!current) return;
    const totalBytes = update.totalBytes === undefined ? current.totalBytes : update.totalBytes;
    const receivedBytes =
      update.receivedBytes === undefined ? current.receivedBytes : update.receivedBytes;
    const state = update.state === undefined ? current.state : update.state;
    const error = update.error === undefined ? current.error : update.error;
    this.db
      .prepare(
        `UPDATE downloads SET total_bytes = ?, received_bytes = ?, state = ?, error = ? WHERE id = ?`,
      )
      .run(totalBytes, receivedBytes, state, error, id);
  }

  getMetadataCache(key: string): MetadataRecord[] | undefined {
    const cached = this.db
      .prepare("SELECT payload, expires_at FROM metadata_cache WHERE cache_key = ?")
      .get(key) as { payload: string; expires_at: number } | undefined;
    if (!cached) return undefined;
    if (cached.expires_at <= Date.now()) {
      this.db.prepare("DELETE FROM metadata_cache WHERE cache_key = ?").run(key);
      return undefined;
    }
    return JSON.parse(cached.payload) as MetadataRecord[];
  }

  saveMetadataCache(key: string, records: MetadataRecord[]): void {
    this.db
      .prepare(
        `INSERT INTO metadata_cache (cache_key, payload, expires_at) VALUES (?, ?, ?)
      ON CONFLICT(cache_key) DO UPDATE SET payload = excluded.payload, expires_at = excluded.expires_at`,
      )
      .run(key, JSON.stringify(records), Date.now() + 60 * 60 * 1000);
  }

  close(): void {
    this.db.close();
  }
}
