import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { aiApi } from '../lib/endpoints.js';
import { useResource } from '../lib/useResource.js';
import { resetAiStatusCache } from '../lib/ai.js';
import { useToast } from './Toast.jsx';
import SearchBox from './SearchBox.jsx';
import AiResult from './AiResult.jsx';
import { Button, Field, TextField } from './ui.jsx';

function Library({ place, provider, onChange }) {
  const { data, error, reload } = useResource((signal) => aiApi.documents(signal), []);
  const [pdf, setPdf] = useState(false);
  const [busy, setBusy] = useState(false);
  const [run, setRun] = useState(null);
  const [radius, setRadius] = useState(10);
  const [matches, setMatches] = useState(null);
  const toast = useToast();
  const documents = data?.filter((doc) => doc.neighborhoodId === place.id) ?? [];
  const pending = documents.some((doc) => doc.status === 'pending');
  useEffect(() => {
    if (!pending || error) return undefined;
    const timer = setTimeout(reload, 1500);
    return () => clearTimeout(timer);
  }, [pending, data, error, reload]);

  async function perform(action) {
    setBusy(true);
    try { await action(); }
    catch (e) { toast.error(e.message); }
    finally { setBusy(false); }
  }

  function add(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    perform(async () => {
      const { file, ...metadata } = values;
      const body = { ...metadata, synthetic: values.synthetic === 'on', neighborhoodId: place.id,
        publishedAt: new Date(values.publishedAt).toISOString() };
      if (pdf) {
        const upload = new FormData();
        for (const [key, value] of Object.entries(body)) upload.append(key, value);
        upload.append('file', file);
        await aiApi.addPdf(upload);
      } else await aiApi.addDocument(body);
      setPdf(false);
      form.reset();
      reload();
    });
  }

  function ask(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setRun(null);
    perform(async () => {
      const answer = await aiApi.analyze({ agent: 'research', neighborhoodIds: [place.id],
        question: fields.get('question'), documents: { useProvider: fields.has('provider') } });
      setRun(answer);
      resetAiStatusCache();
      onChange();
    });
  }

  return (
    <div className="mt-5 grid gap-6 lg:grid-cols-2">
      <div className="min-w-0 space-y-4">
        <h3 className="text-xl">{place.name}, {place.city}</h3>
        <details className="rounded-md border border-line p-4">
          <summary className="cursor-pointer font-medium">Add a document</summary>
          <form onSubmit={add} className="mt-4 space-y-3">
            <TextField name="title" label="Document title" maxLength={120} required />
            <TextField name="source" label="Source or publisher" maxLength={160} required />
            <TextField name="license" label="License or permission" maxLength={100} required />
            <TextField name="publishedAt" label="Publication date" type="date" required />
            <label className="block text-sm"><input type="checkbox" checked={pdf} onChange={(e) => setPdf(e.target.checked)} /> Import PDF instead of pasted text</label>
            {pdf ? <Field label="PDF file" hint="Text PDFs up to 2 MiB, 20 pages and 24,000 characters. Only extracted text and metadata are saved.">
              {(p) => <input {...p} type="file" accept=".pdf,application/pdf" name="file" required />}
            </Field> : <Field label="Document text" hint="Use material you have permission to process.">
              {(p) => <textarea {...p} name="text" className={p.className + ' h-auto py-2'} rows={5} minLength={20} maxLength={24000} required />}
            </Field>}
            <label className="block text-sm"><input type="checkbox" name="synthetic" defaultChecked /> Synthetic example</label>
            <Button type="submit" loading={busy}>Index document</Button>
          </form>
        </details>
        {error && <Button onClick={reload} variant="secondary">Retry loading documents</Button>}
        {!data && !error && <p role="status">Loading your library…</p>}
        {data && !documents.length && <p className="text-sm text-muted">No documents here yet. Add a source to ask your first question.</p>}
        {pending && <div role="status" className="text-sm">Indexing documents…<progress aria-label="Indexing documents" /></div>}
        <ul aria-live="polite" className="divide-y divide-line">
          {documents.map((doc) => <li key={doc.id} className="flex items-center justify-between gap-2 py-2 text-sm">
            <span className="min-w-0 break-words">{doc.title} · {doc.status}{doc.synthetic ? ' · Synthetic' : ''}<small className="block text-muted">{doc.source} · {doc.publishedAt?.slice(0, 10)}{doc.fileHash && ' · PDF'}{doc.status === 'failed' && ' · Resubmit this source to retry.'}</small></span>
            <Button disabled={busy} variant="ghost" onClick={() => {
              if (window.confirm('Remove this document and its associated answers?')) perform(async () => {
                await aiApi.removeDocument(doc.id);
                setRun(null);
                reload();
                onChange();
              });
            }}>Remove</Button>
          </li>)}
        </ul>
        <form onSubmit={ask} className="space-y-3">
          <TextField name="question" label="Ask your documents" required minLength={3} maxLength={300} />
          {provider && <label className="block text-sm"><input name="provider" type="checkbox" /> Send the question and matching excerpts to {provider} for selection</label>}
          <Button type="submit" loading={busy} disabled={!documents.some((d) => d.status === 'ready')}>Find evidence</Button>
        </form>
        <div aria-live="polite">{run && <AiResult run={run} />}</div>
      </div>
      <div className="min-w-0 space-y-3 self-start rounded-lg bg-ground p-5">
        <h3 className="text-xl">Nearby alternatives</h3>
        <p className="text-sm text-muted">Rank the nearest 40 localities using your saved priorities. Categories with evidence must cover at least half of your priority weight.</p>
        <Field label="Search radius">{(p) => <select {...p} name="radius" value={radius} disabled={busy}
          onChange={(e) => { setRadius(Number(e.target.value)); setMatches(null); }}>
          {[5, 10, 15, 25, 50].map((n) => <option key={n} value={n}>{n} km</option>)}
        </select>}</Field>
        <Button variant="secondary" loading={busy} onClick={() => perform(async () => {
          const result = await aiApi.recommend({ neighborhoodId: place.id, radiusM: radius * 1000 });
          setMatches(result);
        })}>Recommend nearby</Button>
        {matches && <div aria-live="polite" className="space-y-3">
          <p className="text-sm">{matches.abstained ? 'No nearby alternatives with enough evidence.' : 'Ranked by your priorities'}</p>
          {matches.items.map((item) => <div key={item.slug} className="border-t border-line pt-3 text-sm">
            <Link className="font-medium underline" to={'/neighborhood/' + item.slug}>{item.name}</Link> · {item.overall}/100 · {(item.distanceM / 1000).toFixed(1)} km
            <meter aria-label="Overall score" className="block w-full" max="100" value={item.overall} />
            <p className="text-muted">{Math.round(item.coverage * 100)}% coverage{item.synthetic ? ' · Synthetic data' : ''}</p>
            <details><summary className="cursor-pointer">Why this score?</summary>
              {item.reasons.map((reason) => <p key={reason.category}>{reason.category} · priority {reason.weight} · {reason.contribution} points · {reason.status}</p>)}
            </details>
          </div>)}
          <p className="text-xs text-muted">Evidence revision {matches.evidenceRevision.slice(0, 12)}</p>
        </div>}
      </div>
    </div>
  );
}

export default function DocumentResearch({ provider, onChange }) {
  const [place, setPlace] = useState(null);
  return (
    <section aria-labelledby="docs-title" className="workspace-panel mb-8">
      <h2 id="docs-title" className="text-2xl">Private document research</h2>
      <p className="mb-4 mt-1 text-sm text-muted">Choose a locality to search your own documents or compare nearby options. Excerpts stay local by default and are excluded from shared reports.</p>
      <SearchBox placeholder="Choose a locality for research" onSelect={setPlace} />
      {place && <Library key={place.id} place={place} provider={provider} onChange={onChange} />}
    </section>
  );
}
