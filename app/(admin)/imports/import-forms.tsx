"use client";

import { startTransition, useActionState, type FormEvent } from "react";
import { districtAction, groupMapAction, importAction, type ImportState } from "./actions";

/**
 * Submits without React's automatic form reset, so the chosen files stay chosen between Preview
 * and Import/Apply. The clicked button's name and value (mode) go along, as in a normal submit.
 */
function keepForm(action: (form: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
    const data = new FormData(event.currentTarget, submitter);
    startTransition(() => action(data));
  };
}

function Result({ state }: { state: ImportState }) {
  if (state.error) return <p className="alert alert-error mt-4">{state.error}</p>;
  if (!state.report) return null;
  return <pre className="mt-4 max-h-[32rem] overflow-auto rounded-md bg-stone-100 p-3 text-xs whitespace-pre-wrap">{state.report}</pre>;
}

export function MeetingImportForm({ sources }: { sources: { name: string; label: string; url: string | null }[] }) {
  const [state, action, pending] = useActionState(importAction, {});
  return (
    <form onSubmit={keepForm(action)} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[12rem_1fr]">
        <div>
          <label className="label" htmlFor="source">Source</label>
          <input id="source" name="source" className="input" list="source-names" defaultValue={sources[0]?.name} required />
          <datalist id="source-names">
            {sources.map((s) => (
              <option key={s.name} value={s.name}>{s.label}</option>
            ))}
          </datalist>
        </div>
        <div>
          <label className="label" htmlFor="url">Feed address (optional)</label>
          <input id="url" name="url" type="url" className="input" placeholder="Leave blank to use the source's saved address" />
        </div>
      </div>
      <div>
        <label className="label" htmlFor="file">…or upload a feed file (.json)</label>
        <input id="file" name="file" type="file" accept=".json,application/json" className="input" />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="archiveMissing" /> Archive this source&apos;s meetings that are gone from the feed
      </label>
      <div className="flex gap-2">
        <button className="btn" name="mode" value="preview" disabled={pending}>{pending ? "Working…" : "Preview"}</button>
        <button className="btn btn-primary" name="mode" value="import" disabled={pending}>Import</button>
      </div>
      <Result state={state} />
    </form>
  );
}

export function DistrictImportForm() {
  const [state, action, pending] = useActionState(districtAction, {});
  return (
    <form onSubmit={keepForm(action)} className="space-y-3">
      <div>
        <label className="label" htmlFor="district-file">District group list (.csv)</label>
        <input id="district-file" name="file" type="file" accept=".csv,text/csv" className="input" />
      </div>
      <button className="btn btn-primary" disabled={pending}>{pending ? "Importing…" : "Import district groups"}</button>
      <Result state={state} />
    </form>
  );
}

export function GroupMapForm({ source }: { source: string }) {
  const [state, action, pending] = useActionState(groupMapAction, {});
  return (
    <form onSubmit={keepForm(action)} className="space-y-3">
      <input type="hidden" name="source" value={source} />
      <div>
        <label className="label" htmlFor="map-file">Mapping CSV: Group ID and WordPress ID (group or meeting)</label>
        <input id="map-file" name="file" type="file" accept=".csv,text/csv" className="input" required />
      </div>
      <div>
        <label className="label" htmlFor="map-feed">Feed copy (.json, optional: only if the feed address can&apos;t be read)</label>
        <input id="map-feed" name="feed" type="file" accept=".json,application/json" className="input" />
      </div>
      <div className="flex gap-2">
        <button className="btn" name="mode" value="preview" disabled={pending}>{pending ? "Working…" : "Preview"}</button>
        <button className="btn btn-primary" name="mode" value="apply" disabled={pending}>Apply</button>
      </div>
      <Result state={state} />
    </form>
  );
}
