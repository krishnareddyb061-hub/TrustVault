"""Domain exceptions and centralized FastAPI error handlers."""

import logging

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.logging import get_logger, request_id_ctx

logger = get_logger("trustvault.errors")


class TrustVaultError(Exception):
    """Base exception for all controlled TrustVault domain errors."""

    status_code: int = status.HTTP_500_INTERNAL_SERVER_ERROR
    code: str = "INTERNAL_SERVER_ERROR"
    message: str = "An unexpected error occurred."

    def __init__(self, message: str | None = None, *, code: str | None = None) -> None:
        if message is not None:
            self.message = message
        if code is not None:
            self.code = code
        super().__init__(self.message)


class AuthenticationError(TrustVaultError):
    status_code = status.HTTP_401_UNAUTHORIZED
    code = "AUTHENTICATION_REQUIRED"
    message = "Authentication is required."


class InvalidCredentialsError(AuthenticationError):
    code = "INVALID_CREDENTIALS"
    message = "Invalid email or password."


class AuthorizationError(TrustVaultError):
    status_code = status.HTTP_403_FORBIDDEN
    code = "AUTHORIZATION_DENIED"
    message = "You do not have permission to perform this action."


class CSRFValidationError(AuthorizationError):
    code = "CSRF_VALIDATION_FAILED"
    message = "CSRF validation failed."


class BadRequestError(TrustVaultError):
    status_code = status.HTTP_400_BAD_REQUEST
    code = "BAD_REQUEST"
    message = "Invalid request."


class ConflictError(TrustVaultError):
    status_code = status.HTTP_409_CONFLICT
    code = "CONFLICT"
    message = "Resource state conflict."


class NotFoundError(TrustVaultError):
    status_code = status.HTTP_404_NOT_FOUND
    code = "RESOURCE_NOT_FOUND"
    message = "Requested resource was not found."


class PayloadTooLargeError(TrustVaultError):
    status_code = status.HTTP_413_CONTENT_TOO_LARGE
    code = "PAYLOAD_TOO_LARGE"
    message = "Uploaded file exceeds maximum allowed size."


class StorageError(TrustVaultError):
    status_code = status.HTTP_502_BAD_GATEWAY
    code = "STORAGE_ERROR"
    message = "Document storage operation failed."


class RateLimitExceededError(TrustVaultError):
    status_code = status.HTTP_429_TOO_MANY_REQUESTS
    code = "RATE_LIMIT_EXCEEDED"
    message = "Too many requests. Please try again later."


def _error_response(status_code: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={
            "error": {
                "code": code,
                "message": message,
                "request_id": request_id_ctx.get(),
            }
        },
    )


def register_exception_handlers(app: FastAPI) -> None:
    """Attach centralized exception handlers so internal details never leak."""

    @app.exception_handler(TrustVaultError)
    async def handle_domain_error(_request: Request, exc: TrustVaultError) -> JSONResponse:
        return _error_response(exc.status_code, exc.code, exc.message)

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        logger.info(
            "Request validation failed",
            extra={"extra_fields": {"error_count": len(exc.errors())}},
        )
        return _error_response(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "VALIDATION_ERROR",
            "Request input failed validation.",
        )

    @app.exception_handler(StarletteHTTPException)
    async def handle_http_exception(
        _request: Request, exc: StarletteHTTPException
    ) -> JSONResponse:
        detail = exc.detail if isinstance(exc.detail, str) else "Request failed."
        return _error_response(exc.status_code, "HTTP_ERROR", detail)

    @app.exception_handler(Exception)
    async def handle_unexpected_error(_request: Request, exc: Exception) -> JSONResponse:
        logger.log(
            logging.ERROR,
            "Unhandled server exception",
            exc_info=exc,
        )
        return _error_response(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            "INTERNAL_SERVER_ERROR",
            "An unexpected internal error occurred.",
        )
