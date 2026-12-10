"""In-memory sliding-window rate limiter with bounded bucket pruning."""

import threading
import time
from collections import defaultdict, deque

from app.core.exceptions import RateLimitExceededError


class SlidingWindowRateLimiter:
    """Thread-safe sliding-window counter keyed by client identifier."""

    def __init__(self, *, max_tracked_keys: int = 10000) -> None:
        self._lock = threading.Lock()
        self._attempts: dict[str, deque[float]] = defaultdict(deque)
        self._max_tracked_keys = max_tracked_keys

    def check_and_record(
        self,
        key: str,
        *,
        max_attempts: int,
        window_seconds: int,
    ) -> None:
        """Record an attempt and raise RateLimitExceededError if limit is exceeded."""
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            if len(self._attempts) >= self._max_tracked_keys and key not in self._attempts:
                stale_keys = [
                    k for k, q in self._attempts.items() if not q or q[-1] <= cutoff
                ]
                for stale_k in stale_keys:
                    del self._attempts[stale_k]

            bucket = self._attempts[key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= max_attempts:
                raise RateLimitExceededError()
            bucket.append(now)

    def reset(self) -> None:
        """Clear all recorded rate-limit buckets (used between tests)."""
        with self._lock:
            self._attempts.clear()


login_rate_limiter = SlidingWindowRateLimiter()
