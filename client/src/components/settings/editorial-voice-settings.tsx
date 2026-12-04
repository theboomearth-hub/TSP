import { useEffect, useRef, useState } from "react";
import { editorialVoiceSchema, voiceMutationSchema, type EditorialVoice } from "@shared/editorial-voice";
import { apiRequest } from "@/lib/queryClient";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, fieldLabelRowClassName } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useSettingsDirty } from "./settings-navigation-guard";

export async function loadVoice(): Promise<EditorialVoice> {
  return editorialVoiceSchema.parse(await (await apiRequest("GET", "/api/editorial/voice")).json());
}
export async function changeVoice(input: unknown): Promise<EditorialVoice> {
  const change = voiceMutationSchema.parse(input);
  return editorialVoiceSchema.parse(await (await apiRequest("PATCH", "/api/editorial/voice", change)).json());
}

/** Stable anchor for the Writing samples section. */
export const WRITING_SAMPLES_ID = "writing-samples";
const HEADING_ID = "writing-samples-heading";
const SHOW_EVENT = "writing-samples:show";
const MAX_SAMPLES = 5;

function scrollContainer(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
}

// Scroll only the page's own scroller. scrollIntoView also scrolls overflow-hidden layout
// ancestors, shifting the whole app up and leaving the bottom of the screen blank.
function scrollToSection(section: HTMLElement) {
  const behavior: ScrollBehavior = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  const offset = section.getBoundingClientRect().top - (Number.parseFloat(getComputedStyle(section).scrollMarginTop) || 0);
  const container = scrollContainer(section);
  if (container) container.scrollTo({ top: container.scrollTop + offset - container.getBoundingClientRect().top, behavior });
  else window.scrollTo({ top: window.scrollY + offset, behavior });
}

/**
 * Scrolls to Writing samples, moves focus to its heading and opens it with the same
 * read-only GET as "Show my writing samples". Returns false when the section is absent.
 */
export function showWritingSamples(): boolean {
  const section = document.getElementById(WRITING_SAMPLES_ID);
  if (!section) return false;
  scrollToSection(section);
  document.getElementById(HEADING_ID)?.focus({ preventScroll: true });
  section.dispatchEvent(new Event(SHOW_EVENT));
  return true;
}

