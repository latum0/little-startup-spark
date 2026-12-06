import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  Gamepad2,
  CheckCircle2,
  Folder,
  FolderPlus,
  Image,
  LayoutGrid,
  List,
  MoreHorizontal,
  Play,
  Plus,
  Search,
  Star,
  ListChecks,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { RatingBadge } from "@/components/games/RatingBadge";
import { getGame, installedGames } from "@/data/mockGames";
import { cn } from "@/lib/utils";
import type { GameCollection, GameMetadataInput, LibraryGame } from "../../electron/shared.cjs";

type LibrarySort =
  | "recently-added"
  | "recently-played"
  | "title-asc"
  | "title-desc"
  | "rating-desc"
  | "rating-asc"
  | "playtime-desc"
  | "playtime-asc"
  | "release-newest"
  | "release-oldest";

const LIBRARY_SORT_OPTIONS: LibrarySort[] = [
  "recently-added",
  "recently-played",
  "title-asc",
  "title-desc",
  "rating-desc",
  "rating-asc",
  "playtime-desc",
  "playtime-asc",
  "release-newest",
  "release-oldest",
];

function isLibrarySort(value: string | null): value is LibrarySort {
  return value !== null && LIBRARY_SORT_OPTIONS.includes(value as LibrarySort);
}

function sortLibraryGames(games: LibraryGame[], sort: LibrarySort) {
  return [...games].sort((a, b) => {
    const compareKnownFirst = (left: number | null, right: number | null, direction: number) => {
      if (left === null && right === null) return 0;
      if (left === null) return 1;
      if (right === null) return -1;
      return (left - right) * direction;
    };
    const titleOrder = a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
    let result = 0;

    switch (sort) {
      case "recently-added":
        result = compareKnownFirst(
          Date.parse(a.createdAt) || null,
          Date.parse(b.createdAt) || null,
          -1,
        );
        break;
      case "recently-played":
        result = compareKnownFirst(
          a.lastPlayedAt ? Date.parse(a.lastPlayedAt) || null : null,
          b.lastPlayedAt ? Date.parse(b.lastPlayedAt) || null : null,
          -1,
        );
        break;
      case "title-asc":
        return titleOrder;
      case "title-desc":
        return -titleOrder;
      case "rating-desc":
        result = compareKnownFirst(a.personalRating ?? null, b.personalRating ?? null, -1);
        break;
      case "rating-asc":
        result = compareKnownFirst(a.personalRating ?? null, b.personalRating ?? null, 1);
        break;
      case "playtime-desc":
        result = (b.playtimeSeconds ?? 0) - (a.playtimeSeconds ?? 0);
        break;
      case "playtime-asc":
        result = (a.playtimeSeconds ?? 0) - (b.playtimeSeconds ?? 0);
        break;
      case "release-newest":
        result = compareKnownFirst(
          a.releaseDate ? Date.parse(a.releaseDate) || null : null,
          b.releaseDate ? Date.parse(b.releaseDate) || null : null,
          -1,
        );
        break;
      case "release-oldest":
        result = compareKnownFirst(
          a.releaseDate ? Date.parse(a.releaseDate) || null : null,
          b.releaseDate ? Date.parse(b.releaseDate) || null : null,
          1,
        );
        break;
    }

    return result || titleOrder;
  });
}

export const Route = createFileRoute("/library")({
  head: () => ({
    meta: [
      { title: "My Library · NEXUS" },
      { name: "description", content: "Games installed on this PC." },
      { property: "og:title", content: "My Library · NEXUS" },
      { property: "og:description", content: "Games installed on this PC." },
    ],
  }),
  component: LibraryPage,
});

function LibraryPage() {
  const [isDesktop, setIsDesktop] = useState(false);
  useEffect(() => setIsDesktop(Boolean(window.nexus)), []);
  return isDesktop ? <DesktopLibraryPage /> : <MockLibraryPage />;
}

