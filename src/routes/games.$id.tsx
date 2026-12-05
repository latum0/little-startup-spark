import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import {
  ArrowLeft,
  Archive,
  Ban,
  BookmarkPlus,
  Check,
  Download,
  ExternalLink,
  FolderOpen,
  Heart,
  Image,
  Play,
  Save,
  Settings2,
  Star,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { RatingBadge } from "@/components/games/RatingBadge";
import { getGame } from "@/data/mockGames";
import type { GameStatus } from "@/types/game";
import type { LibraryGame } from "../../electron/shared.cjs";
import { formatDistanceToNow } from "date-fns";

export const Route = createFileRoute("/games/$id")({
  loader: ({ params }) => {
    const game = getGame(params.id);
    if (!game && !/^[0-9a-f-]{36}$/i.test(params.id)) throw notFound();
    return { game };
  },
  head: ({ loaderData }) => ({
    meta: [
      { title: loaderData?.game ? `${loaderData.game.title} · NEXUS` : "Game hub · NEXUS" },
      { name: "description", content: loaderData?.game.tagline ?? "Game details" },
      { property: "og:title", content: loaderData?.game.title ?? "NEXUS" },
      { property: "og:description", content: loaderData?.game.tagline ?? "Game details" },
    ],
  }),
  component: GameDetails,
});

function GameDetails() {
  const { game } = Route.useLoaderData();
  const { id } = Route.useParams();
  const [isDesktop, setIsDesktop] = useState(false);

  useEffect(() => setIsDesktop(Boolean(window.nexus)), []);

  if (isDesktop) return <DesktopGameHub id={id} />;
  if (!game) return <p className="p-12 text-muted-foreground">Loading game hub…</p>;
  return <MockGameDetails game={game} />;
}

function MockGameDetails({ game }: { game: NonNullable<ReturnType<typeof getGame>> }) {
  const [status, setStatus] = useState<GameStatus | "downloading">(game.status);
  const [shot, setShot] = useState<string | null>(null);

  const action = {
    installed: {
      label: "Play",
      icon: Play,
      onClick: () => toast(`Launching ${game.title}… (demo)`),
    },
    available: {
      label: "Download",
      icon: Download,
      onClick: () => {
        setStatus("downloading");
        toast(`${game.title} added to downloads (demo)`);
      },
    },
    downloading: { label: "Downloading…", icon: Download, onClick: () => {} },
    unavailable: { label: "Unavailable", icon: Ban, onClick: () => {} },
  }[status];

  const facts = [
    ["Genre", game.genre],
    ["Release date", game.releaseDate],
    ["Developer", game.developer],
    ["Publisher", game.publisher],
    ["Size", `${game.sizeGB} GB`],
  ];

  return (
    <div className="pb-16">
      <section className="relative h-[560px]">
        <img src={game.cover} alt="" className="absolute inset-0 h-full w-full object-cover" />
        <div className="absolute inset-0 scrim-left" />
        <div className="absolute inset-0 scrim-bottom" />
        <div className="relative flex h-full items-end gap-8 px-12 pb-12">
          <img
            src={game.cover}
            alt={game.title}
            className="aspect-[3/4] w-52 rounded-2xl border border-border object-cover shadow-2xl"
          />
          <div className="max-w-xl">
            <p className="text-sm text-muted-foreground">
              {game.genre} · {game.releaseYear}
            </p>
            <h1 className="mt-2 font-display text-5xl font-bold">{game.title}</h1>
            <p className="mt-3 text-foreground/85">{game.tagline}</p>
            <Button
              size="lg"
              className="mt-6 rounded-full px-10"
              disabled={status === "unavailable" || status === "downloading"}
              onClick={action.onClick}
            >
              <action.icon /> {action.label}
            </Button>
          </div>
        </div>
      </section>
      <div className="grid grid-cols-[1fr_340px] gap-12 px-12">
        <div>
          <h2 className="font-display text-xl font-semibold">About</h2>
          <p className="mt-3 leading-relaxed text-muted-foreground">{game.description}</p>
          <h2 className="mt-10 font-display text-xl font-semibold">Screenshots</h2>
          <div className="mt-4 grid grid-cols-3 gap-4">
            {game.screenshots.map((s) => (
              <button
                key={s}
                onClick={() => setShot(s)}
                className="overflow-hidden rounded-xl border border-border"
              >
                <img
                  src={s}
                  alt=""
                  loading="lazy"
                  className="aspect-video w-full object-cover transition-transform duration-500 hover:scale-105"
                />
              </button>
            ))}
          </div>
        </div>
        <aside className="space-y-6">
          <dl className="rounded-2xl border border-border bg-card p-6 text-sm">
            {facts.map(([k, v]) => (
              <div
                key={k}
                className="flex justify-between border-b border-border py-2.5 last:border-0"
              >
                <dt className="text-muted-foreground">{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          <div className="rounded-2xl border border-border bg-card p-6 text-sm">
            <h3 className="mb-3 font-display font-semibold">System requirements</h3>
            {Object.entries(game.requirements).map(([k, v]) => (
              <div key={k} className="py-1.5">
                <span className="text-muted-foreground uppercase text-xs">{k}</span>
                <p>{v}</p>
              </div>
            ))}
          </div>
        </aside>
      </div>
      <Dialog open={!!shot} onOpenChange={() => setShot(null)}>
        <DialogContent className="max-w-5xl p-0 overflow-hidden">
          {shot && <img src={shot} alt="" className="w-full" />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function DesktopGameHub({ id }: { id: string }) {
  const [game, setGame] = useState<LibraryGame | null>(null);
  const [library, setLibrary] = useState<LibraryGame[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notesDraft, setNotesDraft] = useState("");
  const [ratingDraft, setRatingDraft] = useState<number | null>(null);

  useEffect(() => {
    setLoading(true);
    setGame(null);
    void window
      .nexus!.getLibrary()
      .then((items) => {
        setLibrary(items);
        const selected = items.find((item) => item.id === id) ?? null;
        setGame(selected);
        setNotesDraft(selected?.personalNotes ?? "");
        setRatingDraft(selected?.personalRating ?? null);
      })
      .catch(() => toast.error("Could not load this game hub"))
      .finally(() => setLoading(false));
  }, [id]);

  const related = useMemo(
    () =>
      library
        .filter((item) => item.id !== game?.id && game?.genre && item.genre === game.genre)
        .slice(0, 4),
    [game, library],
  );

  const updateGame = async (
    update: (current: LibraryGame) => Promise<LibraryGame>,
    success: string,
  ) => {
    if (!game) return;
    setBusy(true);
    try {
      const updated = await update(game);
      setGame(updated);
      setLibrary((items) => items.map((item) => (item.id === updated.id ? updated : item)));
      toast.success(success);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update this game");
    } finally {
      setBusy(false);
    }
  };

  const launch = async () => {
    if (!game) return;
    try {
      await window.nexus!.launchGame(game.id);
      toast.success(`Launched ${game.title}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : `Could not launch ${game.title}`);
    }
  };

  const chooseExecutable = () =>
    void updateGame(
      (current) => window.nexus!.chooseExecutableForGame(current.id),
      "Game executable saved",
    );

  if (loading) return <div className="p-12 text-muted-foreground">Loading game hub…</div>;
  if (!game) {
    return (
      <div className="p-12">
        <p className="text-muted-foreground">This game is no longer in your library.</p>
        <Button className="mt-4 rounded-full" variant="secondary" asChild>
          <Link to="/library">Back to library</Link>
        </Button>
      </div>
    );
  }

  const playtime = formatPlaytime(game.playtimeSeconds ?? 0);
  const background = game.backgroundImage || game.cover;
  const lastPlayed =
    game.lastPlayedAt && Number.isFinite(Date.parse(game.lastPlayedAt))
      ? formatDistanceToNow(new Date(game.lastPlayedAt), { addSuffix: true })
      : null;

  return (
    <div className="pb-16">
      <section className="relative flex min-h-[440px] items-end overflow-hidden px-10 pb-10 pt-20 md:px-14">
        {background && (
          <img
            src={background}
            alt=""
            className="absolute inset-0 size-full object-cover opacity-55"
          />
        )}
        <div className="absolute inset-0 scrim-left" />
        <div className="absolute inset-0 bg-gradient-to-t from-background via-background/25 to-background/10" />
        <div className="relative z-10 flex w-full items-end gap-8">
          {game.cover && (
            <img
              src={game.cover}
              alt={`${game.title} cover`}
              className="hidden aspect-[2/3] w-44 rounded-2xl border border-white/15 object-cover shadow-2xl md:block"
            />
          )}
          <div className="max-w-3xl">
            <Button variant="ghost" size="sm" className="mb-5 rounded-full" asChild>
              <Link to="/library">
                <ArrowLeft className="mr-1 size-4" /> My Library
              </Link>
            </Button>
            <p className="text-sm text-muted-foreground">
              {[game.genre, game.developer, game.releaseDate].filter(Boolean).join(" · ") ||
                "Your game hub"}
            </p>
            <h1 className="mt-2 font-display text-4xl font-bold md:text-6xl">{game.title}</h1>
            {game.description && (
              <p className="mt-4 line-clamp-3 max-w-2xl leading-relaxed text-foreground/85">
                {game.description}
              </p>
            )}
            <div className="mt-6 flex flex-wrap gap-3">
              {game.executablePath ? (
                <Button size="lg" className="rounded-full px-8" onClick={() => void launch()}>
                  <Play className="fill-current" /> Play
                </Button>
              ) : (
                <Button
                  size="lg"
                  className="rounded-full px-8"
                  onClick={chooseExecutable}
                  disabled={busy}
                >
                  <Settings2 /> Choose executable
                </Button>
              )}
              {game.fitGirlSlug && (
                <Button size="lg" variant="secondary" className="rounded-full" asChild>
                  <Link to="/games/fitgirl/$slug" params={{ slug: game.fitGirlSlug }}>
                    <Download /> Game page
                  </Link>
                </Button>
              )}
              <Button
                variant="secondary"
                size="lg"
                className="rounded-full"
                onClick={() =>
                  void updateGame(
                    (current) => window.nexus!.setGameFavorite(current.id, !current.isFavorite),
                    game.isFavorite ? "Removed from favorites" : "Added to favorites",
                  )
                }
                disabled={busy}
              >
                <Heart className="size-4" fill={game.isFavorite ? "currentColor" : "none"} />{" "}
                {game.isFavorite ? "Favorited" : "Favorite"}
              </Button>
              <Button
                variant="secondary"
                size="lg"
                className="rounded-full"
                onClick={() =>
                  void updateGame(
                    (current) => window.nexus!.setGameUpNext(current.id, !current.isUpNext),
                    game.isUpNext ? "Removed from Up Next" : "Added to Up Next",
                  )
                }
                disabled={busy}
              >
                <BookmarkPlus className="size-4" />{" "}
                {game.isUpNext ? "In Up Next" : "Add to Up Next"}
              </Button>
              <Button
                variant="secondary"
                size="lg"
                className="rounded-full"
                onClick={() =>
                  void updateGame(
                    (current) => window.nexus!.setGameFinished(current.id, !current.isFinished),
                    game.isFinished ? "Marked as in progress" : "Marked as finished",
                  )
                }
                disabled={busy}
              >
                <Check className="size-4" /> {game.isFinished ? "Finished" : "Mark finished"}
              </Button>
            </div>
          </div>
        </div>
      </section>

      <div className="grid gap-8 px-8 pt-8 lg:grid-cols-[minmax(0,1fr)_320px] lg:px-14">
        <div className="space-y-8">
          <section>
            <h2 className="font-display text-xl font-semibold">Activity</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="rounded-2xl border border-border bg-card p-5">
                <p className="text-xs font-semibold tracking-widest text-primary uppercase">
                  Playtime
                </p>
                <p className="mt-2 font-display text-3xl font-bold">{playtime}</p>
                <p className="mt-1 text-sm text-muted-foreground">Tracked from launches in NEXUS</p>
              </div>
              <div className="rounded-2xl border border-border bg-card p-5">
                <p className="text-xs font-semibold tracking-widest text-primary uppercase">
                  Last played
                </p>
                <p className="mt-2 font-display text-2xl font-bold">
                  {lastPlayed ?? "Not played yet"}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {game.executablePath
                    ? "Ready from your library"
                    : "Choose the game executable to get started"}
                </p>
              </div>
            </div>
          </section>

          <section className="rounded-2xl border border-border bg-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-xl font-semibold">Your notes & rating</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Keep personal notes and rate this game from 1 to 5 stars.
                </p>
              </div>
              <div
                className="flex items-center gap-1"
                role="radiogroup"
                aria-label="Your game rating"
              >
                {[1, 2, 3, 4, 5].map((rating) => (
                  <button
                    key={rating}
                    type="button"
                    role="radio"
                    aria-checked={ratingDraft === rating}
                    aria-label={`${rating} ${rating === 1 ? "star" : "stars"}`}
                    title={`${rating} ${rating === 1 ? "star" : "stars"}`}
                    disabled={busy}
                    onClick={() => setRatingDraft(rating)}
                    className="rounded-md p-1 transition hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
                  >
                    <Star
                      className={`size-6 ${ratingDraft !== null && rating <= ratingDraft ? "fill-amber-400 text-amber-400" : "text-muted-foreground"}`}
                    />
                  </button>
                ))}
                {ratingDraft !== null && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="ml-1 rounded-full text-xs"
                    onClick={() => setRatingDraft(null)}
                    disabled={busy}
                  >
                    Clear
                  </Button>
                )}
              </div>
            </div>
            <Textarea
              className="mt-4 min-h-32 resize-y"
              value={notesDraft}
              onChange={(event) => setNotesDraft(event.target.value)}
              maxLength={5000}
              placeholder="Write a note about this game…"
              aria-label="Personal game notes"
              disabled={busy}
            />
            <div className="mt-3 flex items-center justify-between gap-3">
              <span className="text-xs text-muted-foreground">{notesDraft.length}/5000</span>
              <Button
                className="rounded-full"
                onClick={() =>
                  void updateGame(
                    (current) => window.nexus!.saveGameJournal(current.id, notesDraft, ratingDraft),
                    "Notes and rating saved",
                  )
                }
                disabled={
                  busy ||
                  (notesDraft === (game.personalNotes ?? "") &&
                    ratingDraft === (game.personalRating ?? null))
                }
              >
                <Save className="mr-1 size-4" /> Save
              </Button>
            </div>
          </section>

          {related.length > 0 && (
            <section>
              <h2 className="font-display text-xl font-semibold">More like this</h2>
              <div className="mt-4 grid grid-cols-2 gap-4 md:grid-cols-4">
                {related.map((item) => (
                  <Link key={item.id} to="/games/$id" params={{ id: item.id }} className="group">
                    <div className="relative">
                      {item.cover ? (
                        <img
                          src={item.cover}
                          alt=""
                          className="aspect-[3/4] w-full rounded-xl border border-border object-cover transition group-hover:scale-[1.02]"
                        />
                      ) : (
                        <div className="grid aspect-[3/4] place-items-center rounded-xl border border-border bg-card text-center text-sm">
                          {item.title}
                        </div>
                      )}
                      <RatingBadge
                        rating={item.personalRating}
                        className="absolute top-2 left-2 z-10"
                      />
                    </div>
                    <p className="mt-2 truncate text-sm font-semibold group-hover:text-primary">
                      {item.title}
                    </p>
                  </Link>
                ))}
              </div>
            </section>
          )}
        </div>

        <aside className="space-y-5">
          <section className="rounded-2xl border border-border bg-card p-5">
            <h2 className="font-display font-semibold">Your library</h2>
            <dl className="mt-3 space-y-3 text-sm">
              <HubFact label="Status" value={game.executablePath ? "Installed" : "Not installed"} />
              <HubFact label="Developer" value={game.developer || "Unknown"} />
              <HubFact label="Publisher" value={game.publisher || "Unknown"} />
              <HubFact label="Release" value={game.releaseDate || "Unknown"} />
              <HubFact label="Folder" value={game.installPath || "Not set"} />
            </dl>
          </section>
          <section className="rounded-2xl border border-border bg-card p-5">
            <h2 className="font-display font-semibold">Artwork</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Personalize the cover and home background.
            </p>
            <div className="mt-4 flex flex-col gap-2">
              <Button
                variant="secondary"
                className="justify-start rounded-full"
                onClick={() =>
                  void updateGame(
                    (current) => window.nexus!.findGameCover(current.id),
                    "Cover artwork updated",
                  )
                }
                disabled={busy}
              >
                <Image className="size-4" /> Find cover artwork
              </Button>
              <Button
                variant="secondary"
                className="justify-start rounded-full"
                onClick={() =>
                  void updateGame(
                    (current) => window.nexus!.chooseBackgroundForGame(current.id),
                    "Home background updated",
                  )
                }
                disabled={busy}
              >
                <Image className="size-4" /> Choose home background
              </Button>
            </div>
          </section>
          <section className="rounded-2xl border border-border bg-card p-5">
            <h2 className="font-display font-semibold">Save data</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Choose the folder where this game stores its saves. NEXUS can open it or make a dated
              backup.
            </p>
            {game.savePath && (
              <p className="mt-3 break-all rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">
                {game.savePath}
              </p>
            )}
            <div className="mt-4 flex flex-col gap-2">
              <Button
                variant="secondary"
                className="justify-start rounded-full"
                onClick={() =>
                  void updateGame(
                    (current) => window.nexus!.chooseSaveFolder(current.id),
                    "Save folder saved",
                  )
                }
                disabled={busy}
              >
                <FolderOpen className="size-4" />{" "}
                {game.savePath ? "Change save folder" : "Choose save folder"}
              </Button>
              {game.savePath && (
                <>
                  <Button
                    variant="secondary"
                    className="justify-start rounded-full"
                    onClick={() =>
                      void window
                        .nexus!.openSaveFolder(game.id)
                        .catch((error: unknown) =>
                          toast.error(
                            error instanceof Error ? error.message : "Could not open save folder",
                          ),
                        )
                    }
                    disabled={busy}
                  >
                    <ExternalLink className="size-4" /> Open save folder
                  </Button>
                  <Button
                    variant="secondary"
                    className="justify-start rounded-full"
                    onClick={async () => {
                      setBusy(true);
                      try {
                        const backupPath = await window.nexus!.backupGameSaves(game.id);
                        toast.success(`Save backup created at ${backupPath}`);
                      } catch (error) {
                        toast.error(
                          error instanceof Error ? error.message : "Could not back up saves",
                        );
                      } finally {
                        setBusy(false);
                      }
                    }}
                    disabled={busy}
                  >
                    <Archive className="size-4" /> Back up saves
                  </Button>
                </>
              )}
            </div>
          </section>
          {game.executablePath && (
            <p className="break-all text-xs text-muted-foreground">
              Executable · {game.executablePath}
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}

function HubFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="border-b border-border pb-2 last:border-0 last:pb-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words">{value}</dd>
    </div>
  );
}

function formatPlaytime(seconds: number): string {
  if (seconds < 60) return "0m";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours ? `${hours}h ${minutes}m` : `${minutes}m`;
}
