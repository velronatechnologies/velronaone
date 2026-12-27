"use client";

import { useEffect, useState } from "react";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

export default function PwaInstallHint() {
  const [promptEvent, setPromptEvent] = useState<InstallPromptEvent | null>(null);
  const [visible, setVisible] = useState(false);
  const [ios, setIos] = useState(false);

  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches ||
      ("standalone" in navigator && Boolean((navigator as Navigator & { standalone?: boolean }).standalone));
    if (standalone || localStorage.getItem("velrona-pwa-hint-dismissed") === "yes") return;

    const isIosDevice = /iphone|ipad|ipod/i.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    setIos(isIosDevice);
    if (isIosDevice) setVisible(true);

    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPromptEvent(event as InstallPromptEvent);
      setVisible(true);
    };
    const onInstalled = () => setVisible(false);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (!visible) return null;
  const dismiss = () => {
    localStorage.setItem("velrona-pwa-hint-dismissed", "yes");
    setVisible(false);
  };
  const install = async () => {
    if (!promptEvent) return;
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    setPromptEvent(null);
    if (choice.outcome === "accepted") setVisible(false);
  };

  return (
    <aside className="pwa-install-hint" aria-label="Install Velrona One">
      <div><strong>Use Velrona One like an app</strong><span>{ios ? "Tap Share, then Add to Home Screen." : "Add it to your home screen for quick access."}</span></div>
      {promptEvent && <button type="button" className="secondary-action" onClick={() => void install()}>Install</button>}
      <button type="button" className="pwa-hint-dismiss" aria-label="Dismiss install suggestion" onClick={dismiss}>×</button>
    </aside>
  );
}
