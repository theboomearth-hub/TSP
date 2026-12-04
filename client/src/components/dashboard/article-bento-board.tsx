import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowUp, Check, ChevronDown, ChevronUp, FileText, Link2, MessageSquare, NotebookPen, Paperclip, Plus, Ruler, Save, ShieldCheck, SlidersHorizontal, Sparkles, Undo2, Wand2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MAX_CREATION_REFERENCES } from "@shared/creation-session";
import { TOPIC_LIMITS, type TopicBriefResponse } from "@shared/topic-stories";
import { findTopicStories, storyMeta } from "@/lib/topic-compose";
import { SocialPreviewCard } from "./social-preview-card";
import { EditorialDetails, EditorialProgress, SourceReview } from "./editorial-details";
import { WorkflowStatus } from "./workflow-status";
import { RichArticleEditor } from "./rich-article-editor";
import { DocumentEditor } from "./document-editor";
import { PunditWriting } from "./pundit-writing";
import { PageBody, PageHeader } from "./page-header";
import { publicSourceUrl, versionCounts, versionKey } from "./create-post-state";
import type { CreatePostComposer } from "./use-create-post-composer";
import { useAppTourSignal } from "@/components/app-tour";
import { HelpLink } from "@/components/help-panel";

const commands = [
  { key: "sources", label: "Attach articles", description: "Select several crawled articles from Discover" },
  { key: "tone", label: "Change tone", description: "Choose the voice for your next suggestion" },
  { key: "length", label: "Draft length", description: "Short draft or expanded article" },
  { key: "platforms", label: "Adapt for platforms", description: "Review this document, then choose up to four platforms" },
  { key: "versions", label: "View platform versions", description: "Review, copy, and save your platform drafts" },
  { key: "link", label: "Use an article link", description: "Start from a public publisher URL" },
  { key: "notes", label: "Source notes & attachments", description: "Supply your own material and upload media" },
  { key: "evidence", label: "Review sources", description: "Inspect evidence and generation details" },
  { key: "new", label: "Start a new document", description: "Replace this creation after confirmation" },
] as const;
type Action = typeof commands[number]["key"];
/** Mirrors the composer's selection cap; the composer stays the single source of truth for enforcement. */
const MAX_BATCH_PLATFORMS = 4;
const panelDescriptions: Partial<Record<Action, string>> = {
  platforms: "Pick where this document should run. Versions are generated for review and never published automatically.",
  sources: "Select the crawled articles Pundit should read with your next suggestion.",
  tone: "Choose the voice for your next suggestion. Nothing is generated until you send one.",
  length: "Choose how long your next suggestion should be.",
  link: "Start from a public publisher URL. Replacing the source needs your confirmation.",
  notes: "Supply your own material and upload media to use as the source.",
  evidence: "Inspect the evidence and generation details behind this document.",
};

