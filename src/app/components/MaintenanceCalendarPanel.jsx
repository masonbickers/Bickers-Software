"use client";

import * as systemDialogs from "@/app/utils/systemNotifications";
import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Calendar as BigCalendar } from "react-big-calendar";
import withDragAndDrop from "react-big-calendar/lib/addons/dragAndDrop/index.js";
import "react-big-calendar/lib/css/react-big-calendar.css";
import "react-big-calendar/lib/addons/dragAndDrop/styles.css";
import { Wrench } from "lucide-react";

import styles from "./MaintenanceCalendarPanel.styles.module.css";
import { localizer } from "../utils/localizer";
import { MAINTENANCE_CALENDAR_COLOURS, getMaintenanceCalendarColours } from "../utils/maintenanceCalendarColours";
import {
  buildMaintenanceBookingDraftFromDueEvent,
  buildMaintenanceCalendarEvents,
  getMaintenanceEventScheduleRule,
  getMaintenanceDisplayType,
  isMaintenanceCalendarEventDraggable,
  isMaintenanceMoveOutsideDueWeek,
  startOfLocalDay,
  toYmdDate,
} from "../utils/maintenanceCalendar";
import { rescheduleMaintenanceBooking } from "../utils/maintenanceMutationClient";
import DashboardMaintenanceModal from "./DashboardMaintenanceModal";
import MaintenanceBookingForm from "./MaintenanceBookingForm";
import { Badge, Button, Modal } from "@/app/components/ui";

const DraggableBigCalendar = withDragAndDrop(BigCalendar);
const allDayTrue = () => true;
const getCalendarNow = () => new Date(2000, 0, 1);

const sortedYmdList = (values) =>
  [...new Set((Array.isArray(values) ? values : []).map(toYmdDate).filter(Boolean))].sort();

const addDays = (value, amount) => {
  const date = startOfLocalDay(value);
  if (!date) return null;
  const next = new Date(date);
  next.setDate(next.getDate() + amount);
  return next;
};

const diffDays = (left, right) => {
  const from = startOfLocalDay(left);
  const to = startOfLocalDay(right);
  return from && to ? Math.round((to.getTime() - from.getTime()) / 86400000) : 0;
};

const shiftYmd = (value, amount) => toYmdDate(addDays(value, amount));

const shiftDateKeyedMap = (value, amount, keysToShift = null) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.entries(value).reduce((result, [key, entry]) => {
    const shouldShift = /^\d{4}-\d{2}-\d{2}$/.test(key) && (!keysToShift || keysToShift.has(key));
    result[shouldShift ? shiftYmd(key, amount) : key] = entry;
    return result;
  }, {});
};

const buildDropUpdates = (booking, event, nextStart) => {
  const currentStart = startOfLocalDay(event?.start);
  const targetStart = startOfLocalDay(nextStart);
  if (!currentStart || !targetStart) return null;
  const deltaDays = diffDays(currentStart, targetStart);
  if (!deltaDays) return null;

  const existingDates = sortedYmdList(booking?.bookingDates);
  const updates = {};
  let movedDateKeys = null;
  let movedNextDateKeys = null;
  if (existingDates.length) {
    const eventDates = sortedYmdList(
      event?.__occurrences?.length ? event.__occurrences : [event?.__occurrence || currentStart]
    );
    movedDateKeys = new Set(eventDates.length ? eventDates : [toYmdDate(currentStart)]);
    movedNextDateKeys = sortedYmdList([...movedDateKeys].map((key) => shiftYmd(key, deltaDays)));
    const nextDates = sortedYmdList([
      ...existingDates.filter((key) => !movedDateKeys.has(key)),
      ...movedNextDateKeys,
    ]);
    const first = nextDates[0] || "";
    const last = nextDates.at(-1) || first;
    const multi = nextDates.length > 1;
    Object.assign(updates, {
      bookingDates: nextDates,
      date: first,
      appointmentDate: multi ? "" : first,
      appointmentDateISO: multi ? "" : first,
      startDate: multi ? first : "",
      startDateISO: multi ? first : "",
      endDate: multi ? last : "",
      endDateISO: multi ? last : "",
    });
  } else {
    const duration = Math.max(1, diffDays(currentStart, event?.end || event?.start));
    const first = toYmdDate(targetStart);
    const last = toYmdDate(addDays(targetStart, duration - 1));
    const multi = duration > 1 || Boolean(booking?.startDateISO || booking?.endDateISO || booking?.startDate || booking?.endDate);
    Object.assign(updates, {
      date: first,
      appointmentDate: multi ? "" : first,
      appointmentDateISO: multi ? "" : first,
      startDate: multi ? first : "",
      startDateISO: multi ? first : "",
      endDate: multi ? last : "",
      endDateISO: multi ? last : "",
    });
  }
  if (booking?.callTimesByDate && typeof booking.callTimesByDate === "object") {
    updates.callTimesByDate = shiftDateKeyedMap(booking.callTimesByDate, deltaDays, movedDateKeys);
  }
  return { updates, movedDateKeys, movedNextDateKeys };
};

