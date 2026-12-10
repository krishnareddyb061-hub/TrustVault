"""Filename sanitization, MIME/extension allowlisting, and magic-byte verification."""

import hashlib
import io
import re
import zipfile
from dataclasses import dataclass
from pathlib import PurePosixPath

from app.core.exceptions import BadRequestError

ALLOWED_EXTENSION_TO_MIME: dict[str, str] = {
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".txt": "text/plain",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}

_UNSAFE_FILENAME_CHARS_RE = re.compile(r"[^A-Za-z0-9._ -]+")
_MULTI_DOT_RE = re.compile(r"\.{2,}")


@dataclass(frozen=True, slots=True)
class ValidatedUpload:
    """Validated and inspected binary upload ready for private storage."""

    sanitized_filename: str
    extension: str
    mime_type: str
    file_size: int
    checksum_sha256: str
    content: bytes


def sanitize_filename(raw_filename: str | None) -> tuple[str, str]:
    """Strip paths, control characters, and traversal sequences from a user-supplied filename.

    Security: never use the returned filename to construct storage or filesystem paths;
    use it solely for display metadata and sanitized Content-Disposition headers.
    """
    if (
        not raw_filename
        or "\x00" in raw_filename
        or "%00" in raw_filename.lower()
        or any(ch in raw_filename for ch in ("\r", "\n", ";"))
    ):
        raise BadRequestError("Invalid or unsafe filename.")

    # Reject explicit path traversal segments before stripping directory prefixes.
    normalized_slashes = raw_filename.replace("\\", "/")
    if any(part == ".." for part in normalized_slashes.split("/")):
        raise BadRequestError("Invalid filename: path traversal is not allowed.")

    leaf_name = PurePosixPath(normalized_slashes).name
    # Remove control characters (CR/LF/tabs) to block HTTP header injection.
    cleaned = "".join(ch for ch in leaf_name if ord(ch) >= 32 and ord(ch) != 127)
    cleaned = _UNSAFE_FILENAME_CHARS_RE.sub("_", cleaned)
    cleaned = _MULTI_DOT_RE.sub(".", cleaned).strip(" .")

    if not cleaned or "." not in cleaned:
        raise BadRequestError("Filename must include an allowed file extension.")

    ext = PurePosixPath(cleaned).suffix.lower()
    if ext not in ALLOWED_EXTENSION_TO_MIME:
        raise BadRequestError(f"Unsupported file extension: '{ext}'.")

    if len(cleaned) > 255:
        stem = cleaned[: -len(ext)]
        cleaned = f"{stem[: 255 - len(ext)]}{ext}"

    return cleaned, ext


def _verify_file_signature(content: bytes, extension: str) -> None:
    """Verify binary magic bytes / container structure match the allowed file extension."""
    if extension == ".pdf":
        if not content.startswith(b"%PDF-"):
            raise BadRequestError("File content does not match PDF signature.")
        return

    if extension == ".png":
        if not content.startswith(b"\x89PNG\r\n\x1a\n"):
            raise BadRequestError("File content does not match PNG signature.")
        return

    if extension in (".jpg", ".jpeg"):
        if not content.startswith(b"\xff\xd8\xff"):
            raise BadRequestError("File content does not match JPEG signature.")
        return

    if extension in (".docx", ".xlsx"):
        if not content.startswith((b"PK\x03\x04", b"PK\x05\x06")):
            raise BadRequestError("File content does not match Office Open XML archive signature.")
        required_prefix = "word/" if extension == ".docx" else "xl/"
        try:
            with zipfile.ZipFile(io.BytesIO(content)) as archive:
                names = archive.namelist()
        except zipfile.BadZipFile as exc:
            raise BadRequestError("Uploaded Office document is not a valid ZIP archive.") from exc
        if "[Content_Types].xml" not in names or not any(
            name.startswith(required_prefix) for name in names
        ):
            raise BadRequestError(f"File content does not match valid {extension} structure.")
        return

    if extension == ".txt":
        if b"\x00" in content or content.startswith((b"MZ", b"\x7fELF")):
            raise BadRequestError("File content is not valid plain text.")
        try:
            content.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise BadRequestError("Plain text file must be valid UTF-8.") from exc
        return

    raise BadRequestError(f"Unsupported file extension: '{extension}'.")


def validate_and_inspect_upload(
    *,
    raw_filename: str | None,
    declared_content_type: str | None,
    content: bytes,
) -> ValidatedUpload:
    """Validate filename, extension, MIME type, non-empty size, signature, and SHA-256."""
    if len(content) == 0:
        raise BadRequestError("Uploaded file cannot be empty.")

    sanitized_name, ext = sanitize_filename(raw_filename)
    expected_mime = ALLOWED_EXTENSION_TO_MIME[ext]

    normalized_declared_mime = (
        declared_content_type.split(";", 1)[0].strip().lower()
        if declared_content_type
        else ""
    )
    if normalized_declared_mime != expected_mime:
        raise BadRequestError(
            f"MIME type '{normalized_declared_mime or 'unknown'}' does not match extension '{ext}'."
        )

    _verify_file_signature(content, ext)
    checksum = hashlib.sha256(content).hexdigest()

    return ValidatedUpload(
        sanitized_filename=sanitized_name,
        extension=ext,
        mime_type=expected_mime,
        file_size=len(content),
        checksum_sha256=checksum,
        content=content,
    )
