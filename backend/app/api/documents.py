"""Document upload and metadata API endpoints."""

import uuid

from fastapi import APIRouter, Depends, File, Form, Request, UploadFile, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.api.deps import (
    get_client_ip,
    get_current_user,
    get_storage_backend,
    get_user_agent,
    require_csrf,
)
from app.core.config import get_settings
from app.core.database import get_db
from app.core.exceptions import PayloadTooLargeError
from app.core.logging import request_id_ctx
from app.models.document import Document
from app.models.user import User
from app.schemas.document import (
    DocumentMetadataResponse,
    DocumentPermissionsResponse,
    OwnedDocumentsResponse,
)
from app.services.authz_service import AuthorizationService
from app.services.document_service import DocumentService
from app.storage.r2_client import StorageBackend

router = APIRouter(prefix="/api/documents", tags=["Documents"])

_UPLOAD_CHUNK_SIZE = 65536


def _to_metadata_response(
    doc: Document,
    *,
    access_level: str,
    active_share_count: int = 0,
) -> DocumentMetadataResponse:
    return DocumentMetadataResponse(
        id=doc.id,
        owner_id=doc.owner_id,
        title=doc.title,
        original_filename=doc.original_filename,
        mime_type=doc.mime_type,
        file_size=doc.file_size,
        checksum_sha256=doc.checksum_sha256,
        access_level=access_level,
        active_share_count=active_share_count,
        created_at=doc.created_at,
        updated_at=doc.updated_at,
    )


async def _read_bounded_upload(upload: UploadFile, max_bytes: int) -> bytes:
    """Read uploaded stream in chunks and abort immediately if size exceeds max_bytes."""
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await upload.read(_UPLOAD_CHUNK_SIZE)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise PayloadTooLargeError(
                f"Uploaded file exceeds maximum allowed size of {max_bytes} bytes."
            )
        chunks.append(chunk)
    return b"".join(chunks)


@router.post(
    "/upload",
    response_model=DocumentMetadataResponse,
    status_code=status.HTTP_201_CREATED,
)
async def upload_document(
    request: Request,
    file: UploadFile = File(...),
    title: str | None = Form(default=None),
    current_user: User = Depends(get_current_user),
    _csrf: None = Depends(require_csrf),
    db: Session = Depends(get_db),
    storage: StorageBackend = Depends(get_storage_backend),
) -> DocumentMetadataResponse:
    """Validate and upload a private document to Cloudflare R2."""
    settings = get_settings()
    try:
        content = await _read_bounded_upload(file, settings.max_upload_size_bytes)
    finally:
        await file.close()

    doc = DocumentService.upload_document(
        db,
        storage,
        actor=current_user,
        raw_filename=file.filename,
        declared_content_type=file.content_type,
        content=content,
        title=title,
        ip_address=get_client_ip(request),
        user_agent=get_user_agent(request),
        request_id=request_id_ctx.get(),
    )
    return _to_metadata_response(doc, access_level="owner")


@router.get("/owned", response_model=OwnedDocumentsResponse)
def list_owned_documents(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> OwnedDocumentsResponse:
    """List private documents owned by the authenticated user."""
    docs_with_counts = DocumentService.list_owned_documents_with_share_counts(
        db,
        actor=current_user,
    )
    items = [
        _to_metadata_response(doc, access_level="owner", active_share_count=share_count)
        for doc, share_count in docs_with_counts
    ]
    return OwnedDocumentsResponse(items=items, total=len(items))


@router.get("/{document_id}/metadata", response_model=DocumentMetadataResponse)
def get_document_metadata(
    document_id: uuid.UUID,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentMetadataResponse:
    """Retrieve document metadata after backend ownership/share authorization."""
    doc, access_level = DocumentService.get_document_metadata(
        db,
        actor=current_user,
        document_id=document_id,
        ip_address=get_client_ip(request),
        user_agent=get_user_agent(request),
        request_id=request_id_ctx.get(),
    )
    return _to_metadata_response(doc, access_level=access_level)


def _stream_response(
    *,
    doc: Document,
    stream,
    disposition: str,
) -> StreamingResponse:
    return StreamingResponse(
        stream,
        media_type=doc.mime_type,
        headers={
            "Content-Disposition": f'{disposition}; filename="{doc.original_filename}"',
            "Content-Length": str(doc.file_size),
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store, private",
            "Content-Security-Policy": "default-src 'none'; sandbox",
        },
    )


@router.get("/{document_id}/permissions", response_model=DocumentPermissionsResponse)
def get_document_permissions(
    document_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DocumentPermissionsResponse:
    """Return effective permissions for the authenticated user on a document."""
    (
        doc,
        access_level,
        can_view,
        can_download,
        can_print,
        can_copy,
    ) = AuthorizationService.resolve_effective_permissions(
        db,
        actor=current_user,
        document_id=document_id,
    )
    return DocumentPermissionsResponse(
        document_id=doc.id,
        access_level=access_level,
        can_view=can_view,
        can_download=can_download,
        can_print=can_print,
        can_copy=can_copy,
    )


@router.get("/{document_id}/preview")
@router.get("/{document_id}/view")
def view_document(
    document_id: uuid.UUID,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    storage: StorageBackend = Depends(get_storage_backend),
) -> StreamingResponse:
    """Stream document inline after backend permission verification."""
    doc, _access_level, stream = DocumentService.open_authorized_document_stream(
        db,
        storage,
        actor=current_user,
        document_id=document_id,
        mode="view",
        ip_address=get_client_ip(request),
        user_agent=get_user_agent(request),
        request_id=request_id_ctx.get(),
    )
    return _stream_response(doc=doc, stream=stream, disposition="inline")


@router.get("/{document_id}/download")
def download_document(
    document_id: uuid.UUID,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    storage: StorageBackend = Depends(get_storage_backend),
) -> StreamingResponse:
    """Stream document as an attachment after verifying owner, download share, or admin access."""
    doc, _access_level, stream = DocumentService.open_authorized_document_stream(
        db,
        storage,
        actor=current_user,
        document_id=document_id,
        mode="download",
        ip_address=get_client_ip(request),
        user_agent=get_user_agent(request),
        request_id=request_id_ctx.get(),
    )
    return _stream_response(doc=doc, stream=stream, disposition="attachment")


@router.delete("/{document_id}", status_code=status.HTTP_200_OK)
def delete_document(
    document_id: uuid.UUID,
    request: Request,
    current_user: User = Depends(get_current_user),
    _csrf: None = Depends(require_csrf),
    db: Session = Depends(get_db),
    storage: StorageBackend = Depends(get_storage_backend),
) -> dict[str, str]:
    """Delete a document from private storage and soft-delete metadata (owner/admin only)."""
    DocumentService.delete_document(
        db,
        storage,
        actor=current_user,
        document_id=document_id,
        ip_address=get_client_ip(request),
        user_agent=get_user_agent(request),
        request_id=request_id_ctx.get(),
    )
    return {"message": "Document deleted successfully."}