const formatRange = (values) => {
  const dates = sortedYmdList(values);
  const format = (value) => startOfLocalDay(value)?.toLocaleDateString("en-GB", {
    weekday: "short", day: "2-digit", month: "short", year: "numeric",
  }) || "";
  if (!dates.length) return "";
  return dates.length === 1 ? format(dates[0]) : `${format(dates[0])} - ${format(dates.at(-1))}`;
};

export function maintenanceEventPropGetter(event) {
  const { background, border, color } = getMaintenanceCalendarColours(event);
  return { style: {
    borderRadius: 10,
    borderTop: `1px solid ${border}`,
    borderRight: `1px solid ${border}`,
    borderBottom: `1px solid ${border}`,
    borderLeft: `6px solid ${border}`,
    background, color, padding: 0, overflow: "hidden",
    boxShadow: "0 2px 6px rgba(15,23,42,0.08)",
    cursor: isMaintenanceCalendarEventDraggable(event) ? "grab" : "pointer",
  } };
}

export function MaintenanceCalendarEvent({ event }) {
  const kind = event?.kind || "MAINTENANCE";
  const displayType = getMaintenanceDisplayType(event);
  const bookingStatus = String(event?.bookingStatus || "").trim().toLowerCase();
  const workflowStatus = String(event?.workflowStatus || "").trim().toLowerCase();
  const completed = [bookingStatus, workflowStatus].some((status) => ["completed", "complete"].includes(status));
  const requested =
    String(event?.recordStatus || "").trim().toLowerCase() === "requested" ||
    bookingStatus.startsWith("due");
  const outsideWeek = !completed && isMaintenanceMoveOutsideDueWeek(event, event?.start);
  const label = requested
    ? kind === "MOT_BOOKING" ? "MOT due"
    : kind === "SERVICE_BOOKING" ? "Service due"
    : kind === "INSPECTION_BOOKING" ? `${event?.maintenanceTypeLabel || displayType} due`
    : `${displayType} due`
    : kind === "MOT_BOOKING" ? "MOT appointment"
    : kind === "SERVICE_BOOKING" ? "Service appointment"
    : kind === "INSPECTION_BOOKING" ? `${event?.maintenanceTypeLabel || displayType} appointment`
    : kind === "MAINTENANCE" ? event?.maintenanceTypeLabel || "Workshop job card"
    : `${displayType} appointment`;
  const rawTitle = String(event?.title || event?.vehicleLabel || "Maintenance").trim();
  const typeSuffix = ` - ${String(event?.maintenanceTypeLabel || displayType).trim()}`;
  const cleanTitle = typeSuffix.trim() && rawTitle.toLowerCase().endsWith(typeSuffix.toLowerCase())
    ? rawTitle.slice(0, -typeSuffix.length)
    : rawTitle;
  const subline = event?.bookingStatus || (workflowStatus ? workflowStatus.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase()) : "");
  const vehicleMeta = [event?.location].filter(Boolean).join(" · ");
  return <div title={event?.title || ""} className={styles.event}>
    <span className={styles.eventLabel}>{label}</span>
    <span className={styles.eventTitle}>{cleanTitle}</span>
    {vehicleMeta ? <span className={styles.eventMeta}>{vehicleMeta}</span> : null}
    {subline ? <span className={styles.eventMuted}>{subline}</span> : null}
    {outsideWeek ? <span className={styles.eventMuted}>Warning — outside legal ISO week</span> : null}
  </div>;
}