export function ArticleBentoBoard({ composer: c }: Readonly<{ composer: CreatePostComposer }>) {
  const [panel, setPanel] = useState<Action>();
  useAppTourSignal("platforms-opened", panel === "platforms");
  const [search, setSearch] = useState("");
  // Attach news on any topic, not only stories already in Discover (kept 24 hours on the server).
  const [topicQuery, setTopicQuery] = useState("");
  const [topicBrief, setTopicBrief] = useState<TopicBriefResponse>();
  const [topicSearching, setTopicSearching] = useState(false);
  const [topicError, setTopicError] = useState("");
  const searchTopic = async () => {
    const topic = topicQuery.trim();
    if (topic.length < TOPIC_LIMITS.minChars || topicSearching) return;
    setTopicSearching(true); setTopicError("");
    try { setTopicBrief(await findTopicStories(topic)); }
    catch (error) { setTopicError(error instanceof Error && error.message ? error.message : "Couldn't look for stories. Try again."); }
    finally { setTopicSearching(false); }
  };
  const [link, setLink] = useState("");
  const [conversationOpen, setConversationOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(true);
  const [commandIndex, setCommandIndex] = useState(0);
  const [dismissedCommands, setDismissedCommands] = useState(false);
  const { toast } = useToast();
  const setActionNotice = (message: string) => { if (message) toast({ description: message }); };
  useEffect(() => { if (c.notice) toast({ description: c.notice }); }, [c.notice]);
  const input = useRef<HTMLTextAreaElement>(null);
  const title = useRef<HTMLTextAreaElement>(null);
  const commandMenu = useRef<HTMLDivElement>(null);
  const commandList = useId();
  const chatBody = useId();
  const slashQuery = c.chat.input.match(/(?:^|\s)\/([a-z]*)$/i)?.[1];
  const matchingCommands = commands.filter(command => `${command.key} ${command.label}`.toLowerCase().includes((slashQuery ?? "").toLowerCase()));
  const commandsOpen = slashQuery !== undefined && !dismissedCommands;
  const locked = c.busy || c.generation.recoverable || !c.persistence.ready;
  const counts = versionCounts(c.versions);
  const showingVersions = c.step === "versions";
  const selected = c.platforms.filter(platform => c.selectedPlatforms.includes(platform.value));
  const wordCount = c.main?.content.trim().split(/\s+/).filter(Boolean).length ?? 0;
  const saveStatus = { loading: "Loading...", saving: "Saving...", saved: "All changes saved", error: "Not saved", unsaved: "Unsaved changes" }[c.persistence.status];
  const availableArticles = c.item && !c.inbox.some(article => article.articleUrl === c.item?.articleUrl) ? [c.item, ...c.inbox] : c.inbox;
  const selectedArticles = c.chat.referenceUrls.map(url => ({ url, item: availableArticles.find(article => article.articleUrl === url) }));
  const articleTitle = (selectedArticles.find(article => article.item?.headline)?.item?.headline ?? c.item?.headline ?? "").trim().slice(0, 200);
  const documentTitle = c.main ? c.main.title : articleTitle;
  const editDocument: typeof c.editDocument = patch => c.editDocument(c.main || "title" in patch ? patch : { title: articleTitle, ...patch });
  const stories = availableArticles.filter(article => `${article.headline} ${article.source}`.toLowerCase().includes(search.toLowerCase()));
  const panelTitle = commands.find(command => command.key === panel)?.label ?? "Draft actions";
  const documentKey = useMemo(() => crypto.randomUUID(), [c.sourceIdentity]);
  const waitingForSuggestion = Boolean(c.chat.pending && c.generation.pending);
  const sourceFailure = c.chat.failure ?? c.generation.sourceFailure;
  const toneLabel = c.toneOptions.find(option => option.key === c.tone)?.label ?? "";
  const lengthLabel = c.requestedFormat === "article" ? "Expanded article" : "Short draft";
  const sourceHost = publicSourceUrl(c.url) ? new URL(c.url).hostname.replace(/^www\./, "") : "";
  const sourceLabel = c.mode === "manual" ? "Working from your source notes"
    : sourceHost ? `Working from ${sourceHost}`
      : c.item?.source ? `Working from ${c.item.source}`
        : "Blank document — write directly or attach an article";
  const saveDot = { loading: "bg-muted-foreground/50", saving: "bg-primary", saved: "bg-emerald-500", error: "bg-destructive", unsaved: "bg-amber-500" }[c.persistence.status];
  const charCount = c.main?.content.length ?? 0;
  // The page couldn't be read, so Pundit wrote from the story's headlines; say so where the draft is.
  const fromHeadlines = Boolean(c.main?.review?.evidence?.warnings.some(warning => warning.code === "headlines_only"));
  const toolbelt: { key: Action; label: string; value?: string; icon: typeof Wand2 }[] = [
    { key: "sources", label: "Attach articles", value: selectedArticles.length ? String(selectedArticles.length) : undefined, icon: Paperclip },
    { key: "tone", label: "Tone", value: toneLabel, icon: Wand2 },
    { key: "length", label: "Length", value: lengthLabel, icon: Ruler },
    { key: "link", label: "Article link", icon: Link2 },
    { key: "notes", label: "Source notes", icon: NotebookPen },
    { key: "evidence", label: "Review sources", icon: ShieldCheck },
    { key: "new", label: "New document", icon: Plus },
  ];
  const starters = [
    "Draft a short post from my attached article",
    "Write my point of view on this story",
    "Turn this into three key takeaways",
  ];
  const showStarters = !c.main?.content.trim() && !c.chat.input.trim() && !c.chat.messages.length && !waitingForSuggestion;

  useEffect(() => {
    const paper = title.current?.parentElement;
    if (!paper) return;
    const resize = () => {
      const node = title.current;
      if (!node) return;
      node.style.height = "auto";
      node.style.height = `${node.scrollHeight}px`;
    };
    resize();
    let width = -1;
    const observer = new ResizeObserver(([entry]) => {
      if (width === entry.contentRect.width) return;
      width = entry.contentRect.width;
      resize();
    });
    observer.observe(paper);
    return () => observer.disconnect();
  }, [c.main?.title, showingVersions]);
  useEffect(() => { setCommandIndex(0); setDismissedCommands(false); }, [c.chat.input]);
  useEffect(() => {
    const node = input.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.min(96, node.scrollHeight)}px`;
  }, [c.chat.input]);
  useEffect(() => {
    commandMenu.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [commandsOpen, commandIndex]);

  const focusChat = () => { setChatOpen(true); requestAnimationFrame(() => input.current?.focus()); };
  const runAction = (action: Action) => {
    setActionNotice("");
    if (locked) { setActionNotice("Wait for the current operation before changing draft actions."); return; }
    c.setChatInput(c.chat.input.replace(/(?:^|\s)\/[a-z]*$/i, "").trimEnd());
    setDismissedCommands(true);
    if (action === "new") { c.startNewCreate(); return; }
    if (action === "versions") {
      if (!c.main) { setActionNotice("Write a document or apply a suggestion first."); return; }
      c.goToStep("versions"); return;
    }
    if (action === "platforms") {
      if (!c.mainReady) { setActionNotice("Add a title and at least 20 characters to your document first."); return; }
      c.choosePlatforms();
    }
    if (action === "link") setLink(c.url);
    setPanel(action);
  };
  const send = () => {
    if (c.chat.input.trim().startsWith("/")) {
      const command = commands.find(command => `/${command.key}` === c.chat.input.trim());
      if (command) runAction(command.key);
      else setActionNotice("Unknown command. Type / to see the available actions.");
      return;
    }
    setActionNotice("");
    void c.suggest();
  };

  return <div className="flex h-full min-h-0 min-w-0 flex-col bg-muted/20">
    <PageHeader width="workbench" sticky={false} title="Create post" subtitle={sourceLabel} actions={<>
      <output className="hidden items-center gap-1.5 rounded-full border bg-background px-2.5 py-1 text-xs text-muted-foreground sm:inline-flex" aria-live="polite">
        <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${saveDot}`} />{saveStatus}
      </output>
      <Button variant="ghost" size="icon" aria-label="Save progress" disabled={!c.persistence.ready || c.persistence.status === "saving"} onClick={() => void c.persistence.save()}><Save className="h-4 w-4" /></Button>
      <HelpLink section="create" label="Writing in Create" />
      <Button size="sm" variant="outline" aria-label="Adapt for platforms" className="px-2 sm:px-3" disabled={locked || !c.mainReady} onClick={() => runAction("platforms")}><Sparkles className="h-4 w-4" /><span className="hidden sm:inline">Adapt for platforms</span></Button>
    </>} />
    <div className="dashboard-gutter shrink-0 border-b bg-card px-4 py-2 sm:px-6">
      <div className="dashboard-container flex max-w-7xl flex-wrap items-center gap-1.5">
        <div className="flex shrink-0 items-center gap-1 rounded-lg bg-muted p-0.5" aria-label="Editor views">
          <Button variant={!showingVersions ? "secondary" : "ghost"} size="sm" aria-pressed={!showingVersions} className={!showingVersions ? "border border-border/70" : ""}
            onClick={() => c.goToStep(c.main ? "review" : "source")} disabled={locked}><FileText className="h-4 w-4" />Document</Button>
          <Button variant={showingVersions ? "secondary" : "ghost"} size="sm" aria-pressed={showingVersions} className={showingVersions ? "border border-border/70" : ""}
            onClick={() => runAction("versions")} disabled={locked || !c.main}>Versions{counts.total ? ` (${counts.total})` : ""}</Button>
        </div>
        <div className="hidden min-w-0 flex-wrap items-center gap-1.5 sm:flex">
          {toolbelt.map(tool => <Button key={tool.key} variant="ghost" size="sm" className="text-muted-foreground hover:text-foreground"
            disabled={locked} onClick={() => runAction(tool.key)}>
            <tool.icon className="h-4 w-4" />{tool.label}
            {tool.value && <span className="rounded bg-muted px-1.5 py-0.5 text-[0.6875rem] font-medium text-foreground">{tool.value}</span>}
          </Button>)}
        </div>
      </div>
    </div>

    <PageBody as="div" width="workbench" className="py-5 sm:py-8" data-testid="document-scroll-area">
      <div className="mx-auto mb-3 max-w-7xl space-y-2">
        {c.persistence.error && <WorkflowStatus tone="error" actions={<>
          {c.persistence.ready && <Button variant="outline" onClick={() => void c.persistence.save()}>Retry saving</Button>}
          <Button variant="outline" disabled={c.busy || c.generation.recoverable} onClick={c.persistence.reload}>Reload saved creation</Button>
        </>}>{c.persistence.error} Keep this tab open until your changes are saved.</WorkflowStatus>}
        {c.preferencesError && <WorkflowStatus tone="error" actions={<Button onClick={c.retryPreferences}>Retry preferences</Button>}>Could not load publishing preferences.</WorkflowStatus>}
      </div>
      {showingVersions ? <section aria-label="Your platform posts" className="mx-auto max-w-7xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-heading text-xl font-semibold tracking-tight">Platform versions</h2>
            <p className="mt-1 text-sm text-muted-foreground">{counts.saved} saved · {counts.unsaved} unsaved or unconfirmed</p>
          </div>
          {c.batching && <Button variant="outline" disabled={c.batchStopRequested} onClick={c.stopBatchAfterCurrent}>Stop after current post</Button>}
          {c.hasBatchRecovery && !c.batching && <Button disabled={!c.canContinueBatch} onClick={() => void c.continueBatch()}>Continue remaining versions</Button>}
        </div>
        <p className="text-sm text-muted-foreground">Nothing is published automatically. Save a reviewed version to Content for supported scheduling and publishing.</p>
        {!selected.length && <p className="py-8 text-center text-muted-foreground">Use /platforms to choose the versions you want.</p>}
        <div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-2">{selected.map(platform => {
          const version = c.versions[versionKey(platform.value, c.tone)];
          return <div key={`${platform.value}:${c.tone}`} className="min-w-0 space-y-2">
            {c.staleVersion(platform.value, c.tone) && <WorkflowStatus tone="warning" live={false}>Document updated. Your earlier text is kept. Use /platforms to regenerate from your reviewed document.</WorkflowStatus>}
            <SocialPreviewCard composer={c} platform={platform.value} state={c.generationState(platform.value, c.tone) ?? (version ? "ready" : "idle")} />
          </div>;
        })}</div>
        {c.copyStatus && <WorkflowStatus>{c.copyStatus}</WorkflowStatus>}
      </section> : <div className="mx-auto min-w-0 max-w-7xl">
        <article aria-label="Editable document" className="min-w-0 rounded-card border border-border/70 bg-card px-5 py-7 sm:px-10 sm:py-10">
          <div className="mb-5 flex min-h-11 flex-wrap items-center gap-2 border-b pb-3 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 font-medium text-foreground"><FileText className="h-3.5 w-3.5" />Your document</span>
            {c.canUndoSuggestion && <span role="status"> · AI update ready</span>}
            {fromHeadlines && <button type="button" onClick={() => runAction("evidence")} title="The full article couldn't be read. Check the original before publishing."
              className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-amber-500/10 px-2.5 py-1 font-medium text-amber-800 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-amber-300">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />Written from headlines</button>}
            <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium ${c.mainReady ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-muted"}`}>
              {c.mainReady ? <><Check className="h-3.5 w-3.5" />Ready to adapt</> : "Add a title and 20+ characters to adapt"}
            </span>
            <div className="ml-auto">{c.canUndoSuggestion
              ? <Button size="sm" variant="ghost" disabled={locked} onClick={c.undoSuggestion}><Undo2 className="h-3.5 w-3.5" />Undo AI update</Button>
              : <span>Editable</span>}</div>
          </div>
          {waitingForSuggestion && <PunditWriting elapsed={c.generation.elapsed} cancel={c.generation.cancel} />}
          {c.chat.proposal && <WorkflowStatus tone="warning" actions={<>
            <Button disabled={locked} onClick={c.applySuggestion}>Use generated draft</Button>
            <Button variant="outline" disabled={locked} onClick={c.discardSuggestion}>Discard</Button>
          </>}>{c.proposalStale ? "Your document changed while Pundit worked. Your edits have not been overwritten." : "A saved generated draft is ready. Your document has not been replaced."} Using it replaces the document text and formatting; Undo AI update restores your current version.</WorkflowStatus>}
          <Textarea ref={title} aria-label="Document title" rows={1} placeholder="Add article title" value={documentTitle} maxLength={200} disabled={locked}
            onChange={event => c.editDocument({ title: event.target.value })}
            className="mb-4 min-h-0 resize-none overflow-hidden rounded-none border-0 bg-transparent px-0 py-2 font-serif text-2xl font-semibold leading-snug shadow-none focus-visible:ring-1 md:text-3xl" />
          {c.main && !c.main.title.trim() && articleTitle && !locked &&
            <Button size="sm" variant="ghost" className="-mt-3 mb-3 h-8 px-2 text-xs" onClick={() => c.editDocument({ title: articleTitle })}>Use article title: {articleTitle.length > 60 ? `${articleTitle.slice(0, 60)}…` : articleTitle}</Button>}
          <DocumentEditor key={documentKey} content={c.main?.content ?? ""} formatJson={c.main?.formatJson} disabled={locked} onChange={editDocument} />
          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
            <span>Document · {wordCount} words · {Math.max(1, Math.round(wordCount / 200))} min read</span>
            <span className="flex items-center gap-2">
              <span aria-hidden="true" className="h-1 w-20 overflow-hidden rounded-full bg-muted">
                <span className={`block h-full rounded-full ${charCount > 4500 ? "bg-amber-500" : "bg-primary"}`} style={{ width: `${Math.min(100, (charCount / 5000) * 100)}%` }} />
              </span>
              {charCount} / 5,000
            </span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Formatting is saved in this document. Platform versions use plain text.</p>
        </article>
      </div>}
      <section aria-label="Pundit chat" className="mt-6" data-testid="sticky-chat">
        <div className="relative mx-auto max-w-7xl">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <div className="flex items-center gap-2"><span aria-hidden="true" className="flex size-5 items-center justify-center rounded-md bg-primary/10 text-primary"><Sparkles className="h-3.5 w-3.5" /></span><span className="font-medium text-foreground">Pundit</span><span>Your writing partner</span></div>
            <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1">
              {!!c.chat.messages.length && <Button variant="ghost" size="sm" className="h-auto min-h-11 px-2 text-xs" aria-expanded={conversationOpen} onClick={() => setConversationOpen(!conversationOpen)}><MessageSquare className="h-3.5 w-3.5" />Conversation ({c.chat.messages.length})</Button>}
              <span className="sm:hidden">{saveStatus}</span>
              <Button variant="ghost" size="sm" className="h-auto min-h-11 px-2 text-xs" aria-expanded={chatOpen} aria-controls={chatBody}
                onClick={() => chatOpen ? setChatOpen(false) : focusChat()}>{chatOpen ? <><ChevronDown className="h-3.5 w-3.5" />Hide chat</> : <><ChevronUp className="h-3.5 w-3.5" />Show chat</>}</Button>
            </div>
          </div>
          <div id={chatBody} hidden={!chatOpen}>
          {conversationOpen && <div role="log" aria-label="Draft conversation" className="mb-2 max-h-36 space-y-2 overflow-y-auto rounded-md border bg-card p-3 text-sm">
            {c.chat.messages.map(message => <div key={message.id} className={message.role === "user" ? "ml-5 rounded-md bg-muted p-2" : "mr-5 p-2"}><span className="mb-1 block text-xs font-medium text-muted-foreground">{message.role === "user" ? "You" : "Pundit"}</span><p className="whitespace-pre-wrap break-words">{message.content}</p></div>)}
          </div>}
          {c.chat.pending && !c.generation.pending && !c.generation.recoverable && <WorkflowStatus tone="warning" actions={<Button variant="outline" onClick={c.discardSuggestion}>Dismiss interrupted suggestion</Button>}>A previous suggestion was interrupted. No new AI attempt has been started.</WorkflowStatus>}
          <div className="rounded-card border border-border/70 bg-card p-2 transition-colors focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-primary/10">
            {showStarters && <div className="mb-1 flex flex-wrap gap-1.5" aria-label="Suggested prompts">
              {starters.map(starter => <Button key={starter} type="button" variant="outline" size="sm" className="shrink-0 rounded-full text-xs font-normal text-muted-foreground"
                disabled={!c.persistence.ready} onClick={() => { c.setChatInput(starter); focusChat(); }}><Sparkles className="h-3.5 w-3.5 text-primary" />{starter}</Button>)}
            </div>}
            {!!selectedArticles.length && <div className="mb-1 flex gap-1 overflow-x-auto" aria-label="Attached articles">{selectedArticles.map(({ url, item }) => <div key={url} className="flex max-w-full shrink-0 items-center rounded-md border bg-muted/40 pl-2 text-xs">
              <FileText className="mr-1 h-3.5 w-3.5 shrink-0" /><span className="max-w-40 truncate" title={item?.headline ?? url}>{item?.headline ?? url}</span>
              <Button size="icon" variant="ghost" className="h-11 w-11 shrink-0" aria-label={`Remove ${item?.headline ?? url}`} disabled={locked || Boolean(c.chat.pending)}
                onClick={() => c.setChatReferences(c.chat.referenceUrls.filter(value => value !== url))}><X className="h-3 w-3" /></Button>
            </div>)}</div>}
            <Textarea ref={input} aria-label="Message Pundit" placeholder="Suggest an edit or describe your idea... type / for actions"
              rows={1} maxLength={4000} value={c.chat.input} disabled={!c.persistence.ready}
              aria-controls={commandsOpen ? commandList : undefined}
              aria-activedescendant={commandsOpen && matchingCommands.length ? `${commandList}-${commandIndex}` : undefined}
              onChange={event => c.setChatInput(event.target.value)}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return;
                if (commandsOpen && ["ArrowDown", "ArrowUp"].includes(event.key)) {
                  event.preventDefault(); setCommandIndex(index => (index + (event.key === "ArrowDown" ? 1 : -1) + matchingCommands.length) % Math.max(1, matchingCommands.length)); return;
                }
                if (event.key === "Escape") { setDismissedCommands(true); return; }
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  if (commandsOpen && matchingCommands[commandIndex]) runAction(matchingCommands[commandIndex].key);
                  else if (!locked && c.preferencesReady && !c.chat.proposal && !c.chat.pending) send();
                }
              }}
              className="max-h-24 min-h-11 resize-none border-0 bg-transparent px-2 py-2 shadow-none focus-visible:ring-0" />
            <div className="flex flex-wrap items-center justify-between gap-1">
              <div className="flex min-w-0 flex-wrap items-center gap-1">
                <Button variant="ghost" size="sm" disabled={locked || Boolean(c.chat.pending)} onClick={() => runAction("sources")}><Paperclip className="h-4 w-4" />Articles{selectedArticles.length ? ` (${selectedArticles.length})` : ""}</Button>
                <Button variant="ghost" size="icon" aria-label="Open slash commands" aria-expanded={commandsOpen} aria-controls={commandList}
                  disabled={!c.persistence.ready} onClick={() => { c.setChatInput(`${c.chat.input.trimEnd()} /`.trimStart()); focusChat(); }}><SlidersHorizontal className="h-4 w-4" /></Button>
                <span className="hidden text-xs text-muted-foreground sm:inline">/ actions · Shift+Enter for a new line</span>
              </div>
              <Button size="icon" aria-label="Send suggestion" disabled={locked || !c.preferencesReady || !c.chat.input.trim() || Boolean(c.chat.proposal || c.chat.pending)} onClick={send}><ArrowUp className="h-4 w-4" /></Button>
            </div>
          </div>
          {commandsOpen && <div ref={commandMenu} id={commandList} role="listbox" aria-label="Slash commands" className="absolute bottom-full left-0 right-0 z-30 mb-2 max-h-72 overflow-y-auto rounded-lg border bg-popover p-1 shadow-lg">
            {!matchingCommands.length && <p className="p-3 text-sm text-muted-foreground">No matching command. Try /sources, /tone, or /platforms.</p>}
            {matchingCommands.map((command, index) => <button type="button" id={`${commandList}-${index}`} key={command.key} role="option" aria-selected={index === commandIndex}
              onMouseDown={event => event.preventDefault()} onMouseEnter={() => setCommandIndex(index)} onClick={() => runAction(command.key)}
              className={`flex min-h-11 w-full items-center gap-3 rounded-md p-2 text-left ${index === commandIndex ? "bg-accent text-accent-foreground" : "text-popover-foreground"}`}>
              <span className="w-24 shrink-0 font-mono text-xs">/{command.key}</span><span className="min-w-0"><span className="block text-sm font-medium">{command.label}</span><span className="block text-xs text-muted-foreground">{command.description}</span></span>
            </button>)}
          </div>}
          <EditorialProgress {...c.generation} error={sourceFailure ? "" : c.generation.error} pending={c.generation.pending && !waitingForSuggestion} batch={c.batching ? c.batch : undefined} />
          {sourceFailure && <WorkflowStatus tone="error" title="Some sources could not be read" actions={<>
            {sourceFailure.sources.some(source => c.chat.referenceUrls.includes(source.url)) &&
              <Button variant="outline" disabled={locked} onClick={c.removeUnreadableSources}>Remove unavailable articles</Button>}
            <Button variant="outline" disabled={locked} onClick={() => runAction("notes")}>Add source notes</Button>
          </>}>
            <p>{sourceFailure.message}</p>
            <ul className="mt-1 max-h-24 overflow-y-auto text-xs">{sourceFailure.sources.map(source =>
              <li key={source.url}><a className="underline" href={source.url} target="_blank" rel="noopener noreferrer">{new URL(source.url).hostname}</a>: {source.message}</li>)}</ul>
            <p className="mt-1 text-xs">Your document, attachments and message have been kept. Sources are never silently skipped.</p>
          </WorkflowStatus>}
          {c.generation.recoverable && !c.generation.pending && <WorkflowStatus tone="warning" actions={<>
            <Button variant="outline" onClick={() => void c.generate(true)}>Retry same request</Button><Button variant="outline" onClick={() => void c.generation.cancel()}>Cancel generation</Button>
          </>}>Check the original request before starting another AI attempt.</WorkflowStatus>}
          </div>
        </div>
      </section>
    </PageBody>

    <Dialog open={Boolean(panel)} onOpenChange={open => { if (!open) { setPanel(undefined); focusChat(); } }}>
      <DialogContent className="max-h-[85dvh] w-[calc(100%-1rem)] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>{panelTitle}</DialogTitle><DialogDescription>{(panel && panelDescriptions[panel]) ?? "Keep the document in focus. Change options here without generating automatically."}</DialogDescription></DialogHeader>
        {panel === "sources" && <div className="space-y-3">
          <section aria-label="News on a topic" className="space-y-2 rounded-md border p-3">
            <form className="flex gap-2" onSubmit={event => { event.preventDefault(); void searchTopic(); }}>
              <Input aria-label="Topic to search" placeholder="Find news on a topic, e.g. retail media in India" value={topicQuery} maxLength={TOPIC_LIMITS.maxChars} onChange={event => setTopicQuery(event.target.value)} />
              <Button type="submit" variant="outline" disabled={topicSearching || topicQuery.trim().length < TOPIC_LIMITS.minChars}>{topicSearching ? "Searching…" : "Find stories"}</Button>
            </form>
            {topicError && <p role="alert" className="text-sm text-destructive">{topicError}</p>}
            {topicBrief && (topicBrief.stories.length ? <fieldset aria-label="Stories on this topic" className="max-h-56 space-y-2 overflow-y-auto" disabled={locked || Boolean(c.chat.pending)}>
              {topicBrief.stories.map(story => {
                const checked = c.chat.referenceUrls.includes(story.url);
                return <label key={story.id} className={`flex cursor-pointer items-start gap-3 rounded-md border p-2.5 ${checked ? "border-primary bg-primary/5" : ""}`}>
                  <input type="checkbox" checked={checked} disabled={!checked && c.chat.referenceUrls.length >= MAX_CREATION_REFERENCES} className="mt-1 h-4 w-4 shrink-0 accent-primary"
                    onChange={() => c.setChatReferences(checked ? c.chat.referenceUrls.filter(url => url !== story.url) : [...c.chat.referenceUrls, story.url])} />
                  <span className="min-w-0"><span className="block break-words text-sm font-medium">{story.title}</span><span className="mt-1 block text-xs text-muted-foreground">{storyMeta(story)}</span></span>
                </label>;
              })}
            </fieldset> : <p role="status" className="text-sm text-muted-foreground">No recent stories on this topic. Describe your idea in the message box instead.</p>)}
          </section>
          <Input aria-label="Search crawled articles" placeholder="Search titles or publications..." value={search} onChange={event => setSearch(event.target.value)} />
          <p className="text-sm text-muted-foreground">Select up to {MAX_CREATION_REFERENCES} articles. Pundit reads the selected sources together when you send a suggestion.</p>
          {c.inboxLoading && <p role="status">Loading articles...</p>}
          {c.inboxError && <WorkflowStatus tone="error" actions={<Button onClick={() => void c.retryInbox()}>Retry articles</Button>}>Could not load your crawled articles.</WorkflowStatus>}
          {!c.inboxLoading && !c.inboxError && !stories.length && <p className="py-5 text-center text-sm text-muted-foreground">No matching articles. Refresh Discover or use /link to supply an article URL.</p>}
          <fieldset aria-label="Crawled articles" className="max-h-80 space-y-2 overflow-y-auto" disabled={locked || Boolean(c.chat.pending)}>
            {stories.map(article => {
              const checked = c.chat.referenceUrls.includes(article.articleUrl);
              return <label key={article.id} className={`flex min-h-16 cursor-pointer items-start gap-3 rounded-md border p-3 ${checked ? "border-primary bg-primary/5" : ""}`}>
                <input type="checkbox" checked={checked} disabled={!checked && c.chat.referenceUrls.length >= MAX_CREATION_REFERENCES} className="mt-1 h-4 w-4 shrink-0 accent-primary"
                  onChange={() => c.setChatReferences(checked ? c.chat.referenceUrls.filter(url => url !== article.articleUrl) : [...c.chat.referenceUrls, article.articleUrl])} />
                <span className="min-w-0"><span className="block break-words text-sm font-medium">{article.headline}</span><span className="mt-1 block text-xs text-muted-foreground">{article.source}</span></span>
              </label>;
            })}
          </fieldset>
          <div className="flex items-center justify-between gap-2"><span className="text-sm">{c.chat.referenceUrls.length} selected</span><Button onClick={() => { setPanel(undefined); focusChat(); }}>Use selected articles</Button></div>
        </div>}
        {panel === "tone" && <div role="group" aria-label="Writing tone" className="grid grid-cols-1 gap-2 sm:grid-cols-2">{c.toneOptions.map(tone => <Button key={tone.key} variant={c.tone === tone.key ? "secondary" : "outline"} aria-pressed={c.tone === tone.key} disabled={locked} onClick={() => c.setTone(tone.key)}>{tone.label}</Button>)}</div>}
        {panel === "length" && <div role="group" aria-label="Draft length" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Button aria-pressed={c.requestedFormat === "short-post"} variant={c.requestedFormat === "short-post" ? "secondary" : "outline"} disabled={locked} onClick={() => c.setFormat("short-post")}>Short draft</Button>
          <Button aria-pressed={c.requestedFormat === "article"} variant={c.requestedFormat === "article" ? "secondary" : "outline"} disabled={locked} onClick={() => c.setFormat("article")}>Expanded article</Button>
        </div>}
        {panel === "platforms" && <div className="space-y-3">
          {c.preferencesReady && !c.platforms.length && <p>No enabled platforms are available. Update your publishing preferences in Settings.</p>}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold">{c.selectedPlatforms.length} of {MAX_BATCH_PLATFORMS} selected</span>
              <span aria-hidden="true" className="flex items-center gap-1">
                {Array.from({ length: MAX_BATCH_PLATFORMS }, (_, index) =>
                  <span key={index} className={`size-1.5 rounded-full ${index < c.selectedPlatforms.length ? "bg-primary" : "bg-muted-foreground/25"}`} />)}
              </span>
            </div>
            <Button variant="ghost" size="sm" className="h-auto min-h-8 px-2 text-xs" disabled={locked || !c.selectedPlatforms.length} onClick={() => c.setSelectedPlatforms([])}>Clear selection</Button>
          </div>
          <fieldset aria-label="Platforms to generate" disabled={locked} className="grid max-h-[min(20rem,38dvh)] grid-cols-1 gap-2 overflow-y-auto p-0.5 sm:grid-cols-2 lg:grid-cols-3">{c.platforms.map(platform => {
            const checked = c.selectedPlatforms.includes(platform.value);
            const capped = !checked && c.selectedPlatforms.length >= MAX_BATCH_PLATFORMS;
            return <label key={platform.value} className={`flex min-h-11 items-center gap-2.5 rounded-lg border px-3 py-2 text-sm transition-colors ${checked ? "border-primary bg-primary/5 font-medium" : "hover:bg-muted/50"} ${capped ? "cursor-not-allowed opacity-45" : "cursor-pointer"}`}>
              <input type="checkbox" checked={checked} disabled={capped} onChange={() => c.toggleSelectedPlatform(platform.value)} className="size-4 shrink-0 accent-primary" />
              <span className="min-w-0 break-words">{platform.label}</span>
              {checked && <Check className="ml-auto size-4 shrink-0 text-primary" aria-hidden="true" />}
            </label>;
          })}</fieldset>
          <p className="text-xs text-muted-foreground">
            {c.selectedPlatforms.length >= MAX_BATCH_PLATFORMS
              ? `Maximum of ${MAX_BATCH_PLATFORMS} reached. Unselect one to choose another.`
              : "Each version is generated from your reviewed document and saved for you to review. Nothing is published automatically."}
          </p>
          <div className="sticky bottom-0 -mx-1 border-t bg-background px-1 pb-1 pt-3">
            <Button className="w-full sm:w-auto" disabled={!c.canGenerateBatch} data-testid="button-generate-selected" onClick={() => { setPanel(undefined); void c.generateBatch(c.selectedPlatforms); }}><Sparkles className="h-4 w-4" />Create platform versions</Button>
          </div>
        </div>}
        {panel === "link" && <div className="space-y-3">
          <Input aria-label="Article URL" type="url" value={link} onChange={event => setLink(event.target.value)} placeholder="https://publisher.com/article" />
          <p className="text-sm text-muted-foreground">Changing the source replaces the current creation only after your confirmation.</p>
          <Button disabled={locked || !publicSourceUrl(link.trim())} onClick={() => { if (c.setUrl(link.trim())) { setPanel(undefined); focusChat(); } }}><Plus className="h-4 w-4" />Use article link</Button>
        </div>}
        {panel === "notes" && (c.mode === "manual" ? <RichArticleEditor value={c.manual} onChange={c.setManual} isPending={locked} onUploadingChange={c.setUploading} />
          : <div className="space-y-3"><p className="text-sm text-muted-foreground">Use your notes as the source. Existing work is replaced only after confirmation.</p><Button onClick={() => c.setMode("manual")} disabled={locked}>Use notes as source</Button></div>)}
        {panel === "evidence" && (c.main?.review ? <div className="space-y-4"><SourceReview article={c.main.review.article} /><EditorialDetails evidence={c.main.review.evidence}
          detail={c.main.review.mainDraft} edited={c.main.content !== c.main.original} currentContent={c.main.content} /></div>
          : <p className="text-sm text-muted-foreground">This document has no applied AI generation yet. Your own text is not independently fact-checked.</p>)}
      </DialogContent>
    </Dialog>
  </div>;
}
