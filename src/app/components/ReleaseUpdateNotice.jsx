"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, X } from "lucide-react";
import styles from "./ReleaseUpdateNotice.module.css";

export const RELEASE_UPDATE_NOTICE_ID = "2026-09-16-operations-update";

export default function ReleaseUpdateNotice({ userKey = "signed-in" }) {
  const [visible, setVisible] = useState(false);
  const storageKey = useMemo(
    () => `bickers:release-update:${RELEASE_UPDATE_NOTICE_ID}:${String(userKey || "signed-in")}`,
    [userKey]
  );

  useEffect(() => {
    try {
      setVisible(window.localStorage.getItem(storageKey) !== "dismissed");
    } catch {
      setVisible(true);
    }
  }, [storageKey]);

  const dismiss = () => {
    setVisible(false);
    try {
      window.localStorage.setItem(storageKey, "dismissed");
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
          <h2 id="release-update-title">Latest Bickers updates</h2>
          <p>
            We’ve updated the <strong>booking diary, job progress and maintenance reminders</strong> to make day-to-day work easier to follow.
          </p>
          <p>Use the <strong>notification bell</strong> to catch up on updates. If something isn’t working, use <strong>Report issue</strong> to mark the problem and send us the details.</p>
          <p className={styles.small}>You can still use <strong>Record completed inspections</strong> to upload certificates and add paperwork to an existing inspection without creating a duplicate.</p>
          <button type="button" className={styles.confirm} onClick={dismiss}>Got it</button>
        </div>
      </section>
    </div>
  );
}
