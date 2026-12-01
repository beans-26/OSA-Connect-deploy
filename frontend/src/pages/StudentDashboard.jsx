import React, { useState, useEffect, useRef } from 'react';
import { AlertTriangle, Play, Pause, QrCode, Clock, Info, CheckCircle2, WifiOff } from 'lucide-react';
import { deadlineNotice } from '../lib/ticketStatus';
import usePolling from '../lib/usePolling';
import QrScannerModal from '../components/QrScannerModal';
import SessionReceipt from '../components/SessionReceipt';
import TicketDetails from '../components/TicketDetails';
import StudentGuide from '../components/StudentGuide';
import StudentWalkthrough from '../components/StudentWalkthrough';
import useLeaflet from '../lib/useLeaflet';
import { useStudentShell } from '../components/StudentShell';
import MapGate from '../components/MapGate';
import { IDLE_REFRESH_MS, RUNNING_REFRESH_MS, SAVER_REFRESH_MS } from '../lib/studentNotifications';
import { outsideSiteMessage, GEO_MESSAGES } from '../lib/geo';

// Service site QR codes hold only the site code, e.g. "LIB-01" (same rule as backend/core/site_views.py).
// They are the only codes that start or end the timer (the old OSA action and building codes were retired).
const SITE_CODE_PATTERN = /^[A-Z0-9]{2,10}-[A-Z0-9]{1,6}$/;

// Leaflet geofence map framed like the mobile map card (site, radius, and your position).
// approach: before a session. The circle is shown faded (not active yet) with a dashed line from
// the student to the site; once the timer starts it turns green/red with the geofence.
const GeofenceMap = ({ hub, location, isOutOfBounds, isDarkMode, approach = false }) => {
    const containerRef = useRef(null);
    const mapRef = useRef(null);
    const layersRef = useRef({});
    const fittedRef = useRef(false);
    // The map library loads only when a map is shown (it's behind "Show map" with data saver on)
    const L = useLeaflet();

    useEffect(() => {
        if (!containerRef.current || !L || !hub) return;
        const map = L.map(containerRef.current, { zoomControl: false, attributionControl: false })
            .setView([hub.lat, hub.lng], 18);
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map);
        layersRef.current.circle = L.circle([hub.lat, hub.lng], {
            color: '#10b981', fillColor: '#10b981', fillOpacity: 0.15, radius: hub.radius
        }).addTo(map);
        layersRef.current.hub = L.marker([hub.lat, hub.lng], {
            icon: L.divIcon({
                className: '',
                html: '<div style="width:18px;height:18px;border-radius:9px;background:#1d4ed8;border:3px solid #fff;box-shadow:0 2px 4px rgba(0,0,0,.2)"></div>',
                iconSize: [18, 18]
            })
        }).addTo(map);
        mapRef.current = map;
        fittedRef.current = false;
        return () => {
            map.remove();
            mapRef.current = null;
            layersRef.current = {};
        };
    }, [L, hub?.lat, hub?.lng]);

    useEffect(() => {
        const map = mapRef.current;
        if (!map || !L) return;
        const layers = layersRef.current;
        const color = approach ? '#64748b' : isOutOfBounds ? '#d97706' : '#10b981';
        layers.circle?.setRadius(hub.radius).setStyle(approach
            ? { color, fillColor: color, fillOpacity: 0.06, dashArray: '6 6', weight: 2 }
            : { color, fillColor: color, fillOpacity: 0.15, dashArray: null, weight: 3 });
        if (!location) return;
        const youColor = approach ? '#0ea5e9' : color;
        const icon = L.divIcon({
            className: '',
            html: `<div style="width:16px;height:16px;border-radius:8px;background:${youColor};border:2px solid #fff;box-shadow:0 1.5px 2px rgba(0,0,0,.15)"></div>`,
            iconSize: [16, 16]
        });
        if (layers.you) {
            layers.you.setLatLng([location.lat, location.lng]).setIcon(icon);
        } else {
            layers.you = L.marker([location.lat, location.lng], { icon }).addTo(map);
        }
        if (approach) {
            const path = [[location.lat, location.lng], [hub.lat, hub.lng]];
            if (layers.route) layers.route.setLatLngs(path);
            else layers.route = L.polyline(path, { color: '#0ea5e9', weight: 3, dashArray: '2 8', lineCap: 'round' }).addTo(map);
            // Frame both points once; after that let the student pan freely
            if (!fittedRef.current) {
                // Extra bottom padding keeps both points clear of the legend in the corner
                map.fitBounds(L.latLngBounds(path), { maxZoom: 18, paddingTopLeft: [30, 45], paddingBottomRight: [30, 95] });
                fittedRef.current = true;
            }
        } else if (layers.route) {
            layers.route.remove();
            layers.route = null;
        }
    }, [L, location, isOutOfBounds, hub?.radius, approach]);

    return (
        // isolate: Leaflet's panes use z-index 400+, which otherwise drew the map over the QR scanner (z-70)
        <div className={`relative isolate mt-3 w-full overflow-hidden rounded-[14px] border border-[var(--s-border)] ${approach ? 'h-[280px]' : 'h-[200px]'}`}>
            <div ref={containerRef} className={`h-full w-full ${isDarkMode ? 'brightness-[.8] contrast-[1.1]' : ''}`} />
            <div className="absolute right-3 top-3 z-[500] rounded-full bg-[var(--s-card)] px-3 py-1.5 text-[9px] font-black tracking-[1px] text-[var(--s-text)] shadow">
                {approach ? 'ROUTE TO SITE' : 'LIVE GPS FEED'}
            </div>
            <div className="absolute bottom-2 left-2 z-[500] rounded-lg bg-[var(--s-card)] px-2 py-1.5 shadow">
                <div className="mb-1 flex items-center">
                    <span className="mr-1.5 h-2 w-2 rounded-full bg-[#1e3a8a]" />
                    <span className="text-[10px] font-bold text-[var(--s-text)]">Service site</span>
                </div>
                {location && (
                    <div className="mb-1 flex items-center">
                        <span className={`mr-1.5 h-2 w-2 rounded-full ${approach ? 'bg-[#0ea5e9]' : isOutOfBounds ? 'bg-[#d97706]' : 'bg-[#10b981]'}`} />
                        <span className="text-[10px] font-bold text-[var(--s-text)]">You</span>
                    </div>
                )}
                <p className="mt-0.5 text-[10px] font-semibold text-[var(--s-muted)]">
                    Radius: {Math.round(hub.radius)}m{approach ? ' · starts when you scan' : ''}
                </p>
            </div>
        </div>
    );
};