/** No history fetch, extraction, or automatic retention. Mounting fetches nothing; opening is read-only. */
export function EditorialVoiceSettings() {
  const sectionRef = useRef<HTMLElement>(null);
  const [voice, setVoice] = useState<EditorialVoice | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [origin, setOrigin] = useState<"explicit-sample" | "approved-edit">("explicit-sample");
  useSettingsDirty(busy || Boolean(text.trim()) || editing !== null);
  async function load() {
    setBusy(true); setError(""); setOpen(true);
    try { setVoice(await loadVoice()); }
    catch { setError("Could not load your writing samples. Try again; nothing was changed."); }
    finally { setBusy(false); }
  }
  // showWritingSamples() opens a closed section; an open or loading one is left as it is.
  const scrollAfterLoad = useRef(false);
  useEffect(() => {
    const section = sectionRef.current;
    if (!section || open || busy) return;
    const show = () => { scrollAfterLoad.current = true; void load(); };
    section.addEventListener(SHOW_EVENT, show);
    return () => section.removeEventListener(SHOW_EVENT, show);
  }, [open, busy]);
  // The section was too short to reach the top before it opened; bring it up once loaded.
  useEffect(() => {
    if (busy || !scrollAfterLoad.current) return;
    scrollAfterLoad.current = false;
    if (voice && sectionRef.current) scrollToSection(sectionRef.current);
  }, [busy, voice]);
  async function mutate(action: Record<string, unknown>) {
    if (!voice || busy) return;
    setBusy(true); setError("");
    try {
      setVoice(await changeVoice({ ...action, revision: voice.revision }));
      if (action.action === "add" || action.action === "edit" || action.id === editing) {
        setText(""); setEditing(null); setConsent(false);
      }
    } catch { setError("Change could not be confirmed. Reload writing samples before retrying; your text is still here."); }
    finally { setBusy(false); }
  }
  const length = text.trim().length;
  const valid = length >= 20 && length <= 1000 && consent;
  const inUse = voice?.samples.filter(sample => !sample.deletedAt).length ?? 0;
  const full = (voice?.samples.length ?? 0) >= MAX_SAMPLES;
  return <section ref={sectionRef} id={WRITING_SAMPLES_ID} aria-labelledby={HEADING_ID} className="mb-6 scroll-mt-32 space-y-3 rounded-lg border bg-card p-4 text-sm">
    <div className="flex flex-wrap items-center gap-2">
      <h3 id={HEADING_ID} tabIndex={-1} className="rounded-sm text-base font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">Writing samples</h3>
      {voice && <Badge variant={voice.enabled ? "success" : "secondary"}>{voice.enabled ? "On" : "Off"}</Badge>}
    </div>
    <p>Add a few short pieces you wrote yourself, and Pundit will match their tone and word choice when it drafts your posts.</p>
    <p className="text-xs text-muted-foreground">Off until you turn it on, with one set of samples per account. Pundit keeps only text you approve here and uses it for tone alone: never for facts, and never to write as someone else. Changes in this box save straight away.</p>
    <Button variant="outline" disabled={busy} onClick={() => void load()}>{open ? "Reload writing samples" : "Show my writing samples"}</Button>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {open && voice && <>
      <div className="flex items-center justify-between gap-3 rounded-md border p-3">
        <div className="min-w-0 space-y-1">
          <label htmlFor="writing-samples-enabled" className="font-medium">Use my samples in new drafts</label>
          <p id="writing-samples-enabled-status" className="text-xs text-muted-foreground">
            {voice.enabled
              ? `On. New drafts follow the tone of your approved samples; the tone you pick and the source rules still apply.${inUse ? "" : " Add a sample below for this to make a difference."}`
              : "Off. Drafts use only the tone you pick; your samples are not used."}
          </p>
        </div>
        <span className="flex h-11 shrink-0 items-center">
          <Switch id="writing-samples-enabled" aria-describedby="writing-samples-enabled-status" checked={voice.enabled} disabled={busy}
            onCheckedChange={() => void mutate({ action: "enable", enabled: !voice.enabled, consent: true })} />
        </span>
      </div>
      <p className="text-xs text-muted-foreground">{voice.samples.length} of {MAX_SAMPLES} samples used; removed samples count until you permanently forget them. Each sample needs 20–1,000 characters. Removing a sample stops its use, and you can restore it until you forget it. Text already sent to write a draft can't be recalled.</p>
      <ul className="space-y-3">{voice.samples.map(sample => <li key={sample.id} className="space-y-2 rounded-md border p-3">
        <p className="whitespace-pre-wrap break-words">{sample.text}</p>
        <p className="text-xs">{sample.origin === "approved-edit" ? "Explicitly approved edit" : "Explicit sample"}{sample.deletedAt ? " · Removed — not used" : " · Approved"}</p>
        <div className="flex flex-wrap gap-2">
          {sample.deletedAt ? <>
            <Button variant="outline" disabled={busy} onClick={() => void mutate({ action: "restore", id: sample.id, consent: true })}>Approve and restore sample</Button>
            <Button variant="outline" disabled={busy} onClick={() => { if (window.confirm("Permanently forget this removed sample? This cannot be undone.")) void mutate({ action: "forget", id: sample.id, confirm: true }); }}>Permanently forget sample</Button>
          </> : <>
            <Button variant="outline" disabled={busy} onClick={() => { setEditing(sample.id); setText(sample.text); setConsent(false); }}>Edit sample</Button>
            <Button variant="outline" disabled={busy} onClick={() => void mutate({ action: "delete", id: sample.id })}>Remove sample</Button>
          </>}
        </div>
      </li>)}</ul>
      <label className="grid min-w-0 gap-2"><span className={`${fieldLabelRowClassName} font-medium`}>{editing ? "Edit writing sample" : "New writing sample"}</span><Textarea aria-describedby="writing-sample-length" value={text} disabled={busy} maxLength={1000} onChange={event => { setText(event.target.value); setConsent(false); }} /></label>
      <p id="writing-sample-length" className="text-xs text-muted-foreground">{length.toLocaleString("en-US")} of 1,000 characters (at least 20)</p>
      {!editing && <Field label="Sample type" render={(controlProps) => <NativeSelect {...controlProps} aria-label="Sample type" disabled={busy} value={origin} onChange={event => { setOrigin(event.target.value as typeof origin); setConsent(false); }}><option value="explicit-sample">My explicit writing sample</option><option value="approved-edit">An edit I explicitly approve</option></NativeSelect>} />}
      <label className="flex min-h-11 items-center gap-2"><span className="flex h-11 w-11 shrink-0 items-center justify-center"><input type="checkbox" className="h-4 w-4 accent-primary" checked={consent} disabled={busy} onChange={event => setConsent(event.target.checked)} /></span>I approve retaining this exact text as optional tone guidance and have permission to use it.</label>
      {!editing && full && <p className="text-xs">All {MAX_SAMPLES} samples are used. To add another, remove a sample and then permanently forget it.</p>}
      <div className="flex flex-wrap gap-2"><Button disabled={busy || !valid || (!editing && full)} onClick={() => void mutate(editing ? { action: "edit", id: editing, text, consent: true } : { action: "add", text, origin, consent: true })}>{editing ? "Approve sample changes" : "Approve and add sample"}</Button>
        {editing && <Button variant="outline" disabled={busy} onClick={() => { setEditing(null); setText(""); setConsent(false); }}>Cancel sample edit</Button>}</div>
    </>}
  </section>;
}
