"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, X } from "lucide-react";
import { CURRENT_RELEASE_UPDATE, RELEASE_UPDATES, OPEN_RELEASE_UPDATE_EVENT } from "@/app/utils/releaseUpdates";
import styles from "./ReleaseUpdateNotice.module.css";

export const RELEASE_UPDATE_NOTICE_ID = CURRENT_RELEASE_UPDATE.id;

export default function ReleaseUpdateNotice({ userKey = "signed-in" }) {
  const [visible, setVisible] = useState(false);
  const [release, setRelease] = useState(CURRENT_RELEASE_UPDATE);
  const storageKey = useMemo(
    () => `bickers:release-update:${RELEASE_UPDATE_NOTICE_ID}:${String(userKey || "signed-in")}`,
    [userKey]
  );

  useEffect(() => {
    setRelease(CURRENT_RELEASE_UPDATE);
    try {
      setVisible(window.localStorage.getItem(storageKey) !== "dismissed");
    } catch {
      setVisible(true);
    }
  }, [storageKey]);

  useEffect(() => {
    const reopen = (event) => {
      const selected = RELEASE_UPDATES.find((item) => item.id === event.detail?.releaseId);
      if (selected) { setRelease(selected); setVisible(true); }
    };
    window.addEventListener(OPEN_RELEASE_UPDATE_EVENT, reopen);
    return () => window.removeEventListener(OPEN_RELEASE_UPDATE_EVENT, reopen);
  }, []);

  const dismiss = () => {
    setVisible(false);
    try {
      window.localStorage.setItem(`bickers:release-update:${release.id}:${String(userKey || "signed-in")}`, "dismissed");
    } catch {
      // The notice remains dismissible for this session when storage is unavailable.
    }
  };

  if (!visible) return null;

  return (
    <div className={styles.backdrop} role="presentation">
      <section className={styles.notice} role="dialog" aria-modal="true" aria-labelledby="release-update-title">
        <button type="button" className={styles.close} onClick={dismiss} aria-label="Dismiss update notice">
          <X size={17} />
        </button>
        <span className={styles.icon} aria-hidden="true"><CheckCircle2 size={22} /></span>
        <div className={styles.content}>
          <span className={styles.kicker}>System update</span>
          <h2 id="release-update-title">{release.title}</h2>
          {release.paragraphs.map((paragraph, index) => (
            <p key={paragraph} className={index === release.paragraphs.length - 1 ? styles.small : undefined}>{paragraph}</p>
          ))}
          <button type="button" className={styles.confirm} onClick={dismiss}>Got it</button>
        </div>
      </section>
    </div>
  );
}
