"""Private object storage adapters package."""

from app.storage.r2_client import R2StorageClient, StorageBackend, get_r2_storage_client

__all__ = ["R2StorageClient", "StorageBackend", "get_r2_storage_client"]
