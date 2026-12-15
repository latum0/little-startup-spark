import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  ChevronLeft,
  ChevronRight,
  Download as DownloadIcon,
  Gamepad2,
  HardDrive,
  Info,
  Library as LibraryIcon,
  Music,
  PanelRightOpen,
  Play,
  Shuffle,
  Settings,
  Star,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { RatingBadge } from "@/components/games/RatingBadge";
import { featuredGameId, games, getGame, installedGames } from "@/data/mockGames";
import type { LibraryGame } from "../../electron/shared.cjs";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Progress } from "@/components/ui/progress";
import type {
  DownloadItem,
  DownloadProgress,
  StorageInfo,
  TorrentStatus,
} from "../../electron/shared.cjs";

let consoleAudio: AudioContext | null = null;

function getConsoleAudio(): AudioContext {
  consoleAudio ??= new AudioContext();
  if (consoleAudio.state === "suspended") void consoleAudio.resume();
  return consoleAudio;
}

function playConsoleSound(enabled: boolean, confirm = false): void {
  if (!enabled || typeof window === "undefined") return;
  try {
    const context = getConsoleAudio();
    const notes = confirm ? [520, 780, 1040] : [640, 880];
    const start = context.currentTime;
    notes.forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const at = start + index * (confirm ? 0.055 : 0.035);
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(frequency, at);
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(confirm ? 0.045 : 0.025, at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + (confirm ? 0.17 : 0.11));
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(at);
      oscillator.stop(at + (confirm ? 0.18 : 0.12));
    });
  } catch {
    // Audio is optional; keep navigation and launching available if audio is blocked.
  }
}

function startAmbientTrack(): () => void {
  const context = getConsoleAudio();
  const filter = context.createBiquadFilter();
  const volume = context.createGain();
  filter.type = "lowpass";
  filter.frequency.value = 520;
  volume.gain.setValueAtTime(0.0001, context.currentTime);
  volume.gain.exponentialRampToValueAtTime(0.018, context.currentTime + 2);
  filter.connect(volume).connect(context.destination);
  const voices = [110, 164.81, 220].map((frequency, index) => {
    const voice = context.createOscillator();
    const voiceGain = context.createGain();
    voice.type = index === 2 ? "triangle" : "sine";
    voice.frequency.value = frequency;
    voiceGain.gain.value = index === 2 ? 0.16 : 0.28;
    voice.connect(voiceGain).connect(filter);
    voice.start();
    return voice;
  });
  return () => {
    const now = context.currentTime;
    volume.gain.cancelScheduledValues(now);
    volume.gain.setTargetAtTime(0.0001, now, 0.12);
    window.setTimeout(() => {
      voices.forEach((voice) => {
        try {
          voice.stop();
        } catch {
          // The track may already have stopped during unmount.
        }
      });
      filter.disconnect();
      volume.disconnect();
    }, 500);
  };
}

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Home · NEXUS" },
      {
        name: "description",
        content: "Your NEXUS home: featured games, continue playing and new arrivals.",
      },
      { property: "og:title", content: "Home · NEXUS" },
      { property: "og:description", content: "Featured games, continue playing and new arrivals." },
    ],
  }),
  component: Home,
});

function Home() {
  const [isDesktop, setIsDesktop] = useState(false);
  useEffect(() => setIsDesktop(Boolean(window.nexus)), []);
  return isDesktop ? <DesktopHomePage /> : <MockHomePage />;
}

