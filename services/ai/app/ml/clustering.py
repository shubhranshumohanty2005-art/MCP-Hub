"""Server clustering and typosquat suspect pair detection."""

from __future__ import annotations

import re

from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

from app.schemas import ClusterGroup, ClusterResponse, ClusterServerInput, TyposquatPair

# Common visual/ASCII confusable substitutions used in typosquatting attacks
_CONFUSABLES: dict[str, str] = {
    "0": "o",
    "1": "l",
    "3": "e",
    "4": "a",
    "5": "s",
    "7": "t",
    "8": "b",
    "а": "a",  # Cyrillic
    "е": "e",  # Cyrillic
    "о": "o",  # Cyrillic
    "р": "p",  # Cyrillic
    "с": "c",  # Cyrillic
    "х": "x",  # Cyrillic
    "і": "i",  # Cyrillic
}

_AFFIX_RE = re.compile(r"^(mcp[-_]?server[-_]?|server[-_]?|mcp[-_]?)|([-_]?mcp[-_]?server|[-_]?server|[-_]?mcp)$")


def _normalize_identifier(raw: str) -> str:
    lowered = raw.strip().lower()
    # Replace separators and strip common MCP boilerplate affixes
    lowered = re.sub(r"[\s_./]+", "-", lowered)
    stripped = _AFFIX_RE.sub("", lowered).strip("-")
    base = stripped or lowered
    # Normalize confusable glyphs and common multi-char homoglyphs
    mapped = "".join(_CONFUSABLES.get(ch, ch) for ch in base)
    mapped = mapped.replace("rn", "m").replace("vv", "w").replace("-", "")
    return mapped


def _levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, start=1):
        curr = [i]
        for j, cb in enumerate(b, start=1):
            cost = 0 if ca == cb else 1
            curr.append(min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost))
        prev = curr
    return prev[-1]


def normalized_name_similarity(a: str, b: str) -> float:
    na = _normalize_identifier(a)
    nb = _normalize_identifier(b)
    if not na and not nb:
        return 1.0
    max_len = max(len(na), len(nb))
    dist = _levenshtein(na, nb)
    return round(max(0.0, 1.0 - (dist / max_len)), 4)


def _jaccard(a: list[str] | None, b: list[str] | None) -> float:
    sa = {t.strip().lower() for t in (a or []) if t.strip()}
    sb = {t.strip().lower() for t in (b or []) if t.strip()}
    if not sa and not sb:
        return 0.0
    return len(sa & sb) / len(sa | sb)


class _UnionFind:
    def __init__(self, n: int) -> None:
        self.parent = list(range(n))

    def find(self, x: int) -> int:
        while self.parent[x] != x:
            self.parent[x] = self.parent[self.parent[x]]
            x = self.parent[x]
        return x

    def union(self, a: int, b: int) -> None:
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            self.parent[rb] = ra


def cluster_servers(
    servers: list[ClusterServerInput],
    distance_threshold: float = 0.35,
) -> ClusterResponse:
    n = len(servers)
    if n == 1:
        s = servers[0]
        return ClusterResponse(
            clusters=[ClusterGroup(clusterId="cluster-1", memberIds=[s.id], representativeName=s.name)],
            typosquatPairs=[],
        )

    docs = [
        f"{s.name} {s.slug} {s.description} {' '.join(s.toolNames or [])}".strip() or s.slug
        for s in servers
    ]
    vectorizer = TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True, min_df=1)
    matrix = vectorizer.fit_transform(docs)
    cos_sim = cosine_similarity(matrix)

    uf = _UnionFind(n)
    typosquats: list[TyposquatPair] = []

    for i in range(n):
        for j in range(i + 1, n):
            sem_sim = float(max(0.0, min(1.0, cos_sim[i, j])))
            tool_sim = _jaccard(servers[i].toolNames, servers[j].toolNames)
            has_tools = bool(servers[i].toolNames) and bool(servers[j].toolNames)
            combined_sim = (0.65 * sem_sim + 0.35 * tool_sim) if has_tools else sem_sim
            distance = 1.0 - combined_sim

            if distance <= distance_threshold:
                uf.union(i, j)

            # Typosquat check: compare normalized slug and name similarity
            slug_sim = normalized_name_similarity(servers[i].slug, servers[j].slug)
            display_sim = normalized_name_similarity(servers[i].name, servers[j].name)
            name_sim = max(slug_sim, display_sim)

            raw_slug_diff = servers[i].slug.strip().lower() != servers[j].slug.strip().lower()
            raw_name_diff = servers[i].name.strip().lower() != servers[j].name.strip().lower()
            is_distinct_raw = raw_slug_diff or raw_name_diff

            # Flag if raw names/slugs differ yet normalized edit/confusable similarity is high
            if is_distinct_raw and (
                name_sim >= 0.78
                or (name_sim >= 0.68 and sem_sim >= 0.25)
                or (name_sim == 1.0)  # Exact homoglyph/confusable collision!
            ):
                typosquats.append(
                    TyposquatPair(
                        sourceId=servers[i].id,
                        targetId=servers[j].id,
                        nameSimilarity=round(name_sim, 4),
                        semanticSimilarity=round(sem_sim, 4),
                    )
                )

    groups: dict[int, list[int]] = {}
    for idx in range(n):
        root = uf.find(idx)
        groups.setdefault(root, []).append(idx)

    clusters: list[ClusterGroup] = []
    for cluster_num, members in enumerate(groups.values(), start=1):
        rep = servers[members[0]]
        clusters.append(
            ClusterGroup(
                clusterId=f"cluster-{cluster_num}",
                memberIds=[servers[m].id for m in members],
                representativeName=rep.name,
            )
        )

    typosquats.sort(key=lambda p: (p.nameSimilarity, p.semanticSimilarity), reverse=True)
    return ClusterResponse(clusters=clusters, typosquatPairs=typosquats)
