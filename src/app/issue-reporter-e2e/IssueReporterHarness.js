"use client";
import { useSearchParams } from "next/navigation";
import NotificationCenter from "../components/NotificationCenter";
import ReleaseUpdateNotice from "../components/ReleaseUpdateNotice";
import { useState } from "react";
import { IssueReporterControl } from "../components/IssueReporter";
const user = { uid: "release-test-user", getIdToken: async () => "test-token" };
const emptyInbox = (_uid, onRows) => { onRows([]); return () => {}; };
export default function IssueReporterHarness() {
  const [count, setCount] = useState(0);
  const search = useSearchParams();
  if (search.get("mode") === "release") return <main><h1>Release notification test page</h1><ReleaseUpdateNotice userKey={user.uid} /><NotificationCenter user={user} subscribe={emptyInbox} /><NotificationCenter user={user} variant="mobile" subscribe={emptyInbox} /></main>;
  return <main style={{ padding: 24 }}><h1>Issue reporter test page</h1><button id="test-save" onClick={() => setCount(count + 1)}>Save booking</button><p>Saved {count} times</p><IssueReporterControl user={user} role="admin" /></main>;
}