function MockHomePage() {
  const [selectedId, setSelectedId] = useState(featuredGameId);
  const [showFavorites, setShowFavorites] = useState(false);
  const selected = getGame(selectedId) ?? getGame(featuredGameId)!;
  const shelf = showFavorites
    ? games.filter((game) => ["starfall", "ashen", "drift"].includes(game.id))
    : installedGames.map((item) => getGame(item.gameId)!).filter(Boolean);
  return (
    <div className="relative flex h-full min-h-[680px] flex-col overflow-hidden">
      <img
        key={selected.id}
        src={selected.cover}
        alt=""
        className="fixed inset-0 h-screen w-screen scale-105 object-cover opacity-55 blur-[2px]"
      />
      <div className="fixed inset-0 bg-gradient-to-b from-black/25 via-black/45 to-black/95" />
      <header className="relative z-10 flex h-[76px] shrink-0 items-center gap-12 border-b border-white/10 bg-black/15 px-8 backdrop-blur-xl md:px-12">
        <Link to="/" className="font-display text-sm font-bold tracking-[0.32em]">
          NEXUS
        </Link>
        <nav className="flex h-full items-center gap-8 text-sm" aria-label="Main navigation">
          <span className="flex h-full items-center border-b-2 border-white font-semibold">
            Games
          </span>
          <Link to="/explore" className="text-white/65 transition hover:text-white">
            Explore
          </Link>
          <Link to="/library" className="text-white/65 transition hover:text-white">
            Library
          </Link>
        </nav>
      </header>
      <main className="relative z-10 flex min-h-0 flex-1 flex-col justify-between px-8 pt-9 pb-14 md:px-12">
        <section aria-label="Game library">
          <div className="mb-5 flex items-center justify-between gap-4">
            <div>
              <p className="text-xs font-semibold tracking-[0.24em] text-white/55 uppercase">
                Your collection
              </p>
              <h2 className="mt-1 font-display text-xl font-semibold">Choose a game</h2>
            </div>
            <div className="flex rounded-full border border-white/15 bg-white/10 p-1 backdrop-blur-xl">
              <button
                onClick={() => setShowFavorites(false)}
                className={`rounded-full px-4 py-2 text-xs transition ${!showFavorites ? "bg-white text-black" : "text-white/70 hover:text-white"}`}
              >
                Installed
              </button>
              <button
                onClick={() => setShowFavorites(true)}
                className={`rounded-full px-4 py-2 text-xs transition ${showFavorites ? "bg-white text-black" : "text-white/70 hover:text-white"}`}
              >
                Favorites
              </button>
            </div>
          </div>
          <div className="no-scrollbar -mx-3 flex snap-x snap-mandatory items-end gap-4 overflow-x-auto px-3 py-5">
            {shelf.map((game) => (
              <button
                key={game.id}
                onClick={() => setSelectedId(game.id)}
                aria-pressed={selectedId === game.id}
                aria-label={`Select ${game.title}`}
                className={`group w-[clamp(112px,13vw,174px)] shrink-0 snap-center text-left outline-none transition-all duration-300 ${selectedId === game.id ? "-translate-y-2 scale-[1.06]" : "opacity-70 hover:opacity-100"}`}
              >
                <div
                  className={`overflow-hidden rounded-2xl border bg-black/30 shadow-2xl transition ${selectedId === game.id ? "border-white ring-2 ring-white/70 shadow-black/50" : "border-white/15 group-hover:border-white/50"}`}
                >
                  <img src={game.cover} alt="" className="aspect-[3/4] w-full object-cover" />
                </div>
                <span
                  className={`mt-3 block truncate text-sm ${selectedId === game.id ? "font-semibold text-white" : "text-white/65"}`}
                >
                  {game.title}
                </span>
              </button>
            ))}
          </div>
        </section>
        <section
          className="max-w-3xl animate-in fade-in slide-in-from-bottom-3 duration-500"
          key={selected.id}
        >
          <p className="text-xs font-semibold tracking-[0.28em] text-white/55 uppercase">
            {selected.category} · {selected.releaseYear}
          </p>
          <h1 className="mt-3 font-display text-4xl font-bold leading-tight drop-shadow-lg md:text-6xl">
            {selected.title}
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-white/75 md:text-base">
            {selected.description}
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Button
              size="lg"
              className="rounded-full bg-white px-7 text-black hover:bg-white/85"
              asChild
            >
              <Link to="/games/$id" params={{ id: selected.id }}>
                <Play className="fill-current" /> Open game
              </Link>
            </Button>
            <Button
              size="lg"
              variant="secondary"
              className="rounded-full border border-white/20 bg-white/10 px-6 text-white backdrop-blur-xl hover:bg-white/20"
              asChild
            >
              <Link to="/library">
                <LibraryIcon /> Manage library
              </Link>
            </Button>
          </div>
        </section>
      </main>
    </div>
  );
}