export default function MaintenanceCalendarPanel({
  maintenanceBookings = [], maintenanceJobs = [], vehicles = [], setMaintenanceBookings,
  date, view = "week", onDateChange, onViewChange, dataAccessState, hideTachoDownloads = false,
}) {
  const router = useRouter();
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [pendingDrop, setPendingDrop] = useState(null);
  const [bookingDraft, setBookingDraft] = useState(null);
  const events = useMemo(() => buildMaintenanceCalendarEvents({ maintenanceBookings, maintenanceJobs, vehicles })
    .filter((event) => {
      if (!hideTachoDownloads) return true;
      const typeIds = event.maintenanceTypeIds?.length
        ? event.maintenanceTypeIds
        : [event.maintenanceTypeId];
      return !typeIds.every((typeId) => typeId === "tacho_download");
    }), [maintenanceBookings, maintenanceJobs, vehicles, hideTachoDownloads]);

  const openRequestedBooking = useCallback((event, targetDate = event?.start) => {
    const draft = buildMaintenanceBookingDraftFromDueEvent(event, targetDate);
    if (draft) setBookingDraft(draft);
  }, []);

  const handleDrop = useCallback(({ event, start }) => {
    if (!isMaintenanceCalendarEventDraggable(event)) return;
    if (String(event?.recordStatus || "").toLowerCase() === "requested") {
      openRequestedBooking(event, start);
      return;
    }
    const bookingId = String(event?.__parentId || event?.id || "").trim();
    const booking = maintenanceBookings.find((item) => String(item?.id || "") === bookingId);
    const change = buildDropUpdates(booking || event, event, start);
    if (!bookingId || !change?.updates) return;
    const scheduleRule = getMaintenanceEventScheduleRule(event, start);
    setPendingDrop({
      bookingId, booking: booking || event, updates: change.updates,
      title: event?.title || "this booking",
      fromLabel: formatRange(change.movedDateKeys ? [...change.movedDateKeys] : [event?.start]),
      toLabel: formatRange(change.movedNextDateKeys?.length ? change.movedNextDateKeys : [start]),
      requiresReason: scheduleRule.requiresExceptionReason,
      requiresAcknowledgement: scheduleRule.requiresAcknowledgement,
      motExpiryAcknowledged: false,
      reason: "", saving: false,
    });
  }, [maintenanceBookings, openRequestedBooking]);

  const confirmDrop = useCallback(async () => {
    if (!pendingDrop?.bookingId || pendingDrop.saving) return;
    const reason = String(pendingDrop.reason || "").trim();
    if (pendingDrop.requiresReason && !reason) return;
    if (pendingDrop.requiresAcknowledgement && !pendingDrop.motExpiryAcknowledged) return;
    const previous = maintenanceBookings;
    const optimistic = { ...pendingDrop.updates, scheduleExceptionReason: reason, updatedAt: new Date().toISOString() };
    setPendingDrop((current) => current ? { ...current, saving: true } : current);
    setMaintenanceBookings?.((current) => (current || []).map((booking) => String(booking?.id || "") === pendingDrop.bookingId ? { ...booking, ...optimistic } : booking));
    try {
      await rescheduleMaintenanceBooking({ bookingId: pendingDrop.bookingId, booking: pendingDrop.booking, updates: pendingDrop.updates, reason, motExpiryAcknowledged: pendingDrop.motExpiryAcknowledged, authState: dataAccessState });
      setPendingDrop(null);
    } catch (error) {
      setMaintenanceBookings?.(previous);
      setPendingDrop((current) => current ? { ...current, saving: false } : current);
      systemDialogs.showSystemNotification(error?.message || "Could not move this maintenance booking.");
    }
  }, [dataAccessState, maintenanceBookings, pendingDrop, setMaintenanceBookings]);

  return <section className={styles.section} data-maintenance-calendar>
    <div className={styles.header}>
      <div className={styles.heading}><span className={styles.icon}><Wrench size={17} /></span><div>
        <h2 className={styles.title}>Maintenance Calendar</h2>
        <div className={styles.subtitle}>Canonical maintenance requirements, bookings and active workshop activity.</div>
      </div></div>
      <div className={styles.controls}>
        {['week', 'month'].map((calendarView) => <Button key={calendarView} type="button" variant={view === calendarView ? "primary" : "secondary"} onClick={() => onViewChange?.(calendarView)}>{calendarView === 'week' ? 'Week' : 'Month'}</Button>)}
        <Badge className={styles.dateBadge}>{date.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</Badge>
      </div>
    </div>
    <div className={styles.legend} aria-label="Maintenance status colours">
      {Object.entries(MAINTENANCE_CALENDAR_COLOURS).map(([status, tone]) => (
        <span key={status} className={styles.legendItem}>
          <span className={styles.legendSwatch} aria-hidden="true" style={{ background: tone.background, borderColor: tone.border }} />
          {tone.label}
        </span>
      ))}
    </div>
    <DraggableBigCalendar localizer={localizer} events={events} view={view} views={["week", "month"]}
      onView={onViewChange} date={date} onNavigate={onDateChange} startAccessor="start" endAccessor="end"
      allDayAccessor={allDayTrue} allDaySlot selectable={false} resizable={false}
      draggableAccessor={isMaintenanceCalendarEventDraggable} onEventDrop={handleDrop} popup showAllEvents toolbar={false}
      nowIndicator={false} getNow={getCalendarNow} components={{ event: MaintenanceCalendarEvent }}
      onSelectEvent={(event) => {
        if (event?.__collection === "maintenanceJobs") { router.push(`/maintenance-jobs?jobId=${encodeURIComponent(event.__parentId || event.id)}`); return; }
        if (String(event?.recordStatus || "").toLowerCase() === "requested") { openRequestedBooking(event); return; }
        setSelectedEvent(event);
      }}
      eventPropGetter={maintenanceEventPropGetter}
      className={`${styles.calendar} ${view === "month" ? styles.calendarMonth : ""}`}
      dayPropGetter={(calendarDate) => {
        const today = new Date();
        const isToday = calendarDate.toDateString() === today.toDateString();
        return { style: { backgroundColor: isToday ? "rgba(139,94,60,0.12)" : undefined, border: isToday ? "1px solid rgba(139,94,60,0.34)" : undefined } };
      }} />

    {selectedEvent ? <DashboardMaintenanceModal event={selectedEvent} onClose={() => setSelectedEvent(null)} /> : null}
    {bookingDraft ? <MaintenanceBookingForm {...bookingDraft} onClose={() => setBookingDraft(null)} onSaved={() => setBookingDraft(null)} /> : null}
    {pendingDrop ? <Modal open onClose={() => !pendingDrop.saving && setPendingDrop(null)} eyebrow="Maintenance schedule" title="Move maintenance appointment" size="sm" density="compact" footer={<><Button variant="secondary" type="button" size="sm" onClick={() => setPendingDrop(null)} disabled={pendingDrop.saving}>Cancel</Button><Button type="button" size="sm" onClick={confirmDrop} disabled={pendingDrop.saving || (pendingDrop.requiresReason && !pendingDrop.reason.trim()) || (pendingDrop.requiresAcknowledgement && !pendingDrop.motExpiryAcknowledged)} loading={pendingDrop.saving}>Move appointment</Button></>}>
        <div className={styles.dialogBody}><div className={styles.dialogCopy}>You changed the date of <strong>{pendingDrop.title}</strong>.</div>
          <div className={styles.range}><div className={styles.rangeBox}><div className={styles.rangeLabel}>From</div><div className={styles.rangeValue}>{pendingDrop.fromLabel}</div></div><div className={styles.rangeBox}><div className={styles.rangeLabel}>To</div><div className={styles.rangeValue}>{pendingDrop.toLabel}</div></div></div>
          <label className={styles.reason}>Reason {pendingDrop.requiresReason ? "(required outside the legal ISO week)" : "(optional)"}<input value={pendingDrop.reason} onChange={(event) => setPendingDrop((current) => ({ ...current, reason: event.target.value }))} disabled={pendingDrop.saving} /></label>
          {pendingDrop.requiresAcknowledgement ? <label className={styles.acknowledgement}><input type="checkbox" checked={pendingDrop.motExpiryAcknowledged} onChange={(event) => setPendingDrop((current) => ({ ...current, motExpiryAcknowledged: event.target.checked }))} disabled={pendingDrop.saving} /><span>I acknowledge that the MOT will be expired on the appointment date.</span></label> : null}
          <div className={styles.hint}>{pendingDrop.requiresAcknowledgement ? "The appointment can be moved once the expired MOT is acknowledged." : pendingDrop.requiresReason ? "This appointment crosses its legal due week, so an audit reason is required." : "This appointment remains within its legal due week."}</div>
        </div>
    </Modal> : null}
  </section>;
}
