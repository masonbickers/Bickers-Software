"use client";

import { mergeReleaseNotification, OPEN_RELEASE_UPDATE_EVENT, RELEASE_UPDATES } from "@/app/utils/releaseUpdates";
import styles from "./NotificationCenter.module.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { collection, limit, onSnapshot, query, where } from "firebase/firestore";
import { useRouter } from "next/navigation";
import {
  Bell,
  BellOff,
  CheckCheck,
  ChevronRight,
  CircleAlert,
  Clock3,
  Settings,
  X,
} from "lucide-react";
import { db } from "@/app/utils/firebaseClient";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  NOTIFICATION_CATEGORIES,
  normalizeNotification,
  normalizeNotificationPreferences,
  unreadNotificationCount,
  visibleNotifications,
} from "@/app/utils/notificationCenter";

function relativeTime(value) {
  const time = Number(value) || 0;
  if (!time) return "Date unavailable";
  const seconds = Math.round((time - Date.now()) / 1000);
  const formatter = new Intl.RelativeTimeFormat("en-GB", { numeric: "auto" });
  const ranges = [
    [60, "second"],
    [60, "minute"],
    [24, "hour"],
    [7, "day"],
    [4.345, "week"],
    [12, "month"],
    [Infinity, "year"],
  ];
  let valueInUnit = seconds;
  for (const [size, unit] of ranges) {
    if (Math.abs(valueInUnit) < size) return formatter.format(Math.round(valueInUnit), unit);
    valueInUnit /= size;
  }
  return formatter.format(Math.round(valueInUnit), "year");
}

function exactTime(value) {
  const time = Number(value) || 0;
  if (!time) return "Date unavailable";
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(time));
}

function subscribeToUserNotifications(uid, onRows, onError) {
  const notificationQuery = query(collection(db, "employeeNotifications"), where("uid", "==", uid), limit(100));
  return onSnapshot(notificationQuery, (snapshot) => {
    onRows(snapshot.docs.map((item) => normalizeNotification(item.id, item.data() || {})));
  }, onError);
}

