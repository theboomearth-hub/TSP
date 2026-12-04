import { useId, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, NotebookPen } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useIsSignedIn } from "@/lib/dev-auth";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { CHECKIN_KEY, CheckinConflict, checkinQuery, refreshTopicQueries, saveCheckin } from "@/lib/strategy-queries";
import { CHECKIN_FIELDS, CHECKIN_LIMIT, isSkippedCheckin, type CheckinAnswers, type CheckinField } from "@shared/topic-ideas";

const PROMPTS: Record<CheckinField, { label: string; placeholder: string; note: string }> = {
  win: { label: "A win this week", placeholder: "A result, a thank-you, something that worked", note: "Win" },
  lesson: { label: "Something you learned", placeholder: "A mistake, a surprise, a better way", note: "Lesson" },
  question: { label: "A question on your mind", placeholder: "Something you're still figuring out", note: "Question" },
};
const EMPTY: CheckinAnswers = { win: "", lesson: "", question: "" };
const message = (error: unknown) => error instanceof Error && error.message ? error.message : "Try again.";

/**
 * Weekly experience check-in: one quiet row above the ideas ("Start" opens three prompts inline) until this week is
 * answered or skipped. Answers saved in another tab are never overwritten silently: the server returns 409 and the
 * row shows them, with Edit to replace them.
 */