function DesktopHomePage() {
  const navigate = useNavigate();
  const [library, setLibrary] = useState<LibraryGame[]>([]);
  const [loading, setLoading] = useState(true);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [uiSoundsOn, setUiSoundsOn] = useState(true);
  const [ambientOn, setAmbientOn] = useState(false);
  const [backgroundLoadingId, setBackgroundLoadingId] = useState<string | null>(null);
  const [failedBackgroundId, setFailedBackgroundId] = useState<string | null>(null);
  const [quickPanelOpen, setQuickPanelOpen] = useState(false);
  const [downloads, setDownloads] = useState<DownloadItem[]>([]);
  const [torrentDownloads, setTorrentDownloads] = useState<TorrentStatus[]>([]);
  const [downloadSpeeds, setDownloadSpeeds] = useState<Record<string, number>>({});
  const [storageInfo, setStorageInfo] = useState<StorageInfo | null>(null);
  const [homeFilter, setHomeFilter] = useState<"installed" | "favorites">(() => {
    try {
      return window.localStorage.getItem("nexus-home-filter") === "favorites"
        ? "favorites"
        : "installed";
    } catch {
      return "installed";
    }
  });
  const carouselRef = useRef<HTMLDivElement>(null);
  const backgroundLookups = useRef(new Set<string>());
  const displayedLibrary = useMemo(
    () =>
      library.filter((game) =>
        homeFilter === "installed" ? Boolean(game.executablePath) : Boolean(game.isFavorite),
      ),
    [homeFilter, library],
  );
  const lastPlayedGame = useMemo(
    () =>
      library
        .filter(
          (game) =>
            game.executablePath &&
            game.lastPlayedAt &&
            Number.isFinite(Date.parse(game.lastPlayedAt)),
        )
        .sort((a, b) => Date.parse(b.lastPlayedAt!) - Date.parse(a.lastPlayedAt!))[0],
    [library],
  );

  useEffect(() => {
    try {
      window.localStorage.setItem("nexus-home-filter", homeFilter);
    } catch {
      // Keep the filter usable when browser storage is unavailable.
    }
  }, [homeFilter]);

  useEffect(() => {
    if (!ambientOn) return;
    try {
      return startAmbientTrack();
    } catch {
      setAmbientOn(false);
      toast.error("Could not start ambient audio");
    }
  }, [ambientOn]);

  useEffect(() => {
    void window
      .nexus!.getLibrary()
      .then(setLibrary)
      .catch(() => toast.error("Could not load your library"))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const refreshQuickPanelData = async () => {
      try {
        const [items, storage, torrents] = await Promise.all([
          window.nexus!.getDownloads(),
          window.nexus!.getStorageInfo(),
          window.nexus!.getTorrentStatuses(),
        ]);
        setDownloads(items);
        setStorageInfo(storage);
        setTorrentDownloads(torrents);
      } catch {
        // Keep the quick panel usable even when storage details are unavailable.
      }
    };
    void refreshQuickPanelData();
    const stopUpdates = window.nexus!.onDownloadProgress((progress: DownloadProgress) => {
      setDownloadSpeeds((current) => ({
        ...current,
        [progress.downloadId]: progress.bytesPerSecond,
      }));
      setDownloads((current) =>
        current.map((item) =>
          item.id === progress.downloadId
            ? {
                ...item,
                receivedBytes: progress.receivedBytes,
                totalBytes: progress.totalBytes,
                state: progress.state,
              }
            : item,
        ),
      );
    });
    const stopTorrentUpdates = window.nexus!.onTorrentProgress(setTorrentDownloads);
    return () => {
      stopUpdates();
      stopTorrentUpdates();
    };
  }, []);

  useEffect(() => {
    if (displayedLibrary.length && !displayedLibrary.some((game) => game.id === focusedId)) {
      setFocusedId(
        displayedLibrary.find((game) => game.id === lastPlayedGame?.id)?.id ??
          displayedLibrary[0]?.id ??
          null,
      );
    } else if (!displayedLibrary.length && focusedId) {
      setFocusedId(null);
    }
  }, [displayedLibrary, focusedId, lastPlayedGame?.id]);

  const featured =
    displayedLibrary.find((game) => game.id === focusedId) ?? lastPlayedGame ?? displayedLibrary[0];
  const isLastPlayedFeatured = Boolean(
    featured && lastPlayedGame && featured.id === lastPlayedGame.id,
  );
  const featuredBackground =
    failedBackgroundId === featured?.id ? null : featured?.backgroundImage || null;
  const featuredId = featured?.id;
  const featuredBackgroundImage = featured?.backgroundImage;

  useEffect(() => {
    if (!featuredId || featuredBackgroundImage || !window.nexus) return;
    if (backgroundLookups.current.has(featuredId)) return;
    backgroundLookups.current.add(featuredId);
    const gameId = featuredId;
    setBackgroundLoadingId(gameId);
    void window.nexus
      .findGameBackground(gameId)
      .then((updated) => {
        setLibrary((current) => current.map((game) => (game.id === updated.id ? updated : game)));
        toast.success(`Home background updated for ${updated.title}`);
      })
      .catch((error) => {
        toast.error(error instanceof Error ? error.message : "Could not find game background art");
      })
      .finally(() => setBackgroundLoadingId(null));
  }, [featuredId, featuredBackgroundImage]);
  const launch = useCallback(
    async (game: LibraryGame) => {
      try {
        playConsoleSound(uiSoundsOn, true);
        await window.nexus!.launchGame(game.id);
        toast.success(`Launched ${game.title}`);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : `Could not launch ${game.title}`);
      }
    },
    [uiSoundsOn],
  );

  const openGameDownload = useCallback(
    async (game: LibraryGame) => {
      try {
        let slug = game.fitGirlSlug;
        if (!slug) {
          const catalog = await window.nexus!.getFitGirlCatalog();
          const normalize = (value: string) => value.toLocaleLowerCase().replace(/[^a-z0-9]/g, "");
          slug = catalog.find((entry) => normalize(entry.title) === normalize(game.title))?.id;
        }
        if (slug) {
          await navigate({ to: "/games/fitgirl/$slug", params: { slug } });
        } else {
          await navigate({ to: "/explore", search: { q: game.title } });
        }
      } catch {
        toast.error("Could not open the game download page");
      }
    },
    [navigate],
  );

  const selectGame = useCallback(
    (game: LibraryGame) => {
      if (focusedId === game.id) return;
      setFocusedId(game.id);
      playConsoleSound(uiSoundsOn);
    },
    [focusedId, uiSoundsOn],
  );

  const moveSelection = useCallback(
    (direction: -1 | 1) => {
      if (!displayedLibrary.length) return;
      const currentIndex = Math.max(
        0,
        displayedLibrary.findIndex((game) => game.id === featured?.id),
      );
      const nextIndex = Math.max(
        0,
        Math.min(displayedLibrary.length - 1, currentIndex + direction),
      );
      selectGame(displayedLibrary[nextIndex]!);
      carouselRef.current?.children[nextIndex]?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
        inline: "center",
      });
    },
    [displayedLibrary, featured?.id, selectGame],
  );

  const surpriseMe = useCallback(() => {
    if (loading) return;
    const pickFrom = displayedLibrary.filter((game) => Boolean(game.executablePath));
    if (pickFrom.length === 0) {
      toast.info(
        homeFilter === "favorites"
          ? "Add an installed favorite game first"
          : "Add an installed game first",
      );
      return;
    }

    const choices =
      pickFrom.length > 1 ? pickFrom.filter((game) => game.id !== featured?.id) : pickFrom;
    const game = choices[Math.floor(Math.random() * choices.length)]!;
    setFocusedId(game.id);
    playConsoleSound(uiSoundsOn, true);
    const index = displayedLibrary.findIndex((item) => item.id === game.id);
    carouselRef.current?.children[index]?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
      inline: "center",
    });
    void launch(game);
  }, [displayedLibrary, featured?.id, homeFilter, loading, launch, uiSoundsOn]);

  const quickPanelDownloads = downloads.filter((item) =>
    ["downloading", "queued", "paused"].includes(item.state),
  );
  const quickPanelTorrents = torrentDownloads.filter(
    (item) => item.state === "downloading" || item.state === "paused",
  );
  const activeDownloadCount =
    downloads.filter((item) => item.state === "downloading").length +
    torrentDownloads.filter((item) => item.state === "downloading").length;
  const currentDownloadSpeed =
    downloads
      .filter((item) => item.state === "downloading")
      .reduce((total, item) => total + (downloadSpeeds[item.id] ?? 0), 0) +
    torrentDownloads
      .filter((item) => item.state === "downloading")
      .reduce((total, item) => total + item.downloadSpeed, 0);
  const storagePercent =
    storageInfo?.totalBytes && storageInfo.freeBytes != null
      ? Math.max(
          0,
          Math.min(
            100,
            ((storageInfo.totalBytes - storageInfo.freeBytes) / storageInfo.totalBytes) * 100,
          ),
        )
      : null;

  const quickAddGame = async () => {
    try {
      const added = await window.nexus!.chooseAndAddGame();
      if (added) {
        setLibrary((current) => [...current, added]);
        setQuickPanelOpen(false);
        toast.success(`${added.title} added to your library`);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not add this game");
    }
  };

  return (
    <div className="relative flex h-full min-h-[680px] flex-col overflow-hidden">
      <header className="relative z-30 flex h-[76px] shrink-0 items-center justify-between border-b border-white/10 bg-black/15 px-8 backdrop-blur-xl md:px-12">
        <Link to="/" className="flex items-center gap-3" aria-label="NEXUS home">
          <span className="grid size-10 place-items-center rounded-xl border border-white/25 bg-white/90 font-display text-lg font-black text-black shadow-lg shadow-black/20">
            N
          </span>
          <span className="font-display text-sm font-bold tracking-[0.32em]">NEXUS</span>
        </Link>
        <nav className="flex h-full items-center gap-2" aria-label="Console navigation">
          <Link
            to="/"
            aria-current="page"
            className="flex h-full items-center border-b-2 border-white px-5 text-sm font-semibold text-white"
          >
            Games
          </Link>
          <Link
            to="/explore"
            className="flex h-full items-center border-b-2 border-transparent px-5 text-sm text-white/65 transition hover:border-white/40 hover:text-white"
          >
            Explore
          </Link>
          <Link
            to="/library"
            className="flex h-full items-center border-b-2 border-transparent px-5 text-sm text-white/65 transition hover:border-white/40 hover:text-white"
          >
            Game Library
          </Link>
        </nav>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            className="rounded-full border border-white/15 bg-white/10 text-white backdrop-blur-xl hover:bg-white/20 hover:text-white"
            onClick={surpriseMe}
            disabled={loading}
            aria-label="Launch a random installed game"
          >
            <Shuffle className="mr-1 size-4" /> Surprise me
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className={`rounded-full text-white/75 hover:bg-white/10 hover:text-white ${ambientOn ? "bg-white/15 text-white" : ""}`}
            aria-label={ambientOn ? "Turn ambient music off" : "Turn ambient music on"}
            aria-pressed={ambientOn}
            onClick={() => setAmbientOn((on) => !on)}
          >
            <Music className="size-5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className={`rounded-full text-white/75 hover:bg-white/10 hover:text-white ${uiSoundsOn ? "" : "opacity-60"}`}
            aria-label={uiSoundsOn ? "Turn interface sounds off" : "Turn interface sounds on"}
            aria-pressed={uiSoundsOn}
            onClick={() => setUiSoundsOn((on) => !on)}
          >
            {uiSoundsOn ? <Volume2 className="size-5" /> : <VolumeX className="size-5" />}
          </Button>
          <Sheet open={quickPanelOpen} onOpenChange={setQuickPanelOpen}>
            <SheetTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="relative rounded-full text-white/75 hover:bg-white/10 hover:text-white"
                aria-label="Open quick panel"
              >
                <PanelRightOpen className="size-5" />
                {activeDownloadCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 grid size-4 place-items-center rounded-full bg-white text-[10px] font-bold text-black">
                    {activeDownloadCount > 9 ? "9+" : activeDownloadCount}
                  </span>
                )}
              </Button>
            </SheetTrigger>
            <SheetContent className="w-[min(92vw,420px)] overflow-y-auto border-white/10 bg-background/95 p-0 backdrop-blur-xl sm:max-w-[420px]">
              <SheetHeader className="border-b border-border px-6 pt-7 pb-5 text-left">
                <SheetTitle className="font-display text-xl">Quick panel</SheetTitle>
                <SheetDescription>Downloads, storage, and quick links.</SheetDescription>
              </SheetHeader>
              <div className="space-y-6 p-6">
                <section className="rounded-2xl border border-border bg-card p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 font-display font-semibold">
                      <DownloadIcon className="size-4 text-primary" /> Downloads
                    </div>
                    <Link
                      to="/downloads"
                      onClick={() => setQuickPanelOpen(false)}
                      className="text-xs text-primary hover:underline"
                    >
                      Open downloads
                    </Link>
                  </div>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {activeDownloadCount > 0
                      ? `${activeDownloadCount} active · ${formatBytes(currentDownloadSpeed)}/s`
                      : quickPanelDownloads.length + quickPanelTorrents.length > 0
                        ? `${quickPanelDownloads.length + quickPanelTorrents.length} paused or waiting`
                        : "No active downloads"}
                  </p>
                  {quickPanelDownloads.length + quickPanelTorrents.length > 0 ? (
                    <div className="mt-4 space-y-4">
                      {quickPanelDownloads.slice(0, 3).map((item) => {
                        const progress = item.totalBytes
                          ? (item.receivedBytes / item.totalBytes) * 100
                          : 0;
                        return (
                          <div key={item.id}>
                            <div className="flex items-center justify-between gap-3 text-xs">
                              <span className="truncate font-medium">{item.title}</span>
                              <span className="shrink-0 text-muted-foreground">
                                {item.state === "downloading"
                                  ? `${formatBytes(downloadSpeeds[item.id] ?? 0)}/s`
                                  : item.state === "paused"
                                    ? "Paused"
                                    : "Queued"}
                              </span>
                            </div>
                            <Progress value={progress} className="mt-2 h-1.5" />
                          </div>
                        );
                      })}
                      {quickPanelTorrents
                        .slice(0, Math.max(0, 3 - quickPanelDownloads.length))
                        .map((item) => (
                          <div key={item.infoHash}>
                            <div className="flex items-center justify-between gap-3 text-xs">
                              <span className="truncate font-medium">{item.name}</span>
                              <span className="shrink-0 text-muted-foreground">
                                {item.state === "downloading"
                                  ? `${formatBytes(item.downloadSpeed)}/s`
                                  : "Paused"}
                              </span>
                            </div>
                            <Progress value={item.progress * 100} className="mt-2 h-1.5" />
                          </div>
                        ))}
                    </div>
                  ) : null}
                </section>

                <section className="rounded-2xl border border-border bg-card p-4">
                  <div className="flex items-center gap-2 font-display font-semibold">
                    <HardDrive className="size-4 text-primary" /> Game storage
                  </div>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {storageInfo?.freeBytes != null
                      ? `${formatBytes(storageInfo.freeBytes)} free${storageInfo.totalBytes ? ` of ${formatBytes(storageInfo.totalBytes)}` : ""}`
                      : "Storage details unavailable"}
                  </p>
                  {storagePercent != null && (
                    <Progress value={storagePercent} className="mt-3 h-2" />
                  )}
                  <Link
                    to="/settings"
                    onClick={() => setQuickPanelOpen(false)}
                    className="mt-3 inline-block text-xs text-primary hover:underline"
                  >
                    Manage storage
                  </Link>
                </section>

                <section>
                  <h3 className="mb-3 text-xs font-semibold tracking-widest text-muted-foreground uppercase">
                    Quick actions
                  </h3>
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      variant="secondary"
                      className="justify-start rounded-xl"
                      onClick={() => void quickAddGame()}
                    >
                      <Gamepad2 className="size-4" /> Add a game
                    </Button>
                    <Button variant="secondary" className="justify-start rounded-xl" asChild>
                      <Link to="/library" onClick={() => setQuickPanelOpen(false)}>
                        <LibraryIcon className="size-4" /> My library
                      </Link>
                    </Button>
                    <Button variant="secondary" className="justify-start rounded-xl" asChild>
                      <Link to="/explore" onClick={() => setQuickPanelOpen(false)}>
                        <Info className="size-4" /> Explore
                      </Link>
                    </Button>
                    <Button variant="secondary" className="justify-start rounded-xl" asChild>
                      <Link to="/settings" onClick={() => setQuickPanelOpen(false)}>
                        <Settings className="size-4" /> Settings
                      </Link>
                    </Button>
                  </div>
                </section>
              </div>
            </SheetContent>
          </Sheet>
          <Link
            to="/settings"
            aria-label="Settings"
            className="ml-1 grid size-9 place-items-center rounded-full border border-white/20 bg-white/10 text-sm font-semibold text-white backdrop-blur-xl transition hover:bg-white/20"
          >
            W
          </Link>
        </div>
      </header>
      {featuredBackground && (
        <img
          key={featured.id}
          src={featuredBackground}
          alt=""
          className="fixed inset-0 z-0 h-screen w-screen object-cover opacity-100 animate-in fade-in duration-700"
          onError={() => setFailedBackgroundId(featured.id)}
        />
      )}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[1] h-[42vh] bg-gradient-to-t from-black/60 via-black/20 to-transparent" />
      <main className="relative z-10 flex min-h-0 flex-1 flex-col justify-between px-8 pt-6 pb-10 md:px-12">
        {displayedLibrary.length ? (
          <DesktopGameRow
            title={homeFilter === "installed" ? "Installed games" : "Favorite games"}
            games={displayedLibrary}
            focusedId={featured?.id ?? null}
            carouselRef={carouselRef}
            onFocusGame={selectGame}
            onLaunchGame={launch}
            onOpenDownload={openGameDownload}
            onMove={moveSelection}
            homeFilter={homeFilter}
            onChangeFilter={setHomeFilter}
          />
        ) : (
          <div className="mt-5 rounded-3xl border border-white/15 bg-black/20 p-7 shadow-2xl backdrop-blur-xl md:p-9">
            <h2 className="font-display text-xl font-semibold text-white">
              {homeFilter === "favorites" ? "No favorite games yet" : "Your library is ready"}
            </h2>
            <p className="mt-2 text-white/65">
              {homeFilter === "favorites"
                ? "Mark games as favorites in Explore or My Library to see them here."
                : "Add an installed game or add game information from the provider catalog."}
            </p>
            <div className="mt-5 flex gap-3">
              {homeFilter === "favorites" && (
                <Button className="rounded-full" onClick={() => setHomeFilter("installed")}>
                  Show installed games
                </Button>
              )}
              <Button className="rounded-full bg-white text-black hover:bg-white/85" asChild>
                <Link to="/library">Open library</Link>
              </Button>
              <Button
                variant="secondary"
                className="rounded-full border border-white/20 bg-white/10 text-white hover:bg-white/20"
                asChild
              >
                <Link to="/explore">Browse games</Link>
              </Button>
            </div>
          </div>
        )}
        <section
          className="mt-8 max-w-3xl animate-in fade-in slide-in-from-bottom-3 duration-500"
          key={featured?.id ?? "welcome"}
        >
          <p className="text-xs font-semibold tracking-[0.28em] text-white/60 uppercase">
            {backgroundLoadingId === featured?.id
              ? "Finding game artwork…"
              : isLastPlayedFeatured
                ? "Pick up where you left off"
                : "Now selected"}
          </p>
          <div className="mt-2 flex flex-wrap items-end gap-x-4 gap-y-2">
            <h1 className="font-display text-4xl font-bold leading-tight text-white drop-shadow-lg md:text-6xl">
              {loading ? "Loading your games…" : (featured?.title ?? "Welcome to NEXUS")}
            </h1>
            {featured && (
              <RatingBadge
                rating={featured.personalRating}
                className="mb-1 border-white/20 bg-white/10 text-white"
              />
            )}
          </div>
          <p className="mt-2 text-sm text-white/70">
            {featured
              ? [featured.genre, featured.developer, featured.releaseDate]
                  .filter(Boolean)
                  .join(" · ")
              : "Your games, ready when you are."}
          </p>
          <p className="mt-3 line-clamp-2 max-w-2xl text-sm leading-relaxed text-white/80 md:text-base">
            {featured?.description ||
              (library.length
                ? "Choose an executable in your library to launch this game."
                : "Add a game you own to start building your collection.")}
          </p>
          {isLastPlayedFeatured &&
            featured?.lastPlayedAt &&
            Number.isFinite(Date.parse(featured.lastPlayedAt)) && (
              <p className="mt-3 text-xs text-white/60">
                Last played{" "}
                {formatDistanceToNow(new Date(featured.lastPlayedAt), { addSuffix: true })}
                {featured.playtimeSeconds != null && featured.playtimeSeconds > 0 && (
                  <> · {formatPlaytime(featured.playtimeSeconds)} played</>
                )}
              </p>
            )}
          <div className="mt-5 flex flex-wrap gap-3">
            {featured?.executablePath ? (
              <Button
                size="lg"
                className="rounded-full bg-white px-7 text-black shadow-xl shadow-black/20 hover:bg-white/85"
                onClick={() => void launch(featured)}
              >
                <Play className="fill-current" />{" "}
                {isLastPlayedFeatured ? "Continue playing" : "Play game"}
              </Button>
            ) : featured ? (
              <Button
                size="lg"
                className="rounded-full bg-white px-7 text-black shadow-xl shadow-black/20 hover:bg-white/85"
                onClick={() => void openGameDownload(featured)}
              >
                <Gamepad2 /> Find game
              </Button>
            ) : (
              <Button
                size="lg"
                className="rounded-full bg-white px-7 text-black hover:bg-white/85"
                onClick={() => void quickAddGame()}
              >
                <Gamepad2 /> Add your first game
              </Button>
            )}
            {featured && (
              <Button
                size="lg"
                variant="secondary"
                className="rounded-full border border-white/20 bg-white/10 px-6 text-white backdrop-blur-xl hover:bg-white/20 hover:text-white"
                asChild
              >
                <Link to="/games/$id" params={{ id: featured.id }}>
                  <Info /> Game details
                </Link>
              </Button>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}

function formatPlaytime(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours === 0) return `${Math.max(1, minutes)}m`;
  return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const unitIndex = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** unitIndex).toFixed(unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;
}

function DesktopGameRow({
  title,
  games: rowGames,
  focusedId,
  carouselRef,
  onFocusGame,
  onLaunchGame,
  onOpenDownload,
  onMove,
  homeFilter,
  onChangeFilter,
}: {
  title: string;
  games: LibraryGame[];
  focusedId: string | null;
  carouselRef: React.RefObject<HTMLDivElement | null>;
  onFocusGame: (game: LibraryGame) => void;
  onLaunchGame: (game: LibraryGame) => void;
  onOpenDownload: (game: LibraryGame) => void;
  onMove: (direction: -1 | 1) => void;
  homeFilter: "installed" | "favorites";
  onChangeFilter: (filter: "installed" | "favorites") => void;
}) {
  return (
    <section aria-label="Game library" className="mt-1">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-[10px] font-semibold tracking-[0.25em] text-white/55 uppercase">
            Your collection · {rowGames.length} games
          </p>
          <h2 className="mt-1 font-display text-xl font-semibold text-white">{title}</h2>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex rounded-full border border-white/15 bg-white/10 p-1 backdrop-blur-xl">
            <button
              type="button"
              aria-pressed={homeFilter === "installed"}
              onClick={() => onChangeFilter("installed")}
              className={`rounded-full px-4 py-2 text-xs transition ${homeFilter === "installed" ? "bg-white font-semibold text-black" : "text-white/70 hover:text-white"}`}
            >
              Installed
            </button>
            <button
              type="button"
              aria-pressed={homeFilter === "favorites"}
              onClick={() => onChangeFilter("favorites")}
              className={`flex items-center gap-1.5 rounded-full px-4 py-2 text-xs transition ${homeFilter === "favorites" ? "bg-white font-semibold text-black" : "text-white/70 hover:text-white"}`}
            >
              <Star
                className="size-3.5"
                fill={homeFilter === "favorites" ? "currentColor" : "none"}
              />
              Favorites
            </button>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="rounded-full border border-white/15 bg-white/10 text-white backdrop-blur-xl hover:bg-white/20 hover:text-white"
            aria-label="Previous game"
            onClick={() => onMove(-1)}
          >
            <ChevronLeft />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="rounded-full border border-white/15 bg-white/10 text-white backdrop-blur-xl hover:bg-white/20 hover:text-white"
            aria-label="Next game"
            onClick={() => onMove(1)}
          >
            <ChevronRight />
          </Button>
        </div>
      </div>
      <div
        ref={carouselRef}
        className="no-scrollbar -mx-3 flex snap-x snap-mandatory items-end gap-4 overflow-x-auto px-3 pt-6 pb-4"
      >
        {rowGames.map((game) => (
          <button
            key={game.id}
            type="button"
            onClick={() => {
              onFocusGame(game);
              if (game.executablePath) onLaunchGame(game);
              else onOpenDownload(game);
            }}
            onMouseEnter={() => onFocusGame(game)}
            onFocus={() => onFocusGame(game)}
            aria-pressed={focusedId === game.id}
            aria-label={`${game.executablePath ? "Play" : "Open download options for"} ${game.title}`}
            className={`group w-[clamp(106px,12vw,158px)] shrink-0 snap-center text-left outline-none transition-all duration-300 ${focusedId === game.id ? "-translate-y-2 scale-[1.06]" : "opacity-70 hover:opacity-100"}`}
          >
            <div
              className={`relative overflow-hidden rounded-2xl border bg-black/30 shadow-2xl transition-all duration-300 ${focusedId === game.id ? "border-white ring-2 ring-white/75 shadow-black/60" : "border-white/15 group-hover:border-white/50 group-focus-visible:ring-2 group-focus-visible:ring-white"}`}
            >
              {game.cover ? (
                <img
                  src={game.cover}
                  alt=""
                  loading="lazy"
                  className="aspect-[3/4] w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                />
              ) : (
                <div className="grid aspect-[3/4] place-items-center bg-white/10">
                  <Gamepad2 className="size-10 text-white/75" />
                </div>
              )}
              {game.executablePath && (
                <span className="absolute right-2 bottom-2 rounded-full border border-white/20 bg-black/55 px-2 py-1 text-[9px] font-semibold tracking-wide text-white backdrop-blur-md">
                  INSTALLED
                </span>
              )}
            </div>
            <p
              className={`mt-3 truncate text-xs ${focusedId === game.id ? "font-semibold text-white" : "text-white/65"}`}
            >
              {game.title}
            </p>
          </button>
        ))}
      </div>
    </section>
  );
}
