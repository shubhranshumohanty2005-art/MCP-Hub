import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, Bot, ExternalLink, Send, Sparkles } from "lucide-react";
import { useAssistantChat } from "../../lib/api/hooks";
import type { AssistantResponse } from "../../lib/api/types";
import { ApiError } from "../../lib/api/client";
import { isSafeHttpUrl } from "../../lib/format";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  response?: AssistantResponse;
  error?: string;
}

const SUGGESTIONS = [
  "Which servers currently have critical poisoning findings?",
  "Summarize open drift alerts and their root causes.",
  "Why does the finance agent block network egress tools?",
];

export function AssistantPage() {
  const navigate = useNavigate();
  const chatMutation = useAssistantChat();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState("");
  const [serverId, setServerId] = useState("");

  const sendQuestion = async (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed.length < 3 || chatMutation.isPending) return;
    setQuestion("");

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      content: trimmed,
    };
    setMessages((prev) => [...prev, userMsg]);

    try {
      const res = await chatMutation.mutateAsync({
        question: trimmed,
        serverId: serverId.trim() || undefined,
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: res.answer,
          response: res,
        },
      ]);
    } catch (err: unknown) {
      const errText =
        err instanceof ApiError
          ? `${err.message} (requestId: ${err.requestId})`
          : err instanceof Error
            ? err.message
            : "Assistant service unavailable.";
      setMessages((prev) => [
        ...prev,
        { id: `e-${Date.now()}`, role: "assistant", content: "", error: errText },
      ]);
    }
  };

  const handleCitation = (citation: AssistantResponse["citations"][number]) => {
    if (citation.type === "server") {
      navigate(`/app/servers/${encodeURIComponent(citation.id)}`);
      return;
    }
    if (citation.type === "finding") {
      navigate(`/app/traces?tab=findings`);
      return;
    }
    if (citation.url && isSafeHttpUrl(citation.url)) {
      window.open(citation.url, "_blank", "noopener,noreferrer");
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendQuestion(question);
  };

  return (
    <div className="stack-4" style={{ maxWidth: 980 }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Security RAG Assistant</h1>
          <p className="page-header-subtitle">
            Grounded answers citing verified MCP Hub findings, servers, and CVEs. Missing evidence
            is explicitly flagged.
          </p>
        </div>
        <input
          className="input mono"
          style={{ width: 220 }}
          placeholder="Optional serverId scope…"
          value={serverId}
          onChange={(e) => setServerId(e.target.value)}
          aria-label="Scope assistant to server ID"
        />
      </div>

      <div
        className="card stack-4"
        style={{ minHeight: 460, display: "flex", flexDirection: "column" }}
      >
        <div className="stack-3" style={{ flex: 1 }}>
          {messages.length === 0 ? (
            <div
              className="stack-4"
              style={{ padding: "32px 12px", alignItems: "center", textAlign: "center" }}
            >
              <div className="state-panel-icon" aria-hidden="true">
                <Bot size={20} />
              </div>
              <div className="stack-2">
                <h2 className="section-title">Ask about your MCP security posture</h2>
                <p className="text-muted" style={{ maxWidth: 460 }}>
                  Responses never invent evidence — every claim cites indexed scan findings, CVEs,
                  or policy documentation.
                </p>
              </div>
              <div className="row-wrap" style={{ justifyContent: "center" }}>
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void sendQuestion(s)}
                  >
                    <Sparkles size={12} aria-hidden="true" />
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={msg.role === "user" ? "card-raised" : "card"}
                style={{
                  alignSelf: msg.role === "user" ? "flex-end" : "stretch",
                  maxWidth: msg.role === "user" ? "82%" : "100%",
                }}
              >
                <div className="text-xs text-muted" style={{ marginBottom: 4, fontWeight: 600 }}>
                  {msg.role === "user"
                    ? "You"
                    : `Assistant${msg.response ? ` · ${msg.response.modelUsed}` : ""}`}
                </div>

                {msg.error ? (
                  <div className="callout danger" role="alert">
                    <AlertTriangle size={14} aria-hidden="true" />
                    <span>{msg.error}</span>
                  </div>
                ) : (
                  <p style={{ whiteSpace: "pre-wrap" }}>{msg.content}</p>
                )}

                {msg.response && !msg.response.evidenceComplete ? (
                  <div className="callout warning" style={{ marginTop: 10 }}>
                    <AlertTriangle size={14} aria-hidden="true" />
                    <div>
                      <strong>Incomplete evidence:</strong>{" "}
                      {msg.response.missingEvidenceNote ||
                        "Some details requested could not be verified from indexed findings or documentation."}
                    </div>
                  </div>
                ) : null}

                {msg.response && msg.response.citations.length > 0 ? (
                  <div className="row-wrap" style={{ marginTop: 10 }}>
                    <span className="text-xs text-muted">Citations:</span>
                    {msg.response.citations.map((cit) => (
                      <button
                        key={`${cit.type}-${cit.id}`}
                        type="button"
                        className="btn btn-sm"
                        onClick={() => handleCitation(cit)}
                      >
                        <span className="text-xs mono text-muted">{cit.type.toUpperCase()}</span>
                        <span>{cit.label}</span>
                        {cit.type === "cve" || cit.url ? (
                          <ExternalLink size={11} aria-hidden="true" />
                        ) : null}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>

        <form
          onSubmit={handleSubmit}
          className="row"
          style={{ gap: 8, paddingTop: 12, borderTop: "1px solid var(--border-default)" }}
        >
          <input
            className="input"
            placeholder="Ask a question about MCP servers, vulnerabilities, or policies…"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            disabled={chatMutation.isPending}
            aria-label="Ask security assistant"
          />
          <button
            type="submit"
            className="btn btn-primary"
            disabled={chatMutation.isPending || question.trim().length < 3}
          >
            <Send size={14} aria-hidden="true" />
            {chatMutation.isPending ? "Thinking…" : "Ask"}
          </button>
        </form>
      </div>
    </div>
  );
}