export function CheckinCard() {
  const signedIn = Boolean(useIsSignedIn());
  const { toast } = useToast();
  const id = useId();
  const current = useQuery(checkinQuery(signedIn));
  const [answers, setAnswers] = useState<CheckinAnswers>(EMPTY);
  const [saved, setSaved] = useState<{ answers: CheckinAnswers; notice?: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const [noted, setNoted] = useState<ReadonlySet<CheckinField>>(new Set());
  const [closed, setClosed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const firstField = useRef<HTMLTextAreaElement>(null);

  const save = useMutation({
    mutationFn: saveCheckin,
    onSuccess: (response, sent) => {
      queryClient.setQueryData(CHECKIN_KEY, response);
      void refreshTopicQueries();
      setEditing(false);
      setExpanded(false);
      if (isSkippedCheckin(sent.answers)) { setClosed(true); toast({ title: "Skipped this week", description: "We'll ask again next week." }); }
      else setSaved({ answers: response.checkin?.answers ?? sent.answers });
    },
    onError: error => {
      if (!(error instanceof CheckinConflict)) { toast({ title: "Couldn't save your check-in", description: message(error), variant: "destructive" }); return; }
      queryClient.setQueryData(CHECKIN_KEY, error.current);
      void refreshTopicQueries();
      setEditing(false);
      const theirs = error.current.checkin;
      if (theirs) setExpanded(false);
      if (theirs && !isSkippedCheckin(theirs.answers)) setSaved({ answers: theirs.answers, notice: error.message });
      else if (theirs) setClosed(true);
      // A new week started and nothing is saved for it yet: keep what was typed for this week.
      else toast({ title: "A new week has started", description: "Your answers are still here. Save them for this week." });
    },
  });
  const note = useMutation({
    mutationFn: async (field: CheckinField) => { await apiRequest("POST", "/api/notes", { text: `${PROMPTS[field].note}: ${saved?.answers[field] ?? ""}`.slice(0, 1000) }); return field; },
    onSuccess: field => { setNoted(current => new Set([...current, field])); void queryClient.invalidateQueries({ queryKey: ["/api/notes"] }); },
    onError: error => toast({ title: "Couldn't save to Notes", description: message(error), variant: "destructive" }),
  });
  const submit = (value: CheckinAnswers) => current.data && save.mutate({ weekStart: current.data.weekStart, answers: value, replace: editing });

  if (closed || !current.isSuccess) return null;
  if (saved && !editing) {
    const filled = CHECKIN_FIELDS.filter(field => saved.answers[field].trim());
    return (
      <section aria-labelledby={`${id}-done`} className="border-b border-border/70 px-4 py-3 text-sm" data-testid="card-checkin">
        <h3 id={`${id}-done`} className="flex items-center gap-2 font-heading font-medium"><Check className="h-4 w-4 text-success" aria-hidden="true" />Check-in saved</h3>
        <p className="mt-1 text-xs text-muted-foreground" role={saved.notice ? "status" : undefined} data-testid="text-checkin-notice">
          {saved.notice ?? "Your answers are now in your ideas. You can also keep them in Notes."}
        </p>
        <ul className="mt-2 divide-y divide-border/70">{filled.map(field => <li key={field} className="flex flex-wrap items-center gap-2 py-2">
          <p className="min-w-0 flex-1 break-words"><span className="font-medium">{PROMPTS[field].label}:</span> {saved.answers[field]}</p>
          {noted.has(field)
            ? <span className="inline-flex min-h-8 items-center gap-1 text-xs text-muted-foreground"><Check className="h-3.5 w-3.5" aria-hidden="true" />Saved to Notes</span>
            : <Button variant="ghost" className="h-8 px-2 text-muted-foreground hover:text-foreground" disabled={note.isPending} onClick={() => note.mutate(field)} data-testid={`button-checkin-note-${field}`}>
                <NotebookPen className="h-3.5 w-3.5" aria-hidden="true" />Save to Notes
              </Button>}
        </li>)}</ul>
        <div className="mt-2 flex justify-end gap-2">
          <Button variant="ghost" className="h-8 px-3" onClick={() => { setAnswers(saved.answers); setEditing(true); }} data-testid="button-checkin-edit">Edit answers</Button>
          <Button variant="outline" className="h-8 border-border px-3" onClick={() => setClosed(true)}>Done</Button>
        </div>
      </section>
    );
  }
  if (current.data.checkin && !editing) return null;

  const anything = CHECKIN_FIELDS.some(field => answers[field].trim());
  const open = expanded || editing;
  const toggle = () => {
    setExpanded(!open);
    if (!open) requestAnimationFrame(() => firstField.current?.focus());
  };
  return (
    <section aria-labelledby={`${id}-title`} className={cn("border-b border-border/70 text-sm", open && "bg-muted/30")} data-testid="card-checkin">
      <div className="flex min-h-12 items-center gap-2 py-1.5 pl-4 pr-2">
        <NotebookPen className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <h3 id={`${id}-title`} className="min-w-0 flex-1 truncate">
          <span className="font-heading font-medium">{editing ? "Edit this week's check-in" : "Weekly check-in"}</span>
          <span className="text-muted-foreground"> · 3 quick prompts</span>
        </h3>
        {!editing && <Button variant={open ? "ghost" : "outline"} className={cn("h-8 rounded-full px-4", !open && "border-border")} aria-expanded={open} aria-controls={`${id}-form`}
          onClick={toggle} data-testid="button-checkin-start">{open ? "Hide" : "Start"}</Button>}
      </div>
      {/* Opens in place: the rows grow from 0fr to 1fr over 180ms; closed, the prompts are hidden from everyone. */}
      {/* Opening shows the prompts at once (so the first can take focus) and grows the rows; closing hides them when the rows finish. */}
      <div id={`${id}-form`} className={cn("grid duration-normal ease-out motion-reduce:transition-none",
        open ? "visible grid-rows-[1fr] transition-[grid-template-rows]" : "invisible grid-rows-[0fr] transition-[grid-template-rows,visibility]")}>
      <div className="min-h-0 overflow-hidden">
      <div className="px-4 pb-4">
        <p className="text-xs text-muted-foreground">{editing ? "Saving replaces this week's answers." : "Your answers become post ideas. Leave any blank."}</p>
        <div className="mt-3 space-y-3">{CHECKIN_FIELDS.map((field, index) => <div key={field}>
          <label htmlFor={`${id}-${field}`} className="text-xs font-medium">{PROMPTS[field].label}</label>
          <textarea id={`${id}-${field}`} ref={index === 0 ? firstField : undefined} value={answers[field]} maxLength={CHECKIN_LIMIT} rows={2} placeholder={PROMPTS[field].placeholder}
            onChange={event => { const value = event.target.value; setAnswers(current => ({ ...current, [field]: value })); }}
            className="mt-1 w-full resize-none rounded-md border border-border bg-card p-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid={`input-checkin-${field}`} />
        </div>)}</div>
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          {editing
            ? <Button variant="ghost" className="h-8 px-3" disabled={save.isPending} onClick={() => setEditing(false)}>Cancel</Button>
            : <Button variant="ghost" className="h-8 px-3" disabled={save.isPending} onClick={() => submit(EMPTY)} data-testid="button-checkin-skip">Skip this week</Button>}
          <Button className="h-8 rounded-full px-4" disabled={(!anything && !editing) || save.isPending} onClick={() => submit(answers)} data-testid="button-checkin-save">{save.isPending ? "Saving…" : "Save"}</Button>
        </div>
      </div>
      </div>
      </div>
    </section>
  );
}
