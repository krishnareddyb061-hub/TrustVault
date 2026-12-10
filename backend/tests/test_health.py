"""Initial API tests verifying FastAPI and PostgreSQL health endpoints using HTTPX."""

import httpx
import pytest


@pytest.mark.anyio
async def test_home_returns_running_message(async_client: httpx.AsyncClient) -> None:
    """GET / should return the running status message."""
    response = await async_client.get("/")

    assert response.status_code == 200
    assert response.json() == {"message": "TrustVault API is running"}


@pytest.mark.anyio
@pytest.mark.integration
async def test_health_confirms_database_connection(
    async_client: httpx.AsyncClient,
) -> None:
    """GET /health should return 200 healthy when PostgreSQL is reachable."""
    response = await async_client.get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "healthy", "database": "connected"}
