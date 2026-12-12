"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { ChapterProse } from "@/components/chapter-prose";
import type { ChapterBlock } from "@/lib/content";
import { markdownToBlocks } from "@/lib/content-change-set";
import { formatExactTimestamp } from "@/lib/format";
import { CmsEmpty } from "./cms-empty";
import { CmsTopbar } from "./cms-topbar";
import {
  IconAlert,
  IconChangeSet,
  IconCheck,
  IconEye,
  IconInfo,
} from "./cms-icons";
import {
  changeSetApi,
  ChangeSetApiError,
  describeCode,
  fieldDiffs,
  operationTitle,
  parseProposal,
  STATUS_HINT,
  STATUS_LABEL,
  type ChangeSetDetail,
  type ChangeSetOperation,
  type ChangeSetStatus,
  type ChangeSetSummary,
  type FieldDiff,
} from "./content-change-set-client";

/* ------------------------------------------------------------------ shared */

function formatMoment(ms?: number | null): string | null {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return null;
  return formatExactTimestamp(new Date(ms).toISOString());
}

function StatusPill({ status }: { status: ChangeSetStatus }) {
  return (
    <span className={`cms-status is-${status}`}>
      <span className="cms-status-dot" aria-hidden="true" />
      <span className="cms-status-text">{STATUS_LABEL[status] ?? status}</span>
    </span>
  );
}

function errorCopy(error: unknown): string {
  if (error instanceof ChangeSetApiError) return describeCode(error.code);
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong.";
}

/* -------------------------------------------------------------------- list */

