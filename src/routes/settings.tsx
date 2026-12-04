import { createFileRoute } from "@tanstack/react-router";
import { FolderOpen, HardDrive, LoaderCircle, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import type { AppSettings, StorageOverview } from "../../electron/shared.cjs";

export const Route = createFileRoute("/settings")({
  head: () => ({
    meta: [
      { title: "Settings · NEXUS" },
      {
        name: "description",
        content: "Configure downloads, installation, appearance and notifications.",
      },
      { property: "og:title", content: "Settings · NEXUS" },
      { property: "og:description", content: "Configure your NEXUS launcher." },
    ],
  }),
  component: SettingsPage,
});

const sections = [
  "General",
  "Downloads",
  "Game installation",
  "Appearance",
  "Notifications",
  "About",
] as const;

function Item({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 border-b border-border py-5 last:border-0">
      <div>
        <p className="font-medium">{label}</p>
        {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

const Folder = ({ path }: { path: string }) => (
  <div className="flex items-center gap-2">
    <code className="rounded-lg bg-secondary px-3 py-2 text-xs">{path}</code>
    <Button variant="secondary" size="sm">
      <FolderOpen /> Browse
    </Button>
  </div>
);

function SettingsPage() {
  const [isDesktop, setIsDesktop] = useState(false);
  useEffect(() => setIsDesktop(Boolean(window.nexus)), []);
  return isDesktop ? <DesktopSettingsPage /> : <MockSettingsPage />;
}

function MockSettingsPage() {
  const [tab, setTab] = useState<(typeof sections)[number]>("General");
  const body: Record<string, ReactNode> = {
    General: (
      <>
        <Item label="Launch on startup" hint="Start NEXUS when Windows starts">
          <Switch defaultChecked />
        </Item>
        <Item label="Minimize to tray">
          <Switch />
        </Item>
        <Item label="Language">
          <Select defaultValue="en">
            <SelectTrigger className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="en">English</SelectItem>
              <SelectItem value="fr">Français</SelectItem>
            </SelectContent>
          </Select>
        </Item>
      </>
    ),
    Downloads: (
      <>
        <Item label="Download directory">
          <Folder path="D:\Nexus\Downloads" />
        </Item>
        <Item label="Limit bandwidth">
          <Switch />
        </Item>
        <Item label="Download while playing">
          <Switch defaultChecked />
        </Item>
      </>
    ),
    "Game installation": (
      <>
        <Item label="Installation directory">
          <Folder path="D:\Games\Nexus" />
        </Item>
        <Item label="Auto-update games">
          <Switch defaultChecked />
        </Item>
      </>
    ),
    Appearance: (
      <>
        <Item label="Theme">
          <Select defaultValue="dark">
            <SelectTrigger className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="dark">Midnight</SelectItem>
              <SelectItem value="oled">OLED black</SelectItem>
            </SelectContent>
          </Select>
        </Item>
        <Item label="Animations">
          <Switch defaultChecked />
        </Item>
      </>
    ),
    Notifications: (
      <>
        <Item label="Download complete">
          <Switch defaultChecked />
        </Item>
        <Item label="Game updates">
          <Switch defaultChecked />
        </Item>
        <Item label="New releases">
          <Switch />
        </Item>
      </>
    ),
    About: (
      <>
        <Item label="Version">
          <span className="text-muted-foreground">0.1.0 (MVP)</span>
        </Item>
        <Item label="Updates">
          <Button variant="secondary" size="sm">
            Check for updates
          </Button>
        </Item>
      </>
    ),
  };
  return (
    <div className="px-12 pt-24 pb-16">
      <h1 className="font-display text-4xl font-bold">Settings</h1>
      <div className="mt-8 grid grid-cols-[220px_1fr] gap-10">
        <nav className="flex flex-col gap-1">
          {sections.map((s) => (
            <button
              key={s}
              onClick={() => setTab(s)}
              className={cn(
                "rounded-xl px-4 py-2.5 text-left text-sm font-medium",
                tab === s
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {s}
            </button>
          ))}
        </nav>
        <div className="max-w-3xl rounded-2xl border border-border bg-card px-6">{body[tab]}</div>
      </div>
    </div>
  );
}

function DesktopSettingsPage() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [storage, setStorage] = useState<StorageOverview | null>(null);
  const [scanning, setScanning] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [version, setVersion] = useState("");
  const [tab, setTab] = useState<"Downloads" | "Game installation" | "Storage" | "About">(
    "Downloads",
  );

  useEffect(() => {
    void Promise.all([window.nexus!.getSettings(), window.nexus!.getAppVersion()])
      .then(([currentSettings, currentVersion]) => {
        setSettings(currentSettings);
        setVersion(currentVersion);
      })
      .catch(() => toast.error("Could not load desktop settings"));
  }, []);

  const scanStorage = useCallback(async () => {
    setScanning(true);
    setStorageError(null);
    try {
      setStorage(await window.nexus!.getStorageOverview());
    } catch {
      setStorageError("Could not scan installed game folders.");
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    if (tab === "Storage") void scanStorage();
  }, [scanStorage, tab]);

  const chooseLocation = async (kind: "download" | "install") => {
    if (!settings) return;
    try {
      const selected = await window.nexus!.chooseDirectory(kind);
      if (!selected) return;
      const updated = await window.nexus!.saveSettings({
        ...settings,
        [kind === "download" ? "downloadDirectory" : "installDirectory"]: selected,
      });
      setSettings(updated);
      if (kind === "install" && tab === "Storage") await scanStorage();
      toast.success("Folder setting saved");
    } catch {
      toast.error("Could not save that folder");
    }
  };

  const content: Record<typeof tab, ReactNode> = {
    Downloads: (
      <SettingLine label="Download directory" hint="Where direct downloads are saved.">
        <PathButton
          path={settings?.downloadDirectory}
          onClick={() => void chooseLocation("download")}
        />
      </SettingLine>
    ),
    "Game installation": (
      <SettingLine
        label="Default game directory"
        hint="Suggested location for your installed games."
      >
        <PathButton
          path={settings?.installDirectory}
          onClick={() => void chooseLocation("install")}
        />
      </SettingLine>
    ),
    Storage: (
      <div className="py-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold">Storage overview</h2>
            <p className="mt-1 max-w-xl truncate text-xs text-muted-foreground">
              Install drive ·{" "}
              {storage?.installDirectory ?? settings?.installDirectory ?? "Loading…"}
            </p>
          </div>
          <Button
            size="sm"
            variant="secondary"
            className="shrink-0 rounded-full"
            onClick={() => void scanStorage()}
            disabled={scanning}
          >
            {scanning ? (
              <LoaderCircle className="mr-1 size-4 animate-spin" />
            ) : (
              <RefreshCw className="mr-1 size-4" />
            )}
            {scanning ? "Scanning…" : "Scan again"}
          </Button>
        </div>

        {storageError && <p className="mt-5 text-sm text-destructive">{storageError}</p>}
        {!storage && scanning ? (
          <p className="mt-8 text-sm text-muted-foreground">Checking installed game folders…</p>
        ) : null}
        {storage && (
          <>
            <div className="mt-6 grid gap-3 sm:grid-cols-3">
              <StorageStat
                label="Free on drive"
                value={storage.freeBytes == null ? "Unavailable" : formatBytes(storage.freeBytes)}
                icon={<HardDrive className="size-4 text-primary" />}
              />
              <StorageStat
                label="Game folders"
                value={formatBytes(storage.installedGameBytes)}
                icon={<FolderOpen className="size-4 text-primary" />}
              />
              <StorageStat
                label="Installed games"
                value={String(storage.games.length)}
                icon={<HardDrive className="size-4 text-primary" />}
              />
            </div>

            {storage.totalBytes != null && storage.freeBytes != null && storage.totalBytes > 0 && (
              <div className="mt-5">
                <div className="mb-2 flex justify-between text-xs text-muted-foreground">
                  <span>Drive space used</span>
                  <span>
                    {formatBytes(Math.max(0, storage.totalBytes - storage.freeBytes))} of{" "}
                    {formatBytes(storage.totalBytes)}
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label="Drive space used"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.min(
                    100,
                    Math.max(
                      0,
                      ((storage.totalBytes - storage.freeBytes) / storage.totalBytes) * 100,
                    ),
                  )}
                  className="h-2 overflow-hidden rounded-full bg-secondary"
                >
                  <div
                    className="h-full rounded-full bg-primary transition-all"
                    style={{
                      width: `${Math.min(100, Math.max(0, ((storage.totalBytes - storage.freeBytes) / storage.totalBytes) * 100))}%`,
                    }}
                  />
                </div>
              </div>
            )}

            <div className="mt-7">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h3 className="font-display font-semibold">Largest game folders</h3>
                <span className="text-xs text-muted-foreground">Sorted by size</span>
              </div>
              {storage.games.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
                  No installed game folders were found.
                </p>
              ) : (
                <div className="max-h-[420px] divide-y divide-border overflow-y-auto rounded-xl border border-border">
                  {[...storage.games]
                    .sort((a, b) => (b.sizeBytes ?? -1) - (a.sizeBytes ?? -1))
                    .map((game) => (
                      <div key={game.id} className="flex items-center gap-3 px-4 py-3">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{game.title}</p>
                          <p
                            className="truncate text-xs text-muted-foreground"
                            title={game.installPath}
                          >
                            {game.error ?? game.installPath}
                          </p>
                        </div>
                        <span className="shrink-0 text-sm tabular-nums text-muted-foreground">
                          {game.sizeBytes == null ? "—" : formatBytes(game.sizeBytes)}
                        </span>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="shrink-0 rounded-full"
                          aria-label={`Open ${game.title} folder`}
                          onClick={() =>
                            void window
                              .nexus!.openGameInstallFolder(game.id)
                              .catch((error: unknown) =>
                                toast.error(
                                  error instanceof Error
                                    ? error.message
                                    : "Could not open game folder",
                                ),
                              )
                          }
                        >
                          <FolderOpen className="size-4" />
                        </Button>
                      </div>
                    ))}
                </div>
              )}
            </div>
            <p className="mt-4 text-xs text-muted-foreground">
              Folder sizes are scanned from each game’s saved installation path. Linked folders may
              be excluded.
              {storage.scannedAt &&
                ` Last scanned ${new Date(storage.scannedAt).toLocaleString()}.`}
            </p>
          </>
        )}
      </div>
    ),
    About: (
      <SettingLine label="Version">
        <span className="text-muted-foreground">{version || "Loading…"}</span>
      </SettingLine>
    ),
  };

  return (
    <div className="px-12 pt-24 pb-16">
      <h1 className="font-display text-4xl font-bold">Settings</h1>
      <div className="mt-8 grid grid-cols-[220px_1fr] gap-10">
        <nav className="flex flex-col gap-1">
          {(["Downloads", "Game installation", "Storage", "About"] as const).map((section) => (
            <button
              key={section}
              onClick={() => setTab(section)}
              className={cn(
                "rounded-xl px-4 py-2.5 text-left text-sm font-medium",
                tab === section
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {section}
            </button>
          ))}
        </nav>
        <div className="max-w-3xl rounded-2xl border border-border bg-card px-6">
          {content[tab]}
        </div>
      </div>
    </div>
  );
}

function SettingLine({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-6 border-b border-border py-5 last:border-0">
      <div>
        <p className="font-medium">{label}</p>
        {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

function StorageStat({ label, value, icon }: { label: string; value: string; icon: ReactNode }) {
  return (
    <div className="rounded-xl border border-border bg-background/40 p-3">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {icon}
        {label}
      </div>
      <p className="mt-2 font-display text-lg font-semibold">{value}</p>
    </div>
  );
}

function PathButton({ path, onClick }: { path: string | undefined; onClick: () => void }) {
  return (
    <div className="flex items-center gap-2">
      <code className="max-w-[420px] truncate rounded-lg bg-secondary px-3 py-2 text-xs">
        {path ?? "Loading…"}
      </code>
      <Button variant="secondary" size="sm" onClick={onClick}>
        <FolderOpen />
        Browse
      </Button>
    </div>
  );
}

function formatBytes(bytes: number): string {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}
