"""Job lifecycle and janitor tests."""

from __future__ import annotations

import time
from pathlib import Path

from fastapi.testclient import TestClient

import polder_document_tools.app as tools_app
from polder_document_tools import queue as queue_mod


def test_job_transitions_to_done(client, make_pdf):
    response = client.post(
        "/extract",
        files={"file": ("d.pdf", make_pdf(["Country of origin: Germany"]), "application/pdf")},
        data={"tool_id": "pdf-origin"},
    )
    assert response.status_code == 200
    job_id = response.json()["jobId"]
    assert response.json()["status"] in ("queued", "running")

    deadline = time.monotonic() + 10
    seen = set()
    final = None
    while time.monotonic() < deadline:
        body = client.get(f"/jobs/{job_id}").json()
        seen.add(body["status"])
        if body["status"] in ("done", "error"):
            final = body
            break
        time.sleep(0.02)
    assert final is not None
    assert final["status"] == "done", final
    # The terminal phase is always seen; earlier phases may be missed on a tiny PDF.
    assert "done" in seen


def test_upload_is_deleted_after_the_run(client, make_pdf):
    response = client.post(
        "/extract",
        files={"file": ("d.pdf", make_pdf(["Country of origin: Germany"]), "application/pdf")},
        data={"tool_id": "pdf-origin"},
    )
    job_id = response.json()["jobId"]
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        if client.get(f"/jobs/{job_id}").json()["status"] in ("done", "error"):
            break
        time.sleep(0.02)
    upload_dir = tools_app.state.upload_dir
    assert upload_dir is not None
    # The worker unlinks the file in a ``finally`` right after the status flips.
    deadline = time.monotonic() + 2
    while list(upload_dir.glob("*.bin")) and time.monotonic() < deadline:
        time.sleep(0.02)
    assert list(upload_dir.glob("*.bin")) == []


def test_expired_jobs_are_selected_for_scrubbing():
    now = time.time()

    def job(job_id: str, status: str, finished_ago: float | None) -> queue_mod.Job:
        item = queue_mod.Job(
            id=job_id,
            tool_id="pdf-origin",
            saved_path=Path("unused.bin"),
            file_sha256="00",
            file_size_bytes=0,
            options={},
            status=status,  # type: ignore[arg-type]
        )
        item.finished_at = None if finished_ago is None else now - finished_ago
        return item

    jobs = {
        "old-done": job("old-done", "done", 9999),
        "old-error": job("old-error", "error", 9999),
        "fresh-done": job("fresh-done", "done", 1),
        "still-running": job("still-running", "running", None),
        "still-queued": job("still-queued", "queued", None),
    }
    assert sorted(queue_mod.expired_job_ids(jobs, 60, now)) == ["old-done", "old-error"]


def test_unconfigured_upload_dir_is_private_and_removed_on_shutdown(monkeypatch):
    monkeypatch.delenv("POLDER_DOCUMENT_TOOLS_UPLOAD_DIR")
    with TestClient(tools_app.app):
        upload_dir = tools_app.state.upload_dir
        assert upload_dir is not None
        assert upload_dir.is_dir()
        assert "polder-document-tools-" in upload_dir.name
    assert not upload_dir.exists()


def test_configured_upload_dir_is_kept_and_stale_uploads_are_removed(tmp_path):
    configured = tmp_path / "uploads"
    configured.mkdir()
    (configured / "stale.bin").write_bytes(b"left over from a crash")
    (configured / "keep.txt").write_text("not ours", encoding="utf-8")
    with TestClient(tools_app.app):
        assert not (configured / "stale.bin").exists()
    assert configured.is_dir()
    assert (configured / "keep.txt").exists()