export function ChangeSetsList() {
  const [state, setState] = useState<
    | { phase: "loading" }
    | { phase: "error"; message: string }
    | { phase: "ready"; items: ChangeSetSummary[] }
  >({ phase: "loading" });

  const load = useCallback(async () => {
    setState({ phase: "loading" });
    try {
      const items = await changeSetApi.list();
      setState({ phase: "ready", items });
    } catch (error) {
      setState({ phase: "error", message: errorCopy(error) });
    }
  }, []);

  useEffect(() => {
    let current = true;
    void changeSetApi.list().then(
      (items) => { if (current) setState({ phase: "ready", items }); },
      (error) => { if (current) setState({ phase: "error", message: errorCopy(error) }); },
    );
    return () => { current = false; };
  }, []);

  return (
    <div className="cms-content">
      <CmsTopbar
        title="Change sets"
        actions={
          <Link className="cms-btn is-primary" href="/admin/change-sets/new">
            Import proposal
          </Link>
        }
      />
      <p className="cms-lede">
        Staged batches of agent-proposed edits. Import a proposal, review the
        diff against live content, then apply it explicitly. Applying edits text
        only &mdash; it never publishes, schedules, or changes visibility.
      </p>

      {state.phase === "loading" ? <ListSkeleton /> : null}

      {state.phase === "error" ? (
        <div className="cs-loaderror" role="alert">
          <p className="cms-error">
            <IconAlert size={14} />
            {state.message}
          </p>
          <button type="button" className="cms-btn is-sm" onClick={() => void load()}>
            Retry
          </button>
        </div>
      ) : null}

      {state.phase === "ready" && state.items.length === 0 ? (
        <CmsEmpty
          title="No change sets yet"
          actions={[
            { href: "/admin/change-sets/new", label: "Import proposal", primary: true },
          ]}
        >
          Your agent exports live content, proposes a batch of edits, and stages
          it here. Nothing changes until you review the diff and apply.
        </CmsEmpty>
      ) : null}

      {state.phase === "ready" && state.items.length > 0 ? (
        <div className="cms-rows cms-rows--change-sets">
          <div className="cms-rows__head">
            <span>Change set</span>
            <span>Status</span>
            <span>Created</span>
            <span className="cms-rowhead-end">Last activity</span>
          </div>
          {state.items.map((item) => (
            <div className="cms-rows__row" key={item.id}>
              <div className="cms-c-title">
                <Link className="cms-c-titlelink" href={`/admin/change-sets/${item.id}`}>
                  {item.label}
                </Link>
                <div className="cms-c-sub">
                  <span>Schema v{item.schemaVersion}</span>
                </div>
              </div>
              <div data-cell="Status">
                <StatusPill status={item.status} />
              </div>
              <span className="cms-c-muted" data-cell="Created">
                {formatMoment(item.createdAt) ?? "—"}
              </span>
              <span className="cms-c-muted" data-cell="Last activity">
                {formatMoment(item.appliedAt) ??
                  formatMoment(item.validatedAt) ??
                  formatMoment(item.createdAt) ??
                  "—"}
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="cms-rows cms-rows--change-sets" aria-hidden="true">
      <div className="cms-rows__head">
        <span>Change set</span>
        <span>Status</span>
        <span>Created</span>
        <span className="cms-rowhead-end">Last activity</span>
      </div>
      {[0, 1, 2].map((row) => (
        <div className="cms-rows__row" key={row}>
          <div className="cms-c-title">
            <span className="cs-skel cs-skel-title" />
            <span className="cs-skel cs-skel-sub" />
          </div>
          <span className="cs-skel cs-skel-pill" />
          <span className="cs-skel cs-skel-meta" />
          <span className="cs-skel cs-skel-meta" />
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ import */

const SAMPLE_PROPOSAL = `{
  "label": "Revise the opening chapter",
  "operations": [
    {
      "operationId": "op-1",
      "operation": "update",
      "target": {
        "type": "chapter",
        "id": "<convex-chapter-id>",
        "storySlug": "salt-in-the-walls",
        "chapterSlug": "the-letter"
      },
      "expectedRevision": 0,
      "patch": {
        "title": "The Unopened Letter",
        "bodyMarkdown": "First paragraph...\\n\\n---\\n\\nSecond scene..."
      }
    }
  ]
}`;

type ImportPreview = {
  label: string;
  operationCount: number;
  request: Record<string, unknown>;
};

export function ChangeSetImport() {
  const router = useRouter();
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const idempotencyKey = useRef<string | null>(null);

  const baseId = useId();
  const textareaId = `${baseId}-json`;
  const errorId = `${baseId}-json-error`;
  const hintId = `${baseId}-json-hint`;

  function ensureKey(): string {
    if (!idempotencyKey.current) {
      idempotencyKey.current = crypto.randomUUID();
    }
    return idempotencyKey.current;
  }

  function check(): ImportPreview | null {
    setSubmitError(null);
    const result = parseProposal(text, ensureKey());
    if (!result.ok) {
      setPreview(null);
      setFieldError(result.message);
      return null;
    }
    setFieldError(null);
    const next: ImportPreview = {
      label: result.label,
      operationCount: result.operationCount,
      request: result.request,
    };
    setPreview(next);
    return next;
  }

  async function stage() {
    const parsed = check();
    if (!parsed) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const detail = await changeSetApi.create(parsed.request);
      router.push(`/admin/change-sets/${detail.id}`);
    } catch (error) {
      setSubmitError(errorCopy(error));
      setSubmitting(false);
    }
  }

  return (
    <div className="cms-content cms-content-narrow">
      <CmsTopbar
        title="Import proposal"
        crumbs={[{ label: "Change sets", href: "/admin/change-sets" }]}
      />

      <div className="cms-callout">
        <IconInfo size={15} />
        <span>
          Paste the JSON change set your agent exported. It stays staged and
          inert until you validate and apply it. <b>schemaVersion</b> and{" "}
          <b>idempotencyKey</b> are added automatically when omitted.
        </span>
      </div>

      <div className="cms-field cs-import-field">
        <label className="cms-label" htmlFor={textareaId}>
          Change-set JSON <span className="cms-required" aria-hidden="true">*</span>
        </label>
        <textarea
          id={textareaId}
          className={`cms-textarea cs-import-textarea${fieldError ? " is-error" : ""}`}
          value={text}
          spellCheck={false}
          rows={16}
          placeholder={SAMPLE_PROPOSAL}
          onChange={(event) => {
            setText(event.target.value);
            setFieldError(null);
            setPreview(null);
            setSubmitError(null);
          }}
          aria-invalid={fieldError ? true : undefined}
          aria-describedby={fieldError ? errorId : hintId}
          required
        />
        {fieldError ? (
          <p id={errorId} className="cms-error" role="alert">
            <IconAlert size={13} />
            {fieldError}
          </p>
        ) : (
          <p id={hintId} className="cms-hint">
            Supported now: text updates to existing stories and chapters. One
            operation per record, up to 25 operations.
          </p>
        )}
      </div>

      {preview ? (
        <div className="cs-import-preview" role="status">
          <p className="cs-import-preview-head">
            <IconCheck size={14} />
            Valid proposal &mdash; <b>{preview.label}</b>
          </p>
          <p className="cms-hint">
            {preview.operationCount}{" "}
            {preview.operationCount === 1 ? "operation" : "operations"}. Staging
            imports it without touching live content; you validate and apply on
            the next screen.
          </p>
        </div>
      ) : null}

      <div className="cms-form-foot">
        <button
          type="button"
          className="cms-btn is-primary"
          onClick={() => void stage()}
          disabled={submitting}
        >
          {submitting ? "Staging…" : "Stage change set"}
        </button>
        <button type="button" className="cms-btn" onClick={check} disabled={submitting}>
          Check proposal
        </button>
        <Link href="/admin/change-sets" className="cms-btn is-ghost">
          Cancel
        </Link>
        {submitError ? (
          <span className="cms-error cms-form-foot-spacer" role="alert">
            <IconAlert size={13} />
            {submitError}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ detail */

export function ChangeSetDetailView({ changeSetId }: { changeSetId: string }) {
  const [detail, setDetail] = useState<ChangeSetDetail | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | "validate" | "apply">(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmChecked, setConfirmChecked] = useState(false);

  const confirmId = useId();

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const next = await changeSetApi.get(changeSetId);
      setDetail(next);
    } catch (error) {
      setDetail(null);
      setLoadError(errorCopy(error));
    }
  }, [changeSetId]);

  useEffect(() => {
    let current = true;
    void changeSetApi.get(changeSetId).then(
      (next) => { if (current) setDetail(next); },
      (error) => {
        if (current) {
          setDetail(null);
          setLoadError(errorCopy(error));
        }
      },
    );
    return () => { current = false; };
  }, [changeSetId]);

  async function runValidate() {
    setBusy("validate");
    setActionError(null);
    setNotice(null);
    try {
      const next = await changeSetApi.validate(changeSetId);
      setDetail(next);
      setConfirmChecked(false);
      setNotice(
        next.validation?.ok
          ? "Validation passed. No conflicts — ready to apply."
          : "Validation found conflicts. Resolve them before applying.",
      );
    } catch (error) {
      setActionError(errorCopy(error));
    } finally {
      setBusy(null);
    }
  }

  async function runApply() {
    setBusy("apply");
    setActionError(null);
    setNotice(null);
    try {
      const next = await changeSetApi.apply(changeSetId);
      setDetail(next);
      setNotice("Change set applied. Live content updated.");
    } catch (error) {
      setActionError(errorCopy(error));
    } finally {
      setBusy(null);
    }
  }

  if (detail === undefined) {
    return (
      <div className="cms-content">
        <CmsTopbar
          title="Change set"
          crumbs={[{ label: "Change sets", href: "/admin/change-sets" }]}
        />
        <DetailSkeleton />
      </div>
    );
  }

  if (detail === null) {
    return (
      <div className="cms-content">
        <CmsTopbar
          title="Change set"
          crumbs={[{ label: "Change sets", href: "/admin/change-sets" }]}
        />
        <CmsEmpty
          title="Change set unavailable"
          actions={[{ href: "/admin/change-sets", label: "Back to change sets" }]}
        >
          {loadError ?? "This change set could not be loaded."}
        </CmsEmpty>
      </div>
    );
  }

  const status = detail.status;
  const validation = detail.validation ?? null;
  const canApply = status === "validated" && validation?.ok === true;
  const applyDisabled = !canApply || !confirmChecked || busy !== null;

  return (
    <div className="cms-content">
      <CmsTopbar
        title={detail.label}
        crumbs={[{ label: "Change sets", href: "/admin/change-sets" }]}
        actions={
          status !== "applied" && status !== "superseded" ? (
            <button
              type="button"
              className="cms-btn"
              onClick={() => void runValidate()}
              disabled={busy !== null}
            >
              {busy === "validate"
                ? "Validating…"
                : status === "validated"
                  ? "Re-validate"
                  : "Validate"}
            </button>
          ) : null
        }
      />

      <div className="cs-meta">
        <StatusPill status={status} />
        <span className="cs-meta-hint">{STATUS_HINT[status]}</span>
      </div>

      <dl className="cs-meta-grid">
        <MetaItem label="Operations" value={String(detail.operations.length)} />
        <MetaItem label="Schema" value={`v${detail.schemaVersion}`} />
        <MetaItem label="Created" value={formatMoment(detail.createdAt) ?? "—"} />
        {detail.validatedAt ? (
          <MetaItem label="Validated" value={formatMoment(detail.validatedAt)!} />
        ) : null}
        {detail.appliedAt ? (
          <MetaItem label="Applied" value={formatMoment(detail.appliedAt)!} />
        ) : null}
      </dl>

      <div className="cs-live" role="status">
        {notice ? (
          <p className={`cs-notice${validation && !validation.ok ? " is-warning" : " is-ok"}`}>
            {validation && !validation.ok ? <IconAlert size={14} /> : <IconCheck size={14} />}
            {notice}
          </p>
        ) : null}
      </div>

      {actionError ? (
        <p className="cms-error" role="alert">
          <IconAlert size={14} />
          {actionError}
        </p>
      ) : null}

      <ValidationSummary status={status} validation={validation} />

      <section className="cs-ops" aria-label="Proposed operations">
        {detail.operations
          .slice()
          .sort((a, b) => a.order - b.order)
          .map((operation) => (
            <OperationCard key={operation.id} operation={operation} status={status} />
          ))}
      </section>

      {status === "applied" ? (
        <AppliedResult detail={detail} />
      ) : status === "superseded" ? (
        <div className="cms-callout">
          <IconInfo size={15} />
          <span>
            This change set was superseded by a newer one and can no longer be
            applied.
          </span>
        </div>
      ) : (
        <ApplySection
          canApply={canApply}
          status={status}
          confirmId={confirmId}
          confirmChecked={confirmChecked}
          onConfirmChange={setConfirmChecked}
          applyDisabled={applyDisabled}
          busy={busy}
          onApply={() => void runApply()}
        />
      )}
    </div>
  );
}

function MetaItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="cs-meta-item">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="cs-detail-skel" aria-hidden="true">
      <span className="cs-skel cs-skel-meta" />
      <span className="cs-skel cs-skel-block" />
      <span className="cs-skel cs-skel-block" />
    </div>
  );
}

function ValidationSummary({
  status,
  validation,
}: {
  status: ChangeSetStatus;
  validation: ChangeSetDetail["validation"];
}) {
  if (status === "applied") {
    return null;
  }
  if (!validation) {
    return (
      <div className="cms-callout">
        <IconInfo size={15} />
        <span>
          Not validated yet. Run <b>Validate</b> to check every operation against
          live content and capture a before/after diff.
        </span>
      </div>
    );
  }
  if (validation.ok) {
    return (
      <div className="cs-summary is-ok">
        <IconCheck size={15} />
        <span>
          <b>No conflicts.</b> Every operation matches the current revision.
          Review the diff below, then apply.
        </span>
      </div>
    );
  }
  const distinct = [...new Set(validation.errors)];
  return (
    <div className="cs-summary is-warning">
      <IconAlert size={15} />
      <div>
        <b>
          {validation.errors.length}{" "}
          {validation.errors.length === 1 ? "conflict blocks" : "conflicts block"}{" "}
          apply.
        </b>
        <ul className="cs-summary-list">
          {distinct.map((code) => (
            <li key={code}>{describeCode(code)}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- operation */

function OperationCard({
  operation,
  status,
}: {
  operation: ChangeSetOperation;
  status: ChangeSetStatus;
}) {
  const diffs = fieldDiffs(operation);
  const prose = diffs.find((diff) => diff.isProse) ?? null;
  const metaDiffs = diffs.filter((diff) => !diff.isProse);
  const conflicts = operation.validation ?? [];
  const applied = status === "applied";

  return (
    <article className="cs-op">
      <header className="cs-op-head">
        <div className="cs-op-title">
          <span className="cs-op-order" aria-hidden="true">
            {operation.order + 1}
          </span>
          <div>
            <h2 className="cs-op-name">{operationTitle(operation)}</h2>
            <p className="cs-op-target">
              <span className="cs-op-kind">Update {operation.targetType}</span>
              <span className="meta-sep" aria-hidden="true">
                /
              </span>
              <code>{operation.targetId}</code>
            </p>
          </div>
        </div>
        <span className="cs-op-rev" title="Expected aggregate revision">
          rev {operation.expectedRevision}
          {applied && typeof operation.appliedRevision === "number"
            ? ` → ${operation.appliedRevision}`
            : ""}
        </span>
      </header>

      {conflicts.length > 0 ? (
        <div className="cs-op-conflicts" role="alert">
          {[...new Set(conflicts)].map((code) => (
            <p className="cms-error" key={code}>
              <IconAlert size={13} />
              {describeCode(code)}
            </p>
          ))}
        </div>
      ) : null}

      <SlugNote operation={operation} diffs={diffs} />
      <PublishingNote operation={operation} />

      <div className="cs-diff">
        {metaDiffs.map((diff) => (
          <FieldRow key={diff.key} diff={diff} />
        ))}
      </div>

      {prose ? <ProsePreview diff={prose} /> : null}
    </article>
  );
}

function FieldRow({ diff }: { diff: FieldDiff }) {
  return (
    <div className={`cs-field${diff.changed ? " is-changed" : ""}`}>
      <span className="cs-field-label">{diff.label}</span>
      <div className="cs-field-values">
        {diff.before !== null ? (
          <span className="cs-val is-before">
            <span className="cs-val-tag">Now</span>
            <span className="cs-val-text">{diff.before || <em>empty</em>}</span>
          </span>
        ) : null}
        <span className={`cs-val is-after${diff.changed ? "" : " is-same"}`}>
          <span className="cs-val-tag">{diff.changed ? "Proposed" : "Unchanged"}</span>
          <span className="cs-val-text">{diff.after || <em>empty</em>}</span>
        </span>
      </div>
    </div>
  );
}

function SlugNote({
  operation,
  diffs,
}: {
  operation: ChangeSetOperation;
  diffs: FieldDiff[];
}) {
  const slug = diffs.find((diff) => diff.key === "slug");
  if (!slug || !slug.changed || slug.before === null) return null;

  const before =
    operation.targetType === "story" ? `/stories/${slug.before}` : slug.before;
  const after =
    operation.targetType === "story" ? `/stories/${slug.after}` : slug.after;

  return (
    <div className="cms-callout is-warning cs-inline-note">
      <IconInfo size={15} />
      <span>
        The public slug changes from <code>{before}</code> to <code>{after}</code>
        . Existing links to the old URL will break.
      </span>
    </div>
  );
}

function PublishingNote({ operation }: { operation: ChangeSetOperation }) {
  if (operation.targetType !== "chapter") return null;
  const before = operation.before as { status?: string } | null | undefined;
  const state = before?.status;
  if (state !== "published" && state !== "scheduled") return null;

  return (
    <div className="cms-callout cs-inline-note">
      <IconInfo size={15} />
      <span>
        This chapter is <b>{state}</b>. Applying updates its live text only; its
        publication status and timestamp stay unchanged. Publishing and
        scheduling remain separate actions.
      </span>
    </div>
  );
}

function ProsePreview({ diff }: { diff: FieldDiff }) {
  const [showBefore, setShowBefore] = useState(false);
  const afterBlocks = useMemo(() => safeBlocks(diff.after), [diff.after]);
  const beforeBlocks = useMemo(
    () => (diff.before !== null ? safeBlocks(diff.before) : null),
    [diff.before],
  );

  return (
    <div className="cs-prose">
      <div className="cs-prose-head">
        <span className="cs-prose-title">
          <IconEye size={14} />
          {diff.changed ? "Proposed reading" : "Prose (unchanged)"}
        </span>
        {beforeBlocks && diff.changed ? (
          <button
            type="button"
            className="cms-btn is-ghost is-sm"
            aria-pressed={showBefore}
            onClick={() => setShowBefore((value) => !value)}
          >
            {showBefore ? "Hide current prose" : "Compare current prose"}
          </button>
        ) : null}
      </div>

      {showBefore && beforeBlocks ? (
        <div className="cs-prose-compare">
          <div className="cs-prose-pane">
            <p className="cs-prose-pane-tag">Now</p>
            <ProseRender blocks={beforeBlocks} raw={diff.before ?? ""} />
          </div>
          <div className="cs-prose-pane">
            <p className="cs-prose-pane-tag">Proposed</p>
            <ProseRender blocks={afterBlocks} raw={diff.after} />
          </div>
        </div>
      ) : (
        <ProseRender blocks={afterBlocks} raw={diff.after} />
      )}
    </div>
  );
}

function ProseRender({
  blocks,
  raw,
}: {
  blocks: ChapterBlock[] | null;
  raw: string;
}) {
  if (!blocks) {
    return <pre className="cs-prose-raw">{raw}</pre>;
  }
  return (
    <div className="cs-prose-reader">
      <ChapterProse blocks={blocks} />
    </div>
  );
}

function safeBlocks(markdown: string): ChapterBlock[] | null {
  try {
    return markdownToBlocks(markdown) as ChapterBlock[];
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------- apply */

function ApplySection({
  canApply,
  status,
  confirmId,
  confirmChecked,
  onConfirmChange,
  applyDisabled,
  busy,
  onApply,
}: {
  canApply: boolean;
  status: ChangeSetStatus;
  confirmId: string;
  confirmChecked: boolean;
  onConfirmChange: (value: boolean) => void;
  applyDisabled: boolean;
  busy: null | "validate" | "apply";
  onApply: () => void;
}) {
  return (
    <section className="cs-apply" aria-labelledby={`${confirmId}-title`}>
      <h2 id={`${confirmId}-title`} className="cs-apply-title">
        Apply to live content
      </h2>

      {canApply ? (
        <>
          <p className="cs-apply-copy">
            This writes the proposed text to live content in one atomic action
            and records the before and after states. It does <b>not</b> publish,
            schedule, republish, or change visibility.
          </p>
          <label className="cms-check cs-apply-check" htmlFor={confirmId}>
            <input
              id={confirmId}
              type="checkbox"
              checked={confirmChecked}
              onChange={(event) => onConfirmChange(event.target.checked)}
            />
            <span className="cms-check-name">
              I&rsquo;ve reviewed the diff and want to write these changes to live
              content.
            </span>
          </label>
        </>
      ) : (
        <p className="cs-apply-copy">
          {status === "validated"
            ? "Resolve the conflicts above and re-validate before applying."
            : "Validate the change set with no conflicts to enable apply."}
        </p>
      )}

      <div className="cms-form-foot">
        <button
          type="button"
          className="cms-btn is-primary"
          onClick={onApply}
          disabled={applyDisabled}
          aria-disabled={applyDisabled}
        >
          {busy === "apply" ? "Applying…" : "Apply change set"}
        </button>
      </div>
    </section>
  );
}

function AppliedResult({ detail }: { detail: ChangeSetDetail }) {
  const operations = detail.result?.operations ?? [];
  return (
    <section className="cs-apply" aria-label="Applied result">
      <div className="cs-summary is-ok">
        <IconCheck size={15} />
        <span>
          <b>Applied.</b> {operations.length}{" "}
          {operations.length === 1 ? "operation" : "operations"} written to live
          content{detail.appliedAt ? ` on ${formatMoment(detail.appliedAt)}` : ""}.
        </span>
      </div>
      {operations.length > 0 ? (
        <ul className="cs-result-list">
          {operations.map((op) => (
            <li key={op.operationId}>
              <IconChangeSet size={14} />
              <code>{op.operationId}</code>
              <span className="cs-result-rev">committed at revision {op.revision}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
