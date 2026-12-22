import { useState, type FormEvent } from "react";
import { AlertTriangle } from "lucide-react";
import { Modal } from "../../components/Modal";
import { useReviewServer } from "../../lib/api/hooks";
import { ApiError } from "../../lib/api/client";

export type ReviewAction = "approve" | "reject" | "revoke";

const ACTION_META: Record<ReviewAction, { title: string; cta: string; btnClass: string }> = {
  approve: { title: "Approve Server Version", cta: "Approve Version", btnClass: "btn-success" },
  reject: { title: "Reject Server Version", cta: "Reject Version", btnClass: "btn-danger" },
  revoke: { title: "Revoke Server Version", cta: "Revoke Immediately", btnClass: "btn-danger" },
};

export function ReviewModal({
  open,
  serverId,
  versionId,
  action,
  onClose,
}: {
  open: boolean;
  serverId: string;
  versionId: string;
  action: ReviewAction;
  onClose: () => void;
}) {
  const reviewMutation = useReviewServer(serverId);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const meta = ACTION_META[action];

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (reason.trim().length < 3) {
      setError("A review reason of at least 3 characters is required for the audit chain.");
      return;
    }
    try {
      await reviewMutation.mutateAsync({
        versionId,
        action,
        reason: reason.trim(),
      });
      setReason("");
      onClose();
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setError(`${err.message} (requestId: ${err.requestId})`);
      } else {
        setError(err instanceof Error ? err.message : "Failed to submit review decision.");
      }
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={meta.title}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            form="review-server-form"
            className={`btn ${meta.btnClass}`}
            disabled={reviewMutation.isPending}
          >
            {reviewMutation.isPending ? "Saving…" : meta.cta}
          </button>
        </>
      }
    >
      <form id="review-server-form" className="stack-3" onSubmit={(e) => void handleSubmit(e)}>
        {error ? (
          <div className="callout danger" role="alert">
            <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
            <span>{error}</span>
          </div>
        ) : null}

        <p className="text-muted">
          Version <code className="text-mono-sm">{versionId}</code> will be transitioned to{" "}
          <strong>
            {action === "approve" ? "approved" : action === "reject" ? "rejected" : "revoked"}
          </strong>
          . This decision is recorded in the immutable SHA-256 audit log.
        </p>

        <div className="field">
          <label className="field-label" htmlFor="review-reason">
            Review Reason *
          </label>
          <textarea
            id="review-reason"
            className="textarea"
            required
            minLength={3}
            maxLength={1000}
            placeholder="Document why this version is being approved, rejected, or revoked…"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
      </form>
    </Modal>
  );
}
