"""Bounded LRU + TTL response cache for LLM completions."""

from __future__ import annotations

import hashlib
import json
import threading
import time
from collections import OrderedDict
from typing import Any


class BoundedTTLCache:
    """Thread-safe bounded LRU cache with monotonic TTL expiration and namespace invalidation."""

    def __init__(self, max_size: int = 256, ttl_seconds: float = 3600.0) -> None:
        self.max_size = max(1, max_size)
        self.ttl_seconds = max(0.0, ttl_seconds)
        self._store: OrderedDict[str, tuple[float, Any, str | None]] = OrderedDict()
        self._lock = threading.Lock()

    @staticmethod
    def make_key(namespace: str, payload: dict[str, Any]) -> str:
        serialized = json.dumps({"ns": namespace, "payload": payload}, sort_keys=True, ensure_ascii=False)
        return hashlib.sha256(serialized.encode("utf-8")).hexdigest()

    def get(self, key: str) -> Any | None:
        if self.ttl_seconds <= 0:
            return None
        now = time.monotonic()
        with self._lock:
            entry = self._store.get(key)
            if entry is None:
                return None
            expires_at, value, _namespace = entry
            if now >= expires_at:
                del self._store[key]
                return None
            self._store.move_to_end(key)
            return value

    def set(self, key: str, value: Any, *, namespace: str | None = None) -> None:
        if self.ttl_seconds <= 0:
            return
        expires_at = time.monotonic() + self.ttl_seconds
        with self._lock:
            if key in self._store:
                self._store.move_to_end(key)
            self._store[key] = (expires_at, value, namespace)
            while len(self._store) > self.max_size:
                self._store.popitem(last=False)

    def invalidate_namespace(self, namespace: str) -> int:
        """Remove all cached entries belonging to a specific task namespace."""
        with self._lock:
            keys = [k for k, (_exp, _val, ns) in self._store.items() if ns == namespace]
            for k in keys:
                del self._store[k]
            return len(keys)

    def clear(self) -> None:
        with self._lock:
            self._store.clear()

    def __len__(self) -> int:
        with self._lock:
            return len(self._store)