export default function NotificationCenter({ user, variant = "desktop", subscribe = subscribeToUserNotifications }) {
  const router = useRouter();
  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const [viewportActive, setViewportActive] = useState(variant === "desktop");
  const [open, setOpen] = useState(false);
  const [view, setView] = useState("all");
  const [showPreferences, setShowPreferences] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [releaseNotification, setReleaseNotification] = useState(null);
  const [preferences, setPreferences] = useState(DEFAULT_NOTIFICATION_PREFERENCES);
  const [draftPreferences, setDraftPreferences] = useState(DEFAULT_NOTIFICATION_PREFERENCES);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 900px)");
    const sync = () => setViewportActive(variant === "mobile" ? media.matches : !media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [variant]);

  useEffect(() => {
    if (!viewportActive || !user?.uid) {
      setNotifications([]);
      setLoading(false);
      return undefined;
    }
    setLoading(true);
    setError("");
    return subscribe(
      user.uid,
      (rows) => {
        setNotifications(rows);
        setLoading(false);
      },
      (snapshotError) => {
        console.warn("[notifications] inbox unavailable:", snapshotError);
        setError("Notifications could not be loaded.");
        setLoading(false);
      }
    );
  }, [user?.uid, viewportActive, subscribe]);

  useEffect(() => {
    setReleaseNotification(null);
    if (!viewportActive || !user?.getIdToken) return undefined;
    let cancelled = false;
    user.getIdToken().then((token) => fetch("/api/notifications", {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    })).then(async (response) => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error || "Could not load preferences.");
      if (cancelled) return;
      if (data.releaseNotification) setReleaseNotification(normalizeNotification(data.releaseNotification.id, data.releaseNotification));
      const next = normalizeNotificationPreferences(data.preferences);
      setPreferences(next);
      setDraftPreferences(next);
    }).catch((preferenceError) => {
      console.warn("[notifications] preferences unavailable:", preferenceError);
    });
    return () => { cancelled = true; };
  }, [user, viewportActive]);

  const inboxNotifications = useMemo(() => mergeReleaseNotification(notifications, releaseNotification), [notifications, releaseNotification]);
  const displayedNotifications = useMemo(
    () => visibleNotifications(inboxNotifications, preferences),
    [inboxNotifications, preferences]
  );
  const unreadCount = useMemo(
    () => unreadNotificationCount(inboxNotifications, preferences),
    [inboxNotifications, preferences]
  );
  const filteredNotifications = view === "unread"
    ? displayedNotifications.filter((notification) => !notification.readAt)
    : displayedNotifications;

  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus?.();
    };
    window.addEventListener("keydown", handleKeyDown);
    const focusTimer = window.setTimeout(() => panelRef.current?.focus?.(), 0);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const updateReadState = async (ids, read) => {
    if (!ids.length || !user?.getIdToken) return;
    const previous = notifications;
    const previousRelease = releaseNotification;
    const readAt = read ? new Date().toISOString() : "";
    setNotifications((current) => current.map((notification) =>
      ids.includes(notification.id) ? { ...notification, readAt } : notification
    ));
    setReleaseNotification((current) => current && ids.includes(current.id) ? { ...current, readAt } : current);
    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/notifications", {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set-read", ids, read }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error || "Could not update notifications.");
      setError("");
    } catch (updateError) {
      setNotifications(previous);
      setReleaseNotification(previousRelease);
      setError(updateError?.message || "Could not update notifications.");
    }
  };

  const savePreferences = async () => {
    if (!user?.getIdToken) return;
    setSaving(true);
    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/notifications", {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save-preferences", preferences: draftPreferences }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error || "Could not save preferences.");
      const next = normalizeNotificationPreferences(data.preferences);
      setPreferences(next);
      setDraftPreferences(next);
      setShowPreferences(false);
      setError("");
    } catch (preferenceError) {
      setError(preferenceError?.message || "Could not save preferences.");
    } finally {
      setSaving(false);
    }
  };

  const openNotification = async (notification) => {
    if (!notification.readAt) await updateReadState([notification.id], true);
    setOpen(false);
    if (notification.type === "system_update" && RELEASE_UPDATES.some((item) => item.id === notification.releaseId)) {
      window.dispatchEvent(new CustomEvent(OPEN_RELEASE_UPDATE_EVENT, { detail: { releaseId: notification.releaseId } }));
    } else {
      router.push(notification.href);
    }
  };

  if (!viewportActive) return null;

  return (
    <div className={styles.center} data-variant={variant}>
      <button
        ref={triggerRef}
        type="button"
        className={variant === "mobile" ? styles.mobileTrigger : styles.trigger}
        onClick={() => {
          setOpen((current) => !current);
          setShowPreferences(false);
        }}
        aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : "Notifications"}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={unreadCount ? `${unreadCount} unread notification${unreadCount === 1 ? "" : "s"}` : "Notifications"}
      >
        <Bell size={variant === "mobile" ? 20 : 17} aria-hidden="true" />
        {unreadCount ? <span className={styles.badge}>{unreadCount > 99 ? "99+" : unreadCount}</span> : null}
      </button>

      {open ? (
        <>
          <button className={styles.backdrop} type="button" onClick={() => setOpen(false)} aria-label="Close notifications" />
          <section ref={panelRef} className={styles.panel} role="dialog" aria-modal="true" aria-label="Notifications" tabIndex={-1}>
            <header className={styles.panelHeader}>
              <div>
                <span className={styles.eyebrow}>Your updates</span>
                <h2>{showPreferences ? "Notification preferences" : "Notifications"}</h2>
              </div>
              <div className={styles.headerActions}>
                {!showPreferences ? (
                  <button type="button" onClick={() => setShowPreferences(true)} aria-label="Notification preferences" title="Notification preferences">
                    <Settings size={17} aria-hidden="true" />
                  </button>
                ) : null}
                <button type="button" onClick={() => setOpen(false)} aria-label="Close notifications" title="Close">
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
            </header>

            {showPreferences ? (
              <div className={styles.preferences}>
                <p>Choose which categories appear in your notification centre.</p>
                <div className={styles.preferenceList}>
                  {NOTIFICATION_CATEGORIES.map((category) => (
                    <label key={category.id} className={styles.preferenceRow}>
                      <span><strong>{category.label}</strong><small>{category.description}</small></span>
                      <input
                        type="checkbox"
                        checked={draftPreferences[category.id] !== false}
                        onChange={(event) => setDraftPreferences((current) => ({
                          ...current,
                          [category.id]: event.target.checked,
                        }))}
                      />
                    </label>
                  ))}
                </div>
                <div className={styles.preferenceActions}>
                  <button type="button" className={styles.secondaryAction} onClick={() => {
                    setDraftPreferences(preferences);
                    setShowPreferences(false);
                  }}>Cancel</button>
                  <button type="button" className={styles.primaryAction} onClick={savePreferences} disabled={saving}>
                    {saving ? "Saving..." : "Save preferences"}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className={styles.toolbar}>
                  <div className={styles.tabs} role="tablist" aria-label="Notification view">
                    <button type="button" role="tab" aria-selected={view === "all"} data-selected={view === "all"} onClick={() => setView("all")}>All</button>
                    <button type="button" role="tab" aria-selected={view === "unread"} data-selected={view === "unread"} onClick={() => setView("unread")}>Unread {unreadCount ? `(${unreadCount})` : ""}</button>
                  </div>
                  <button
                    type="button"
                    className={styles.markAllButton}
                    onClick={() => updateReadState(displayedNotifications.filter((item) => !item.readAt).map((item) => item.id), true)}
                    disabled={!unreadCount}
                  >
                    <CheckCheck size={15} aria-hidden="true" /> Mark all read
                  </button>
                </div>

                {error ? <div className={styles.error} role="status"><CircleAlert size={15} aria-hidden="true" /> {error}</div> : null}
                <div className={styles.list}>
                  {loading ? <div className={styles.empty}>Loading notifications...</div> : null}
                  {!loading && !filteredNotifications.length ? (
                    <div className={styles.empty}>
                      <span><BellOff size={22} aria-hidden="true" /></span>
                      <strong>{view === "unread" ? "You’re all caught up" : "No notifications yet"}</strong>
                      <small>New updates directed to you will appear here.</small>
                    </div>
                  ) : null}
                  {filteredNotifications.map((notification) => (
                    <article key={notification.id} className={styles.item} data-read={Boolean(notification.readAt)} data-severity={notification.severity}>
                      <button type="button" className={styles.itemMain} onClick={() => openNotification(notification)}>
                        <span className={styles.severityDot} aria-hidden="true" />
                        <span className={styles.itemCopy}>
                          <span className={styles.itemMeta}>
                            <strong>{NOTIFICATION_CATEGORIES.find((category) => category.id === notification.category)?.label || "Update"}</strong>
                            <time title={exactTime(notification.createdAtMs)}>{relativeTime(notification.createdAtMs)}</time>
                          </span>
                          <span className={styles.itemTitle}>{notification.title}</span>
                          {notification.body ? <span className={styles.itemBody}>{notification.body}</span> : null}
                          <span className={styles.itemActor}>{notification.actor}</span>
                        </span>
                        <ChevronRight size={17} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className={styles.readToggle}
                        onClick={() => updateReadState([notification.id], !notification.readAt)}
                      >
                        {notification.readAt ? "Mark unread" : "Mark read"}
                      </button>
                    </article>
                  ))}
                </div>
                <footer className={styles.panelFooter}>
                  <Clock3 size={14} aria-hidden="true" /> The badge shows unread updates, not outstanding operational totals.
                </footer>
              </>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
