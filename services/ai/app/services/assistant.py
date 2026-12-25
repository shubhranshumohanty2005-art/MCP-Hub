"""Grounded RAG assistant service with explicit missing-evidence detection."""

from __future__ import annotations

from app.llm.client import LLMClient
from app.llm.prompts import build_assistant_messages
from app.llm.validators import OWASP_LLM_2025_URLS, validate_assistant_output
from app.schemas import AssistantRequest, AssistantResponse, Citation

_UNSCANNED_STATUSES = {"pending_scan", "scanning", "archived"}


def build_allowed_citations(request: AssistantRequest) -> dict[str, Citation]:
    """Construct the closed set of valid, grounded citations from supplied request evidence."""
    allowed: dict[str, Citation] = {}

    if request.serverId:
        server_name = request.serverContext.name if request.serverContext and request.serverContext.name else None
        allowed[request.serverId] = Citation(
            id=request.serverId,
            type="server",
            label=server_name or request.serverId,
            url=None,
        )

    for finding in request.findings or []:
        allowed[finding.id] = Citation(
            id=finding.id,
            type="finding",
            label=f"[{finding.severity}] {finding.title}",
            url=None,
        )
        for cve_id in finding.cveIds or []:
            cve_clean = cve_id.strip()
            if cve_clean and cve_clean not in allowed:
                allowed[cve_clean] = Citation(
                    id=cve_clean,
                    type="cve",
                    label=cve_clean,
                    url=f"https://nvd.nist.gov/vuln/detail/{cve_clean}",
                )
        for owasp_id in finding.owaspLlm or []:
            owasp_clean = owasp_id.strip()
            if owasp_clean in OWASP_LLM_2025_URLS and owasp_clean not in allowed:
                allowed[owasp_clean] = Citation(
                    id=owasp_clean,
                    type="doc",
                    label=f"OWASP {owasp_clean}",
                    url=OWASP_LLM_2025_URLS[owasp_clean],
                )

    return allowed


def assess_evidence_completeness(request: AssistantRequest) -> tuple[bool, str | None]:
    """Explicitly report missing server/scan evidence so the assistant never overclaims safety."""
    missing: list[str] = []

    if request.serverContext is None:
        missing.append("server metadata/context (status, riskScore, capabilities)")
    else:
        ctx = request.serverContext
        if ctx.status is None:
            missing.append("server status")
        elif ctx.status.lower() in _UNSCANNED_STATUSES:
            missing.append(f"completed security scan (current status: {ctx.status})")
        if ctx.riskScore is None:
            missing.append("riskScore")
        if ctx.capabilities is None:
            missing.append("declared/inferred capabilities")

    if request.findings is None:
        missing.append("scan findings list")
    elif len(request.findings) == 0 and request.serverContext is None:
        missing.append("any finding records")

    if not missing:
        return True, None
    return False, f"Incomplete evidence: missing {', '.join(missing)}. Review full scan results before deployment."


async def ask_assistant(request: AssistantRequest, llm_client: LLMClient) -> AssistantResponse:
    allowed_citations = build_allowed_citations(request)
    evidence_complete, missing_note = assess_evidence_completeness(request)

    server_ctx_dict = request.serverContext.model_dump(exclude_none=True) if request.serverContext else None
    findings_list = [f.model_dump(exclude_none=True) for f in (request.findings or [])]

    messages = build_assistant_messages(
        question=request.question,
        server_id=request.serverId,
        server_context=server_ctx_dict,
        findings=findings_list,
        allowed_citation_ids=list(allowed_citations.keys()),
        missing_evidence_note=missing_note,
    )

    completion = await llm_client.complete_json(namespace="assistant", messages=messages, task="assistant")
    answer, citations = validate_assistant_output(
        completion.content,
        allowed_citations=allowed_citations,
    )

    # Ensure missing-evidence caveat is visibly communicated if LLM forgot to note it
    if (
        not evidence_complete
        and missing_note
        and "missing" not in answer.lower()
        and "incomplete" not in answer.lower()
    ):
        answer = f"{answer}\n\nNote: {missing_note}"

    return AssistantResponse(
        answer=answer,
        citations=citations,
        evidenceComplete=evidence_complete,
        missingEvidenceNote=missing_note,
        modelUsed=completion.model_used,
    )