const COMPLETED_SEEN_KEY = 'osa-completed-notice-seen';
// Tickets whose "What to do now" guide was already shown on this device
const GUIDE_SEEN_KEY = 'osa-ticket-guide-seen';

// A session stop the page couldn't send (no internet): { username, eticketId, endReason, endedAt, lat, lng,
// distance }. Sent as soon as the connection is back, with the time it really ended (e.g. when the student
// left the area), so time away while offline isn't counted. Until then the timer isn't restarted.
const PENDING_STOP_KEY = 'osa-pending-stop';
// Shown when the student tries to end a session with no internet (the time-out has to reach the server)
const OFFLINE_END_MESSAGE = "No internet connection.\n\nTurn on your Wi-Fi or mobile data, then scan your service site's QR code again to end your session.";

const readPendingStop = () => {
    try { return JSON.parse(localStorage.getItem(PENDING_STOP_KEY) || 'null'); } catch { return null; }
};
const savePendingStop = (stop) => {
    try { localStorage.setItem(PENDING_STOP_KEY, JSON.stringify(stop)); } catch { /* private mode: nothing to keep */ }
};
const clearPendingStop = () => {
    try { localStorage.removeItem(PENDING_STOP_KEY); } catch { /* ignore */ }
};
const clockTime = (ms) => new Date(ms).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });

// "Community service remaining" on Home before timing in: the countdown (hh:mm:ss), the hours required
// and the site, and how much is done. Same as mobile/app/student/dashboard.jsx.
const hms = (hours) => {
    const total = Math.max(0, Math.round((hours || 0) * 3600));
    return [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60].map((n) => String(n).padStart(2, '0')).join(':');
};
const hm = (hours) => {
    const mins = Math.max(0, Math.round((hours || 0) * 60));
    return `${Math.floor(mins / 60)}h ${mins % 60}m`;
};
// The 3-day deadline behind the (i) under "Not timed in": shows on hover, and on tap / click (phones)
const DeadlineInfo = ({ ticket }) => {
    const [open, setOpen] = useState(false);
    const ref = useRef(null);
    useEffect(() => {
        if (!open) return undefined;
        const away = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
        document.addEventListener('pointerdown', away);
        return () => document.removeEventListener('pointerdown', away);
    }, [open]);
    const notice = deadlineNotice(ticket);
    if (!notice) return null;
    return (
        <div ref={ref} className="relative" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
            <button
                type="button"
                onClick={() => setOpen((o) => !o)}
                aria-expanded={open}
                aria-label={notice.title}
                className={`flex h-7 w-7 items-center justify-center rounded-full ${notice.overdue ? 'text-[#dc2626]' : 'text-[var(--s-muted)] hover:text-[var(--s-text)]'}`}
            >
                <Info size={17} />
            </button>
            {open && (
                <div role="tooltip" className={`absolute right-0 top-8 z-20 w-64 rounded-xl border p-3 text-left shadow-lg ${notice.overdue ? 'border-[#fca5a5] bg-[#fee2e2]' : 'border-[#fde68a] bg-[#fffbeb]'}`}>
                    <p className={`text-sm font-black ${notice.overdue ? 'text-[#b91c1c]' : 'text-[#92400e]'}`}>{notice.title}</p>
                    <p className={`mt-0.5 text-xs font-semibold leading-5 ${notice.overdue ? 'text-[#991b1b]' : 'text-[#92400e]'}`}>{notice.message}</p>
                </div>
            )}
        </div>
    );
};
const ServiceRemaining = ({ ticket, remainingHours }) => {
    const required = ticket.total_hours_required || 0;
    const done = Math.max(0, required - remainingHours);
    const pct = required ? Math.min(100, Math.round((done / required) * 100)) : 0;
    const site = ticket.assigned_site?.name || ticket.assigned_location;
    return (
        <div className="mb-4 w-full text-left">
            <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-bold text-[var(--s-muted)]">Community service remaining</p>
                <span className="shrink-0 rounded-full bg-[var(--s-accent-soft)] px-2.5 py-1 text-[11px] font-bold text-[var(--s-accent)]">Not timed in</span>
            </div>
            {/* The (i) sits beside the countdown, under the pill, so it adds no height */}
            <div className="mt-1 flex items-start justify-between gap-2">
                <p className="text-[44px] font-bold leading-tight tabular-nums tracking-tight text-[var(--s-text)]">{hms(remainingHours)}</p>
                <DeadlineInfo ticket={ticket} />
            </div>
            <p className="text-[13px] font-medium text-[var(--s-muted)]">of {Math.round(required * 100) / 100} hrs required{site ? ` · ${site}` : ''}</p>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-[var(--s-border)]" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Hours done">
                <div className="h-full rounded-full bg-[var(--s-accent)]" style={{ width: `${pct}%` }} />
            </div>
            <div className="mt-1.5 flex justify-between text-xs font-semibold text-[var(--s-muted)]">
                <span>{hm(done)} done</span>
                <span>{pct}%</span>
            </div>
        </div>
    );
};

