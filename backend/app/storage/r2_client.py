"""Private Cloudflare R2 S3-compatible object storage adapter."""

from collections.abc import Iterator
from functools import lru_cache
from typing import Protocol

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

from app.core.config import get_settings
from app.core.exceptions import StorageError
from app.core.logging import get_logger

logger = get_logger("trustvault.storage")

_STREAM_CHUNK_SIZE = 65536


class StorageBackend(Protocol):
    """Protocol for private binary object storage backends."""

    @property
    def bucket_name(self) -> str:
        """Return target private bucket name."""
        ...

    def put_object(self, *, storage_key: str, content: bytes, content_type: str) -> None:
        """Upload binary content under an opaque private storage key."""
        ...

    def open_stream(self, *, storage_key: str) -> Iterator[bytes]:
        """Open a chunked byte stream for an object stored under storage_key."""
        ...

    def delete_object(self, *, storage_key: str) -> None:
        """Delete an object by opaque storage key."""
        ...


class R2StorageClient:
    """Backend-only client for private Cloudflare R2 buckets using S3v4 API."""

    def __init__(
        self,
        *,
        bucket_name: str,
        endpoint_url: str,
        access_key_id: str,
        secret_access_key: str,
        region_name: str = "auto",
    ) -> None:
        if not all([bucket_name, endpoint_url, access_key_id, secret_access_key]):
            raise StorageError("Private R2 object storage is not configured.")
        self._bucket_name = bucket_name
        self._client = boto3.client(
            "s3",
            endpoint_url=endpoint_url,
            aws_access_key_id=access_key_id,
            aws_secret_access_key=secret_access_key,
            region_name=region_name,
            config=Config(
                signature_version="s3v4",
                connect_timeout=10,
                read_timeout=30,
                retries={"max_attempts": 2, "mode": "standard"},
            ),
        )

    @property
    def bucket_name(self) -> str:
        return self._bucket_name

    def put_object(self, *, storage_key: str, content: bytes, content_type: str) -> None:
        """Store an object privately in R2 (never sets public ACLs or generates public URLs)."""
        try:
            self._client.put_object(
                Bucket=self._bucket_name,
                Key=storage_key,
                Body=content,
                ContentType=content_type,
            )
        except (BotoCoreError, ClientError) as exc:
            logger.error(
                "R2 put_object failed",
                extra={"extra_fields": {"error_type": type(exc).__name__}},
            )
            raise StorageError("Failed to persist document in private storage.") from exc

    def open_stream(self, *, storage_key: str) -> Iterator[bytes]:
        """Open a backend-proxied R2 byte stream (never returns presigned or public URLs)."""
        try:
            response = self._client.get_object(
                Bucket=self._bucket_name,
                Key=storage_key,
            )
            body = response["Body"]
        except (BotoCoreError, ClientError, KeyError) as exc:
            logger.error(
                "R2 get_object failed",
                extra={"extra_fields": {"error_type": type(exc).__name__}},
            )
            raise StorageError("Failed to retrieve document from private storage.") from exc

        def _chunk_generator() -> Iterator[bytes]:
            try:
                while True:
                    chunk = body.read(_STREAM_CHUNK_SIZE)
                    if not chunk:
                        break
                    yield chunk
            finally:
                body.close()

        return _chunk_generator()

    def delete_object(self, *, storage_key: str) -> None:
        """Delete an object from R2 (used for compensating rollback or document deletion)."""
        try:
            self._client.delete_object(
                Bucket=self._bucket_name,
                Key=storage_key,
            )
        except (BotoCoreError, ClientError) as exc:
            logger.error(
                "R2 delete_object failed",
                extra={"extra_fields": {"error_type": type(exc).__name__}},
            )
            raise StorageError("Failed to delete document from private storage.") from exc


@lru_cache
def get_r2_storage_client() -> R2StorageClient:
    """Return cached backend-only Cloudflare R2 client from validated settings."""
    settings = get_settings()
    return R2StorageClient(
        bucket_name=settings.r2_bucket_name,
        endpoint_url=settings.r2_endpoint_url,
        access_key_id=settings.r2_access_key_id.get_secret_value(),
        secret_access_key=settings.r2_secret_access_key.get_secret_value(),
        region_name=settings.r2_region,
    )
