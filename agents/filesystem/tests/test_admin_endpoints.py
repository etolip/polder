"""The admin endpoints (/api/run, /api/rebuild-index) fail closed without a configured key."""

from __future__ import annotations

from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from polder_agent_filesystem.config import EmbeddingsConfig, MediaConfig, Settings
from polder_agent_filesystem.server.app import create_app
from polder_agent_filesystem.storage.database import Database

ENDPOINTS = ("/api/run", "/api/rebuild-index")


def _client(tmp_path, api_key: str) -> tuple[TestClient, Database]:
    settings = Settings()
    settings.server.api_key = api_key
    settings.media = MediaConfig(dir=str(tmp_path / "media"))
    settings.embeddings = EmbeddingsConfig(index_dir=str(tmp_path))
    db = Database(":memory:")
    db.initialize()
    spawned: list[object] = []

    async def job() -> None:
        return None

    scheduler = SimpleNamespace(
        is_running=False,
        spawn=lambda coro: (spawned.append(coro), coro.close()),
        run_pipeline_job=job,
        _rebuild_index_in_subprocess=job,
    )
    return TestClient(create_app(settings, db, scheduler)), db  # type: ignore[arg-type]


@pytest.mark.parametrize("path", ENDPOINTS)
def test_disabled_without_a_configured_key(tmp_path, path):
    client, db = _client(tmp_path, api_key="")
    with client:
        res = client.post(path, headers={"X-API-Key": ""})
    db.close()
    assert res.status_code == 403
    assert "disabled" in res.json()["detail"]


@pytest.mark.parametrize("path", ENDPOINTS)
@pytest.mark.parametrize("header", [None, "wrong-key"])
def test_wrong_or_missing_key_is_rejected(tmp_path, path, header):
    client, db = _client(tmp_path, api_key="test-key-not-a-secret")
    headers = {"X-API-Key": header} if header is not None else {}
    with client:
        res = client.post(path, headers=headers)
    db.close()
    assert res.status_code == 401


@pytest.mark.parametrize("path", ENDPOINTS)
def test_correct_key_starts_the_job(tmp_path, path):
    client, db = _client(tmp_path, api_key="test-key-not-a-secret")
    with client:
        res = client.post(path, headers={"X-API-Key": "test-key-not-a-secret"})
    db.close()
    assert res.status_code == 200
    assert res.json() == {"status": "started"}
