"use client";

import { useState } from "react";
export type Annotation = { tags: string[]; notes: string };

export function RecordAnnotation({ id, initial, saved }: { id: string; initial: Annotation | null; saved: (annotation: Annotation) => void }) {
  const [tags, setTags] = useState((initial?.tags ?? []).join(", "));
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <details>
      <summary>{initial?.tags.length ? initial.tags.join(", ") : "Tags and notes"}</summary>
      <form className="ai-form" onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        setMessage("");
        try {
          const response = await fetch(`/api/v1/ledger/${encodeURIComponent(id)}/annotation`, {
            method: "PUT", headers: { "content-type": "application/json" },
            body: JSON.stringify({ tags: tags.split(",").map((tag) => tag.trim()).filter(Boolean), notes }),
          });
          if (!response.ok) throw new Error(response.status === 422 ? "Use up to 12 tags of 32 characters each." : `Save failed (HTTP ${response.status}).`);
          const annotation = await response.json() as Annotation;
          saved(annotation);
          setTags(annotation.tags.join(", "));
          setMessage("Saved");
        } catch (error) {
          setMessage(error instanceof Error ? error.message : "Save failed.");
        } finally {
          setBusy(false);
        }
      }}>
        <label>Tags, separated by commas <input value={tags} onChange={(e) => setTags(e.target.value)} /></label>
        <label>Notes <textarea maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        <button type="submit" disabled={busy}>Save</button>
        <small role="status">{message}</small>
      </form>
    </details>
  );
}
