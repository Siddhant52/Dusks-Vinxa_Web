import type { Notes } from "./types";

// Stub: one POST with action items. Map the payload to Jira/Azure DevOps in the receiving automation.
export async function postActions(slug: string, n: Notes) {
  const url = process.env.WEBHOOK_URL;
  if (!url || !n.actions.length) return;
  try {
    await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ slug, title: n.title, actions: n.actions }),
    });
  } catch (e) {
    console.error("webhook failed:", e);
  }
}