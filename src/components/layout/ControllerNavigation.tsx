import { useEffect, useState } from "react";
import { Gamepad2 } from "lucide-react";

type Direction = "up" | "down" | "left" | "right";

const FOCUSABLE = [
  "a[href]",
  "button:not(:disabled)",
  "input:not(:disabled)",
  "select:not(:disabled)",
  "textarea:not(:disabled)",
  "[tabindex]:not([tabindex='-1'])",
  "[role='menuitem']",
  "[role='option']",
].join(",");

function isVisible(element: HTMLElement): boolean {
  const style = window.getComputedStyle(element);
  return (
    style.display !== "none" &&
    style.visibility !== "hidden" &&
    element.getAttribute("aria-hidden") !== "true" &&
    element.getClientRects().length > 0
  );
}

function focusableElements(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (element) => isVisible(element) && !element.closest("[inert], [aria-hidden='true']"),
  );
}

function moveFocus(direction: Direction): void {
  const elements = focusableElements();
  if (elements.length === 0) return;

  const active = document.activeElement as HTMLElement | null;
  if (!active || active === document.body || !elements.includes(active)) {
    elements[0]?.focus({ preventScroll: true });
    elements[0]?.scrollIntoView({ block: "nearest", inline: "nearest" });
    return;
  }

  const current = active.getBoundingClientRect();
  const originX = current.left + current.width / 2;
  const originY = current.top + current.height / 2;
  let nearest: { element: HTMLElement; score: number } | undefined;

  for (const candidate of elements) {
    if (candidate === active) continue;
    const rect = candidate.getBoundingClientRect();
    const dx = rect.left + rect.width / 2 - originX;
    const dy = rect.top + rect.height / 2 - originY;
    const forward =
      direction === "right" ? dx : direction === "left" ? -dx : direction === "down" ? dy : -dy;
    if (forward <= 2) continue;
    const cross = direction === "left" || direction === "right" ? Math.abs(dy) : Math.abs(dx);
    const score = forward + cross * 1.8;
    if (!nearest || score < nearest.score) nearest = { element: candidate, score };
  }

  // Wrap to the opposite edge when there is no control in the requested direction.
  const target =
    nearest?.element ??
    elements
      .filter((element) => element !== active)
      .sort((a, b) => {
        const aRect = a.getBoundingClientRect();
        const bRect = b.getBoundingClientRect();
        if (direction === "right") return aRect.left - bRect.left;
        if (direction === "left") return bRect.right - aRect.right;
        if (direction === "down") return aRect.top - bRect.top;
        return bRect.bottom - aRect.bottom;
      })[0];

  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
}

function pressEscape(): void {
  document.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
}

export function ControllerNavigation() {
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let frame = 0;
    let lastDirection: Direction | null = null;
    let repeatAt = 0;
    let previousConfirm = false;
    let previousBack = false;

    const poll = () => {
      const controller = navigator.getGamepads?.().find((gamepad) => gamepad?.connected);
      setConnected(Boolean(controller));

      if (controller) {
        const axisX = controller.axes[0] ?? 0;
        const axisY = controller.axes[1] ?? 0;
        const direction: Direction | null =
          controller.buttons[12]?.pressed || axisY < -0.55
            ? "up"
            : controller.buttons[13]?.pressed || axisY > 0.55
              ? "down"
              : controller.buttons[14]?.pressed || axisX < -0.55
                ? "left"
                : controller.buttons[15]?.pressed || axisX > 0.55
                  ? "right"
                  : null;
        const now = performance.now();
        if (direction && (direction !== lastDirection || now >= repeatAt)) {
          const active = document.activeElement;
          const isTextEntry =
            active instanceof HTMLElement &&
            Boolean(active.closest("input, textarea, select, [contenteditable='true']"));
          if (!isTextEntry) moveFocus(direction);
          repeatAt = now + 260;
        }
        lastDirection = direction;

        const confirm = Boolean(controller.buttons[0]?.pressed);
        if (confirm && !previousConfirm) {
          const active = document.activeElement as HTMLElement | null;
          if (active && active !== document.body && focusableElements().includes(active)) {
            active.click();
          } else {
            focusableElements()[0]?.focus({ preventScroll: true });
          }
        }
        previousConfirm = confirm;

        const back = Boolean(controller.buttons[1]?.pressed);
        if (back && !previousBack) pressEscape();
        previousBack = back;
      } else {
        lastDirection = null;
        previousConfirm = false;
        previousBack = false;
      }

      frame = requestAnimationFrame(poll);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (!event.key.startsWith("Arrow")) return;
      const active = event.target as HTMLElement | null;
      if (active?.closest("input, textarea, select, [contenteditable='true'], [role='listbox']"))
        return;
      const direction = event.key.slice(5).toLowerCase() as Direction;
      event.preventDefault();
      moveFocus(direction);
    };

    window.addEventListener("keydown", onKeyDown);
    frame = requestAnimationFrame(poll);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  if (!connected) return null;
  return (
    <div className="fixed right-6 bottom-5 z-40 flex items-center gap-2 rounded-full border border-white/10 bg-background/85 px-3 py-2 text-xs text-foreground/80 shadow-xl backdrop-blur-xl">
      <Gamepad2 className="size-4 text-primary" />
      <span>Controller connected</span>
      <span className="text-muted-foreground">· D-pad move · A select · B back</span>
    </div>
  );
}
