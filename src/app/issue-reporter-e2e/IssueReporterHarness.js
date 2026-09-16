"use client";
import { useState } from "react";
import { IssueReporterControl } from "../components/IssueReporter";
const user = { getIdToken: async () => "test-token" };
export default function IssueReporterHarness() {
  const [count, setCount] = useState(0);
  return <main style={{ padding: 24 }}><h1>Issue reporter test page</h1><button id="test-save" onClick={() => setCount(count + 1)}>Save booking</button><p>Saved {count} times</p><IssueReporterControl user={user} role="admin" /></main>;
}