function MockLibraryPage() {
  const [view, setView] = useState<"grid" | "list">("grid");
  const [q, setQ] = useState("");
  const [items, setItems] = useState(installedGames);
  const navigate = useNavigate();
  const list = items
    .map((i) => ({ ...i, game: getGame(i.gameId)! }))
    .filter((i) => i.game.title.toLowerCase().includes(q.toLowerCase()));

  const menu = (id: string, title: string) => (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Options"
        className="grid size-8 place-items-center rounded-full bg-background/70 text-foreground hover:bg-accent"
      >
        <MoreHorizontal className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => toast(`Launching ${title}… (demo)`)}>
          Play
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => navigate({ to: "/games/$id", params: { id } })}>
          View details
        </DropdownMenuItem>
        <DropdownMenuItem
          className="text-destructive"
          onClick={() => {
            setItems((s) => s.filter((x) => x.gameId !== id));
            toast(`${title} removed (demo)`);
          }}
        >
          Uninstall
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <div className="px-12 pt-24 pb-16">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="font-display text-4xl font-bold">My Library</h1>
          <p className="mt-1 text-sm text-muted-foreground">{items.length} games installed</p>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex w-64 items-center gap-2 rounded-full border border-border bg-secondary px-4 py-2 text-sm">
            <Search className="size-4 text-muted-foreground" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search library"
              className="w-full bg-transparent outline-none"
            />
          </label>
          <div className="flex rounded-full bg-secondary p-1">
            {(["grid", "list"] as const).map((v) => (
              <button
                key={v}
                aria-label={v}
                onClick={() => setView(v)}
                className={cn(
                  "grid size-8 place-items-center rounded-full",
                  view === v ? "bg-foreground text-background" : "text-muted-foreground",
                )}
              >
                {v === "grid" ? <LayoutGrid className="size-4" /> : <List className="size-4" />}
              </button>
            ))}
          </div>
        </div>
      </div>
      {view === "grid" ? (
        <div className="mt-8 grid grid-cols-5 gap-6">
          {list.map(({ game, lastPlayed }) => (
            <div key={game.id} className="group relative">
              <Link
                to="/games/$id"
                params={{ id: game.id }}
                className="block overflow-hidden rounded-2xl border border-border transition-all group-hover:focus-glow"
              >
                <ArtworkImage
                  src={game.cover}
                  title={game.title}
                  className="aspect-[3/4] w-full object-cover transition-transform duration-500 group-hover:scale-105"
                  placeholderClassName="aspect-[3/4] w-full"
                />
              </Link>
              <div className="absolute top-3 right-3">{menu(game.id, game.title)}</div>
              <p className="mt-3 font-display text-sm font-semibold">{game.title}</p>
              <p className="text-xs text-muted-foreground">
                {game.sizeGB} GB · {lastPlayed}
              </p>
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-8 divide-y divide-border rounded-2xl border border-border bg-card">
          {list.map(({ game, lastPlayed, location }) => (
            <div key={game.id} className="flex items-center gap-5 p-4">
              <ArtworkImage
                src={game.cover}
                title={game.title}
                className="h-14 w-24 shrink-0 rounded-lg object-cover"
                placeholderClassName="h-14 w-24 shrink-0 rounded-lg aspect-auto"
              />
              <div className="flex-1">
                <p className="font-display font-semibold">{game.title}</p>
                <p className="text-xs text-muted-foreground">{location}</p>
              </div>
              <span className="w-24 text-sm text-muted-foreground">{game.sizeGB} GB</span>
              <span className="w-32 text-sm text-muted-foreground">{lastPlayed}</span>
              {menu(game.id, game.title)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ArtworkImage({
  src,
  title,
  className,
  placeholderClassName,
}: {
  src: string | null;
  title: string;
  className: string;
  placeholderClassName: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  useEffect(() => setFailedSrc(null), [src]);
  if (!src || failedSrc === src) {
    return <ArtworkPlaceholder title={title} className={placeholderClassName} />;
  }
  return <img src={src} alt={title} className={className} onError={() => setFailedSrc(src)} />;
}

function ArtworkPlaceholder({ title, className = "" }: { title: string; className?: string }) {
  return (
    <div
      aria-label={`No cover art for ${title}`}
      className={`grid place-items-center bg-gradient-to-br from-primary/25 via-secondary to-background p-4 text-center ${className}`}
    >
      <div>
        <Gamepad2 className="mx-auto mb-3 size-8 text-primary/80" />
        <span className="line-clamp-3 text-sm font-semibold text-foreground/80">{title}</span>
        <span className="mt-2 block text-[10px] uppercase tracking-widest text-muted-foreground">
          Choose cover
        </span>
      </div>
    </div>
  );
}

function GameEditorDialog({
  game,
  onClose,
  onSave,
}: {
  game: LibraryGame | null;
  onClose: () => void;
  onSave: (details: GameMetadataInput) => Promise<void>;
}) {
  const [details, setDetails] = useState<GameMetadataInput>({
    title: "",
    description: "",
    genre: "",
    releaseDate: "",
    developer: "",
    publisher: "",
  });

  useEffect(() => {
    if (game) {
      setDetails({
        title: game.title,
        description: game.description,
        genre: game.genre,
        releaseDate: game.releaseDate,
        developer: game.developer,
        publisher: game.publisher,
      });
    }
  }, [game]);

  const update = (key: keyof GameMetadataInput, value: string) =>
    setDetails((current) => ({ ...current, [key]: value }));

  return (
    <Dialog
      open={!!game}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Edit game information</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void onSave(details);
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-2 gap-4">
            <Field label="Title">
              <Input
                value={details.title}
                onChange={(event) => update("title", event.target.value)}
                required
                maxLength={120}
              />
            </Field>
            <Field label="Genre">
              <Input
                value={details.genre}
                onChange={(event) => update("genre", event.target.value)}
                maxLength={120}
              />
            </Field>
            <Field label="Release date">
              <Input
                value={details.releaseDate}
                onChange={(event) => update("releaseDate", event.target.value)}
                maxLength={80}
              />
            </Field>
            <Field label="Developer">
              <Input
                value={details.developer}
                onChange={(event) => update("developer", event.target.value)}
                maxLength={200}
              />
            </Field>
            <Field label="Publisher">
              <Input
                value={details.publisher}
                onChange={(event) => update("publisher", event.target.value)}
                maxLength={200}
              />
            </Field>
          </div>
          <Field label="Description">
            <Textarea
              value={details.description}
              onChange={(event) => update("description", event.target.value)}
              maxLength={5000}
            />
          </Field>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" className="rounded-full">
              Save information
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      {children}
    </div>
  );
}

function DesktopLibraryPage() {
  const navigate = useNavigate();
  const [games, setGames] = useState<LibraryGame[]>([]);
  const [collections, setCollections] = useState<GameCollection[]>([]);
  const [collectionViewId, setCollectionViewId] = useState<string | null>(null);
  const [collectionsOpen, setCollectionsOpen] = useState(false);
  const [collectionGame, setCollectionGame] = useState<LibraryGame | null>(null);
  const [newCollectionName, setNewCollectionName] = useState("");
  const [collectionNameDrafts, setCollectionNameDrafts] = useState<Record<string, string>>({});
  const [ratingFilter, setRatingFilter] = useState<
    "any" | "rated" | "unrated" | "5" | "4" | "3" | "2" | "1"
  >("any");
  const [sortBy, setSortBy] = useState<LibrarySort>(() => {
    try {
      const savedSort = window.localStorage.getItem("nexus-library-sort");
      return isLibrarySort(savedSort) ? savedSort : "recently-added";
    } catch {
      return "recently-added";
    }
  });
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [loading, setLoading] = useState(true);
  const [editingGame, setEditingGame] = useState<LibraryGame | null>(null);
  const [libraryFilter, setLibraryFilter] = useState<
    "installed" | "favorites" | "finished" | "up-next" | "all"
  >(() => {
    try {
      const savedFilter = window.localStorage.getItem("nexus-library-filter");
      return savedFilter === "favorites" ||
        savedFilter === "finished" ||
        savedFilter === "up-next" ||
        savedFilter === "all"
        ? savedFilter
        : "installed";
    } catch {
      return "installed";
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem("nexus-library-filter", libraryFilter);
    } catch {
      // Keep the filter usable when browser storage is unavailable.
    }
  }, [libraryFilter]);

  useEffect(() => {
    try {
      window.localStorage.setItem("nexus-library-sort", sortBy);
    } catch {
      // Keep sorting usable when browser storage is unavailable.
    }
  }, [sortBy]);

  const refresh = async () => {
    try {
      const [library, savedCollections] = await Promise.all([
        window.nexus!.getLibrary(),
        window.nexus!.getCollections(),
      ]);
      setGames(library);
      setCollections(savedCollections);
    } catch {
      toast.error("Could not load your library");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  useEffect(() => {
    setCollectionNameDrafts(
      Object.fromEntries(collections.map((collection) => [collection.id, collection.name])),
    );
    if (collectionViewId && !collections.some((collection) => collection.id === collectionViewId)) {
      setCollectionViewId(null);
    }
  }, [collections, collectionViewId]);

  const createCollection = async () => {
    const name = newCollectionName.trim();
    if (!name) return;
    try {
      const collection = await window.nexus!.createCollection(name);
      setCollections((current) =>
        [...current, collection].sort((a, b) => a.name.localeCompare(b.name)),
      );
      setNewCollectionName("");
      toast.success(`${collection.name} collection created`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create collection");
    }
  };

  const renameCollection = async (collection: GameCollection) => {
    const name = collectionNameDrafts[collection.id]?.trim();
    if (!name || name === collection.name) return;
    try {
      const updated = await window.nexus!.renameCollection(collection.id, name);
      setCollections((current) =>
        current
          .map((item) => (item.id === updated.id ? updated : item))
          .sort((a, b) => a.name.localeCompare(b.name)),
      );
      toast.success("Collection renamed");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not rename collection");
    }
  };

  const deleteCollection = async (collection: GameCollection) => {
    if (
      !window.confirm(
        `Delete the “${collection.name}” collection? Your games will stay in your library.`,
      )
    )
      return;
    try {
      await window.nexus!.deleteCollection(collection.id);
      setCollections((current) => current.filter((item) => item.id !== collection.id));
      toast.success("Collection deleted");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete collection");
    }
  };

  const toggleGameInCollection = async (
    collection: GameCollection,
    game: LibraryGame,
    checked: boolean,
  ) => {
    try {
      if (checked) await window.nexus!.addGameToCollection(collection.id, game.id);
      else await window.nexus!.removeGameFromCollection(collection.id, game.id);
      const updatedCollections = await window.nexus!.getCollections();
      setCollections(updatedCollections);
      toast.success(
        checked
          ? `Added ${game.title} to ${collection.name}`
          : `Removed ${game.title} from ${collection.name}`,
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update collection");
    }
  };

  const addGame = async () => {
    try {
      const game = await window.nexus!.chooseAndAddGame();
      if (game) {
        await refresh();
        toast.success(`${game.title} added to your library`);
      }
    } catch {
      toast.error("Could not add that executable");
    }
  };

  const addGameFromFolder = async () => {
    try {
      const game = await window.nexus!.chooseAndAddGameFromFolder();
      if (game) {
        await refresh();
        toast.success(`${game.title} added to your library`);
      }
    } catch {
      toast.error("Could not add a game from that folder");
    }
  };

  const saveGameDetails = async (details: GameMetadataInput) => {
    if (!editingGame) return;
    try {
      const updated = await window.nexus!.updateGame(editingGame.id, details);
      setGames((current) => current.map((game) => (game.id === updated.id ? updated : game)));
      setEditingGame(null);
      toast.success("Game information saved");
    } catch {
      toast.error("Could not save game information");
    }
  };

  const updateExecutable = async (game: LibraryGame) => {
    try {
      await window.nexus!.chooseExecutableForGame(game.id);
      await refresh();
      toast.success(`Executable updated for ${game.title}; repack files are removed when found`);
    } catch {
      toast.error("Could not update the executable");
    }
  };

  const updateCover = async (game: LibraryGame) => {
    try {
      const updated = await window.nexus!.chooseCoverForGame(game.id);
      setGames((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      if (updated.cover !== game.cover) toast.success(`Cover updated for ${game.title}`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : `Could not update the cover for ${game.title}`,
      );
    }
  };

  const findBackground = async (game: LibraryGame) => {
    try {
      const updated = await window.nexus!.findGameBackground(game.id);
      setGames((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      toast.success(`High-quality background found for ${game.title}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Could not find artwork for ${game.title}`);
    }
  };

  const findCover = async (game: LibraryGame) => {
    try {
      const updated = await window.nexus!.findGameCover(game.id);
      setGames((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      toast.success(`Cover found for ${game.title}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Could not find a cover for ${game.title}`);
    }
  };

  const setFavorite = async (game: LibraryGame, isFavorite: boolean) => {
    try {
      const updated = await window.nexus!.setGameFavorite(game.id, isFavorite);
      setGames((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      toast.success(
        isFavorite ? `${game.title} added to favorites` : `${game.title} removed from favorites`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Could not update ${game.title}'s favorite`);
    }
  };

  const setFinished = async (game: LibraryGame, isFinished: boolean) => {
    try {
      const updated = await window.nexus!.setGameFinished(game.id, isFinished);
      setGames((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      toast.success(
        isFinished ? `${game.title} marked as finished` : `${game.title} moved out of finished`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Could not update ${game.title}'s status`);
    }
  };

  const setUpNext = async (game: LibraryGame, isUpNext: boolean) => {
    try {
      const updated = await window.nexus!.setGameUpNext(game.id, isUpNext);
      setGames((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      toast.success(
        isUpNext ? `${game.title} added to Up Next` : `${game.title} removed from Up Next`,
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : `Could not update ${game.title}'s Up Next status`,
      );
    }
  };

  const updateBackground = async (game: LibraryGame) => {
    try {
      const updated = await window.nexus!.chooseBackgroundForGame(game.id);
      setGames((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      if (updated.backgroundImage !== game.backgroundImage) {
        toast.success(`Home background updated for ${game.title}`);
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : `Could not update ${game.title}'s background`,
      );
    }
  };

  const launchGame = async (game: LibraryGame) => {
    try {
      await window.nexus!.launchGame(game.id);
      toast.success(`Launched ${game.title}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Could not launch ${game.title}`);
    }
  };

  const removeGame = async (game: LibraryGame) => {
    if (
      !window.confirm(
        `Remove ${game.title} from your NEXUS library? This will not delete game files.`,
      )
    )
      return;
    try {
      await window.nexus!.removeGame(game.id);
      await refresh();
      toast.success(`${game.title} removed from your library`);
    } catch {
      toast.error(`Could not remove ${game.title}`);
    }
  };

  const uninstallGame = async (game: LibraryGame) => {
    if (!game.installPath || !game.executablePath) {
      toast.error("Select this game's executable before deleting its files");
      return;
    }
    if (
      !window.confirm(
        `Permanently delete ${game.title} and everything in:\n${game.installPath}\n\nThis cannot be undone.`,
      )
    )
      return;
    try {
      await window.nexus!.uninstallGame(game.id);
      await refresh();
      toast.success(`${game.title} and its files were deleted`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Could not uninstall ${game.title}`);
    }
  };

  const filtered = games.filter((game) => {
    const selectedCollection = collectionViewId
      ? collections.find((item) => item.id === collectionViewId)
      : null;
    const matchesCollection =
      !collectionViewId || Boolean(selectedCollection?.gameIds.includes(game.id));
    const matchesFilter = collectionViewId
      ? true
      : libraryFilter === "installed"
        ? Boolean(game.executablePath)
        : libraryFilter === "favorites"
          ? Boolean(game.isFavorite)
          : libraryFilter === "finished"
            ? Boolean(game.isFinished)
            : libraryFilter === "up-next"
              ? Boolean(game.isUpNext)
              : true;
    const rating = game.personalRating ?? null;
    const matchesRating =
      ratingFilter === "any"
        ? true
        : ratingFilter === "rated"
          ? rating !== null
          : ratingFilter === "unrated"
            ? rating === null
            : rating !== null && rating >= Number(ratingFilter);
    return (
      matchesCollection &&
      matchesFilter &&
      matchesRating &&
      game.title.toLowerCase().includes(query.trim().toLowerCase())
    );
  });
  const sortedGames = sortLibraryGames(filtered, sortBy);
  const menu = (game: LibraryGame) => (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Options for ${game.title}`}
        className="grid size-8 place-items-center rounded-full bg-background/70 text-foreground hover:bg-accent"
      >
        <MoreHorizontal className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => void setFavorite(game, !game.isFavorite)}>
          <Star className="mr-2 size-4" fill={game.isFavorite ? "currentColor" : "none"} />
          {game.isFavorite ? "Remove from favorites" : "Add to favorites"}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void setFinished(game, !game.isFinished)}>
          <CheckCircle2 className="mr-2 size-4" />
          {game.isFinished ? "Mark as unfinished" : "Mark as finished"}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void setUpNext(game, !game.isUpNext)}>
          <ListChecks className="mr-2 size-4" />
          {game.isUpNext ? "Remove from Up Next" : "Add to Up Next"}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setCollectionGame(game)}>
          <FolderPlus className="mr-2 size-4" /> Add to collection…
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setEditingGame(game)}>Edit information</DropdownMenuItem>
        <DropdownMenuItem onClick={() => void updateCover(game)}>
          <Image className="mr-2 size-4" /> Change cover image
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void findCover(game)}>
          <Image className="mr-2 size-4" /> Find cover automatically
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void findBackground(game)}>
          <Image className="mr-2 size-4" /> Find home background
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void updateBackground(game)}>
          <Image className="mr-2 size-4" /> Choose home background…
        </DropdownMenuItem>
        {game.executablePath ? (
          <DropdownMenuItem
            onClick={async () => {
              try {
                await window.nexus!.launchGame(game.id);
                toast.success(`Launched ${game.title}`);
              } catch (error) {
                toast.error(
                  error instanceof Error ? error.message : `Could not launch ${game.title}`,
                );
              }
            }}
          >
            <Play className="mr-2 size-4" />
            Play
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onClick={() => void updateExecutable(game)}>
          {game.executablePath ? "Change executable" : "Select executable"}
        </DropdownMenuItem>
        <DropdownMenuItem className="text-destructive" onClick={() => void removeGame(game)}>
          Remove from library
        </DropdownMenuItem>
        {game.installPath && game.executablePath ? (
          <DropdownMenuItem className="text-destructive" onClick={() => void uninstallGame(game)}>
            Uninstall and delete files
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const cover = (game: LibraryGame, className: string) =>
    game.cover ? (
      <img src={game.cover} alt={game.title} className={className} />
    ) : (
      <div
        className={cn(
          className,
          "grid place-items-center bg-gradient-to-br from-primary/35 via-secondary to-background",
        )}
      >
        <Gamepad2 className="size-10 text-primary/80" />
      </div>
    );

  return (
    <div className="px-12 pt-24 pb-16">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="font-display text-4xl font-bold">My Library</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {games.filter((game) => game.executablePath).length} installed · {games.length} in
            library
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex rounded-full bg-secondary p-1">
            <Button
              size="sm"
              variant={libraryFilter === "up-next" ? "default" : "ghost"}
              className="rounded-full"
              aria-pressed={libraryFilter === "up-next"}
              onClick={() => {
                setCollectionViewId(null);
                setLibraryFilter("up-next");
              }}
            >
              <ListChecks className="mr-1 size-4" />
              Up Next
            </Button>
            <Button
              size="sm"
              variant={libraryFilter === "installed" ? "default" : "ghost"}
              className="rounded-full"
              aria-pressed={libraryFilter === "installed"}
              onClick={() => {
                setCollectionViewId(null);
                setLibraryFilter("installed");
              }}
            >
              Installed
            </Button>
            <Button
              size="sm"
              variant={libraryFilter === "favorites" ? "default" : "ghost"}
              className="rounded-full"
              aria-pressed={libraryFilter === "favorites"}
              onClick={() => {
                setCollectionViewId(null);
                setLibraryFilter("favorites");
              }}
            >
              <Star
                className="mr-1 size-4"
                fill={libraryFilter === "favorites" ? "currentColor" : "none"}
              />
              Favorites
            </Button>
            <Button
              size="sm"
              variant={libraryFilter === "finished" ? "default" : "ghost"}
              className="rounded-full"
              aria-pressed={libraryFilter === "finished"}
              onClick={() => {
                setCollectionViewId(null);
                setLibraryFilter("finished");
              }}
            >
              <CheckCircle2 className="mr-1 size-4" />
              Finished
            </Button>
            <Button
              size="sm"
              variant={libraryFilter === "all" ? "default" : "ghost"}
              className="rounded-full"
              aria-pressed={libraryFilter === "all"}
              onClick={() => {
                setCollectionViewId(null);
                setLibraryFilter("all");
              }}
            >
              All games
            </Button>
          </div>
          <label className="flex w-64 items-center gap-2 rounded-full border border-border bg-secondary px-4 py-2 text-sm">
            <Search className="size-4 text-muted-foreground" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search library"
              className="w-full bg-transparent outline-none"
            />
          </label>
          <div className="flex rounded-full bg-secondary p-1">
            {(["grid", "list"] as const).map((option) => (
              <button
                key={option}
                aria-label={`${option} view`}
                onClick={() => setView(option)}
                className={cn(
                  "grid size-8 place-items-center rounded-full",
                  view === option ? "bg-foreground text-background" : "text-muted-foreground",
                )}
              >
                {option === "grid" ? (
                  <LayoutGrid className="size-4" />
                ) : (
                  <List className="size-4" />
                )}
              </button>
            ))}
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button className="rounded-full">
                <Plus className="size-4" />
                Add game
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => void addGame()}>Choose executable</DropdownMenuItem>
              <DropdownMenuItem onClick={() => void addGameFromFolder()}>
                Choose installation folder
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <div className="mt-6 flex items-center gap-2 overflow-x-auto pb-1">
        <Folder className="size-4 shrink-0 text-muted-foreground" />
        <span className="mr-1 shrink-0 text-sm text-muted-foreground">Collections</span>
        <Button
          size="sm"
          variant={collectionViewId === null ? "default" : "secondary"}
          className="shrink-0 rounded-full"
          aria-pressed={collectionViewId === null}
          onClick={() => {
            setCollectionViewId(null);
            setLibraryFilter("all");
          }}
        >
          All library
        </Button>
        {collections.map((collection) => (
          <Button
            key={collection.id}
            size="sm"
            variant={collectionViewId === collection.id ? "default" : "secondary"}
            className="shrink-0 rounded-full"
            aria-pressed={collectionViewId === collection.id}
            onClick={() => {
              setCollectionViewId(collection.id);
              setLibraryFilter("all");
            }}
          >
            {collection.name} <span className="ml-1 opacity-70">{collection.gameIds.length}</span>
          </Button>
        ))}
        <Button
          size="sm"
          variant="ghost"
          className="shrink-0 rounded-full"
          onClick={() => setCollectionsOpen(true)}
        >
          <FolderPlus className="mr-1 size-4" /> Manage
        </Button>
      </div>
      <div className="mt-4 flex items-center justify-end gap-3">
        <Label htmlFor="library-sort" className="text-sm text-muted-foreground">
          Sort by
        </Label>
        <Select value={sortBy} onValueChange={(value) => setSortBy(value as LibrarySort)}>
          <SelectTrigger
            id="library-sort"
            className="w-48 rounded-full bg-secondary"
            aria-label="Sort games"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            <SelectItem value="recently-added">Recently added</SelectItem>
            <SelectItem value="recently-played">Recently played</SelectItem>
            <SelectItem value="title-asc">Title (A–Z)</SelectItem>
            <SelectItem value="title-desc">Title (Z–A)</SelectItem>
            <SelectItem value="rating-desc">Rating (highest first)</SelectItem>
            <SelectItem value="rating-asc">Rating (lowest first)</SelectItem>
            <SelectItem value="playtime-desc">Playtime (most first)</SelectItem>
            <SelectItem value="playtime-asc">Playtime (least first)</SelectItem>
            <SelectItem value="release-newest">Release date (newest)</SelectItem>
            <SelectItem value="release-oldest">Release date (oldest)</SelectItem>
          </SelectContent>
        </Select>
        <Label htmlFor="rating-filter" className="text-sm text-muted-foreground">
          Filter by rating
        </Label>
        <Select
          value={ratingFilter}
          onValueChange={(value) => setRatingFilter(value as typeof ratingFilter)}
        >
          <SelectTrigger
            id="rating-filter"
            className="w-48 rounded-full bg-secondary"
            aria-label="Filter games by rating"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            <SelectItem value="any">Any rating</SelectItem>
            <SelectItem value="5">5 stars</SelectItem>
            <SelectItem value="4">4 stars & up</SelectItem>
            <SelectItem value="3">3 stars & up</SelectItem>
            <SelectItem value="2">2 stars & up</SelectItem>
            <SelectItem value="1">1 star & up</SelectItem>
            <SelectItem value="rated">Rated</SelectItem>
            <SelectItem value="unrated">Unrated</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {loading ? (
        <p className="mt-12 text-center text-muted-foreground">Loading library…</p>
      ) : filtered.length === 0 ? (
        <p className="mt-16 text-center text-muted-foreground">
          {ratingFilter !== "any"
            ? "No games match the selected rating filter."
            : collectionViewId
              ? "This collection is empty. Open a game's options menu and choose Add to collection."
              : libraryFilter === "favorites"
                ? "No favorites yet. Add games from FitGirl in Explore."
                : libraryFilter === "finished"
                  ? "No finished games yet. Mark games as finished from their options menu."
                  : libraryFilter === "up-next"
                    ? "Your Up Next list is empty. Add games from their options menu."
                    : libraryFilter === "installed" && games.length > 0
                      ? "No installed games match your search."
                      : games.length
                        ? "No games match your search."
                        : "Your library is empty. Add an installed game or choose a game from Explore."}
        </p>
      ) : view === "grid" ? (
        <div className="mt-8 grid grid-cols-5 gap-6">
          {sortedGames.map((game) => (
            <div key={game.id} className="group relative">
              <button
                type="button"
                className="block w-full rounded-2xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                aria-label={`Open ${game.title} game hub`}
                onClick={() => void navigate({ to: "/games/$id", params: { id: game.id } })}
              >
                {cover(
                  game,
                  "aspect-[3/4] w-full rounded-2xl border border-border object-cover transition-transform duration-300 group-hover:scale-[1.02]",
                )}
              </button>
              <RatingBadge rating={game.personalRating} className="absolute top-3 left-3 z-10" />
              <div className="absolute top-3 right-3">{menu(game)}</div>
              <button
                type="button"
                className="mt-3 text-left font-display text-sm font-semibold hover:text-primary"
                onClick={() => void navigate({ to: "/games/$id", params: { id: game.id } })}
              >
                {game.title}
              </button>
              <p className="text-xs text-muted-foreground">
                {game.isFinished
                  ? "Finished"
                  : game.executablePath
                    ? "Installed"
                    : "Select executable to launch"}
              </p>
              <Button
                size="sm"
                variant={game.executablePath ? "default" : "secondary"}
                className="mt-2 rounded-full"
                onClick={() =>
                  game.executablePath ? void launchGame(game) : void updateExecutable(game)
                }
              >
                {game.executablePath ? (
                  <>
                    <Play className="mr-1 size-4" /> Play
                  </>
                ) : (
                  "Choose game .exe"
                )}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="mt-2 rounded-full"
                onClick={() => void findCover(game)}
              >
                <Image className="mr-1 size-4" /> Find cover
              </Button>
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-8 divide-y divide-border rounded-2xl border border-border bg-card">
          {sortedGames.map((game) => (
            <div key={game.id} className="flex items-center gap-5 p-4">
              <button
                type="button"
                aria-label={`Open ${game.title} game hub`}
                onClick={() => void navigate({ to: "/games/$id", params: { id: game.id } })}
              >
                {cover(game, "h-14 w-24 rounded-lg object-cover")}
              </button>
              <div className="flex-1">
                <button
                  type="button"
                  className="text-left font-display font-semibold hover:text-primary"
                  onClick={() => void navigate({ to: "/games/$id", params: { id: game.id } })}
                >
                  {game.title}
                </button>
                <p className="text-xs text-muted-foreground">
                  {game.installPath ?? "Executable not selected"}
                </p>
                <RatingBadge rating={game.personalRating} className="mt-1.5" />
              </div>
              <span className="w-32 text-sm text-muted-foreground">
                {game.isFinished ? "Finished" : game.executablePath ? "Installed" : "Not installed"}
              </span>
              <Button
                size="sm"
                variant={game.executablePath ? "default" : "secondary"}
                className="rounded-full"
                onClick={() =>
                  game.executablePath ? void launchGame(game) : void updateExecutable(game)
                }
              >
                {game.executablePath ? (
                  <>
                    <Play className="mr-1 size-4" /> Play
                  </>
                ) : (
                  "Choose .exe"
                )}
              </Button>
              <Button size="sm" variant="secondary" onClick={() => void findCover(game)}>
                <Image className="mr-1 size-4" /> Find cover
              </Button>
              {menu(game)}
            </div>
          ))}
        </div>
      )}
      <GameEditorDialog
        game={editingGame}
        onClose={() => setEditingGame(null)}
        onSave={saveGameDetails}
      />
      <Dialog open={collectionsOpen} onOpenChange={setCollectionsOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Manage collections</DialogTitle>
          </DialogHeader>
          <div className="flex gap-2">
            <Input
              value={newCollectionName}
              onChange={(event) => setNewCollectionName(event.target.value)}
              placeholder="Collection name"
              maxLength={40}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void createCollection();
                }
              }}
            />
            <Button className="shrink-0 rounded-full" onClick={() => void createCollection()}>
              Create
            </Button>
          </div>
          <div className="max-h-72 space-y-2 overflow-y-auto">
            {collections.length === 0 ? (
              <p className="py-5 text-center text-sm text-muted-foreground">No collections yet.</p>
            ) : (
              collections.map((collection) => (
                <div
                  key={collection.id}
                  className="flex items-center gap-2 rounded-xl border border-border p-2"
                >
                  <Input
                    value={collectionNameDrafts[collection.id] ?? collection.name}
                    onChange={(event) =>
                      setCollectionNameDrafts((drafts) => ({
                        ...drafts,
                        [collection.id]: event.target.value,
                      }))
                    }
                    maxLength={40}
                    aria-label={`Rename ${collection.name}`}
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    className="rounded-full"
                    onClick={() => void renameCollection(collection)}
                    disabled={
                      !collectionNameDrafts[collection.id]?.trim() ||
                      collectionNameDrafts[collection.id]?.trim() === collection.name
                    }
                  >
                    Save
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="rounded-full text-destructive"
                    onClick={() => void deleteCollection(collection)}
                  >
                    Delete
                  </Button>
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={!!collectionGame} onOpenChange={(open) => !open && setCollectionGame(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Add {collectionGame?.title} to collections</DialogTitle>
          </DialogHeader>
          {collections.length === 0 ? (
            <div className="space-y-3 text-sm text-muted-foreground">
              <p>Create a collection first to organize games.</p>
              <Button
                className="rounded-full"
                onClick={() => {
                  setCollectionGame(null);
                  setCollectionsOpen(true);
                }}
              >
                <FolderPlus className="mr-2 size-4" /> Create collection
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              {collections.map((collection) => (
                <label
                  key={collection.id}
                  className="flex cursor-pointer items-center gap-3 rounded-xl border border-border p-3"
                >
                  <Checkbox
                    checked={Boolean(
                      collectionGame && collection.gameIds.includes(collectionGame.id),
                    )}
                    onCheckedChange={(checked) => {
                      if (collectionGame)
                        void toggleGameInCollection(collection, collectionGame, checked === true);
                    }}
                  />
                  <span className="flex-1 font-medium">{collection.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {collection.gameIds.length} games
                  </span>
                </label>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