const DashboardBody = () => {
    // Theme, and the layout's copy of the records: Home starts from it (it's already there when the student comes
    // back from another tab), so the page shows right away and the download below only refreshes it
    const { isDarkMode, setRecords, dataSaver, records, recordsLoaded, walkthroughAsk } = useStudentShell();
    const [tickets, setTickets] = useState(() => records.tickets);

    const [loading, setLoading] = useState(() => !recordsLoaded);
    const [isScanning, setIsScanning] = useState(false);
    const [showStopScanner, setShowStopScanner] = useState(false);
    // Ending a session needs the server: while the phone is offline the student is told to turn on Wi-Fi or data
    const [isOnline, setIsOnline] = useState(() => navigator.onLine);
    useEffect(() => {
        const update = () => setIsOnline(navigator.onLine);
        window.addEventListener('online', update);
        window.addEventListener('offline', update);
        return () => {
            window.removeEventListener('online', update);
            window.removeEventListener('offline', update);
        };
    }, []);
    const [timerActive, setTimerActive] = useState(false);
    const [startTime, setStartTime] = useState(null);
    const [elapsed, setElapsed] = useState(0);
    const [location, setLocation] = useState(null);
    const [isOutOfBounds, setIsOutOfBounds] = useState(false);
    const [monitoringLocation, setMonitoringLocation] = useState(false);
    const [currentDistance, setCurrentDistance] = useState(0);
    // Seconds the student has been outside the service area (the timer is paused), or null when inside
    const [awaySeconds, setAwaySeconds] = useState(null);
    // Time away this session as the server last reported it (it isn't counted as served): { s, outside, at }
    const [pausedBase, setPausedBase] = useState({ s: 0, outside: false, at: 0 });
    // Time-out receipt shown after a session ends (scanned out or stopped automatically)
    const [receipt, setReceipt] = useState(null);
    // E-ticket opened from the list (its details and service log)
    const [openTicket, setOpenTicket] = useState(null);
    // Tickets whose "hours completed, go to OSA" notice this device already showed (the popup below)
    const [seenCompleted, setSeenCompleted] = useState(() => {
        try { return JSON.parse(localStorage.getItem(COMPLETED_SEEN_KEY) || '[]'); } catch { return []; }
    });
    // Tickets whose "What to do now" guide this device already showed (once per new ticket); guideTicket: open now
    const [seenGuide, setSeenGuide] = useState(() => {
        try { return JSON.parse(localStorage.getItem(GUIDE_SEEN_KEY) || '[]'); } catch { return []; }
    });
    const [guideTicket, setGuideTicket] = useState(null);
    // "How OSAConnect works": shown once per student (saved on the server), before anything else
    const [walkthroughOpen, setWalkthroughOpen] = useState(false);
    // The ticket guide waits until we know whether the walkthrough comes first
    const [walkthroughChecked, setWalkthroughChecked] = useState(false);
    const [guideHold, setGuideHold] = useState(null); // the guide's ticket while its e-ticket is open
    useEffect(() => {
        let gone = false;
        fetch('/api/students/walkthrough/').then((r) => (r.ok ? r.json() : { seen: true }))
            .then((d) => { if (!gone && !d.seen) setWalkthroughOpen(true); }).catch(() => {})
            .finally(() => { if (!gone) setWalkthroughChecked(true); });
        return () => { gone = true; };
    }, []);
    const finishWalkthrough = () => {
        setWalkthroughOpen(false);
        fetch('/api/students/walkthrough/', { method: 'POST' }).catch(() => {});
    };
    // "How OSAConnect works" again, from the header's button (closes any time); only taps made on this page
    const [walkthroughReplay, setWalkthroughReplay] = useState(false);
    const walkthroughAskSeen = useRef(walkthroughAsk);
    useEffect(() => {
        if (walkthroughAsk === walkthroughAskSeen.current) return;
        walkthroughAskSeen.current = walkthroughAsk;
        setWalkthroughReplay(true);
    }, [walkthroughAsk]);
    const watchIdRef = React.useRef(null);

    // Sends a stop saved while offline (PENDING_STOP_KEY). Returns true while it still couldn't be sent.
    const flushingStopRef = useRef(false);
    const flushPendingStop = async () => {
        const pending = readPendingStop();
        if (!pending) return false;
        if (pending.username !== user.username) { clearPendingStop(); return false; }
        if (flushingStopRef.current) return true;
        flushingStopRef.current = true;
        try {
            const response = await fetch('/api/timelogs/log_time/', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    eticket_id: pending.eticketId, action: 'out', end_reason: pending.endReason,
                    // How long ago it ended, not the time: the server counts back from its own clock, so a
                    // phone clock that's off doesn't matter
                    ended_seconds_ago: Math.max(0, Math.round((Date.now() - pending.endedAt) / 1000)),
                    lat: pending.lat, lng: pending.lng, distance_m: pending.distance,
                }),
            });
            if (response.status >= 500) return true; // server trouble: try again later
            const data = await response.json().catch(() => ({}));
            clearPendingStop();
            if (data.receipt) setReceipt(data.receipt);
            return false;
        } catch {
            return true; // still offline
        } finally {
            flushingStopRef.current = false;
        }
    };

    // Starts or stops the timer right after a valid scan (no photo step)
    const submitAction = async (pendingActionData) => {
        // The last session's stop must reach the server first, or scanning in would continue that session
        if (await flushPendingStop()) {
            alert("You're offline. Your last session's time-out hasn't been sent yet. Connect to the internet and try again.");
            return;
        }
        try {
            const response = await fetch('/api/timelogs/log_time/', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    eticket_id: pendingActionData.ticketId,
                    action: pendingActionData.actionType,
                    // The service site's code: the server looks up its location and radius
                    site_code: pendingActionData.siteCode || null,
                    // Where the student is; the server only starts the timer inside the site's radius
                    student_lat: pendingActionData.studentLat ?? null,
                    student_lng: pendingActionData.studentLng ?? null,
                    accuracy_m: pendingActionData.accuracy ?? null
                }),
            });

            if (response.ok) {
                if (pendingActionData.actionType === 'in') {
                    setStartTime(Date.now());
                    setElapsed(0);
                    setTimerActive(true);
                } else {
                    setTimerActive(false);
                    setStartTime(null);
                    setElapsed(0);
                    const data = await response.json().catch(() => ({}));
                    if (data.receipt) setReceipt(data.receipt);
                    else alert("TIMER STOPPED");
                }
                fetchStudentData();
            } else {
                let errorMsg = "Server error. Check if the backend is running.";
                try {
                    const errorData = await response.json();
                    if (errorData.error) errorMsg = errorData.error;
                } catch {}
                alert(errorMsg);
            }
        } catch {
            alert(pendingActionData.actionType === 'out'
                ? OFFLINE_END_MESSAGE
                : "Can't reach the server. Turn on your Wi-Fi or mobile data and try again.");
        }
    };


    const user = JSON.parse(localStorage.getItem('user') || '{}');
    // Same-day e-tickets share one timer: their lead (the others have combined_into) carries the combined hours
    const activeTicket = tickets.find(t => t.status === 'Ongoing') || tickets.find(t => t.status === 'Active' && !t.combined_into) || tickets.find(t => t.status === 'Active');
    // Stored hours (before the open session); the live elapsed time is subtracted below
    const displayHours = activeTicket ? (activeTicket.combined_base_remaining_hours ?? activeTicket.base_remaining_hours ?? activeTicket.remaining_hours) : 0;
    // Same as the mobile app: a session can't be ended in its first 20 seconds.
    // Re-rendered every second by the countdown's elapsed tick.
    const END_COOLDOWN_S = 20;
    const endCooldown = timerActive && startTime
        ? Math.max(0, END_COOLDOWN_S - Math.floor((Date.now() - startTime) / 1000))
        : 0;

    // Every 5 s while the tab is visible (the session state from the other device, the timer's base)
    // Every 5 s while a session runs (the server may stop it); otherwise every 30 s, or every 3 min with
    // data saver on (coming back to the tab always refreshes right away)
    usePolling(() => fetchStudentData(), timerActive ? RUNNING_REFRESH_MS : (dataSaver ? SAVER_REFRESH_MS : IDLE_REFRESH_MS), [user.username]);

    // Back online: record a stop saved while offline right away (fetchStudentData sends it first)
    useEffect(() => {
        const onOnline = () => fetchStudentData();
        window.addEventListener('online', onOnline);
        return () => window.removeEventListener('online', onOnline);
    }, [user.username]);

    // Live countdown timer logic
    useEffect(() => {
        let interval;
        // Paused while the student is outside the service area: the shown time stays where it was
        if (timerActive && startTime && !isOutOfBounds) {
            const tick = () => {
                const secondsSinceStart = Math.floor((Date.now() - startTime) / 1000);
                setElapsed(secondsSinceStart);

                // Auto-stop when hours reach zero
                const currentRemaining = displayHours - (secondsSinceStart / 3600);
                if (currentRemaining <= 0) {
                    autoStopTimer("Service obligation completed! The system has automatically recorded your completion.", 'completed');
                }
            };
            // Right away too: waiting for the first tick showed the full balance for a moment after loading
            tick();
            interval = setInterval(tick, 1000);
        }
        return () => clearInterval(interval);
    }, [timerActive, startTime, displayHours, isOutOfBounds]);

    // Before a session: show where the student is relative to their site (no geofence yet)
    const approachWatchRef = useRef(null);
    // Latest GPS fix from either watcher: reused when scanning to start (no wait for a new fix),
    // and read by the auto-stop and event logging without re-running effects
    const lastFixRef = useRef({ lat: null, lng: null, accuracy: null, at: 0, distance: null });
    useEffect(() => {
        const hasSite = activeTicket?.lat != null && activeTicket?.lng != null;
        if (timerActive || !hasSite || !navigator.geolocation) return;
        approachWatchRef.current = navigator.geolocation.watchPosition(
            ({ coords }) => {
                setLocation({ lat: coords.latitude, lng: coords.longitude });
                lastFixRef.current = { lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy, at: Date.now(), distance: null };
            },
            () => {}, // Permission is asked again (with an explanation) when they scan
            { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 }
        );
        return () => {
            navigator.geolocation.clearWatch(approachWatchRef.current);
            approachWatchRef.current = null;
        };
    }, [timerActive, activeTicket?.id, activeTicket?.lat, activeTicket?.lng]);

    // Sends the student's position to the server (every 15 s while the page is open, and right away on
    // return). The server pauses the timer while the student is outside the site, and ends the session
    // after 30 minutes away or when location is off; then the receipt shows here. Browsers pause the page in the background, so nothing is sent then.
    const lastPingRef = useRef(0);
    const sendLocationPing = async (body, force = false) => {
        if (!activeTicket || (!force && Date.now() - lastPingRef.current < 14000)) return;
        lastPingRef.current = Date.now();
        try {
            const response = await fetch('/api/timelogs/location_ping/', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ eticket_id: activeTicket.id, ...body }),
            });
            const data = await response.json().catch(() => ({}));
            if (data.state === 'stopped' || data.state === 'none') {
                setTimerActive(false);
                setStartTime(null);
                setElapsed(0);
                setAwaySeconds(null);
                if (data.state === 'stopped' && data.receipt) setReceipt(data.receipt);
                fetchStudentData();
            }
        } catch {
            // Offline: the next ping tries again
        }
    };

    // Back on the page during a session: check the location right away
    useEffect(() => {
        if (!timerActive) return;
        const onVisible = () => {
            if (document.visibilityState !== 'visible' || !navigator.geolocation) return;
            navigator.geolocation.getCurrentPosition(
                ({ coords }) => sendLocationPing({ lat: coords.latitude, lng: coords.longitude, accuracy_m: coords.accuracy }, true),
                (err) => {
                    // Location turned off while away: only the time up to the last confirmed location counts
                    if (err.code === 1 || err.code === 2) sendLocationPing({ location_off: true }, true);
                },
                { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
            );
        };
        document.addEventListener('visibilitychange', onVisible);
        return () => document.removeEventListener('visibilitychange', onVisible);
    }, [timerActive, activeTicket?.id]);

    const logSessionEvent = (type, extra = {}) => {
        if (!activeTicket) return;
        const { lat, lng, distance } = lastFixRef.current;
        fetch('/api/timelogs/log_event/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ eticket_id: activeTicket.id, type, lat, lng, distance_m: distance, ...extra }),
        }).catch(() => {});
    };

    // Location Monitoring Effect (Leaflet watchPosition)
    useEffect(() => {
        if (timerActive && activeTicket && activeTicket.lat && activeTicket.lng) {
            setMonitoringLocation(true);

            const options = {
                enableHighAccuracy: true,
                timeout: 10000,
                maximumAge: 0
            };

            watchIdRef.current = navigator.geolocation.watchPosition(
                (position) => {
                    const { latitude, longitude, accuracy } = position.coords;
                    setLocation({ lat: latitude, lng: longitude });

                    const dist = calculateDistance(
                        latitude,
                        longitude,
                        activeTicket.lat,
                        activeTicket.lng
                    );
                    setCurrentDistance(dist);
                    lastFixRef.current = { lat: latitude, lng: longitude, accuracy, at: Date.now(), distance: Math.round(dist) };
                    sendLocationPing({ lat: latitude, lng: longitude, accuracy_m: accuracy });

                    // Site radius plus a GPS accuracy buffer. Only sets the flag: the countdown effect
                    // below does the counting, so repeated GPS fixes can't restart it.
                    const accuracyBuffer = accuracy * 0.7;
                    const effectiveRadius = (activeTicket.radius || 15) + accuracyBuffer;
                    setIsOutOfBounds(dist > effectiveRadius);
                },
                (err) => {
                    console.error("Location tracking error:", err);
                    // Automatically stop timer if location is disabled or permission is revoked
                    if (err.code === 1 || err.code === 2) {
                        logSessionEvent('location_off');
                        autoStopTimer("Security Alert: Location services must remain ON. Your session has been stopped.", 'location_off');
                    }
                },
                options
            );
        } else {
            if (watchIdRef.current !== null) {
                navigator.geolocation.clearWatch(watchIdRef.current);
                watchIdRef.current = null;
            }
            setMonitoringLocation(false);
            setIsOutOfBounds(false);
        }

        return () => {
            if (watchIdRef.current !== null) {
                navigator.geolocation.clearWatch(watchIdRef.current);
            }
        };
        // Keyed on the ticket's fields so the 5s poll (new objects each time) doesn't restart GPS tracking
    }, [timerActive, activeTicket?.id, activeTicket?.lat, activeTicket?.lng, activeTicket?.radius]);

    // Out of the area: the timer pauses (the server doesn't count the time outside) and resumes when the
    // student is back, so being sent on an errand doesn't end the session. The server ends it after
    // PAUSE_LIMIT_MIN minutes away. Leaving and coming back are sent right away, so the server's record
    // matches what the student sees.
    const PAUSE_LIMIT_TEXT = '30 minutes'; // PAUSE_LIMIT_S in backend/core/views.py
    const wasOutRef = useRef(false);
    const leftAtRef = useRef(null); // when the student last left the area
    useEffect(() => {
        if (!timerActive) {
            wasOutRef.current = false;
            setAwaySeconds(null);
            return;
        }
        const { lat, lng, accuracy } = lastFixRef.current;
        if (!isOutOfBounds) {
            if (wasOutRef.current) {
                wasOutRef.current = false;
                setAwaySeconds(null);
                // Back inside: tell the server now, then take the timer from it (the time away left out)
                if (lat != null) sendLocationPing({ lat, lng, accuracy_m: accuracy }, true).then(() => fetchStudentData());
            }
            return;
        }
        wasOutRef.current = true;
        const leftAt = Date.now();
        leftAtRef.current = leftAt;
        if (lat != null) sendLocationPing({ lat, lng, accuracy_m: accuracy }, true);
        setAwaySeconds(0);
        const timer = setInterval(() => setAwaySeconds(Math.floor((Date.now() - leftAt) / 1000)), 1000);
        return () => clearInterval(timer);
    }, [isOutOfBounds, timerActive]);

    const calculateDistance = (lat1, lon1, lat2, lon2) => {
        const R = 6371e3; // Earth radius in meters
        const φ1 = lat1 * Math.PI / 180;
        const φ2 = lat2 * Math.PI / 180;
        const Δφ = (lat2 - lat1) * Math.PI / 180;
        const Δλ = (lon2 - lon1) * Math.PI / 180;

        const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
            Math.cos(φ1) * Math.cos(φ2) *
            Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

        return R * c; // Distance in meters
    };

    // Ends the session for the student (left the area, location off, hours done) and shows the receipt.
    // The ref stops the countdown, GPS errors and the completion check from sending it twice.
    const autoStoppingRef = useRef(false);
    const autoStopTimer = async (reason, endReason) => {
        if (!timerActive || !activeTicket || autoStoppingRef.current) return;
        autoStoppingRef.current = true;
        try {
            const { lat, lng, distance } = lastFixRef.current;
            const response = await fetch('/api/timelogs/log_time/', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ eticket_id: activeTicket.id, action: 'out', end_reason: endReason, lat, lng, distance_m: distance }),
            });
            const data = await response.json().catch(() => ({}));
            setTimerActive(false);
            setStartTime(null);
            setElapsed(0);
            setAwaySeconds(null);
            fetchStudentData();
            if (data.receipt) setReceipt(data.receipt);
            else alert(reason);
        } catch {
            // No internet: the server still thinks the session is running. Save the stop with the moment it
            // really ended (when the student left the area, lost location, or finished) and send it once
            // the connection is back, so the time in between isn't counted.
            const endedAt = endReason === 'left_area' && leftAtRef.current ? leftAtRef.current
                : endReason === 'location_off' && lastFixRef.current.at ? lastFixRef.current.at
                    : Date.now();
            const { lat, lng, distance } = lastFixRef.current;
            savePendingStop({ username: user.username, eticketId: activeTicket.id, endReason, endedAt, lat, lng, distance });
            setTimerActive(false);
            setStartTime(null);
            setElapsed(0);
            setAwaySeconds(null);
            alert(`${reason}\n\nYou're offline, so your session was stopped at ${clockTime(endedAt)}. It will be recorded as soon as you're connected again; the time after that isn't counted.`);
        } finally {
            autoStoppingRef.current = false;
        }
    };

    // The service timer from the tickets: running when the server has an open session (and no stop saved
    // offline is still waiting to be sent)
    const applyTimer = (studentTickets) => {
        const openTickets = studentTickets.filter(t => t.status === 'Ongoing' || t.status === 'Active');
        if (openTickets.length > 0) {
            const ongoingTicket = openTickets.find(t => t.status === 'Ongoing') || openTickets[0];

            // Still offline-stopped (the saved stop hasn't reached the server): keep the timer stopped
            if (ongoingTicket.active_time_in && readPendingStop()?.eticketId !== ongoingTicket.id) {
                // Same as the mobile app: time served so far by the server's own clock (balance before
                // this session minus the live balance), anchored to this device's clock. Parsing the
                // stored time_in breaks when the server and the student are in different time zones.
                const base = ongoingTicket.base_remaining_hours ?? ongoingTicket.remaining_hours ?? 0;
                const live = ongoingTicket.remaining_hours ?? base;
                const servedMs = Math.max(0, (base - live) * 3600 * 1000);
                setStartTime(Date.now() - servedMs);
                setTimerActive(true);
                setPausedBase({ s: ongoingTicket.active_paused_seconds || 0, outside: !!ongoingTicket.active_outside, at: Date.now() });
            } else {
                setTimerActive(false);
                setStartTime(null);
                setElapsed(0);
                setPausedBase({ s: 0, outside: false, at: 0 });
            }
        } else {
            setTimerActive(false);
            setStartTime(null);
            setElapsed(0);
        }
    };
    // Coming back to Home: the timer from the layout's tickets straight away, before the refresh arrives
    useEffect(() => {
        if (recordsLoaded) applyTimer(records.tickets);
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    const fetchStudentData = async () => {
        if (!user.username) return;
        // A stop saved while offline goes first, so the server's open session isn't shown as running again
        await flushPendingStop();
        try {
            // Both at once (they used to load one after the other, followed by every student's
            // time logs and photos, which this page never used and which took the longest)
            const [allViolations, allTickets] = await Promise.all([
                // Only this student's records (the API used to send everyone's on every 5 s poll)
                fetch(`/api/violations/?student_id=${encodeURIComponent(user.username)}`).then((r) => r.json()),
                fetch(`/api/etickets/?student_id=${encodeURIComponent(user.username)}&t=${Date.now()}`).then((r) => r.json()).catch(() => []),
            ]);

            const studentViolations = allViolations.filter(v =>
                v.student_details?.student_id === user.username
            );

            // All of the student's tickets are listed (like mobile); only open ones can be timed
            const studentTickets = allTickets.filter(t =>
                t.violation_details?.student_details?.student_id === user.username
            );
            setTickets(studentTickets);
            setRecords({ violations: studentViolations, tickets: studentTickets });

            applyTimer(studentTickets);
        } catch (error) {
            console.error('Error fetching student data:', error);
        } finally {
            setLoading(false);
        }
    };

    // Time in: only a registered service site's QR (Admin > Settings > Service Sites), e.g. "LIB-01"
    const processCode = async (codeToProcess) => {
        const siteCode = (codeToProcess || "").trim().toUpperCase();

        if (!activeTicket) {
            alert("No active Service Obligations. Please wait for the Admin to assign your fresh violation.");
            return;
        }
        if (!SITE_CODE_PATTERN.test(siteCode)) {
            alert("Invalid QR code. Scan the QR code posted at your service site.");
            return;
        }
        try {
            // Time-in needs the student's position: the server checks they're inside the site's radius
            if (!navigator.geolocation) {
                alert("SECURITY BLOCK: Geocation is not supported by this browser.");
                return;
            }

            let position = null;
            try {
                // A fix from the last 10 s is used as is; only otherwise wait for GPS
                const fix = lastFixRef.current;
                position = fix.at && Date.now() - fix.at < 10000
                    ? { coords: { latitude: fix.lat, longitude: fix.lng, accuracy: fix.accuracy } }
                    : await new Promise((resolve, reject) => {
                        navigator.geolocation.getCurrentPosition(resolve, reject, {
                            enableHighAccuracy: true,
                            timeout: 8000,
                            maximumAge: 10000
                        });
                    });
            } catch (locErr) {
                if (locErr.code === 1) {
                    alert("ACCESS DENIED: You must enable Location Services to start your service timer.");
                } else if (locErr.code === 3) {
                    alert("GPS TIMEOUT: Please move to an area with better signal and try again.");
                } else {
                    alert("LOCATION ERROR: Unable to verify your position. Please ensure GPS is ON.");
                }
                return;
            }

            // Outside the site: say so right away (the server checks this too)
            const assigned = activeTicket.assigned_site;
            const site = assigned?.site_code === siteCode && activeTicket.lat != null
                ? { latitude: activeTicket.lat, longitude: activeTicket.lng, radius: activeTicket.radius || 50 }
                : null;
            const outside = site && outsideSiteMessage(position.coords, site, assigned?.name);
            if (outside) {
                alert(outside);
                return;
            }

            await submitAction({
                ticketId: activeTicket.id,
                actionType: 'in',
                siteCode,
                studentLat: position.coords.latitude,
                studentLng: position.coords.longitude,
                accuracy: position.coords.accuracy
            });
        } catch (err) {
            console.error(err);
            if (err.code === 1) alert(GEO_MESSAGES.permission);
            else if (err.code === 3) alert("GPS TIMEOUT: Move closer to a window for a better signal.");
            else alert("Error: " + (err.message || "Unknown Failure"));
        }
    };

    const processStopCode = async (codeToProcess) => {
        const payloadCode = (codeToProcess || "").trim().toUpperCase();
        if (!activeTicket) {
            alert("No active Service Obligations to process.");
            return;
        }

        // The service site's QR ends the session (the server checks it's the site where it started)
        if (!SITE_CODE_PATTERN.test(payloadCode)) {
            alert(`INVALID CODE: ${payloadCode}. Scan your service site's QR code.`);
            return;
        }

        if (!navigator.onLine) {
            alert(OFFLINE_END_MESSAGE);
            return;
        }
        try {
            await submitAction({
                ticketId: activeTicket.id,
                actionType: 'out',
                siteCode: payloadCode
            });
        } catch {
            alert("Network failure processing action code.");
        }
    };

    // Total time away this session (not counted as served): the server's figure, plus the current trip while
    // the student is outside (the server's figure already includes it once it has heard about the trip)
    const awayTotal = !timerActive ? 0 : pausedBase.s + (!isOutOfBounds ? 0
        : pausedBase.outside ? Math.max(0, Math.floor((Date.now() - pausedBase.at) / 1000)) : (awaySeconds || 0));
    const clockAway = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    const wordsAway = (sec) => (sec >= 60 ? `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, '0')}s` : `${sec}s`);

    const formatRemainingTime = () => {
        if (!activeTicket) return '00:00:00';
        const currentRemainingHours = Math.max(0, displayHours - (elapsed / 3600));
        const hours = Math.floor(currentRemainingHours);
        const minutes = Math.floor((currentRemainingHours - hours) * 60);
        const seconds = Math.floor(((currentRemainingHours - hours) * 60 - minutes) * 60);
        return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    };

    const displayName = user.name?.split(' ')[0] || user.username || 'User';
    const hub = activeTicket?.lat != null && activeTicket?.lng != null
        ? { lat: activeTicket.lat, lng: activeTicket.lng, radius: activeTicket.radius || 15 }
        : null;

    // Hours served but not cleared yet: the student brings the signed ISO form and reflection paper to OSA
    const clearanceTicket = tickets.find((t) => t.status === 'Completed');
    // Hours served: the student still has to bring the signed ISO form to OSA to be cleared.
    // Shown after the time-out receipt, once per ticket.
    const completedTicket = !receipt && tickets.find((t) => t.status === 'Completed' && !seenCompleted.includes(t.id));
    const dismissCompleted = () => {
        const next = [...seenCompleted, completedTicket.id];
        setSeenCompleted(next);
        try { localStorage.setItem(COMPLETED_SEEN_KEY, JSON.stringify(next)); } catch { /* shown again next time */ }
    };

    // The step-by-step guide: on its own the first time a new open ticket appears (not over another pop-up),
    // and any time from "How to serve your hours"
    // (not while the header's "How to serve your hours" is open, so the two never stack)
    const newGuideTicket = walkthroughChecked && !walkthroughOpen && !walkthroughReplay && !receipt && !completedTicket && !openTicket && tickets.find((t) => (t.status === 'Active' || t.status === 'Ongoing') && !seenGuide.includes(t.id));
    const shownGuide = guideTicket || newGuideTicket;
    const closeGuide = () => {
        // One "Got it" covers every open ticket the student has now, so two new tickets don't show it twice in a row
        const open = tickets.filter((t) => t.status === 'Active' || t.status === 'Ongoing').map((t) => t.id);
        const unseen = [...new Set([shownGuide?.id, ...open])].filter((id) => id && !seenGuide.includes(id));
        if (unseen.length) {
            const next = [...seenGuide, ...unseen];
            setSeenGuide(next);
            try { localStorage.setItem(GUIDE_SEEN_KEY, JSON.stringify(next)); } catch { /* shown again next time */ }
        }
        setGuideTicket(null);
    };


    return (
        <>
            {/* QR Scanner (start) */}
            {isScanning && (
                <QrScannerModal
                    title="Scan the Hub QR Code"
                    subtitle="Scan the QR code posted at your service site"
                    onClose={() => setIsScanning(false)}
                    onResult={(text) => { setIsScanning(false); processCode(text); }}
                />
            )}

            <SessionReceipt receipt={receipt} onClose={() => setReceipt(null)} />

            {completedTicket && (
                <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-5 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="completed-title">
                    <div className="w-full max-w-sm rounded-3xl bg-[var(--s-card)] p-6 text-center shadow-2xl">
                        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-[#dcfce7]">
                            <CheckCircle2 size={30} className="text-[#10b981]" />
                        </div>
                        <h2 id="completed-title" className="text-lg font-black text-[var(--s-text)]">Service hours completed!</h2>
                        <p className="mt-2 text-sm font-medium leading-5 text-[var(--s-muted)]">
                            You've finished the community service for <span className="font-bold text-[var(--s-text)]">{completedTicket.violation_details?.violation_type || 'your violation'}</span>.
                            Please proceed to the <span className="font-bold text-[var(--s-text)]">OSA office</span> with your signed ISO form and reflection paper to verify and properly clear your violation.
                        </p>
                        <button onClick={dismissCompleted} className="mt-5 w-full rounded-[14px] bg-[var(--s-primary)] p-3.5 text-sm font-bold text-white">
                            OK, I'll go to the OSA office
                        </button>
                    </div>
                </div>
            )}
            <TicketDetails ticket={openTicket} onClose={() => setOpenTicket(null)} />
            <StudentWalkthrough open={walkthroughOpen} firstTime onFinish={finishWalkthrough} />
            <StudentWalkthrough open={walkthroughReplay && !walkthroughOpen} onClose={() => setWalkthroughReplay(false)} />
            {/* "Open my e-ticket": the guide waits (guideHold) behind the e-ticket and comes back on the same step */}
            <StudentGuide ticket={shownGuide || guideHold} paused={!!openTicket && !!guideHold} onClose={() => { closeGuide(); setGuideHold(null); }} onOpenTicket={(t) => { setGuideHold(shownGuide); setOpenTicket(t); }} />

            {/* QR Scanner (end) */}
            {showStopScanner && (
                <QrScannerModal
                    title="Scan to End Service"
                    subtitle="Scan your service site's QR code"
                    accent="#ef4444"
                    onClose={() => setShowStopScanner(false)}
                    onResult={(text) => { setShowStopScanner(false); processStopCode(text); }}
                />
            )}

            <main className="mx-auto w-full max-w-xl px-4 pb-10 pt-4">
                {/* Hours done, not cleared yet: what to bring to OSA (stays until OSA approves) */}
                {clearanceTicket && (
                    <div className="mb-4 flex gap-3 rounded-[16px] border border-[#a7f3d0] bg-[#ecfdf5] p-4">
                        <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-[#059669]" />
                        <div>
                            <p className="text-sm font-black text-[#065f46]">Go to the OSA office to be cleared</p>
                            <p className="mt-0.5 text-xs font-semibold leading-5 text-[#047857]">
                                Your hours for {clearanceTicket.violation_details?.violation_type || 'your violation'} are complete. Bring your signed ISO form and your reflection paper to the OSA office. Your violation is cleared once OSA approves them.
                            </p>
                        </div>
                    </div>
                )}

                {/* Service card while there's community service to do; otherwise just a hello */}
                {timerActive || activeTicket ? (
                    <section className="mx-2 mb-4 mt-3">
                        {timerActive ? (
                            <>
                                {/* Outside the area the whole card turns one calm amber "paused" state: the title says so and
                                    the clock greys out (it isn't counting), with a single notice below */}
                                <div className="mb-3 flex items-center">
                                    {isOutOfBounds
                                        ? <Pause size={16} className="text-[#d97706]" />
                                        : <Play size={16} className="text-[var(--s-success)]" />}
                                    <span className={`ml-2 text-xs font-black uppercase tracking-[2px] ${isOutOfBounds ? 'text-[#d97706]' : 'text-[var(--s-success)]'}`}>
                                        {isOutOfBounds ? 'Timer paused' : 'Live Community Service'}
                                    </span>
                                </div>
                                <div className={`my-2 text-[52px] font-bold leading-tight tabular-nums ${isOutOfBounds ? 'text-[var(--s-muted)]' : 'text-[var(--s-text)]'}`}>
                                    {formatRemainingTime()}
                                </div>

                                {/* Location status; outside the area it's the one "go back" notice */}
                                {isOutOfBounds && monitoringLocation && location ? (
                                    <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-[#fde68a] bg-[#fffbeb] p-3 dark:border-amber-500/30 dark:bg-amber-500/10">
                                        <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[#d97706]" />
                                        <div className="min-w-0">
                                            <p className="text-[13px] font-bold text-[#92400e] dark:text-amber-200">
                                                You're {Math.round(currentDistance)} m from the site. Go back to continue.
                                            </p>
                                            <p className="mt-0.5 text-xs font-semibold text-[#b45309] dark:text-amber-300/80">
                                                Away {clockAway(awaySeconds || 0)} now{awayTotal > (awaySeconds || 0) ? ` · ${clockAway(awayTotal)} this session` : ''} · the session ends after {PAUSE_LIMIT_TEXT} away
                                            </p>
                                        </div>
                                    </div>
                                ) : (
                                    <div className="mt-3 rounded-xl border border-[var(--s-border)] bg-[var(--s-bg)] p-3">
                                        <div className="flex items-center gap-2">
                                            <span className="h-2 w-2 rounded-full bg-[var(--s-success)]" />
                                            <span className="text-[13px] font-bold text-[var(--s-muted)]">
                                                {!monitoringLocation || !location
                                                    ? 'Fetching location...'
                                                    : `Within service area — ${Math.round(currentDistance)}m from hub`}
                                            </span>
                                        </div>
                                        {/* After a trip outside: how much time away this session so far (not counted) */}
                                        {awayTotal > 0 && (
                                            <p className="mt-1 pl-4 text-xs font-semibold text-[var(--s-muted)]">
                                                Time away this session: {wordsAway(awayTotal)} (not counted)
                                            </p>
                                        )}
                                    </div>
                                )}

                                {/* Unmounted while a scanner is open: iPhone Safari drew the map over the camera */}
                                {hub && !isScanning && !showStopScanner && (
                                    <MapGate><GeofenceMap hub={hub} location={location} isOutOfBounds={isOutOfBounds} isDarkMode={isDarkMode} /></MapGate>
                                )}

                                {endCooldown > 0 && (
                                    <div className="mt-4 flex items-center justify-center gap-1.5 rounded-xl border border-[#fde68a] bg-[#fffbeb] p-2.5 text-xs font-bold text-[#b45309]">
                                        <Clock size={13} className="text-[#f59e0b]" />
                                        Please wait {endCooldown}s before ending session
                                    </div>
                                )}
                                {/* Greyed out while the student is outside the site's area: the time-out QR is at the
                                    site, and it turns red again as soon as they're back inside */}
                                {!isOnline && (
                                    <div className="mt-4 flex items-start gap-3 rounded-[18px] border border-[#fde68a] bg-[#fffbeb] px-4 py-3">
                                        <WifiOff size={20} className="mt-0.5 shrink-0 text-[#b45309]" />
                                        <div>
                                            <p className="text-[13px] font-black text-[#92400e]">No internet connection</p>
                                            <p className="mt-0.5 text-xs font-semibold text-[#b45309]">Turn on your Wi-Fi or mobile data to end your session.</p>
                                        </div>
                                    </div>
                                )}
                                <button
                                    onClick={() => (navigator.onLine ? setShowStopScanner(true) : alert(OFFLINE_END_MESSAGE))}
                                    disabled={endCooldown > 0 || isOutOfBounds}
                                    title={isOutOfBounds ? 'Go back inside the service area to end your session' : undefined}
                                    className={`mt-4 w-full rounded-2xl p-4 text-sm font-bold uppercase tracking-[1px] text-white transition-all ${isOutOfBounds
                                        ? 'cursor-not-allowed bg-slate-400 dark:bg-slate-600'
                                        : 'cursor-pointer bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-700 hover:to-red-700 disabled:opacity-50 shadow-lg shadow-rose-500/20 active:scale-[0.98]'}`}
                                >
                                    {isOutOfBounds ? 'Go back to the site to end' : endCooldown > 0 ? `Scan to End Service (${endCooldown}s)` : 'Scan to End Service'}
                                </button>
                            </>
                        ) : (
                            <div className="flex flex-col items-center text-center">
                                {/* 1. What's left to serve */}
                                {activeTicket && <ServiceRemaining ticket={activeTicket} remainingHours={displayHours} />}

                                {/* The map, where to go and the scan button, together in a box */}
                                <div className="s-card flex w-full flex-col items-center rounded-[22px] p-4">
                                {activeTicket ? (
                                    <>
                                        {/* 2. The map to the site */}
                                        {hub && (
                                            <div className="mb-3 w-full text-left [&>button]:mt-0">
                                                {!isScanning && !showStopScanner && (
                                                    <MapGate><GeofenceMap hub={hub} location={location} isOutOfBounds={false} isDarkMode={isDarkMode} approach /></MapGate>
                                                )}
                                            </div>
                                        )}

                                        {/* 3. Where to go */}
                                        <p className="mb-3 max-w-md text-xs sm:text-sm font-medium leading-relaxed text-[var(--s-muted)]">
                                            Go to <span className="font-bold text-[var(--s-primary)]">{activeTicket.assigned_site?.name || activeTicket.assigned_location || 'your service site'}</span> and scan the QR code to start your timer.
                                        </p>
                                    </>
                                ) : null}

                                {/* 4. Time in */}
                                <button 
                                    onClick={() => setIsScanning(true)} 
                                    className="inline-flex items-center justify-center gap-2.5 rounded-2xl bg-gradient-to-r from-[#0f1a4a] to-[#1e3a8a] hover:from-[#0b1338] hover:to-[#162a6e] px-8 py-3.5 text-sm font-bold text-white shadow-lg shadow-[#0f1a4a]/25 hover:shadow-[#0f1a4a]/35 hover:scale-[1.02] active:scale-[0.98] transition-all tracking-wide cursor-pointer"
                                >
                                    <QrCode size={18} strokeWidth={2.2} />
                                    <span>Scan QR Code to Time-In</span>
                                </button>
                                </div>
                            </div>
                        )}
                    </section>
                ) : !loading && (
                    <section className="s-card mb-4 flex items-center gap-3 rounded-[24px] p-4 sm:p-5">
                        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#dcfce7] text-[#059669] dark:bg-emerald-500/15 dark:text-emerald-300">
                            <CheckCircle2 size={22} />
                        </span>
                        <div className="min-w-0">
                            <p className="text-base font-black text-[var(--s-text)]">Hello, {displayName}!</p>
                            <p className="mt-0.5 text-sm font-medium text-[var(--s-muted)]">You currently don&apos;t have any community service to render.</p>
                        </div>
                    </section>
                )}

            </main>
        </>
    );
};

// Home (inside the student layout, components/StudentShell.jsx)
export default DashboardBody;
