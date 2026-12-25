"""Finding explanation service backed by the hardened LLM layer."""

from __future__ import annotations

from app.llm.client import LLMClient
from app.llm.prompts import build_explain_messages
from app.llm.validators import validate_explain_output
from app.schemas import ExplainRequest, ExplainResponse


async def explain_finding(request: ExplainRequest, llm_client: LLMClient) -> ExplainResponse:
    owasp_llm = list(request.owaspLlm or [])
    cve_ids = list(request.cveIds or [])
    allowed_citations = {request.findingId, *owasp_llm, *cve_ids}

    messages = build_explain_messages(
        finding_id=request.findingId,
        title=request.title,
        category=request.category,
        severity=request.severity,
        description=request.description,
        evidence=request.evidence,
        owasp_llm=owasp_llm,
        cve_ids=cve_ids,
    )

    completion = await llm_client.complete_json(namespace="explain", messages=messages, task="explain")
    explanation, remediation, citations = validate_explain_output(
        completion.content,
        allowed_citations=allowed_citations,
        finding_id=request.findingId,
    )

    return ExplainResponse(
        findingId=request.findingId,
        explanation=explanation,
        remediation=remediation,
        citations=citations,
        modelUsed=completion.model_used,
    )
