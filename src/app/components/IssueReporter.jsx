"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/app/context/authContext";
import { Button, Modal } from "./ui";
import { ISSUE_STATUSES, captureIssueTarget } from "@/app/utils/issueReports";
import styles from "./IssueReporter.module.css";

export default function IssueReporter() {
  const { user, userDoc } = useAuth() || {};
  return <IssueReporterControl user={user} role={userDoc?.role} />;
}

export function IssueReporterControl({ user, role }) {
  const pathname = usePathname();
  const [view, setView] = useState("");
  const [picking, setPicking] = useState(false);
  const [outline, setOutline] = useState(null);
  const [draft, setDraft] = useState(null);
  const [description, setDescription] = useState("");
  const [reports, setReports] = useState([]);
  const [filter, setFilter] = useState("active");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [located, setLocated] = useState(null);
  const managing = ["admin", "platformAdmin"].includes(role);

  const api = useCallback(async (method = "GET", body, suffix = "") => {
    const token = await user.getIdToken();
    const response = await fetch(`/api/issue-reports${suffix}`, {
      method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}), cache: "no-store",
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "The request failed. Please try again.");
    return result;
  }, [user]);

  const load = async () => {
    setBusy(true); setError("");
    try { setReports((await api()).reports); } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  useEffect(() => {
    if (!picking) return;
    const ignore = element => element?.closest?.("[data-issue-toolbar]");
    const mark = element => {
      if (!(element instanceof Element) || ignore(element)) return;
      const rect = element.getBoundingClientRect();
      setOutline({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });
    };
    const choose = element => {
      if (!(element instanceof Element) || ignore(element)) return;
      setDraft({ path: window.location.pathname, pageTitle: document.title, target: captureIssueTarget(element), viewport: { width: window.innerWidth, height: window.innerHeight } });
      setPicking(false); setOutline(null); setView("report");
    };
    const move = event => mark(event.target);
    const block = event => { if (!ignore(event.target)) { event.preventDefault(); event.stopImmediatePropagation(); } };
    const click = event => { if (!ignore(event.target)) { block(event); choose(event.target); } };
    const key = event => {
      if (event.key === "Escape") { setPicking(false); setOutline(null); setView("report"); }
      if ((event.key === "Enter" || event.key === " ") && !ignore(event.target)) { block(event); choose(document.activeElement); }
    };
    document.addEventListener("pointermove", move, true);
    document.addEventListener("focusin", move, true);
    document.addEventListener("pointerdown", block, true);
    document.addEventListener("mousedown", block, true);
    document.addEventListener("click", click, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("focusin", move, true);
      document.removeEventListener("pointerdown", block, true);
      document.removeEventListener("mousedown", block, true);
      document.removeEventListener("click", click, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [picking]);

  // Re-open a saved marker after navigation; wait for asynchronously loaded page content.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("issueReport");
    setLocated(null); setOutline(null);
    if (!id || !user) return;
    let cancelled = false;
    api("GET", null, `?id=${encodeURIComponent(id)}`).then(({ reports: rows }) => {
      if (cancelled) return;
      const report = rows[0];
      if (!report || report.path !== pathname) { setNotice("This report is unavailable for this page or account."); return; }
      setLocated(report);
    }).catch(err => { if (!cancelled) setNotice(err.message); });
    return () => { cancelled = true; };
  }, [pathname, api, user]);

  useEffect(() => {
    if (!located) return;
    let attempts = 0;
    let found = false;
    const locate = () => {
      let element;
      try { element = document.querySelector(located.target.selector); } catch { /* Older markers may no longer match. */ }
      if (!element || element.getBoundingClientRect().width === 0) {
        if (++attempts === 20) setNotice("The marked area is not currently visible. Open the relevant tab or section; the report details remain available in Issues.");
        return;
      }
      if (!found) { element.scrollIntoView({ block: "center", behavior: "instant" }); found = true; }
      const rect = element.getBoundingClientRect();
      setOutline({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });
    };
    locate();
    const timer = setInterval(locate, 500);
    return () => clearInterval(timer);
  }, [located]);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError("");
    try {
      const result = await api("POST", { ...draft, description });
      setNotice(`Issue ${result.id.slice(0, 8)} reported. You can follow its progress in Issues.`);
      setDescription(""); setDraft(null); setView("");
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function update(report, status, resolutionNote) {
    setBusy(true); setError("");
    try { await api("PATCH", { id: report.id, status, resolutionNote }); await load(); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  function start() {
    setError(""); setNotice(""); setLocated(null); setOutline(null); setView("report");
  }

  if (!user) return null;
  const visible = reports.filter(report => filter === "all" || (filter === "active" ? report.status !== "resolved" : report.status === filter));
  return <>
    {outline && !view && <div aria-hidden="true" className={styles.marker} style={outline} />}
    {picking ? <div data-issue-toolbar className={styles.picker} role="status">
      <span>Click or tap the problem area. Keyboard: Tab to it, then Enter.</span>
      <Button variant="secondary" onClick={() => { setPicking(false); setOutline(null); setView("report"); }}>Cancel</Button>
    </div> : <div data-issue-toolbar className={styles.launcher}>
      <Button variant="secondary" size="sm" onClick={start}>Report issue</Button>
      <Button variant="secondary" size="sm" onClick={() => { setError(""); setView("list"); load(); }}>Issues</Button>
    </div>}
    {located && !view && !picking && <div className={styles.location}>
      <span>Marked area: {located.target.label} · {located.description}</span>
      <Button size="sm" variant="secondary" onClick={() => { setLocated(null); setOutline(null); }}>Dismiss marker</Button>
    </div>}
    {notice && !view && !picking && <div className={styles.notice} role="status">{notice}<button aria-label="Dismiss message" onClick={() => setNotice("")}>×</button></div>}
    <Modal open={view === "report"} onClose={() => { if (!busy) setView(""); }} title="Report an issue" description="Mark where the problem is, then tell us what happened. Your report will be tracked in the system.">
      <form onSubmit={submit} className={styles.form}>
        <Button variant="secondary" onClick={() => { setLocated(null); setView(""); setPicking(true); }} disabled={busy}>{draft ? "Change marked area" : "Mark problem area"}</Button>
        {draft && <p className={styles.meta}>Marked: {draft.target.label} on {draft.path}</p>}
        <label htmlFor="issue-description">What went wrong?</label>
        <textarea id="issue-description" required minLength={10} maxLength={4000} rows={5} value={description} onChange={event => setDescription(event.target.value)} placeholder="What happened, and what did you expect? Include any steps needed to reproduce it." />
        <p className={styles.meta}>Saves the page address and marked location. No screenshot or field values are captured.</p>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        <Button type="submit" disabled={!draft || description.trim().length < 10 || busy} loading={busy}>Submit issue</Button>
      </form>
    </Modal>
    <Modal open={view === "list"} onClose={() => { if (!busy) setView(""); }} title={managing ? "Issue tracker" : "My reported issues"} size="lg" description={managing ? "Review reported problems and keep users updated as you fix them." : "Track your reports and read updates from the team."}>
      <div className={styles.form}>
        <div className={styles.toolbar}><label>Show <select value={filter} onChange={event => setFilter(event.target.value)}><option value="active">Active</option><option value="all">All reports</option>{Object.entries(ISSUE_STATUSES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><Button variant="secondary" size="sm" disabled={busy} onClick={load}>Refresh</Button></div>
        {error && <p className={styles.error} role="alert">{error}</p>}
        {busy && <p role="status">Loading…</p>}
        {!busy && !error && !visible.length && <p>No issues in this view.</p>}
        {visible.map(report => <IssueRow key={`${report.id}-${report.updatedAt}`} report={report} busy={busy} onUpdate={update} onLocate={() => {
          if (pathname === report.path) { setView(""); setLocated(report); }
          else window.location.assign(`${report.path}?issueReport=${encodeURIComponent(report.id)}`);
        }} />)}
      </div>
    </Modal>
  </>;
}

function IssueRow({ report, busy, onUpdate, onLocate }) {
  const [status, setStatus] = useState(report.status);
  const [note, setNote] = useState(report.resolutionNote || "");
  return <article className={styles.issue}>
    <div className={styles.toolbar}><strong>#{report.id.slice(0, 8)} · {ISSUE_STATUSES[report.status]}</strong><Button size="sm" variant="secondary" onClick={onLocate}>Show marked area</Button></div>
    <p className={styles.description}>{report.description}</p>
    <p className={styles.meta}>{report.path} · {report.target.label}<br />{report.reporterName} · {new Date(report.createdAt).toLocaleString()} · {report.viewport.width} × {report.viewport.height}</p>
    {report.resolutionNote && <p className={styles.description}><strong>Team update:</strong> {report.resolutionNote}</p>}
    {report.canManage && <form className={styles.form} onSubmit={event => { event.preventDefault(); onUpdate(report, status, note); }}>
      <label>Status <select aria-label={`Status for ${report.id.slice(0, 8)}`} value={status} onChange={event => setStatus(event.target.value)}>{Object.entries(ISSUE_STATUSES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label>Update for the reporter<textarea rows={2} maxLength={2000} value={note} onChange={event => setNote(event.target.value)} placeholder="What is being investigated or what was fixed?" /></label>
      <Button type="submit" size="sm" disabled={busy || (status === report.status && note === (report.resolutionNote || ""))}>Save update</Button>
    </form>}
    <details><summary>Activity ({report.history?.length || 0})</summary>{report.history?.map((entry, index) => <p className={styles.meta} key={index}>{new Date(entry.at).toLocaleString()} · {ISSUE_STATUSES[entry.status]}{entry.note ? ` — ${entry.note}` : ""}</p>)}</details>
  </article>;
}
